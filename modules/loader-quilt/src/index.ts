import fsp from 'node:fs/promises';
import path from 'node:path';
import { FabricLoader, type FabricMeta, type MetaGameVersion, type MetaLoaderVersion } from 'idemods-loader-fabric';
import { classNameFor, dep, parseMavenVersions, readText, sinceVersion } from 'idemods-loader-kit';
import type { DependencyEntry, DependencySet, GameVersion, LoaderModule, ModuleContext, NewModSpec } from 'idemods-module-api';
import type { Flavor } from 'idemods-loader-fabric/dist/src/generate.js';
import { editMetadata, entry, minecraftRange, type ModMetadata } from 'idemods-loader-fabric/dist/src/project.js';
import { isUnobfuscated, pickFabricApi, supportsSplitSources } from 'idemods-loader-fabric/dist/src/versions.js';

/**
 * Quilt es compatible con los mods y la API de Fabric, y así trabaja este módulo: Quilt
 * Loader con Fabric API. La API propia de Quilt (QSL) no se publica para las versiones
 * recientes de Minecraft.
 */
const QUILT: Flavor = {
    loader: 'quilt',
    loaderName: 'Quilt',
    pluginRepositories: [
        { name: 'Quilt', url: 'https://maven.quiltmc.org/repository/release' },
        { name: 'Fabric', url: 'https://maven.fabricmc.net/' }
    ],
    // Quilt Loom busca LWJGL solo en Maven Central, pero desde la 26 Minecraft puede usar una edición propia de Mojang.
    projectRepositories: `
	// LWJGL (gráficos y sonido) se descarga de Mojang, que publica la edición exacta del juego.
	if (project.minecraft_version ==~ /(2[6-9]|[3-9]\\d)\\..*/) {
		withType(MavenArtifactRepository).matching { it.name == 'MavenCentralLWJGL' }.configureEach { repository ->
			repository.url = 'https://libraries.minecraft.net/'
		}
	}
`,
    loomPlugin: version => isUnobfuscated(version) ? 'org.quiltmc.loom.no_remap' : 'org.quiltmc.loom.remap',
    loaderNotation: 'org.quiltmc:quilt-loader',
    metadataFile: 'quilt.mod.json',
    excludeFabricLoader: true,
    // Quilt Loader no encuentra las librerías que Loom divide en dos (cliente y común), como Fabric API.
    separateClient: false
};

interface QuiltMeta extends FabricMeta {
    /** Primera versión de Minecraft que Quilt Loom todavía no admite. */
    unsupportedSince?: string;
}

interface QuiltDependency { id: string; versions: string }
interface QuiltModJson {
    quilt_loader?: {
        id?: string;
        metadata?: { name?: string };
        entrypoints?: Record<string, unknown>;
        depends?: Array<QuiltDependency | string>;
    };
}

export async function activate(context: ModuleContext): Promise<LoaderModule> {
    const meta = JSON.parse(await fsp.readFile(path.join(context.moduleDir, 'quilt-meta.json'), 'utf8')) as QuiltMeta;
    return new QuiltLoader(context, meta);
}

class QuiltLoader extends FabricLoader {
    override readonly id = 'quilt';
    override readonly displayName = 'Quilt';
    protected override readonly flavor = QUILT;

    constructor(context: ModuleContext, protected override readonly meta: QuiltMeta) {
        super(context, meta);
    }

    protected override gameVersions(): Promise<MetaGameVersion[]> {
        return this.context.fetchJson<MetaGameVersion[]>(`${this.meta.meta}/v3/versions/game`);
    }

    protected override async loaderVersions(): Promise<MetaLoaderVersion[]> {
        const versions = await this.context.fetchJson<Array<{ version: string }>>(`${this.meta.meta}/v3/versions/loader`);
        // Quilt no marca cuáles son estables: las de prueba llevan sufijo (`-beta.1`).
        return versions.map(v => ({ version: v.version, stable: !v.version.includes('-') }));
    }

