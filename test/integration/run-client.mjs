/**
 * Prueba real de RF-08 a RF-11 con cualquier loader: crea un mod con todas las plantillas,
 * abre Minecraft, espera al menú principal, comprueba que no hay errores en el log y
 * cambia código en caliente. Con --debug, además, se para en un breakpoint.
 *
 *   npm run test:run -- fabric:26.3 neoforge:1.21.1
 *   npm run test:run -- --debug --jobs=2 forge:1.20.1 quilt:1.21.1
 *
 * Abre la ventana de Minecraft unos segundos. La primera vez descarga el juego y sus
 * recursos (varios cientos de MB), así que puede tardar bastante.
 */
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    changedClasses, COMPILE_TASK, createModuleContextFactory, createSourceResolver, findFreePort, HotReloadServer, LogClassifier, ModuleHost, prepareGradle,
    prepareLaunch, ProjectManager, QuickAccess, runGradle, scanClasses
} from 'idemods-projects';
import { ToolchainManager } from 'idemods-toolchain';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const projects = new ProjectManager({
    host: new ModuleHost({ searchPaths: [path.join(root, 'modules')], createContext: createModuleContextFactory() })
});
const toolchains = new ToolchainManager();
const options = process.argv.slice(2).filter(a => a.startsWith('--'));
const targets = process.argv.slice(2).filter(a => !a.startsWith('--')).map(a => a.split(':'));
if (!targets.length) {
    targets.push(...(await projects.listLoaders()).map(l => [l.id]));
}
const jobs = Number(options.find(o => o.startsWith('--jobs='))?.slice(7) ?? 1);
const debug = options.includes('--debug');
// Con espacio y tilde a propósito: muchos usuarios de Windows los tienen en su carpeta.
const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'idemods José '));
console.log(`Carpeta de trabajo: ${work}`);
const results = [];

/** Promesa que se puede resolver desde fuera; caduca para no esperar para siempre. */
function signal(minutes) {
    let fire;
    const promise = new Promise(resolve => { fire = resolve; });
    const timer = setTimeout(() => fire(false), minutes * 60_000);
    timer.unref();
    return { promise, fire };
}

/** Pone un breakpoint con `jdb`, el depurador del JDK, y espera a que el juego se pare en él. */
async function hitBreakpoint(javaHome, port, className, method) {
    const jdb = spawn(path.join(javaHome, 'bin', 'jdb'), ['-J-Duser.language=en', '-connect', `com.sun.jdi.SocketAttach:hostname=127.0.0.1,port=${port}`]);
    const hit = signal(4);
    let output = '';
    let ready = false;
    jdb.stdout.on('data', chunk => {
        output += chunk;
        // Hasta que jdb no muestra el hilo parado, ignora `cont` y el juego se queda esperando.
        if (!ready && /\w+\[1\] $/.test(output)) {
            ready = true;
            jdb.stdin.write(`stop in ${className}.${method}\ncont\n`);
        }
        if (output.includes('Breakpoint hit')) {
            hit.fire(true);
        }
    });
    jdb.on('exit', () => hit.fire(false));
    const ok = await hit.promise;
    jdb.stdin.write(`clear ${className}.${method}\ncont\n`);
    setTimeout(() => jdb.stdin.end('exit\n'), 1000);
    return ok;
}

