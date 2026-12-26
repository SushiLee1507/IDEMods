import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { ModuleContext } from 'idemods-module-api';
import { DiscoveredModule, ModuleHost, ProjectError, ProjectManager } from '../src/index.js';

async function tmp(): Promise<string> {
    return fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-projects-'));
}

/**
 * Un módulo de loader mínimo escrito como JavaScript plano, igual que lo haría
 * alguien externo: solo una carpeta con module.json e index.js.
 */
const TOY_LOADER = `
import fsp from 'node:fs/promises';
import path from 'node:path';
const deps = mc => ({ loader: 'toy', minecraft: mc, java: mc.startsWith('2') ? 25 : 21, entries: [{ id: 'toy-api', label: 'Toy API', version: 'api-' + mc }] });
export function activate(context) {
    return {
        id: 'toy',
        displayName: 'Toy',
        tasks: { run: 'run', debug: 'run', build: 'build', artifactGlob: 'out/*.jar', excludeArtifactSuffixes: [] },
        async listGameVersions() { return [{ id: '26.1', stable: true }, { id: '1.21.1', stable: true }]; },
        async resolveDependencies(mc) { return deps(mc); },
        async applyLibraries(dir, libraries, removed) {
            await fsp.writeFile(path.join(dir, 'libs.json'), JSON.stringify({ libraries: libraries.map(l => l.notation), removed }));
        },
        compatibilityWarnings(from, to) { return from.minecraft === to.minecraft ? [] : [{ en: 'changed', es: 'cambió' }]; },
        async createProject(spec, dir, d) { await fsp.writeFile(path.join(dir, 'toy.json'), JSON.stringify({ spec, mc: d.minecraft })); },
        async readProject(dir) {
            try {
                const { spec, mc } = JSON.parse(await fsp.readFile(path.join(dir, 'toy.json'), 'utf8'));
                return { loader: 'toy', modId: spec.modId, name: spec.name, dependencies: deps(mc) };
            } catch { return undefined; }
        },
        async applyDependencies(dir, d) {
            const data = JSON.parse(await fsp.readFile(path.join(dir, 'toy.json'), 'utf8'));
            await fsp.writeFile(path.join(dir, 'toy.json'), JSON.stringify({ ...data, mc: d.minecraft }));
        }
    };
}
`;

async function writeModule(root: string, name: string, manifest: object, code = TOY_LOADER): Promise<void> {
    const dir = path.join(root, name);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'module.json'), JSON.stringify(manifest));
    await fsp.writeFile(path.join(dir, 'index.js'), code);
}

const TOY_MANIFEST = { id: 'loader-toy', version: '1.0.0', kind: 'loader', loader: 'toy', displayName: 'Toy', main: 'index.js', apiVersion: 1 };

function context(module: DiscoveredModule): ModuleContext {
    return {
        moduleDir: module.dir,
        fetchJson: async () => { throw new Error('sin red en pruebas'); },
        fetchText: async () => { throw new Error('sin red en pruebas'); },
        javaMajorForMinecraft: async () => 21,
        log: { info: () => undefined, warn: () => undefined, error: () => undefined }
    };
}

