import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Carpetas propias de IDEMods. Nada se instala fuera de `home` (RNF-07). */
export interface IdeModsPaths {
    home: string;
    toolchains: string;
    downloads: string;
    gradleHome: string;
    manifest: string;
}

export function defaultHome(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
    if (env.IDEMODS_HOME) {
        return env.IDEMODS_HOME;
    }
    if (platform === 'win32') {
        return path.join(env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'IDEMods');
    }
    if (platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Application Support', 'IDEMods');
    }
    return path.join(env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'idemods');
}

/**
 * Ruta real de una carpeta (creándola si hace falta). En Windows, las apps
 * empaquetadas (MSIX) ven `AppData\Local` redirigido a otra carpeta: si IDEMods
 * pasara a Java la ruta "aparente", el mismo .jar tendría dos rutas y Fabric lo
 * cargaría dos veces. Usar siempre la ruta final evita ese problema.
 *
 * La redirección se aplica a los archivos, no a las carpetas, así que la ruta real
 * se obtiene a través de un pequeño archivo dentro de la carpeta.
 */
export function canonicalDir(dir: string): string {
    try {
        fs.mkdirSync(dir, { recursive: true });
        const probe = path.join(dir, '.idemods-home');
        if (!fs.existsSync(probe)) {
            fs.writeFileSync(probe, 'Carpeta de datos de IDEMods. No borres este archivo.\n');
        }
        return path.dirname(fs.realpathSync.native(probe));
    } catch {
        return dir;
    }
}

export function resolvePaths(home: string = defaultHome()): IdeModsPaths {
    home = canonicalDir(home);
    const toolchains = path.join(home, 'toolchains');
    return {
        home,
        toolchains,
        downloads: path.join(home, 'downloads'),
        gradleHome: path.join(home, 'gradle-home'),
        manifest: path.join(toolchains, 'installed.json')
    };
}
