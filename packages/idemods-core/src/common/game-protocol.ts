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
    /** Proyecto que se está ejecutando o compilando. */
    projectUri?: string;
}

export interface BuildResultDto {
    path: string;
    fileName: string;
    size: number;
}

export interface GameClient {
    onLog(entries: LogEntryDto[]): void;
    onState(state: GameStateDto): void;
}

export interface GameService extends RpcServer<GameClient> {
    getState(): Promise<GameStateDto>;
    /** Lanza Minecraft con el mod; vuelve en cuanto arranca (o falla al prepararse). */
    run(projectUri: string): Promise<Result<void>>;
    stop(): Promise<void>;
    /** Compila el .jar final; vuelve cuando termina. */
    build(projectUri: string): Promise<Result<BuildResultDto>>;
    /** Muestra un archivo en el explorador del sistema. */
    revealInOs(path: string): Promise<void>;
}