describe('sistema de módulos', () => {
    test('RNF-04: un módulo nuevo se usa sin modificar el núcleo', async () => {
        const modules = await tmp();
        await writeModule(modules, 'loader-toy', TOY_MANIFEST);
        const host = new ModuleHost({ searchPaths: [modules], createContext: context });

        assert.deepEqual(await host.listLoaders(), [{ id: 'toy', displayName: 'Toy', moduleId: 'loader-toy' }]);
        const loader = await host.getLoader('toy');
        assert.deepEqual((await loader.listGameVersions({ includeUnstable: false })).map(v => v.id), ['26.1', '1.21.1']);
    });

    test('gana la versión más nueva: actualizada por el usuario o incluida con la app', async () => {
        const user = await tmp();
        const bundled = await tmp();
        await writeModule(user, 'loader-toy', { ...TOY_MANIFEST, version: '2.0.0', displayName: 'Toy (actualizado)' });
        await writeModule(bundled, 'loader-toy', TOY_MANIFEST);
        const host = new ModuleHost({ searchPaths: [user, bundled], createContext: context });
        assert.equal((await host.listLoaders())[0].displayName, 'Toy (actualizado)');

        await writeModule(bundled, 'loader-toy', { ...TOY_MANIFEST, version: '2.0.1', displayName: 'Toy (IDE nuevo)' });
        host.refresh();
        assert.equal((await host.listLoaders())[0].displayName, 'Toy (IDE nuevo)', 'un módulo descargado antes no tapa al del IDE nuevo');

        const dev = await tmp();
        await writeModule(dev, 'loader-toy', { ...TOY_MANIFEST, version: '0.0.1', displayName: 'Toy (desarrollo)' });
        const withOverride = new ModuleHost({ overridePaths: [dev], searchPaths: [user, bundled], createContext: context });
        assert.equal((await withOverride.listLoaders())[0].displayName, 'Toy (desarrollo)');
    });

    test('RF-16: tras actualizar un módulo se usa su código nuevo sin reiniciar', async () => {
        const modules = await tmp();
        const code = (text: string): string => `export function activate() { return { id: 'libraries', listLibraries: () => [${JSON.stringify(text)}], resolve: async () => [] }; }`;
        const manifest = { id: 'libraries', version: '1.0.0', kind: 'libraries', displayName: 'L', main: 'index.js', apiVersion: 1 };
        await writeModule(modules, 'libs', manifest, code('vieja'));
        const host = new ModuleHost({ searchPaths: [modules], createContext: context });
        assert.deepEqual((await host.getLibraries())?.listLibraries(), ['vieja']);
        await writeModule(modules, 'libs', { ...manifest, version: '1.0.1' }, code('nueva'));
        host.refresh();
        assert.deepEqual((await host.getLibraries())?.listLibraries(), ['nueva']);
    });

    test('ignora módulos mal formados y explica por qué', async () => {
        const modules = await tmp();
        await writeModule(modules, 'sin-id', { ...TOY_MANIFEST, id: '' });
        await writeModule(modules, 'api-vieja', { ...TOY_MANIFEST, id: 'old', apiVersion: 99 });
        await writeModule(modules, 'escapa', { ...TOY_MANIFEST, id: 'evil', main: '../../fuera.js' });
        await fsp.mkdir(path.join(modules, 'no-es-modulo'));
        const host = new ModuleHost({ searchPaths: [modules], createContext: context });
        const { modules: found, problems } = await host.discover();
        assert.equal(found.length, 0);
        assert.equal(problems.length, 3);
    });

    test('un módulo que no implementa la API se rechaza', async () => {
        const modules = await tmp();
        await writeModule(modules, 'loader-toy', TOY_MANIFEST, 'export function activate() { return { id: "toy" }; }');
        const host = new ModuleHost({ searchPaths: [modules], createContext: context });
        await assert.rejects(host.getLoader('toy'), (e: unknown) => e instanceof ProjectError && e.code === 'MODULE_FAILED');
    });
});

describe('gestor de proyectos', () => {
    async function manager(): Promise<ProjectManager> {
        const modules = await tmp();
        await writeModule(modules, 'loader-toy', TOY_MANIFEST);
        return new ProjectManager({ host: new ModuleHost({ searchPaths: [modules], createContext: context }) });
    }
    const spec = { name: 'Mi Mod', modId: 'mi_mod', packageName: 'com.ejemplo.mimod', loader: 'toy', minecraftVersion: '1.21.1' };

    test('RF-05: crea el proyecto en <carpeta>/<id> y lo reconoce', async () => {
        const pm = await manager();
        const parent = await tmp();
        const info = await pm.createProject(spec, parent);
        assert.equal(info.dir, path.join(parent, 'mi_mod'));
        assert.equal(info.dependencies.minecraft, '1.21.1');
        assert.deepEqual(await fsp.readdir(parent), ['mi_mod'], 'no deja carpetas temporales');
        assert.equal((await pm.readProject(info.dir))?.modId, 'mi_mod');
        assert.equal(await pm.readProject(parent), undefined);
    });

    test('no sobrescribe una carpeta con contenido', async () => {
        const pm = await manager();
        const parent = await tmp();
        await fsp.mkdir(path.join(parent, 'mi_mod'));
        await fsp.writeFile(path.join(parent, 'mi_mod', 'importante.txt'), 'no borrar');
        await assert.rejects(pm.createProject(spec, parent), (e: unknown) => e instanceof ProjectError && e.code === 'TARGET_EXISTS');
        assert.equal(await fsp.readFile(path.join(parent, 'mi_mod', 'importante.txt'), 'utf8'), 'no borrar');
    });

    test('rechaza datos no válidos', async () => {
        const pm = await manager();
        await assert.rejects(pm.createProject({ ...spec, modId: 'Mi Mod' }, await tmp()),
            (e: unknown) => e instanceof ProjectError && e.code === 'INVALID_SPEC');
    });

    test('RF-04: muestra los cambios antes de aplicarlos y luego los aplica', async () => {
        const pm = await manager();
        const info = await pm.createProject(spec, await tmp());

        const plan = await pm.planChange(info.dir, 'toy', '26.1');
        assert.deepEqual(plan.changes.map(c => c.id), ['minecraft', 'java', 'toy-api']);
        assert.deepEqual(plan.warnings, [{ en: 'changed', es: 'cambió' }]);
        assert.equal((await pm.readProject(info.dir))?.dependencies.minecraft, '1.21.1', 'planificar no cambia nada');

        const updated = await pm.applyChange(info.dir, 'toy', '26.1');
        assert.equal(updated.dependencies.minecraft, '26.1');
    });

    test('cambiar de loader todavía no está soportado', async () => {
        const pm = await manager();
        const info = await pm.createProject(spec, await tmp());
        await assert.rejects(pm.planChange(info.dir, 'otro', '1.21.1'),
            (e: unknown) => e instanceof ProjectError && e.code === 'LOADER_CHANGE_UNSUPPORTED');
    });
});

