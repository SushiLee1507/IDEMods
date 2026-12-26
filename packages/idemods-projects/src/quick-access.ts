import fsp from 'node:fs/promises';
import path from 'node:path';
import { CodeLayout, elementIdProblems, QuickTemplate, RegistrationCall, suggestClassName, TemplateModule, TemplateOutput } from 'idemods-module-api';
import { ProjectError } from './errors.js';
import { ProjectManager } from './project-manager.js';

export interface NewElement {
    templateId: string;
    name: string;
    elementId: string;
    locale: string;
}

/** Línea que el usuario debe añadir a mano porque IDEMods no encontró dónde ponerla. */
export interface ManualStep {
    /** Clase donde va, si se conoce. */
    file?: string;
    method?: string;
    code: string;
}

export interface CreatedElement {
    /** Rutas absolutas de los archivos creados o modificados. */
    created: string[];
    modified: string[];
    open: string;
    manualSteps: ManualStep[];
}

/** Acceso rápido: inserta plantillas en un proyecto existente (RF-07). */
export class QuickAccess {
    constructor(protected readonly projects: ProjectManager) { }

    async listTemplates(projectDir: string): Promise<QuickTemplate[]> {
        const project = await this.projects.requireProject(projectDir);
        const modules = await this.projects.host.getTemplateModules(project.loader);
        return modules.flatMap(m => m.listTemplates(project.dependencies.minecraft, project.loader));
    }

    async create(projectDir: string, element: NewElement): Promise<CreatedElement> {
        if (!element.name.trim() || elementIdProblems(element.elementId).length) {
            throw new ProjectError('INVALID_SPEC', 'El nombre o el ID no son válidos');
        }
        const project = await this.projects.requireProject(projectDir);
        const minecraftVersion = project.dependencies.minecraft;
        const modules = await this.projects.host.getTemplateModules(project.loader);
        const module: TemplateModule | undefined = modules.find(m => m.listTemplates(minecraftVersion, project.loader).some(t => t.id === element.templateId));
        const layout = await (await this.projects.host.getLoader(project.loader)).codeLayout?.(projectDir);
        if (!module || !layout) {
            throw new ProjectError('TEMPLATES_UNAVAILABLE', `No hay plantillas para Minecraft ${minecraftVersion}`, { minecraftVersion });
        }
        const output = module.generate({
            templateId: element.templateId,
            loader: project.loader,
            minecraftVersion,
            modId: project.modId,
            layout,
            name: element.name.trim(),
            elementId: element.elementId,
            className: suggestClassName(element.elementId),
            locale: element.locale
        });
        return applyTemplate(projectDir, layout, output);
    }
}

/**
 * Escribe el resultado de una plantilla. Todo se prepara y comprueba antes de tocar
 * el disco; si aun así falla una escritura, se deshace lo hecho.
 */
