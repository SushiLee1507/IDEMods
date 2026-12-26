import fsp from 'node:fs/promises';
import path from 'node:path';
import {
    type EntryCode, type FamilyMeta, type FamilyVersion, ForgeFamilyLoader, javaCompatibility, newestPerMinecraft, sinceVersion
} from 'idemods-loader-kit';
import type { DependencySet, LoaderModule, ModuleContext, NewModSpec } from 'idemods-module-api';

interface ForgeMeta extends FamilyMeta {
    versions: string;
    renamerVersion: string;
}

export async function activate(context: ModuleContext): Promise<LoaderModule> {
    const meta = JSON.parse(await fsp.readFile(path.join(context.moduleDir, 'forge-meta.json'), 'utf8')) as ForgeMeta;
    return new ForgeLoader(context, meta);
}

/** Antes de 1.20.6 el juego usa nombres propios de Forge y el .jar se traduce al compilar. */
export function needsRenamer(minecraftVersion: string): boolean {
    return !sinceVersion(minecraftVersion, '1.20.6');
}

const RENAMER_BLOCK = /\n*\/\/ idemods:renamer begin[\s\S]*?\/\/ idemods:renamer end\n?/;
const LAUNCHER_BLOCK = /\n*\/\/ idemods:launcher begin[\s\S]*?\/\/ idemods:launcher end\n?/;
const RENAMER_PLUGIN = /^\s*id 'net\.minecraftforge\.renamer'.*\r?\n/m;

class ForgeLoader extends ForgeFamilyLoader {
    readonly id = 'forge';
    readonly displayName = 'Forge';
    protected readonly versionKey = 'forge_version';
    protected readonly plugin = { key: 'forgegradle_version', id: 'forgegradle', label: 'ForgeGradle' };
    protected readonly entryType = 'FMLJavaModLoadingContext';
    protected readonly requiredLine = 'mandatory=true';

    constructor(context: ModuleContext, protected override readonly meta: ForgeMeta) {
        super(context, meta);
        // El .jar sin traducir no funciona fuera de IDEMods.
        this.tasks.excludeArtifactSuffixes.push('-unobfuscated.jar');
    }

    protected async versions(): Promise<FamilyVersion[]> {
        const { promos } = await this.context.fetchJson<{ promos: Record<string, string> }>(this.meta.versions);
        return newestPerMinecraft(Object.entries(promos).flatMap(([key, loader]) => {
            const match = /^(\d+\.\d+(?:\.\d+)?)-(latest|recommended)$/.exec(key);
            // ForgeGradle 7 funciona desde 1.20.1.
            return match && sinceVersion(match[1], '1.20.1') ? [{ minecraft: match[1], loader, stable: match[2] === 'recommended' }] : [];
        }));
    }

    protected tomlPath(): string {
        return 'META-INF/mods.toml';
    }

    supportsLibraries(minecraftVersion: string): boolean {
        return !needsRenamer(minecraftVersion);
    }

    protected settingsGradle(spec: NewModSpec): string {
        return `pluginManagement {
	repositories {
		gradlePluginPortal()
		maven {
			name = 'Forge'
			url = 'https://maven.minecraftforge.net/'
		}
	}
}

// Debe coincidir con el ID del mod
rootProject.name = '${spec.modId}'
`;
    }

    protected buildGradle(spec: NewModSpec, deps: DependencySet): string {
        const compat = javaCompatibility(deps.java);
        return this.updateBuild(`plugins {
	id 'java-library'
	id 'net.minecraftforge.gradle' version "\${forgegradle_version}"
}

minecraft {
	mappings channel: 'official', version: project.minecraft_version

	runs {
		configureEach {
			workingDir = layout.projectDirectory.dir('run')
		}
		register('client')
		register('server') {
			args '--nogui'
		}
	}
}

repositories {
	// Añade aquí repositorios si dependes de otros mods.
	minecraft.mavenizer(it)
	maven fg.forgeMaven
	maven fg.minecraftLibsMaven
	mavenCentral()
}

dependencies {
	// Las versiones están en gradle.properties
	implementation minecraft.dependency("net.minecraftforge:forge:\${project.minecraft_version}-\${project.forge_version}")
}

processResources {
	def values = [version: project.version, minecraft_version: project.minecraft_version]
	inputs.properties values

	filesMatching("META-INF/mods.toml") {
		expand values
	}
}

tasks.withType(JavaCompile).configureEach {
	it.options.encoding = "UTF-8"
	it.options.release = ${deps.java}
}

java {
	withSourcesJar()

	sourceCompatibility = JavaVersion.VERSION_${compat}
	targetCompatibility = JavaVersion.VERSION_${compat}
}
`, deps);
    }

