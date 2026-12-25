import { spawn } from 'node:child_process';
import path from 'node:path';
import { FileUri } from '@theia/core/lib/common/file-uri';
import { BackendApplicationContribution } from '@theia/core/lib/node/backend-application';
import { inject, injectable } from '@theia/core/shared/inversify';
import {
    changedClasses, ClassFile, COMPILE_TASK, createSourceResolver, findArtifact, findFreePort, GradleRun, HotReloadServer, LogClassifier, LogEntry,
    prepareGradle, PreparedGradle, prepareLaunch, ProjectError, ProjectInfo, ProjectManager, runGradle, scanClasses
} from 'idemods-projects';
import { ProgressEvent, ToolchainError, ToolchainManager } from 'idemods-toolchain';
import { BuildResultDto, GameClient, GameStateDto, LogEntryDto, LogLevelDto, ReloadResultDto, RunResultDto } from '../common/game-protocol.js';
import { Result, ServiceError } from '../common/project-protocol.js';
import { IdeModsProjectManager } from './project-service-impl.js';
import { IdeModsToolchainManager } from './toolchain-service-impl.js';

/** Lo que escribe la JVM cuando ya espera al depurador. */
const JDWP_LISTENING = /^Listening for transport dt_socket at address: /;

/** Una partida abierta desde IDEMods. */
interface GameSession {
    info?: ProjectInfo;
    server: HotReloadServer;
    /** Clases que tiene el juego ahora mismo, para saber cuáles cambiaron. */
    classes: Map<string, ClassFile>;
}

/**
 * Ejecuta Gradle para lanzar Minecraft o compilar el .jar y reparte los logs a
 * todas las ventanas conectadas. Es único para todo el backend.
 */
@injectable()
export class GameManager implements BackendApplicationContribution {

    @inject(IdeModsProjectManager)
    protected readonly projects!: ProjectManager;

    @inject(IdeModsToolchainManager)
    protected readonly toolchains!: ToolchainManager;

    protected readonly clients = new Set<GameClient>();
    protected state: GameStateDto = { running: false, building: false, reloading: false, canReload: false };
    protected session: GameSession | undefined;
    /** El usuario pidió cerrar el juego: su código de salida no es un error. */
    protected stopping = false;
    protected runHandle: GradleRun | undefined;
    protected buildHandle: GradleRun | undefined;
    protected pending: LogEntryDto[] = [];
    protected flushTimer: ReturnType<typeof setTimeout> | undefined;

    addClient(client: GameClient): void {
        this.clients.add(client);
    }

    removeClient(client: GameClient): void {
        this.clients.delete(client);
    }

    getState(): GameStateDto {
        return { ...this.state };
    }

    /**
     * Cierre ordenado. Si el proceso termina de golpe (lo normal en Windows) esto no se
     * ejecuta: entonces cierra el juego el vigilante del script de Gradle.
     */
    onStop(): void {
        this.runHandle?.stop();
        this.buildHandle?.stop();
    }

    async run(projectUri: string, debug: boolean): Promise<Result<RunResultDto>> {
        if (this.state.running) {
            return failure('ALREADY_RUNNING', 'Minecraft ya se está ejecutando');
        }
        this.setState({ running: true, projectUri });
        const session: GameSession = { classes: new Map(), server: new HotReloadServer(() => this.onGameConnected(session)) };
        try {
            const info = await this.requireProject(projectUri);
            session.info = info;
            this.log(`▶ Iniciando Minecraft ${info.dependencies.minecraft} con ${info.name}${debug ? ' en modo depuración' : ''}…`);
            const prepared = await this.prepareGradle(info);
            const task = debug ? info.tasks.debug : info.tasks.run;
            const debugPort = debug ? await findFreePort() : undefined;
            const launch = await prepareLaunch(this.toolchains, prepared, info.dir, task, debugPort);
            await session.server.start(launch.reloadConfig);

            const classifier = new LogClassifier(createSourceResolver(info.dir));
            let debuggerReady: () => void = () => undefined;
            const listening = new Promise<true>(resolve => { debuggerReady = () => resolve(true); });
            const handle = runGradle({
                projectDir: info.dir,
                // --no-daemon: al detener se cierra todo el árbol de procesos, juego incluido.
                args: [task, ...prepared.args, '--no-daemon'],
                env: launch.env,
                onLine: line => {
                    if (debugPort !== undefined && JDWP_LISTENING.test(line)) {
                        debuggerReady();
                    }
                    this.emit(classifier.classify(line));
                }
            });
            this.runHandle = handle;
            this.session = session;
            handle.done.then(code => {
                session.server.dispose();
                this.runHandle = undefined;
                this.session = undefined;
                const ok = code === 0 || code === null || this.stopping;
                this.stopping = false;
                this.log(ok ? '■ Minecraft se cerró.' : `■ Minecraft terminó con errores (código ${code}).`, ok ? 'info' : 'error');
                this.setState({ running: false, canReload: false, debugPort: undefined });
            });
            if (debugPort === undefined) {
                return { ok: true, value: {} };
            }
            if (!await Promise.race([listening, handle.done.then(() => false)])) {
                return failure('GAME_NOT_STARTED', 'Minecraft no llegó a arrancar');
            }
            this.setState({ debugPort });
            return { ok: true, value: { debugPort } };
        } catch (error) {
            session.server.dispose();
            const dto = toServiceError(error);
            this.log(dto.message, 'error');
            this.setState({ running: false });
            return { ok: false, error: dto };
        }
    }

