import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { ProgressListener, ToolchainManager } from 'idemods-toolchain';
import { writeInitScript } from './gradle-runner.js';
import { ensureAgentJar } from './hot-reload-agent.js';

export interface PreparedGradle {
    env: NodeJS.ProcessEnv;
    args: string[];
    javaHome: string;
    gradleJava: number;
    gameJava: number;
}

/**
 * Gradle se ejecuta con el JDK por defecto (el de la última versión de Minecraft,
 * que compila para todas). Si la versión del proyecto pide otro Java para jugar,
 * se instala y se le indica a Gradle con un script de inicialización y las
 * propiedades de toolchains, sin tocar el build.gradle del usuario.
 */
export async function prepareGradle(toolchains: ToolchainManager, gameJava: number, onProgress?: ProgressListener): Promise<PreparedGradle> {
    const gradleJdk = await toolchains.ensureDefaultJdk(onProgress);
    const env = await toolchains.environmentFor(gradleJdk);
    const initScript = await writeInitScript(path.join(toolchains.paths.home, 'gradle-init'));
    const args = [
        '--console=plain',
        '--init-script', initScript,
        // Los procesos que Gradle deja en espera se cierran a los 10 minutos, no a las 3 horas.
        '-Dorg.gradle.daemon.idletimeout=600000',
        // Solo los Java de IDEMods: el resultado no depende de lo que haya instalado en el PC (RNF-07).
        '-Porg.gradle.java.installations.auto-detect=false',
        '-Porg.gradle.java.installations.auto-download=false'
    ];
    if (gameJava !== gradleJdk.major) {
        const gameJdk = await toolchains.ensureJdk(gameJava, onProgress);
        const gameHome = (await toolchains.environmentFor(gameJdk, {})).JAVA_HOME!;
        env.IDEMODS_GAME_JAVA_VERSION = String(gameJdk.major);
        args.push(`-Porg.gradle.java.installations.paths=${gameHome}`);
    }
    return { env, args, javaHome: env.JAVA_HOME!, gradleJava: gradleJdk.major, gameJava };
}

export interface GameLaunch {
    env: NodeJS.ProcessEnv;
    /** Archivo con el puerto y la clave de la recarga en caliente. */
    reloadConfig: string;
}

/** Añade al entorno lo necesario para recargar en caliente y, si se pide, depurar. */
export async function prepareLaunch(
    toolchains: ToolchainManager, prepared: PreparedGradle, projectDir: string, task: string, debugPort?: number
): Promise<GameLaunch> {
    const home = path.join(toolchains.paths.home, 'hot-reload');
    const jar = await ensureAgentJar(home, prepared.javaHome);
    // Un archivo fijo por proyecto: así Gradle puede reutilizar su caché de configuración.
    const id = crypto.createHash('sha256').update(path.resolve(projectDir)).digest('hex').slice(0, 16);
    const reloadConfig = path.join(home, `${id}.properties`);
    const env: NodeJS.ProcessEnv = {
        ...prepared.env,
        IDEMODS_GAME_TASK: task,
        IDEMODS_AGENT: `${jar}=${reloadConfig}`,
        IDEMODS_PID: String(process.pid)
    };
    if (debugPort !== undefined) {
        env.IDEMODS_DEBUG_PORT = String(debugPort);
    }
    return { env, reloadConfig };
}

/** El puerto preferido si está libre; si no, cualquiera que lo esté. */
export async function findFreePort(preferred = 5005): Promise<number> {
    const tryPort = (port: number): Promise<number | undefined> => new Promise(resolve => {
        const server = net.createServer();
        server.once('error', () => resolve(undefined));
        server.listen(port, '127.0.0.1', () => {
            const chosen = (server.address() as net.AddressInfo).port;
            server.close(() => resolve(chosen));
        });
    });
    return await tryPort(preferred) ?? (await tryPort(0))!;
}
