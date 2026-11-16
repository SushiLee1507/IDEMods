import { DependencyChange, DependencySet } from './types.js';

/**
 * Qué cambia al pasar de un conjunto de dependencias a otro (RF-04). Incluye
 * Minecraft y Java para que el usuario vea el cambio completo antes de aplicarlo.
 */
export function diffDependencies(from: DependencySet, to: DependencySet): DependencyChange[] {
    const changes: DependencyChange[] = [];
    if (from.loader !== to.loader) {
        changes.push({ id: 'modloader', label: 'Loader', kind: 'changed', from: from.loader, to: to.loader });
    }
    if (from.minecraft !== to.minecraft) {
        changes.push({ id: 'minecraft', label: 'Minecraft', kind: 'changed', from: from.minecraft, to: to.minecraft });
    }
    if (from.java !== to.java) {
        changes.push({ id: 'java', label: 'Java', kind: 'changed', from: String(from.java), to: String(to.java) });
    }
    const before = new Map(from.entries.map(e => [e.id, e]));
    const after = new Map(to.entries.map(e => [e.id, e]));
    for (const [id, entry] of after) {
        const previous = before.get(id);
        if (!previous) {
            changes.push({ id, label: entry.label, kind: 'added', to: entry.version });
        } else if (previous.version !== entry.version) {
            changes.push({ id, label: entry.label, kind: 'changed', from: previous.version, to: entry.version });
        }
    }
    for (const [id, entry] of before) {
        if (!after.has(id)) {
            changes.push({ id, label: entry.label, kind: 'removed', from: entry.version });
        }
    }
    return changes;
}