async function check([loader, requested]) {
    const version = requested ?? (await projects.listGameVersions(loader, false))[0].id;
    const slug = `${loader}${version.replace(/[^a-z0-9]/gi, '')}`;
    const say = text => console.log(`[${loader} ${version}] ${text}`);
    const started = Date.now();
    const row = { loader, version, java: '?', ok: false, menu: false, recarga: '-', depurar: '-', errores: 0, detalle: '' };
    let handle;
    let server;
    const log = [];
    try {
        const info = await projects.createProject({
            name: `Prueba ${version}`, modId: `prueba_${slug}`, packageName: `com.idemods.prueba${slug}`, loader, minecraftVersion: version
        }, work);
        row.java = String(info.dependencies.java);
        const quickAccess = new QuickAccess(projects);
        for (const template of await quickAccess.listTemplates(info.dir)) {
            await quickAccess.create(info.dir, { templateId: template.id, name: template.example.es, elementId: `prueba_${template.id.replace(/-/g, '_')}`, locale: 'es' });
        }
        const prepared = await prepareGradle(toolchains, info.dependencies.java);
        const debugPort = debug ? await findFreePort(5005 + results.length + Math.floor(Math.random() * 500)) : undefined;
        const task = debug ? info.tasks.debug : info.tasks.run;
        const launch = await prepareLaunch(toolchains, prepared, info.dir, task, debugPort);
        const connected = signal(15);
        const loaded = signal(15);
        const menu = signal(15);
        const listening = signal(15);
        server = new HotReloadServer(() => connected.fire(true));
        await server.start(launch.reloadConfig);
        const classifier = new LogClassifier(createSourceResolver(info.dir));
        let systemTrace = false;
        say('lanzando…');
        handle = runGradle({
            projectDir: info.dir, args: [task, ...prepared.args, '--no-daemon'], env: launch.env,
            onLine: line => {
                const entry = classifier.classify(line);
                log.push(`[${entry.level}] ${line}`);
                if (entry.level === 'error' && !/^\s/.test(line) && /Perflib|oshi|SystemInfoProvider|Realms|authlib|MinecraftClientHttp|user properties/.test(line)) {
                    // Minecraft no pudo leer datos de este Windows o entrar en Realms sin cuenta: no es cosa del mod.
                    systemTrace = true;
                } else if (line.trim() && !/^\s+(at|\.\.\.) |^(Caused by: )?[a-z][\w.]+\.\w+(Exception|Error)\b/.test(line)) {
                    systemTrace = false;
                }
                if (entry.level === 'error' && !systemTrace) {
                    row.errores++;
                }
                if (line.includes('se ha cargado')) {
                    loaded.fire(true);
                }
                if (line.includes('Sound engine started')) {
                    menu.fire(true);
                }
                if (line.startsWith('Listening for transport dt_socket')) {
                    listening.fire(true);
                }
            }
        });
        handle.done.then(() => [connected, loaded, menu, listening].forEach(s => s.fire(false)));

        const main = (await (await projects.host.getLoader(loader)).codeLayout(info.dir)).main;
        if (debug && await listening.promise) {
            const className = main.file.slice('src/main/java/'.length, -'.java'.length).replaceAll('/', '.');
            row.depurar = await hitBreakpoint(prepared.javaHome, debugPort, className, main.method) ? 'sí' : 'no';
        }
        row.menu = await loaded.promise && await menu.promise && await connected.promise;
        if (row.menu) {
            await new Promise(resolve => setTimeout(resolve, 5000));
            const before = await scanClasses(info.dir);
            const file = path.join(info.dir, main.file);
            await fsp.writeFile(file, (await fsp.readFile(file, 'utf8')).replace('se ha cargado', 'cambió en caliente'));
            const compiled = await runGradle({ projectDir: info.dir, args: [COMPILE_TASK, ...prepared.args], env: prepared.env, onLine: line => log.push(`[compilar] ${line}`) }).done;
            const changed = changedClasses(before, await scanClasses(info.dir));
            const result = compiled === 0 && changed.length ? await server.reload(changed) : { status: `sin compilar (${compiled}, ${changed.length})` };
            row.recarga = result.status;
        }
        row.ok = row.menu && row.recarga === 'ok' && row.errores === 0 && row.depurar !== 'no';
    } catch (error) {
        row.detalle = error instanceof Error ? error.message : String(error);
    } finally {
        await handle?.stop();
        server?.dispose();
    }
    const logFile = path.join(work, `${slug}.log`);
    await fsp.writeFile(logFile, log.join('\n'));
    row.detalle ||= path.basename(logFile);
    row.segundos = Math.round((Date.now() - started) / 1000);
    say(row.ok ? 'OK' : 'FALLÓ');
    results.push(row);
}

await toolchains.ensureDefaultJdk();
const queue = [...targets];
await Promise.all(Array.from({ length: jobs }, async () => {
    while (queue.length) {
        await check(queue.shift());
    }
}));
console.table(results);
process.exit(results.every(r => r.ok) ? 0 : 1);