/** Catálogo con dos librerías: `extra` trae `base` consigo y solo existe para 1.21.1. */
const TOY_LIBRARIES = `
export function activate() {
    const make = (id, mc) => ({ id, name: id, version: id + '-' + mc, modId: id + '_mod', notation: 'g:' + id + ':' + mc, repository: { name: 'R', url: 'https://r', group: 'g' } });
    return {
        id: 'libraries',
        listLibraries: () => ['solo', 'extra'].map(id => ({ id, name: id, description: { en: id }, url: 'https://x' })),
        resolve: async (ids, loader, mc) => ids.flatMap(id => id === 'extra' ? (mc === '1.21.1' ? [make('extra', mc), make('base', mc)] : []) : [make(id, mc)])
    };
}
`;

describe('librerías comunes (RF-14)', () => {
    test('se añaden, se actualizan con la versión y avisa de las que no existen', async () => {
        const root = await tmp();
        await writeModule(root, 'toy', TOY_MANIFEST);
        await writeModule(root, 'libs', { id: 'libraries', version: '1.0.0', kind: 'libraries', displayName: 'L', main: 'index.js', apiVersion: 1 }, TOY_LIBRARIES);
        const projects = new ProjectManager({ host: new ModuleHost({ searchPaths: [root], createContext: context }) });
        const { dir } = await projects.createProject(
            { name: 'M', modId: 'mi_mod', packageName: 'com.x.mimod', loader: 'toy', minecraftVersion: '1.21.1' }, await tmp());
        const applied = async (): Promise<unknown> => JSON.parse(await fsp.readFile(path.join(dir, 'libs.json'), 'utf8'));

        await projects.setLibraries(dir, ['solo', 'extra']);
        assert.deepEqual(await applied(), { libraries: ['g:solo:1.21.1', 'g:extra:1.21.1', 'g:base:1.21.1'], removed: [] });
        assert.deepEqual((await projects.listLibraries(dir)).map(l => [l.id, l.installed, l.version]),
            [['solo', true, 'solo-1.21.1'], ['extra', true, 'extra-1.21.1']]);

        const plan = await projects.planChange(dir, 'toy', '26.1');
        assert.ok(plan.changes.some(c => c.id === 'library:solo' && c.to === 'solo-26.1'));
        assert.ok(plan.changes.some(c => c.id === 'library:base' && c.kind === 'removed'));
        assert.ok(plan.warnings.some(w => w.en.includes('extra')));

        await projects.applyChange(dir, 'toy', '26.1');
        assert.deepEqual(await applied(), { libraries: ['g:solo:26.1'], removed: ['extra_mod', 'base_mod'] });
        await assert.rejects(projects.setLibraries(dir, ['extra']), (e: ProjectError) => e.code === 'LIBRARY_UNAVAILABLE');
        await projects.setLibraries(dir, []);
        assert.deepEqual(await applied(), { libraries: [], removed: ['solo_mod'] });
    });
});
