import fsp from 'node:fs/promises';
import path from 'node:path';
import { JdkPackage, resolveLatestTemurin } from './adoptium.js';
import { downloadVerified } from './download.js';
import { ToolchainError, toToolchainError } from './errors.js';
import { directoryFingerprint, exists, writeFileAtomic } from './fs-utils.js';
import { cleanupInterruptedInstalls, installArchiveAtomically } from './install.js';
import { javaHomeOf, runJavaVersion, validateJdk } from './jdk.js';
import { InstalledToolchain, Manifest, readManifest, writeManifest } from './manifest.js';
import { javaMajorForMinecraft } from './mojang.js';
import { IdeModsPaths, resolvePaths } from './paths.js';

const GRADLE_JDK_PATHS = 'org.gradle.java.installations.paths';

/**
 * ForgeGradle prepara Minecraft en una carpeta compartida sin protegerla: si el editor
 * importa el proyecto mientras se pulsa Ejecutar, uno de los dos falla. Con este turno,
 * el segundo espera y aprovecha el trabajo del primero. Windows suelta el turno aunque
 * el proceso termine de golpe.
 */
const FORGE_LOCK_SCRIPT = `// Generado por IDEMods. No lo edites: se reescribe al iniciar.
import org.gradle.api.services.BuildServiceParameters

abstract class IdemodsForgeTurn implements BuildService<BuildServiceParameters.None>, AutoCloseable {
    private RandomAccessFile file

    void take(File lock) {
        if (file == null) {
            file = new RandomAccessFile(lock, 'rw')
            if (file.channel.tryLock() == null) {
                println 'Otro proceso (normalmente el editor) está preparando Minecraft. Esto sigue en cuanto termine. / Another process (usually the editor) is preparing Minecraft. This continues when it finishes.'
                file.channel.lock()
            }
        }
    }

    // Gradle lo llama al terminar, también si algo falla.
    void close() {
        file?.close()
        file = null
    }
}

def turn = gradle.sharedServices.registerIfAbsent('idemodsForgeTurn', IdemodsForgeTurn) {}
gradle.beforeProject { project ->
    if (project == project.rootProject && project.buildFile.exists() && project.buildFile.text.contains('net.minecraftforge.gradle')) {
        turn.get().take(new File(gradle.gradleUserHomeDir, 'idemods-forge.lock'))
    }
}
// Con el proyecto configurado ya está todo preparado: no se retiene mientras se juega.
gradle.taskGraph.whenReady { turn.get().close() }
`;

export type ProgressPhase = 'resolving' | 'downloading' | 'verifying' | 'installing' | 'done';

export interface ProgressEvent {
    toolchain: string;
    phase: ProgressPhase;
    received?: number;
    total?: number;
}

export type ProgressListener = (event: ProgressEvent) => void;

export type DiagnosticCode = 'MISSING' | 'CORRUPT' | 'NOT_EXECUTABLE' | 'MANIFEST_CORRUPT' | 'GRADLE_HOME_MISSING';

export interface DiagnosticIssue {
    code: DiagnosticCode;
    toolchain?: string;
    detail?: string;
}

export interface DiagnosticReport {
    ok: boolean;
    issues: DiagnosticIssue[];
    toolchains: InstalledToolchain[];
}

export interface ToolchainStatus {
    ready: boolean;
    defaultJdk?: InstalledToolchain;
    toolchains: InstalledToolchain[];
}

export interface ToolchainManagerOptions {
    paths?: IdeModsPaths;
    resolveJdk?: (major: number) => Promise<JdkPackage>;
    /** Versión de Java por defecto: la que pide la última versión de Minecraft. */
    resolveDefaultJdkMajor?: () => Promise<number>;
    /** Comprueba que el JDK arranca. Por defecto ejecuta `java -version`. */
    checkJava?: (javaHome: string) => Promise<unknown>;
    platform?: NodeJS.Platform;
    /** Opciones de descarga para pruebas (servidor local, esperas cortas). */
    downloadOverrides?: { allowLoopbackHttp?: boolean; retryDelayMs?: number; retries?: number };
}

