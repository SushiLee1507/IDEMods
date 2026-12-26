import fsp from 'node:fs/promises';
import path from 'node:path';
import {
    applyGradleVersion, dep, fallbackJavaVersion, parseProperties, readGradleVersion, readJavaVersion, readText, updateJavaVersion, updateProperties
} from 'idemods-loader-kit';
import type { CodeLayout, DependencyEntry, DependencySet, EntryPoint, ProjectSnapshot } from 'idemods-module-api';
import { FABRIC, type Flavor } from './generate.js';
import { isUnobfuscated } from './versions.js';

const RESOURCES = path.join('src', 'main', 'resources');

const LABELS: Record<string, string> = {
    loader: 'Fabric Loader',
    'quilt-loader': 'Quilt Loader',
    'quilt-loom': 'Quilt Loom',
    'fabric-api': 'Fabric API',
    yarn: 'Yarn (mappings)',
    loom: 'Fabric Loom',
    gradle: 'Gradle'
};

export function entry(id: string, version: string): DependencyEntry {
    return { id, label: LABELS[id] ?? id, version };
}

/** Lo que IDEMods necesita del archivo que describe el mod. */
export interface ModMetadata {
    id?: string;
    name?: string;
    entrypoints: Record<string, unknown>;
}

export async function readFabricMetadata(dir: string): Promise<ModMetadata | undefined> {
    const text = await readText(path.join(dir, RESOURCES, FABRIC.metadataFile));
    if (text === undefined) {
        return undefined;
    }
    try {
        const json = JSON.parse(text) as { id?: string; name?: string; entrypoints?: Record<string, unknown> };
        return { id: json.id, name: json.name, entrypoints: json.entrypoints ?? {} };
    } catch {
        return { entrypoints: {} };
    }
}

export async function readLoomProject(dir: string, flavor: Flavor, metadata: ModMetadata | undefined): Promise<ProjectSnapshot | undefined> {
    const propertiesText = await readText(path.join(dir, 'gradle.properties'));
    if (!propertiesText || !metadata) {
        return undefined;
    }
    const props = parseProperties(propertiesText);
    if (!props.minecraft_version) {
        return undefined;
    }
    const entries: DependencyEntry[] = [];
    const quilt = flavor.loader === 'quilt';
    const add = (id: string, version: string | undefined): void => {
        if (version) {
            entries.push(entry(id, version));
        }
    };
    add(quilt ? 'quilt-loader' : 'loader', props.loader_version);
    add('yarn', props.yarn_mappings);
    add('fabric-api', props.fabric_api_version);
    add(quilt ? 'quilt-loom' : 'loom', props.loom_version);
    add('gradle', await readGradleVersion(dir));
    return {
        loader: flavor.loader,
        modId: metadata.id ?? path.basename(dir),
        name: metadata.name ?? metadata.id ?? path.basename(dir),
        dependencies: {
            loader: flavor.loader,
            minecraft: props.minecraft_version,
            java: readJavaVersion(await readText(path.join(dir, 'build.gradle')) ?? '') ?? fallbackJavaVersion(props.minecraft_version),
            entries
        }
    };
}

/**
 * Reconfigura un proyecto para otro conjunto de dependencias (RF-04). Solo toca las
 * líneas que gestiona IDEMods; el código Java del usuario no se modifica nunca.
 */
