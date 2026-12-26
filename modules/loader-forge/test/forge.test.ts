import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ModuleContext } from 'idemods-module-api';
import { activate, needsRenamer } from '../src/index.js';

const context: ModuleContext = {
    moduleDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'),
    fetchJson: async <T>() => ({
        promos: {
            '1.19.4-latest': '45.4.0', '1.20.1-latest': '47.4.33', '1.20.1-recommended': '47.4.32', '1.21.1-recommended': '52.1.22',
            '1.21.9-latest': '59.0.5', '26.3-recommended': '66.1.13', '26.4.1-latest': '68.0.2'
        }
    }) as T,
    fetchText: async () => { throw new Error('no se usa'); },
    javaMajorForMinecraft: async version => version.startsWith('26') ? 25 : version === '1.20.1' ? 17 : 21,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined }
};
const SPEC = { name: 'Mi "Mod"', modId: 'mi_mod', packageName: 'com.ejemplo.mimod', loader: 'forge', minecraftVersion: '1.21.1' };
const LIBRARY = {
    id: 'x', name: 'X', version: '1', modId: 'xmod', notation: 'maven.modrinth:x:1', repository: { name: 'Modrinth', url: 'https://m', group: 'maven.modrinth' }
};

async function project(minecraft: string) {
    const loader = await activate(context);
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-forge-'));
    const deps = await loader.resolveDependencies(minecraft);
    await loader.createProject(SPEC, dir, deps);
    return { loader, dir, deps, read: (file: string) => fsp.readFile(path.join(dir, file), 'utf8') };
}

test('estable es la que Forge recomienda', async () => {
    const loader = await activate(context);
    assert.deepEqual((await loader.listGameVersions({ includeUnstable: false })).map(v => v.id), ['26.3', '1.21.1', '1.20.1']);
    assert.deepEqual((await loader.listGameVersions({ includeUnstable: true })).map(v => v.id), ['26.4.1', '26.3', '1.21.9', '1.21.1', '1.20.1']);
    assert.equal((await loader.resolveDependencies('1.20.1')).entries[0].version, '47.4.32');
});

test('solo las versiones antiguas traducen el .jar', async () => {
    assert.equal(needsRenamer('1.20.4'), true);
    assert.equal(needsRenamer('1.20.6'), false);
    const { loader, dir, deps, read } = await project('1.21.1');
    assert.deepEqual((await loader.readProject(dir))?.dependencies, deps);
    const modern = await read('build.gradle');
    assert.match(await read('gradle.properties'), /^net\.minecraftforge\.gradle\.merge-source-sets=true$/m);
    assert.doesNotMatch(modern, /renamer/);
    // El lanzador pide Java 8, que no se instala.
    assert.match(modern, /fgtools\.configure\('slimelauncher'\)[\s\S]*JavaLanguageVersion\.of\(21\)/);
    assert.match(modern, /baseSourceOutputDir = file\('bin'\)/, 'el editor no debe escribir en la carpeta del juego');

    const old = await loader.resolveDependencies('1.20.1');
    await loader.applyDependencies(dir, old);
    const build = await read('build.gradle');
    assert.match(build, /id 'net\.minecraftforge\.renamer' version/);
    assert.match(build, /renamer\.mappings\.from/);
    assert.match(build, /fgtools[\s\S]*JavaLanguageVersion\.of\(17\)/);
    assert.deepEqual((await loader.readProject(dir))?.dependencies, old);

    await loader.applyDependencies(dir, deps);
    assert.equal(await read('build.gradle'), modern);
});

test('encuentra dónde registrar cosas aunque se renombre la variable', async () => {
    const { loader, dir } = await project('1.21.1');
    const file = path.join(dir, 'src/main/java/com/ejemplo/mimod/MiMod.java');
    await fsp.writeFile(file, (await fsp.readFile(file, 'utf8')).replace('FMLJavaModLoadingContext context)', 'final FMLJavaModLoadingContext ctx)'));
    assert.equal((await loader.codeLayout!(dir))?.main?.argument, 'ctx');
});

test('librerías: se declaran y se quitan sin dejar rastro', async () => {
    const { loader, dir, read } = await project('1.21.1');
    const toml = 'src/main/resources/META-INF/mods.toml';
    const before = await read(toml);
    await loader.applyLibraries!(dir, [LIBRARY], []);
    assert.match(await read(toml), /modId="xmod"\nmandatory=true/);
    await loader.applyLibraries!(dir, [], ['xmod']);
    assert.equal(await read(toml), before);
    assert.equal(loader.supportsLibraries!('1.20.1'), false);
});
