import { Emitter, Event } from '@theia/core/lib/common/event';
import { injectable } from '@theia/core/shared/inversify';
import { GameClient, GameStateDto, LogEntryDto } from '../common/game-protocol.js';

/** Máximo de líneas guardadas; las más antiguas se descartan. */
export const MAX_LOG_ENTRIES = 20_000;

/** Estado del juego y logs recibidos del backend, para la barra y el panel de logs. */
@injectable()
export class GameStateService implements GameClient {
    protected current: GameStateDto = { running: false, building: false, reloading: false, canReload: false };
    protected logEntries: LogEntryDto[] = [];

    protected readonly onDidChangeStateEmitter = new Emitter<GameStateDto>();
    readonly onDidChangeState: Event<GameStateDto> = this.onDidChangeStateEmitter.event;
    protected readonly onDidChangeLogsEmitter = new Emitter<void>();
    readonly onDidChangeLogs: Event<void> = this.onDidChangeLogsEmitter.event;

    get state(): GameStateDto {
        return this.current;
    }

    get entries(): readonly LogEntryDto[] {
        return this.logEntries;
    }

    onState(state: GameStateDto): void {
        this.current = state;
        this.onDidChangeStateEmitter.fire(state);
    }

    onLog(entries: LogEntryDto[]): void {
        this.logEntries = this.logEntries.concat(entries);
        if (this.logEntries.length > MAX_LOG_ENTRIES) {
            this.logEntries = this.logEntries.slice(this.logEntries.length - MAX_LOG_ENTRIES);
        }
        this.onDidChangeLogsEmitter.fire();
    }

    /** Se cumple cuando el juego termina de cerrarse. */
    whenStopped(): Promise<void> {
        if (!this.current.running) {
            return Promise.resolve();
        }
        return new Promise(resolve => {
            const listener = this.onDidChangeState(state => {
                if (!state.running) {
                    listener.dispose();
                    resolve();
                }
            });
        });
    }

    clear(): void {
        this.logEntries = [];
        this.onDidChangeLogsEmitter.fire();
    }
}
