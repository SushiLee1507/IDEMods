/**
 * Prueba de integración real (descarga ~200 MB). No corre en `npm test`.
 *
 *   npm run test:integration -w idemods-toolchain
 *
 * 1. Guarda el PATH del sistema y del usuario y la salida de `java -version`.
 * 2. Instala el JDK que pide la última versión de Minecraft en una carpeta temporal.
 * 3. Comprueba que el JDK arranca y que el PATH y `java -version` NO cambiaron (RNF-07).
 */
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolvePaths, runJavaVersion, ToolchainManager } from '../src/index.js';

const run = promisify(execFile);

async function systemPath(): Promise<string> {
    if (process.platform !== 'win32') {
        return process.env.PATH ?? '';
    }
    const read = async (key: string): Promise<string> => {
        try {
            return (await run('reg', ['query', key, '/v', 'Path'])).stdout.trim();
        } catch {
            return '';
        }
    };
    return `${await read('HKCU\\Environment')}\n${await read('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment')}`;
}

async function systemJava(): Promise<string> {
    try {
        const { stdout, stderr } = await run('java', ['-version'], { windowsHide: true });
        return `${stdout}${stderr}`.trim();
    } catch (error) {
        return `(sin java en el PATH: ${(error as NodeJS.ErrnoException).code ?? 'error'})`;
    }
}

const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-integration-'));
console.log(`Carpeta temporal: ${home}`);
const before = { path: await systemPath(), java: await systemJava() };

const manager = new ToolchainManager({ paths: resolvePaths(home) });
let lastPercent = -1;
const jdk = await manager.ensureDefaultJdk(event => {
    if (event.phase === 'downloading' && event.total) {
        const percent = Math.floor((event.received ?? 0) / event.total * 100);
        if (percent % 10 === 0 && percent !== lastPercent) {
            lastPercent = percent;
            console.log(`  descargando ${event.toolchain}: ${percent}%`);
        }
    } else if (event.phase !== 'downloading') {
        console.log(`  ${event.toolchain}: ${event.phase}`);
    }
});
console.log(`JDK instalado: ${jdk.id} (${jdk.version}) en ${path.join(home, 'toolchains', jdk.dir)}`);

const env = await manager.environmentFor(jdk);
console.log(`java -version del JDK de IDEMods:\n${await runJavaVersion(env.JAVA_HOME!)}`);

const report = await manager.diagnose();
const after = { path: await systemPath(), java: await systemJava() };

const failures: string[] = [];
if (!report.ok) {
    failures.push(`el diagnóstico encontró problemas: ${JSON.stringify(report.issues)}`);
}
if (after.path !== before.path) {
    failures.push('el PATH del sistema cambió');
}
if (after.java !== before.java) {
    failures.push(`java -version del sistema cambió:\nantes: ${before.java}\ndespués: ${after.java}`);
}

await fsp.rm(home, { recursive: true, force: true });
if (failures.length) {
    console.error(`FALLÓ:\n- ${failures.join('\n- ')}`);
    process.exit(1);
}
console.log('OK: JDK instalado y verificado; PATH y java del sistema sin cambios (RNF-07).');
