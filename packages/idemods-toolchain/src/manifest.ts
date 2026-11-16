import fsp from 'node:fs/promises';
import { Checksum } from './download.js';
import { writeFileAtomic } from './fs-utils.js';

export interface InstalledToolchain {
    /** Nombre de la carpeta, por ejemplo `jdk-21`. */
    id: string;
    kind: 'jdk';
    major: number;
    version: string;
    /** Ruta relativa a la carpeta de toolchains. */
    dir: string;
    source: { url: string; checksum: Checksum };
    /** Huella de la carpeta al instalar; sirve para detectar daños (RF-13). */
    fingerprint: string;
    installedAt: string;
}

export interface Manifest {
    schema: 1;
    defaultJdkMajor?: number;
    toolchains: Record<string, InstalledToolchain>;
}

export interface ManifestReadResult {
    manifest: Manifest;
    /** `true` si el archivo existía pero estaba dañado. */
    corrupt: boolean;
}

export function emptyManifest(): Manifest {
    return { schema: 1, toolchains: {} };
}

export async function readManifest(file: string): Promise<ManifestReadResult> {
    let text: string;
    try {
        text = await fsp.readFile(file, 'utf8');
    } catch {
        return { manifest: emptyManifest(), corrupt: false };
    }
    try {
        const parsed = JSON.parse(text) as Manifest;
        if (parsed?.schema !== 1 || typeof parsed.toolchains !== 'object' || parsed.toolchains === null) {
            return { manifest: emptyManifest(), corrupt: true };
        }
        return { manifest: parsed, corrupt: false };
    } catch {
        return { manifest: emptyManifest(), corrupt: true };
    }
}

export async function writeManifest(file: string, manifest: Manifest): Promise<void> {
    await writeFileAtomic(file, `${JSON.stringify(manifest, undefined, 2)}\n`);
}
