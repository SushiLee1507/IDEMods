/**
 * Empaqueta un módulo en un solo archivo: `dist/index.js`. Así la carpeta del módulo se
 * basta a sí misma y se puede instalar o actualizar sin node_modules (RF-16, RF-17).
 *
 *   node ../../scripts/bundle-module.mjs [--wrapper]     (desde la carpeta del módulo)
 *
 * --wrapper copia además el Gradle wrapper que los loaders ponen en cada proyecto.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await esbuild.build({
    entryPoints: ['src/index.ts'],
    outfile: 'dist/index.js',
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    logLevel: 'warning'
});
if (process.argv.includes('--wrapper')) {
    await fsp.cp(path.join(root, 'packages', 'idemods-loader-kit', 'assets', 'wrapper'), path.join('dist', 'wrapper'), { recursive: true });
}
