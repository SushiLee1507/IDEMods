import { inject, injectable } from '@theia/core/shared/inversify';
import { BuildResultDto, GameClient, GameService, GameStateDto } from '../common/game-protocol.js';
import { Result } from '../common/project-protocol.js';
import { GameManager } from './game-manager.js';

/** Una instancia por ventana; todas comparten el mismo `GameManager`. */
@injectable()
export class GameServiceImpl implements GameService {

    @inject(GameManager)
    protected readonly manager!: GameManager;

    protected client: GameClient | undefined;

    setClient(client: GameClient | undefined): void {
        if (this.client) {
            this.manager.removeClient(this.client);
        }
        this.client = client;
        if (client) {
            this.manager.addClient(client);
        }
    }

    dispose(): void {
        this.setClient(undefined);
    }

    async getState(): Promise<GameStateDto> {
        return this.manager.getState();
    }

    run(projectUri: string): Promise<Result<void>> {
        return this.manager.run(projectUri);
    }

    stop(): Promise<void> {
        return this.manager.stop();
    }

    build(projectUri: string): Promise<Result<BuildResultDto>> {
        return this.manager.build(projectUri);
    }

    revealInOs(path: string): Promise<void> {
        return this.manager.revealInOs(path);
    }
}
