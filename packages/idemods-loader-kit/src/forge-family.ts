import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
    CodeLayout, DependencyEntry, DependencySet, EntryPoint, GameVersion, GradleTasks, LoaderModule, LocalizedText, ModuleContext, NewModSpec,
    ProjectSnapshot, ResolvedLibrary
} from 'idemods-module-api';
import {
    applyGradleVersion, classNameFor, dep, type GradleMeta, plainText, projectWriter, readGradleVersion, readJavaVersion, updateJavaVersion,
    writeGradleWrapper
} from './gradle.js';
import { writeLibraries } from './libraries.js';
import { parseProperties, readText, updateProperties } from './properties.js';
import { compareVersions, fallbackJavaVersion, versionParts } from './versions.js';

/** Versión del loader para una de Minecraft. */
export interface FamilyVersion {
    minecraft: string;
    loader: string;
    /** `false` si el loader aún está en pruebas para esa versión de Minecraft. */
    stable: boolean;
}

export interface FamilyMeta {
    gradle: GradleMeta;
    /** Versión del plugin de Gradle del loader. */
    pluginVersion: string;
}

const JAVA_ROOT = 'src/main/java';
const RESOURCES = 'src/main/resources';
const LIBRARIES_BLOCK = /\n*# idemods:libraries begin[\s\S]*?# idemods:libraries end[^\n]*\n?/;

/**
 * Lo que comparten NeoForge y Forge: una clase con `@Mod`, un `mods.toml` y las versiones
 * en gradle.properties. Cada uno aporta su plugin de Gradle y de dónde salen sus versiones.
 */
export abstract class ForgeFamilyLoader implements LoaderModule {
    abstract readonly id: string;
    abstract readonly displayName: string;
    /** Clave de gradle.properties con la versión del loader. */
    protected abstract readonly versionKey: string;
    /** Clave y nombre visible del plugin de Gradle. */
    protected abstract readonly plugin: { key: string; id: string; label: string };
    /** Tipo de parámetro del constructor del mod que necesitan las plantillas. */
    protected abstract readonly entryType: string;

    readonly tasks: GradleTasks = {
        run: 'runClient',
        debug: 'runClient',
        build: 'build',
        artifactGlob: 'build/libs/*.jar',
        excludeArtifactSuffixes: ['-sources.jar', '-javadoc.jar', '-dev.jar']
    };

    constructor(protected readonly context: ModuleContext, protected readonly meta: FamilyMeta) { }

    /** De la más nueva a la más antigua. */
    protected abstract versions(): Promise<FamilyVersion[]>;
    protected abstract buildGradle(spec: NewModSpec, deps: DependencySet): string;
    protected abstract settingsGradle(spec: NewModSpec): string;
    /** Ruta del archivo que describe el mod, dentro de los recursos. */
    protected abstract tomlPath(minecraftVersion: string): string;
    protected abstract entryCode(minecraftVersion: string): EntryCode;
    /** Cómo se declara en el .toml que una dependencia es obligatoria. */
    protected abstract readonly requiredLine: string;

    async listGameVersions(options: { includeUnstable: boolean }): Promise<GameVersion[]> {
        return (await this.versions())
            .filter(v => options.includeUnstable || v.stable)
            .map(v => ({ id: v.minecraft, stable: v.stable }));
    }

    async resolveDependencies(minecraftVersion: string): Promise<DependencySet> {
        const version = (await this.versions()).find(v => v.minecraft === minecraftVersion);
        if (!version) {
            throw new Error(`${this.displayName} no soporta Minecraft ${minecraftVersion}`);
        }
        const java = await this.context.javaMajorForMinecraft(minecraftVersion).catch(() => fallbackJavaVersion(minecraftVersion));
        return {
            loader: this.id,
            minecraft: minecraftVersion,
            java,
            entries: this.entries(version.loader, this.meta.pluginVersion, this.meta.gradle.version)
        };
    }

    protected entries(loader?: string, plugin?: string, gradle?: string): DependencyEntry[] {
        return [
            { id: this.id, label: this.displayName, version: loader },
            { id: this.plugin.id, label: this.plugin.label, version: plugin },
            { id: 'gradle', label: 'Gradle', version: gradle }
        ].filter((e): e is DependencyEntry => !!e.version);
    }

