import React from '@theia/core/shared/react';
import URI from '@theia/core/lib/common/uri';
import { nls } from '@theia/core/lib/common/nls';
import { FileDialogService } from '@theia/filesystem/lib/browser/file-dialog/file-dialog-service';
import {
    DependencySet, GameVersion, modIdProblems, NamingProblem, packageNameProblems, suggestModId, suggestPackageName
} from 'idemods-module-api';
import { LoaderInfoDto, ProjectInfoDto, ProjectService, ServiceError } from '../common/project-protocol.js';
import { IdeModsDialog } from './idemods-dialog.js';
import { namingProblemMessage, projectErrorMessage } from './project-messages.js';

const field: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 10 };
const hint: React.CSSProperties = { opacity: 0.7, fontSize: 'var(--theia-ui-font-size0)' };
const problem: React.CSSProperties = { color: 'var(--theia-errorForeground)', fontSize: 'var(--theia-ui-font-size0)' };

/** Asistente "Nuevo mod": nombre, ID, loader y versión (RF-05, CU-01 paso 3). */
export class NewModDialog extends IdeModsDialog<ProjectInfoDto | undefined> {
    protected name = '';
    protected modId = '';
    protected modIdEdited = false;
    protected packageName = '';
    protected packageEdited = false;
    protected loaders: LoaderInfoDto[] = [];
    protected loader = '';
    protected versions: GameVersion[] = [];
    protected version = '';
    protected includeUnstable = false;
    protected parentUri = '';
    protected dependencies: DependencySet | undefined;
    protected loadingDependencies = false;
    protected loadError: ServiceError | undefined;
    protected createError: ServiceError | undefined;
    protected creating = false;
    protected touched = false;
    protected result: ProjectInfoDto | undefined;
    protected dependencyRequest = 0;
    protected readonly submitButton: HTMLButtonElement;

    constructor(protected readonly service: ProjectService, protected readonly fileDialog: FileDialogService) {
        super({ title: nls.localize('idemods/newMod/title', 'New mod'), maxWidth: 560 });
        this.appendCloseButton(nls.localize('idemods/newMod/cancel', 'Cancel'));
        this.submitButton = this.appendAcceptButton(nls.localize('idemods/newMod/create', 'Create mod'));
    }

    get value(): ProjectInfoDto | undefined {
        return this.result;
    }

    async load(): Promise<void> {
        this.parentUri = await this.service.defaultProjectsFolder();
        const loaders = await this.service.listLoaders();
        if (!loaders.ok) {
            this.loadError = loaders.error;
            this.refresh();
            return;
        }
        this.loaders = loaders.value;
        this.loader = this.loaders[0]?.id ?? '';
        await this.loadVersions();
    }

    protected async loadVersions(): Promise<void> {
        this.versions = [];
        this.version = '';
        this.dependencies = undefined;
        this.refresh();
        if (!this.loader) {
            return;
        }
        const versions = await this.service.listGameVersions(this.loader, this.includeUnstable);
        if (!versions.ok) {
            this.loadError = versions.error;
            this.refresh();
            return;
        }
        this.loadError = undefined;
        this.versions = versions.value;
        this.version = this.versions.find(v => v.stable)?.id ?? this.versions[0]?.id ?? '';
        await this.loadDependencies();
    }

    /** Muestra qué dependencias necesita la combinación elegida (RF-03). */
    protected async loadDependencies(): Promise<void> {
        const request = ++this.dependencyRequest;
        this.dependencies = undefined;
        this.loadingDependencies = !!this.version;
        this.refresh();
        if (!this.version) {
            return;
        }
        const result = await this.service.resolveDependencies(this.loader, this.version);
        if (request !== this.dependencyRequest) {
            return;
        }
        this.loadingDependencies = false;
        if (result.ok) {
            this.dependencies = result.value;
            this.loadError = undefined;
        } else {
            this.loadError = result.error;
        }
        this.refresh();
    }

    protected problems(): Partial<Record<'name' | 'modId' | 'packageName', NamingProblem[]>> {
        const result: Partial<Record<'name' | 'modId' | 'packageName', NamingProblem[]>> = {};
        if (!this.name.trim()) {
            result.name = ['EMPTY'];
        }
        const id = modIdProblems(this.modId);
        if (id.length) {
            result.modId = id;
        }
        const pkg = packageNameProblems(this.packageName);
        if (pkg.length) {
            result.packageName = pkg;
        }
        return result;
    }

    protected canAccept(): boolean {
        return !this.creating && !!this.dependencies && Object.keys(this.problems()).length === 0 && !!this.parentUri;
    }

    protected refresh(): void {
        this.submitButton.textContent = this.creating
            ? nls.localize('idemods/newMod/creating', 'Creating…')
            : nls.localize('idemods/newMod/create', 'Create mod');
        this.update();
    }

    protected onName(value: string): void {
        this.name = value;
        this.touched = true;
        if (!this.modIdEdited) {
            this.modId = suggestModId(value);
        }
        if (!this.packageEdited) {
            this.packageName = suggestPackageName(this.modId);
        }
        this.refresh();
    }

    protected onModId(value: string): void {
        this.modId = value;
        this.modIdEdited = true;
        if (!this.packageEdited) {
            this.packageName = suggestPackageName(value);
        }
        this.refresh();
    }

