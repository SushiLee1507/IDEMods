/**
 * Validación y sugerencias para el nombre, el ID y el paquete Java de un mod.
 * Las reglas siguen las del loader de Fabric y del generador oficial de plantillas,
 * y valen también para los demás loaders.
 */

export type NamingProblem =
    | 'EMPTY'
    | 'TOO_SHORT'
    | 'TOO_LONG'
    | 'BAD_FIRST_CHAR'
    | 'BAD_CHARS'
    | 'BAD_ELEMENT_CHARS'
    | 'RESERVED_PREFIX'
    | 'BAD_PACKAGE'
    | 'RESERVED_WORD'
    | 'RESERVED_PACKAGE';

const JAVA_RESERVED = new Set(`abstract continue for new switch assert default goto package synchronized
boolean do if private this break double implements protected throw byte else import public throws case
enum instanceof return transient catch extends int short try char final interface static void class
finally long strictfp volatile const float native super while _ true false null`.split(/\s+/));

const RESERVED_PACKAGES = ['net.minecraft', 'com.mojang', 'net.fabricmc', 'net.neoforged', 'net.minecraftforge', 'java', 'javax'];

/**
 * Problemas de un ID de mod: minúsculas, 2–64 caracteres, letras, números y `_`. Fabric y
 * Quilt admiten también `-`, pero NeoForge y Forge no cargan un mod que lo lleve.
 */
export function modIdProblems(modId: string): NamingProblem[] {
    const problems: NamingProblem[] = [];
    if (modId.length === 0) {
        return ['EMPTY'];
    }
    if (modId.length < 2) {
        problems.push('TOO_SHORT');
    }
    if (modId.length > 64) {
        problems.push('TOO_LONG');
    }
    if (!/^[a-z]/.test(modId)) {
        problems.push('BAD_FIRST_CHAR');
    }
    if (!/^[a-z0-9_]*$/.test(modId.slice(1))) {
        problems.push('BAD_CHARS');
    }
    if (/^(fabric|minecraft|forge|neoforge|quilt)/.test(modId)) {
        problems.push('RESERVED_PREFIX');
    }
    return problems;
}

export function packageNameProblems(packageName: string): NamingProblem[] {
    if (packageName.length === 0) {
        return ['EMPTY'];
    }
    const problems: NamingProblem[] = [];
    if (!/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)*$/.test(packageName)) {
        problems.push('BAD_PACKAGE');
    }
    if (packageName.split('.').some(part => JAVA_RESERVED.has(part))) {
        problems.push('RESERVED_WORD');
    }
    if (RESERVED_PACKAGES.some(prefix => packageName === prefix || packageName.startsWith(`${prefix}.`))) {
        problems.push('RESERVED_PACKAGE');
    }
    return problems;
}

/** `Mi Primer Mod!` → `mi_primer_mod`. */
export function suggestModId(name: string): string {
    const base = name
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .trim()
        .replace(/[\s-]+/g, '_')
        .replace(/[^a-z0-9_]/g, '')
        .replace(/^[^a-z]+/, '')
        .slice(0, 64);
    return base;
}

/** `mi_primer_mod` → `com.example.miprimermod`. */
export function suggestPackageName(modId: string, prefix = 'com.example'): string {
    const last = modId.replace(/[^a-z0-9]/g, '');
    return last ? `${prefix}.${/^[0-9]/.test(last) ? `_${last}` : last}` : prefix;
}

/** `mi_primer_mod` → `MiPrimerMod` (nombre de la clase principal). */
export function suggestClassName(modId: string): string {
    const pascal = modId
        .split(/[^a-zA-Z0-9]+/)
        .filter(Boolean)
        .map(part => part[0].toUpperCase() + part.slice(1))
        .join('');
    const safe = /^[0-9]/.test(pascal) ? `Mod${pascal}` : pascal;
    return safe || 'MyMod';
}

/** `Bloque de Rubí` → `bloque_de_rubi` (ID de un bloque, entidad…). */
export function suggestElementId(name: string): string {
    return suggestModId(name);
}

export function elementIdProblems(id: string): NamingProblem[] {
    if (!id) {
        return ['EMPTY'];
    }
    const problems: NamingProblem[] = [];
    if (id.length > 64) {
        problems.push('TOO_LONG');
    }
    if (!/^[a-z]/.test(id)) {
        problems.push('BAD_FIRST_CHAR');
    }
    if (!/^[a-z0-9_]*$/.test(id.slice(1))) {
        problems.push('BAD_ELEMENT_CHARS');
    }
    return problems;
}
