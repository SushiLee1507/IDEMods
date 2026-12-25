import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LoaderModule, MODULE_API_VERSION, ModuleContext, ModuleManifest, TemplateModule } from 'idemods-module-api';
import { ProjectError } from './errors.js';

export interface DiscoveredModule {
    manifest: ModuleManifest;
    dir: string;
}

export interface ModuleLoadProblem {
    dir: string;
    message: string;
}

export interface LoaderInfo {
    id: string;
    displayName: string;
    moduleId: string;
}

export interface ModuleHostOptions {
    /**
     * Carpetas donde buscar módulos, por prioridad: si dos tienen el mismo `id`,
     * gana la primera (así una versión actualizada en la carpeta del usuario
     * sustituye a la incluida con la app).
     */
    searchPaths: string[];
    createContext: (module: DiscoveredModule) => ModuleContext;
}

const LOADER_METHODS: Array<keyof LoaderModule> = [
    'listGameVersions', 'resolveDependencies', 'compatibilityWarnings', 'createProject', 'readProject', 'applyDependencies'
];

const TEMPLATE_METHODS: Array<keyof TemplateModule> = ['listTemplates', 'generate'];

/**
 * Descubre y carga módulos en tiempo de ejecución (RF-17, RNF-04). El núcleo no
 * conoce ningún loader concreto: todo llega por aquí.
 *
 * En la v1 solo se cargan módulos propios; abrirlo a terceros requerirá firma y
 * un modelo de permisos, porque el código de un módulo corre con los permisos del IDE.
 */
export class ModuleHost {
    protected discovered: Promise<{ modules: DiscoveredModule[]; problems: ModuleLoadProblem[] }> | undefined;
    protected readonly loaders = new Map<string, Promise<LoaderModule>>();
    protected readonly templates = new Map<string, Promise<TemplateModule>>();

    constructor(protected readonly options: ModuleHostOptions) { }

    discover(): Promise<{ modules: DiscoveredModule[]; problems: ModuleLoadProblem[] }> {
        this.discovered ??= this.doDiscover();
        return this.discovered;
    }

    /** Olvida lo descubierto (por ejemplo, tras instalar o actualizar un módulo). */
    refresh(): void {
        this.discovered = undefined;
        this.loaders.clear();
        this.templates.clear();
    }

    async listLoaders(): Promise<LoaderInfo[]> {
        const { modules } = await this.discover();
        return modules
            .filter(m => m.manifest.kind === 'loader' && m.manifest.loader)
            .map(m => ({ id: m.manifest.loader!, displayName: m.manifest.displayName, moduleId: m.manifest.id }));
    }

    getLoader(loaderId: string): Promise<LoaderModule> {
        let loader = this.loaders.get(loaderId);
        if (!loader) {
            loader = this.activateLoader(loaderId);
            this.loaders.set(loaderId, loader);
            loader.catch(() => this.loaders.delete(loaderId));
        }
        return loader;
    }

    protected async activateLoader(loaderId: string): Promise<LoaderModule> {
        const { modules } = await this.discover();
        const module = modules.find(m => m.manifest.kind === 'loader' && m.manifest.loader === loaderId);
        if (!module) {
            throw new ProjectError('UNKNOWN_LOADER', `No hay ningún módulo instalado para el loader "${loaderId}"`, { loaderId });
        }
        const loader = await this.activate(module, LOADER_METHODS);
        if (!loader.tasks) {
            throw new ProjectError('MODULE_FAILED', `El módulo ${module.manifest.id} no implementa: tasks`, { moduleId: module.manifest.id });
        }
        return loader;
    }

    /** Módulos de plantillas para un loader. Uno que falle no impide usar los demás. */
    async getTemplateModules(loaderId: string): Promise<TemplateModule[]> {
        const { modules } = await this.discover();
        const loaded = await Promise.allSettled(modules
            .filter(m => m.manifest.kind === 'templates' && m.manifest.loaders?.includes(loaderId))
            .map(m => {
                let templates = this.templates.get(m.manifest.id);
                if (!templates) {
                    templates = this.activate(m, TEMPLATE_METHODS);
                    this.templates.set(m.manifest.id, templates);
                }
                return templates;
            }));
        const failed = loaded.find(r => r.status === 'rejected');
        const ok = loaded.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
        if (!ok.length && failed) {
            throw failed.reason;
        }
        return ok;
    }

    protected async activate<T extends object>(module: DiscoveredModule, methods: Array<keyof T>): Promise<T> {
        const { id, main } = module.manifest;
        const entry = path.resolve(module.dir, main);
        let exported: { activate?: (context: ModuleContext) => T | Promise<T> };
        try {
            exported = await import(pathToFileURL(entry).href);
        } catch (error) {
            throw new ProjectError('MODULE_FAILED', `No se pudo cargar el módulo ${id}: ${(error as Error).message}`, { moduleId: id }, { cause: error });
        }
        if (typeof exported.activate !== 'function') {
            throw new ProjectError('MODULE_FAILED', `El módulo ${id} no exporta activate()`, { moduleId: id });
        }
        const activated = await exported.activate(this.options.createContext(module));
        const missing = methods.filter(method => typeof activated?.[method] !== 'function');
        if (missing.length) {
            throw new ProjectError('MODULE_FAILED', `El módulo ${id} no implementa: ${missing.join(', ')}`, { moduleId: id });
        }
        return activated;
    }

    protected async doDiscover(): Promise<{ modules: DiscoveredModule[]; problems: ModuleLoadProblem[] }> {
        const modules = new Map<string, DiscoveredModule>();
        const problems: ModuleLoadProblem[] = [];
        for (const searchPath of this.options.searchPaths) {
            let entries: string[];
            try {
                entries = (await fsp.readdir(searchPath, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name).sort();
            } catch {
                continue;
            }
            for (const name of entries) {
                const dir = path.join(searchPath, name);
                const result = await readManifest(dir);
                if (result === undefined) {
                    continue;
                }
                if (typeof result === 'string') {
                    problems.push({ dir, message: result });
                    continue;
                }
                if (!modules.has(result.id)) {
                    modules.set(result.id, { manifest: result, dir });
                }
            }
        }
        return { modules: [...modules.values()], problems };
    }
}

/** Devuelve el manifiesto, un mensaje de error, o `undefined` si la carpeta no es un módulo. */
async function readManifest(dir: string): Promise<ModuleManifest | string | undefined> {
    let text: string;
    try {
        text = await fsp.readFile(path.join(dir, 'module.json'), 'utf8');
    } catch {
        return undefined;
    }
    let manifest: Partial<ModuleManifest>;
    try {
        manifest = JSON.parse(text);
    } catch {
        return 'module.json no es JSON válido';
    }
    for (const key of ['id', 'version', 'kind', 'displayName', 'main'] as const) {
        if (typeof manifest[key] !== 'string' || !manifest[key]) {
            return `A module.json le falta "${key}"`;
        }
    }
    if (manifest.apiVersion !== MODULE_API_VERSION) {
        return `El módulo usa la versión ${manifest.apiVersion} de la API y este IDEMods usa la ${MODULE_API_VERSION}`;
    }
    const entry = path.resolve(dir, manifest.main!);
    if (!entry.startsWith(path.resolve(dir) + path.sep)) {
        return '"main" apunta fuera de la carpeta del módulo';
    }
    if (manifest.kind === 'loader' && !manifest.loader) {
        return 'Un módulo de tipo loader debe indicar "loader"';
    }
    if (manifest.kind === 'templates' && !manifest.loaders?.length) {
        return 'Un módulo de plantillas debe indicar "loaders"';
    }
    return manifest as ModuleManifest;
}
