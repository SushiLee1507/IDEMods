import React from '@theia/core/shared/react';
import { nls } from '@theia/core/lib/common/nls';
import { ChangePlanDto } from '../common/project-protocol.js';
import { IdeModsDialog } from './idemods-dialog.js';
import { changeLine, localized } from './project-messages.js';

/**
 * Muestra qué dependencias cambian y los posibles problemas de código antes de
 * aplicar un cambio de versión (RF-04, CU-02 paso 2).
 */
export class ChangePlanDialog extends IdeModsDialog<boolean> {
    protected confirmed = false;

    constructor(protected readonly plan: ChangePlanDto) {
        super({
            title: nls.localize('idemods/changePlan/title', 'Change to Minecraft {0}', plan.next.minecraft),
            maxWidth: 560
        });
        this.appendCloseButton(nls.localize('idemods/newMod/cancel', 'Cancel'));
        this.appendAcceptButton(nls.localize('idemods/changePlan/apply', 'Apply changes'));
    }

    get value(): boolean {
        return this.confirmed;
    }

    protected canAccept(): boolean {
        return this.plan.changes.length > 0;
    }

    protected override async accept(): Promise<void> {
        this.confirmed = true;
        await super.accept();
    }

    protected render(): React.ReactNode {
        const { changes, warnings } = this.plan;
        if (!changes.length) {
            return <p>{nls.localize('idemods/changePlan/noChanges', 'The project already uses these versions; there is nothing to change.')}</p>;
        }
        return <div>
            <p>{nls.localize('idemods/changePlan/intro', 'These parts of the project will change:')}</p>
            <ul>{changes.map(c => <li key={c.id}>{changeLine(c)}</li>)}</ul>
            {warnings.length > 0 && <>
                <p style={{ color: 'var(--theia-editorWarning-foreground)' }}>
                    {nls.localize('idemods/changePlan/warnings', 'Keep in mind:')}
                </p>
                <ul>{warnings.map((w, i) => <li key={i}>{localized(w)}</li>)}</ul>
            </>}
            <p style={{ opacity: 0.7, fontSize: 'var(--theia-ui-font-size0)' }}>
                {nls.localize('idemods/changePlan/codeSafe', 'Your Java code is not modified; only the project configuration files.')}
            </p>
        </div>;
    }
}
