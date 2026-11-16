import path from 'node:path';
import { ContainerModule } from '@theia/core/shared/inversify';
import { ApplicationPackage } from '@theia/core/shared/@theia/application-package';
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common/messaging';
import { LocalizationContribution } from '@theia/core/lib/node/i18n/localization-contribution';
import { createModuleContextFactory, ModuleHost, ProjectManager } from 'idemods-projects';
import { defaultHome, ToolchainManager } from 'idemods-toolchain';
import { PROJECT_SERVICE_PATH } from '../common/project-protocol.js';
import { ToolchainClient, TOOLCHAIN_SERVICE_PATH } from '../common/toolchain-protocol.js';
import { IdeModsLocalizationContribution } from './idemods-localization-contribution.js';
import { IdeModsProjectManager, ProjectServiceImpl } from './project-service-impl.js';
import { IdeModsToolchainManager, ToolchainServiceImpl } from './toolchain-service-impl.js';

/**
 * Carpetas de módulos por prioridad:
 * 1. IDEMODS_MODULES_PATH (desarrollo de módulos),
 * 2. %LOCALAPPDATA%\IDEMods\modules (módulos instalados o actualizados),
 * 3. los incluidos con la app (en desarrollo, `modules/` del repositorio).
 */
function moduleSearchPaths(projectPath: string): string[] {
    const extra = (process.env.IDEMODS_MODULES_PATH ?? '').split(path.delimiter).filter(Boolean);
    return [
        ...extra,
        path.join(defaultHome(), 'modules'),
        path.join(projectPath, 'modules'),
        path.resolve(projectPath, '..', '..', 'modules')
    ];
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

    bind(IdeModsProjectManager).toDynamicValue(ctx => {
        const { projectPath } = ctx.container.get(ApplicationPackage);
        const host = new ModuleHost({ searchPaths: moduleSearchPaths(projectPath), createContext: createModuleContextFactory() });
        host.discover().then(({ problems }) => problems.forEach(p => console.warn(`IDEMods: módulo ignorado en ${p.dir}: ${p.message}`)));
        return new ProjectManager({ host });
    }).inSingletonScope();
    bind(ProjectServiceImpl).toSelf().inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(PROJECT_SERVICE_PATH, () => ctx.container.get(ProjectServiceImpl))
    ).inSingletonScope();
});
