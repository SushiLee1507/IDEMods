import { ModuleContext } from 'idemods-module-api';
import { fetchBuffer, fetchJson, HttpOptions, javaMajorForMinecraft } from 'idemods-toolchain';
import { DiscoveredModule } from './module-host.js';

export interface ModuleContextOptions {
    /** Cuánto se reutiliza una respuesta de metadatos (evita repetir descargas). */
    cacheTtlMs?: number;
    http?: HttpOptions;
    javaMajorForMinecraft?: (version: string) => Promise<number>;
    log?: (level: 'info' | 'warn' | 'error', message: string) => void;
}

/**
 * Crea los servicios que recibe cada módulo. Toda la red pasa por el cliente HTTPS
 * de `idemods-toolchain` (RNF-08), con una caché corta en memoria.
 */
export function createModuleContextFactory(options: ModuleContextOptions = {}): (module: DiscoveredModule) => ModuleContext {
    const ttl = options.cacheTtlMs ?? 5 * 60_000;
    const cache = new Map<string, { at: number; value: Promise<unknown> }>();
    const cached = <T>(key: string, load: () => Promise<T>): Promise<T> => {
        const hit = cache.get(key);
        if (hit && Date.now() - hit.at < ttl) {
            return hit.value as Promise<T>;
        }
        const value = load();
        cache.set(key, { at: Date.now(), value });
        value.catch(() => cache.delete(key));
        return value;
    };
    const javaFor = options.javaMajorForMinecraft ?? (version => javaMajorForMinecraft(version, options.http));
    const log = options.log ?? ((level, message) => console[level](message));

    return module => ({
        moduleDir: module.dir,
        fetchJson: <T>(url: string) => cached(`json:${url}`, () => fetchJson<T>(url, options.http)),
        fetchText: (url: string) => cached(`text:${url}`, async () => (await fetchBuffer(url, options.http)).toString('utf8')),
        javaMajorForMinecraft: (version: string) => cached(`java:${version}`, () => javaFor(version)),
        log: {
            info: message => log('info', `[${module.manifest.id}] ${message}`),
            warn: message => log('warn', `[${module.manifest.id}] ${message}`),
            error: message => log('error', `[${module.manifest.id}] ${message}`)
        }
    });
}
