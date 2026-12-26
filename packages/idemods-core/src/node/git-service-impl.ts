import path from 'node:path';
import { FileUri } from '@theia/core/lib/common/file-uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { GitManager } from 'idemods-toolchain';
import { GitIdentityDto, GitService, GitStatusDto } from '../common/git-protocol.js';
import { Result } from '../common/project-protocol.js';
import { ProgressReporter } from './progress-reporter.js';
import { attempt } from './service-result.js';

export const IdeModsGitManager = Symbol('IdeModsGitManager');

@injectable()
export class GitServiceImpl extends ProgressReporter implements GitService {

    @inject(IdeModsGitManager)
    protected readonly git!: GitManager;

    prepare(uri: string): Promise<Result<GitStatusDto>> {
        return attempt(async () => {
            await this.git.ensure(this.sendProgress);
            const { remote, name, email, changes } = await this.git.status(FileUri.fsPath(uri));
            return { remote, name, email, changes };
        });
    }

    async managedGit(): Promise<string | undefined> {
        const git = await this.git.find();
        return git && path.isAbsolute(git.path) ? git.path : undefined;
    }

    publish(uri: string, repository: string, message: string, identity?: GitIdentityDto): Promise<Result<void>> {
        return attempt(() => this.git.publish(FileUri.fsPath(uri), repository, message, identity));
    }

    upload(uri: string, message: string, identity?: GitIdentityDto): Promise<Result<void>> {
        return attempt(async () => {
            const dir = FileUri.fsPath(uri);
            await this.git.commit(dir, message, identity);
            await this.git.push(dir);
        });
    }
}
