/**
 * Prueba de matriz (RF-02, RF-03, RF-07): para Fabric, crea un proyecto en una versión
 * antigua, una intermedia y la última, le añade todas las plantillas de Acceso rápido
 * y comprueba que `gradlew build` genera el .jar sin editar nada.
 *
 *   npm run test:matrix
 *   npm run test:matrix -- 1.20.1 26.3     (versiones concretas)
 *
 * Usa la red real y el JDK y la caché de Gradle de IDEMods (%LOCALAPPDATA%\IDEMods).
 * La primera vez descarga Gradle y Minecraft, así que tarda varios minutos.
 */
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModuleContextFactory, ModuleHost, ProjectManager, QuickAccess } from 'idemods-projects';
import { ToolchainManager } from 'idemods-toolchain';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const host = new ModuleHost({ searchPaths: [path.join(root, 'modules')], createContext: createModuleContextFactory() });
const projects = new ProjectManager({ host });

const latest = (await projects.listGameVersions('fabric', false))[0].id;
const requested = process.argv.slice(2);
const versions = [...new Set(requested.length ? requested : ['1.20.1', '1.21.1', latest])];
console.log(`Versiones: ${versions.join(', ')}`);

const toolchains = new ToolchainManager();
const jdk = await toolchains.ensureDefaultJdk();
const env = await toolchains.environmentFor(jdk);
console.log(`Gradle se ejecuta con ${jdk.id} (${jdk.version})`);

const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-matrix-'));
console.log(`Carpeta de trabajo: ${work}\n`);

function gradle(dir, args, logFile) {
    return new Promise(resolve => {
        // Ruta completa: Windows puede tener desactivada la búsqueda en la carpeta actual.
        const isWindows = process.platform === 'win32';
        const script = path.join(dir, isWindows ? 'gradlew.bat' : 'gradlew');
        const child = isWindows
            ? spawn(`"${script}"`, args, { cwd: dir, env, windowsHide: true, shell: true })
            : spawn(script, args, { cwd: dir, env });
        const chunks = [];
        child.stdout.on('data', d => chunks.push(d));
        child.stderr.on('data', d => chunks.push(d));
        const timer = setTimeout(() => child.kill(), 30 * 60_000);
        child.on('close', async code => {
            clearTimeout(timer);
            await fsp.writeFile(logFile, Buffer.concat(chunks));
            resolve(code);
        });
    });
}

const results = [];
for (const version of versions) {
    const slug = version.replace(/[^a-z0-9]/gi, '');
    const started = Date.now();
    const row = { version, java: '?', ok: false, detail: '' };
    try {
        const info = await projects.createProject({
            name: `Matriz ${version}`,
            modId: `matriz-${slug}`,
            packageName: `com.idemods.matriz${slug}`,
            loader: 'fabric',
            minecraftVersion: version
        }, work);
        row.java = String(info.dependencies.java);
        const quickAccess = new QuickAccess(projects);
        for (const template of await quickAccess.listTemplates(info.dir)) {
            const { manualSteps } = await quickAccess.create(info.dir, {
                templateId: template.id, name: template.example.es, elementId: `prueba_${template.id.replace(/-/g, '_')}`, locale: 'es'
            });
            if (manualSteps.length) {
                throw new Error(`La plantilla ${template.id} no se registró sola`);
            }
        }
        console.log(`[${version}] proyecto creado (Java ${info.dependencies.java}); compilando…`);
        const logFile = path.join(work, `build-${slug}.log`);
        const code = await gradle(info.dir, ['build', '--no-daemon', '--stacktrace'], logFile);
        const libs = await fsp.readdir(path.join(info.dir, 'build', 'libs')).catch(() => []);
        const jar = libs.find(f => f.endsWith('.jar') && !info.tasks.excludeArtifactSuffixes.some(s => f.endsWith(s)));
        row.ok = code === 0 && !!jar;
        row.detail = row.ok ? jar : `gradle salió con ${code}; log: ${logFile}`;
    } catch (error) {
        row.detail = error instanceof Error ? error.message : String(error);
    }
    row.seconds = Math.round((Date.now() - started) / 1000);
    console.log(`[${version}] ${row.ok ? 'OK' : 'FALLÓ'} en ${row.seconds}s: ${row.detail}\n`);
    results.push(row);
}

console.table(results);
process.exit(results.every(r => r.ok) ? 0 : 1);