export async function applyTemplate(projectDir: string, layout: CodeLayout, output: TemplateOutput): Promise<CreatedElement> {
    const root = path.resolve(projectDir);
    const resolve = (relative: string): string => {
        const full = path.resolve(root, relative);
        if (!full.startsWith(root + path.sep)) {
            throw new ProjectError('MODULE_FAILED', `La plantilla intenta escribir fuera del proyecto: ${relative}`);
        }
        return full;
    };
    const original = new Map<string, string | undefined>();
    const pending = new Map<string, string | Uint8Array>();
    const read = async (file: string): Promise<string | undefined> => {
        const text = await fsp.readFile(file, 'utf8').catch(error => {
            if (error.code === 'ENOENT') {
                return undefined;
            }
            throw error;
        });
        original.set(file, text);
        return text;
    };

    for (const file of output.files) {
        const target = resolve(file.path);
        if (await fsp.access(target).then(() => true, () => false)) {
            throw new ProjectError('ELEMENT_EXISTS', `Ya existe ${file.path}`, { file: file.path });
        }
        pending.set(target, file.content);
        original.set(target, undefined);
    }
    for (const { path: relative, value } of output.mergeJson) {
        const target = resolve(relative);
        const text = pending.get(target) as string | undefined ?? await read(target);
        let current: Record<string, unknown> = {};
        if (text?.trim()) {
            try {
                current = JSON.parse(text);
            } catch (error) {
                throw new ProjectError('INVALID_PROJECT_JSON', `${relative} tiene un error de formato y no se puede ampliar`, { file: relative }, { cause: error });
            }
        }
        // Se respeta la sangría que ya usa el archivo.
        const indent = /^\s*\{\r?\n([ \t]+)"/.exec(text ?? '')?.[1] ?? 2;
        pending.set(target, `${JSON.stringify(mergeJson(current, value), undefined, indent)}\n`);
    }
    for (const { path: relative, marker, text } of output.appendText ?? []) {
        const target = resolve(relative);
        const current = pending.get(target) as string | undefined ?? await read(target);
        if (current === undefined) {
            throw new ProjectError('MODULE_FAILED', `Falta ${relative}`, { file: relative });
        }
        if (!current.includes(marker)) {
            const eol = current.includes('\r\n') ? '\r\n' : '\n';
            pending.set(target, `${current.trimEnd()}\n\n${text.trim()}\n`.replace(/\r?\n/g, eol));
        }
    }
    const manualSteps: ManualStep[] = [];
    for (const call of output.calls) {
        const entry = layout[call.where];
        const target = entry && resolve(entry.file);
        const source = target && (pending.get(target) as string | undefined ?? await read(target));
        const updated = source && insertCall(source, entry!.method, call);
        if (updated) {
            pending.set(target!, updated);
        } else {
            manualSteps.push({ file: entry?.file, method: entry?.method, code: `${call.className}.${call.statement.replace(/^\w+\./, '')}` });
        }
    }

    const done: string[] = [];
    try {
        for (const [file, content] of pending) {
            await fsp.mkdir(path.dirname(file), { recursive: true });
            // 'wx': si alguien creó el archivo entre medias, no se pisa (ni se borra al deshacer).
            await fsp.writeFile(file, content, { flag: original.get(file) === undefined ? 'wx' : 'w' }).catch(error => {
                if (error.code !== 'EEXIST') {
                    done.push(file);
                }
                throw error;
            });
            done.push(file);
        }
    } catch (error) {
        for (const file of done) {
            const before = original.get(file);
            await (before === undefined ? fsp.rm(file, { force: true }) : fsp.writeFile(file, before)).catch(() => undefined);
        }
        throw error;
    }
    return {
        created: done.filter(file => original.get(file) === undefined),
        modified: done.filter(file => original.get(file) !== undefined),
        open: resolve(output.open),
        manualSteps
    };
}

/** Combina objetos y une listas sin repetir; lo que ya tenía el usuario se conserva. */
export function mergeJson(current: Record<string, unknown>, added: Record<string, unknown>): Record<string, unknown> {
    const result = { ...current };
    for (const [key, value] of Object.entries(added)) {
        const existing = result[key];
        if (Array.isArray(existing) && Array.isArray(value)) {
            result[key] = [...existing, ...value.filter(v => !existing.includes(v))];
        } else if (isObject(existing) && isObject(value)) {
            result[key] = mergeJson(existing, value);
        } else if (existing === undefined) {
            result[key] = value;
        }
    }
    return result;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Sustituye comentarios y textos por espacios, conservando las posiciones. */
function maskJava(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, match => match.replace(/[^\n]/g, ' '));
}

/**
 * Añade la llamada como primera instrucción del método y su import. Devuelve
 * `undefined` si no encuentra un único sitio claro: entonces no se toca nada.
 */
export function insertCall(source: string, method: string, call: RegistrationCall): string | undefined {
    const eol = source.includes('\r\n') ? '\r\n' : '\n';
    const masked = maskJava(source);
    // El constructor no tiene tipo; `public` lo distingue de una llamada como `new Clase()`.
    const declaration = method === '<init>' ? `(?:public|protected)\\s+${/\bclass\s+(\w+)/.exec(masked)?.[1]}` : `(?:\\w+[ \\t]+)*void\\s+${method}`;
    const matches = [...masked.matchAll(new RegExp(`([ \\t]*)${declaration}\\s*\\([^)]*\\)[^{;]*\\{`, 'g'))];
    if (matches.length !== 1) {
        return undefined;
    }
    const [match] = matches;
    const indent = match[1];
    const unit = indent.includes('\t') || !indent ? '\t' : indent;
    const at = match.index + match[0].length;
    if (/^\s*(?:super|this)\s*\(/.test(masked.slice(at))) {
        // Java exige que super(...) vaya primero.
        return undefined;
    }
    let after = source.slice(at);
    if (!/^[ \t]*\r?\n/.test(after)) {
        // El método sigue en la misma línea: `{}` o `{ algo(); }`.
        after = after.trimStart();
        after = eol + indent + (after.startsWith('}') ? '' : unit) + after;
    }
    let result = `${source.slice(0, at)}${eol}${indent}${unit}${call.statement}${after}`;

    const packageName = /^\s*package\s+([\w.]+)\s*;/m.exec(masked);
    const importLine = `import ${call.className};`;
    const samePackage = packageName?.[1] === call.className.split('.').slice(0, -1).join('.');
    if (!samePackage && !source.includes(importLine)) {
        const firstImport = /^import\s/m.exec(masked);
        const insertAt = firstImport ? firstImport.index : packageName ? packageName.index + packageName[0].length : 0;
        const text = firstImport ? importLine + eol : `${eol}${eol}${importLine}`;
        result = result.slice(0, insertAt) + text + result.slice(insertAt);
    }
    return result;
}
