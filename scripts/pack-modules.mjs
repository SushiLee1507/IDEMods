/**
 * Prepara los módulos para publicarlos aparte del IDE (RF-16): un .zip por módulo y
 * `modules.json`, el índice con el que IDEMods sabe si hay versiones nuevas.
 *
 *   npm run pack:modules        deja todo en dist-modules/
 *
 * Los IDE instalados solo actualizan un módulo si sube la versión de su module.json.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'dist-modules');
await fsp.rm(output, { recursive: true, force: true });
await fsp.mkdir(output);

/** Lo mismo que incluye el instalador (electron-builder.yml). */
async function moduleFiles(dir) {
    const files = (await fsp.readdir(dir)).filter(f => ['module.json', 'package.json', 'catalog.json'].includes(f) || f.endsWith('-meta.json'));
    files.push('dist/index.js');
    const wrapper = await fsp.readdir(path.join(dir, 'dist', 'wrapper')).catch(() => []);
    return [...files, ...wrapper.map(f => `dist/wrapper/${f}`)];
}

const modules = [];
for (const name of (await fsp.readdir(path.join(root, 'modules'))).sort()) {
    const dir = path.join(root, 'modules', name);
    const manifest = JSON.parse(await fsp.readFile(path.join(dir, 'module.json'), 'utf8'));
    const file = `${manifest.id}-${manifest.version}.zip`;
    const zip = new yazl.ZipFile();
    for (const entry of await moduleFiles(dir)) {
        zip.addFile(path.join(dir, entry), entry);
    }
    zip.end();
    const target = path.join(output, file);
    await pipeline(zip.outputStream, fs.createWriteStream(target));
    const content = await fsp.readFile(target);
    modules.push({
        id: manifest.id, version: manifest.version, displayName: manifest.displayName, apiVersion: manifest.apiVersion,
        file, sha256: crypto.createHash('sha256').update(content).digest('hex'), size: content.length
    });
}
await fsp.writeFile(path.join(output, 'modules.json'), `${JSON.stringify({ modules }, undefined, 2)}\n`);
console.table(modules.map(({ id, version, size }) => ({ id, version, KB: Math.round(size / 1024) })));
