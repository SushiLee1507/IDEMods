/**
 * Prueba de matriz (RF-02, RF-03, RF-07): para cada loader, crea un proyecto en varias
 * versiones de Minecraft, le añade todas las plantillas de Acceso rápido y comprueba que
 * `gradlew build` genera el .jar sin editar nada.
 *
 *   npm run test:matrix                                  todos los loaders
 *   npm run test:matrix -- quilt neoforge:1.21.1         un loader, o una versión suya
 *   npm run test:matrix -- --all forge                   todas sus versiones estables
 *   npm run test:matrix -- --jobs=3 --compile --plain    en paralelo, sin .jar, sin plantillas
 *   npm run test:matrix -- --libraries fabric:1.21.1     añade además las librerías comunes
 *
 * Usa la red real y el JDK y la caché de Gradle de IDEMods (%LOCALAPPDATA%\IDEMods).
 * La primera vez descarga Gradle y Minecraft, así que tarda varios minutos.
 */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPILE_TASK, createModuleContextFactory, findArtifact, ModuleHost, prepareGradle, ProjectManager, QuickAccess, runGradle } from 'idemods-projects';
import { ToolchainManager } from 'idemods-toolchain';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const host = new ModuleHost({ searchPaths: [path.join(root, 'modules')], createContext: createModuleContextFactory() });
const projects = new ProjectManager({ host });

const options = process.argv.slice(2).filter(a => a.startsWith('--'));
const requested = process.argv.slice(2).filter(a => !a.startsWith('--'));
const has = name => options.includes(name);
const jobs = Number(options.find(o => o.startsWith('--jobs='))?.slice(7) ?? 2);

const targets = [];
for (const item of requested.length ? requested : (await projects.listLoaders()).map(l => l.id)) {
    const [loader, version] = item.split(':');
    if (version) {
        targets.push({ loader, version });
        continue;
    }
    const stable = (await projects.listGameVersions(loader, false)).map(v => v.id).filter(v => v !== '1.20' && !/^1\.1\d(\.|$)/.test(v));
    // La más antigua con plantillas, una intermedia y la última.
    const chosen = has('--all') ? stable : [stable.at(-1), '1.21.1', stable[0]];
    targets.push(...[...new Set(chosen)].filter(v => stable.includes(v)).map(v => ({ loader, version: v })));
}
console.log(targets.map(t => `${t.loader}:${t.version}`).join('  '));

const toolchains = new ToolchainManager();
await toolchains.ensureDefaultJdk();
const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-matrix-'));
console.log(`Carpeta de trabajo: ${work}\n`);

const results = [];
async function check({ loader, version }) {
    const slug = `${loader}${version.replace(/[^a-z0-9]/gi, '')}`;
    const started = Date.now();
    const row = { loader, version, java: '?', ok: false, detail: '' };
    try {
        const info = await projects.createProject({
            name: `Matriz ${version}`, modId: `matriz_${slug}`, packageName: `com.idemods.${slug}`, loader, minecraftVersion: version
        }, work);
        row.java = info.dependencies.java;
        const quickAccess = new QuickAccess(projects);
        for (const template of has('--plain') ? [] : await quickAccess.listTemplates(info.dir)) {
            const { manualSteps } = await quickAccess.create(info.dir, {
                templateId: template.id, name: template.example.es, elementId: `prueba_${template.id.replace(/-/g, '_')}`, locale: 'es'
            });
            if (manualSteps.length) {
                throw new Error(`La plantilla ${template.id} no se registró sola`);
            }
        }
        if (has('--libraries')) {
            const available = await projects.listLibraries(info.dir);
            row.libraries = available.filter(l => l.version).length;
            await projects.setLibraries(info.dir, available.filter(l => l.version).map(l => l.id));
        }
        const log = [];
        const prepared = await prepareGradle(toolchains, info.dependencies.java);
        const task = has('--compile') ? COMPILE_TASK : info.tasks.build;
        const run = runGradle({
            projectDir: info.dir, args: [...prepared.args, task, '--no-daemon', '--stacktrace'], env: prepared.env, onLine: line => log.push(line)
        });
        const timer = setTimeout(() => run.stop(), 30 * 60_000);
        const code = await run.done;
        clearTimeout(timer);
        const logFile = path.join(work, `${slug}.log`);
        await fsp.writeFile(logFile, log.join('\n'));
        const jar = has('--compile') ? { path: 'compila' } : await findArtifact(info.dir, info.tasks.excludeArtifactSuffixes);
        row.ok = code === 0 && !!jar;
        row.detail = row.ok ? path.basename(jar.path) : `gradle salió con ${code}; log: ${logFile}`;
    } catch (error) {
        row.detail = error instanceof Error ? error.message : String(error);
    }
    row.seconds = Math.round((Date.now() - started) / 1000);
    console.log(`[${loader} ${version}] ${row.ok ? 'OK' : 'FALLÓ'} en ${row.seconds}s: ${row.detail}`);
    results.push(row);
}
const queue = [...targets];
await Promise.all(Array.from({ length: jobs }, async () => {
    while (queue.length) {
        await check(queue.shift());
    }
}));

console.table(results);
process.exit(results.every(r => r.ok) ? 0 : 1);
