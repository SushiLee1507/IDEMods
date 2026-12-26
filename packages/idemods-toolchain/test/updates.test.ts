import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { MODULE_API_VERSION, ModuleManifest } from 'idemods-module-api';
import yazl from 'yazl';
import { PublishedModule, Release, resolvePaths, ToolchainError, Updater } from '../src/index.js';
import { serveWithRange, sha256, startServer, tempDir, TestServer } from './helpers.js';

const manifest = (version: string, id = 'loader-toy'): ModuleManifest =>
    ({ id, version, kind: 'loader', loader: 'toy', displayName: 'Toy', main: 'index.js', apiVersion: MODULE_API_VERSION });

async function moduleZip(content: ModuleManifest): Promise<Buffer> {
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from(JSON.stringify(content)), 'module.json');
    zip.addBuffer(Buffer.from('export {};'), 'index.js');
    zip.end();
    const chunks: Buffer[] = [];
    for await (const chunk of zip.outputStream) {
        chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks);
}

let server: TestServer;
let files: Record<string, Buffer>;
beforeEach(async () => {
    files = {};
    server = await startServer((req, res) => {
        const body = files[req.url!.slice(1)];
        if (body) {
            serveWithRange(res, req, body);
        } else {
            res.writeHead(404).end();
        }
    });
});
afterEach(() => server.close());

async function updater(currentVersion: string, latest?: Release): Promise<{ updater: Updater; home: string }> {
    const paths = resolvePaths(await tempDir());
    return {
        home: paths.home,
        updater: new Updater({
            paths, currentVersion, repository: 'x/y', modulesUrl: server.base, latest: async () => latest, http: { allowLoopbackHttp: true, retries: 0 } as never
        })
    };
}

function release(version: string): Release {
    files['setup.exe'] = Buffer.from('instalador');
    return {
        version, notes: 'Novedades', page: 'https://x',
        assets: [{
            name: `IDEMods-Setup-${version}.exe`, url: `${server.base}/setup.exe`, size: 10,
            checksum: { algorithm: 'sha256', value: sha256(files['setup.exe']) }
        }]
    };
}

async function publish(content: ModuleManifest, change: Partial<PublishedModule> = {}): Promise<PublishedModule> {
    const file = `${content.id}-${content.version}.zip`;
    files[file] = await moduleZip(content);
    const entry = {
        id: content.id, version: content.version, displayName: content.displayName, apiVersion: content.apiVersion,
        file, sha256: sha256(files[file]), size: files[file].length, ...change
    };
    files['modules.json'] = Buffer.from(JSON.stringify({ modules: [entry] }));
    return entry;
}

describe('actualizaciones (RF-16)', () => {
    test('sin nada publicado no es un error', async () => {
        const { updater: u } = await updater('1.0.0');
        assert.deepEqual(await u.check([]), { ide: undefined, modules: [], nothingPublished: true });
    });

    test('ofrece solo versiones más nuevas del IDE', async () => {
        assert.equal((await (await updater('1.9.0', release('1.10.0'))).updater.check([])).ide?.version, '1.10.0');
        assert.equal((await (await updater('1.10.0', release('1.10.0'))).updater.check([])).ide, undefined);
        assert.equal((await (await updater('2.0.0', release('1.10.0'))).updater.check([])).ide, undefined);
    });

    test('descarga el instalador comprobado y borra los anteriores', async () => {
        const { updater: u, home } = await updater('1.0.0', release('1.1.0'));
        const dir = path.join(home, 'downloads', 'updates');
        await fsp.mkdir(dir, { recursive: true });
        await fsp.writeFile(path.join(dir, 'IDEMods-Setup-1.0.0.exe'), 'viejo');
        const file = await u.downloadInstaller();
        assert.equal(await fsp.readFile(file, 'utf8'), 'instalador');
        assert.deepEqual(await fsp.readdir(dir), ['IDEMods-Setup-1.1.0.exe']);
    });

    test('instala y actualiza módulos', async () => {
        const { updater: u, home } = await updater('1.0.0');
        const installed = async (): Promise<string> => JSON.parse(await fsp.readFile(path.join(home, 'modules', 'loader-toy', 'module.json'), 'utf8')).version;
        for (const version of ['1.0.1', '1.0.2']) {
            await publish(manifest(version));
            const { modules } = await u.check([manifest('1.0.0')]);
            assert.deepEqual(modules.map(m => m.version), [version]);
            await u.installModules(modules);
            assert.equal(await installed(), version);
        }
        assert.deepEqual((await u.check([manifest('1.0.2')])).modules, []);
    });

    test('no ofrece módulos de otra versión de la API', async () => {
        const { updater: u } = await updater('1.0.0');
        await publish({ ...manifest('9.0.0'), apiVersion: MODULE_API_VERSION + 1 });
        assert.deepEqual((await u.check([manifest('1.0.0')])).modules, []);
    });

    test('rechaza módulos manipulados y rutas fuera de su carpeta', async () => {
        const { updater: u, home } = await updater('1.0.0');
        const good = await publish(manifest('1.0.1'));
        await assert.rejects(u.installModules([{ ...good, sha256: '0'.repeat(64) }]), (e: ToolchainError) => e.code === 'CHECKSUM_MISMATCH');
        await assert.rejects(u.installModules([{ ...good, id: '../fuera' }]), (e: ToolchainError) => e.code === 'METADATA');
        await assert.rejects(u.installModules([{ ...good, file: '../x.zip' }]), (e: ToolchainError) => e.code === 'METADATA');
        await assert.rejects(u.installModules([{ ...good, version: '1.0.9' }]), (e: ToolchainError) => e.code === 'EXTRACT_FAILED');
        assert.deepEqual(await fsp.readdir(path.join(home, 'modules')), []);
    });
});
