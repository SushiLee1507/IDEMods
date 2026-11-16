/**
 * Contrato entre el núcleo de IDEMods y sus módulos (RF-17, RNF-04).
 *
 * Un módulo es una carpeta con `module.json` y un archivo JavaScript que exporta
 * `activate(context)`. Añadir un módulo nuevo no requiere tocar el núcleo.
 *
 * Este archivo solo contiene tipos y funciones puras: lo usan tanto la interfaz
 * (navegador) como el backend (Node).
 */

/** Versión del contrato. Sube solo con cambios incompatibles. */
export const MODULE_API_VERSION = 1;

/** Texto traducido: `en` es obligatorio y sirve de respaldo para otros idiomas. */
export type LocalizedText = { en: string } & Record<string, string>;

export interface ModuleManifest {
    /** Identificador único, por ejemplo `loader-fabric`. */
    id: string;
    version: string;
    kind: 'loader' | 'templates' | 'feature';
    displayName: string;
    /** Ruta del JavaScript de entrada, relativa a la carpeta del módulo. */
    main: string;
    /** Versión de `MODULE_API_VERSION` para la que se escribió. */
    apiVersion: number;
    /** Solo módulos `loader`: ID del loader que aporta (`fabric`, `neoforge`…). */
    loader?: string;
}

export interface ModuleLogger {
    info(message: string): void;
    warn(message: string): void;
    error(message: string): void;
}

/** Servicios que el núcleo ofrece a cada módulo. */
export interface ModuleContext {
    /** Carpeta del módulo (para leer sus plantillas y metadatos). */
    moduleDir: string;
    /** GET de JSON por HTTPS. */
    fetchJson<T = unknown>(url: string): Promise<T>;
    /** GET de texto por HTTPS. */
    fetchText(url: string): Promise<string>;
    /** Versión de Java que pide una versión de Minecraft según Mojang. */
    javaMajorForMinecraft(minecraftVersion: string): Promise<number>;
    log: ModuleLogger;
}

export interface GameVersion {
    id: string;
    /** `false` para snapshots, pre-releases y release candidates. */
    stable: boolean;
}

export interface DependencyEntry {
    /** Clave estable, por ejemplo `fabric-api`. */
    id: string;
    label: string;
    version: string;
}

/** Todo lo que un proyecto necesita para una combinación loader + versión (RF-03). */
export interface DependencySet {
    loader: string;
    minecraft: string;
    /** Versión de Java con la que se juega y compila esa versión de Minecraft. */
    java: number;
    entries: DependencyEntry[];
}

export type DependencyChangeKind = 'added' | 'removed' | 'changed';

export interface DependencyChange {
    id: string;
    label: string;
    kind: DependencyChangeKind;
    from?: string;
    to?: string;
}

export interface NewModSpec {
    /** Nombre visible, por ejemplo `Mi Primer Mod`. */
    name: string;
    /** ID del mod, por ejemplo `mi-primer-mod`. */
    modId: string;
    /** Paquete Java, por ejemplo `com.ejemplo.miprimermod`. */
    packageName: string;
    loader: string;
    minecraftVersion: string;
    description?: string;
    author?: string;
}

/** Lo que el módulo sabe leer de un proyecto existente. */
export interface ProjectSnapshot {
    loader: string;
    modId: string;
    name: string;
    dependencies: DependencySet;
}

export interface GradleTasks {
    run: string;
    debug: string;
    build: string;
    /** Patrón (relativo al proyecto) del .jar final, por ejemplo `build/libs/*.jar`. */
    artifactGlob: string;
    /** Sufijos de .jar que no son el mod (fuentes, dev…). */
    excludeArtifactSuffixes: string[];
}

export interface LoaderModule {
    id: string;
    displayName: string;
    listGameVersions(options: { includeUnstable: boolean }): Promise<GameVersion[]>;
    resolveDependencies(minecraftVersion: string): Promise<DependencySet>;
    /** Avisos sobre el código del usuario al pasar de una versión a otra (CU-02, paso 2). */
    compatibilityWarnings(from: DependencySet, to: DependencySet): LocalizedText[];
    createProject(spec: NewModSpec, targetDir: string, dependencies: DependencySet): Promise<void>;
    readProject(projectDir: string): Promise<ProjectSnapshot | undefined>;
    applyDependencies(projectDir: string, dependencies: DependencySet): Promise<void>;
    tasks: GradleTasks;
}

/** Lo que exporta el JavaScript de entrada de un módulo de tipo `loader`. */
export type LoaderActivate = (context: ModuleContext) => LoaderModule | Promise<LoaderModule>;
