import type { DependencyChange, DependencySet, GameVersion, LocalizedText, NamingProblem, NewModSpec } from 'idemods-module-api';

/** Contrato entre la interfaz y el backend para crear y reconfigurar proyectos (RF-02 a RF-05). */
export const PROJECT_SERVICE_PATH = '/services/idemods/projects';
export const ProjectService = Symbol('ProjectService');

export interface ServiceError {
    /** Código estable que la interfaz traduce (`TARGET_EXISTS`, `NETWORK`…). */
    code: string;
    message: string;
    detail?: Record<string, unknown>;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: ServiceError };

export interface LoaderInfoDto {
    id: string;
    displayName: string;
}

export interface ProjectInfoDto {
    /** URI `file://` de la carpeta del proyecto. */
    uri: string;
    loader: string;
    loaderName: string;
    modId: string;
    name: string;
    dependencies: DependencySet;
}

export interface ChangePlanDto {
    current: DependencySet;
    next: DependencySet;
    changes: DependencyChange[];
    warnings: LocalizedText[];
}

export type SpecProblemsDto = Partial<Record<keyof NewModSpec, NamingProblem[]>>;

export interface ProjectService {
    listLoaders(): Promise<Result<LoaderInfoDto[]>>;
    listGameVersions(loader: string, includeUnstable: boolean): Promise<Result<GameVersion[]>>;
    resolveDependencies(loader: string, minecraftVersion: string): Promise<Result<DependencySet>>;
    /** Crea `<parentUri>/<modId>` e instala el JDK que haga falta (RF-03, RF-05). */
    createProject(spec: NewModSpec, parentUri: string): Promise<Result<ProjectInfoDto>>;
    /** `undefined` si la carpeta no es un proyecto de IDEMods. */
    readProject(uri: string): Promise<ProjectInfoDto | undefined>;
    planChange(uri: string, loader: string, minecraftVersion: string): Promise<Result<ChangePlanDto>>;
    applyChange(uri: string, loader: string, minecraftVersion: string): Promise<Result<ProjectInfoDto>>;
    /** Carpeta sugerida para proyectos nuevos (por ejemplo, Documentos\IDEMods). */
    defaultProjectsFolder(): Promise<string>;
    /** `true` si la carpeta existe y tiene contenido. */
    folderHasContent(uri: string): Promise<boolean>;
}
