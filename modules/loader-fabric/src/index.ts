import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
    CodeLayout, DependencyEntry, DependencySet, GameVersion, LoaderModule, LocalizedText, ModuleContext, NewModSpec, ProjectSnapshot, ResolvedLibrary
} from 'idemods-module-api';
import { classNameFor, dep, fallbackJavaVersion, parseMavenVersions, projectWriter, versionParts, writeGradleWrapper, writeLibraries } from 'idemods-loader-kit';
import { buildGradle, clientClass, fabricModJson, FABRIC, type Flavor, gradleProperties, mainClass, settingsGradle } from './generate.js';
import {
    applyLoomDependencies, editMetadata, entry, loomCodeLayout, minecraftRange, type ModMetadata, readFabricMetadata, readLoomProject
} from './project.js';
import { isSupportedGameVersion, isUnobfuscated, pickFabricApi, supportsSplitSources } from './versions.js';

export interface FabricMeta {
    loomVersion: string;
    gradle: { version: string; distributionSha256: string; wrapperJarSha256: string };
    meta: string;
    maven: string;
    /** De dónde salen los mappings, si no es de `meta`. */
    yarn?: string;
}

export interface MetaGameVersion { version: string; stable: boolean }
export interface MetaLoaderVersion { version: string; stable: boolean }
interface MetaYarnVersion { version: string }

export async function activate(context: ModuleContext): Promise<LoaderModule> {
    const meta = JSON.parse(await fsp.readFile(path.join(context.moduleDir, 'fabric-meta.json'), 'utf8')) as FabricMeta;
    return new FabricLoader(context, meta);
}

/** Loader para Fabric. Quilt parte de esta clase y cambia lo que tiene distinto. */
export class FabricLoader implements LoaderModule {
    readonly id: string = 'fabric';
    readonly displayName: string = 'Fabric';
    protected readonly flavor: Flavor = FABRIC;
    readonly tasks = {
        run: 'runClient',
        debug: 'runClient',
        build: 'build',
        artifactGlob: 'build/libs/*.jar',
        excludeArtifactSuffixes: ['-sources.jar', '-dev.jar', '-dev-shadow.jar']
    };

    constructor(protected readonly context: ModuleContext, protected readonly meta: FabricMeta) { }

    protected gameVersions(): Promise<MetaGameVersion[]> {
        return this.context.fetchJson<MetaGameVersion[]>(`${this.meta.meta}/v2/versions/game`);
    }

    async listGameVersions(options: { includeUnstable: boolean }): Promise<GameVersion[]> {
        return (await this.gameVersions())
            .filter(v => isSupportedGameVersion(v.version))
            .filter(v => options.includeUnstable || v.stable)
            .map(v => ({ id: v.version, stable: v.stable }));
    }

    protected loaderVersions(): Promise<MetaLoaderVersion[]> {
        return this.context.fetchJson<MetaLoaderVersion[]>(`${this.meta.meta}/v2/versions/loader`);
    }

    /** Entradas del loader y de su plugin de Gradle. */
    protected toolEntries(loaderVersion: string): { loader: DependencyEntry; loom: DependencyEntry } {
        return { loader: entry('loader', loaderVersion), loom: entry('loom', this.meta.loomVersion) };
    }

    async resolveDependencies(minecraftVersion: string): Promise<DependencySet> {
        const [games, loaders, apiXml, java] = await Promise.all([
            this.gameVersions(),
            this.loaderVersions(),
            this.context.fetchText(`${this.meta.maven}/net/fabricmc/fabric-api/fabric-api/maven-metadata.xml`),
            this.javaFor(minecraftVersion)
        ]);
        const game = games.find(g => g.version === minecraftVersion);
        if (!game) {
            throw new Error(`${this.displayName} no soporta Minecraft ${minecraftVersion}`);
        }
        const loader = (game.stable ? loaders.find(l => l.stable) : undefined) ?? loaders[0];
        const api = pickFabricApi(parseMavenVersions(apiXml), minecraftVersion);
        if (!loader || !api) {
            throw new Error(`No hay ${this.displayName} Loader o Fabric API para Minecraft ${minecraftVersion}`);
        }
        const tools = this.toolEntries(loader.version);
        const entries = [tools.loader];
        if (!isUnobfuscated(minecraftVersion)) {
            const yarn = await this.context.fetchJson<MetaYarnVersion[]>(`${this.meta.yarn ?? this.meta.meta}/v2/versions/yarn/${encodeURIComponent(minecraftVersion)}`);
            if (!yarn[0]) {
                throw new Error(`No hay mappings de Yarn para Minecraft ${minecraftVersion}`);
            }
            entries.push(entry('yarn', yarn[0].version));
        }
        entries.push(entry('fabric-api', api), tools.loom, entry('gradle', this.meta.gradle.version));
        return { loader: this.id, minecraft: minecraftVersion, java, entries };
    }

    protected async javaFor(minecraftVersion: string): Promise<number> {
        try {
            return await this.context.javaMajorForMinecraft(minecraftVersion);
        } catch {
            return fallbackJavaVersion(minecraftVersion);
        }
    }

