import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { ToolchainManager } from 'idemods-toolchain';
import { createSourceResolver, findArtifact, INIT_SCRIPT, LogClassifier, prepareGradle, runGradle } from '../src/index.js';

async function tmp(): Promise<string> {
    return fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-runner-'));
}

describe('clasificador de logs (RF-11)', () => {
    test('reconoce el nivel de las líneas de Minecraft', () => {
        const c = new LogClassifier();
        assert.equal(c.classify('[12:01:02] [Render thread/INFO] (Minecraft) Setting user: Dev').level, 'info');
        assert.equal(c.classify('[12:01:02] [main/WARN] (FabricLoader) Mod is old').level, 'warn');
        const error = c.classify('[12:01:02] [Render thread/ERROR] (Minecraft) Crash!');
        assert.equal(error.level, 'error');
        assert.equal(error.source, 'game');
    });

    test('no asusta con la traza informativa de ForgeGradle', () => {
        const c = new LogClassifier();
        assert.equal(c.classify('java.lang.Exception: Cache miss! Stacktrace for Information Only').level, 'debug');
        assert.equal(c.classify('\tat net.minecraftforge.mcmaven.impl.Mavenizer.checkCache(Mavenizer.java:94)').level, 'debug');
        assert.equal(c.classify('java.lang.IllegalStateException: de verdad').level, 'error');
        assert.equal(c.classify('\tat com.x.Mod.init(Mod.java:9)').level, 'error');
    });

    test('enlaza los errores de compilación con su archivo y línea', () => {
        const entry = new LogClassifier().classify('C:\\mods\\mimod\\src\\main\\java\\com\\x\\MiMod.java:12: error: cannot find symbol');
        assert.equal(entry.level, 'error');
        assert.deepEqual(entry.link, { path: 'C:\\mods\\mimod\\src\\main\\java\\com\\x\\MiMod.java', line: 12 });
        // El resumen final de Gradle repite el error con espacios delante.
        assert.equal(new LogClassifier().classify('  C:\\mods\\MiMod.java:3: error: x').link?.path, 'C:\\mods\\MiMod.java');
    });

    test('las trazas heredan el nivel de error y enlazan solo el código del usuario', () => {
        const c = new LogClassifier((cls, file) => cls.startsWith('com.ejemplo.') ? `/proyecto/src/main/java/com/ejemplo/${file}` : undefined);
        assert.equal(c.classify('[12:00:00] [main/INFO] (Minecraft) Loading').level, 'info');
        assert.equal(c.classify('java.lang.NullPointerException: Cannot invoke "String.length()"').level, 'error');
        const own = c.classify('\tat com.ejemplo.MiMod$Inner.onInitialize(MiMod.java:21)');
        assert.equal(own.level, 'error');
        assert.deepEqual(own.link, { path: '/proyecto/src/main/java/com/ejemplo/MiMod.java', line: 21 });
        const other = c.classify('\tat net.minecraft.client.main.Main.main(Main.java:200)');
        assert.equal(other.level, 'error');
        assert.equal(other.link, undefined);
        assert.equal(c.classify('\t... 12 more').level, 'error');
        assert.equal(c.classify('Caused by: java.lang.IllegalStateException: boom').level, 'error');
    });

    test('resume los mensajes de Gradle', () => {
        const c = new LogClassifier();
        assert.equal(c.classify('BUILD FAILED in 3s').level, 'error');
        assert.equal(c.classify('> Task :compileJava').level, 'debug');
        assert.equal(c.classify('BUILD SUCCESSFUL in 20s').level, 'debug');
        assert.equal(c.classify('1 warning').level, 'warn');
    });
});

describe('fuentes y artefactos', () => {
    test('encuentra el archivo fuente de una clase en src/main y src/client', async () => {
        const dir = await tmp();
        await fsp.mkdir(path.join(dir, 'src', 'client', 'java', 'com', 'x', 'client'), { recursive: true });
        await fsp.writeFile(path.join(dir, 'src', 'client', 'java', 'com', 'x', 'client', 'ModClient.java'), '');
        const resolve = createSourceResolver(dir);
        assert.equal(resolve('com.x.client.ModClient$1', 'ModClient.java'), path.join(dir, 'src', 'client', 'java', 'com', 'x', 'client', 'ModClient.java'));
        assert.equal(resolve('com.x.Missing', 'Missing.java'), undefined);
    });

    test('elige el .jar del mod e ignora los de fuentes', async () => {
        const dir = await tmp();
        const libs = path.join(dir, 'build', 'libs');
        await fsp.mkdir(libs, { recursive: true });
        await fsp.writeFile(path.join(libs, 'mimod-1.0.0-sources.jar'), 'src');
        await fsp.writeFile(path.join(libs, 'mimod-1.0.0.jar'), 'jar!');
        const artifact = await findArtifact(dir, ['-sources.jar']);
        assert.deepEqual(artifact, { path: path.join(libs, 'mimod-1.0.0.jar'), size: 4 });
        assert.equal(await findArtifact(await tmp(), []), undefined);
    });
});