/**
 * Gestiona los JDK que instala IDEMods dentro de su propia carpeta. Nunca modifica
 * el PATH, el registro ni el Java del sistema: el entorno con `JAVA_HOME` se entrega
 * solo a los procesos que lanza el IDE (RNF-07).
 */
export class ToolchainManager {
    readonly paths: IdeModsPaths;
    protected readonly resolveJdk: (major: number) => Promise<JdkPackage>;
    protected readonly resolveDefaultJdkMajor: () => Promise<number>;
    protected readonly checkJava: (javaHome: string) => Promise<unknown>;
    protected readonly platform: NodeJS.Platform;
    protected readonly pending = new Map<number, Promise<InstalledToolchain>>();
    protected cleanedUp = false;

    constructor(protected readonly options: ToolchainManagerOptions = {}) {
        this.paths = options.paths ?? resolvePaths();
        this.platform = options.platform ?? process.platform;
        this.resolveJdk = options.resolveJdk ?? (major => resolveLatestTemurin(major, { platform: this.platform }));
        this.resolveDefaultJdkMajor = options.resolveDefaultJdkMajor ?? (() => javaMajorForMinecraft('latest-release'));
        this.checkJava = options.checkJava ?? (javaHome => runJavaVersion(javaHome));
    }

    async status(): Promise<ToolchainStatus> {
        const { manifest } = await readManifest(this.paths.manifest);
        const toolchains = Object.values(manifest.toolchains);
        const defaultJdk = this.pickDefault(manifest);
        const ready = !!defaultJdk && await exists(path.join(this.paths.toolchains, defaultJdk.dir));
        return { ready, defaultJdk, toolchains };
    }

    /** Instala (si hace falta) el JDK que pide la última versión de Minecraft. */
    async ensureDefaultJdk(onProgress?: ProgressListener): Promise<InstalledToolchain> {
        onProgress?.({ toolchain: 'jdk', phase: 'resolving' });
        let major: number;
        try {
            major = await this.resolveDefaultJdkMajor();
        } catch (error) {
            // Sin conexión: si ya hay un JDK instalado, se usa ese.
            const { manifest } = await readManifest(this.paths.manifest);
            const fallback = this.pickDefault(manifest);
            if (fallback && await exists(path.join(this.paths.toolchains, fallback.dir))) {
                return fallback;
            }
            throw toToolchainError(error, 'METADATA', 'No se pudo saber qué versión de Java necesita Minecraft');
        }
        const installed = await this.ensureJdk(major, onProgress);
        const { manifest } = await readManifest(this.paths.manifest);
        if (manifest.defaultJdkMajor !== major) {
            manifest.defaultJdkMajor = major;
            await writeManifest(this.paths.manifest, manifest);
        }
        return installed;
    }

    /** Devuelve el JDK de esa versión mayor, instalándolo si falta. */
    ensureJdk(major: number, onProgress?: ProgressListener, force = false): Promise<InstalledToolchain> {
        const running = this.pending.get(major);
        if (running) {
            return running;
        }
        const task = this.doEnsureJdk(major, onProgress, force).finally(() => this.pending.delete(major));
        this.pending.set(major, task);
        return task;
    }

