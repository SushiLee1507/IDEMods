import React from '@theia/core/shared/react';
import { ReactDialog } from '@theia/core/lib/browser/dialogs/react-dialog';
import { nls } from '@theia/core/lib/common/nls';
import { DiagnosticReportDto, ToolchainErrorDto, ToolchainProgressDto, ToolchainService } from '../common/toolchain-protocol.js';
import { ToolchainClientImpl } from './toolchain-client.js';
import { errorMessage, issueMessage, phaseMessage, toolchainLabel } from './toolchain-messages.js';

type State = 'checking' | 'report' | 'repairing';

/** Diagnóstico del entorno con reparación en un clic (RF-13). */
export class EnvironmentDiagnosticsDialog extends ReactDialog<void> {
    protected state: State = 'checking';
    protected report: DiagnosticReportDto | undefined;
    protected error: ToolchainErrorDto | undefined;
    protected progress: ToolchainProgressDto | undefined;
    protected readonly repairButton: HTMLButtonElement;

    constructor(protected readonly service: ToolchainService, client: ToolchainClientImpl) {
        super({ title: nls.localize('idemods/toolchain/diagnoseTitle', 'Environment diagnostics'), maxWidth: 560 });
        this.toDispose.push(client.onDidProgress(event => {
            this.progress = event;
            this.update();
        }));
        this.appendCloseButton(nls.localize('idemods/toolchain/close', 'Close'));
        this.repairButton = this.appendAcceptButton(nls.localize('idemods/toolchain/repair', 'Repair'));
    }

    get value(): void {
        return undefined;
    }

    async run(): Promise<void> {
        this.state = 'checking';
        this.refresh();
        this.report = await this.service.diagnose();
        this.state = 'report';
        this.refresh();
    }

    protected override async accept(): Promise<void> {
        if (this.state !== 'report' || this.report?.ok) {
            return;
        }
        this.state = 'repairing';
        this.error = undefined;
        this.progress = undefined;
        this.refresh();
        const result = await this.service.repair();
        if (result.ok) {
            this.report = result.report;
        } else {
            this.error = result.error;
        }
        this.state = 'report';
        this.refresh();
    }

    protected refresh(): void {
        this.repairButton.disabled = this.state !== 'report' || !!this.report?.ok;
        this.update();
    }

    protected render(): React.ReactNode {
        if (this.state === 'checking') {
            return <p>{nls.localize('idemods/toolchain/checking', 'Checking the environment…')}</p>;
        }
        if (this.state === 'repairing') {
            return <div>
                <p>{phaseMessage(this.progress)}</p>
                <progress style={{ width: '100%' }} max={this.progress?.total} value={this.progress?.total ? this.progress.received : undefined} />
            </div>;
        }
        const report = this.report;
        return <div className='idemods-diagnostics'>
            {this.error && <p style={{ color: 'var(--theia-errorForeground)' }}>{errorMessage(this.error.code)}</p>}
            {report?.ok
                ? <p>{nls.localize('idemods/toolchain/allGood', 'Everything is in order.')}</p>
                : <>
                    <p>{nls.localize('idemods/toolchain/problemsFound', 'These problems were found. Press Repair to fix them automatically.')}</p>
                    <ul>{report?.issues.map((issue, i) => <li key={i}>{issueMessage(issue)}</li>)}</ul>
                </>}
            {!!report?.jdks.length && <p style={{ opacity: 0.7, fontSize: 'var(--theia-ui-font-size0)' }}>
                {nls.localize('idemods/toolchain/installed', 'Installed: {0}',
                    report.jdks.map(jdk => `${toolchainLabel(jdk.id)} (${jdk.version})`).join(', '))}
            </p>}
        </div>;
    }
}
