import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isRetryable, ToolchainError } from './errors.js';
import { exists, hashFile, HashAlgorithm, renameWithRetry, writeFileAtomic } from './fs-utils.js';
import { assertSecureUrl, httpGet, HttpOptions } from './http.js';

export interface Checksum {
    algorithm: HashAlgorithm;
    value: string;
}

export interface DownloadProgress {
    received: number;
    total?: number;
}

export interface DownloadOptions extends Pick<HttpOptions, 'signal' | 'idleTimeoutMs' | 'allowLoopbackHttp'> {
    url: string;
    checksum: Checksum;
    dest: string;
    onProgress?: (progress: DownloadProgress) => void;
    /** Reintentos ante errores transitorios; cada reintento reanuda donde se quedó. */
    retries?: number;
    retryDelayMs?: number;
}

interface PartialState {
    url: string;
    checksum: Checksum;
}

const HEX = /^[0-9a-f]+$/i;
const HASH_LENGTH: Record<HashAlgorithm, number> = { sha1: 40, sha256: 64, sha512: 128 };

/**
 * Descarga un archivo de forma segura y reanudable:
 * - solo HTTPS, también en cada redirección (RNF-08);
 * - se escribe en `<dest>.partial` y, si la conexión se corta, se reintenta con
 *   `Range` desde el último byte recibido (RNF-06);
 * - solo se mueve a `dest` cuando el checksum coincide; si no coincide se borra (RNF-08).
 */
export async function downloadVerified(options: DownloadOptions): Promise<string> {
    const { dest, checksum } = options;
    assertSecureUrl(options.url, options.allowLoopbackHttp);
    const expected = checksum.value.toLowerCase();
    if (!HEX.test(expected) || expected.length !== HASH_LENGTH[checksum.algorithm]) {
        throw new ToolchainError('CHECKSUM_MISSING', `No hay un checksum válido para ${options.url}; no se descargará`, { url: options.url });
    }

    await fsp.mkdir(path.dirname(dest), { recursive: true });
    if (await exists(dest) && await hashFile(dest, checksum.algorithm) === expected) {
        return dest;
    }

    const partial = `${dest}.partial`;
    const stateFile = `${partial}.json`;
    await discardStalePartial(partial, stateFile, { url: options.url, checksum: { ...checksum, value: expected } });

    const retries = options.retries ?? 5;
    const baseDelay = options.retryDelayMs ?? 1000;
    for (let attempt = 0; ; attempt++) {
        try {
            await fetchIntoPartial(options, partial);
            break;
        } catch (error) {
            if (!isRetryable(error) || attempt >= retries) {
                throw error;
            }
            await delay(baseDelay * 2 ** attempt, options.signal);
        }
    }

    const actual = await hashFile(partial, checksum.algorithm);
    if (actual !== expected) {
        await fsp.rm(partial, { force: true });
        await fsp.rm(stateFile, { force: true });
        throw new ToolchainError('CHECKSUM_MISMATCH',
            `El archivo descargado no coincide con su checksum (${checksum.algorithm}); se descartó por seguridad`,
            { url: options.url, expected, actual });
    }
    await fsp.rm(dest, { force: true });
    await renameWithRetry(partial, dest);
    await fsp.rm(stateFile, { force: true });
    return dest;
}

/** Un `.partial` solo se reanuda si corresponde a la misma URL y checksum. */
async function discardStalePartial(partial: string, stateFile: string, state: PartialState): Promise<void> {
    let previous: PartialState | undefined;
    try {
        previous = JSON.parse(await fsp.readFile(stateFile, 'utf8')) as PartialState;
    } catch {
        previous = undefined;
    }
    const same = previous?.url === state.url
        && previous.checksum.algorithm === state.checksum.algorithm
        && previous.checksum.value === state.checksum.value;
    if (!same) {
        await fsp.rm(partial, { force: true });
        await writeFileAtomic(stateFile, JSON.stringify(state));
    }
}

async function fetchIntoPartial(options: DownloadOptions, partial: string): Promise<void> {
    const start = await fsp.stat(partial).then(s => s.size, () => 0);

    const response = await httpGet(options.url, {
        signal: options.signal,
        idleTimeoutMs: options.idleTimeoutMs,
        allowLoopbackHttp: options.allowLoopbackHttp,
        headers: start > 0 ? { Range: `bytes=${start}-` } : {}
    });
    const status = response.statusCode ?? 0;

    if (status === 416 && start > 0) {
        // El servidor dice que no queda nada por enviar: el checksum decidirá si está completo.
        response.resume();
        return;
    }
    if (status !== 200 && status !== 206) {
        response.resume();
        throw new ToolchainError('HTTP_STATUS', `El servidor respondió ${status} al descargar ${options.url}`, { url: options.url, status });
    }

    const append = status === 206;
    const offset = append ? start : 0;
    const length = Number(response.headers['content-length']);
    const total = Number.isFinite(length) ? offset + length : undefined;
    let received = offset;
    options.onProgress?.({ received, total });

    const counter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
            received += chunk.length;
            options.onProgress?.({ received, total });
            callback(null, chunk);
        }
    });

    try {
        await pipeline(response, counter, fs.createWriteStream(partial, { flags: append ? 'a' : 'w' }), { signal: options.signal });
    } catch (error) {
        if (options.signal?.aborted) {
            throw new ToolchainError('CANCELLED', 'Descarga cancelada');
        }
        throw new ToolchainError('NETWORK', `Se cortó la descarga de ${options.url}`, { url: options.url, received }, { cause: error });
    }
    if (total !== undefined && received < total) {
        throw new ToolchainError('NETWORK', `La descarga de ${options.url} terminó antes de tiempo`, { url: options.url, received, total });
    }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new ToolchainError('CANCELLED', 'Operación cancelada'));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = (): void => {
            clearTimeout(timer);
            reject(new ToolchainError('CANCELLED', 'Operación cancelada'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}
