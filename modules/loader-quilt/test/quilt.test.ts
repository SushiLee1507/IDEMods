import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ModuleContext } from 'idemods-module-api';
import { activate } from '../src/index.js';

const RESPONSES: Record<string, unknown> = {
    'https://meta.quiltmc.org/v3/versions/game': [
        { version: '26.4.1', stable: true }, { version: '26.4-snapshot-1', stable: false }, { version: '26.3', stable: true }, { version: '1.21.1', stable: true }, { version: '1.20.1', stable: true }, { version: '1.16.5', stable: true }
    ],
    'https://meta.quiltmc.org/v3/versions/loader': [{ version: '0.31.0-beta.9' }, { version: '0.30.2' }],
    'https://meta.fabricmc.net/v2/versions/yarn/1.21.1': [{ version: '1.21.1+build.3' }]
};
const context: ModuleContext = {
    moduleDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'),
    fetchJson: async <T>(url: string) => {
        assert.ok(url in RESPONSES, `URL inesperada: ${url}`);
        return RESPONSES[url] as T;
    },
    fetchText: async () => '<version>0.92.6+1.20.1</version><version>0.116.0+1.21.1</version><version>0.166.2+26.3</version><version>0.170.0+26.4</version><version>0.171.0+26.4.1</version>',
    javaMajorForMinecraft: async version => version.startsWith('26') ? 25 : 21,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined }
};
const SPEC = { name: 'Mi Mod', modId: 'mi_mod', packageName: 'com.ejemplo.mimod', loader: 'quilt', minecraftVersion: '1.21.1' };
const LIBRARY = {
    id: 'x', name: 'X', version: '1', modId: 'xmod', notation: 'maven.modrinth:x:1', repository: { name: 'Modrinth', url: 'https://m', group: 'maven.modrinth' }
};

test('solo ofrece versiones que Quilt admite y que tengan Fabric API', async () => {
    const versions = await (await activate(context)).listGameVersions({ includeUnstable: false });
    assert.deepEqual(versions.map(v => v.id), ['26.3', '1.21.1', '1.20.1']);
    const all = await (await activate(context)).listGameVersions({ includeUnstable: true });
    assert.ok(!all.some(v => v.id.startsWith('26.4')), 'Quilt Loom aún no admite la 26.4');
});

test('crea, lee, cambia de versión y añade librerías', async () => {
    const loader = await activate(context);
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-quilt-'));
    const read = (file: string): Promise<string> => fsp.readFile(path.join(dir, file), 'utf8');
    const old = await loader.resolveDependencies('1.21.1');
    assert.equal(old.entries[0].version, '0.30.2', 'la versión estable del loader');
    await loader.createProject(SPEC, dir, old);

    const build = await read('build.gradle');
    assert.match(build, /org\.quiltmc\.loom\.remap/);
    assert.match(build, /java\.srcDir 'src\/client\/java'/);
    assert.doesNotMatch(build, /splitEnvironmentSourceSets/);
    assert.match(build, /vmArg '-XX:StackShadowPages=32'/, 'Quilt Loom no la añade');
    assert.match(await read('src/main/resources/quilt.mod.json'), /"name": "All Rights Reserved"/, 'Quilt no arranca con una licencia que no sea SPDX');
    assert.ok(build.includes('==~ /(2[6-9]|[3-9]\\d)\\..*/'), 'la expresión llega entera al build.gradle');
    assert.match(build, /modImplementation "org\.quiltmc:quilt-loader/);
    assert.match(build, /exclude group: 'net\.fabricmc', module: 'fabric-loader'/);
    assert.deepEqual((await loader.readProject(dir))?.dependencies, old);
    const layout = await loader.codeLayout!(dir);
    assert.equal(layout?.main?.method, 'onInitialize');
    assert.match(layout?.client?.file ?? '', /src\/client\/java.*Client\.java/);

    const modern = await loader.resolveDependencies('26.3');
    await loader.applyDependencies(dir, modern);
    const updated = await read('build.gradle');
    assert.match(updated, /org\.quiltmc\.loom\.no_remap/);
    assert.doesNotMatch(updated, /modImplementation|mappings/);
    assert.deepEqual((await loader.readProject(dir))?.dependencies, modern);

    const depends = async (): Promise<string[]> => JSON.parse(await read('src/main/resources/quilt.mod.json')).quilt_loader.depends.map((d: { id: string }) => d.id);
    await loader.applyLibraries!(dir, [LIBRARY], []);
    assert.match(await read('build.gradle'), /\timplementation 'maven\.modrinth:x:1'/);
    assert.deepEqual(await depends(), ['quilt_loader', 'minecraft', 'java', 'fabric-api', 'xmod']);
    await loader.applyLibraries!(dir, [], ['xmod']);
    assert.equal(await read('build.gradle'), updated);
    assert.ok(!(await depends()).includes('xmod'));
});
