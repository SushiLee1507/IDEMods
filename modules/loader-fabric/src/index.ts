import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
    CodeLayout, DependencySet, GameVersion, LoaderModule, LocalizedText, ModuleContext, NewModSpec
} from 'idemods-module-api';
import {
    buildGradle, classNameFor, clientClass, fabricModJson, GITIGNORE, gradleProperties, mainClass, settingsGradle, wrapperProperties
} from './generate.js';
import { applyFabricDependencies, entry, fabricCodeLayout, readFabricProject } from './project.js';
import {
    fallbackJavaVersion, isSupportedGameVersion, isUnobfuscated, parseMavenVersions, pickFabricApi, supportsSplitSources, versionParts
} from './versions.js';

interface FabricMeta {
    loomVersion: string;
    gradle: { version: string; distributionSha256: string; wrapperJarSha256: string };
    meta: string;
    maven: string;
}

interface MetaGameVersion { version: string; stable: boolean }
interface MetaLoaderVersion { version: string; stable: boolean }
interface MetaYarnVersion { version: string }

export async function activate(context: ModuleContext): Promise<LoaderModule> {
    const meta = JSON.parse(await fsp.readFile(path.join(context.moduleDir, 'fabric-meta.json'), 'utf8')) as FabricMeta;
    return new FabricLoader(context, meta);
}

class FabricLoader implements LoaderModule {
    readonly id = 'fabric';
    readonly displayName = 'Fabric';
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

    async resolveDependencies(minecraftVersion: string): Promise<DependencySet> {
        const [games, loaders, apiXml, java] = await Promise.all([
            this.gameVersions(),
            this.context.fetchJson<MetaLoaderVersion[]>(`${this.meta.meta}/v2/versions/loader`),
            this.context.fetchText(`${this.meta.maven}/net/fabricmc/fabric-api/fabric-api/maven-metadata.xml`),
            this.javaFor(minecraftVersion)
        ]);
        const game = games.find(g => g.version === minecraftVersion);
        if (!game) {
            throw new Error(`Fabric no soporta Minecraft ${minecraftVersion}`);
        }
        const loader = (game.stable ? loaders.find(l => l.stable) : undefined) ?? loaders[0];
        const api = pickFabricApi(parseMavenVersions(apiXml), minecraftVersion);
        if (!loader || !api) {
            throw new Error(`No hay Fabric Loader o Fabric API para Minecraft ${minecraftVersion}`);
        }
        const entries = [entry('loader', loader.version)];
        if (!isUnobfuscated(minecraftVersion)) {
            const yarn = await this.context.fetchJson<MetaYarnVersion[]>(`${this.meta.meta}/v2/versions/yarn/${encodeURIComponent(minecraftVersion)}`);
            if (!yarn[0]) {
                throw new Error(`No hay mappings de Yarn para Minecraft ${minecraftVersion}`);
            }
            entries.push(entry('yarn', yarn[0].version));
        }
        entries.push(entry('fabric-api', api), entry('loom', this.meta.loomVersion), entry('gradle', this.meta.gradle.version));
        return { loader: 'fabric', minecraft: minecraftVersion, java, entries };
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
        const packagePath = spec.packageName.split('.');
        const write = async (relative: string, content: string | Buffer): Promise<void> => {
            const file = path.join(targetDir, relative);
            await fsp.mkdir(path.dirname(file), { recursive: true });
            await fsp.writeFile(file, content);
        };

        await write('settings.gradle', settingsGradle(spec));
        await write('build.gradle', buildGradle(spec, deps));
        await write('gradle.properties', gradleProperties(spec, deps));
        await write('.gitignore', GITIGNORE);
        await write(path.join('gradle', 'wrapper', 'gradle-wrapper.properties'), wrapperProperties(this.meta.gradle.version, this.meta.gradle.distributionSha256));

        const wrapperDir = path.join(this.context.moduleDir, 'templates', 'wrapper');
        await write('gradlew', await fsp.readFile(path.join(wrapperDir, 'gradlew')));
        await write('gradlew.bat', await fsp.readFile(path.join(wrapperDir, 'gradlew.bat')));
        await write(path.join('gradle', 'wrapper', 'gradle-wrapper.jar'), await fsp.readFile(path.join(wrapperDir, 'gradle-wrapper.jar')));
        await fsp.chmod(path.join(targetDir, 'gradlew'), 0o755).catch(() => undefined);

        await write(path.join('src', 'main', 'resources', 'fabric.mod.json'), fabricModJson(spec, deps, stable));
        await write(path.join('src', 'main', 'java', ...packagePath, `${className}.java`), mainClass(spec, deps));
        if (supportsSplitSources(deps.minecraft)) {
            await write(path.join('src', 'client', 'java', ...packagePath, 'client', `${className}Client.java`), clientClass(spec));
        }
    }

    codeLayout(projectDir: string): Promise<CodeLayout | undefined> {
        return fabricCodeLayout(projectDir);
    }

    readProject(projectDir: string): ReturnType<LoaderModule['readProject']> {
        return readFabricProject(projectDir);
    }

    applyDependencies(projectDir: string, deps: DependencySet): Promise<void> {
        return applyFabricDependencies(projectDir, deps, { gradleSha256: this.meta.gradle.distributionSha256 });
    }
}
