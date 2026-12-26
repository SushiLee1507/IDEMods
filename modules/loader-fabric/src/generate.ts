import { classNameFor, dep, javaCompatibility, plainText } from 'idemods-loader-kit';
import type { DependencySet, NewModSpec } from 'idemods-module-api';
import { isUnobfuscated, supportsSlf4j, supportsSplitSources } from './versions.js';

/** Lo que distingue a Fabric de Quilt, que comparte casi todo con él. */
export interface Flavor {
    loader: string;
    loaderName: string;
    /** Repositorios de los plugins de Gradle, además de los habituales. */
    pluginRepositories: Array<{ name: string; url: string }>;
    /** Líneas que se añaden al bloque `repositories` del proyecto. */
    projectRepositories?: string;
    loomPlugin(minecraftVersion: string): string;
    /** Coordenadas del loader, sin la versión. */
    loaderNotation: string;
    /** Archivo que describe el mod, dentro de `src/main/resources`. */
    metadataFile: string;
    /** `true` si Fabric API traería consigo otro loader que hay que excluir. */
    excludeFabricLoader: boolean;
    /** `true` si Loom compila `src/client` por separado y comprueba que el código común no lo usa. */
    separateClient: boolean;
}

export const FABRIC: Flavor = {
    loader: 'fabric',
    loaderName: 'Fabric',
    pluginRepositories: [{ name: 'Fabric', url: 'https://maven.fabricmc.net/' }],
    // Plugin de Loom: `-remap` para versiones ofuscadas, sin sufijo desde Minecraft 26.
    loomPlugin: version => isUnobfuscated(version) ? 'net.fabricmc.fabric-loom' : 'net.fabricmc.fabric-loom-remap',
    loaderNotation: 'net.fabricmc:fabric-loader',
    metadataFile: 'fabric.mod.json',
    excludeFabricLoader: false,
    separateClient: true
};

export function settingsGradle(spec: NewModSpec, flavor: Flavor): string {
    return `pluginManagement {
	repositories {
${flavor.pluginRepositories.map(r => `		maven {
			name = '${r.name}'
			url = '${r.url}'
		}
`).join('')}		mavenCentral()
		gradlePluginPortal()
	}
}

// Debe coincidir con el ID del mod
rootProject.name = '${spec.modId}'
`;
}

export function gradleProperties(spec: NewModSpec, deps: DependencySet, flavor: Flavor): string {
    const yarn = dep(deps, 'yarn');
    return `# Memoria para Gradle (Minecraft necesita bastante al preparar el proyecto).
org.gradle.jvmargs=-Xmx2G
org.gradle.parallel=true
org.gradle.configuration-cache=true

# Versiones de ${flavor.loaderName}. IDEMods las actualiza al cambiar de versión desde la barra superior.
minecraft_version=${deps.minecraft}
${yarn ? `yarn_mappings=${yarn}\n` : ''}loader_version=${dep(deps, 'loader') ?? dep(deps, 'quilt-loader')}
loom_version=${dep(deps, 'loom') ?? dep(deps, 'quilt-loom')}

# Propiedades del mod
version=1.0.0
group=${spec.packageName}

# Dependencias
fabric_api_version=${dep(deps, 'fabric-api')}
`;
}

const splitClient = (modId: string): string => `
loom {
	splitEnvironmentSourceSets()

	mods {
		"${modId}" {
			sourceSet sourceSets.main
			sourceSet sourceSets.client
		}
	}
}
`;

const joinedClient = (modId: string): string => `
sourceSets {
	main {
		// El código de cliente está aparte por orden, pero se compila todo junto.
		java.srcDir 'src/client/java'
		resources.srcDir 'src/client/resources'
	}
}

loom {
	mods {
		"${modId}" {
			sourceSet sourceSets.main
		}
	}
	runs {
		client {
			// La misma opción que usa el lanzador de Minecraft: sin ella el juego puede cerrarse de golpe.
			vmArg '-XX:StackShadowPages=32'
		}
	}
}
`;

