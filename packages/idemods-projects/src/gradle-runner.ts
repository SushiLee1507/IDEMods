import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export interface GradleRunOptions {
    projectDir: string;
    args: string[];
    env: NodeJS.ProcessEnv;
    onLine: (line: string, stream: 'stdout' | 'stderr') => void;
}

export interface GradleRun {
    readonly pid: number | undefined;
    /** Código de salida (`null` si se detuvo a la fuerza). */
    readonly done: Promise<number | null>;
    /** Detiene Gradle y todo lo que haya lanzado (incluido Minecraft). */
    stop(): Promise<void>;
}

/** Línea que imprime cada JVM al leer JAVA_TOOL_OPTIONS; no aporta nada al usuario. */
const NOISE = /^Picked up JAVA_TOOL_OPTIONS:/;

/** Colores de terminal: las herramientas de NeoForge los escriben siempre. */
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

/**
 * Entrecomilla un argumento para cmd.exe: la carpeta del usuario puede llevar
 * espacios, `&` o paréntesis (`C:\\Users\\Ana & Leo`).
 */
export function quoteForCmd(argument: string): string {
    return `"${argument.replace(/"/g, '""')}"`;
}

/**
 * Lanza el Gradle wrapper del proyecto. Se usa la ruta completa del script porque
 * Windows puede tener desactivada la búsqueda de ejecutables en la carpeta actual.
 */
export function runGradle(options: GradleRunOptions): GradleRun {
    const isWindows = process.platform === 'win32';
    const script = path.join(options.projectDir, isWindows ? 'gradlew.bat' : 'gradlew');
    const env: NodeJS.ProcessEnv = {
        ...options.env,
        // Que Java escriba en UTF-8 aunque la consola de Windows use otra codificación.
        JAVA_TOOL_OPTIONS: [options.env.JAVA_TOOL_OPTIONS, '-Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8']
            .filter(Boolean).join(' ')
    };
    const child = isWindows
        ? spawn([script, ...options.args].map(quoteForCmd).join(' '), { cwd: options.projectDir, env, shell: true, windowsHide: true })
        : spawn(script, options.args, { cwd: options.projectDir, env, detached: true });

    const pipe = (stream: NodeJS.ReadableStream, name: 'stdout' | 'stderr'): void => {
        const emit = (raw: string): void => {
            const line = raw.replace(ANSI, '');
            if (!NOISE.test(line)) {
                options.onLine(line, name);
            }
        };
        let buffer = '';
        stream.setEncoding('utf8');
        stream.on('data', (chunk: string) => {
            buffer += chunk;
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? '';
            lines.forEach(emit);
        });
        stream.on('end', () => {
            if (buffer) {
                emit(buffer);
            }
        });
    };
    pipe(child.stdout!, 'stdout');
    pipe(child.stderr!, 'stderr');

    const done = new Promise<number | null>(resolve => {
        child.on('error', error => {
            options.onLine(`No se pudo iniciar Gradle: ${error.message}`, 'stderr');
            resolve(-1);
        });
        child.on('close', code => resolve(code));
    });

    return {
        pid: child.pid,
        done,
        stop: async () => {
            if (child.exitCode !== null || child.pid === undefined) {
                return;
            }
            if (isWindows) {
                // /T: también los procesos hijos (la JVM de Gradle y la de Minecraft).
                await new Promise<void>(resolve => {
                    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('close', () => resolve());
                });
            } else {
                try {
                    process.kill(-child.pid, 'SIGTERM');
                } catch {
                    child.kill('SIGTERM');
                }
            }
            await done;
        }
    };
}

/** Tarea que añade el script de IDEMods: compila todo menos las pruebas. */
export const COMPILE_TASK = 'idemodsClasses';

/**
 * Script de inicialización de Gradle. Configura cómo se lanza el juego sin tocar el
 * build.gradle del usuario:
 * - con el Java que pide la versión de Minecraft, si no es el de Gradle;
 * - con el agente de recarga en caliente (RF-10);
 * - esperando al depurador, si se pulsó Depurar (RF-09);
 * - vigilando a IDEMods: si se cierra o falla, se cierra el juego. En Windows el
 *   backend termina de golpe y no puede hacerlo él mismo;
 * - aunque la ruta lleve tildes (`C:\\Users\\José`). Las librerías no caben en un comando
 *   de Windows, y Loom solo las pasa en un archivo si la ruta es ASCII; si no, Gradle
 *   usa un .jar intermedio con el que Fabric carga sus clases dos veces y falla.
 */
