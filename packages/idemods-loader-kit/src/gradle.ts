import fsp from 'node:fs/promises';
import path from 'node:path';
import type { DependencySet } from 'idemods-module-api';
import { readText } from './properties.js';

/** Versión de un componente dentro del conjunto de dependencias. */
export function dep(dependencies: DependencySet, id: string): string | undefined {
    return dependencies.entries.find(e => e.id === id)?.version;
}

export function javaCompatibility(java: number): string {
    return java === 8 ? '1_8' : String(java);
}

export function classNameFor(modId: string): string {
    const pascal = modId.split(/[^a-zA-Z0-9]+/).filter(Boolean).map(p => p[0].toUpperCase() + p.slice(1)).join('');
    return /^[0-9]/.test(pascal) ? `Mod${pascal}` : (pascal || 'MyMod');
}

export function wrapperProperties(gradleVersion: string, sha256: string): string {
    return `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-${gradleVersion}-bin.zip
distributionSha256Sum=${sha256}
networkTimeout=10000
validateDistributionUrl=true
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;
}

export const GITIGNORE = `# Gradle
.gradle/
build/
out/
classes/

# IDE
.idea/
*.iml
.vscode/
bin/
.classpath
.project
.settings/

# Minecraft
run/

# Sistema
.DS_Store
Thumbs.db
`;

/** Sin esto, Git para Windows cambiaría los finales de línea de `gradlew` y no arrancaría en Linux. */
const GITATTRIBUTES = `* text=auto
gradlew text eol=lf
*.bat text eol=crlf
*.jar binary
*.png binary
`;

export interface GradleMeta {
    version: string;
    distributionSha256: string;
}

export type ProjectWriter = (relative: string, content: string | Uint8Array) => Promise<void>;

export function projectWriter(targetDir: string): ProjectWriter {
    return async (relative, content) => {
        const file = path.join(targetDir, relative);
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(file, content);
    };
}

/** Gradle wrapper y .gitignore: iguales en todos los loaders. */
export async function writeGradleWrapper(targetDir: string, moduleDir: string, gradle: GradleMeta): Promise<void> {
    const write = projectWriter(targetDir);
    // scripts/bundle-module.mjs copia estos archivos dentro de cada módulo.
    const source = path.join(moduleDir, 'dist', 'wrapper');
    await write('.gitignore', GITIGNORE);
    await write('.gitattributes', GITATTRIBUTES);
    await write('gradle/wrapper/gradle-wrapper.properties', wrapperProperties(gradle.version, gradle.distributionSha256));
    await write('gradlew', await fsp.readFile(path.join(source, 'gradlew')));
    await write('gradlew.bat', await fsp.readFile(path.join(source, 'gradlew.bat')));
    await write('gradle/wrapper/gradle-wrapper.jar', await fsp.readFile(path.join(source, 'gradle-wrapper.jar')));
    await fsp.chmod(path.join(targetDir, 'gradlew'), 0o755).catch(() => undefined);
}

const WRAPPER_FILE = path.join('gradle', 'wrapper', 'gradle-wrapper.properties');

/** Versión de Gradle que usa un proyecto. */
export async function readGradleVersion(dir: string): Promise<string | undefined> {
    return /gradle-([\d.]+(?:-[\w.]+)?)-(?:bin|all)\.zip/.exec(await readText(path.join(dir, WRAPPER_FILE)) ?? '')?.[1];
}

export async function applyGradleVersion(dir: string, version: string | undefined, sha256: string): Promise<void> {
    if (version && await readGradleVersion(dir) !== version) {
        await projectWriter(dir)(WRAPPER_FILE, wrapperProperties(version, sha256));
    }
}

/** Cambia la versión de Java con la que compila un build.gradle generado por IDEMods. */
export function updateJavaVersion(buildGradle: string, java: number): string {
    return buildGradle
        .replace(/options\.release\s*=\s*\d+/, `options.release = ${java}`)
        .replace(/JavaVersion\.VERSION_[\d_]+/g, `JavaVersion.VERSION_${javaCompatibility(java)}`);
}

export function readJavaVersion(buildGradle: string): number | undefined {
    const release = /options\.release\s*=\s*(\d+)/.exec(buildGradle)?.[1];
    return release ? Number(release) : undefined;
}

/** Texto que se puede poner entre comillas en Java, Gradle o TOML. */
export function plainText(text: string): string {
    return text.replace(/["\\$\r\n]/g, '');
}
