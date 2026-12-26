import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ModuleContext } from 'idemods-module-api';
import { activate } from '../src/index.js';

const version = (id: string, project: string, type = 'release', needs: string[] = []): object => ({
    id, project_id: project, version_number: `${id}-num`, version_type: type,
    dependencies: needs.map(p => ({ project_id: p, dependency_type: 'required' }))
});
const VERSIONS: Record<string, object[]> = {
    'geckolib fabric 1.21.1': [version('g2', 'G', 'beta'), version('g1', 'G', 'release', ['P7dR8mSH'])],
    'jei fabric 1.21.1': [version('j1', 'J', 'release', ['LIB'])],
    'LIB fabric 1.21.1': [version('l1', 'LIB')],
    'trinkets fabric 1.21.1': [version('t1', 'T')],
    'modmenu quilt 1.21.1': [version('m1', 'M')],
    'cloth-config neoforge 1.21.1': [version('c1', 'C')]
};

const context: ModuleContext = {
    moduleDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'),
    fetchJson: async <T>(raw: string) => {
        const url = new URL(raw);
        const [, slug, versions] = /project\/([^/]+)(\/version)?/.exec(url.pathname)!;
        if (!versions) {
            return { title: `Título de ${slug}` } as T;
        }
        const first = (key: string): string => JSON.parse(url.searchParams.get(key)!)[0];
        return (VERSIONS[`${slug} ${first('loaders')} ${first('game_versions')}`] ?? []) as T;
    },
    fetchText: async () => { throw new Error('no se usa'); },
    javaMajorForMinecraft: async () => 21,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined }
};

test('el catálogo está completo y en los dos idiomas', async () => {
    const list = (await activate(context)).listLibraries();
    assert.ok(list.length >= 10);
    assert.equal(new Set(list.map(l => l.id)).size, list.length);
    assert.ok(list.every(l => l.name && l.description.en && l.description.es));
});

test('elige la versión estable y no repite Fabric API', async () => {
    const [library, ...rest] = await (await activate(context)).resolve(['geckolib'], 'fabric', '1.21.1');
    assert.equal(library.notation, 'maven.modrinth:geckolib:g1');
    assert.equal(library.modId, 'geckolib');
    assert.equal(rest.length, 0);
});

test('incluye lo que necesita cada librería', async () => {
    const result = await (await activate(context)).resolve(['jei'], 'fabric', '1.21.1');
    assert.deepEqual(result.map(l => [l.id, l.name, l.modId]), [['jei', 'Just Enough Items', undefined], ['LIB', 'Título de LIB', undefined]]);
});

test('en Quilt valen las de Fabric, y las propias si no hay otra', async () => {
    const result = await (await activate(context)).resolve(['geckolib', 'modmenu', 'trinkets', 'yacl'], 'quilt', '1.21.1');
    assert.deepEqual(result.map(l => l.id), ['modmenu', 'trinkets'], 'sin geckolib, que Quilt Loom rechaza, ni yacl, que no tiene versión');
});

test('usa el ID de mod del loader', async () => {
    const [library] = await (await activate(context)).resolve(['cloth-config'], 'neoforge', '1.21.1');
    assert.equal(library.modId, 'cloth_config');
});
