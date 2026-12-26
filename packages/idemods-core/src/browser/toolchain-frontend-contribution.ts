import { CommonMenus, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { Command, CommandContribution, CommandRegistry, MenuContribution, MenuModelRegistry } from '@theia/core/lib/common';
import { PreferenceScope, PreferenceService } from '@theia/core/lib/common/preferences';
import { inject, injectable } from '@theia/core/shared/inversify';
import { ToolchainService, ToolchainStatusDto } from '../common/toolchain-protocol.js';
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

const RED_HAT_TELEMETRY = 'redhat.telemetry.enabled';

@injectable()
export class ToolchainFrontendContribution implements FrontendApplicationContribution, CommandContribution, MenuContribution {

    @inject(ToolchainService)
    protected readonly service!: ToolchainService;

    @inject(ToolchainClientImpl)
    protected readonly client!: ToolchainClientImpl;

    @inject(PreferenceService)
    protected readonly preferences!: PreferenceService;

    /** Primer arranque: si falta el entorno, se prepara sin que el usuario lo pida (RF-01). */
    onDidInitializeLayout(): void {
        // Sin `await`: la descarga puede tardar minutos y no debe frenar el arranque del IDE.
        this.declineTelemetry().catch(error => console.warn('IDEMods: no se pudo guardar la preferencia de telemetría', error));
        this.prepareIfNeeded().catch(error => console.error('IDEMods: no se pudo preparar el entorno', error));
    }

    /**
     * El soporte de Java de Red Hat pide permiso (en inglés) para recoger datos de uso
     * mientras el usuario no haya elegido. Se elige que no; se puede cambiar en Preferencias.
     */
    protected async declineTelemetry(): Promise<void> {
        await this.preferences.ready;
        if (this.preferences.inspect(RED_HAT_TELEMETRY)?.globalValue === undefined) {
            await this.preferences.set(RED_HAT_TELEMETRY, false, PreferenceScope.User);
        }
    }

    protected async prepareIfNeeded(): Promise<void> {
        let status = await this.service.getStatus();
        if (!status.ready) {
            const dialog = new PrepareEnvironmentDialog(this.service, this.client);
            dialog.open();
            await dialog.run();
            status = await this.service.getStatus();
        }
        await this.configureJava(status);
    }

    /**
     * El soporte de Java del editor importa los proyectos Gradle con el JDK y la
     * caché de IDEMods, no con lo que haya instalado en el sistema (RNF-07).
     */
    protected async configureJava(status: ToolchainStatusDto): Promise<void> {
        await this.preferences.ready;
        const wanted: Record<string, string | undefined> = {
            'java.import.gradle.java.home': status.javaHome,
            'java.import.gradle.user.home': status.gradleHome
        };
        for (const [key, value] of Object.entries(wanted)) {
            if (value && this.preferences.get(key) !== value) {
                await this.preferences.set(key, value, PreferenceScope.User);
            }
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
