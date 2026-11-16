import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { LoaderModule, ModuleContext } from 'idemods-module-api';
import { activate } from '../src/index.js';
import { parseProperties, updateProperties } from '../src/project.js';
import { fabricApiBranch, fallbackJavaVersion, isUnobfuscated, pickFabricApi } from '../src/versions.js';

const MODULE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const RESPONSES: Record<string, unknown> = {
    'https://meta.fabricmc.net/v2/versions/game': [
        { version: '26.4-snapshot-1', stable: false },
        { version: '26.3', stable: true },
        { version: '1.21.1', stable: true },
        { version: '1.20.1', stable: true },
        { version: '1.14.2', stable: true }
    ],
    'https://meta.fabricmc.net/v2/versions/loader': [
        { version: '0.20.2-beta.1', stable: false },
        { version: '0.20.1', stable: true }
    ],
    'https://meta.fabricmc.net/v2/versions/yarn/1.21.1': [{ version: '1.21.1+build.3' }, { version: '1.21.1+build.2' }],
    'https://meta.fabricmc.net/v2/versions/yarn/1.20.1': [{ version: '1.20.1+build.10' }]
};
const API_XML = `<metadata><versioning><versions>
<version>0.92.0+1.20.1</version><version>0.92.6+1.20.1</version>
<version>0.116.0+1.21.1</version><version>0.166.2+26.3</version>
</versions></versioning></metadata>`;

const JAVA: Record<string, number> = { '26.3': 25, '1.21.1': 21, '1.20.1': 17 };

function fakeContext(): ModuleContext {
    return {
        moduleDir: MODULE_DIR,
        fetchJson: async <T>(url: string) => {
            if (!(url in RESPONSES)) {
                throw new Error(`URL inesperada: ${url}`);
            }
            return RESPONSES[url] as T;
        },
        fetchText: async () => API_XML,
        javaMajorForMinecraft: async version => JAVA[version] ?? 8,
        log: { info: () => undefined, warn: () => undefined, error: () => undefined }
    };
}

const SPEC = { name: 'Mi Primer Mod', modId: 'mi-primer-mod', packageName: 'com.ejemplo.miprimermod', loader: 'fabric', minecraftVersion: '1.21.1' };

async function tmp(): Promise<string> {
    return fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-fabric-'));
}

describe('reglas de versiones', () => {
    test('detecta versiones sin ofuscar', () => {
        assert.equal(isUnobfuscated('26.3'), true);
        assert.equal(isUnobfuscated('26.4-snapshot-1'), true);
        assert.equal(isUnobfuscated('1.21.11'), false);
    });

    test('elige la rama de Fabric API como el generador oficial', () => {
        assert.equal(fabricApiBranch('1.16.5'), '1.16');
        assert.equal(fabricApiBranch('1.18.1'), '1.18');
        assert.equal(fabricApiBranch('1.18.2'), '1.18.2');
        assert.equal(fabricApiBranch('1.20.1'), '1.20.1');
        assert.equal(fabricApiBranch('1.21.4-pre1'), '1.21.4');
        assert.equal(fabricApiBranch('24w10a'), '1.21.4');
        assert.equal(fabricApiBranch('26.4-snapshot-1'), '26.4');
        assert.equal(pickFabricApi(['0.92.0+1.20.1', '0.92.6+1.20.1', '0.116.0+1.21.1'], '1.20.1'), '0.92.6+1.20.1');
    });

    test('tabla de Java de respaldo', () => {
        assert.equal(fallbackJavaVersion('1.16.5'), 8);
        assert.equal(fallbackJavaVersion('1.17.1'), 16);
        assert.equal(fallbackJavaVersion('1.20.4'), 17);
        assert.equal(fallbackJavaVersion('1.20.5'), 21);
        assert.equal(fallbackJavaVersion('26.3'), 25);
    });

    test('edita .properties sin perder comentarios', () => {
        const text = '# comentario\nminecraft_version=1.21.1\nyarn_mappings=x\nloader_version=1\n';
        const updated = updateProperties(text, { minecraft_version: '26.3', yarn_mappings: undefined, loom_version: '1.19' }, 'loader_version');
        assert.equal(updated, '# comentario\nminecraft_version=26.3\nloader_version=1\nloom_version=1.19\n');
        assert.deepEqual(parseProperties(updated), { minecraft_version: '26.3', loader_version: '1', loom_version: '1.19' });
    });
});

