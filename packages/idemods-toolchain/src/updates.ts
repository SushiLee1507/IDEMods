import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { compareVersions, MODULE_API_VERSION, ModuleManifest } from 'idemods-module-api';
import { downloadVerified } from './download.js';
import { ToolchainError } from './errors.js';
import { latestRelease, Release } from './github.js';
import { fetchJson, HttpOptions } from './http.js';
import { installArchiveAtomically } from './install.js';
import { IdeModsPaths } from './paths.js';
import { ProgressListener } from './toolchain-manager.js';

/** Un módulo en `modules.json`, el índice que publica scripts/pack-modules.mjs. */
export interface PublishedModule {
    id: string;
    version: string;
    displayName: string;
    apiVersion: number;
    file: string;
    sha256: string;
    size: number;
}

export interface AvailableUpdates {
    /** Versión nueva del IDE, si la hay. */
    ide?: { version: string; notes: string; page: string; size: number };
    modules: PublishedModule[];
    /** `true` si no hay nada publicado con lo que comparar. */
    nothingPublished: boolean;
}

export interface UpdaterOptions {
    paths: IdeModsPaths;
    repository: string;
    currentVersion: string;
    http?: HttpOptions;
    latest?: () => Promise<Release | undefined>;
    /** Dónde están los módulos publicados. */
    modulesUrl?: string;
}

/**
 * Actualiza el IDE y sus módulos desde GitHub (RF-16). Todo se descarga por HTTPS con su
 * huella SHA-256 (RNF-08). Los módulos se publican aparte, así que admiten versiones
 * nuevas de Minecraft sin una versión nueva del IDE (RNF-05).
 */
export class Updater {
    constructor(protected readonly options: UpdaterOptions) { }

    get currentVersion(): string {
        return this.options.currentVersion;
    }

    protected get modulesUrl(): string {
        return this.options.modulesUrl ?? `https://github.com/${this.options.repository}/releases/download/modules`;
    }

    protected latest(): Promise<Release | undefined> {
        return (this.options.latest ?? (() => latestRelease(this.options.repository, this.options.http)))();
    }

    protected installer(release: Release | undefined): Release['assets'][number] | undefined {
        return release?.assets.find(a => /^IDEMods-Setup-.*\.exe$/.test(a.name));
    }

    protected async publishedModules(): Promise<PublishedModule[] | undefined> {
        try {
            const index = await fetchJson<{ modules: PublishedModule[] }>(`${this.modulesUrl}/modules.json`, this.options.http);
            return index.modules;
        } catch (error) {
            if (error instanceof ToolchainError && error.detail.status === 404) {
                return undefined;
            }
            throw error;
        }
    }

    async check(installed: ModuleManifest[]): Promise<AvailableUpdates> {
        const [release, published] = await Promise.all([this.latest(), this.publishedModules()]);
        const asset = this.installer(release);
        const newer = release && asset && compareVersions(release.version, this.options.currentVersion) > 0;
        return {
            ide: newer ? { version: release.version, notes: release.notes, page: release.page, size: asset.size } : undefined,
            modules: (published ?? []).filter(m => {
                const current = installed.find(i => i.id === m.id);
                // Los de otra versión de la API llegarán con el IDE que la admita.
                return m.apiVersion === MODULE_API_VERSION && (!current || compareVersions(m.version, current.version) > 0);
            }),
            nothingPublished: !asset && !published
        };
    }

    async installModules(modules: PublishedModule[], onProgress?: ProgressListener): Promise<void> {
        const target = path.join(this.options.paths.home, 'modules');
        for (const module of modules) {
            // Sale de internet: que no pueda señalar fuera de su carpeta.
            if (!/^[\w-]+$/.test(module.id) || !/^[\w.-]+\.zip$/.test(module.file)) {
                throw new ToolchainError('METADATA', `Módulo no válido: ${module.id}`);
            }
            const archive = path.join(this.options.paths.downloads, module.file);
            await downloadVerified({
                url: `${this.modulesUrl}/${module.file}`,
                checksum: { algorithm: 'sha256', value: module.sha256 },
                dest: archive,
                allowLoopbackHttp: this.options.http?.allowLoopbackHttp,
                onProgress: p => onProgress?.({ toolchain: 'modules', phase: 'downloading', received: p.received, total: p.total ?? module.size })
            });
            await fsp.mkdir(target, { recursive: true });
            await installArchiveAtomically({
                archive, toolchainsDir: target, id: module.id,
                validate: async root => {
                    const manifest = JSON.parse(await fsp.readFile(path.join(root, 'module.json'), 'utf8')) as ModuleManifest;
                    if (manifest.id !== module.id || manifest.version !== module.version) {
                        throw new ToolchainError('EXTRACT_FAILED', `El paquete no contiene ${module.id} ${module.version}`);
                    }
                }
            });
            await fsp.rm(archive, { force: true });
        }
    }

    /** Descarga y comprueba el instalador de la última versión. */
    async downloadInstaller(onProgress?: ProgressListener): Promise<string> {
        const release = await this.latest();
        const asset = this.installer(release);
        if (!asset) {
            throw new ToolchainError('METADATA', 'No hay ningún instalador publicado');
        }
        const dir = path.join(this.options.paths.downloads, 'updates');
        const dest = path.join(dir, asset.name);
        // Los de versiones anteriores ya no sirven y pesan mucho.
        for (const old of await fsp.readdir(dir).catch(() => [] as string[])) {
            if (!old.startsWith(asset.name)) {
                await fsp.rm(path.join(dir, old), { force: true }).catch(() => undefined);
            }
        }
        return downloadVerified({
            url: asset.url, checksum: asset.checksum, dest, allowLoopbackHttp: this.options.http?.allowLoopbackHttp,
            onProgress: p => onProgress?.({ toolchain: 'idemods', phase: 'downloading', received: p.received, total: p.total ?? asset.size })
        });
    }

    /** El instalador cierra IDEMods, lo sustituye y lo vuelve a abrir. */
    launchInstaller(installer: string): void {
        spawn(installer, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    }
}
