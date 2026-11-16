import path from 'node:path';
import { ProgressListener, ToolchainManager } from 'idemods-toolchain';
import { writeInitScript } from './gradle-runner.js';

export interface PreparedGradle {
    env: NodeJS.ProcessEnv;
    args: string[];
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
    const args = ['--console=plain'];
    if (gameJava !== gradleJdk.major) {
        const gameJdk = await toolchains.ensureJdk(gameJava, onProgress);
        const gameHome = (await toolchains.environmentFor(gameJdk, {})).JAVA_HOME!;
        env.IDEMODS_GAME_JAVA_VERSION = String(gameJdk.major);
        const initScript = await writeInitScript(path.join(toolchains.paths.home, 'gradle-init'));
        args.push(
            '--init-script', initScript,
            `-Porg.gradle.java.installations.paths=${gameHome}`,
            '-Porg.gradle.java.installations.auto-detect=false',
            '-Porg.gradle.java.installations.auto-download=false'
        );
    }
    return { env, args, gradleJava: gradleJdk.major, gameJava };
}