    compatibilityWarnings(from: DependencySet, to: DependencySet): LocalizedText[] {
        const [fromMajor, fromMinor] = versionParts(from.minecraft);
        const [toMajor, toMinor] = versionParts(to.minecraft);
        const warnings: LocalizedText[] = [];
        if (fromMajor !== toMajor || fromMinor !== toMinor) {
            warnings.push({
                en: 'Game classes and methods change between Minecraft versions; you may need to adjust your code.',
                es: 'Entre versiones de Minecraft cambian clases y métodos del juego; puede que tengas que ajustar tu código.'
            });
        }
        if (this.entryCode(from.minecraft).clientCheck !== this.entryCode(to.minecraft).clientCheck) {
            warnings.push({
                en: `${this.displayName} starts mods in a different way in this version; you will need to adjust the main class.`,
                es: `${this.displayName} arranca los mods de otra forma en esta versión; tendrás que ajustar la clase principal.`
            });
        }
        return warnings;
    }

    async createProject(spec: NewModSpec, targetDir: string, deps: DependencySet): Promise<void> {
        const write = projectWriter(targetDir);
        const className = classNameFor(spec.modId);
        const packagePath = spec.packageName.split('.').join('/');
        await write('settings.gradle', this.settingsGradle(spec));
        await write('build.gradle', this.buildGradle(spec, deps));
        await write('gradle.properties', this.gradleProperties(spec, deps));
        await writeGradleWrapper(targetDir, this.context.moduleDir, this.meta.gradle);
        await write(`${RESOURCES}/${this.tomlPath(deps.minecraft)}`, this.modsToml(spec, deps));
        await write(`${JAVA_ROOT}/${packagePath}/${className}.java`, this.mainClass(spec, deps));
        await write(`${JAVA_ROOT}/${packagePath}/client/${className}Client.java`, this.clientClass(spec, deps));
        for (const [file, content] of Object.entries(this.extraFiles(spec, deps))) {
            await write(file, content);
        }
    }

    protected extraFiles(_spec: NewModSpec, _deps: DependencySet): Record<string, string> {
        return {};
    }

    protected gradleProperties(spec: NewModSpec, deps: DependencySet): string {
        return `# Memoria para Gradle (Minecraft necesita bastante al preparar el proyecto).
org.gradle.jvmargs=-Xmx3G
org.gradle.parallel=true
org.gradle.caching=true
org.gradle.configuration-cache=true

# Versiones de ${this.displayName}. IDEMods las actualiza al cambiar de versión desde la barra superior.
minecraft_version=${deps.minecraft}
${this.versionKey}=${dep(deps, this.id)}
${this.plugin.key}=${dep(deps, this.plugin.id)}

# Propiedades del mod
version=1.0.0
group=${spec.packageName}
`;
    }

    protected modsToml(spec: NewModSpec, deps: DependencySet): string {
        const loaderMajor = dep(deps, this.id)!.split('.')[0];
        return `# Datos del mod que muestra el juego en el menú Mods.
modLoader="javafml"
loaderVersion="[1,)"
license="All Rights Reserved"

[[mods]]
modId="${spec.modId}"
version="\${version}"
displayName="${plainText(spec.name)}"
${spec.author ? `authors="${plainText(spec.author)}"\n` : ''}description="${plainText(spec.description ?? '')}"

[[dependencies.${spec.modId}]]
modId="${this.id}"
${this.requiredLine}
versionRange="[${loaderMajor},)"
ordering="NONE"
side="BOTH"

[[dependencies.${spec.modId}]]
modId="minecraft"
${this.requiredLine}
versionRange="[\${minecraft_version}]"
ordering="NONE"
side="BOTH"
`;
    }

