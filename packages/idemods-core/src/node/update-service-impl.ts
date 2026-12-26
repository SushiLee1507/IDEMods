import { inject, injectable } from '@theia/core/shared/inversify';
import { ModuleHost } from 'idemods-projects';
import { AvailableUpdates, Updater } from 'idemods-toolchain';
import { Result } from '../common/project-protocol.js';
import { UpdatesDto, UpdateService } from '../common/update-protocol.js';
import { ProgressReporter } from './progress-reporter.js';
import { attempt } from './service-result.js';

export const IdeModsUpdater = Symbol('IdeModsUpdater');
export const IdeModsModuleHost = Symbol('IdeModsModuleHost');

@injectable()
export class UpdateServiceImpl extends ProgressReporter implements UpdateService {

    @inject(IdeModsUpdater)
    protected readonly updater!: Updater;

    @inject(IdeModsModuleHost)
    protected readonly host!: ModuleHost;

    protected async available(): Promise<AvailableUpdates> {
        return this.updater.check((await this.host.discover()).modules.map(m => m.manifest));
    }

    check(): Promise<Result<UpdatesDto>> {
        return attempt(async () => {
            const updates = await this.available();
            return {
                ...updates,
                currentVersion: this.updater.currentVersion,
                modules: updates.modules.map(({ id, displayName, version }) => ({ id, displayName, version }))
            };
        });
    }

    installModules(): Promise<Result<void>> {
        return attempt(async () => {
            await this.updater.installModules((await this.available()).modules, this.sendProgress);
            this.host.refresh();
        });
    }

    installIde(): Promise<Result<void>> {
        return attempt(async () => this.updater.launchInstaller(await this.updater.downloadInstaller(this.sendProgress)));
    }
}