    protected override updateBuild(buildGradle: string, deps: DependencySet): string {
        const base = `${buildGradle.replace(RENAMER_BLOCK, '\n').replace(LAUNCHER_BLOCK, '\n').trimEnd()}\n`.replace(RENAMER_PLUGIN, '') + `
// idemods:launcher begin
// El lanzador del juego pide Java 8, pero funciona con el Java de esta versión del juego.
fgtools.configure('slimelauncher') {
	javaLauncher = javaToolchains.launcherFor {
		languageVersion = JavaLanguageVersion.of(${deps.java})
	}
}

// El editor compila en su propia carpeta: si usara la del juego, dejaría allí un mods.toml sin rellenar.
apply plugin: 'eclipse'
afterEvaluate {
	eclipse.classpath {
		defaultOutputDir = file('bin/default')
		baseSourceOutputDir = file('bin')
	}
}
tasks.configureEach {
	if (name.startsWith('genEclipseRun')) {
		// Archivos .launch para Eclipse: IDEMods no los usa.
		enabled = false
	}
}
// idemods:launcher end
`;
        if (!needsRenamer(deps.minecraft)) {
            return base;
        }
        return `${base.replace(/^(\s*)id 'net\.minecraftforge\.gradle'.*\r?\n/m, `$&\tid 'net.minecraftforge.renamer' version '${this.meta.renamerVersion}'\n`)}
// idemods:renamer begin
// En esta versión de Minecraft el .jar final se traduce a los nombres internos de Forge.
tasks.named('jar', Jar) {
	archiveClassifier = 'unobfuscated'
}

renamer.mappings.from minecraft.dependency.toSrgFile

renamer.classes(tasks.named('jar', Jar)) {
	archiveClassifier = ''
}

// La herramienta pide Java 8, pero funciona con el Java de esta versión del juego.
def renamerJava = javaToolchains.launcherFor {
	languageVersion = JavaLanguageVersion.of(${deps.java})
}
tasks.named('renameJar') {
	javaLauncher = renamerJava
}
// idemods:renamer end
`;
    }

    protected override gradleProperties(spec: NewModSpec, deps: DependencySet): string {
        return `${super.gradleProperties(spec, deps)}
# Junta las clases y los recursos en una carpeta: sin esto, Forge no encuentra el mod al ejecutar.
net.minecraftforge.gradle.merge-source-sets=true
`;
    }

    protected override extraFiles(spec: NewModSpec): Record<string, string> {
        // Forge lo exige para leer texturas y textos; el número solo se comprueba en los packs de recursos.
        return {
            'src/main/resources/pack.mcmeta': `${JSON.stringify({
                pack: { description: `${spec.modId} resources`, pack_format: 15, min_format: 15, max_format: 9999, supported_formats: [15, 9999] }
            }, undefined, 2)}\n`
        };
    }

    protected entryCode(): EntryCode {
        return {
            imports: ['net.minecraftforge.fml.javafmlmod.FMLJavaModLoadingContext'],
            mainImports: ['net.minecraftforge.api.distmarker.Dist', 'net.minecraftforge.fml.common.Mod', 'net.minecraftforge.fml.loading.FMLEnvironment'],
            parameter: 'FMLJavaModLoadingContext context',
            argument: 'context',
            clientCheck: 'FMLEnvironment.dist == Dist.CLIENT'
        };
    }
}
