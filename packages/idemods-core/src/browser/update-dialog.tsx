import React from '@theia/core/shared/react';
import { nls } from '@theia/core/lib/common/nls';
import { ServiceError } from '../common/project-protocol.js';
import { ToolchainProgressDto } from '../common/toolchain-protocol.js';
import { UpdatesDto, UpdateService } from '../common/update-protocol.js';
import { IdeModsDialog } from './idemods-dialog.js';
import { projectErrorMessage } from './project-messages.js';
import { ToolchainClientImpl } from './toolchain-client.js';
import { phaseMessage } from './toolchain-messages.js';

/** Actualizar IDEMods o sus módulos (RF-16). Devuelve `true` si hay que cerrar para instalar. */
export class UpdateDialog extends IdeModsDialog<boolean> {
    protected updates: UpdatesDto | undefined;
    protected progress: ToolchainProgressDto | undefined;
    protected working = false;
    protected modulesDone = false;
    protected closing = false;
    protected error: ServiceError | undefined;
    protected readonly submitButton: HTMLButtonElement;

    constructor(protected readonly service: UpdateService, client: ToolchainClientImpl, protected readonly saveAll: () => Promise<void>) {
        super({ title: nls.localize('idemods/updates/title', 'Updates'), maxWidth: 520 });
        this.toDispose.push(client.onDidProgress(event => {
            this.progress = event;
            this.update();
        }));
        this.appendCloseButton(nls.localize('idemods/toolchain/close', 'Close'));
        this.submitButton = this.appendAcceptButton('');
        this.refresh();
    }

    get value(): boolean {
        return this.closing;
    }

    async load(): Promise<void> {
        const result = await this.service.check();
        if (result.ok) {
            this.updates = result.value;
        } else {
            this.error = result.error;
        }
        this.refresh();
    }

    protected canAccept(): boolean {
        return !this.working && !this.modulesDone && !!(this.updates?.ide || this.updates?.modules.length);
    }

    protected refresh(): void {
        this.submitButton.style.display = this.canAccept() ? '' : 'none';
        // Una versión nueva del IDE ya trae sus módulos al día.
        this.submitButton.textContent = this.updates?.ide
            ? nls.localize('idemods/updates/installIde', 'Update and restart')
            : nls.localize('idemods/updates/installModules', 'Update modules');
        this.update();
    }

    protected override async accept(): Promise<void> {
        if (!this.canAccept()) {
            return;
        }
        const ide = !!this.updates?.ide;
        this.working = true;
        this.error = undefined;
        this.progress = undefined;
        this.refresh();
        if (ide) {
            await this.saveAll();
        }
        const result = ide ? await this.service.installIde() : await this.service.installModules();
        this.working = false;
        if (!result.ok) {
            this.error = result.error;
        } else if (ide) {
            this.closing = true;
            await super.accept();
            return;
        } else {
            this.modulesDone = true;
        }
        this.refresh();
    }

    protected render(): React.ReactNode {
        return <div style={{ minWidth: 420 }}>
            {!this.updates && !this.error && <p>{nls.localize('idemods/updates/checking', 'Looking for new versions…')}</p>}
            {this.updates && this.renderUpdates(this.updates)}
            {this.working && <>
                <p>{this.progress && phaseMessage(this.progress)}</p>
                <progress style={{ width: '100%' }} max={this.progress?.total} value={this.progress?.total ? this.progress.received ?? 0 : undefined} />
            </>}
            {this.error && <p role='alert' style={{ color: 'var(--theia-errorForeground)' }}>{projectErrorMessage(this.error)}</p>}
        </div>;
    }

    protected renderUpdates({ ide, modules, currentVersion, nothingPublished }: UpdatesDto): React.ReactNode {
        if (this.modulesDone) {
            return <p>{nls.localize('idemods/updates/modulesDone', 'The modules are up to date. You can already use them.')}</p>;
        }
        if (ide) {
            return <>
                <p>{nls.localize('idemods/updates/ide', 'IDEMods {0} is available (you have {1}).', ide.version, currentVersion)}</p>
                {ide.notes && <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 220, overflow: 'auto', fontFamily: 'inherit' }}>{ide.notes}</pre>}
                <p style={{ opacity: 0.7 }}>{nls.localize('idemods/updates/ideHint',
                    'Your files are saved, IDEMods closes and opens again when it finishes. Your mods and settings are not touched.')}</p>
            </>;
        }
        if (modules.length) {
            return <>
                <p>{nls.localize('idemods/updates/modules', 'There are new versions of these modules:')}</p>
                <ul>{modules.map(m => <li key={m.id}>{m.displayName} {m.version}</li>)}</ul>
            </>;
        }
        return <p>{nothingPublished
            ? nls.localize('idemods/updates/nothingPublished', 'You have IDEMods {0}. No updates have been published yet.', currentVersion)
            : nls.localize('idemods/updates/upToDate', 'You have the latest version of IDEMods ({0}).', currentVersion)}</p>;
    }
}