    /** El juego ya cargó el agente: se recuerda con qué clases arrancó. */
    protected async onGameConnected(session: GameSession): Promise<void> {
        session.classes = await scanClasses(session.info!.dir);
        if (this.session === session) {
            this.setState({ canReload: true });
        }
    }

    async compileChanges(): Promise<Result<number>> {
        const { session } = this;
        if (!session?.info || !this.state.canReload) {
            return failure('GAME_NOT_READY', 'Minecraft todavía no puede recibir cambios');
        }
        if (this.state.reloading || this.state.building) {
            return failure('ALREADY_BUILDING', 'Ya se está compilando');
        }
        this.setState({ reloading: true });
        try {
            const { info } = session;
            this.log('⟳ Compilando los cambios…');
            const prepared = await this.prepareGradle(info);
            const classifier = new LogClassifier(createSourceResolver(info.dir));
            this.buildHandle = runGradle({
                projectDir: info.dir,
                args: [COMPILE_TASK, ...prepared.args],
                env: prepared.env,
                onLine: line => this.emit(classifier.classify(line))
            });
            const code = await this.buildHandle.done;
            if (code !== 0) {
                throw new BuildFailed('Los cambios no compilan. Revisa los errores marcados en rojo; el juego sigue como estaba.');
            }
            const changed = changedClasses(session.classes, await scanClasses(info.dir)).length;
            if (!changed) {
                this.log('No hay cambios de código que aplicar.');
            }
            return { ok: true, value: changed };
        } catch (error) {
            const dto = toServiceError(error);
            this.log(dto.message, 'error');
            return { ok: false, error: dto };
        } finally {
            this.buildHandle = undefined;
            this.setState({ reloading: false });
        }
    }

    async applyChanges(): Promise<Result<ReloadResultDto>> {
        const { session } = this;
        if (!session?.info || this.state.reloading) {
            return failure('GAME_NOT_READY', 'Minecraft todavía no puede recibir cambios');
        }
        this.setState({ reloading: true });
        try {
            const current = await scanClasses(session.info.dir);
            const result = await session.server.reload(changedClasses(session.classes, current));
            switch (result.status) {
                case 'ok':
                    session.classes = current;
                    this.log(`✔ Cambios aplicados sin reiniciar (${result.reloaded + result.pending} clases).`);
                    return { ok: true, value: result };
                case 'structural':
                    this.log('Estos cambios añaden o quitan métodos, campos o clases base: hay que reiniciar el juego.', 'warn');
                    return { ok: true, value: { status: 'structural' } };
                case 'not-connected':
                    return failure('GAME_NOT_READY', 'Minecraft ya no está conectado');
                case 'error':
                    this.log(`No se pudieron aplicar los cambios: ${result.detail}`, 'error');
                    return failure('RELOAD_FAILED', result.detail);
            }
        } finally {
            this.setState({ reloading: false });
        }
    }

    async stop(): Promise<void> {
        if (this.runHandle) {
            this.log('Deteniendo Minecraft…');
            this.stopping = true;
            await this.runHandle.stop();
        }
    }

