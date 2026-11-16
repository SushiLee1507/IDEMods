import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import * as tar from 'tar';
import { installArchiveAtomically, ToolchainError, validateJdk } from '../src/index.js';
import { existsSync, fakeJdkZip, tempDir, writeTemp } from './helpers.js';

async function leftovers(dir: string): Promise<string[]> {
    return (await fsp.readdir(dir)).filter(name => name.startsWith('.staging-') || name.startsWith('.old-'));
}

describe('instalación atómica', () => {
    test('extrae el JDK en su carpeta final', async () => {
        const dir = await tempDir();
        const archive = await writeTemp(dir, 'jdk.zip', await fakeJdkZip(21));
        const toolchains = path.join(dir, 'toolchains');
        await fsp.mkdir(toolchains);

        const final = await installArchiveAtomically({ archive, toolchainsDir: toolchains, id: 'jdk-21', validate: root => validateJdk(root, 21).then(() => undefined) });

        assert.equal(final, path.join(toolchains, 'jdk-21'));
        assert.ok(existsSync(path.join(final, 'release')));
        assert.deepEqual(await leftovers(toolchains), []);
    });

    test('RNF-06: si el contenido no es válido no toca la instalación anterior', async () => {
        const dir = await tempDir();
        const toolchains = path.join(dir, 'toolchains');
        await fsp.mkdir(toolchains);
        const good = await writeTemp(dir, 'good.zip', await fakeJdkZip(21));
        await installArchiveAtomically({ archive: good, toolchainsDir: toolchains, id: 'jdk-21', validate: root => validateJdk(root, 21).then(() => undefined) });

        const broken = await writeTemp(dir, 'broken.zip', await fakeJdkZip(21, { omitRelease: true }));
        await assert.rejects(
            installArchiveAtomically({ archive: broken, toolchainsDir: toolchains, id: 'jdk-21', validate: root => validateJdk(root, 21).then(() => undefined) }),
            (error: unknown) => error instanceof ToolchainError && error.code === 'INVALID_JDK');

        assert.ok(existsSync(path.join(toolchains, 'jdk-21', 'release')), 'la instalación anterior sigue intacta');
        assert.deepEqual(await leftovers(toolchains), []);
    });

    test('RNF-06: un archivo corrupto no deja restos', async () => {
        const dir = await tempDir();
        const toolchains = path.join(dir, 'toolchains');
        await fsp.mkdir(toolchains);
        const archive = await writeTemp(dir, 'jdk.zip', Buffer.from('esto no es un zip'));
        await assert.rejects(
            installArchiveAtomically({ archive, toolchainsDir: toolchains, id: 'jdk-21', validate: async () => undefined }),
            (error: unknown) => error instanceof ToolchainError && error.code === 'EXTRACT_FAILED');
        assert.deepEqual(await fsp.readdir(toolchains), []);
    });

    test('también instala .tar.gz (Linux y macOS)', async () => {
        const dir = await tempDir();
        const src = path.join(dir, 'src', 'jdk-17.0.1+1');
        await fsp.mkdir(path.join(src, 'bin'), { recursive: true });
        await fsp.writeFile(path.join(src, 'release'), 'JAVA_VERSION="17.0.1"\n');
        await fsp.writeFile(path.join(src, 'bin', 'java'), 'fake');
        await fsp.writeFile(path.join(src, 'bin', 'java.exe'), 'fake');
        const archive = path.join(dir, 'jdk.tar.gz');
        await tar.c({ gzip: true, file: archive, cwd: path.join(dir, 'src') }, ['jdk-17.0.1+1']);
        const toolchains = path.join(dir, 'toolchains');
        await fsp.mkdir(toolchains);

        const final = await installArchiveAtomically({ archive, toolchainsDir: toolchains, id: 'jdk-17', validate: root => validateJdk(root, 17).then(() => undefined) });
        assert.ok(existsSync(path.join(final, 'bin', 'java')));
    });
});
