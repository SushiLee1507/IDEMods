/**
 * Reglas de versiones de Fabric. Reproducen la lógica del generador oficial de
 * plantillas (fabricmc.net/develop/template) para que los proyectos de IDEMods
 * sean equivalentes a los que crea Fabric.
 */

/** `1.21.4-pre1` → [1, 21, 4]; `26.3` → [26, 3]. Las snapshots (`25w14a`) dan NaN. */
export function versionParts(version: string): number[] {
    return version.split('-')[0].split('.').map(part => parseInt(part, 10));
}

/** Desde Minecraft 26 el juego se publica sin ofuscar: no hacen falta mappings. */
export function isUnobfuscated(version: string): boolean {
    return versionParts(version)[0] >= 26 || version.endsWith('_unobfuscated');
}

function atLeastMinor(version: string, minor: number): boolean {
    const [major, min] = versionParts(version);
    return major >= 26 || (major === 1 && min >= minor);
}

/** Código de cliente separado (`src/client`) desde 1.19. */
export function supportsSplitSources(version: string): boolean {
    return atLeastMinor(version, 19);
}

/** Minecraft incluye SLF4J desde 1.18; antes se usa Log4j. */
export function supportsSlf4j(version: string): boolean {
    return atLeastMinor(version, 18);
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

const SNAPSHOT_BRANCHES: Array<[string, string]> = [
    ['25w14craftmine', '25w14craftmine'],
    ['22w13oneblockatatime', '22w13oneblockatatime'],
    ['25w', '1.21.11'],
    ['24w', '1.21.4'],
    ['23w', '1.20.5'],
    ['22w', '1.19.3'],
    ['21w', '1.18'],
    ['20w', '1.17'],
    ['19w', '1.14'],
    ['18w', '1.14']
];

/** Rama de Fabric API que corresponde a una versión de Minecraft. */
export function fabricApiBranch(version: string): string {
    if (versionParts(version)[0] >= 26) {
        return version.split('-')[0];
    }
    if (version.endsWith('_unobfuscated')) {
        return '1.21.11_unobfuscated';
    }
    for (const [prefix, branch] of SNAPSHOT_BRANCHES) {
        if (version.startsWith(prefix)) {
            return branch;
        }
    }
    const match = /^(\d+\.\d+)(\.\d+)?/.exec(version);
    if (!match) {
        return version;
    }
    const [, majorMinor, patch] = match;
    if (['1.14', '1.15', '1.16', '1.17'].includes(majorMinor)) {
        return majorMinor;
    }
    if (majorMinor === '1.18') {
        return patch === '.2' ? '1.18.2' : '1.18';
    }
    return patch ? `${majorMinor}${patch}` : majorMinor;
}

/** Última versión de Fabric API para esa versión de Minecraft (la lista viene en orden de publicación). */
export function pickFabricApi(apiVersions: string[], minecraftVersion: string): string | undefined {
    if (minecraftVersion === '1.18') {
        return apiVersions.includes('0.44.0+1.18') ? '0.44.0+1.18' : undefined;
    }
    const branch = fabricApiBranch(minecraftVersion);
    return apiVersions.filter(v => v.endsWith(`+${branch}`) || v.endsWith(`-${branch}`)).pop();
}

/** Extrae las versiones de un `maven-metadata.xml`. */
export function parseMavenVersions(xml: string): string[] {
    return [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map(m => m[1].trim());
}

/** Fabric oculta las 1.14 anteriores a 1.14.4 porque usan una versión antigua de Yarn. */
export function isSupportedGameVersion(version: string): boolean {
    return !(version.startsWith('1.14') && version !== '1.14.4');
}
