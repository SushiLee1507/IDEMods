import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ToolchainError } from './errors.js';
import { exists } from './fs-utils.js';

/** En macOS el JDK vive en `Contents/Home` dentro de la carpeta descomprimida. */
export async function javaHomeOf(root: string): Promise<string> {
    const macHome = path.join(root, 'Contents', 'Home');
    return await exists(path.join(macHome, 'release')) ? macHome : root;
}

export function javaExecutable(javaHome: string, platform: NodeJS.Platform = process.platform): string {
    return path.join(javaHome, 'bin', platform === 'win32' ? 'java.exe' : 'java');
}

/** Lee el archivo `release` de un JDK (líneas `CLAVE="valor"`). */
export function parseReleaseFile(text: string): Record<string, string> {
    const result: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
        const match = /^([A-Z_]+)=(?:"(.*)"|(.*))$/.exec(line.trim());
        if (match) {
            result[match[1]] = match[2] ?? match[3] ?? '';
        }
    }
    return result;
}

/** `1.8.0_412` → 8, `17.0.11` → 17, `21` → 21. */
export function majorOf(javaVersion: string): number {
    const parts = javaVersion.split(/[._+-]/).map(Number);
    return parts[0] === 1 ? parts[1] : parts[0];
}

export interface JdkInfo {
    javaHome: string;
    version: string;
    major: number;
}

/** Comprueba que una carpeta es un JDK de la versión esperada; lanza si no lo es. */
export async function validateJdk(root: string, expectedMajor: number, platform: NodeJS.Platform = process.platform): Promise<JdkInfo> {
    const javaHome = await javaHomeOf(root);
    let release: Record<string, string>;
    try {
        release = parseReleaseFile(await fsp.readFile(path.join(javaHome, 'release'), 'utf8'));
    } catch {
        throw new ToolchainError('INVALID_JDK', 'La carpeta no contiene un JDK (falta el archivo "release")', { root });
    }
    const version = release.JAVA_VERSION;
    if (!version) {
        throw new ToolchainError('INVALID_JDK', 'El JDK no indica su versión', { root });
    }
    const major = majorOf(version);
    if (major !== expectedMajor) {
        throw new ToolchainError('INVALID_JDK', `Se esperaba Java ${expectedMajor} y el JDK es Java ${major}`, { root, version });
    }
    if (!await exists(javaExecutable(javaHome, platform))) {
        throw new ToolchainError('INVALID_JDK', 'Al JDK le falta el ejecutable de Java', { root });
    }
    return { javaHome, version, major };
}

/** Ejecuta `java -version` con el JDK indicado (sin tocar el PATH del sistema). */
export function runJavaVersion(javaHome: string, timeoutMs = 30_000): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile(javaExecutable(javaHome), ['-version'], { timeout: timeoutMs, windowsHide: true }, (error, stdout, stderr) => {
            if (error) {
                reject(new ToolchainError('INVALID_JDK', `Java no se pudo ejecutar: ${error.message}`, { javaHome }, { cause: error }));
                return;
            }
            resolve(`${stdout}${stderr}`.trim());
        });
    });
}
