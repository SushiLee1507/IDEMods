import { ContainerModule } from '@theia/core/shared/inversify';
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common/messaging';
import { LocalizationContribution } from '@theia/core/lib/node/i18n/localization-contribution';
import { ToolchainManager } from 'idemods-toolchain';
import { ToolchainClient, TOOLCHAIN_SERVICE_PATH } from '../common/toolchain-protocol.js';
import { IdeModsLocalizationContribution } from './idemods-localization-contribution.js';
import { IdeModsToolchainManager, ToolchainServiceImpl } from './toolchain-service-impl.js';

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
});