    async build(projectUri: string): Promise<Result<BuildResultDto>> {
        if (this.state.building || this.state.reloading) {
            return failure('ALREADY_BUILDING', 'Ya se está compilando');
        }
        this.setState({ building: true, projectUri });
        try {
            const info = await this.requireProject(projectUri);
            this.log(`📦 Compilando ${info.name}…`);
            const prepared = await this.prepareGradle(info);
            const classifier = new LogClassifier(createSourceResolver(info.dir));
            const started = Date.now();
            const handle = runGradle({
                projectDir: info.dir,
                args: [info.tasks.build, ...prepared.args],
                env: prepared.env,
                onLine: line => this.emit(classifier.classify(line))
            });
            this.buildHandle = handle;
            const code = await handle.done;
            this.buildHandle = undefined;
            if (code !== 0) {
                throw new BuildFailed(`La compilación falló (código ${code}). Revisa los errores marcados en rojo.`);
            }
            const artifact = await findArtifact(info.dir, info.tasks.excludeArtifactSuffixes, path.dirname(info.tasks.artifactGlob));
            if (!artifact) {
                throw new BuildFailed('Gradle terminó, pero no se encontró el .jar del mod');
            }
            const result = { path: artifact.path, fileName: path.basename(artifact.path), size: artifact.size };
            this.log(`✔ Mod compilado en ${Math.round((Date.now() - started) / 1000)} s: ${artifact.path}`);
            return { ok: true, value: result };
        } catch (error) {
            const dto = toServiceError(error);
            this.log(dto.message, 'error');
            return { ok: false, error: dto };
        } finally {
            this.setState({ building: false });
        }
    }

    async revealInOs(file: string): Promise<void> {
        const options = { detached: true, stdio: 'ignore' as const, windowsHide: false };
        if (process.platform === 'win32') {
            spawn('explorer.exe', [`/select,${file}`], options).unref();
        } else if (process.platform === 'darwin') {
            spawn('open', ['-R', file], options).unref();
        } else {
            spawn('xdg-open', [path.dirname(file)], options).unref();
        }
    }

    protected prepareGradle(info: ProjectInfo): Promise<PreparedGradle> {
        return prepareGradle(this.toolchains, info.dependencies.java, this.progressLogger());
    }

    protected progressLogger(): (event: ProgressEvent) => void {
        let lastStep = -1;
        return event => {
            const java = event.toolchain.replace('jdk-', 'Java ');
            if (event.phase === 'downloading' && event.total) {
                const step = Math.floor((event.received ?? 0) / event.total * 10);
                if (step !== lastStep) {
                    lastStep = step;
                    this.log(`Descargando ${java}: ${step * 10}%`);
                }
            } else if (event.phase === 'installing') {
                this.log(`Instalando ${java}…`);
            }
        };
    }

    protected async requireProject(projectUri: string): Promise<ProjectInfo> {
        const info = await this.projects.readProject(FileUri.fsPath(projectUri));
        if (!info) {
            throw new ProjectError('NOT_A_PROJECT', 'La carpeta abierta no es un proyecto de IDEMods');
        }
        return info;
    }

    protected setState(change: Partial<GameStateDto>): void {
        this.state = { ...this.state, ...change };
        if (!this.state.running && !this.state.building) {
            this.state.projectUri = undefined;
        }
        const snapshot = this.getState();
        this.clients.forEach(client => client.onState(snapshot));
    }

    protected log(text: string, level: LogLevelDto = 'info'): void {
        this.emit({ text, level, source: 'idemods' });
    }

    protected emit(entry: LogEntry): void {
        this.pending.push({
            text: entry.text,
            level: entry.level,
            source: entry.source,
            link: entry.link && { uri: FileUri.create(entry.link.path).toString(), line: entry.link.line }
        });
        this.flushTimer ??= setTimeout(() => this.flush(), 100);
    }

    /** Agrupa las líneas cada 100 ms para no saturar la conexión con la interfaz. */
    protected flush(): void {
        this.flushTimer = undefined;
        const batch = this.pending;
        this.pending = [];
        if (batch.length) {
            this.clients.forEach(client => client.onLog(batch));
        }
    }
}

class BuildFailed extends Error { }

function failure<T>(code: string, message: string): Result<T> {
    return { ok: false, error: { code, message } };
}

function toServiceError(error: unknown): ServiceError {
    if (error instanceof ProjectError || error instanceof ToolchainError) {
        return { code: error.code, message: error.message, detail: error.detail };
    }
    if (error instanceof BuildFailed) {
        return { code: 'BUILD_FAILED', message: error.message };
    }
    return { code: 'UNKNOWN', message: error instanceof Error ? error.message : String(error) };
}
