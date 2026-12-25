import type { TemplateRequest } from 'idemods-module-api';
import { since, usesMojangNames } from './versions.js';

/** Lo que necesita cada plantilla, ya resuelto para la versión del proyecto. */
export interface Context extends TemplateRequest {
    mojang: boolean;
    since(minimum: string): boolean;
    /** Comentario en el idioma del usuario. */
    t(es: string, en: string): string;
}

export function createContext(request: TemplateRequest): Context {
    const spanish = request.locale.toLowerCase().startsWith('es');
    return {
        ...request,
        mojang: usesMojangNames(request.minecraftVersion),
        since: minimum => since(request.minecraftVersion, minimum),
        t: (es, en) => spanish ? es : en
    };
}

/** Clase Java con sus imports ordenados y sin repetir. */
export function javaClass(packageName: string, imports: Array<string | false>, body: string): string {
    const list = [...new Set(imports.filter((i): i is string => !!i))].sort();
    return `package ${packageName};\n\n${list.map(i => `import ${i};`).join('\n')}\n\n${body.trim()}\n`;
}

/** Quita las líneas marcadas como `false` al componer código condicional. */
export function lines(...parts: Array<string | false>): string {
    return parts.filter((p): p is string => p !== false).join('\n');
}

export function javaPath(root: string, packageName: string, className: string): string {
    return `${root}/${packageName.split('.').join('/')}/${className}.java`;
}

export function json(value: unknown): string {
    return `${JSON.stringify(value, undefined, 2)}\n`;
}

/** Expresión Java que crea el identificador `mod:elemento`. */
export function identifier(c: Context): string {
    const args = `"${c.modId}", "${c.elementId}"`;
    if (c.mojang) {
        return `Identifier.fromNamespaceAndPath(${args})`;
    }
    return c.since('1.21') ? `Identifier.of(${args})` : `new Identifier(${args})`;
}

/** Traducciones: el nombre que escribió el usuario vale para los dos idiomas al empezar. */
export function translations(c: Context, entries: Record<string, { es: string; en: string }>): Array<{ path: string; value: Record<string, unknown> }> {
    return (['en', 'es'] as const).map(language => ({
        path: `${c.layout.resources}/assets/${c.modId}/lang/${language === 'en' ? 'en_us' : 'es_es'}.json`,
        value: Object.fromEntries(Object.entries(entries).map(([key, text]) => [key, text[language]]))
    }));
}
