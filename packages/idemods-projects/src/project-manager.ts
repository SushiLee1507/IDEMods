import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
    DependencyChange, DependencySet, diffDependencies, GameVersion, GradleTasks, LibraryInfo, LoaderModule, LocalizedText, modIdProblems, NamingProblem, NewModSpec,
    packageNameProblems, ProjectSnapshot, ResolvedLibrary
} from 'idemods-module-api';
import { ProjectError } from './errors.js';
import { LoaderInfo, ModuleHost } from './module-host.js';

/** Marca que identifica una carpeta como proyecto de IDEMods. */
export const PROJECT_FILE = path.join('.idemods', 'project.json');

export interface ProjectFile {
    schema: 1;
    loader: string;
    modId: string;
    name: string;
    minecraftVersion: string;
    /** Librerías comunes que gestiona IDEMods (RF-14). */
    libraries?: ProjectLibrary[];
}

export interface ProjectLibrary {
    id: string;
    name: string;
    version: string;
    modId?: string;
    /** La trajo otra librería; el usuario no la eligió. */
    implied?: boolean;
}

export interface LibraryStatus extends LibraryInfo {
    installed: boolean;
    /** Versión para el Minecraft del proyecto; sin ella, no hay ninguna. */
    version?: string;
}

export interface ProjectInfo extends ProjectSnapshot {
    dir: string;
    tasks: GradleTasks;
}

export interface ChangePlan {
    current: DependencySet;
    next: DependencySet;
    changes: DependencyChange[];
    warnings: LocalizedText[];
}

export type SpecProblems = Partial<Record<'name' | 'modId' | 'packageName' | 'minecraftVersion' | 'loader', NamingProblem[]>>;

export interface ProjectManagerOptions {
    host: ModuleHost;
}

/**
 * Crea, lee y reconfigura proyectos de mods delegando todo lo específico de cada
 * loader en su módulo (RF-02 a RF-05).
 */
export class ProjectManager {
    constructor(protected readonly options: ProjectManagerOptions) { }

    get host(): ModuleHost {
        return this.options.host;
    }

    listLoaders(): Promise<LoaderInfo[]> {
        return this.host.listLoaders();
    }

    async listGameVersions(loaderId: string, includeUnstable = false): Promise<GameVersion[]> {
        return (await this.host.getLoader(loaderId)).listGameVersions({ includeUnstable });
    }

    async resolveDependencies(loaderId: string, minecraftVersion: string): Promise<DependencySet> {
        return (await this.host.getLoader(loaderId)).resolveDependencies(minecraftVersion);
    }

    validateSpec(spec: NewModSpec): SpecProblems {
        const problems: SpecProblems = {};
        if (!spec.name.trim()) {
            problems.name = ['EMPTY'];
        }
        const modId = modIdProblems(spec.modId);
        if (modId.length) {
            problems.modId = modId;
        }
        const pkg = packageNameProblems(spec.packageName);
        if (pkg.length) {
            problems.packageName = pkg;
        }
        if (!spec.minecraftVersion) {
            problems.minecraftVersion = ['EMPTY'];
        }
        if (!spec.loader) {
            problems.loader = ['EMPTY'];
        }
        return problems;
    }

