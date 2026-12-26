import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { downloadVerified } from './download.js';
import { ToolchainError } from './errors.js';
import { exists } from './fs-utils.js';
import { latestRelease, ReleaseAsset } from './github.js';
import { installArchiveAtomically } from './install.js';
import { IdeModsPaths } from './paths.js';
import { ProgressListener } from './toolchain-manager.js';

export interface GitInstallation {
    /** Ruta del programa, o `git` si es el del sistema. */
    path: string;
    version: string;
}

export interface GitOptions {
    paths: IdeModsPaths;
    platform?: NodeJS.Platform;
    arch?: string;
    /** Programa que se busca en el sistema (en pruebas, uno que no existe). */
    systemGit?: string;
    resolvePackage?: () => Promise<ReleaseAsset>;
    downloadOverrides?: { allowLoopbackHttp?: boolean };
}

export interface GitStatus {
    /** Dirección de GitHub, si el proyecto ya está conectado. */
    remote?: string;
    branch?: string;
    name?: string;
    email?: string;
    /** Archivos con cambios sin guardar en el historial. */
    changes: number;
}

export interface GitIdentity {
    name: string;
    email: string;
}

const GITHUB_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+?(?:\.git)?\/?$/;

/**
 * Git para guardar el historial de los mods y subirlos a GitHub (RF-15). Usa el del
 * sistema si lo hay; si no, instala una copia propia en la carpeta de IDEMods. La
 * configuración se guarda solo en cada proyecto (RNF-07).
 */
export class GitManager {
    protected readonly platform: NodeJS.Platform;
    protected installing: Promise<GitInstallation> | undefined;

    constructor(protected readonly options: GitOptions) {
        this.platform = options.platform ?? process.platform;
    }

    async find(): Promise<GitInstallation | undefined> {
        for (const candidate of [this.options.systemGit ?? 'git', this.managedPath]) {
            const version = await gitVersion(candidate);
            if (version) {
                return { path: candidate, version };
            }
        }
        return undefined;
    }

    protected get managedPath(): string {
        return path.join(this.options.paths.toolchains, 'git', 'cmd', 'git.exe');
    }

    async ensure(onProgress?: ProgressListener): Promise<GitInstallation> {
        const found = await this.find();
        if (found) {
            return found;
        }
        this.installing ??= this.install(onProgress).finally(() => { this.installing = undefined; });
        return this.installing;
    }

    protected async install(onProgress?: ProgressListener): Promise<GitInstallation> {
        if (this.platform !== 'win32') {
            throw new ToolchainError('UNSUPPORTED_PLATFORM', 'Instala Git con el gestor de paquetes de tu sistema');
        }
        onProgress?.({ toolchain: 'git', phase: 'resolving' });
        const asset = await (this.options.resolvePackage ?? (() => this.resolveMinGit()))();
        const { toolchains, downloads } = this.options.paths;
        const archive = path.join(downloads, asset.name);
        await downloadVerified({
            url: asset.url,
            checksum: asset.checksum,
            dest: archive,
            ...this.options.downloadOverrides,
            onProgress: p => onProgress?.({ toolchain: 'git', phase: 'downloading', received: p.received, total: p.total ?? asset.size })
        });
        onProgress?.({ toolchain: 'git', phase: 'installing' });
        await fsp.mkdir(toolchains, { recursive: true });
        await installArchiveAtomically({
            archive, toolchainsDir: toolchains, id: 'git',
            validate: async root => {
                if (!await exists(path.join(root, 'cmd', 'git.exe'))) {
                    throw new ToolchainError('EXTRACT_FAILED', 'El paquete descargado no contiene Git');
                }
            }
        });
        await fsp.rm(archive, { force: true });
        const version = await gitVersion(this.managedPath);
        if (!version) {
            throw new ToolchainError('EXTRACT_FAILED', 'Git se instaló pero no arranca');
        }
        onProgress?.({ toolchain: 'git', phase: 'done' });
        return { path: this.managedPath, version };
    }

    /** MinGit: la versión reducida que publica Git for Windows para incluirla en otros programas. */
    protected async resolveMinGit(): Promise<ReleaseAsset> {
        const suffix = (this.options.arch ?? process.arch) === 'arm64' ? 'arm64' : '64-bit';
        const asset = (await latestRelease('git-for-windows/git'))?.assets.find(a => new RegExp(`^MinGit-[\\d.]+-${suffix}\\.zip$`).test(a.name));
        if (!asset) {
            throw new ToolchainError('METADATA', 'No se encontró una versión de Git para descargar');
        }
        return asset;
    }

    protected async git(dir: string, ...args: string[]): Promise<string> {
        const git = await this.ensure();
        return runGit(git.path, dir, args);
    }