    protected mainClass(spec: NewModSpec, deps: DependencySet): string {
        const code = this.entryCode(deps.minecraft);
        const className = classNameFor(spec.modId);
        const imports = [...code.imports, ...code.mainImports, `${spec.packageName}.client.${className}Client`, 'org.slf4j.Logger', 'org.slf4j.LoggerFactory'];
        return `package ${spec.packageName};

${[...new Set(imports)].sort().map(i => `import ${i};`).join('\n')}

/**
 * Punto de entrada de ${plainText(spec.name)}.
 * El juego crea esta clase una vez, al cargar el mod.
 */
@Mod(${className}.MOD_ID)
public class ${className} {
	/** ID del mod: debe coincidir con "modId" en ${path.posix.basename(this.tomlPath(deps.minecraft))}. */
	public static final String MOD_ID = "${spec.modId}";

	/** Escribe mensajes en el registro del juego (los verás en el panel de logs). */
	public static final Logger LOGGER = LoggerFactory.getLogger(MOD_ID);

	public ${className}(${code.parameter}) {
		// Aquí registrarás tus bloques, objetos y entidades.
		LOGGER.info("${plainText(spec.name)} se ha cargado");

		// El código de cliente no existe en los servidores: solo se llama desde el juego con ventana.
		if (${code.clientCheck}) {
			${className}Client.register(${code.argument});
		}
	}
}
`;
    }

    protected clientClass(spec: NewModSpec, deps: DependencySet): string {
        const code = this.entryCode(deps.minecraft);
        return `package ${spec.packageName}.client;

${[...code.imports].sort().map(i => `import ${i};`).join('\n')}

/**
 * Código que solo se ejecuta en el cliente (el juego con ventana):
 * pantallas, renderizado, teclas, partículas…
 */
public class ${classNameFor(spec.modId)}Client {
	public static void register(${code.parameter}) {
	}
}
`;
    }

    protected async findToml(dir: string): Promise<{ file: string; text: string } | undefined> {
        for (const name of ['neoforge.mods.toml', 'mods.toml']) {
            const file = path.join(dir, RESOURCES, 'META-INF', name);
            const text = await readText(file);
            if (text !== undefined) {
                return { file, text };
            }
        }
        return undefined;
    }

