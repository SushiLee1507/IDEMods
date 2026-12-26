import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { JdkPackage, resolvePaths, ToolchainError, ToolchainManager } from '../src/index.js';
import { existsSync, fakeJdkZip, serveWithRange, sha256, startServer, tempDir, TestServer } from './helpers.js';

let server: TestServer;
let zip: Buffer;

beforeEach(async () => {
    zip = await fakeJdkZip(21);
    server = await startServer((req, res) => serveWithRange(res, req, zip));
});
afterEach(() => server.close());

async function newManager(overrides: Partial<ConstructorParameters<typeof ToolchainManager>[0]> = {}): Promise<ToolchainManager> {
    const home = await tempDir();
    const pkg = (major: number): JdkPackage => ({
        major,
        version: `${major}.0.1+1`,
        url: `${server.base}/OpenJDK${major}.zip`,
        checksum: { algorithm: 'sha256', value: sha256(zip) },
        fileName: `OpenJDK${major}.zip`
    });
    return new ToolchainManager({
        paths: resolvePaths(home),
        resolveJdk: async major => pkg(major),
        resolveDefaultJdkMajor: async () => 21,
        checkJava: async () => 'openjdk version "21.0.1"',
        downloadOverrides: { allowLoopbackHttp: true, retryDelayMs: 10 },
        ...overrides
    });
}

describe('gestor de toolchains', () => {
    test('instala el JDK por defecto y lo recuerda', async () => {
        const manager = await newManager();
        assert.equal((await manager.status()).ready, false);

        const phases: string[] = [];
        const jdk = await manager.ensureDefaultJdk(event => phases.push(event.phase));

        assert.equal(jdk.id, 'jdk-21');
        assert.equal(jdk.version, '21.0.1');
        assert.ok(phases.includes('downloading') && phases.at(-1) === 'done');
        assert.equal((await manager.status()).ready, true);
        assert.ok(!existsSync(path.join(manager.paths.downloads, 'OpenJDK21.zip')), 'borra el archivo descargado al terminar');

        const requestsAfterFirst = server.requests.length;
        await manager.ensureDefaultJdk();
        assert.equal(server.requests.length, requestsAfterFirst, 'no vuelve a descargar lo que ya está');
    });

    test('los procesos de Gradle no se quedan horas en segundo plano, y no pisa la configuración del usuario', async () => {
        const manager = await newManager();
        await manager.ensureJdk(21);
        const file = path.join(manager.paths.gradleHome, 'gradle.properties');
        assert.match(await fsp.readFile(file, 'utf8'), /idletimeout=600000/);
        assert.match(await fsp.readFile(path.join(manager.paths.gradleHome, 'init.d', 'idemods-forge-lock.gradle'), 'utf8'), /forge\.lock/);
        await fsp.writeFile(file, 'mi=ajuste\n');
        await manager.ensureJdk(21, undefined, true);
        assert.match(await fsp.readFile(file, 'utf8'), /^mi=ajuste\n/);
    });

    test('el Gradle del editor encuentra todos los JDK instalados', async () => {
        const home = path.join(await tempDir(), 'José');
        const manager = await newManager({ paths: resolvePaths(home) });
        await manager.ensureJdk(21);
        const file = path.join(manager.paths.gradleHome, 'gradle.properties');
        const line = (await fsp.readFile(file, 'utf8')).split('\n').find(l => l.startsWith('org.gradle.java.installations.paths='))!;
        const paths = JSON.parse(`"${line.split('=')[1]}"`);
        assert.equal(path.normalize(paths), path.join(manager.paths.toolchains, 'jdk-21'));
        assert.match(line, /Jos\\u00e9/, 'los .properties no admiten tildes');
        assert.match(await fsp.readFile(file, 'utf8'), /idletimeout/);
    });

    test('dos peticiones simultáneas comparten una sola descarga', async () => {
        const manager = await newManager();
        await Promise.all([manager.ensureJdk(21), manager.ensureJdk(21)]);
        assert.equal(server.requests.length, 1);
    });

    test('RF-13: detecta un JDK dañado y lo repara', async () => {
        const manager = await newManager();
        const jdk = await manager.ensureDefaultJdk();
        assert.deepEqual((await manager.diagnose()).issues, []);

        await fsp.rm(path.join(manager.paths.toolchains, jdk.dir, 'lib', 'modules'));
        const report = await manager.diagnose();
        assert.equal(report.ok, false);
        assert.deepEqual(report.issues.map(i => [i.code, i.toolchain]), [['CORRUPT', 'jdk-21']]);

        const repaired = await manager.repair();
        assert.equal(repaired.ok, true);
        assert.ok(existsSync(path.join(manager.paths.toolchains, jdk.dir, 'lib', 'modules')));
    });

    test('RF-13: detecta un JDK que no arranca', async () => {
        let broken = false;
        const manager = await newManager({
            checkJava: async () => {
                if (broken) {
                    throw new Error('java.exe no es una aplicación válida');
                }
            }
        });
        await manager.ensureDefaultJdk();
        broken = true;
        assert.deepEqual((await manager.diagnose()).issues.map(i => i.code), ['NOT_EXECUTABLE']);
    });

    test('RF-13: detecta que falta el JDK y la carpeta de Gradle', async () => {
        const manager = await newManager();
        const report = await manager.diagnose();
        assert.deepEqual(report.issues.map(i => i.code).sort(), ['GRADLE_HOME_MISSING', 'MISSING']);
        assert.equal((await manager.repair()).ok, true);
    });

    test('RF-13: un manifiesto dañado se repara reinstalando', async () => {
        const manager = await newManager();
        await manager.ensureDefaultJdk();
        await fsp.writeFile(manager.paths.manifest, '{ esto no es json');
        assert.ok((await manager.diagnose()).issues.some(i => i.code === 'MANIFEST_CORRUPT'));
        assert.equal((await manager.repair()).ok, true);
    });

    test('sin conexión usa el JDK que ya está instalado', async () => {
        let offline = false;
        const manager = await newManager({
            resolveDefaultJdkMajor: async () => {
                if (offline) {
                    throw new ToolchainError('NETWORK', 'sin conexión');
                }
                return 21;
            }
        });
        await manager.ensureDefaultJdk();
        offline = true;
        assert.equal((await manager.ensureDefaultJdk()).id, 'jdk-21');
    });

    test('sin conexión y sin JDK explica el problema', async () => {
        const manager = await newManager({ resolveDefaultJdkMajor: async () => { throw new ToolchainError('NETWORK', 'sin conexión'); } });
        await assert.rejects(manager.ensureDefaultJdk(), (error: unknown) => error instanceof ToolchainError && error.code === 'NETWORK');
    });

    test('RNF-07: el entorno para Gradle es una copia; process.env no cambia', async () => {
        const manager = await newManager();
        const jdk = await manager.ensureDefaultJdk();
        const before = JSON.stringify(process.env);

        const env = await manager.environmentFor(jdk);

        assert.equal(JSON.stringify(process.env), before);
        const javaHome = path.join(manager.paths.toolchains, jdk.dir);
        assert.equal(env.JAVA_HOME, javaHome);
        assert.equal(env.GRADLE_USER_HOME, manager.paths.gradleHome);
        const pathKey = Object.keys(env).find(k => k.toLowerCase() === 'path')!;
        assert.ok(env[pathKey]!.startsWith(path.join(javaHome, 'bin') + path.delimiter));
    });
});