    protected async doEnsureJdk(major: number, onProgress: ProgressListener | undefined, force: boolean): Promise<InstalledToolchain> {
        await this.cleanupOnce();
        const id = `jdk-${major}`;
        if (!force) {
            const { manifest } = await readManifest(this.paths.manifest);
            const current = manifest.toolchains[id];
            if (current && await exists(path.join(this.paths.toolchains, current.dir))) {
                onProgress?.({ toolchain: id, phase: 'done' });
                return current;
            }
        }

        onProgress?.({ toolchain: id, phase: 'resolving' });
        const pkg = await this.resolveJdk(major);
        const archive = path.join(this.paths.downloads, pkg.fileName);

        await downloadVerified({
            url: pkg.url,
            checksum: pkg.checksum,
            dest: archive,
            ...this.options.downloadOverrides,
            onProgress: p => onProgress?.({ toolchain: id, phase: 'downloading', received: p.received, total: p.total ?? pkg.size })
        });

        onProgress?.({ toolchain: id, phase: 'installing' });
        await fsp.mkdir(this.paths.toolchains, { recursive: true });
        let version = pkg.version;
        const finalDir = await installArchiveAtomically({
            archive,
            toolchainsDir: this.paths.toolchains,
            id,
            validate: async root => {
                const info = await validateJdk(root, major, this.platform);
                version = info.version;
                await this.checkJava(info.javaHome);
            }
        });

        onProgress?.({ toolchain: id, phase: 'verifying' });
        const entry: InstalledToolchain = {
            id,
            kind: 'jdk',
            major,
            version,
            dir: path.relative(this.paths.toolchains, finalDir),
            source: { url: pkg.url, checksum: pkg.checksum },
            fingerprint: await directoryFingerprint(finalDir),
            installedAt: new Date().toISOString()
        };
        const { manifest } = await readManifest(this.paths.manifest);
        manifest.toolchains[id] = entry;
        await writeManifest(this.paths.manifest, manifest);
        await this.shareJdksWithGradle();
        await fsp.rm(archive, { force: true });
        onProgress?.({ toolchain: id, phase: 'done' });
        return entry;
    }

    /** Busca dependencias faltantes o dañadas sin cambiar nada (RF-13). */
    async diagnose(): Promise<DiagnosticReport> {
        const issues: DiagnosticIssue[] = [];
        const { manifest, corrupt } = await readManifest(this.paths.manifest);
        if (corrupt) {
            issues.push({ code: 'MANIFEST_CORRUPT' });
        }
        const toolchains = Object.values(manifest.toolchains);
        const defaultId = manifest.defaultJdkMajor ? `jdk-${manifest.defaultJdkMajor}` : undefined;
        if (!toolchains.some(t => t.kind === 'jdk')) {
            issues.push({ code: 'MISSING', toolchain: defaultId ?? 'jdk' });
        } else if (defaultId && !manifest.toolchains[defaultId]) {
            issues.push({ code: 'MISSING', toolchain: defaultId });
        }

        for (const toolchain of toolchains) {
            const issue = await this.checkToolchain(toolchain);
            if (issue) {
                issues.push(issue);
            }
        }
        if (!await exists(this.paths.gradleHome)) {
            issues.push({ code: 'GRADLE_HOME_MISSING' });
        }
        return { ok: issues.length === 0, issues, toolchains };
    }

    protected async checkToolchain(toolchain: InstalledToolchain): Promise<DiagnosticIssue | undefined> {
        const dir = path.join(this.paths.toolchains, toolchain.dir);
        if (!await exists(dir)) {
            return { code: 'MISSING', toolchain: toolchain.id };
        }
        try {
            await validateJdk(dir, toolchain.major, this.platform);
        } catch (error) {
            return { code: 'CORRUPT', toolchain: toolchain.id, detail: (error as Error).message };
        }
        if (await directoryFingerprint(dir) !== toolchain.fingerprint) {
            return { code: 'CORRUPT', toolchain: toolchain.id, detail: 'Faltan archivos o están dañados' };
        }
        try {
            await this.checkJava(await javaHomeOf(dir));
        } catch (error) {
            return { code: 'NOT_EXECUTABLE', toolchain: toolchain.id, detail: (error as Error).message };
        }
        return undefined;
    }

    /** Arregla lo que encuentre `diagnose()` y devuelve el diagnóstico final. */
    async repair(onProgress?: ProgressListener): Promise<DiagnosticReport> {
        const before = await this.diagnose();
        for (const issue of before.issues) {
            switch (issue.code) {
                case 'GRADLE_HOME_MISSING':
                    await this.ensureGradleHome();
                    break;
                case 'MANIFEST_CORRUPT':
                case 'MISSING':
                    if (issue.toolchain && /^jdk-\d+$/.test(issue.toolchain)) {
                        await this.ensureJdk(Number(issue.toolchain.slice(4)), onProgress, true);
                    } else {
                        await this.ensureDefaultJdk(onProgress);
                    }
                    break;
                case 'CORRUPT':
                case 'NOT_EXECUTABLE':
                    await this.ensureJdk(Number(issue.toolchain!.slice(4)), onProgress, true);
                    break;
            }
        }
        return this.diagnose();
    }

