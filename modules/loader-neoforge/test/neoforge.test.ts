import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ModuleContext } from 'idemods-module-api';
import { activate, minecraftFor } from '../src/index.js';

const context: ModuleContext = {
    moduleDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'),
    fetchJson: async () => { throw new Error('no se usa'); },
    fetchText: async () => ['20.4.253', '21.1.9', '21.1.268', '21.1.300-beta', '21.9.16-beta', '26.3.0.119', '26.4.1.5-beta', '0.25w14craftmine.5-beta', '26.4.0.0-alpha.1+snapshot-1', '20.2.93']
        .map(v => `<version>${v}</version>`).join(''),
    javaMajorForMinecraft: async version => version.startsWith('26') ? 25 : version === '1.20.4' ? 17 : 21,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined }
};
const SPEC = { name: 'Mi "Mod"', modId: 'mi_mod', packageName: 'com.ejemplo.mimod', loader: 'neoforge', minecraftVersion: '1.21.1' };
const LIBRARY = {
    id: 'x', name: 'X', version: '1', modId: 'xmod', notation: 'maven.modrinth:x:1', repository: { name: 'Modrinth', url: 'https://m', group: 'maven.modrinth' }
};

async function project(minecraft: string) {
    const loader = await activate(context);
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-neoforge-'));
    const deps = await loader.resolveDependencies(minecraft);
    await loader.createProject(SPEC, dir, deps);
    return { loader, dir, deps, read: (file: string) => fsp.readFile(path.join(dir, file), 'utf8') };
}

test('deduce la versión de Minecraft', () => {
    assert.equal(minecraftFor('21.1.268'), '1.21.1');
    assert.equal(minecraftFor('21.0.167'), '1.21');
    assert.equal(minecraftFor('26.2.0.95'), '26.2');
    assert.equal(minecraftFor('26.1.2.130'), '26.1.2');
    assert.equal(minecraftFor('26.4.1.5-beta'), '26.4.1');
    assert.equal(minecraftFor('26.4.0.0-alpha.1+snapshot-1'), undefined);
});

test('prefiere versiones estables y separa las que están en pruebas', async () => {
    const loader = await activate(context);
    assert.deepEqual((await loader.listGameVersions({ includeUnstable: false })).map(v => v.id), ['26.3', '1.21.1', '1.20.4']);
    assert.deepEqual((await loader.listGameVersions({ includeUnstable: true })).map(v => v.id), ['26.4.1', '26.3', '1.21.9', '1.21.1', '1.20.4']);
    assert.equal((await loader.resolveDependencies('1.21.1')).entries[0].version, '21.1.268');
});

test('crea, lee y cambia de versión', async () => {
    const { loader, dir, deps, read } = await project('1.21.1');
    const snapshot = await loader.readProject(dir);
    assert.deepEqual(snapshot?.dependencies, deps);
    assert.equal(snapshot?.name, 'Mi Mod');
    assert.match(await read('src/main/java/com/ejemplo/mimod/MiMod.java'), /FMLEnvironment\.dist == Dist\.CLIENT/);

    const layout = await loader.codeLayout!(dir);
    assert.deepEqual(layout?.main, { file: 'src/main/java/com/ejemplo/mimod/MiMod.java', method: '<init>', argument: 'modBus' });
    assert.deepEqual(layout?.client, { file: 'src/main/java/com/ejemplo/mimod/client/MiModClient.java', method: 'register', argument: 'modBus' });

    const old = await loader.resolveDependencies('1.20.4');
    await loader.applyDependencies(dir, old);
    assert.deepEqual((await loader.readProject(dir))?.dependencies, old);
    assert.match(await read('src/main/resources/META-INF/mods.toml'), /versionRange="\[20,\)"/);
    await assert.rejects(read('src/main/resources/META-INF/neoforge.mods.toml'));
    assert.ok(loader.compatibilityWarnings(old, await loader.resolveDependencies('26.3')).some(w => w.es.includes('clase principal')));
});

test('librerías: se declaran y se quitan sin dejar rastro', async () => {
    const { loader, dir, read } = await project('1.21.1');
    const toml = 'src/main/resources/META-INF/neoforge.mods.toml';
    const before = [await read(toml), await read('build.gradle')];
    await loader.applyLibraries!(dir, [LIBRARY, { ...LIBRARY, modId: undefined, notation: 'maven.modrinth:y:1' }], []);
    assert.match(await read(toml), /modId="xmod"\ntype="required"/);
    assert.match(await read('build.gradle'), /implementation 'maven\.modrinth:y:1'/);
    await loader.applyLibraries!(dir, [], ['xmod']);
    assert.deepEqual([await read(toml), await read('build.gradle')], before);
});
