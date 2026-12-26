import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ResolvedLibrary } from 'idemods-module-api';

const BEGIN = '// idemods:libraries begin (lo gestiona IDEMods: Archivo > Librerías)';
const END = '// idemods:libraries end';
const BLOCK = /\n*\/\/ idemods:libraries begin[\s\S]*?\/\/ idemods:libraries end[^\n]*\n?/;

/** Pone en un build.gradle un bloque propio con las librerías, o lo quita si no hay ninguna. */
export function withLibraries(buildGradle: string, libraries: ResolvedLibrary[], configuration: string): string {
    const base = `${buildGradle.replace(BLOCK, '\n').trimEnd()}\n`;
    if (!libraries.length) {
        return base;
    }
    const repositories = [...new Map(libraries.map(l => [l.repository.url, l.repository])).values()];
    return `${base}
${BEGIN}
repositories {
${repositories.map(r => `	maven {
		name = '${r.name}'
		url = '${r.url}'
		content {
			includeGroup '${r.group}'
		}
	}`).join('\n')}
}

dependencies {
${libraries.map(l => `	// ${l.name} ${l.version}\n	${configuration} '${l.notation}'`).join('\n')}
}
${END}
`;
}

export async function writeLibraries(projectDir: string, libraries: ResolvedLibrary[], configuration: string): Promise<void> {
    const file = path.join(projectDir, 'build.gradle');
    await fsp.writeFile(file, withLibraries(await fsp.readFile(file, 'utf8'), libraries, configuration));
}
