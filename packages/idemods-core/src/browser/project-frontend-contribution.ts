import { BoxLayout } from '@theia/core/shared/@lumino/widgets';
import { ClipboardService } from '@theia/core/lib/browser/clipboard-service';
import { ApplicationShell, CommonMenus, FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { WindowService } from '@theia/core/lib/browser/window/window-service';
import { CommandContribution, CommandRegistry, CommandService } from '@theia/core/lib/common/command';
import { MenuContribution, MenuModelRegistry } from '@theia/core/lib/common/menu';
import { MessageService } from '@theia/core/lib/common/message-service';
import { nls } from '@theia/core/lib/common/nls';
import { PreferenceScope, PreferenceService } from '@theia/core/lib/common/preferences';
import { QuickInputService, QuickPickItem } from '@theia/core/lib/common/quick-pick-service';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { FileDialogService } from '@theia/filesystem/lib/browser/file-dialog/file-dialog-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { WORKSPACE_TRUST_TRUSTED_FOLDERS } from '@theia/workspace/lib/common/workspace-trust-preferences';
import { ProjectInfoDto, ProjectService } from '../common/project-protocol.js';
import { ChangePlanDialog } from './change-plan-dialog.js';
import { IdeModsToolbarWidget } from './idemods-toolbar-widget.js';
import { LibrariesDialog } from './libraries-dialog.js';
import { NewModDialog } from './new-mod-dialog.js';
import { ManualStepsDialog, QuickAccessDialog } from './quick-access-dialog.js';
import { IdeModsGameCommands, IdeModsProjectCommands } from './project-commands.js';
import { projectErrorMessage } from './project-messages.js';
import { ProjectStateService } from './project-state.js';

const SHOW_UNSTABLE = '__idemods_show_unstable__';

@injectable()
export class ProjectFrontendContribution implements FrontendApplicationContribution, CommandContribution, MenuContribution {

    @inject(ProjectService) protected readonly service!: ProjectService;
    @inject(ProjectStateService) protected readonly state!: ProjectStateService;
    @inject(FileDialogService) protected readonly fileDialog!: FileDialogService;
    @inject(WorkspaceService) protected readonly workspace!: WorkspaceService;
    @inject(QuickInputService) protected readonly quickInput!: QuickInputService;
    @inject(MessageService) protected readonly messages!: MessageService;
    @inject(IdeModsToolbarWidget) protected readonly toolbar!: IdeModsToolbarWidget;

    @inject(PreferenceService) protected readonly preferences!: PreferenceService;
    @inject(ApplicationShell) protected readonly shell!: ApplicationShell;
    @inject(EditorManager) protected readonly editors!: EditorManager;
    @inject(ClipboardService) protected readonly clipboard!: ClipboardService;
    @inject(WindowService) protected readonly windows!: WindowService;
    @inject(CommandService) protected readonly commands!: CommandService;

    onStart(app: FrontendApplication): void {
        // Fila propia bajo el menú: dentro del área 'top' desplazaría el menú y taparía el título.
        BoxLayout.setStretch(this.toolbar, 0);
        (app.shell.layout as BoxLayout).insertWidget(1, this.toolbar);
    }

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(IdeModsProjectCommands.NEW_MOD, { execute: () => this.newMod() });
        registry.registerCommand(IdeModsProjectCommands.CHANGE_VERSION, {
            execute: () => this.changeVersion(),
            isEnabled: () => !!this.state.project
        });
        registry.registerCommand(IdeModsProjectCommands.QUICK_ACCESS, {
            execute: () => this.quickAccess(),
            isEnabled: () => !!this.state.project
        });
        registry.registerCommand(IdeModsProjectCommands.LIBRARIES, {
            execute: () => this.libraries(),
            isEnabled: () => !!this.state.project
        });
        registry.registerCommand(IdeModsProjectCommands.CHANGE_LOADER, {
            execute: () => this.changeLoader(),
            isEnabled: () => !!this.state.project
        });
    }

    registerMenus(menus: MenuModelRegistry): void {
        menus.registerMenuAction([...CommonMenus.FILE, '0_idemods'], {
            commandId: IdeModsProjectCommands.NEW_MOD.id,
            label: IdeModsProjectCommands.NEW_MOD.label,
            order: '0'
        });
        menus.registerMenuAction([...CommonMenus.FILE, '0_idemods'], {
            commandId: IdeModsProjectCommands.QUICK_ACCESS.id,
            label: IdeModsProjectCommands.QUICK_ACCESS.label,
            order: '1'
        });
        menus.registerMenuAction([...CommonMenus.FILE, '0_idemods'], {
            commandId: IdeModsProjectCommands.LIBRARIES.id,
            label: IdeModsProjectCommands.LIBRARIES.label,
            order: '2'
        });
    }

    async libraries(): Promise<void> {
        const project = this.state.project;
        if (!project) {
            return;
        }
        const dialog = new LibrariesDialog(this.service, project, url => this.windows.openNewWindow(url, { external: true }));
        const opened = dialog.open();
        dialog.load();
        if (await opened) {
            this.messages.info(nls.localize('idemods/libraries/done', 'The libraries of {0} were updated. They are downloaded the next time you run it.', project.name));
        }
    }

    /** CU-03: elige una plantilla, le pone nombre y abre el código creado. */
    async quickAccess(): Promise<void> {
        const project = this.state.project;
        if (!project) {
            return;
        }
        const templates = await this.service.listTemplates(project.uri);
        if (!templates.ok || !templates.value.length) {
            this.messages.warn(projectErrorMessage(templates.ok ? { code: 'TEMPLATES_UNAVAILABLE', message: '' } : templates.error));
            return;
        }
        const created = await new QuickAccessDialog(this.service, project, templates.value, () => this.shell.saveAll()).open();
        if (!created) {
            return;
        }
        const editor = (await this.editors.open(new URI(created.openUri))).editor;
        // Directo a la clase: los imports del principio no le dicen nada a quien empieza.
        const lines = editor.document.getText().split('\n');
        const line = Math.max(0, lines.findIndex(text => text.startsWith('public class ')));
        editor.cursor = { line, character: 0 };
        editor.revealPosition({ line, character: 0 }, { vertical: 'center' });
        if (created.manualSteps.length) {
            await new ManualStepsDialog(created.manualSteps, this.clipboard).open();
            return;
        }
        const run = nls.localize('idemods/toolbar/run', 'Run');
        const action = await this.messages.info(nls.localize('idemods/quickAccess/created',
            '{0} is ready ({1} new files). Press Run to see it in the creative menu.', created.name, created.fileCount), run);
        if (action === run) {
            this.commands.executeCommand(IdeModsGameCommands.RUN.id);
        }
    }

    async newMod(): Promise<void> {
        const dialog = new NewModDialog(this.service, this.fileDialog);
        const opened = dialog.open();
        dialog.load();
        const project = await opened;
        if (project) {
            this.messages.info(nls.localize('idemods/project/created', '{0} was created. Opening the project…', project.name));
            await this.trustFolder(project.uri);
            this.workspace.open(new URI(project.uri), { preserveWindow: true });
        }
    }

    /** El mod lo acaba de crear el usuario: preguntarle si confía en su autor solo confunde. */
    protected async trustFolder(uri: string): Promise<void> {
        const folders = this.preferences.get<string[]>(WORKSPACE_TRUST_TRUSTED_FOLDERS, []);
        if (!folders.includes(uri)) {
            await this.preferences.set(WORKSPACE_TRUST_TRUSTED_FOLDERS, [...folders, uri], PreferenceScope.User);
        }
    }

    async changeVersion(): Promise<void> {
        const project = this.state.project;
        if (!project) {
            return;
        }
        const version = await this.pickVersion(project, false);
        if (version && version !== project.dependencies.minecraft) {
            await this.applyChange(project, project.loader, version);
        }
    }

    async changeLoader(): Promise<void> {
        const project = this.state.project;
        if (!project) {
            return;
        }
        const loaders = await this.service.listLoaders();
        if (!loaders.ok) {
            this.messages.error(projectErrorMessage(loaders.error));
            return;
        }
        const current = nls.localize('idemods/project/current', 'current');
        const picked = await this.quickInput.showQuickPick(
            loaders.value.map(l => ({ id: l.id, label: l.displayName, description: l.id === project.loader ? current : undefined })),
            { placeholder: nls.localize('idemods/project/pickLoader', 'Choose the loader for this project') });
        if (picked?.id && picked.id !== project.loader) {
            await this.applyChange(project, picked.id, project.dependencies.minecraft);
        }
    }

    protected async pickVersion(project: ProjectInfoDto, includeUnstable: boolean): Promise<string | undefined> {
        const versions = await this.service.listGameVersions(project.loader, includeUnstable);
        if (!versions.ok) {
            this.messages.error(projectErrorMessage(versions.error));
            return undefined;
        }
        const current = nls.localize('idemods/project/current', 'current');
        const items: QuickPickItem[] = versions.value.map(v => ({
            id: v.id,
            label: v.id,
            description: v.id === project.dependencies.minecraft ? current : (v.stable ? undefined : nls.localize('idemods/project/unstable', 'test version'))
        }));
        if (!includeUnstable) {
            items.push({ id: SHOW_UNSTABLE, label: `$(eye) ${nls.localize('idemods/newMod/showUnstable', 'Show snapshots and test versions')}` });
        }
        const picked = await this.quickInput.showQuickPick(items, {
            placeholder: nls.localize('idemods/project/pickVersion', 'Choose the Minecraft version (now {0})', project.dependencies.minecraft)
        });
        if (picked?.id === SHOW_UNSTABLE) {
            return this.pickVersion(project, true);
        }
        return picked?.id;
    }

    /** CU-02: muestra lo que cambia, pide confirmación y reconfigura el proyecto. */
    protected async applyChange(project: ProjectInfoDto, loader: string, version: string): Promise<void> {
        const plan = await this.service.planChange(project.uri, loader, version);
        if (!plan.ok) {
            this.messages.error(projectErrorMessage(plan.error));
            return;
        }
        const confirmed = await new ChangePlanDialog(plan.value).open();
        if (!confirmed) {
            return;
        }
        const progress = await this.messages.showProgress({ text: nls.localize('idemods/project/applying', 'Updating the project…') });
        try {
            const result = await this.service.applyChange(project.uri, loader, version);
            if (result.ok) {
                this.state.update(result.value);
                this.messages.info(nls.localize('idemods/project/updated', 'The project now uses Minecraft {0}.', result.value.dependencies.minecraft));
            } else {
                this.messages.error(projectErrorMessage(result.error));
            }
        } finally {
            progress.cancel();
        }
    }
}
