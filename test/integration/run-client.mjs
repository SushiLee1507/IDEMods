/**
 * Prueba real de RF-08: crea un mod, lanza Minecraft con `runClient` y espera a que
 * el mod escriba su mensaje de carga en el log. Después cierra el juego.
 *
 *   node test/integration/run-client.mjs 26.3 1.21.1
 *
 * Abre la ventana de Minecraft unos segundos. La primera vez descarga el juego y sus
 * recursos (varios cientos de MB), así que puede tardar bastante.
 */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    createModuleContextFactory, createSourceResolver, LogClassifier, ModuleHost, prepareGradle, prepareLaunch, ProjectManager, runGradle
} from 'idemods-projects';
import { ToolchainManager } from 'idemods-toolchain';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const projects = new ProjectManager({
    host: new ModuleHost({ searchPaths: [path.join(root, 'modules')], createContext: createModuleContextFactory() })
});
const toolchains = new ToolchainManager();
const versions = process.argv.slice(2);
if (!versions.length) {
    versions.push((await projects.listGameVersions('fabric', false))[0].id);
}
// Con espacio y tilde a propósito: muchos usuarios de Windows los tienen en su carpeta.
const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'idemods José '));
const results = [];

for (const version of versions) {
    const slug = version.replace(/[^a-z0-9]/gi, '');
    const started = Date.now();
    const row = { version, java: '?', loaded: false, errors: 0, seconds: 0, detail: '' };
    try {
        const info = await projects.createProject({
            name: `Prueba ${version}`, modId: `prueba-${slug}`, packageName: `com.idemods.prueba${slug}`, loader: 'fabric', minecraftVersion: version
        }, work);
        row.java = String(info.dependencies.java);
        let lastStep = -1;
        const prepared = await prepareGradle(toolchains, info.dependencies.java, event => {
            if (event.phase === 'downloading' && event.total) {
                const step = Math.floor((event.received ?? 0) / event.total * 4);
                if (step !== lastStep) {
                    lastStep = step;
                    console.log(`[${version}] descargando ${event.toolchain}: ${step * 25}%`);
                }
            }
        });
        console.log(`[${version}] Gradle con Java ${prepared.gradleJava}, juego con Java ${prepared.gameJava}; lanzando…`);
        const { env } = await prepareLaunch(toolchains, prepared, info.dir, info.tasks.run);
        const classifier = new LogClassifier(createSourceResolver(info.dir));
        const log = [];
        let handle;
        const loaded = new Promise(resolve => {
            handle = runGradle({
                projectDir: info.dir,
                args: [info.tasks.run, ...prepared.args, '--no-daemon'],
                env,
                onLine: line => {
                    const entry = classifier.classify(line);
                    log.push(`[${entry.level}] ${line}`);
                    if (entry.level === 'error') {
                        row.errors++;
                    }
                    if (line.includes('se ha cargado')) {
                        console.log(`[${version}] ${line.trim()}`);
                        resolve(true);
                    }
                }
            });
            handle.done.then(() => resolve(false));
        });
        const timeout = new Promise(resolve => setTimeout(() => resolve(false), 20 * 60_000));
        row.loaded = await Promise.race([loaded, timeout]);
        if (row.loaded) {
            await new Promise(resolve => setTimeout(resolve, 15_000));
        }
        await handle.stop();
        const logFile = path.join(work, `run-${slug}.log`);
        await fsp.writeFile(logFile, log.join('\n'));
        row.detail = logFile;
    } catch (error) {
        row.detail = error instanceof Error ? error.message : String(error);
    }
    row.seconds = Math.round((Date.now() - started) / 1000);
    console.log(`[${version}] ${row.loaded ? 'OK: el mod se cargó en el juego' : 'FALLÓ'} (${row.seconds}s)\n`);
    results.push(row);
}

console.table(results);
process.exit(results.every(r => r.loaded) ? 0 : 1);
