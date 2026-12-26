import { Checksum } from './download.js';
import { ToolchainError } from './errors.js';
import { fetchJson, HttpOptions } from './http.js';

export interface ReleaseAsset {
    name: string;
    url: string;
    size: number;
    checksum: Checksum;
}

export interface Release {
    /** Etiqueta sin la `v` inicial: `v0.2.0` → `0.2.0`. */
    version: string;
    notes: string;
    page: string;
    assets: ReleaseAsset[];
}

interface GitHubRelease {
    tag_name: string;
    body?: string | null;
    html_url: string;
    assets: Array<{ name: string; browser_download_url: string; size: number; digest?: string | null }>;
}

/** Última versión publicada de un repositorio; `undefined` si no hay ninguna (o es privado). */
export async function latestRelease(repository: string, http: HttpOptions = {}): Promise<Release | undefined> {
    let release: GitHubRelease;
    try {
        release = await fetchJson<GitHubRelease>(`https://api.github.com/repos/${repository}/releases/latest`, http);
    } catch (error) {
        if (error instanceof ToolchainError && error.detail.status === 404) {
            return undefined;
        }
        throw error;
    }
    return {
        version: release.tag_name.replace(/^v/, ''),
        notes: release.body ?? '',
        page: release.html_url,
        // Sin huella no se podría comprobar la descarga (RNF-08): esos archivos no se ofrecen.
        assets: release.assets.flatMap(a => a.digest?.startsWith('sha256:')
            ? [{ name: a.name, url: a.browser_download_url, size: a.size, checksum: { algorithm: 'sha256' as const, value: a.digest.slice(7) } }]
            : [])
    };
}
