import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

export type HashAlgorithm = 'sha1' | 'sha256' | 'sha512';

export async function exists(target: string): Promise<boolean> {
    try {
        await fsp.access(target);
        return true;
    } catch {
        return false;
    }
}

export async function hashFile(file: string, algorithm: HashAlgorithm): Promise<string> {
    const hash = crypto.createHash(algorithm);
    await pipeline(fs.createReadStream(file), hash);
    return hash.digest('hex');
}

export function hashBuffer(buffer: Buffer, algorithm: HashAlgorithm): string {
    return crypto.createHash(algorithm).update(buffer).digest('hex');
}

/** Escribe un archivo de forma atómica: nunca queda a medio escribir (RNF-06). */
export async function writeFileAtomic(file: string, content: string): Promise<void> {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`;
    await fsp.writeFile(tmp, content, 'utf8');
    await renameWithRetry(tmp, file);
}

/**
 * En Windows un antivirus o el indexador pueden bloquear un archivo recién creado
 * durante unos milisegundos; se reintenta antes de dar el renombrado por fallido.
 */
export async function renameWithRetry(from: string, to: string, attempts = 8): Promise<void> {
    for (let i = 0; ; i++) {
        try {
            await fsp.rename(from, to);
            return;
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (i >= attempts - 1 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
                throw error;
            }
            await new Promise(resolve => setTimeout(resolve, 100 * (i + 1)));
        }
    }
}

/**
 * Huella de una carpeta: rutas y tamaños de todos sus archivos. Detecta archivos que
 * faltan, sobran o quedaron truncados sin tener que leer cientos de MB.
 */
export async function directoryFingerprint(root: string): Promise<string> {
    const entries: string[] = [];
    async function walk(dir: string): Promise<void> {
        for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                await walk(full);
            } else if (entry.isFile()) {
                const { size } = await fsp.stat(full);
                entries.push(`${path.relative(root, full).split(path.sep).join('/')}\0${size}`);
            }
        }
    }
    await walk(root);
    entries.sort();
    return crypto.createHash('sha256').update(entries.join('\n')).digest('hex');
}
