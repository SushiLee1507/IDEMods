import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { compareVersions, LibrariesModule, LoaderModule, MODULE_API_VERSION, ModuleContext, ModuleManifest, TemplateModule } from 'idemods-module-api';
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
     * Carpetas donde buscar módulos. Si dos tienen el mismo `id` gana la versión más
     * nueva y, a igual versión, la primera carpeta: así vale tanto un módulo actualizado
     * por el usuario como uno más reciente que venga con una actualización del IDE.
     */
    searchPaths: string[];
    /** Carpetas que ganan siempre, sea cual sea la versión (desarrollo de módulos). */
    overridePaths?: string[];
    createContext: (module: DiscoveredModule) => ModuleContext;
}

const LOADER_METHODS: Array<keyof LoaderModule> = [
    'listGameVersions', 'resolveDependencies', 'compatibilityWarnings', 'createProject', 'readProject', 'applyDependencies'
];

const TEMPLATE_METHODS: Array<keyof TemplateModule> = ['listTemplates', 'generate'];
const LIBRARIES_METHODS: Array<keyof LibrariesModule> = ['listLibraries', 'resolve'];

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
    protected libraries: Promise<LibrariesModule | undefined> | undefined;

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
        this.libraries = undefined;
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

    /** Catálogo de librerías comunes, si hay un módulo que lo aporte. */
    getLibraries(): Promise<LibrariesModule | undefined> {
        if (!this.libraries) {
            const loading = this.activateLibraries();
            this.libraries = loading;
            loading.catch(() => { this.libraries = undefined; });
        }
        return this.libraries;
    }

    protected async activateLibraries(): Promise<LibrariesModule | undefined> {
        const module = (await this.discover()).modules.find(m => m.manifest.kind === 'libraries');
        return module && this.activate<LibrariesModule>(module, LIBRARIES_METHODS);
    }

    protected async activate<T extends object>(module: DiscoveredModule, methods: Array<keyof T>): Promise<T> {
        const { id, main, version } = module.manifest;
        const entry = path.resolve(module.dir, main);
        // La versión en la dirección hace que, tras actualizar un módulo, se cargue el código nuevo.
        let exported: { activate?: (context: ModuleContext) => T | Promise<T> };
        try {
            exported = await import(`${pathToFileURL(entry).href}?v=${encodeURIComponent(version)}`);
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
        const overrides = this.options.overridePaths ?? [];
        for (const searchPath of [...overrides, ...this.options.searchPaths]) {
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
                const current = modules.get(result.id);
                const pinned = current && overrides.includes(path.dirname(current.dir));
                if (!current || (!pinned && compareVersions(result.version, current.manifest.version) > 0)) {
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
