import { Checksum } from './download.js';
import { ToolchainError } from './errors.js';
import { fetchJson, HttpOptions } from './http.js';

export interface JdkPackage {
    major: number;
    version: string;
    url: string;
    checksum: Checksum;
    fileName: string;
    size?: number;
}

export interface AdoptiumOptions extends HttpOptions {
    platform?: NodeJS.Platform;
    arch?: string;
    apiBase?: string;
}

const API_BASE = 'https://api.adoptium.net/v3';

export function adoptiumPlatform(platform: NodeJS.Platform, arch: string): { os: string; architecture: string } {
    const os = ({ win32: 'windows', darwin: 'mac', linux: 'linux' } as Record<string, string>)[platform];
    const architecture = ({ x64: 'x64', arm64: 'aarch64' } as Record<string, string>)[arch];
    if (!os || !architecture) {
        throw new ToolchainError('UNSUPPORTED_PLATFORM', `Sistema no soportado: ${platform}/${arch}`, { platform, arch });
    }
    return { os, architecture };
}

interface AdoptiumAsset {
    binary?: {
        package?: { link?: string; checksum?: string; name?: string; size?: number };
        image_type?: string;
    };
    version?: { semver?: string; openjdk_version?: string };
    release_name?: string;
}

/** Último JDK Temurin de una versión mayor, con su SHA-256 oficial (RNF-08). */
export async function resolveLatestTemurin(major: number, options: AdoptiumOptions = {}): Promise<JdkPackage> {
    const { os, architecture } = adoptiumPlatform(options.platform ?? process.platform, options.arch ?? process.arch);
    const url = `${options.apiBase ?? API_BASE}/assets/latest/${major}/hotspot`
        + `?architecture=${architecture}&image_type=jdk&os=${os}&vendor=eclipse`;
    const assets = await fetchJson<AdoptiumAsset[]>(url, options);
    const asset = Array.isArray(assets) ? assets.find(a => a.binary?.package?.link && a.binary.package.checksum) : undefined;
    const pkg = asset?.binary?.package;
    if (!asset || !pkg?.link || !pkg.checksum || !pkg.name) {
        throw new ToolchainError('METADATA', `No hay un JDK ${major} disponible para ${os}/${architecture}`, { major, os, architecture });
    }
    return {
        major,
        version: asset.version?.semver ?? asset.release_name ?? String(major),
        url: pkg.link,
        checksum: { algorithm: 'sha256', value: pkg.checksum },
        fileName: pkg.name,
        size: pkg.size
    };
}
