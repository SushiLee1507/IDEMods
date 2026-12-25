/** Compara versiones de Minecraft: `1.21.4` ≥ `1.21.2`, `26.1` ≥ `1.21.11`. */
export function since(version: string, minimum: string): boolean {
    const parse = (v: string): number[] => v.split('-')[0].split('.').map(Number);
    const a = parse(version);
    const b = parse(minimum);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const diff = (a[i] ?? 0) - (b[i] ?? 0);
        if (diff) {
            return diff > 0;
        }
    }
    return true;
}

/** Hay plantillas desde 1.20. Las snapshots con nombre de semana (`25w14a`) no se admiten. */
export function isSupported(version: string): boolean {
    return /^\d+\.\d+(\.\d+)?(-|$)/.test(version) && since(version, '1.20');
}

/** Desde Minecraft 26 el código usa los nombres oficiales de Mojang; antes, los de Yarn. */
export function usesMojangNames(version: string): boolean {
    return since(version, '26');
}
