import { ContainerModule } from '@theia/core/shared/inversify';
import { bindViewContribution, FrontendApplicationContribution, WidgetFactory } from '@theia/core/lib/browser';
import { GameService, GAME_SERVICE_PATH } from '../common/game-protocol.js';
import { GameFrontendContribution } from './game-frontend-contribution.js';
import { GameDebugger } from './game-debugger.js';
import { GameStateService } from './game-state.js';
import { LogsWidget } from './logs-widget.js';
import { AboutDialog } from '@theia/core/lib/browser/about-dialog';
import { ServiceConnectionProvider } from '@theia/core/lib/browser/messaging/service-connection-provider';
import { CommandContribution, MenuContribution } from '@theia/core/lib/common';
import { GitService, GIT_SERVICE_PATH } from '../common/git-protocol.js';
import { ProjectService, PROJECT_SERVICE_PATH } from '../common/project-protocol.js';
import { ToolchainService, TOOLCHAIN_SERVICE_PATH } from '../common/toolchain-protocol.js';
import { UpdateService, UPDATE_SERVICE_PATH } from '../common/update-protocol.js';
import { FileSystemFrontendContribution } from '@theia/filesystem/lib/browser/filesystem-frontend-contribution';
import { MonacoWorkspace } from '@theia/monaco/lib/browser/monaco-workspace';
import { FileNavigatorContribution } from '@theia/navigator/lib/browser/navigator-contribution';
import { NavigatorPasteContribution, OrderedEditsWorkspace, SafeRenameContribution } from './file-fixes.js';
import { IdeModsAboutDialog } from './idemods-about-dialog.js';
import { IdeModsToolbarWidget } from './idemods-toolbar-widget.js';
import { ProjectFrontendContribution } from './project-frontend-contribution.js';
import { ProjectStateService } from './project-state.js';
import { SharingFrontendContribution } from './sharing-frontend-contribution.js';
import { ToolchainClientImpl } from './toolchain-client.js';
import { ToolchainFrontendContribution } from './toolchain-frontend-contribution.js';

export default new ContainerModule((bind, _unbind, isBound, rebind) => {
    bind(IdeModsAboutDialog).toSelf().inSingletonScope();
    if (isBound(AboutDialog)) {
        rebind(AboutDialog).toService(IdeModsAboutDialog);
    } else {
        bind(AboutDialog).toService(IdeModsAboutDialog);
    }

    rebind(FileSystemFrontendContribution).to(SafeRenameContribution).inSingletonScope();
    rebind(MonacoWorkspace).to(OrderedEditsWorkspace).inSingletonScope();
    rebind(FileNavigatorContribution).to(NavigatorPasteContribution).inSingletonScope();

    bind(ToolchainClientImpl).toSelf().inSingletonScope();
    bind(ToolchainService).toDynamicValue(ctx =>
        ServiceConnectionProvider.createProxy<ToolchainService>(ctx.container, TOOLCHAIN_SERVICE_PATH, ctx.container.get(ToolchainClientImpl))
    ).inSingletonScope();
    bind(ToolchainFrontendContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(ToolchainFrontendContribution);
    bind(CommandContribution).toService(ToolchainFrontendContribution);
    bind(MenuContribution).toService(ToolchainFrontendContribution);

    bind(ProjectService).toDynamicValue(ctx =>
        ServiceConnectionProvider.createProxy<ProjectService>(ctx.container, PROJECT_SERVICE_PATH)
    ).inSingletonScope();
    bind(ProjectStateService).toSelf().inSingletonScope();
    bind(IdeModsToolbarWidget).toSelf().inSingletonScope();
    bind(ProjectFrontendContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(ProjectFrontendContribution);
    bind(CommandContribution).toService(ProjectFrontendContribution);
    bind(MenuContribution).toService(ProjectFrontendContribution);

    bind(GitService).toDynamicValue(ctx =>
        ServiceConnectionProvider.createProxy<GitService>(ctx.container, GIT_SERVICE_PATH, ctx.container.get(ToolchainClientImpl))
    ).inSingletonScope();
    bind(UpdateService).toDynamicValue(ctx =>
        ServiceConnectionProvider.createProxy<UpdateService>(ctx.container, UPDATE_SERVICE_PATH, ctx.container.get(ToolchainClientImpl))
    ).inSingletonScope();
    bind(SharingFrontendContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(SharingFrontendContribution);
    bind(CommandContribution).toService(SharingFrontendContribution);
    bind(MenuContribution).toService(SharingFrontendContribution);

    bind(GameStateService).toSelf().inSingletonScope();
    bind(GameService).toDynamicValue(ctx =>
        ServiceConnectionProvider.createProxy<GameService>(ctx.container, GAME_SERVICE_PATH, ctx.container.get(GameStateService))
    ).inSingletonScope();
    bind(GameDebugger).toSelf().inSingletonScope();
    bind(LogsWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: LogsWidget.ID,
        createWidget: () => ctx.container.get(LogsWidget)
    })).inSingletonScope();
    bindViewContribution(bind, GameFrontendContribution);
    bind(FrontendApplicationContribution).toService(GameFrontendContribution);
});