    /**
     * Crea el proyecto en `<parentDir>/<modId>`. Se genera en una carpeta temporal y
     * solo se renombra al final, así nunca queda un proyecto a medias.
     */
    async createProject(spec: NewModSpec, parentDir: string): Promise<ProjectInfo> {
        const problems = this.validateSpec(spec);
        if (Object.keys(problems).length) {
            throw new ProjectError('INVALID_SPEC', 'Los datos del mod no son válidos', { problems });
        }
        const target = path.join(parentDir, spec.modId);
        if (await isNonEmptyDir(target)) {
            throw new ProjectError('TARGET_EXISTS', `Ya existe una carpeta con contenido en ${target}`, { target });
        }
        const loader = await this.host.getLoader(spec.loader);
        const dependencies = await loader.resolveDependencies(spec.minecraftVersion);

        await fsp.mkdir(parentDir, { recursive: true });
        const staging = path.join(parentDir, `.${spec.modId}.idemods-${crypto.randomUUID().slice(0, 8)}`);
        try {
            await fsp.mkdir(staging);
            await loader.createProject(spec, staging, dependencies);
            await writeProjectFile(staging, {
                schema: 1, loader: spec.loader, modId: spec.modId, name: spec.name, minecraftVersion: dependencies.minecraft
            });
            await fsp.rm(target, { recursive: true, force: true });
            await fsp.rename(staging, target);
        } catch (error) {
            await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
            throw error;
        }
        const info = await this.readProject(target);
        if (!info) {
            throw new ProjectError('MODULE_FAILED', 'El módulo creó un proyecto que no sabe leer', { target });
        }
        return info;
    }

    /** `undefined` si la carpeta no es un proyecto de IDEMods. */
    async readProject(dir: string): Promise<ProjectInfo | undefined> {
        const file = await readProjectFile(dir);
        if (!file) {
            return undefined;
        }
        const loader = await this.host.getLoader(file.loader);
        const snapshot = await loader.readProject(dir);
        if (!snapshot) {
            return undefined;
        }
        return { ...snapshot, dir, tasks: loader.tasks };
    }

    /** Qué cambiaría al pasar a otro loader o versión, sin tocar nada (RF-04, CU-02). */
    async planChange(dir: string, loaderId: string, minecraftVersion: string): Promise<ChangePlan> {
        const current = await this.requireProject(dir);
        if (loaderId !== current.loader) {
            throw new ProjectError('LOADER_CHANGE_UNSUPPORTED',
                'Cambiar de loader en un proyecto existente todavía no está disponible', { from: current.loader, to: loaderId });
        }
        const loader = await this.host.getLoader(loaderId);
        const next = await loader.resolveDependencies(minecraftVersion);
        const used = (await readProjectFile(dir))?.libraries ?? [];
        const resolved = await this.resolveLibraries(used, loaderId, minecraftVersion);
        const warnings = loader.compatibilityWarnings(current.dependencies, next);
        const missing = used.filter(l => !l.implied && !resolved.some(r => r.id === l.id));
        if (missing.length) {
            const names = missing.map(l => l.name).join(', ');
            warnings.push({
                en: `There is no version of ${names} for Minecraft ${minecraftVersion}: it will be removed from the project, and the code that uses it will stop compiling.`,
                es: `No hay versión de ${names} para Minecraft ${minecraftVersion}: se quitará del proyecto y el código que la use dejará de compilar.`
            });
        }
        return {
            current: current.dependencies,
            next,
            changes: diffDependencies(withLibraries(current.dependencies, used), withLibraries(next, resolved)),
            warnings
        };
    }

    protected async resolveLibraries(libraries: Array<{ id: string; implied?: boolean }>, loaderId: string, minecraftVersion: string): Promise<ResolvedLibrary[]> {
        const chosen = libraries.filter(l => !l.implied).map(l => l.id);
        const loader = await this.host.getLoader(loaderId);
        if (!chosen.length || !loader.applyLibraries || loader.supportsLibraries?.(minecraftVersion) === false) {
            return [];
        }
        return await (await this.host.getLibraries())?.resolve(chosen, loaderId, minecraftVersion) ?? [];
    }

    /** Librerías comunes disponibles para el proyecto. Vacío si su loader o versión no las admite. */
    async listLibraries(dir: string): Promise<LibraryStatus[]> {
        const project = await this.requireProject(dir);
        const { minecraft } = project.dependencies;
        const loader = await this.host.getLoader(project.loader);
        const module = await this.host.getLibraries();
        if (!module || !loader.applyLibraries || loader.supportsLibraries?.(minecraft) === false) {
            return [];
        }
        const infos = module.listLibraries();
        const resolved = await module.resolve(infos.map(i => i.id), project.loader, minecraft);
        const used = (await readProjectFile(dir))?.libraries ?? [];
        return infos.map(info => ({
            ...info,
            installed: used.some(l => l.id === info.id && !l.implied),
            version: resolved.find(r => r.id === info.id)?.version
        }));
    }

