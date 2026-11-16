import { CommonMenus, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { Command, CommandContribution, CommandRegistry, MenuContribution, MenuModelRegistry } from '@theia/core/lib/common';
import { inject, injectable } from '@theia/core/shared/inversify';
import { ToolchainService } from '../common/toolchain-protocol.js';
import { EnvironmentDiagnosticsDialog } from './environment-diagnostics-dialog.js';
import { PrepareEnvironmentDialog } from './prepare-environment-dialog.js';
import { ToolchainClientImpl } from './toolchain-client.js';

export const IdeModsToolchainCommands = {
    DIAGNOSE: Command.toLocalizedCommand({
        id: 'idemods.toolchain.diagnose',
        category: 'IDEMods',
        label: 'Diagnose environment'
    }, 'idemods/toolchain/diagnoseCommand')
};

@injectable()
export class ToolchainFrontendContribution implements FrontendApplicationContribution, CommandContribution, MenuContribution {

    @inject(ToolchainService)
    protected readonly service!: ToolchainService;

    @inject(ToolchainClientImpl)
    protected readonly client!: ToolchainClientImpl;

    /** Primer arranque: si falta el entorno, se prepara sin que el usuario lo pida (RF-01). */
    onDidInitializeLayout(): void {
        // Sin `await`: la descarga puede tardar minutos y no debe frenar el arranque del IDE.
        this.prepareIfNeeded().catch(error => console.error('IDEMods: no se pudo preparar el entorno', error));
    }

    protected async prepareIfNeeded(): Promise<void> {
        const status = await this.service.getStatus();
        if (!status.ready) {
            const dialog = new PrepareEnvironmentDialog(this.service, this.client);
            dialog.open();
            await dialog.run();
        }
    }

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(IdeModsToolchainCommands.DIAGNOSE, {
            execute: async () => {
                const dialog = new EnvironmentDiagnosticsDialog(this.service, this.client);
                dialog.open();
                await dialog.run();
            }
        });
    }

    registerMenus(menus: MenuModelRegistry): void {
        menus.registerMenuAction(CommonMenus.HELP, {
            commandId: IdeModsToolchainCommands.DIAGNOSE.id,
            label: IdeModsToolchainCommands.DIAGNOSE.label,
            order: '0'
        });
    }
}
