import React from '@theia/core/shared/react';
import { ClipboardService } from '@theia/core/lib/browser/clipboard-service';
import { ReactDialog } from '@theia/core/lib/browser/dialogs/react-dialog';
import { nls } from '@theia/core/lib/common/nls';
import { elementIdProblems, QuickTemplate, suggestElementId } from 'idemods-module-api';
import { CreatedElementDto, ManualStepDto, ProjectInfoDto, ProjectService, ServiceError } from '../common/project-protocol.js';
import { IdeModsDialog } from './idemods-dialog.js';
import { localized, namingProblemMessage, projectErrorMessage } from './project-messages.js';

const field: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 };
const hint: React.CSSProperties = { opacity: 0.7, fontSize: 'var(--theia-ui-font-size0)' };
const problem: React.CSSProperties = { color: 'var(--theia-errorForeground)', fontSize: 'var(--theia-ui-font-size0)' };

export type CreatedElement = CreatedElementDto & { name: string };

/** Acceso rápido: elegir qué crear y ponerle nombre (RF-07, CU-03). */
export class QuickAccessDialog extends IdeModsDialog<CreatedElement | undefined> {
    protected template: QuickTemplate;
    protected name = '';
    protected elementId = '';
    protected idEdited = false;
    protected creating = false;
    protected error: ServiceError | undefined;
    protected result: CreatedElement | undefined;
    protected readonly submitButton: HTMLButtonElement;

    constructor(
        protected readonly service: ProjectService,
        protected readonly project: ProjectInfoDto,
        protected readonly templates: QuickTemplate[],
        /** Se llama antes de crear: el código sin guardar no debe perderse. */
        protected readonly saveAll: () => Promise<void>
    ) {
        super({ title: nls.localize('idemods/quickAccess/title', 'Quick access'), maxWidth: 760 });
        this.template = templates[0];
        this.appendCloseButton(nls.localize('idemods/newMod/cancel', 'Cancel'));
        this.submitButton = this.appendAcceptButton('');
        this.refresh();
    }

    get value(): CreatedElement | undefined {
        return this.result;
    }

    protected canAccept(): boolean {
        return !this.creating && !!this.name.trim() && elementIdProblems(this.elementId).length === 0;
    }

    protected refresh(): void {
        this.submitButton.textContent = this.creating
            ? nls.localize('idemods/newMod/creating', 'Creating…')
            : nls.localize('idemods/quickAccess/create', 'Create {0}', localized(this.template.name).toLowerCase());
        this.update();
    }

    protected override async accept(): Promise<void> {
        if (!this.canAccept()) {
            return;
        }
        this.creating = true;
        this.error = undefined;
        this.refresh();
        await this.saveAll();
        const name = this.name.trim();
        const created = await this.service.createElement(this.project.uri, {
            templateId: this.template.id, name, elementId: this.elementId, locale: nls.locale ?? 'en'
        });
        this.creating = false;
        if (created.ok) {
            this.result = { ...created.value, name };
            await super.accept();
        } else {
            this.error = created.error;
            this.refresh();
        }
    }

    protected render(): React.ReactNode {
        const idProblems = this.elementId || this.idEdited ? elementIdProblems(this.elementId) : [];
        const groups = new Map<string, QuickTemplate[]>();
        for (const template of this.templates) {
            const title = template.group ? localized(template.group) : '';
            groups.set(title, [...groups.get(title) ?? [], template]);
        }
        return <div style={{ width: 680, maxWidth: '100%' }}>
            <div role='radiogroup' aria-label={nls.localize('idemods/quickAccess/what', 'What do you want to add?')} style={{ ...field, gap: 6 }}>
                <span>{nls.localize('idemods/quickAccess/what', 'What do you want to add?')}</span>
                <div style={{ maxHeight: 'max(180px, calc(100vh - 450px))', overflowY: 'auto', paddingRight: 6 }}>
                    {[...groups].map(([title, templates]) => <div key={title} style={{ marginBottom: 10 }}>
                        {title && <div style={{ ...hint, margin: '4px 0' }}>{title}</div>}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                            {templates.map(t => this.renderTemplate(t))}
                        </div>
                    </div>)}
                </div>
            </div>
            <label style={field}>
                <span>{nls.localize('idemods/quickAccess/name', 'Name in the game')}</span>
                <input className='theia-input' autoFocus value={this.name} placeholder={localized(this.template.example)} onChange={e => {
                    this.name = e.target.value;
                    if (!this.idEdited) {
                        this.elementId = suggestElementId(this.name);
                    }
                    this.error = undefined;
                    this.refresh();
                }} />
            </label>
            <label style={field}>
                <span>ID</span>
                <input className='theia-input' value={this.elementId} onChange={e => {
                    this.elementId = e.target.value;
                    this.idEdited = true;
                    this.error = undefined;
                    this.refresh();
                }} />
                <span style={hint}>
                    {nls.localize('idemods/quickAccess/idHint', 'It is filled in from the name. In the game it will be {0}.', `${this.project.modId}:${this.elementId || '…'}`)}
                </span>
                {idProblems.map(p => <span key={p} style={problem}>{namingProblemMessage(p)}</span>)}
            </label>
            {this.error && <p role='alert' style={problem}>{projectErrorMessage(this.error)}</p>}
        </div>;
    }

    protected renderTemplate(template: QuickTemplate): React.ReactNode {
        const selected = template === this.template;
        return <label key={template.id} style={{
            display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px', cursor: 'pointer',
            border: `1px solid var(${selected ? '--theia-focusBorder' : '--theia-dropdown-border'})`,
            background: selected ? 'var(--theia-list-inactiveSelectionBackground)' : undefined
        }}>
            <input type='radio' name='idemods-template' checked={selected} style={{ margin: 0 }} onChange={() => {
                this.template = template;
                this.refresh();
            }} />
            <span className={`codicon codicon-${template.icon}`} style={{ fontSize: 20 }} />
            <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontWeight: 600 }}>{localized(template.name)}</span>
                <span style={hint}>{localized(template.description)}</span>
            </span>
        </label>;
    }
}

/** Cuando no hay un sitio claro donde insertar el registro, se da el código para pegarlo. */
export class ManualStepsDialog extends ReactDialog<void> {
    constructor(protected readonly steps: ManualStepDto[], protected readonly clipboard: ClipboardService) {
        super({ title: nls.localize('idemods/quickAccess/manualTitle', 'One last step'), maxWidth: 600 });
        this.appendAcceptButton(nls.localize('idemods/quickAccess/manualDone', 'Done'));
    }

    get value(): void {
        return undefined;
    }

    protected render(): React.ReactNode {
        return <div>
            <p>{nls.localize('idemods/quickAccess/manualIntro',
                'The files were created, but IDEMods did not find a clear place to register them and preferred not to touch your code. Add this:')}</p>
            {this.steps.map(step => <div key={step.code} style={field}>
                <span>{step.file
                    ? nls.localize('idemods/quickAccess/manualWhere', 'In {0}, inside {1}():', step.file, step.method ?? '')
                    : nls.localize('idemods/quickAccess/manualWhereUnknown', 'In the class that starts your mod:')}</span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <code style={{ flex: 1, overflowX: 'auto', whiteSpace: 'pre' }}>{step.code}</code>
                    <button className='theia-button secondary' onClick={() => this.clipboard.writeText(step.code)}>
                        {nls.localize('idemods/quickAccess/copy', 'Copy')}
                    </button>
                </div>
            </div>)}
        </div>;
    }
}
