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

export function resolvePaths(home: string = defaultHome()): IdeModsPaths {
    const toolchains = path.join(home, 'toolchains');
    return {
        home,
        toolchains,
        downloads: path.join(home, 'downloads'),
        gradleHome: path.join(home, 'gradle-home'),
        manifest: path.join(toolchains, 'installed.json')
    };
}