    async status(dir: string): Promise<GitStatus> {
        if (!await this.find()) {
            return { changes: 0 };
        }
        const read = (...args: string[]): Promise<string | undefined> => this.git(dir, ...args).then(text => text.trim() || undefined, () => undefined);
        const [name, email] = await Promise.all([read('config', 'user.name'), read('config', 'user.email')]);
        if (!await this.isRepository(dir)) {
            return { changes: 0, name, email };
        }
        const [remote, branch, changes] = await Promise.all([
            read('config', '--get', 'remote.origin.url'), read('symbolic-ref', '--short', 'HEAD'), read('status', '--porcelain')
        ]);
        return { remote, branch, name, email, changes: changes?.split('\n').length ?? 0 };
    }

    /** `false` si solo es una carpeta dentro de otro repositorio. */
    protected isRepository(dir: string): Promise<boolean> {
        return exists(path.join(dir, '.git'));
    }

    /** Guarda todos los cambios en el historial. No hace nada si no hay ninguno. */
    async commit(dir: string, message: string, identity?: GitIdentity): Promise<void> {
        if (!await this.isRepository(dir)) {
            await this.git(dir, 'init', '--initial-branch=main');
        }
        if (identity) {
            await this.git(dir, 'config', 'user.name', identity.name);
            await this.git(dir, 'config', 'user.email', identity.email);
        }
        await this.git(dir, 'add', '--all');
        if (await exists(path.join(dir, 'gradlew'))) {
            // Windows no guarda el permiso de ejecución que hace falta en Linux y macOS.
            // En esos sistemas también se cambia en el disco, o Git vería siempre un cambio pendiente.
            await fsp.chmod(path.join(dir, 'gradlew'), 0o755).catch(() => undefined);
            await this.git(dir, 'update-index', '--chmod=+x', 'gradlew').catch(() => undefined);
        }
        if ((await this.git(dir, 'status', '--porcelain')).trim()) {
            await this.git(dir, 'commit', '--message', message);
        }
    }

    /** Conecta el proyecto con un repositorio vacío de GitHub y lo sube. */
    async publish(dir: string, url: string, message: string, identity?: GitIdentity): Promise<void> {
        if (!GITHUB_URL.test(url)) {
            throw new GitError('GIT_BAD_URL', `No es la dirección de un repositorio de GitHub: ${url}`);
        }
        await this.commit(dir, message, identity);
        const previous = (await this.status(dir)).remote;
        await this.git(dir, 'remote', ...(previous ? ['set-url'] : ['add']), 'origin', url);
        try {
            await this.push(dir);
        } catch (error) {
            // Que un intento fallido no deje el proyecto conectado a una dirección equivocada.
            await (previous ? this.git(dir, 'remote', 'set-url', 'origin', previous) : this.git(dir, 'remote', 'remove', 'origin')).catch(() => undefined);
            throw error;
        }
    }

    async push(dir: string): Promise<void> {
        await this.git(dir, 'push', '--set-upstream', 'origin', 'HEAD');
    }
}

export type GitErrorCode = 'GIT_BAD_URL' | 'GIT_REMOTE_AHEAD' | 'GIT_AUTH' | 'GIT_REPO_NOT_FOUND' | 'GIT_EMAIL_PRIVATE' | 'GIT_FAILED' | 'NETWORK';

export class GitError extends Error {
    constructor(readonly code: GitErrorCode, message: string) {
        super(message);
        this.name = 'GitError';
    }
}

/** Traduce los mensajes de Git a un código que la interfaz sabe explicar. */
export function classifyGitError(output: string): GitErrorCode {
    if (/GH007|private email address/i.test(output)) {
        return 'GIT_EMAIL_PRIVATE';
    }
    if (/\[(?:remote )?rejected\]|non-fast-forward|fetch first/i.test(output)) {
        return 'GIT_REMOTE_AHEAD';
    }
    if (/repository .*not found/i.test(output)) {
        return 'GIT_REPO_NOT_FOUND';
    }
    if (/authentication failed|could not read (?:username|password)|terminal prompts disabled|error: 403|access denied|permission to \S+ denied/i.test(output)) {
        return 'GIT_AUTH';
    }
    if (/could not resolve host|failed to connect|connection (?:timed out|was reset)/i.test(output)) {
        return 'NETWORK';
    }
    return 'GIT_FAILED';
}

function execGit(git: string, args: string[], cwd?: string): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise(resolve => {
        execFile(git, args, {
            cwd, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
            // Mensajes en inglés (para reconocerlos) y nada de preguntas en una consola que nadie ve.
            env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' }
        }, (error, stdout, stderr) => resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout, stderr }));
    });
}

async function runGit(git: string, cwd: string, args: string[]): Promise<string> {
    const { code, stdout, stderr } = await execGit(git, args, cwd);
    if (code !== 0) {
        const output = (stderr || stdout).trim();
        throw new GitError(classifyGitError(output), output || `git ${args[0]} terminó con el código ${code}`);
    }
    return stdout;
}

async function gitVersion(git: string): Promise<string | undefined> {
    const { code, stdout } = await execGit(git, ['--version']);
    return code === 0 ? /git version (\S+)/.exec(stdout)?.[1] : undefined;
}
