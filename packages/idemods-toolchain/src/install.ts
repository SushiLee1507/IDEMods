import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import extractZip from 'extract-zip';
import * as tar from 'tar';
import { ToolchainError, toToolchainError } from './errors.js';
import { exists, renameWithRetry } from './fs-utils.js';

export async function extractArchive(archive: string, destDir: string): Promise<void> {
    await fsp.mkdir(destDir, { recursive: true });
    try {
        if (archive.endsWith('.zip')) {
            await extractZip(archive, { dir: path.resolve(destDir) });
        } else if (/\.(tar\.gz|tgz)$/.test(archive)) {
            await tar.x({ file: archive, cwd: destDir, strict: true });
        } else {
            throw new ToolchainError('EXTRACT_FAILED', `Formato de archivo no soportado: ${path.basename(archive)}`);
        }
    } catch (error) {
        throw toToolchainError(error, 'EXTRACT_FAILED', `No se pudo descomprimir ${path.basename(archive)}`);
    }
}

export interface AtomicInstallOptions {
    archive: string;
    toolchainsDir: string;
    /** Nombre de la carpeta final dentro de `toolchainsDir`, por ejemplo `jdk-21`. */
    id: string;
    /** Comprueba el contenido extraído antes de darlo por bueno; lanza si no sirve. */
    validate: (root: string) => Promise<void>;
}

/**
 * Instala un archivo comprimido sin dejar nunca el entorno a medias (RNF-06):
 * se extrae en una carpeta temporal, se valida y solo entonces se intercambia con
 * la instalación anterior mediante renombrados.
 */
export async function installArchiveAtomically(options: AtomicInstallOptions): Promise<string> {
    const { toolchainsDir, id } = options;
    const tag = crypto.randomUUID().slice(0, 8);
    const staging = path.join(toolchainsDir, `.staging-${id}-${tag}`);
    const final = path.join(toolchainsDir, id);
    const old = path.join(toolchainsDir, `.old-${id}-${tag}`);
    try {
        await extractArchive(options.archive, staging);
        const root = await singleRoot(staging);
        await options.validate(root);

        const hadPrevious = await exists(final);
        if (hadPrevious) {
            await renameWithRetry(final, old);
        }
        try {
            await renameWithRetry(root, final);
        } catch (error) {
            if (hadPrevious) {
                await renameWithRetry(old, final).catch(() => undefined);
            }
            throw toToolchainError(error, 'FILESYSTEM', `No se pudo colocar ${id} en su carpeta`);
        }
        await fsp.rm(old, { recursive: true, force: true }).catch(() => undefined);
        return final;
    } finally {
        await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    }
}

/** Borra restos de instalaciones interrumpidas (por ejemplo, si se apagó el PC). */
export async function cleanupInterruptedInstalls(toolchainsDir: string): Promise<void> {
    let entries: string[];
    try {
        entries = await fsp.readdir(toolchainsDir);
    } catch {
        return;
    }
    await Promise.all(entries
        .filter(name => name.startsWith('.staging-') || name.startsWith('.old-'))
        .map(name => fsp.rm(path.join(toolchainsDir, name), { recursive: true, force: true }).catch(() => undefined)));
}

/** Los JDK vienen dentro de una carpeta (`jdk-21.0.5+11/`); si es así, se usa esa. */
async function singleRoot(dir: string): Promise<string> {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    if (entries.length === 1 && entries[0].isDirectory()) {
        return path.join(dir, entries[0].name);
    }
    return dir;
}
