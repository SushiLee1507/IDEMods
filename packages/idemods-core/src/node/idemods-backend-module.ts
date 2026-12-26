import path from 'node:path';
import { ContainerModule } from '@theia/core/shared/inversify';
import { ApplicationPackage } from '@theia/core/shared/@theia/application-package';
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common/messaging';
import { LocalizationContribution } from '@theia/core/lib/node/i18n/localization-contribution';
import { createModuleContextFactory, ModuleHost, ProjectManager } from 'idemods-projects';
import { defaultHome, GitManager, ToolchainManager, Updater } from 'idemods-toolchain';
import { BackendApplicationContribution } from '@theia/core/lib/node/backend-application';
import { GameClient, GAME_SERVICE_PATH } from '../common/game-protocol.js';
import { GIT_SERVICE_PATH } from '../common/git-protocol.js';
import { PROJECT_SERVICE_PATH } from '../common/project-protocol.js';
import { UPDATE_SERVICE_PATH } from '../common/update-protocol.js';
import { GameManager } from './game-manager.js';
import { GameServiceImpl } from './game-service-impl.js';
import { GitServiceImpl, IdeModsGitManager } from './git-service-impl.js';
import { ToolchainClient, TOOLCHAIN_SERVICE_PATH } from '../common/toolchain-protocol.js';
import { IdeModsLocalizationContribution } from './idemods-localization-contribution.js';
import { IdeModsProjectManager, ProjectServiceImpl } from './project-service-impl.js';
import { IdeModsToolchainManager, ToolchainServiceImpl } from './toolchain-service-impl.js';
import { IdeModsModuleHost, IdeModsUpdater, UpdateServiceImpl } from './update-service-impl.js';

/** Repositorio donde se publican las versiones del IDE y de los módulos (RF-16). */
const REPOSITORY = 'SushiLee1507/IDEMods';

/**
 * Carpetas de módulos: los de IDEMODS_MODULES_PATH (desarrollo de módulos) ganan siempre;
 * entre los demás, la versión más nueva:
 * - %LOCALAPPDATA%\IDEMods\modules (módulos instalados o actualizados),
 * - los incluidos con la app (en desarrollo, `modules/` del repositorio; instalada, los
 *   que indica scripts/main.mjs).
 */
function moduleFolders(projectPath: string): { overridePaths: string[]; searchPaths: string[] } {
    return {
        overridePaths: (process.env.IDEMODS_MODULES_PATH ?? '').split(path.delimiter).filter(Boolean).map(dir => path.resolve(dir)),
        searchPaths: [
            path.join(defaultHome(), 'modules'),
            process.env.IDEMODS_BUNDLED_MODULES ?? path.resolve(projectPath, '..', '..', 'modules')
        ]
    };
}

export default new ContainerModule(bind => {
    bind(IdeModsLocalizationContribution).toSelf().inSingletonScope();
    bind(LocalizationContribution).toService(IdeModsLocalizationContribution);

    bind(IdeModsToolchainManager).toDynamicValue(() => new ToolchainManager()).inSingletonScope();
    bind(ToolchainServiceImpl).toSelf();
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler<ToolchainClient>(TOOLCHAIN_SERVICE_PATH, client => {
        const server = ctx.container.get(ToolchainServiceImpl);
        server.setClient(client);
        client.onDidCloseConnection(() => server.dispose());
        return server;
    })).inSingletonScope();

    bind(IdeModsModuleHost).toDynamicValue(ctx => {
        const { projectPath } = ctx.container.get(ApplicationPackage);
        const host = new ModuleHost({ ...moduleFolders(projectPath), createContext: createModuleContextFactory() });
        host.discover().then(({ problems }) => problems.forEach(p => console.warn(`IDEMods: módulo ignorado en ${p.dir}: ${p.message}`)));
        return host;
    }).inSingletonScope();
    bind(IdeModsProjectManager).toDynamicValue(ctx => new ProjectManager({ host: ctx.container.get(IdeModsModuleHost) })).inSingletonScope();
    bind(ProjectServiceImpl).toSelf().inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(PROJECT_SERVICE_PATH, () => ctx.container.get(ProjectServiceImpl))
    ).inSingletonScope();

    bind(IdeModsGitManager).toDynamicValue(ctx =>
        new GitManager({ paths: ctx.container.get<ToolchainManager>(IdeModsToolchainManager).paths })
    ).inSingletonScope();
    bind(GitServiceImpl).toSelf();
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler<ToolchainClient>(GIT_SERVICE_PATH, client => {
        const server = ctx.container.get(GitServiceImpl);
        server.setClient(client);
        client.onDidCloseConnection(() => server.dispose());
        return server;
    })).inSingletonScope();

    bind(IdeModsUpdater).toDynamicValue(ctx => new Updater({
        paths: ctx.container.get<ToolchainManager>(IdeModsToolchainManager).paths,
        repository: REPOSITORY,
        currentVersion: ctx.container.get(ApplicationPackage).pck.version ?? '0.0.0'
    })).inSingletonScope();
    bind(UpdateServiceImpl).toSelf();
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler<ToolchainClient>(UPDATE_SERVICE_PATH, client => {
        const server = ctx.container.get(UpdateServiceImpl);
        server.setClient(client);
        client.onDidCloseConnection(() => server.dispose());
        return server;
    })).inSingletonScope();

    bind(GameManager).toSelf().inSingletonScope();
    bind(BackendApplicationContribution).toService(GameManager);
    bind(GameServiceImpl).toSelf();
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler<GameClient>(GAME_SERVICE_PATH, client => {
        const server = ctx.container.get(GameServiceImpl);
        server.setClient(client);
        client.onDidCloseConnection(() => server.dispose());
        return server;
    })).inSingletonScope();
});