export async function applyLoomDependencies(dir: string, deps: DependencySet, flavor: Flavor, gradleSha256: string): Promise<void> {
    const unobfuscated = isUnobfuscated(deps.minecraft);

    const propsFile = path.join(dir, 'gradle.properties');
    const props = await fsp.readFile(propsFile, 'utf8');
    await fsp.writeFile(propsFile, updateProperties(props, {
        minecraft_version: deps.minecraft,
        yarn_mappings: unobfuscated ? undefined : dep(deps, 'yarn'),
        loader_version: dep(deps, 'loader') ?? dep(deps, 'quilt-loader'),
        loom_version: dep(deps, 'loom') ?? dep(deps, 'quilt-loom'),
        fabric_api_version: dep(deps, 'fabric-api')
    }, 'minecraft_version'));

    const buildFile = path.join(dir, 'build.gradle');
    let build = await fsp.readFile(buildFile, 'utf8');
    build = build.replace(/id\s+['"](?:net\.fabricmc\.fabric-loom(?:-remap)?|fabric-loom|org\.quiltmc\.loom(?:\.[\w.-]+)?)['"]/, `id '${flavor.loomPlugin(deps.minecraft)}'`);
    const mappingsLine = /^[ \t]*mappings\s+.*\r?\n/m;
    const managed = `[\\s(]+["'](?:${flavor.loaderNotation.replace(/\./g, '\\.')}|net\\.fabricmc\\.fabric-api:fabric-api):`;
    if (unobfuscated) {
        build = build.replace(mappingsLine, '');
        build = build.replace(new RegExp(`\\bmodImplementation(${managed})`, 'g'), 'implementation$1');
    } else {
        if (!mappingsLine.test(build)) {
            build = build.replace(/^([ \t]*)minecraft\s+["']com\.mojang:minecraft:.*\r?\n/m,
                (match, indent) => `${match}${indent}mappings "net.fabricmc:yarn:\${project.yarn_mappings}:v2"\n`);
        }
        build = build.replace(new RegExp(`\\bimplementation(${managed})`, 'g'), 'modImplementation$1');
    }
    await fsp.writeFile(buildFile, updateJavaVersion(build, deps.java));
    await applyGradleVersion(dir, dep(deps, 'gradle'), gradleSha256);
}

/** Edita el JSON que describe el mod. Si tiene errores se deja como está; el build avisará. */
export async function editMetadata(dir: string, file: string, edit: (json: Record<string, unknown>) => void): Promise<void> {
    const target = path.join(dir, RESOURCES, file);
    const text = await readText(target);
    if (!text) {
        return;
    }
    let json: Record<string, unknown>;
    try {
        json = JSON.parse(text);
    } catch {
        return;
    }
    edit(json);
    await fsp.writeFile(target, `${JSON.stringify(json, undefined, '\t')}\n`);
}

/** Con qué versiones de Minecraft funciona el mod: la del proyecto y sus correcciones. */
export function minecraftRange(version: string): string {
    return /^\d+\.\d+(\.\d+)?$/.test(version) ? `~${version}` : version;
}

/** Averigua qué clases inicializan el mod y dónde está su código. */
export async function loomCodeLayout(dir: string, metadata: ModMetadata | undefined): Promise<CodeLayout | undefined> {
    if (!metadata) {
        return undefined;
    }
    const { entrypoints } = metadata;
    const classOf = (key: string): string | undefined => {
        const first = Array.isArray(entrypoints[key]) ? (entrypoints[key] as unknown[])[0] : entrypoints[key];
        const value = typeof first === 'string' ? first : (first as { value?: unknown } | undefined)?.value;
        return typeof value === 'string' && /^[\w.]+$/.test(value) ? value : undefined;
    };
    const exists = (relative: string): Promise<boolean> => fsp.access(path.join(dir, relative)).then(() => true, () => false);
    const java = 'src/main/java';
    const clientJava = await exists('src/client') ? 'src/client/java' : java;
    const find = async (className: string | undefined, method: string): Promise<EntryPoint | undefined> => {
        for (const root of className ? [java, clientJava] : []) {
            const file = `${root}/${className!.split('.').join('/')}.java`;
            if (await exists(file)) {
                return { file, method };
            }
        }
        return undefined;
    };
    const mainClass = classOf('main');
    if (!mainClass?.includes('.')) {
        return undefined;
    }
    return {
        packageName: mainClass.split('.').slice(0, -1).join('.'),
        java,
        clientJava,
        resources: 'src/main/resources',
        main: await find(mainClass, 'onInitialize'),
        client: await find(classOf('client'), 'onInitializeClient')
    };
}
