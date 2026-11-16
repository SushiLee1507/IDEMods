import http from 'node:http';
import https from 'node:https';
import { ToolchainError } from './errors.js';

export interface HttpOptions {
    headers?: Record<string, string>;
    signal?: AbortSignal;
    /** Tiempo máximo sin recibir datos antes de considerar la conexión caída. */
    idleTimeoutMs?: number;
    maxRedirects?: number;
    /**
     * SOLO PARA PRUEBAS: permite `http://` hacia 127.0.0.1/localhost. El código de
     * producción nunca lo activa: toda descarga real usa HTTPS (RNF-08).
     */
    allowLoopbackHttp?: boolean;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const USER_AGENT = 'IDEMods/0.1';

export function assertSecureUrl(raw: string, allowLoopbackHttp = false): URL {
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new ToolchainError('INSECURE_URL', `URL no válida: ${raw}`, { url: raw });
    }
    if (url.protocol === 'https:') {
        return url;
    }
    if (url.protocol === 'http:' && allowLoopbackHttp && LOOPBACK_HOSTS.has(url.hostname)) {
        return url;
    }
    throw new ToolchainError('INSECURE_URL', `Solo se permiten descargas HTTPS (${url.protocol}//${url.host})`, { url: raw });
}

/**
 * GET que sigue redirecciones (comprobando que cada salto sigue siendo HTTPS) y
 * devuelve la respuesta final sin consumir. El llamador decide qué hacer con el cuerpo.
 */
export function httpGet(rawUrl: string, options: HttpOptions = {}, redirectsLeft = options.maxRedirects ?? 8): Promise<http.IncomingMessage> {
    let url: URL;
    try {
        url = assertSecureUrl(rawUrl, options.allowLoopbackHttp);
    } catch (error) {
        return Promise.reject(error);
    }
    if (options.signal?.aborted) {
        return Promise.reject(cancelled());
    }
    return new Promise((resolve, reject) => {
        const client = url.protocol === 'https:' ? https : http;
        const request = client.get(url, {
            headers: { 'User-Agent': USER_AGENT, ...options.headers }
        }, response => {
            const status = response.statusCode ?? 0;
            const location = response.headers.location;
            if (status >= 300 && status < 400 && location) {
                response.resume();
                cleanup();
                if (redirectsLeft <= 0) {
                    reject(new ToolchainError('TOO_MANY_REDIRECTS', `Demasiadas redirecciones al descargar ${rawUrl}`, { url: rawUrl }));
                    return;
                }
                const next = new URL(location, url).toString();
                httpGet(next, options, redirectsLeft - 1).then(resolve, reject);
                return;
            }
            cleanup();
            resolve(response);
        });
        const onAbort = (): void => {
            request.destroy(cancelled());
        };
        const cleanup = (): void => options.signal?.removeEventListener('abort', onAbort);
        options.signal?.addEventListener('abort', onAbort, { once: true });
        request.setTimeout(options.idleTimeoutMs ?? 30_000, () => {
            request.destroy(new ToolchainError('NETWORK', `Sin respuesta de ${url.host}`, { url: rawUrl }));
        });
        request.on('error', error => {
            cleanup();
            reject(error instanceof ToolchainError
                ? error
                : new ToolchainError('NETWORK', `No se pudo conectar con ${url.host}: ${error.message}`, { url: rawUrl }, { cause: error }));
        });
    });
}

export async function fetchBuffer(rawUrl: string, options: HttpOptions = {}): Promise<Buffer> {
    const response = await httpGet(rawUrl, options);
    const status = response.statusCode ?? 0;
    if (status !== 200) {
        response.resume();
        throw new ToolchainError('HTTP_STATUS', `El servidor respondió ${status} para ${rawUrl}`, { url: rawUrl, status });
    }
    const chunks: Buffer[] = [];
    try {
        for await (const chunk of response) {
            chunks.push(chunk as Buffer);
        }
    } catch (error) {
        throw new ToolchainError('NETWORK', `Se cortó la conexión al leer ${rawUrl}`, { url: rawUrl }, { cause: error });
    }
    return Buffer.concat(chunks);
}

export async function fetchJson<T = unknown>(rawUrl: string, options: HttpOptions = {}): Promise<T> {
    const buffer = await fetchBuffer(rawUrl, { ...options, headers: { Accept: 'application/json', ...options.headers } });
    try {
        return JSON.parse(buffer.toString('utf8')) as T;
    } catch (error) {
        throw new ToolchainError('METADATA', `Respuesta no válida de ${rawUrl}`, { url: rawUrl }, { cause: error });
    }
}

function cancelled(): ToolchainError {
    return new ToolchainError('CANCELLED', 'Operación cancelada');
}