    protected async chooseFolder(): Promise<void> {
        const uri = await this.fileDialog.showOpenDialog({
            title: nls.localize('idemods/newMod/chooseFolderTitle', 'Where should the mod folder be created?'),
            canSelectFolders: true,
            canSelectFiles: false
        });
        if (uri) {
            this.parentUri = uri.toString();
            this.refresh();
        }
    }

    protected override async accept(): Promise<void> {
        this.touched = true;
        if (!this.canAccept()) {
            this.refresh();
            return;
        }
        this.creating = true;
        this.createError = undefined;
        this.refresh();
        const result = await this.service.createProject({
            name: this.name.trim(),
            modId: this.modId,
            packageName: this.packageName,
            loader: this.loader,
            minecraftVersion: this.version
        }, this.parentUri);
        this.creating = false;
        if (result.ok) {
            this.result = result.value;
            await super.accept();
        } else {
            this.createError = result.error;
            this.refresh();
        }
    }

    protected renderProblems(problems: NamingProblem[] | undefined): React.ReactNode {
        return this.touched && problems?.map(p => <span key={p} style={problem}>{namingProblemMessage(p)}</span>);
    }

    protected render(): React.ReactNode {
        const problems = this.problems();
        const folder = this.parentUri ? new URI(this.parentUri).path.fsPath() : '';
        return <div style={{ minWidth: 460 }}>
            <label style={field}>
                <span>{nls.localize('idemods/newMod/name', 'Mod name')}</span>
                <input className='theia-input' autoFocus value={this.name} placeholder={nls.localize('idemods/newMod/namePlaceholder', 'My First Mod')}
                    onChange={e => this.onName(e.target.value)} />
                {this.renderProblems(problems.name)}
            </label>
            <label style={field}>
                <span>{nls.localize('idemods/newMod/modId', 'Mod ID')}</span>
                <input className='theia-input' value={this.modId} onChange={e => this.onModId(e.target.value)} />
                <span style={hint}>{nls.localize('idemods/newMod/modIdHint', 'Unique identifier, in lowercase. It is filled in from the name.')}</span>
                {this.renderProblems(problems.modId)}
            </label>
            <label style={field}>
                <span>{nls.localize('idemods/newMod/package', 'Java package')}</span>
                <input className='theia-input' value={this.packageName} onChange={e => {
                    this.packageName = e.target.value;
                    this.packageEdited = true;
                    this.refresh();
                }} />
                {this.renderProblems(problems.packageName)}
            </label>
            <div style={{ display: 'flex', gap: 12 }}>
                <label style={{ ...field, flex: 1 }}>
                    <span>Loader</span>
                    <select className='theia-select' value={this.loader} onChange={e => {
                        this.loader = e.target.value;
                        this.loadVersions();
                    }}>
                        {this.loaders.map(l => <option key={l.id} value={l.id}>{l.displayName}</option>)}
                    </select>
                </label>
                <label style={{ ...field, flex: 1 }}>
                    <span>{nls.localize('idemods/newMod/version', 'Minecraft version')}</span>
                    <select className='theia-select' value={this.version} disabled={!this.versions.length} onChange={e => {
                        this.version = e.target.value;
                        this.loadDependencies();
                    }}>
                        {this.versions.map(v => <option key={v.id} value={v.id}>{v.stable ? v.id : `${v.id} (${nls.localize('idemods/project/unstable', 'test version')})`}</option>)}
                    </select>
                </label>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                <input type='checkbox' checked={this.includeUnstable} onChange={e => {
                    this.includeUnstable = e.target.checked;
                    this.loadVersions();
                }} />
                <span style={hint}>{nls.localize('idemods/newMod/showUnstable', 'Show snapshots and test versions')}</span>
            </label>
            <div style={field}>
                <span>{nls.localize('idemods/newMod/folder', 'Folder')}</span>
                <div style={{ display: 'flex', gap: 6 }}>
                    <input className='theia-input' style={{ flex: 1 }} readOnly value={folder} />
                    <button className='theia-button secondary' onClick={() => this.chooseFolder()}>
                        {nls.localize('idemods/newMod/browse', 'Browse…')}
                    </button>
                </div>
                {this.modId && folder && <span style={hint}>
                    {nls.localize('idemods/newMod/willCreate', 'It will be created in {0}', `${folder}${folder.includes('\\') ? '\\' : '/'}${this.modId}`)}
                </span>}
            </div>
            {this.renderDependencies()}
            {this.creating && <p style={hint}>{nls.localize('idemods/newMod/firstTime', 'The first time you use a version its Java is downloaded. It can take about a minute.')}</p>}
            {this.loadError && <p style={problem}>{projectErrorMessage(this.loadError)}</p>}
            {this.createError && <p style={problem}>{projectErrorMessage(this.createError)}</p>}
        </div>;
    }

    protected renderDependencies(): React.ReactNode {
        if (this.loadingDependencies) {
            return <p style={hint}>{nls.localize('idemods/newMod/resolving', 'Checking what this version needs…')}</p>;
        }
        if (!this.dependencies) {
            return undefined;
        }
        return <div style={{ ...hint, marginTop: 4 }}>
            <div>{nls.localize('idemods/newMod/dependencies', 'IDEMods will set up for you:')}</div>
            <ul style={{ margin: '4px 0', paddingLeft: 18 }}>
                <li>Java {this.dependencies.java}</li>
                {this.dependencies.entries.map(e => <li key={e.id}>{e.label} {e.version}</li>)}
            </ul>
        </div>;
    }
}
