import { AbstractViewContribution, FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { ClipboardService } from '@theia/core/lib/browser/clipboard-service';
import { CommandRegistry } from '@theia/core/lib/common/command';
import { MessageService } from '@theia/core/lib/common/message-service';
import { nls } from '@theia/core/lib/common/nls';
import { inject, injectable } from '@theia/core/shared/inversify';
import { GameService } from '../common/game-protocol.js';
import { ServiceError } from '../common/project-protocol.js';
import { GameStateService } from './game-state.js';
import { LogsWidget } from './logs-widget.js';
import { IdeModsGameCommands } from './project-commands.js';
import { projectErrorMessage } from './project-messages.js';
import { ProjectStateService } from './project-state.js';

function sizeLabel(bytes: number): string {
    return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Ejecutar, Detener, Compilar .jar y el panel de logs (RF-08, RF-11, RF-12). */
@injectable()
export class GameFrontendContribution extends AbstractViewContribution<LogsWidget> implements FrontendApplicationContribution {

    @inject(GameService) protected readonly service!: GameService;
    @inject(GameStateService) protected readonly game!: GameStateService;
    @inject(ProjectStateService) protected readonly projects!: ProjectStateService;
    @inject(MessageService) protected readonly messages!: MessageService;
    @inject(ClipboardService) protected readonly clipboard!: ClipboardService;

    constructor() {
        super({
            widgetId: LogsWidget.ID,
            widgetName: nls.localize('idemods/logs/title', 'Game log'),
            defaultWidgetOptions: { area: 'bottom' },
            toggleCommandId: IdeModsGameCommands.SHOW_LOGS.id
        });
    }

    async onStart(_app: FrontendApplication): Promise<void> {
        this.game.onState(await this.service.getState());
    }

    override registerCommands(registry: CommandRegistry): void {
        super.registerCommands(registry);
        registry.registerCommand(IdeModsGameCommands.RUN, {
            execute: () => this.run(),
            isEnabled: () => !!this.projects.project && !this.game.state.running
        });
        registry.registerCommand(IdeModsGameCommands.STOP, {
            execute: () => this.service.stop(),
            isEnabled: () => this.game.state.running
        });
        registry.registerCommand(IdeModsGameCommands.BUILD, {
            execute: () => this.build(),
            isEnabled: () => !!this.projects.project && !this.game.state.building
        });
    }

    async run(): Promise<void> {
        const project = this.projects.project;
        if (!project) {
            return;
        }
        await this.openView({ activate: false, reveal: true });
        const result = await this.service.run(project.uri);
        if (!result.ok) {
            this.showError(result.error);
        }
    }

    async build(): Promise<void> {
        const project = this.projects.project;
        if (!project) {
            return;
        }
        await this.openView({ activate: false, reveal: true });
        const result = await this.service.build(project.uri);
        if (!result.ok) {
            this.showError(result.error);
            return;
        }
        const { fileName, size, path } = result.value;
        const reveal = nls.localize('idemods/build/reveal', 'Show in folder');
        const copy = nls.localize('idemods/build/copyPath', 'Copy path');
        const action = await this.messages.info(
            nls.localize('idemods/build/done', 'Mod built: {0} ({1}). It is ready to share.', fileName, sizeLabel(size)), reveal, copy);
        if (action === reveal) {
            await this.service.revealInOs(path);
        } else if (action === copy) {
            await this.clipboard.writeText(path);
        }
    }

    protected showError(error: ServiceError): void {
        switch (error.code) {
            case 'BUILD_FAILED':
                this.messages.error(nls.localize('idemods/build/failed', 'The build failed. The errors are highlighted in red in the game log.'));
                break;
            case 'ALREADY_RUNNING':
                this.messages.warn(nls.localize('idemods/run/alreadyRunning', 'Minecraft is already running.'));
                break;
            case 'ALREADY_BUILDING':
                this.messages.warn(nls.localize('idemods/build/alreadyBuilding', 'A build is already in progress.'));
                break;
            default:
                this.messages.error(projectErrorMessage(error));
        }
    }
}
