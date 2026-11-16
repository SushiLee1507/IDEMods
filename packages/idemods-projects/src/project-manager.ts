import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
    DependencyChange, DependencySet, diffDependencies, GameVersion, GradleTasks, LocalizedText, modIdProblems, NamingProblem, NewModSpec,
    packageNameProblems, ProjectSnapshot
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
        return {
            current: current.dependencies,
            next,
            changes: diffDependencies(current.dependencies, next),
            warnings: loader.compatibilityWarnings(current.dependencies, next)
        };
    }

    async applyChange(dir: string, loaderId: string, minecraftVersion: string): Promise<ProjectInfo> {
        const plan = await this.planChange(dir, loaderId, minecraftVersion);
        const loader = await this.host.getLoader(loaderId);
        await loader.applyDependencies(dir, plan.next);
        const file = (await readProjectFile(dir))!;
        await writeProjectFile(dir, { ...file, minecraftVersion: plan.next.minecraft });
        return this.requireProject(dir);
    }

    protected async requireProject(dir: string): Promise<ProjectInfo> {
        const info = await this.readProject(dir);
        if (!info) {
            throw new ProjectError('NOT_A_PROJECT', `${dir} no es un proyecto de IDEMods`, { dir });
        }
        return info;
    }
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