    protected override toolEntries(loaderVersion: string): { loader: DependencyEntry; loom: DependencyEntry } {
        return { loader: entry('quilt-loader', loaderVersion), loom: entry('quilt-loom', this.meta.loomVersion) };
    }

    /** Solo las que admite Quilt Loom y tienen Fabric API: con las demás no se puede crear el proyecto. */
    override async listGameVersions(options: { includeUnstable: boolean }): Promise<GameVersion[]> {
        const [versions, apiXml] = await Promise.all([
            super.listGameVersions(options),
            this.context.fetchText(`${this.meta.maven}/net/fabricmc/fabric-api/fabric-api/maven-metadata.xml`)
        ]);
        const api = parseMavenVersions(apiXml);
        const limit = this.meta.unsupportedSince;
        // `26.4-snapshot-1` ya usa las librerías de la 26.4.
        return versions.filter(v => pickFabricApi(api, v.id) && !(limit && sinceVersion(v.id.split('-')[0], limit)));
    }

    protected override modMetadata(spec: NewModSpec, deps: DependencySet, stable: boolean): string {
        const className = classNameFor(spec.modId);
        const json = {
            schema_version: 1,
            quilt_loader: {
                group: spec.packageName,
                id: spec.modId,
                version: '${version}',
                metadata: {
                    name: spec.name,
                    description: spec.description || '',
                    contributors: spec.author ? { [spec.author]: 'Author' } : {},
                    // Como texto suelto, Quilt solo admite licencias de la lista SPDX, y "todos los derechos reservados" no está.
                    license: { name: 'All Rights Reserved', id: 'All-Rights-Reserved', url: 'https://en.wikipedia.org/wiki/All_rights_reserved', description: '' }
                },
                intermediate_mappings: 'net.fabricmc:intermediary',
                entrypoints: {
                    main: [`${spec.packageName}.${className}`],
                    ...(supportsSplitSources(deps.minecraft) ? { client: [`${spec.packageName}.client.${className}Client`] } : {})
                },
                depends: [
                    { id: 'quilt_loader', versions: `>=${dep(deps, 'quilt-loader')}` },
                    { id: 'minecraft', versions: stable ? minecraftRange(deps.minecraft) : deps.minecraft },
                    { id: 'java', versions: `>=${deps.java}` },
                    { id: 'fabric-api', versions: '*' }
                ]
            },
            minecraft: { environment: '*' }
        };
        return `${JSON.stringify(json, undefined, '\t')}\n`;
    }

    protected override async readMetadata(projectDir: string): Promise<ModMetadata | undefined> {
        const text = await readText(path.join(projectDir, 'src', 'main', 'resources', QUILT.metadataFile));
        if (text === undefined) {
            return undefined;
        }
        try {
            const loader = (JSON.parse(text) as QuiltModJson).quilt_loader;
            return { id: loader?.id, name: loader?.metadata?.name, entrypoints: loader?.entrypoints ?? {} };
        } catch {
            return { entrypoints: {} };
        }
    }

    override async applyDependencies(projectDir: string, deps: DependencySet): Promise<void> {
        await super.applyDependencies(projectDir, deps);
        await this.updateMetadata(projectDir, { quilt_loader: `>=${dep(deps, 'quilt-loader')}` });
    }

    protected override updateMetadata(projectDir: string, depends: Record<string, string | undefined>): Promise<void> {
        return editMetadata(projectDir, QUILT.metadataFile, json => {
            const loader = (json as QuiltModJson).quilt_loader ?? {};
            const current = new Map((loader.depends ?? []).map(d => typeof d === 'string' ? [d, { id: d, versions: '*' }] : [d.id, d]));
            for (const [id, versions] of Object.entries(depends)) {
                if (id === 'fabricloader') {
                    continue;
                }
                if (versions === undefined) {
                    current.delete(id);
                } else {
                    current.set(id, { id, versions });
                }
            }
            (json as QuiltModJson).quilt_loader = { ...loader, depends: [...current.values()] };
        });
    }
}
