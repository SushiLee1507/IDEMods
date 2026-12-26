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
    kind: 'loader' | 'templates' | 'libraries' | 'feature';
    displayName: string;
    /** Ruta del JavaScript de entrada, relativa a la carpeta del módulo. */
    main: string;
    /** Versión de `MODULE_API_VERSION` para la que se escribió. */
    apiVersion: number;
    /** Solo módulos `loader`: ID del loader que aporta (`fabric`, `neoforge`…). */
    loader?: string;
    /** Solo módulos `templates`: loaders para los que sirven sus plantillas. */
    loaders?: string[];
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
    /** ID del mod, por ejemplo `mi_primer_mod`. */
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
    /** Dónde va el código que genera Acceso rápido; sin esto, el loader no lo admite. */
    codeLayout?(projectDir: string): Promise<CodeLayout | undefined>;
    /**
     * Deja en el proyecto exactamente estas librerías de terceros (RF-14); sin esto, el
     * loader no las admite. `removedModIds`: las que estaban antes y ya no.
     */
    applyLibraries?(projectDir: string, libraries: ResolvedLibrary[], removedModIds: string[]): Promise<void>;
    /** `false` si las librerías no funcionan con esa versión de Minecraft. */
    supportsLibraries?(minecraftVersion: string): boolean;
}

/** Mod que otros mods usan como dependencia (RF-14). */
export interface LibraryInfo {
    /** Clave estable, por ejemplo `geckolib`. */
    id: string;
    name: string;
    description: LocalizedText;
    /** Página con su documentación. */
    url: string;
}

/** Una librería con la versión concreta para un loader y una versión de Minecraft. */
export interface ResolvedLibrary {
    id: string;
    name: string;
    version: string;
    /** ID con el que la conoce el juego, si el mod no funciona sin ella: se declara obligatoria. */
    modId?: string;
    /** Coordenadas de Maven, por ejemplo `maven.modrinth:geckolib:abc123`. */
    notation: string;
    repository: { name: string; url: string; group: string };
}

export interface LibrariesModule {
    id: string;
    listLibraries(): LibraryInfo[];
    /** Versiones para esa combinación, con lo que cada una necesite. Sin las que no existan. */
    resolve(ids: string[], loader: string, minecraftVersion: string): Promise<ResolvedLibrary[]>;
}

/** Lo que exporta el JavaScript de entrada de un módulo de tipo `libraries`. */
export type LibrariesActivate = (context: ModuleContext) => LibrariesModule | Promise<LibrariesModule>;

/** Lo que exporta el JavaScript de entrada de un módulo de tipo `loader`. */
export type LoaderActivate = (context: ModuleContext) => LoaderModule | Promise<LoaderModule>;

/** Método de una clase del usuario desde el que se registra lo que crea Acceso rápido. */
export interface EntryPoint {
    /** Archivo .java, relativo al proyecto. */
    file: string;
    /** Nombre del método, o `<init>` para el constructor de la clase. */
    method: string;
    /** Variable del método que necesitan las plantillas para registrar cosas (NeoForge y Forge). */
    argument?: string;
}

/** Carpetas (relativas al proyecto, con `/`) y clases donde encajan las plantillas. */
export interface CodeLayout {
    packageName: string;
    java: string;
    /** Igual que `java` si el proyecto no separa el código de cliente. */
    clientJava: string;
    resources: string;
    main?: EntryPoint;
    client?: EntryPoint;
}

/** Plantilla de Acceso rápido (RF-07). */
export interface QuickTemplate {
    id: string;
    name: LocalizedText;
    description: LocalizedText;
    /** Nombre de ejemplo para el formulario. */
    example: LocalizedText;
    /** Icono de la fuente Codicons, por ejemplo `symbol-method`. */
    icon: string;
    /** Título bajo el que se agrupa en Acceso rápido. */
    group?: LocalizedText;
}

export interface TemplateRequest {
    templateId: string;
    /** Loader del proyecto, para los módulos que sirven a varios. */
    loader: string;
    minecraftVersion: string;
    modId: string;
    layout: CodeLayout;
    /** Nombre visible en el juego, por ejemplo `Bloque de Rubí`. */
    name: string;
    /** ID dentro del mod, por ejemplo `bloque_de_rubi`. */
    elementId: string;
    /** `BloqueDeRubi`; cada plantilla le añade su sufijo. */
    className: string;
    /** Idioma de los comentarios del código (`es`, `en`…). */
    locale: string;
}

export interface RegistrationCall {
    where: 'main' | 'client';
    /** Clase que hay que importar. */
    className: string;
    /** Instrucción, por ejemplo `RubiBlock.register();`. */
    statement: string;
}

export interface TemplateOutput {
    /** Archivos nuevos (rutas relativas al proyecto). Nunca sobrescriben los existentes. */
    files: Array<{ path: string; content: string | Uint8Array }>;
    /** JSON que se combinan con los del proyecto (traducciones, etiquetas). */
    mergeJson: Array<{ path: string; value: Record<string, unknown> }>;
    /** Texto que se añade al final de un archivo del proyecto, una sola vez (si no contiene ya `marker`). */
    appendText?: Array<{ path: string; marker: string; text: string }>;
    calls: RegistrationCall[];
    /** Archivo que se abre al terminar. */
    open: string;
}

export interface TemplateModule {
    id: string;
    /** Vacío si no hay plantillas para esa versión de Minecraft. */
    listTemplates(minecraftVersion: string, loader?: string): QuickTemplate[];
    generate(request: TemplateRequest): TemplateOutput;
}

/** Lo que exporta el JavaScript de entrada de un módulo de tipo `templates`. */
export type TemplatesActivate = (context: ModuleContext) => TemplateModule | Promise<TemplateModule>;
