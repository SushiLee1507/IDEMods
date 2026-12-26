import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, test } from 'node:test';
import { classifyGitError, GitError, GitManager, resolvePaths } from '../src/index.js';
import { tempDir } from './helpers.js';

const IDENTITY = { name: 'Prueba', email: 'prueba@example.com' };
const URL = 'https://github.com/alguien/mi-mod';
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/** Proyecto cuyo GitHub es en realidad una carpeta: Git cambia la dirección al conectar. */
async function project(): Promise<{ manager: GitManager; dir: string; remote: string }> {
    const dir = await tempDir();
    const remote = await tempDir();
    git(remote, 'init', '--bare', '--initial-branch=main');
    await fsp.writeFile(path.join(dir, 'gradlew'), '#!/bin/sh\n');
    git(dir, 'init', '--initial-branch=main');
    git(dir, 'config', `url.${pathToFileURL(remote).href}.insteadOf`, URL);
    return { manager: new GitManager({ paths: resolvePaths(await tempDir()) }), dir, remote };
}

describe('Git (RF-15)', () => {
    test('publica el mod y sube después los cambios', async () => {
        const { manager, dir, remote } = await project();
        await manager.publish(dir, URL, 'Primera versión', IDENTITY);
        assert.equal(git(remote, 'log', '--format=%s|%an|%ae', 'main'), 'Primera versión|Prueba|prueba@example.com');
        assert.match(git(remote, 'ls-tree', 'main', 'gradlew'), /^100755/, 'gradlew se puede ejecutar en Linux');
        assert.deepEqual(await manager.status(dir), { remote: URL, branch: 'main', ...IDENTITY, changes: 0 });

        await fsp.writeFile(path.join(dir, 'nuevo.txt'), 'hola');
        assert.equal((await manager.status(dir)).changes, 1);
        await manager.commit(dir, 'Cambio');
        await manager.push(dir);
        assert.equal(git(remote, 'log', '--format=%s', 'main'), 'Cambio\nPrimera versión');
    });

    test('si la subida falla, el proyecto no queda conectado', async () => {
        const { manager, dir, remote } = await project();
        const other = await tempDir();
        git(other, 'clone', remote, '.');
        await fsp.writeFile(path.join(other, 'README.md'), 'ya había algo');
        git(other, 'add', '.');
        git(other, '-c', 'user.name=x', '-c', 'user.email=x@example.com', 'commit', '-m', 'README');
        git(other, 'push', 'origin', 'HEAD:main');
        await assert.rejects(manager.publish(dir, URL, 'Primera', IDENTITY), (e: GitError) => e.code === 'GIT_REMOTE_AHEAD');
        assert.equal((await manager.status(dir)).remote, undefined);
    });

    test('solo acepta direcciones de GitHub', async () => {
        const { manager, dir } = await project();
        for (const url of ['https://github.com/solo-uno', 'http://github.com/a/b', 'https://github.com.malo.com/a/b', '--upload-pack=x']) {
            await assert.rejects(manager.publish(dir, url, 'x', IDENTITY), (e: GitError) => e.code === 'GIT_BAD_URL', url);
        }
    });

    test('reconoce los errores habituales de GitHub', () => {
        assert.equal(classifyGitError('remote: error: GH007: Your push would publish a private email address.\n ! [remote rejected] main'), 'GIT_EMAIL_PRIVATE');
        assert.equal(classifyGitError("remote: Repository not found.\nfatal: repository 'https://github.com/a/b/' not found"), 'GIT_REPO_NOT_FOUND');
        assert.equal(classifyGitError('fatal: Authentication failed for https://github.com/a/b/'), 'GIT_AUTH');
        assert.equal(classifyGitError('remote: Permission to a/b.git denied to c.'), 'GIT_AUTH');
        assert.equal(classifyGitError("fatal: unable to access: Could not resolve host: github.com"), 'NETWORK');
        assert.equal(classifyGitError('otra cosa'), 'GIT_FAILED');
    });
});
