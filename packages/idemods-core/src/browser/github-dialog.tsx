import React from '@theia/core/shared/react';
import { nls } from '@theia/core/lib/common/nls';
import { GitService, GitStatusDto } from '../common/git-protocol.js';
import { ProjectInfoDto, ServiceError } from '../common/project-protocol.js';
import { ToolchainProgressDto } from '../common/toolchain-protocol.js';
import { IdeModsDialog } from './idemods-dialog.js';
import { projectErrorMessage } from './project-messages.js';
import { ToolchainClientImpl } from './toolchain-client.js';
import { phaseMessage } from './toolchain-messages.js';

const field: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 };
const hint: React.CSSProperties = { opacity: 0.7, fontSize: 'var(--theia-ui-font-size0)' };
const problem: React.CSSProperties = { color: 'var(--theia-errorForeground)', fontSize: 'var(--theia-ui-font-size0)' };

const REPOSITORY = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/;

/** Publica el mod en GitHub, o sube los cambios si ya está publicado (RF-15). Devuelve su dirección. */
export class GitHubDialog extends IdeModsDialog<string | undefined> {
    protected status: GitStatusDto | undefined;
    protected progress: ToolchainProgressDto | undefined;
    protected repository = '';
    protected message = '';
    protected name = '';
    protected email = '';
    protected working = false;
    protected error: ServiceError | undefined;
    protected result: string | undefined;
    protected readonly submitButton: HTMLButtonElement;

    constructor(
        protected readonly service: GitService,
        client: ToolchainClientImpl,
        protected readonly project: ProjectInfoDto,
        protected readonly openLink: (url: string) => void,
        protected readonly saveAll: () => Promise<void>
    ) {
        super({ title: nls.localize('idemods/github/title', 'Publish on GitHub'), maxWidth: 580 });
        this.toDispose.push(client.onDidProgress(event => {
            this.progress = event;
            this.update();
        }));
        this.appendCloseButton(nls.localize('idemods/newMod/cancel', 'Cancel'));
        this.submitButton = this.appendAcceptButton('');
        this.refresh();
    }

    get value(): string | undefined {
        return this.result;
    }

    async load(): Promise<void> {
        const result = await this.service.prepare(this.project.uri);
        if (result.ok) {
            this.status = result.value;
        } else {
            this.error = result.error;
        }
        this.refresh();
    }

    protected get needsIdentity(): boolean {
        return !this.status?.name || !this.status.email;
    }

    protected get repositoryUrl(): string {
        return this.repository.trim().replace(/\.git$/, '');
    }

    protected canAccept(): boolean {
        return !!this.status && !this.working
            && (!!this.status.remote || REPOSITORY.test(this.repositoryUrl))
            && (!this.needsIdentity || (!!this.name.trim() && /^\S+@\S+$/.test(this.email.trim())));
    }

    protected refresh(): void {
        this.submitButton.textContent = this.working
            ? nls.localize('idemods/github/uploading', 'Uploading…')
            : this.status?.remote
                ? nls.localize('idemods/github/upload', 'Upload changes')
                : nls.localize('idemods/github/publish', 'Publish mod');
        this.update();
    }

    protected override async accept(): Promise<void> {
        if (!this.canAccept()) {
            return;
        }
        this.working = true;
        this.error = undefined;
        this.refresh();
        await this.saveAll();
        const identity = this.needsIdentity ? { name: this.name.trim(), email: this.email.trim() } : undefined;
        const remote = this.status!.remote;
        const target = remote ?? this.repositoryUrl;
        const result = remote
            ? await this.service.upload(this.project.uri, this.message.trim() || nls.localize('idemods/github/defaultMessage', 'Mod changes'), identity)
            : await this.service.publish(this.project.uri, target, nls.localize('idemods/github/firstMessage', 'First version of the mod'), identity);
        this.working = false;
        if (result.ok) {
            this.result = target.replace(/\.git$/, '');
            await super.accept();
        } else {
            this.error = result.error;
            this.refresh();
        }
    }

