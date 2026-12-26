import fsp from 'node:fs/promises';
import path from 'node:path';
import type { LibrariesModule, LocalizedText, ModuleContext, ResolvedLibrary } from 'idemods-module-api';

interface CatalogEntry {
    slug: string;
    name: string;
    modId?: string;
    /** Cuando el ID del mod cambia según el loader. */
    modIds?: Record<string, string>;
    /** Loaders con los que no se puede usar aunque Modrinth diga que sí. */
    unsupportedLoaders?: string[];
    description: LocalizedText;
}

interface ModrinthVersion {
    id: string;
    project_id: string;
    version_number: string;
    version_type: 'release' | 'beta' | 'alpha';
    dependencies: Array<{ project_id: string | null; dependency_type: string }>;
}

const API = 'https://api.modrinth.com/v2';
const REPOSITORY = { name: 'Modrinth', url: 'https://api.modrinth.com/maven', group: 'maven.modrinth' };
/** Fabric API ya está en todos los proyectos de Fabric y Quilt. */
const ALREADY_INCLUDED = new Set(['P7dR8mSH']);

export async function activate(context: ModuleContext): Promise<LibrariesModule> {
    const { libraries } = JSON.parse(await fsp.readFile(path.join(context.moduleDir, 'catalog.json'), 'utf8')) as { libraries: CatalogEntry[] };
    const bySlug = new Map(libraries.map(l => [l.slug, l]));

    /** La versión estable más nueva; si no hay, la última en pruebas. */
    const newest = async (project: string, loaders: string[], minecraft: string): Promise<ModrinthVersion | undefined> => {
        for (const loader of loaders) {
            const query = `loaders=${encodeURIComponent(JSON.stringify([loader]))}&game_versions=${encodeURIComponent(JSON.stringify([minecraft]))}`;
            const versions = await context.fetchJson<ModrinthVersion[]>(`${API}/project/${encodeURIComponent(project)}/version?${query}`);
            const version = versions.find(v => v.version_type === 'release') ?? versions[0];
            if (version) {
                return version;
            }
        }
        return undefined;
    };

    return {
        id: 'libraries',
        listLibraries: () => libraries.map(l => ({ id: l.slug, name: l.name, description: l.description, url: `https://modrinth.com/mod/${l.slug}` })),
        async resolve(ids, loader, minecraft) {
            // Quilt carga los mods de Fabric; se prefiere el de Fabric, que es el que se mantiene.
            const loaders = loader === 'quilt' ? ['fabric', 'quilt'] : [loader];
            const seen = new Set<string>();
            const resolveOne = async (slug: string): Promise<ResolvedLibrary[]> => {
                if (bySlug.get(slug)?.unsupportedLoaders?.includes(loader)) {
                    return [];
                }
                const version = await newest(slug, loaders, minecraft);
                if (!version || seen.has(version.project_id)) {
                    return [];
                }
                seen.add(version.project_id);
                const entry = bySlug.get(slug);
                const required = version.dependencies.filter(d => d.dependency_type === 'required' && d.project_id && !ALREADY_INCLUDED.has(d.project_id));
                const nested = await Promise.all(required.map(d => resolveOne(d.project_id!)));
                return [{
                    id: slug,
                    name: entry?.name ?? (await context.fetchJson<{ title: string }>(`${API}/project/${encodeURIComponent(slug)}`)).title,
                    version: version.version_number,
                    modId: entry?.modIds?.[loader] ?? entry?.modId,
                    notation: `${REPOSITORY.group}:${slug}:${version.id}`,
                    repository: REPOSITORY
                }, ...nested.flat()];
            };
            return (await Promise.all(ids.map(resolveOne))).flat();
        }
    };
}