    /**
     * Variables de entorno para un proceso hijo (Gradle, Minecraft). Devuelve una copia:
     * `process.env` y el sistema no cambian (RNF-07).
     */
    async environmentFor(toolchain: InstalledToolchain, base: NodeJS.ProcessEnv = process.env): Promise<NodeJS.ProcessEnv> {
        const javaHome = await javaHomeOf(path.join(this.paths.toolchains, toolchain.dir));
        const env: NodeJS.ProcessEnv = { ...base };
        const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
        env[pathKey] = [path.join(javaHome, 'bin'), env[pathKey]].filter(Boolean).join(path.delimiter);
        env.JAVA_HOME = javaHome;
        env.GRADLE_USER_HOME = this.paths.gradleHome;
        return env;
    }

    protected pickDefault(manifest: Manifest): InstalledToolchain | undefined {
        if (manifest.defaultJdkMajor && manifest.toolchains[`jdk-${manifest.defaultJdkMajor}`]) {
            return manifest.toolchains[`jdk-${manifest.defaultJdkMajor}`];
        }
        return Object.values(manifest.toolchains)
            .filter(t => t.kind === 'jdk')
            .sort((a, b) => b.major - a.major)[0];
    }

    protected async cleanupOnce(): Promise<void> {
        if (!this.cleanedUp) {
            this.cleanedUp = true;
            await cleanupInterruptedInstalls(this.paths.toolchains);
            await this.ensureGradleHome();
        }
    }

    /**
     * Carpeta propia de Gradle. Sus procesos en espera se cierran a los 10 minutos: por
     * defecto aguantan 3 horas ocupando memoria, también los que lanza el editor de Java.
     */
    protected async ensureGradleHome(): Promise<void> {
        await fsp.mkdir(this.paths.gradleHome, { recursive: true });
        // 'wx': si el usuario ya tiene su configuración, no se toca.
        await fsp.writeFile(path.join(this.paths.gradleHome, 'gradle.properties'), 'org.gradle.daemon.idletimeout=600000\n', { flag: 'wx' })
            .catch(error => {
                if (error.code !== 'EEXIST') {
                    throw error;
                }
            });
        const lockScript = path.join(this.paths.gradleHome, 'init.d', 'idemods-forge-lock.gradle');
        if (await fsp.readFile(lockScript, 'utf8').catch(() => undefined) !== FORGE_LOCK_SCRIPT) {
            await fsp.mkdir(path.dirname(lockScript), { recursive: true });
            await writeFileAtomic(lockScript, FORGE_LOCK_SCRIPT);
        }
        await this.shareJdksWithGradle();
    }

    /**
     * Apunta en la configuración propia de Gradle los JDK instalados. El editor de Java
     * lanza Gradle por su cuenta y solo así encuentra el que pide cada versión de Minecraft.
     */
    protected async shareJdksWithGradle(): Promise<void> {
        const file = path.join(this.paths.gradleHome, 'gradle.properties');
        const { manifest } = await readManifest(this.paths.manifest);
        const homes: string[] = [];
        for (const jdk of Object.values(manifest.toolchains)) {
            const dir = path.join(this.paths.toolchains, jdk.dir);
            if (await exists(dir)) {
                homes.push(await javaHomeOf(dir));
            }
        }
        // Los .properties no admiten tildes ni barras invertidas tal cual.
        const value = homes.join(',').replace(/\\/g, '/').replace(/[^\x20-\x7e]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
        const text = await fsp.readFile(file, 'utf8').catch(() => '');
        const others = text.split(/\r?\n/).filter(line => line && !line.startsWith(`${GRADLE_JDK_PATHS}=`));
        const next = [...others, ...(homes.length ? [`${GRADLE_JDK_PATHS}=${value}`] : [])].map(line => `${line}\n`).join('');
        if (next !== text) {
            await writeFileAtomic(file, next);
        }
    }
}

export { ToolchainError };