    protected render(): React.ReactNode {
        return <div style={{ minWidth: 480 }}>
            {!this.status && !this.error && <>
                <p>{this.progress ? phaseMessage(this.progress) : nls.localize('idemods/github/preparing', 'Checking the project…')}</p>
                <progress style={{ width: '100%' }} max={this.progress?.total} value={this.progress?.total ? this.progress.received ?? 0 : undefined} />
            </>}
            {this.status && (this.status.remote ? this.renderUpload(this.status) : this.renderPublish())}
            {this.status && this.needsIdentity && this.renderIdentity()}
            {this.working && <p style={hint}>{nls.localize('idemods/github/signIn',
                'If a GitHub window opens, sign in there. IDEMods never sees your password.')}</p>}
            {this.error && <div role='alert'>
                <p style={problem}>{projectErrorMessage(this.error)}</p>
                <pre style={{ ...hint, whiteSpace: 'pre-wrap', maxHeight: 120, overflow: 'auto' }}>{this.error.message}</pre>
            </div>}
        </div>;
    }

    protected renderPublish(): React.ReactNode {
        return <>
            <p style={{ marginTop: 0 }}>{nls.localize('idemods/github/intro',
                'GitHub is a website that keeps your code and its history safe, and lets you share it.')}</p>
            <div style={field}>
                <span>{nls.localize('idemods/github/step1',
                    '1. Create an empty repository. Choose whether it is public or private and leave the other options as they are.')}</span>
                <button className='theia-button secondary' style={{ alignSelf: 'flex-start', margin: 0 }}
                    onClick={() => this.openLink(`https://github.com/new?name=${encodeURIComponent(this.project.modId)}`)}>
                    {nls.localize('idemods/github/create', 'Create repository on GitHub')}
                </button>
            </div>
            <label style={field}>
                <span>{nls.localize('idemods/github/step2', '2. Paste the address of the repository page')}</span>
                <input className='theia-input' value={this.repository} placeholder={`https://github.com/…/${this.project.modId}`} onChange={e => {
                    this.repository = e.target.value;
                    this.error = undefined;
                    this.refresh();
                }} />
                {this.repository && !REPOSITORY.test(this.repositoryUrl) && <span style={problem}>
                    {nls.localize('idemods/github/badUrl', 'It must look like https://github.com/your-name/your-mod')}
                </span>}
            </label>
        </>;
    }

    protected renderUpload(status: GitStatusDto): React.ReactNode {
        return <>
            <p style={{ marginTop: 0 }}>{status.changes
                ? nls.localize('idemods/github/changes', 'Files with changes: {0}. They will be uploaded to {1}.', status.changes, status.remote!)
                : nls.localize('idemods/github/noChanges', 'There are no new changes. If something was left to upload to {0}, it will be uploaded.', status.remote!)}</p>
            {status.changes > 0 && <label style={field}>
                <span>{nls.localize('idemods/github/message', 'What did you change?')}</span>
                <input className='theia-input' autoFocus value={this.message}
                    placeholder={nls.localize('idemods/github/messageExample', 'Added the ruby block')} onChange={e => {
                        this.message = e.target.value;
                        this.refresh();
                    }} />
            </label>}
        </>;
    }

    protected renderIdentity(): React.ReactNode {
        return <div>
            <label style={field}>
                <span>{nls.localize('idemods/github/name', 'Your name or nickname')}</span>
                <input className='theia-input' value={this.name} onChange={e => {
                    this.name = e.target.value;
                    this.refresh();
                }} />
            </label>
            <label style={field}>
                <span>{nls.localize('idemods/github/email', 'Your GitHub email')}</span>
                <input className='theia-input' type='email' value={this.email} onChange={e => {
                    this.email = e.target.value;
                    this.refresh();
                }} />
                <span style={hint}>{nls.localize('idemods/github/emailHint',
                    'It is saved in the history, and anyone can see it if the repository is public. GitHub gives you a private one under Settings > Emails.')}</span>
            </label>
        </div>;
    }
}
