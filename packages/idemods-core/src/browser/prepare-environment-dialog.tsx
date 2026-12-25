import React from '@theia/core/shared/react';
import { nls } from '@theia/core/lib/common/nls';
import { ToolchainErrorDto, ToolchainProgressDto, ToolchainService } from '../common/toolchain-protocol.js';
import { IdeModsDialog } from './idemods-dialog.js';
import { ToolchainClientImpl } from './toolchain-client.js';
import { errorMessage, phaseMessage, toolchainLabel } from './toolchain-messages.js';

type State = 'running' | 'failed' | 'done';

/** Pantalla de primer arranque: descarga lo necesario sin preguntas técnicas (CU-01, paso 2). */
export class PrepareEnvironmentDialog extends IdeModsDialog<boolean> {
    protected state: State = 'running';
    protected progress: ToolchainProgressDto | undefined;
    protected error: ToolchainErrorDto | undefined;
    protected readyJava: string | undefined;
    protected readonly mainButton: HTMLButtonElement;

    constructor(protected readonly service: ToolchainService, client: ToolchainClientImpl) {
        super({ title: nls.localize('idemods/toolchain/prepareTitle', 'Preparing your environment'), maxWidth: 520 });
        this.toDispose.push(client.onDidProgress(event => {
            this.progress = event;
            this.update();
        }));
        this.appendCloseButton(nls.localize('idemods/toolchain/later', 'Later'));
        this.mainButton = this.appendAcceptButton(nls.localize('idemods/toolchain/retry', 'Retry'));
    }

    get value(): boolean {
        return this.state === 'done';
    }

    async run(): Promise<void> {
        this.state = 'running';
        this.error = undefined;
        this.progress = undefined;
        this.refreshButton();
        const result = await this.service.prepare();
        if (result.ok) {
            this.state = 'done';
            this.readyJava = result.status.jdk ? `${toolchainLabel(result.status.jdk.id)} (${result.status.jdk.version})` : undefined;
        } else {
            this.state = 'failed';
            this.error = result.error;
        }
        this.refreshButton();
    }

    protected override async accept(): Promise<void> {
        if (this.state === 'failed') {
            await this.run();
        } else if (this.state === 'done') {
            await super.accept();
        }
    }

    protected canAccept(): boolean {
        return this.state !== 'running';
    }

    protected refreshButton(): void {
        // Mientras trabaja no hay nada que reintentar.
        this.mainButton.style.display = this.state === 'running' ? 'none' : '';
        this.mainButton.textContent = this.state === 'done'
            ? nls.localize('idemods/toolchain/start', 'Start')
            : nls.localize('idemods/toolchain/retry', 'Retry');
        this.update();
    }

    protected render(): React.ReactNode {
        const { received, total } = this.progress ?? {};
        return <div className='idemods-prepare'>
            <p>{nls.localize('idemods/toolchain/prepareIntro',
                'IDEMods is downloading the tools it needs to build mods. This only happens once.')}</p>

            {this.state === 'running' && <>
                <p>{phaseMessage(this.progress)}</p>
                {this.progress?.phase === 'downloading' && total
                    ? <progress style={{ width: '100%' }} max={total} value={received ?? 0} />
                    : <progress style={{ width: '100%' }} />}
            </>}

            {this.state === 'done' && <p>
                {nls.localize('idemods/toolchain/ready', 'All set! {0} is installed and verified.', this.readyJava ?? 'Java')}
            </p>}

            {this.state === 'failed' && this.error && <>
                <p style={{ color: 'var(--theia-errorForeground)' }}>{errorMessage(this.error.code)}</p>
                <p style={{ opacity: 0.7, fontSize: 'var(--theia-ui-font-size0)' }}>{this.error.message}</p>
            </>}

            <p style={{ opacity: 0.7, fontSize: 'var(--theia-ui-font-size0)' }}>
                {nls.localize('idemods/toolchain/isolationNote',
                    'Nothing on your system is changed: Java is installed only for IDEMods.')}
            </p>
        </div>;
    }
}
