import React from '@theia/core/shared/react';
import { nls } from '@theia/core/lib/common/nls';
import { LibraryDto, ProjectInfoDto, ProjectService, ServiceError } from '../common/project-protocol.js';
import { IdeModsDialog } from './idemods-dialog.js';
import { localized, projectErrorMessage } from './project-messages.js';

const hint: React.CSSProperties = { opacity: 0.7, fontSize: 'var(--theia-ui-font-size0)' };
const problem: React.CSSProperties = { color: 'var(--theia-errorForeground)' };

/** Librerías comunes: marcar las que usa el mod (RF-14). Devuelve `true` si cambió algo. */
export class LibrariesDialog extends IdeModsDialog<boolean> {
    protected libraries: LibraryDto[] | undefined;
    protected readonly selected = new Set<string>();
    protected saving = false;
    protected saved = false;
    protected error: ServiceError | undefined;
    protected readonly submitButton: HTMLButtonElement;

    constructor(
        protected readonly service: ProjectService,
        protected readonly project: ProjectInfoDto,
        protected readonly openLink: (url: string) => void
    ) {
        super({ title: nls.localize('idemods/libraries/title', 'Libraries'), maxWidth: 620 });
        this.appendCloseButton(nls.localize('idemods/newMod/cancel', 'Cancel'));
        this.submitButton = this.appendAcceptButton('');
        this.refresh();
    }

    get value(): boolean {
        return this.saved;
    }

    async load(): Promise<void> {
        const result = await this.service.listLibraries(this.project.uri);
        if (result.ok) {
            this.libraries = result.value;
            result.value.filter(l => l.installed).forEach(l => this.selected.add(l.id));
        } else {
            this.error = result.error;
        }
        this.refresh();
    }

    protected canAccept(): boolean {
        return !this.saving && !!this.libraries?.some(l => l.installed !== this.selected.has(l.id));
    }

    protected refresh(): void {
        this.submitButton.textContent = this.saving
            ? nls.localize('idemods/libraries/saving', 'Saving…')
            : nls.localize('idemods/libraries/save', 'Save changes');
        this.update();
    }

    protected override async accept(): Promise<void> {
        if (!this.canAccept()) {
            return;
        }
        this.saving = true;
        this.error = undefined;
        this.refresh();
        const result = await this.service.setLibraries(this.project.uri, [...this.selected]);
        this.saving = false;
        if (result.ok) {
            this.saved = true;
            await super.accept();
        } else {
            this.error = result.error;
            this.refresh();
        }
    }

    protected render(): React.ReactNode {
        const { minecraft } = this.project.dependencies;
        return <div style={{ minWidth: 500 }}>
            {!this.libraries && !this.error && <p>{nls.localize('idemods/libraries/loading', 'Looking for versions for Minecraft {0}…', minecraft)}</p>}
            {this.libraries?.length === 0 && <p>
                {nls.localize('idemods/libraries/unsupported', 'IDEMods cannot add libraries to {0} projects for Minecraft {1}.', this.project.loaderName, minecraft)}
            </p>}
            {!!this.libraries?.length && <>
                <p style={{ marginTop: 0 }}>{nls.localize('idemods/libraries/intro',
                    'Mods made by other people that yours can use. If your code uses one, whoever plays with your mod must install it too.')}</p>
                <div style={{ maxHeight: '50vh', overflowY: 'auto' }}>{this.libraries.map(l => this.renderLibrary(l))}</div>
            </>}
            {this.error && <p role='alert' style={problem}>{projectErrorMessage(this.error)}</p>}
        </div>;
    }

    protected renderLibrary(library: LibraryDto): React.ReactNode {
        const unavailable = !library.version;
        return <div key={library.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '6px 0' }}>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, flex: 1, opacity: unavailable ? 0.6 : 1 }}>
                <input type='checkbox' checked={this.selected.has(library.id)}
                    // Una que ya no tiene versión se puede quitar, pero no añadir.
                    disabled={this.saving || (unavailable && !this.selected.has(library.id))}
                    onChange={e => {
                        if (e.target.checked) {
                            this.selected.add(library.id);
                        } else {
                            this.selected.delete(library.id);
                        }
                        this.error = undefined;
                        this.refresh();
                    }} />
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span><b>{library.name}</b> <span style={hint}>{library.version
                        ?? nls.localize('idemods/libraries/unavailable', 'not available for {0} {1}', this.project.loaderName, this.project.dependencies.minecraft)}</span></span>
                    <span style={hint}>{localized(library.description)}</span>
                </span>
            </label>
            <button className='theia-button secondary' style={{ margin: 0 }} onClick={() => this.openLink(library.url)}
                title={nls.localize('idemods/libraries/openTitle', 'Open the page of {0} in your browser', library.name)}>
                {nls.localize('idemods/libraries/open', 'View page')}
            </button>
        </div>;
    }
}