    compatibilityWarnings(from: DependencySet, to: DependencySet): LocalizedText[] {
        const warnings: LocalizedText[] = [];
        if (isUnobfuscated(from.minecraft) !== isUnobfuscated(to.minecraft)) {
            warnings.push(isUnobfuscated(to.minecraft)
                ? {
                    en: `Minecraft ${to.minecraft} is no longer obfuscated: code that uses Yarn names must switch to Mojang's official names. Review your Minecraft imports and classes.`,
                    es: `Minecraft ${to.minecraft} ya no está ofuscado: el código que usa nombres de Yarn debe pasar a los nombres oficiales de Mojang. Revisa tus imports y clases de Minecraft.`
                }
                : {
                    en: `Minecraft ${to.minecraft} uses Yarn names: code written with Mojang's official names will need changes.`,
                    es: `Minecraft ${to.minecraft} usa nombres de Yarn: el código escrito con los nombres oficiales de Mojang tendrá que cambiar.`
                });
        }
        const [fromMajor, fromMinor] = versionParts(from.minecraft);
        const [toMajor, toMinor] = versionParts(to.minecraft);
        if (fromMajor !== toMajor || fromMinor !== toMinor) {
            warnings.push({
                en: 'Game classes and methods change between Minecraft versions; you may need to adjust your code.',
                es: 'Entre versiones de Minecraft cambian clases y métodos del juego; puede que tengas que ajustar tu código.'
            });
        }
        if (supportsSplitSources(to.minecraft) !== supportsSplitSources(from.minecraft)) {
            warnings.push({
                en: 'Client and common code are organized differently in this version; the src/client folder is not moved automatically.',
                es: 'En esta versión el código de cliente y común se organiza distinto; la carpeta src/client no se mueve automáticamente.'
            });
        }
        return warnings;
    }

    async createProject(spec: NewModSpec, targetDir: string, deps: DependencySet): Promise<void> {
        const games = await this.gameVersions();
        const stable = games.find(g => g.version === deps.minecraft)?.stable ?? true;
        const className = classNameFor(spec.modId);
        const packagePath = spec.packageName.split('.').join('/');
        const write = projectWriter(targetDir);

        await write('settings.gradle', settingsGradle(spec, this.flavor));
        await write('build.gradle', buildGradle(spec, deps, this.flavor));
        await write('gradle.properties', gradleProperties(spec, deps, this.flavor));
        await writeGradleWrapper(targetDir, this.context.moduleDir, this.meta.gradle);
        await write(`src/main/resources/${this.flavor.metadataFile}`, this.modMetadata(spec, deps, stable));
        await write(`src/main/java/${packagePath}/${className}.java`, mainClass(spec, deps, this.flavor));
        if (supportsSplitSources(deps.minecraft)) {
            await write(`src/client/java/${packagePath}/client/${className}Client.java`, clientClass(spec));
        }
    }

    protected modMetadata(spec: NewModSpec, deps: DependencySet, stable: boolean): string {
        return fabricModJson(spec, deps, stable);
    }

    protected readMetadata(projectDir: string): Promise<ModMetadata | undefined> {
        return readFabricMetadata(projectDir);
    }

    async codeLayout(projectDir: string): Promise<CodeLayout | undefined> {
        return loomCodeLayout(projectDir, await this.readMetadata(projectDir));
    }

    async readProject(projectDir: string): Promise<ProjectSnapshot | undefined> {
        return readLoomProject(projectDir, this.flavor, await this.readMetadata(projectDir));
    }

    async applyDependencies(projectDir: string, deps: DependencySet): Promise<void> {
        await applyLoomDependencies(projectDir, deps, this.flavor, this.meta.gradle.distributionSha256);
        await this.updateMetadata(projectDir, {
            fabricloader: `>=${dep(deps, 'loader')}`,
            minecraft: minecraftRange(deps.minecraft),
            java: `>=${deps.java}`
        });
    }

    async applyLibraries(projectDir: string, libraries: ResolvedLibrary[], removedModIds: string[]): Promise<void> {
        const project = await this.readProject(projectDir);
        const unobfuscated = isUnobfuscated(project?.dependencies.minecraft ?? '');
        await writeLibraries(projectDir, libraries, unobfuscated ? 'implementation' : 'modImplementation');
        await this.updateMetadata(projectDir, {
            ...Object.fromEntries(removedModIds.map(id => [id, undefined])),
            ...Object.fromEntries(libraries.flatMap(l => l.modId ? [[l.modId, '*']] : []))
        });
    }

    /** Cambia lo que el mod declara necesitar; `undefined` lo quita. */
    protected updateMetadata(projectDir: string, depends: Record<string, string | undefined>): Promise<void> {
        return editMetadata(projectDir, this.flavor.metadataFile, json => {
            // JSON.stringify no escribe las claves con valor `undefined`.
            json.depends = { ...json.depends as object, ...depends };
        });
    }
}