export function buildGradle(spec: NewModSpec, deps: DependencySet, flavor: Flavor): string {
    const unobfuscated = isUnobfuscated(deps.minecraft);
    const implementation = unobfuscated ? 'implementation' : 'modImplementation';
    const split = supportsSplitSources(deps.minecraft);
    const compat = javaCompatibility(deps.java);
    return `plugins {
	id '${flavor.loomPlugin(deps.minecraft)}' version "\${loom_version}"
	id 'maven-publish'
}

repositories {
	// Añade aquí repositorios si dependes de otros mods.
	// Loom ya incluye los de Minecraft y ${flavor.loaderName}.
${flavor.projectRepositories ?? ''}}
${split ? (flavor.separateClient ? splitClient : joinedClient)(spec.modId) : ''}
dependencies {
	// Las versiones están en gradle.properties
	minecraft "com.mojang:minecraft:\${project.minecraft_version}"
${unobfuscated ? '' : '\tmappings "net.fabricmc:yarn:${project.yarn_mappings}:v2"\n'}\t${implementation} "${flavor.loaderNotation}:\${project.loader_version}"

	// Fabric API: casi todos los mods la usan.
${flavor.excludeFabricLoader
        ? `	${implementation}("net.fabricmc.fabric-api:fabric-api:\${project.fabric_api_version}") {
		// ${flavor.loaderName} hace de Fabric Loader: con los dos, el juego no arranca.
		exclude group: 'net.fabricmc', module: 'fabric-loader'
	}`
        : `	${implementation} "net.fabricmc.fabric-api:fabric-api:\${project.fabric_api_version}"`}
}

processResources {
	def version = project.version
	inputs.property "version", version

	filesMatching("${flavor.metadataFile}") {
		expand "version": version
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

publishing {
	publications {
		create("mavenJava", MavenPublication) {
			from components.java
		}
	}
}
`;
}

export function fabricModJson(spec: NewModSpec, deps: DependencySet, stable: boolean): string {
    const className = classNameFor(spec.modId);
    const split = supportsSplitSources(deps.minecraft);
    const json = {
        schemaVersion: 1,
        id: spec.modId,
        version: '${version}',
        name: spec.name,
        description: spec.description || '',
        authors: spec.author ? [spec.author] : [],
        license: 'All-Rights-Reserved',
        environment: '*',
        entrypoints: {
            main: [`${spec.packageName}.${className}`],
            ...(split ? { client: [`${spec.packageName}.client.${className}Client`] } : {})
        },
        depends: {
            fabricloader: `>=${dep(deps, 'loader')}`,
            minecraft: stable ? `~${deps.minecraft}` : deps.minecraft,
            java: `>=${deps.java}`,
            'fabric-api': '*'
        }
    };
    return `${JSON.stringify(json, undefined, '\t')}\n`;
}

export function mainClass(spec: NewModSpec, deps: DependencySet, flavor: Flavor): string {
    const className = classNameFor(spec.modId);
    const slf4j = supportsSlf4j(deps.minecraft);
    const imports = slf4j
        ? 'import org.slf4j.Logger;\nimport org.slf4j.LoggerFactory;'
        : 'import org.apache.logging.log4j.LogManager;\nimport org.apache.logging.log4j.Logger;';
    const logger = slf4j ? 'LoggerFactory.getLogger(MOD_ID)' : 'LogManager.getLogger(MOD_ID)';
    return `package ${spec.packageName};

import net.fabricmc.api.ModInitializer;
${imports}

/**
 * Punto de entrada de ${plainText(spec.name)}.
 * Minecraft llama a onInitialize() una vez, al cargar el mod.
 */
public class ${className} implements ModInitializer {
	/** ID del mod: debe coincidir con "id" en ${flavor.metadataFile}. */
	public static final String MOD_ID = "${spec.modId}";

	/** Escribe mensajes en el registro del juego (los verás en el panel de logs). */
	public static final Logger LOGGER = ${logger};

	@Override
	public void onInitialize() {
		// Aquí registrarás tus bloques, objetos y entidades.
		LOGGER.info("${plainText(spec.name)} se ha cargado");
	}
}
`;
}

export function clientClass(spec: NewModSpec): string {
    const className = classNameFor(spec.modId);
    return `package ${spec.packageName}.client;

import net.fabricmc.api.ClientModInitializer;

/**
 * Código que solo se ejecuta en el cliente (el juego con ventana):
 * pantallas, renderizado, teclas, partículas…
 */
public class ${className}Client implements ClientModInitializer {
	@Override
	public void onInitializeClient() {
	}
}
`;
}
