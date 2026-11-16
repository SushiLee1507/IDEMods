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

    test('la carpeta del usuario tiene prioridad sobre la incluida con la app', async () => {
        const user = await tmp();
        const bundled = await tmp();
        await writeModule(user, 'loader-toy', { ...TOY_MANIFEST, version: '2.0.0', displayName: 'Toy (actualizado)' });
        await writeModule(bundled, 'loader-toy', TOY_MANIFEST);
        const host = new ModuleHost({ searchPaths: [user, bundled], createContext: context });
        assert.equal((await host.listLoaders())[0].displayName, 'Toy (actualizado)');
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
    const spec = { name: 'Mi Mod', modId: 'mi-mod', packageName: 'com.ejemplo.mimod', loader: 'toy', minecraftVersion: '1.21.1' };

    test('RF-05: crea el proyecto en <carpeta>/<id> y lo reconoce', async () => {
        const pm = await manager();
        const parent = await tmp();
        const info = await pm.createProject(spec, parent);
        assert.equal(info.dir, path.join(parent, 'mi-mod'));
        assert.equal(info.dependencies.minecraft, '1.21.1');
        assert.deepEqual(await fsp.readdir(parent), ['mi-mod'], 'no deja carpetas temporales');
        assert.equal((await pm.readProject(info.dir))?.modId, 'mi-mod');
        assert.equal(await pm.readProject(parent), undefined);
    });

    test('no sobrescribe una carpeta con contenido', async () => {
        const pm = await manager();
        const parent = await tmp();
        await fsp.mkdir(path.join(parent, 'mi-mod'));
        await fsp.writeFile(path.join(parent, 'mi-mod', 'importante.txt'), 'no borrar');
        await assert.rejects(pm.createProject(spec, parent), (e: unknown) => e instanceof ProjectError && e.code === 'TARGET_EXISTS');
        assert.equal(await fsp.readFile(path.join(parent, 'mi-mod', 'importante.txt'), 'utf8'), 'no borrar');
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
