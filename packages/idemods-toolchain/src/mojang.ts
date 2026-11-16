import { ToolchainError } from './errors.js';
import { hashBuffer } from './fs-utils.js';
import { fetchBuffer, fetchJson, HttpOptions } from './http.js';

const VERSION_MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

interface VersionManifest {
    latest: { release: string; snapshot: string };
    versions: Array<{ id: string; type: string; url: string; sha1: string }>;
}

export interface MojangOptions extends HttpOptions {
    manifestUrl?: string;
}

/**
 * Versión de Java que necesita una versión de Minecraft, según los metadatos oficiales
 * de Mojang. Las versiones antiguas no lo indican y usan Java 8.
 */
export async function javaMajorForMinecraft(versionId: string | 'latest-release', options: MojangOptions = {}): Promise<number> {
    const manifest = await fetchJson<VersionManifest>(options.manifestUrl ?? VERSION_MANIFEST, options);
    const id = versionId === 'latest-release' ? manifest.latest?.release : versionId;
    const entry = manifest.versions?.find(v => v.id === id);
    if (!entry) {
        throw new ToolchainError('METADATA', `Minecraft ${id} no aparece en los metadatos de Mojang`, { versionId: id });
    }
    const buffer = await fetchBuffer(entry.url, options);
    const actual = hashBuffer(buffer, 'sha1');
    if (actual !== entry.sha1.toLowerCase()) {
        throw new ToolchainError('CHECKSUM_MISMATCH', `Los metadatos de Minecraft ${id} no coinciden con su checksum`, { url: entry.url });
    }
    let json: { javaVersion?: { majorVersion?: number } };
    try {
        json = JSON.parse(buffer.toString('utf8'));
    } catch (error) {
        throw new ToolchainError('METADATA', `Metadatos de Minecraft ${id} no válidos`, { url: entry.url }, { cause: error });
    }
    return json.javaVersion?.majorVersion ?? 8;
}
