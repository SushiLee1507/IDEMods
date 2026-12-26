import { ApplicationShell, CommonMenus, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { WindowService } from '@theia/core/lib/browser/window/window-service';
import { Command, CommandContribution, CommandRegistry, MenuContribution, MenuModelRegistry } from '@theia/core/lib/common';
import { MessageService } from '@theia/core/lib/common/message-service';
import { nls } from '@theia/core/lib/common/nls';
import { PreferenceScope, PreferenceService } from '@theia/core/lib/common/preferences';
import { inject, injectable } from '@theia/core/shared/inversify';
import { GitService } from '../common/git-protocol.js';
import { UpdateService } from '../common/update-protocol.js';
import { GitHubDialog } from './github-dialog.js';
import { ProjectStateService } from './project-state.js';
import { ToolchainClientImpl } from './toolchain-client.js';
import { UpdateDialog } from './update-dialog.js';

export const IdeModsSharingCommands = {
    GITHUB: Command.toLocalizedCommand({ id: 'idemods.github.publish', category: 'IDEMods', label: 'Publish on GitHub…' }, 'idemods/command/github'),
    UPDATES: Command.toLocalizedCommand({ id: 'idemods.updates.check', category: 'IDEMods', label: 'Check for updates…' }, 'idemods/command/updates')
};

/** Se espera un poco para no competir con el arranque del editor. */
const UPDATE_CHECK_DELAY_MS = 15_000;

/** Subir el mod a GitHub (RF-15) y actualizar IDEMods (RF-16). */
@injectable()
export class SharingFrontendContribution implements FrontendApplicationContribution, CommandContribution, MenuContribution {

    @inject(GitService) protected readonly git!: GitService;
    @inject(UpdateService) protected readonly updates!: UpdateService;
    @inject(ToolchainClientImpl) protected readonly progress!: ToolchainClientImpl;
    @inject(ProjectStateService) protected readonly state!: ProjectStateService;
    @inject(ApplicationShell) protected readonly shell!: ApplicationShell;
    @inject(WindowService) protected readonly windows!: WindowService;
    @inject(MessageService) protected readonly messages!: MessageService;
    @inject(PreferenceService) protected readonly preferences!: PreferenceService;

    onDidInitializeLayout(): void {
        this.configureGit().catch(error => console.error('IDEMods: no se pudo configurar Git', error));
        setTimeout(() => this.announceUpdates().catch(error => console.warn('IDEMods: no se pudieron buscar actualizaciones', error)), UPDATE_CHECK_DELAY_MS);
    }

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(IdeModsSharingCommands.GITHUB, {
            execute: () => this.publish(),
            isEnabled: () => !!this.state.project
        });
        registry.registerCommand(IdeModsSharingCommands.UPDATES, { execute: () => this.update() });
    }

    registerMenus(menus: MenuModelRegistry): void {
        menus.registerMenuAction([...CommonMenus.FILE, '0_idemods'], {
            commandId: IdeModsSharingCommands.GITHUB.id, label: IdeModsSharingCommands.GITHUB.label, order: '3'
        });
        menus.registerMenuAction(CommonMenus.HELP, {
            commandId: IdeModsSharingCommands.UPDATES.id, label: IdeModsSharingCommands.UPDATES.label, order: '1'
        });
    }

    protected readonly openLink = (url: string): void => {
        this.windows.openNewWindow(url, { external: true });
    };

    async publish(): Promise<void> {
        const project = this.state.project;
        if (!project) {
            return;
        }
        const dialog = new GitHubDialog(this.git, this.progress, project, this.openLink, () => this.shell.saveAll());
        const opened = dialog.open();
        dialog.load();
        const url = await opened;
        await this.configureGit();
        if (url) {
            const view = nls.localize('idemods/github/view', 'View on GitHub');
            const action = await this.messages.info(nls.localize('idemods/github/done', '{0} is on GitHub.', project.name), view);
            if (action === view) {
                this.openLink(url);
            }
        }
    }

    /** El panel de control de código usa el Git que instaló IDEMods, si el PC no tenía. */
    protected async configureGit(): Promise<void> {
        const managed = await this.git.managedGit();
        await this.preferences.ready;
        if (managed && this.preferences.get('git.path') !== managed) {
            await this.preferences.set('git.path', managed, PreferenceScope.User);
        }
    }

    async update(): Promise<void> {
        const dialog = new UpdateDialog(this.updates, this.progress, () => this.shell.saveAll());
        const opened = dialog.open();
        dialog.load();
        if (await opened) {
            window.close();
        }
    }

    /** Al arrancar solo se avisa si hay algo nuevo; sin conexión no se molesta. */
    protected async announceUpdates(): Promise<void> {
        const result = await this.updates.check();
        if (!result.ok || (!result.value.ide && !result.value.modules.length)) {
            return;
        }
        const show = nls.localize('idemods/updates/show', 'View update');
        const action = await this.messages.info(result.value.ide
            ? nls.localize('idemods/updates/ideAvailable', 'IDEMods {0} is available.', result.value.ide.version)
            : nls.localize('idemods/updates/modulesAvailable', 'There are updates for the IDEMods modules.'), show);
        if (action === show) {
            await this.update();
        }
    }
}
