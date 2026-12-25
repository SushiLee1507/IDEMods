import { AbstractViewContribution, FrontendApplication, FrontendApplicationContribution, KeybindingRegistry } from '@theia/core/lib/browser';
import { ClipboardService } from '@theia/core/lib/browser/clipboard-service';
import { CommandRegistry } from '@theia/core/lib/common/command';
import { MessageService } from '@theia/core/lib/common/message-service';
import { nls } from '@theia/core/lib/common/nls';
import { inject, injectable } from '@theia/core/shared/inversify';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { GameService } from '../common/game-protocol.js';
import { ServiceError } from '../common/project-protocol.js';
import { GameDebugger } from './game-debugger.js';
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
    @inject(WorkspaceTrustService) protected readonly trust!: WorkspaceTrustService;
    @inject(GameDebugger) protected readonly debugger!: GameDebugger;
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
        registry.registerCommand(IdeModsGameCommands.DEBUG, {
            execute: () => this.debug(),
            isEnabled: () => this.canDebug()
        });
        registry.registerCommand(IdeModsGameCommands.APPLY_CHANGES, {
            execute: () => this.applyChanges(),
            isEnabled: () => this.game.state.canReload && !this.game.state.reloading && !this.game.state.building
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

    override registerKeybindings(keybindings: KeybindingRegistry): void {
        super.registerKeybindings(keybindings);
        keybindings.registerKeybinding({ command: IdeModsGameCommands.APPLY_CHANGES.id, keybinding: 'ctrlcmd+f9' });
    }

    /**
     * Antes de lanzar Gradle: se pide confianza si la carpeta es ajena (Gradle ejecuta
     * código del proyecto) y se guarda lo que se está editando.
     */
    protected async prepare(): Promise<boolean> {
        if (!await this.trust.requestWorkspaceTrust()) {
            return false;
        }
        await this.shell.saveAll();
        return true;
    }

    async run(): Promise<void> {
        const project = this.projects.project;
        if (!project || !await this.prepare()) {
            return;
        }
        await this.openView({ activate: false, reveal: true });
        const result = await this.service.run(project.uri, false);
        if (!result.ok) {
            this.showError(result.error);
        }
    }

    protected canDebug(): boolean {
        const { running, debugPort } = this.game.state;
        // Con el juego ya en depuración, el botón sirve para volver a conectar el depurador.
        return !!this.projects.project && (!running || (debugPort !== undefined && !this.debugger.attached));
    }

    /** Abre Minecraft y conecta el depurador; el juego espera hasta entonces (RF-09). */
    async debug(): Promise<void> {
        const project = this.projects.project;
        if (!project || !await this.prepare()) {
            return;
        }
        let port = this.game.state.debugPort;
        const alreadyOpen = port !== undefined;
        if (port === undefined) {
            await this.openView({ activate: false, reveal: true });
            const result = await this.service.run(project.uri, true);
            if (!result.ok) {
                this.showError(result.error);
                return;
            }
            port = result.value.debugPort!;
        }
        if (!await this.debugger.attach(project, port)) {
            this.messages.error(nls.localize('idemods/debug/attachFailed',
                'The debugger could not connect. Wait until the Java support finishes loading the project and press Debug again.'));
            if (!alreadyOpen) {
                // Sin depurador el juego se quedaría esperando para siempre.
                await this.service.stop();
            }
        }
    }

    /** Compila lo que cambió y lo cambia dentro del juego abierto (RF-10). */
    async applyChanges(): Promise<void> {
        const project = this.projects.project;
        if (!project) {
            return;
        }
        await this.shell.saveAll();
        const compiled = await this.service.compileChanges();
        if (!compiled.ok) {
            this.showError(compiled.error);
            return;
        }
        if (compiled.value === 0) {
            this.messages.info(nls.localize('idemods/reload/nothing', 'There are no code changes to apply.'), { timeout: 5000 });
            return;
        }
        // El depurador guarda una copia de las clases: se reconecta para que los breakpoints
        // caigan en las líneas nuevas, y para que un juego en pausa pueda responder.
        const port = this.debugger.attached ? this.game.state.debugPort : undefined;
        if (port !== undefined) {
            await this.debugger.detach();
        }
        const applied = await this.service.applyChanges();
        if (port !== undefined && !await this.debugger.attach(project, port)) {
            this.messages.warn(nls.localize('idemods/debug/reattachFailed', 'The debugger was disconnected. Press Debug to connect it again.'));
        }
        if (!applied.ok) {
            this.showError(applied.error);
        } else if (applied.value.status === 'ok') {
            this.messages.info(nls.localize('idemods/reload/done', 'Changes applied. Minecraft is already using your new code.'), { timeout: 5000 });
        } else {
            await this.offerRestart();
        }
    }

    /** Reinicio guiado para los cambios que Java no admite en caliente. */
    protected async offerRestart(): Promise<void> {
        const debugging = this.game.state.debugPort !== undefined;
        const restart = nls.localize('idemods/reload/restart', 'Restart Minecraft');
        const action = await this.messages.warn(nls.localize('idemods/reload/structural',
            'These changes add or remove methods, fields or parent classes, and Java can only load them by restarting the game.'), restart);
        if (action !== restart) {
            return;
        }
        await this.service.stop();
        await this.game.whenStopped();
        await (debugging ? this.debug() : this.run());
    }

    async build(): Promise<void> {
        const project = this.projects.project;
        if (!project || !await this.prepare()) {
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
            case 'GAME_NOT_STARTED':
                this.messages.error(nls.localize('idemods/run/notStarted', 'Minecraft did not start. Check the errors in the game log.'));
                break;
            case 'GAME_NOT_READY':
                this.messages.warn(nls.localize('idemods/reload/notReady', 'Minecraft cannot receive changes right now. Wait until it finishes opening.'));
                break;
            case 'RELOAD_FAILED':
                this.messages.error(nls.localize('idemods/reload/failed', 'The changes could not be applied. Restart Minecraft to use them.'));
                break;
            default:
                this.messages.error(projectErrorMessage(error));
        }
    }
}