describe('módulo Fabric', () => {
    let loader: LoaderModule;

    test('se activa y lista versiones estables', async () => {
        loader = await activate(fakeContext());
        const versions = (await loader.listGameVersions({ includeUnstable: false })).map(v => v.id);
        assert.deepEqual(versions, ['26.3', '1.21.1', '1.20.1']);
        const all = await loader.listGameVersions({ includeUnstable: true });
        assert.equal(all[0].id, '26.4-snapshot-1');
    });

    test('RF-03: resuelve dependencias según la versión', async () => {
        const old = await loader.resolveDependencies('1.21.1');
        assert.equal(old.java, 21);
        assert.deepEqual(old.entries.map(e => `${e.id}=${e.version}`), [
            'loader=0.20.1', 'yarn=1.21.1+build.3', 'fabric-api=0.116.0+1.21.1', 'loom=1.19-SNAPSHOT', 'gradle=9.8.2'
        ]);
        const modern = await loader.resolveDependencies('26.3');
        assert.equal(modern.java, 25);
        assert.ok(!modern.entries.some(e => e.id === 'yarn'), 'sin mappings en versiones sin ofuscar');
    });

    test('RF-05: crea un proyecto completo que luego sabe leer', async () => {
        const dir = await tmp();
        const deps = await loader.resolveDependencies('1.21.1');
        await loader.createProject(SPEC, dir, deps);

        for (const file of [
            'build.gradle', 'settings.gradle', 'gradle.properties', 'gradlew', 'gradlew.bat', 'gradle/wrapper/gradle-wrapper.jar',
            'gradle/wrapper/gradle-wrapper.properties', 'src/main/resources/fabric.mod.json',
            'src/main/java/com/ejemplo/miprimermod/MiPrimerMod.java',
            'src/client/java/com/ejemplo/miprimermod/client/MiPrimerModClient.java'
        ]) {
            await fsp.access(path.join(dir, file));
        }
        const build = await fsp.readFile(path.join(dir, 'build.gradle'), 'utf8');
        assert.match(build, /id 'net\.fabricmc\.fabric-loom-remap'/);
        assert.match(build, /mappings "net\.fabricmc:yarn/);
        assert.match(build, /modImplementation "net\.fabricmc:fabric-loader/);
        assert.match(build, /options\.release = 21/);
        const wrapper = await fsp.readFile(path.join(dir, 'gradle/wrapper/gradle-wrapper.properties'), 'utf8');
        assert.match(wrapper, /distributionSha256Sum=21bd5da2/);

        const snapshot = await loader.readProject(dir);
        assert.equal(snapshot?.modId, 'mi-primer-mod');
        assert.deepEqual(snapshot?.dependencies, deps);
    });

    test('RF-04: cambia de 1.21.1 a 26.3 y vuelve, sin tocar el código Java', async () => {
        const dir = await tmp();
        await loader.createProject(SPEC, dir, await loader.resolveDependencies('1.21.1'));
        const javaFile = path.join(dir, 'src/main/java/com/ejemplo/miprimermod/MiPrimerMod.java');
        const javaBefore = await fsp.readFile(javaFile, 'utf8');

        const modern = await loader.resolveDependencies('26.3');
        await loader.applyDependencies(dir, modern);
        let build = await fsp.readFile(path.join(dir, 'build.gradle'), 'utf8');
        assert.match(build, /id 'net\.fabricmc\.fabric-loom' version/);
        assert.doesNotMatch(build, /mappings/);
        assert.match(build, /\timplementation "net\.fabricmc:fabric-loader/);
        assert.match(build, /VERSION_25/);
        assert.deepEqual((await loader.readProject(dir))?.dependencies, modern);

        const old = await loader.resolveDependencies('1.20.1');
        await loader.applyDependencies(dir, old);
        build = await fsp.readFile(path.join(dir, 'build.gradle'), 'utf8');
        assert.match(build, /fabric-loom-remap/);
        assert.match(build, /mappings "net\.fabricmc:yarn:\$\{project\.yarn_mappings\}:v2"/);
        assert.match(build, /modImplementation "net\.fabricmc\.fabric-api/);
        assert.deepEqual((await loader.readProject(dir))?.dependencies, old);

        assert.equal(await fsp.readFile(javaFile, 'utf8'), javaBefore);
    });

    test('avisa de incompatibilidades al cruzar a Minecraft sin ofuscar', async () => {
        const warnings = loader.compatibilityWarnings(await loader.resolveDependencies('1.21.1'), await loader.resolveDependencies('26.3'));
        assert.ok(warnings.some(w => w.en.includes('no longer obfuscated')));
        assert.ok(warnings.every(w => w.es));
    });
});

describe('Gradle wrapper incluido', () => {
    test('gradle-wrapper.jar coincide con el checksum oficial de Gradle', async () => {
        const meta = JSON.parse(await fsp.readFile(path.join(MODULE_DIR, 'fabric-meta.json'), 'utf8'));
        const jar = await fsp.readFile(path.join(MODULE_DIR, 'templates', 'wrapper', 'gradle-wrapper.jar'));
        assert.equal(crypto.createHash('sha256').update(jar).digest('hex'), meta.gradle.wrapperJarSha256);
    });
});
