import type { DependencySet, NewModSpec } from 'idemods-module-api';
import { isUnobfuscated, supportsSlf4j, supportsSplitSources } from './versions.js';

/** Versión de un componente dentro del conjunto de dependencias. */
export function dep(dependencies: DependencySet, id: string): string | undefined {
    return dependencies.entries.find(e => e.id === id)?.version;
}

export function javaCompatibility(java: number): string {
    return java === 8 ? '1_8' : String(java);
}

export function classNameFor(modId: string): string {
    const pascal = modId.split(/[^a-zA-Z0-9]+/).filter(Boolean).map(p => p[0].toUpperCase() + p.slice(1)).join('');
    return /^[0-9]/.test(pascal) ? `Mod${pascal}` : (pascal || 'MyMod');
}

export function settingsGradle(spec: NewModSpec): string {
    return `pluginManagement {
	repositories {
		maven {
			name = 'Fabric'
			url = 'https://maven.fabricmc.net/'
		}
		mavenCentral()
		gradlePluginPortal()
	}
}

// Debe coincidir con el ID del mod
rootProject.name = '${spec.modId}'
`;
}

export function gradleProperties(spec: NewModSpec, deps: DependencySet): string {
    const yarn = dep(deps, 'yarn');
    return `# Memoria para Gradle (Minecraft necesita bastante al preparar el proyecto).
org.gradle.jvmargs=-Xmx2G
org.gradle.parallel=true
org.gradle.configuration-cache=true

# Versiones de Fabric. IDEMods las actualiza al cambiar de versión desde la barra superior.
minecraft_version=${deps.minecraft}
${yarn ? `yarn_mappings=${yarn}\n` : ''}loader_version=${dep(deps, 'loader')}
loom_version=${dep(deps, 'loom')}

# Propiedades del mod
version=1.0.0
group=${spec.packageName}

# Dependencias
fabric_api_version=${dep(deps, 'fabric-api')}
`;
}

/** Plugin de Loom: `-remap` para versiones ofuscadas, sin sufijo desde Minecraft 26. */
export function loomPluginId(minecraftVersion: string): string {
    return isUnobfuscated(minecraftVersion) ? 'net.fabricmc.fabric-loom' : 'net.fabricmc.fabric-loom-remap';
}

export function buildGradle(spec: NewModSpec, deps: DependencySet): string {
    const unobfuscated = isUnobfuscated(deps.minecraft);
    const implementation = unobfuscated ? 'implementation' : 'modImplementation';
    const split = supportsSplitSources(deps.minecraft);
    const compat = javaCompatibility(deps.java);
    return `plugins {
	id '${loomPluginId(deps.minecraft)}' version "\${loom_version}"
	id 'maven-publish'
}

repositories {
	// Añade aquí repositorios si dependes de otros mods.
	// Loom ya incluye los de Minecraft y Fabric.
}
${split ? `
loom {
	splitEnvironmentSourceSets()

	mods {
		"${spec.modId}" {
			sourceSet sourceSets.main
			sourceSet sourceSets.client
		}
	}
}
` : ''}
dependencies {
	// Las versiones están en gradle.properties
	minecraft "com.mojang:minecraft:\${project.minecraft_version}"
${unobfuscated ? '' : '\tmappings "net.fabricmc:yarn:${project.yarn_mappings}:v2"\n'}\t${implementation} "net.fabricmc:fabric-loader:\${project.loader_version}"

	// Fabric API: casi todos los mods la usan.
	${implementation} "net.fabricmc.fabric-api:fabric-api:\${project.fabric_api_version}"
}

processResources {
	def version = project.version
	inputs.property "version", version

	filesMatching("fabric.mod.json") {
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

export function wrapperProperties(gradleVersion: string, sha256: string): string {
    return `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-${gradleVersion}-bin.zip
distributionSha256Sum=${sha256}
networkTimeout=10000
validateDistributionUrl=true
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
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

export function mainClass(spec: NewModSpec, deps: DependencySet): string {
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
 * Punto de entrada de ${spec.name}.
 * Minecraft llama a onInitialize() una vez, al cargar el mod.
 */
public class ${className} implements ModInitializer {
	/** ID del mod: debe coincidir con "id" en fabric.mod.json. */
	public static final String MOD_ID = "${spec.modId}";

	/** Escribe mensajes en el registro del juego (los verás en el panel de logs). */
	public static final Logger LOGGER = ${logger};

	@Override
	public void onInitialize() {
		// Aquí registrarás tus bloques, objetos y entidades.
		LOGGER.info("${spec.name.replace(/["\\]/g, '')} se ha cargado");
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

export const GITIGNORE = `# Gradle
.gradle/
build/
out/
classes/

# IDE
.idea/
*.iml
.vscode/
bin/
.classpath
.project
.settings/

# Minecraft
run/

# Sistema
.DS_Store
Thumbs.db
`;
