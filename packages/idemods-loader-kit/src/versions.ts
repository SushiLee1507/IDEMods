import { compareVersions } from 'idemods-module-api';

export { compareVersions };

/** `1.21.4-pre1` → [1, 21, 4]; `26.3` → [26, 3]. Las snapshots (`25w14a`) dan NaN. */
export function versionParts(version: string): number[] {
    return version.split('-')[0].split('.').map(part => parseInt(part, 10));
}

/** Tabla de respaldo por si no se pueden leer los metadatos de Mojang. */
export function fallbackJavaVersion(version: string): number {
    const [major, minor, patch] = versionParts(version);
    if (major >= 26) {
        return 25;
    }
    if (minor <= 16) {
        return 8;
    }
    if (minor === 17) {
        return 16;
    }
    if (minor <= 19 || (minor === 20 && (patch || 0) <= 4)) {
        return 17;
    }
    return 21;
}

/** Extrae las versiones de un `maven-metadata.xml`. */
export function parseMavenVersions(xml: string): string[] {
    return [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map(m => m[1].trim());
}

export function sinceVersion(version: string, minimum: string): boolean {
    return compareVersions(version, minimum) >= 0;
}
