import fsp from 'node:fs/promises';

export function parseProperties(text: string): Record<string, string> {
    const result: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
        const match = /^\s*([^#!\s][^=:\s]*)\s*[=:]\s*(.*)$/.exec(line);
        if (match) {
            result[match[1]] = match[2].trim();
        }
    }
    return result;
}

/**
 * Cambia (o quita, con `undefined`) claves de un .properties conservando
 * comentarios y orden. Las claves nuevas se añaden tras `afterKey`.
 */
export function updateProperties(text: string, updates: Record<string, string | undefined>, afterKey?: string): string {
    const lines = text.split(/\r?\n/);
    const keyOf = (line: string): string | undefined => /^\s*([^#!\s][^=:\s]*)\s*[=:]/.exec(line)?.[1];
    const existing = new Set(lines.map(keyOf).filter((k): k is string => !!k));
    // Claves que no están en el archivo: se insertan tras `afterKey` (o al final).
    const missing = Object.entries(updates).filter(([key, value]) => value !== undefined && !existing.has(key));
    const out: string[] = [];
    let inserted = false;
    for (const line of lines) {
        const key = keyOf(line);
        if (key && key in updates) {
            const value = updates[key];
            if (value !== undefined) {
                out.push(`${key}=${value}`);
            }
        } else {
            out.push(line);
        }
        if (key && key === afterKey && !inserted) {
            out.push(...missing.map(([k, v]) => `${k}=${v}`));
            inserted = true;
        }
    }
    if (!inserted) {
        out.push(...missing.map(([k, v]) => `${k}=${v}`));
    }
    return out.join('\n');
}

export async function readText(file: string): Promise<string | undefined> {
    try {
        return await fsp.readFile(file, 'utf8');
    } catch {
        return undefined;
    }
}
