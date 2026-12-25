import fsp from 'node:fs/promises';
import path from 'node:path';
import type { CodeLayout, DependencyEntry, DependencySet, EntryPoint, ProjectSnapshot } from 'idemods-module-api';
import { dep, javaCompatibility, loomPluginId, wrapperProperties } from './generate.js';
import { fallbackJavaVersion, isUnobfuscated } from './versions.js';

export function parseProperties(text: string): Record<string, string> {
    const result: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
        const match = /^\s*([^#!\s][^=:\s]*)\s*[=:]\s*(.*)$/.exec(line);
        if (match) {
            result[match[1]] = match[2].trim();
        }
    }
    return result;
}

/**
 * Cambia (o quita, con `undefined`) claves de un .properties conservando
 * comentarios y orden. Las claves nuevas se añaden tras `afterKey`.
 */
export function updateProperties(text: string, updates: Record<string, string | undefined>, afterKey?: string): string {
    const lines = text.split(/\r?\n/);
    const keyOf = (line: string): string | undefined => /^\s*([^#!\s][^=:\s]*)\s*[=:]/.exec(line)?.[1];
    const existing = new Set(lines.map(keyOf).filter((k): k is string => !!k));
    // Claves que no están en el archivo: se insertan tras `afterKey` (o al final).
    const missing = Object.entries(updates).filter(([key, value]) => value !== undefined && !existing.has(key));
    const out: string[] = [];
    let inserted = false;
    for (const line of lines) {
        const key = keyOf(line);
        if (key && key in updates) {
            const value = updates[key];
            if (value !== undefined) {
                out.push(`${key}=${value}`);
            }
        } else {
            out.push(line);
        }
        if (key && key === afterKey && !inserted) {
            out.push(...missing.map(([k, v]) => `${k}=${v}`));
            inserted = true;
        }
    }
    if (!inserted) {
        out.push(...missing.map(([k, v]) => `${k}=${v}`));
    }
    return out.join('\n');
}

const LABELS: Record<string, string> = {
    loader: 'Fabric Loader',
    'fabric-api': 'Fabric API',
    yarn: 'Yarn (mappings)',
    loom: 'Fabric Loom',
    gradle: 'Gradle'
};

export function entry(id: string, version: string): DependencyEntry {
    return { id, label: LABELS[id] ?? id, version };
}

async function readText(file: string): Promise<string | undefined> {
    try {
        return await fsp.readFile(file, 'utf8');
    } catch {
        return undefined;
    }
}

export async function readFabricProject(dir: string): Promise<ProjectSnapshot | undefined> {
    const propertiesText = await readText(path.join(dir, 'gradle.properties'));
    const modJsonText = await readText(path.join(dir, 'src', 'main', 'resources', 'fabric.mod.json'));
    if (!propertiesText || !modJsonText) {
        return undefined;
    }
    const props = parseProperties(propertiesText);
    if (!props.minecraft_version) {
        return undefined;
    }
    let modJson: { id?: string; name?: string };
    try {
        modJson = JSON.parse(modJsonText);
    } catch {
        modJson = {};
    }
    const buildGradle = await readText(path.join(dir, 'build.gradle')) ?? '';
    const release = /options\.release\s*=\s*(\d+)/.exec(buildGradle)?.[1];
    const wrapper = await readText(path.join(dir, 'gradle', 'wrapper', 'gradle-wrapper.properties')) ?? '';
    const gradleVersion = /gradle-([\d.]+(?:-[\w.]+)?)-(?:bin|all)\.zip/.exec(wrapper)?.[1];

    const entries: DependencyEntry[] = [];
    if (props.loader_version) {
        entries.push(entry('loader', props.loader_version));
    }
    if (props.yarn_mappings) {
        entries.push(entry('yarn', props.yarn_mappings));
    }
    if (props.fabric_api_version) {
        entries.push(entry('fabric-api', props.fabric_api_version));
    }
    if (props.loom_version) {
        entries.push(entry('loom', props.loom_version));
    }
    if (gradleVersion) {
        entries.push(entry('gradle', gradleVersion));
    }
    return {
        loader: 'fabric',
        modId: modJson.id ?? path.basename(dir),
        name: modJson.name ?? modJson.id ?? path.basename(dir),
        dependencies: {
            loader: 'fabric',
            minecraft: props.minecraft_version,
            java: release ? Number(release) : fallbackJavaVersion(props.minecraft_version),
            entries
        }
    };
}

export interface ApplyContext {
    gradleSha256: string;
}

/**
 * Reconfigura un proyecto para otro conjunto de dependencias (RF-04). Solo toca las
 * líneas que gestiona IDEMods; el código Java del usuario no se modifica nunca.
 */
export async function applyFabricDependencies(dir: string, deps: DependencySet, context: ApplyContext): Promise<void> {
    const unobfuscated = isUnobfuscated(deps.minecraft);

    const propsFile = path.join(dir, 'gradle.properties');
    const props = await fsp.readFile(propsFile, 'utf8');
    await fsp.writeFile(propsFile, updateProperties(props, {
        minecraft_version: deps.minecraft,
        yarn_mappings: unobfuscated ? undefined : dep(deps, 'yarn'),
        loader_version: dep(deps, 'loader'),
        loom_version: dep(deps, 'loom'),
        fabric_api_version: dep(deps, 'fabric-api')
    }, 'minecraft_version'));

    const buildFile = path.join(dir, 'build.gradle');
    let build = await fsp.readFile(buildFile, 'utf8');
    build = build.replace(/id\s+['"]net\.fabricmc\.fabric-loom(?:-remap)?['"]|id\s+['"]fabric-loom['"]/, `id '${loomPluginId(deps.minecraft)}'`);
    const mappingsLine = /^[ \t]*mappings\s+.*\r?\n/m;
    if (unobfuscated) {
        build = build.replace(mappingsLine, '');
        build = build.replace(/modImplementation(\s+["']net\.fabricmc:fabric-loader)/, 'implementation$1');
        build = build.replace(/modImplementation(\s+["']net\.fabricmc\.fabric-api:fabric-api)/, 'implementation$1');
    } else {
        if (!mappingsLine.test(build)) {
            build = build.replace(/^([ \t]*)minecraft\s+["']com\.mojang:minecraft:.*\r?\n/m,
                match => `${match}${/^([ \t]*)/.exec(match)?.[1] ?? '\t'}mappings "net.fabricmc:yarn:\${project.yarn_mappings}:v2"\n`);
        }
        build = build.replace(/(^|\s)implementation(\s+["']net\.fabricmc:fabric-loader)/, '$1modImplementation$2');
        build = build.replace(/(^|\s)implementation(\s+["']net\.fabricmc\.fabric-api:fabric-api)/, '$1modImplementation$2');
    }
    build = build.replace(/options\.release\s*=\s*\d+/, `options.release = ${deps.java}`);
    build = build.replace(/JavaVersion\.VERSION_[\d_]+/g, `JavaVersion.VERSION_${javaCompatibility(deps.java)}`);
    await fsp.writeFile(buildFile, build);

    const gradleVersion = dep(deps, 'gradle');
    if (gradleVersion) {
        const wrapperFile = path.join(dir, 'gradle', 'wrapper', 'gradle-wrapper.properties');
        const current = await readText(wrapperFile);
        if (!current?.includes(`gradle-${gradleVersion}-`)) {
            await fsp.mkdir(path.dirname(wrapperFile), { recursive: true });
            await fsp.writeFile(wrapperFile, wrapperProperties(gradleVersion, context.gradleSha256));
        }
    }

    const modJsonFile = path.join(dir, 'src', 'main', 'resources', 'fabric.mod.json');
    const modJsonText = await readText(modJsonFile);
    if (modJsonText) {
        try {
            const modJson = JSON.parse(modJsonText);
            modJson.depends = {
                ...modJson.depends,
                fabricloader: `>=${dep(deps, 'loader')}`,
                minecraft: /^\d+\.\d+(\.\d+)?$/.test(deps.minecraft) ? `~${deps.minecraft}` : deps.minecraft,
                java: `>=${deps.java}`
            };
            await fsp.writeFile(modJsonFile, `${JSON.stringify(modJson, undefined, '\t')}\n`);
        } catch {
            // fabric.mod.json con errores: se deja como está; el build avisará.
        }
    }
}

/** Lee de fabric.mod.json qué clases inicializan el mod y dónde está su código. */
export async function fabricCodeLayout(dir: string): Promise<CodeLayout | undefined> {
    let entrypoints: Record<string, unknown>;
    try {
        entrypoints = JSON.parse(await readText(path.join(dir, 'src', 'main', 'resources', 'fabric.mod.json')) ?? '').entrypoints ?? {};
    } catch {
        return undefined;
    }
    const classOf = (key: string): string | undefined => {
        const first = Array.isArray(entrypoints[key]) ? (entrypoints[key] as unknown[])[0] : undefined;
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