    /** Deja en el proyecto exactamente estas librerías, con la versión que toque. */
    async setLibraries(dir: string, ids: string[]): Promise<void> {
        const project = await this.requireProject(dir);
        const loader = await this.host.getLoader(project.loader);
        const resolved = await this.resolveLibraries(ids.map(id => ({ id })), project.loader, project.dependencies.minecraft);
        const missing = ids.filter(id => !resolved.some(r => r.id === id));
        if (missing.length) {
            throw new ProjectError('LIBRARY_UNAVAILABLE', `No hay versión de ${missing.join(', ')} para este proyecto`, { missing });
        }
        await this.writeLibraries(dir, loader, resolved, new Set(ids));
    }

    protected async writeLibraries(dir: string, loader: LoaderModule, resolved: ResolvedLibrary[], chosen: Set<string>): Promise<void> {
        const file = (await readProjectFile(dir))!;
        const before = file.libraries ?? [];
        if (!before.length && !resolved.length) {
            return;
        }
        const removed = before.flatMap(l => l.modId && !resolved.some(r => r.modId === l.modId) ? [l.modId] : []);
        await loader.applyLibraries?.(dir, resolved, removed);
        await writeProjectFile(dir, {
            ...file,
            libraries: resolved.map(({ id, name, version, modId }) => ({ id, name, version, modId, implied: chosen.has(id) ? undefined : true }))
        });
    }

    async applyChange(dir: string, loaderId: string, minecraftVersion: string): Promise<ProjectInfo> {
        const plan = await this.planChange(dir, loaderId, minecraftVersion);
        const loader = await this.host.getLoader(loaderId);
        const file = (await readProjectFile(dir))!;
        const used = file.libraries ?? [];
        // Antes de tocar nada: si falla la red, el proyecto se queda como estaba.
        const libraries = await this.resolveLibraries(used, loaderId, minecraftVersion);
        await loader.applyDependencies(dir, plan.next);
        await writeProjectFile(dir, { ...file, minecraftVersion: plan.next.minecraft });
        await this.writeLibraries(dir, loader, libraries, new Set(used.filter(l => !l.implied).map(l => l.id)));
        return this.requireProject(dir);
    }

    async requireProject(dir: string): Promise<ProjectInfo> {
        const info = await this.readProject(dir);
        if (!info) {
            throw new ProjectError('NOT_A_PROJECT', `${dir} no es un proyecto de IDEMods`, { dir });
        }
        return info;
    }
}

function withLibraries(set: DependencySet, libraries: Array<{ id: string; name: string; version: string }>): DependencySet {
    return { ...set, entries: [...set.entries, ...libraries.map(l => ({ id: `library:${l.id}`, label: l.name, version: l.version }))] };
}

export async function readProjectFile(dir: string): Promise<ProjectFile | undefined> {
    try {
        const file = JSON.parse(await fsp.readFile(path.join(dir, PROJECT_FILE), 'utf8')) as ProjectFile;
        return file?.schema === 1 && typeof file.loader === 'string' ? file : undefined;
    } catch {
        return undefined;
    }
}

async function writeProjectFile(dir: string, file: ProjectFile): Promise<void> {
    const target = path.join(dir, PROJECT_FILE);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, `${JSON.stringify(file, undefined, 2)}\n`, 'utf8');
}

async function isNonEmptyDir(dir: string): Promise<boolean> {
    try {
        return (await fsp.readdir(dir)).length > 0;
    } catch {
        return false;
    }
}