    async readProject(dir: string): Promise<ProjectSnapshot | undefined> {
        const props = parseProperties(await readText(path.join(dir, 'gradle.properties')) ?? '');
        const toml = await this.findToml(dir);
        if (!toml || !props.minecraft_version) {
            return undefined;
        }
        const mod = /^\s*\[\[mods\]\]([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(toml.text)?.[1] ?? '';
        const value = (key: string): string | undefined => new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']*)["']`, 'm').exec(mod)?.[1];
        const modId = value('modId') ?? path.basename(dir);
        return {
            loader: this.id,
            modId,
            name: value('displayName') || modId,
            dependencies: {
                loader: this.id,
                minecraft: props.minecraft_version,
                java: readJavaVersion(await readText(path.join(dir, 'build.gradle')) ?? '') ?? fallbackJavaVersion(props.minecraft_version),
                entries: this.entries(props[this.versionKey], props[this.plugin.key], await readGradleVersion(dir))
            }
        };
    }

    async applyDependencies(dir: string, deps: DependencySet): Promise<void> {
        const propsFile = path.join(dir, 'gradle.properties');
        await fsp.writeFile(propsFile, updateProperties(await fsp.readFile(propsFile, 'utf8'), {
            minecraft_version: deps.minecraft,
            [this.versionKey]: dep(deps, this.id),
            [this.plugin.key]: dep(deps, this.plugin.id)
        }, 'minecraft_version'));
        const buildFile = path.join(dir, 'build.gradle');
        await fsp.writeFile(buildFile, this.updateBuild(updateJavaVersion(await fsp.readFile(buildFile, 'utf8'), deps.java), deps));
        await applyGradleVersion(dir, dep(deps, 'gradle'), this.meta.gradle.distributionSha256);

        const toml = await this.findToml(dir);
        if (toml) {
            const target = path.join(dir, RESOURCES, this.tomlPath(deps.minecraft));
            await fsp.writeFile(target, this.updateToml(toml.text, deps));
            if (path.resolve(target) !== path.resolve(toml.file)) {
                await fsp.rm(toml.file);
            }
        }
    }

    /** Cambios propios de cada loader en build.gradle al cambiar de versión. */
    protected updateBuild(buildGradle: string, _deps: DependencySet): string {
        return buildGradle;
    }

    /** Actualiza la versión mínima del loader; el resto del archivo es del usuario. */
    protected updateToml(text: string, deps: DependencySet): string {
        const major = dep(deps, this.id)!.split('.')[0];
        return text.replace(new RegExp(`(modId\\s*=\\s*"${this.id}"(?:(?!\\[\\[)[\\s\\S])*?versionRange\\s*=\\s*)"[^"]*"`), `$1"[${major},)"`);
    }

    async applyLibraries(dir: string, libraries: ResolvedLibrary[]): Promise<void> {
        await writeLibraries(dir, libraries, 'implementation');
        const toml = await this.findToml(dir);
        const project = await this.readProject(dir);
        if (!toml || !project) {
            return;
        }
        const base = `${toml.text.replace(LIBRARIES_BLOCK, '\n').trimEnd()}\n`;
        const required = libraries.filter(l => l.modId);
        const block = required.map(l => `[[dependencies.${project.modId}]]
modId="${l.modId}"
${this.requiredLine}
versionRange="[0,)"
ordering="AFTER"
side="BOTH"
`).join('\n');
        await fsp.writeFile(toml.file, required.length
            ? `${base}\n# idemods:libraries begin (lo gestiona IDEMods: Archivo > Librerías)\n${block}# idemods:libraries end\n`
            : base);
    }

    /** Busca la clase con `@Mod` y la de cliente que creó IDEMods. */
    async codeLayout(dir: string): Promise<CodeLayout | undefined> {
        const root = path.join(dir, ...JAVA_ROOT.split('/'));
        const files = (await fsp.readdir(root, { recursive: true }).catch(() => [] as string[]))
            .filter(f => f.endsWith('.java')).map(f => f.split(path.sep).join('/')).sort((a, b) => a.length - b.length);
        for (const file of files) {
            const source = await readText(path.join(root, file)) ?? '';
            const packageName = /^\s*package\s+([\w.]+)\s*;/m.exec(source)?.[1];
            if (!packageName || !/^@Mod\s*\(/m.test(source)) {
                continue;
            }
            const className = path.posix.basename(file, '.java');
            const clientFile = `${path.posix.dirname(file)}/client/${className}Client.java`;
            const client = await readText(path.join(root, clientFile));
            return {
                packageName,
                java: JAVA_ROOT,
                clientJava: JAVA_ROOT,
                resources: RESOURCES,
                main: this.entryPoint(`${JAVA_ROOT}/${file}`, source, '<init>', className),
                client: client === undefined ? undefined : this.entryPoint(`${JAVA_ROOT}/${clientFile}`, client, 'register', 'register')
            };
        }
        return undefined;
    }

    /** `undefined` si el método no recibe lo que hace falta para registrar cosas. */
    protected entryPoint(file: string, source: string, method: string, name: string): EntryPoint | undefined {
        const parameters = new RegExp(`\\b(?<!new\\s+)${name}\\s*\\(([^)]*)\\)[^{;]*\\{`).exec(source)?.[1];
        const argument = new RegExp(`\\b(?:${this.entryType})\\s+(\\w+)`).exec(parameters ?? '')?.[1];
        return argument ? { file, method, argument } : undefined;
    }
}

export interface EntryCode {
    /** Imports del parámetro: los usan la clase principal y la de cliente. */
    imports: string[];
    mainImports: string[];
    parameter: string;
    argument: string;
    /** Condición que indica que se está en el cliente. */
    clientCheck: string;
}

/** Una versión por cada Minecraft: la estable más nueva o, si no hay, la última en pruebas. */
export function newestPerMinecraft(versions: FamilyVersion[]): FamilyVersion[] {
    const best = new Map<string, FamilyVersion>();
    for (const version of versions) {
        const current = best.get(version.minecraft);
        if (!current || (version.stable !== current.stable ? version.stable : compareVersions(version.loader, current.loader) > 0)) {
            best.set(version.minecraft, version);
        }
    }
    return [...best.values()].sort((a, b) => compareVersions(b.minecraft, a.minecraft));
}


