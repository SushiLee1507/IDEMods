import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { canonicalDir, resolvePaths } from '../src/index.js';

describe('carpetas de IDEMods', () => {
    test('usa la ruta real de la carpeta (resuelve enlaces y redirecciones)', async () => {
        const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-paths-'));
        const real = path.join(base, 'real');
        const link = path.join(base, 'enlace');
        await fsp.mkdir(real);
        try {
            await fsp.symlink(real, link, 'junction');
        } catch {
            return; // Sin permiso para crear enlaces: no se puede probar aquí.
        }
        assert.equal(canonicalDir(link), fs.realpathSync.native(real));
        assert.equal(resolvePaths(link).home, fs.realpathSync.native(real));
        assert.ok(resolvePaths(link).toolchains.startsWith(fs.realpathSync.native(real)));
    });

    test('crea la carpeta si no existe', async () => {
        const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-paths-'));
        const home = path.join(base, 'nueva');
        resolvePaths(home);
        assert.ok(fs.existsSync(home));
    });
});