describe('Java del juego', () => {
    function fakeToolchains(home: string): ToolchainManager {
        const jdk = (major: number) => ({ id: `jdk-${major}`, kind: 'jdk', major, version: `${major}.0.1`, dir: `jdk-${major}` });
        return {
            paths: { home },
            ensureDefaultJdk: async () => jdk(25),
            ensureJdk: async (major: number) => jdk(major),
            environmentFor: async (t: { major: number }, base: NodeJS.ProcessEnv = { PATH: '/bin' }) =>
                ({ ...base, JAVA_HOME: path.join(home, `jdk-${t.major}`) })
        } as unknown as ToolchainManager;
    }

    test('si coincide con el de Gradle no pide otro Java', async () => {
        const prepared = await prepareGradle(fakeToolchains(await tmp()), 25);
        assert.ok(!prepared.args.some(a => a.includes('java.installations.paths')));
        assert.ok(prepared.args.includes('-Porg.gradle.java.installations.auto-detect=false'), 'tampoco usa los del sistema');
        assert.equal(prepared.env.IDEMODS_GAME_JAVA_VERSION, undefined);
    });

    test('si es otro, lo instala y se lo indica a Gradle sin tocar el proyecto', async () => {
        const home = await tmp();
        const prepared = await prepareGradle(fakeToolchains(home), 21);
        assert.equal(prepared.env.IDEMODS_GAME_JAVA_VERSION, '21');
        assert.equal(prepared.env.JAVA_HOME, path.join(home, 'jdk-25'), 'Gradle sigue con el JDK por defecto');
        const script = prepared.args[prepared.args.indexOf('--init-script') + 1];
        assert.equal(await fsp.readFile(script, 'utf8'), INIT_SCRIPT);
        assert.ok(prepared.args.includes(`-Porg.gradle.java.installations.paths=${path.join(home, 'jdk-21')}`));
        assert.ok(prepared.args.includes('-Porg.gradle.java.installations.auto-download=false'));
    });
});

describe('ejecución de Gradle', () => {
    const isWindows = process.platform === 'win32';

    async function fakeGradle(body: { windows: string; posix: string }): Promise<string> {
        const dir = await tmp();
        if (isWindows) {
            await fsp.writeFile(path.join(dir, 'gradlew.bat'), `@echo off\r\n${body.windows}\r\n`);
        } else {
            await fsp.writeFile(path.join(dir, 'gradlew'), `#!/bin/sh\n${body.posix}\n`, { mode: 0o755 });
        }
        return dir;
    }

    test('pasa cada línea de salida y el código de salida', async () => {
        const dir = await fakeGradle({
            windows: 'echo hola %~1\r\necho Picked up JAVA_TOOL_OPTIONS: x 1>&2\r\necho adios 1>&2\r\nexit /b 3',
            posix: 'echo "hola $1"\necho "Picked up JAVA_TOOL_OPTIONS: x" >&2\necho adios >&2\nexit 3'
        });
        const lines: string[] = [];
        const run = runGradle({ projectDir: dir, args: ['build'], env: process.env, onLine: line => lines.push(line) });
        assert.equal(await run.done, 3);
        assert.deepEqual(lines.map(l => l.trim()).sort(), ['adios', 'hola build']);
    });

    test('quita los colores de terminal', async () => {
        const dir = await fakeGradle({ windows: 'echo \u001b[1m\u001b[92mDONE\u001b[23;0m listo', posix: 'printf "\\033[1m\\033[92mDONE\\033[23;0m listo\\n"' });
        const lines: string[] = [];
        await runGradle({ projectDir: dir, args: [], env: process.env, onLine: line => lines.push(line.trim()) }).done;
        assert.deepEqual(lines, ['DONE listo']);
    });

    test('admite espacios y símbolos en las rutas y los argumentos', async () => {
        const base = await fakeGradle({ windows: 'echo [%~1] [%~2]', posix: 'echo "[$1] [$2]"' });
        const dir = path.join(path.dirname(base), `${path.basename(base)} José & (Ana)`);
        await fsp.rename(base, dir);
        const lines: string[] = [];
        const run = runGradle({ projectDir: dir, args: ['--init-script', 'C:\\Users\\Ana y Leo\\x.gradle'], env: process.env, onLine: line => lines.push(line.trim()) });
        assert.equal(await run.done, 0);
        assert.deepEqual(lines, ['[--init-script] [C:\\Users\\Ana y Leo\\x.gradle]']);
    });

    test('stop() detiene Gradle y sus procesos hijos', async () => {
        const dir = await fakeGradle({
            windows: 'echo empezando\r\nping -n 60 127.0.0.1 > nul',
            posix: 'echo empezando\nsleep 60'
        });
        const lines: string[] = [];
        const run = runGradle({ projectDir: dir, args: [], env: process.env, onLine: line => lines.push(line) });
        while (!lines.length) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        const started = Date.now();
        await run.stop();
        assert.ok(Date.now() - started < 10_000, 'se detiene sin esperar a que termine');
    });
});
