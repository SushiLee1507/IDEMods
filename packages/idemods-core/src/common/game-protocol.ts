import type { RpcServer } from '@theia/core/lib/common/messaging/proxy-factory';
import type { Result } from './project-protocol.js';

/** Contrato para ejecutar el juego, compilar el .jar y recibir los logs (RF-08, RF-11, RF-12). */
export const GAME_SERVICE_PATH = '/services/idemods/game';
export const GameService = Symbol('GameService');

export type LogLevelDto = 'error' | 'warn' | 'info' | 'debug';

export interface LogEntryDto {
    text: string;
    level: LogLevelDto;
    source: 'gradle' | 'game' | 'idemods';
    /** Enlace al código del usuario (URI `file://` y línea empezando en 1). */
    link?: { uri: string; line: number };
}

export interface GameStateDto {
    running: boolean;
    building: boolean;
    /** Compilando o enviando cambios al juego abierto. */
    reloading: boolean;
    /** El juego puede recibir cambios sin reiniciar (RF-10). */
    canReload: boolean;
    /** Puerto del depurador, si el juego se abrió con Depurar (RF-09). */
    debugPort?: number;
    /** Proyecto que se está ejecutando o compilando. */
    projectUri?: string;
}

export interface BuildResultDto {
    path: string;
    fileName: string;
    size: number;
}

export interface RunResultDto {
    /** Solo al depurar: el juego espera al depurador en este puerto. */
    debugPort?: number;
}

/** Resultado de enviar cambios al juego. */
export type ReloadResultDto =
    | { status: 'ok'; reloaded: number; pending: number }
    /** El cambio es estructural: Java solo lo admite reiniciando el juego. */
    | { status: 'structural' };

export interface GameClient {
    onLog(entries: LogEntryDto[]): void;
    onState(state: GameStateDto): void;
}

export interface GameService extends RpcServer<GameClient> {
    getState(): Promise<GameStateDto>;
    /**
     * Lanza Minecraft con el mod. Sin depurar vuelve en cuanto arranca Gradle; al
     * depurar vuelve cuando el juego ya espera al depurador.
     */
    run(projectUri: string, debug: boolean): Promise<Result<RunResultDto>>;
    stop(): Promise<void>;
    /** Compila el .jar final; vuelve cuando termina. */
    build(projectUri: string): Promise<Result<BuildResultDto>>;
    /** Compila los cambios para el juego abierto y dice cuántas clases cambiaron. */
    compileChanges(): Promise<Result<number>>;
    /** Envía al juego las clases que cambiaron en la última compilación. */
    applyChanges(): Promise<Result<ReloadResultDto>>;
    /** Muestra un archivo en el explorador del sistema. */
    revealInOs(path: string): Promise<void>;
}