export const INIT_SCRIPT = `// Generado por IDEMods. No lo edites: se reescribe en cada ejecución.
def gameJava = System.getenv('IDEMODS_GAME_JAVA_VERSION')
def gameTask = System.getenv('IDEMODS_GAME_TASK')
def agent = System.getenv('IDEMODS_AGENT')
def debugPort = System.getenv('IDEMODS_DEBUG_PORT')
allprojects {
    pluginManager.withPlugin('java') {
        tasks.register('${COMPILE_TASK}') {
            dependsOn(sourceSets.matching { it.name != 'test' }.collect { it.classesTaskName })
        }
        tasks.withType(JavaExec).configureEach {
            if (gameJava) {
                javaLauncher = javaToolchains.launcherFor {
                    languageVersion = JavaLanguageVersion.of(gameJava as int)
                }
            }
            if (name == gameTask) {
                doFirst {
                    def owner = System.getenv('IDEMODS_PID')
                    if (owner) {
                        def watcher = new Thread({
                            while (ProcessHandle.of(owner as long).map { it.alive }.orElse(false)) {
                                Thread.sleep(1000)
                            }
                            ProcessHandle.current().descendants().forEach { it.destroyForcibly() }
                        }, 'IDEMods watcher')
                        watcher.daemon = true
                        watcher.start()
                    }
                }
                def paths = rootDir.absolutePath + gradle.gradleUserHomeDir.absolutePath
                def java9 = !(gameJava && (gameJava as int) < 9)
                if (java9 && paths.any { (it as char) > 126 } && it.hasProperty('internalClasspath')) {
                    def libraries = objects.fileCollection().from(it.internalClasspath.from.toList())
                    def argFile = new File(temporaryDir, 'classpath.txt')
                    inputs.files(libraries)
                    it.internalClasspath.setFrom([])
                    jvmArgumentProviders.add({
                        argFile.parentFile.mkdirs()
                        // El lanzador de Java lee este archivo con la codificación de Windows.
                        argFile.setText('-cp\\n"' + libraries.asPath.replace('\\\\', '\\\\\\\\') + '"', System.getProperty('sun.jnu.encoding'))
                        ['@' + argFile.absolutePath]
                    } as CommandLineArgumentProvider)
                }
                if (agent) {
                    jvmArgs('-javaagent:' + agent)
                }
                if (debugPort) {
                    debugOptions {
                        enabled = true
                        host = '127.0.0.1'
                        port = debugPort as int
                        server = true
                        suspend = true
                    }
                }
            }
        }
    }
}
`;

export async function writeInitScript(dir: string): Promise<string> {
    const file = path.join(dir, 'idemods.gradle');
    await fsp.mkdir(dir, { recursive: true });
    const current = await fsp.readFile(file, 'utf8').catch(() => undefined);
    if (current !== INIT_SCRIPT) {
        await fsp.writeFile(file, INIT_SCRIPT);
    }
    return file;
}

export interface Artifact {
    path: string;
    size: number;
}

/** El .jar del mod dentro de build/libs (sin los de fuentes o desarrollo), el más reciente. */
export async function findArtifact(projectDir: string, excludeSuffixes: string[], libsDir = path.join('build', 'libs')): Promise<Artifact | undefined> {
    const dir = path.join(projectDir, libsDir);
    let names: string[];
    try {
        names = await fsp.readdir(dir);
    } catch {
        return undefined;
    }
    const candidates = await Promise.all(names
        .filter(name => name.endsWith('.jar') && !excludeSuffixes.some(suffix => name.endsWith(suffix)))
        .map(async name => {
            const stat = await fsp.stat(path.join(dir, name));
            return { path: path.join(dir, name), size: stat.size, mtime: stat.mtimeMs };
        }));
    candidates.sort((a, b) => b.mtime - a.mtime);
    return candidates[0] && { path: candidates[0].path, size: candidates[0].size };
}

/**
 * Busca el archivo fuente de una clase en las carpetas habituales de un proyecto
 * Gradle (`src/<conjunto>/java`). Las clases internas (`A$B`) viven en `A.java`.
 */
export function createSourceResolver(projectDir: string): (className: string, fileName: string) => string | undefined {
    const cache = new Map<string, string | undefined>();
    let sourceRoots: string[] | undefined;
    const roots = (): string[] => {
        if (!sourceRoots) {
            const src = path.join(projectDir, 'src');
            try {
                sourceRoots = fs.readdirSync(src, { withFileTypes: true })
                    .filter(e => e.isDirectory())
                    .map(e => path.join(src, e.name, 'java'))
                    .filter(dir => fs.existsSync(dir));
            } catch {
                sourceRoots = [];
            }
        }
        return sourceRoots;
    };
    return (className, fileName) => {
        const key = `${className}|${fileName}`;
        if (cache.has(key)) {
            return cache.get(key);
        }
        const packagePath = className.split('$')[0].split('.').slice(0, -1);
        let found: string | undefined;
        for (const root of roots()) {
            const candidate = path.join(root, ...packagePath, fileName);
            if (fs.existsSync(candidate)) {
                found = candidate;
                break;
            }
        }
        cache.set(key, found);
        return found;
    };
}
