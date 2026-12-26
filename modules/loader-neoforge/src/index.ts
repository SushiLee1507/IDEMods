import fsp from 'node:fs/promises';
import path from 'node:path';
import {
    type EntryCode, type FamilyMeta, type FamilyVersion, ForgeFamilyLoader, javaCompatibility, newestPerMinecraft, parseMavenVersions, sinceVersion
} from 'idemods-loader-kit';
import type { DependencySet, LoaderModule, ModuleContext, NewModSpec } from 'idemods-module-api';

interface NeoForgeMeta extends FamilyMeta {
    versions: string;
}

export async function activate(context: ModuleContext): Promise<LoaderModule> {
    const meta = JSON.parse(await fsp.readFile(path.join(context.moduleDir, 'neoforge-meta.json'), 'utf8')) as NeoForgeMeta;
    return new NeoForgeLoader(context, meta);
}

/**
 * Versión de Minecraft de una de NeoForge: `21.1.268` → 1.21.1, `26.2.0.95` → 26.2,
 * `26.1.2.130` → 26.1.2. `undefined` para snapshots y versiones especiales.
 */
export function minecraftFor(neoVersion: string): string | undefined {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?(-beta)?$/.exec(neoVersion);
    if (!match || match[1] === '0') {
        return undefined;
    }
    const [, major, minor, third, fourth] = match;
    if (Number(major) >= 26) {
        return fourth === undefined ? undefined : `${major}.${minor}${third === '0' ? '' : `.${third}`}`;
    }
    return `1.${major}${minor === '0' ? '' : `.${minor}`}`;
}

class NeoForgeLoader extends ForgeFamilyLoader {
    readonly id = 'neoforge';
    readonly displayName = 'NeoForge';
    protected readonly versionKey = 'neo_version';
    protected readonly plugin = { key: 'moddev_version', id: 'moddev', label: 'ModDevGradle' };
    protected readonly entryType = 'IEventBus';
    protected readonly requiredLine = 'type="required"';

    constructor(context: ModuleContext, protected override readonly meta: NeoForgeMeta) {
        super(context, meta);
    }

    protected async versions(): Promise<FamilyVersion[]> {
        const all = parseMavenVersions(await this.context.fetchText(this.meta.versions));
        return newestPerMinecraft(all.flatMap(loader => {
            const minecraft = minecraftFor(loader);
            // ModDevGradle, el plugin que usa el módulo, funciona desde 1.20.4.
            return minecraft && sinceVersion(minecraft, '1.20.4') ? [{ minecraft, loader, stable: !loader.endsWith('-beta') }] : [];
        }));
    }

    protected tomlPath(minecraftVersion: string): string {
        return `META-INF/${sinceVersion(minecraftVersion, '1.20.5') ? 'neoforge.mods.toml' : 'mods.toml'}`;
    }

    protected settingsGradle(spec: NewModSpec): string {
        return `pluginManagement {
	repositories {
		maven {
			name = 'NeoForge'
			url = 'https://maven.neoforged.net/releases'
		}
		gradlePluginPortal()
	}
}

// Debe coincidir con el ID del mod
rootProject.name = '${spec.modId}'
`;
    }

    protected buildGradle(spec: NewModSpec, deps: DependencySet): string {
        const compat = javaCompatibility(deps.java);
        return `plugins {
	id 'java-library'
	id 'net.neoforged.moddev' version "\${moddev_version}"
}

repositories {
	// Añade aquí repositorios si dependes de otros mods.
	// ModDevGradle ya incluye los de Minecraft y NeoForge.
}

neoForge {
	// La versión está en gradle.properties
	version = project.neo_version

	runs {
		client {
			client()
		}
		server {
			server()
			programArgument '--nogui'
		}
	}

	mods {
		"${spec.modId}" {
			sourceSet sourceSets.main
		}
	}
}

dependencies {
}

processResources {
	def values = [version: project.version, minecraft_version: project.minecraft_version]
	inputs.properties values

	filesMatching("META-INF/*mods.toml") {
		expand values
	}
}

// Las herramientas de NeoForge usan el mismo Java que Gradle, sin buscar otro en el PC.
if (JavaVersion.current() >= JavaVersion.VERSION_21) {
	def toolsJava = javaToolchains.launcherFor {
		languageVersion = JavaLanguageVersion.of(JavaVersion.current().majorVersion)
	}
	tasks.withType(net.neoforged.nfrtgradle.NeoFormRuntimeTask).configureEach {
		javaExecutable = toolsJava.map { it.executablePath.asFile.absolutePath }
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
`;
    }

    protected entryCode(minecraftVersion: string): EntryCode {
        return {
            imports: ['net.neoforged.bus.api.IEventBus'],
            mainImports: ['net.neoforged.api.distmarker.Dist', 'net.neoforged.fml.common.Mod', 'net.neoforged.fml.loading.FMLEnvironment'],
            parameter: 'IEventBus modBus',
            argument: 'modBus',
            clientCheck: `FMLEnvironment.${sinceVersion(minecraftVersion, '1.21.9') ? 'getDist()' : 'dist'} == Dist.CLIENT`
        };
    }
}
