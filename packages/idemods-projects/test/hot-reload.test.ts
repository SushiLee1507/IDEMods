import assert from 'node:assert/strict';
import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { ToolchainManager } from 'idemods-toolchain';
import { changedClasses, ensureAgentJar, findFreePort, HotReloadServer, scanClasses } from '../src/index.js';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach(clean => clean()));

async function tmp(): Promise<string> {
    return fsp.mkdtemp(path.join(os.tmpdir(), 'idemods reload-'));
}

async function until(condition: () => boolean, message: string): Promise<void> {
    const deadline = Date.now() + 20_000;
    while (!condition()) {
        assert.ok(Date.now() < deadline, message);
        await new Promise(resolve => setTimeout(resolve, 25));
    }
}

async function startServer(dir: string): Promise<{ server: HotReloadServer; config: string; port: number; token: string }> {
    const server = new HotReloadServer();
    cleanups.push(() => server.dispose());
    const config = path.join(dir, 'reload.properties');
    await server.start(config);
    const text = await fsp.readFile(config, 'utf8');
    return { server, config, port: Number(/port=(\d+)/.exec(text)![1]), token: /token=(\w+)/.exec(text)![1] };
}

describe('servidor de recarga en caliente', () => {
    test('sin el juego conectado lo dice en vez de fallar', async () => {
        const { server } = await startServer(await tmp());
        assert.deepEqual(await server.reload([]), { status: 'not-connected' });
    });

    test('rechaza una conexión sin la clave', async () => {
        const { server, port } = await startServer(await tmp());
        const socket = net.connect(port, '127.0.0.1', () => socket.write('HELLO otra-clave\n'));
        await new Promise<void>(resolve => {
            socket.on('close', () => resolve());
            socket.on('error', () => undefined);
        });
        assert.equal(server.connected, false);
    });

    test('si el juego se cierra a mitad de una recarga, responde enseguida', async () => {
        const { server, port, token } = await startServer(await tmp());
        const socket = net.connect(port, '127.0.0.1', () => socket.write(`HELLO ${token}\n`));
        socket.on('data', () => socket.destroy());
        await until(() => server.connected, 'debe aceptar la clave correcta');
        assert.deepEqual(await server.reload([{ className: 'a.B', file: 'x', hash: '1' }]), { status: 'not-connected' });
    });
});

test('findFreePort evita un puerto ocupado', async () => {
    const busy = net.createServer();
    await new Promise<void>(resolve => busy.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => busy.close());
    const { port } = busy.address() as net.AddressInfo;
    const chosen = await findFreePort(port);
    assert.ok(chosen > 0 && chosen !== port);
});

async function findJavaHome(): Promise<string | undefined> {
    const manager = new ToolchainManager();
    const { ready, defaultJdk } = await manager.status();
    const candidates = [ready && defaultJdk ? path.join(manager.paths.toolchains, defaultJdk.dir) : undefined, process.env.JAVA_HOME];
    return candidates.find(home => home && ['javac', 'javac.exe'].some(name => fs.existsSync(path.join(home, 'bin', name))));
}

describe('RF-10: recarga en un programa Java real', async () => {
    const javaHome = await findJavaHome();

    test('aplica cambios dentro de métodos y avisa de los estructurales', { skip: javaHome ? false : 'no hay un JDK' }, async () => {
        const dir = await tmp();
        const tool = (name: string): string => path.join(javaHome!, 'bin', name);
        const classes = path.join(dir, 'build', 'classes', 'java', 'main');
        const source = path.join(dir, 'Juego.java');
        // Con una lambda a propósito: es lo que rompía la recarga con otro compilador.
        const compile = async (value: string, extra = ''): Promise<void> => {
            await fsp.writeFile(source, `package demo;
public class Juego {
    static String mensaje() { java.util.function.Supplier<String> s = () -> "${value}"; return s.get(); }
    ${extra}
    public static void main(String[] args) throws Exception {
        while (true) { System.out.println(mensaje()); Thread.sleep(30); }
    }
}`);
            execFileSync(tool('javac'), ['-d', classes, source]);
        };
        await compile('version-uno');

        const { server, config } = await startServer(dir);
        const agent = await ensureAgentJar(path.join(dir, 'agente'), javaHome!);
        assert.equal(await ensureAgentJar(path.join(dir, 'agente'), javaHome!), agent, 'reutiliza el .jar ya compilado');

        const child: ChildProcess = spawn(tool('java'), [`-javaagent:${agent}=${config}`, '-cp', classes, 'demo.Juego']);
        cleanups.push(() => child.kill());
        let output = '';
        child.stdout!.on('data', data => { output += data; });
        await until(() => server.connected && output.includes('version-uno'), 'el programa debe arrancar y conectarse');

        const first = await scanClasses(dir);
        await compile('version-dos');
        const second = await scanClasses(dir);
        assert.deepEqual(changedClasses(first, second).map(c => c.className), ['demo.Juego']);
        assert.deepEqual(await server.reload(changedClasses(first, second)), { status: 'ok', reloaded: 1, pending: 0 });
        await until(() => output.includes('version-dos'), 'el programa debe usar el código nuevo');

        await compile('version-tres', 'static int nuevoCampo = 1; static int nuevoMetodo() { return nuevoCampo; }');
        const structural = await server.reload(changedClasses(second, await scanClasses(dir)));
        assert.equal(structural.status, 'structural');
        assert.equal(child.exitCode, null, 'el programa sigue vivo');
        assert.ok(!output.includes('version-tres'));
    });

    test('encuentra las clases que ForgeGradle junta con los recursos', async () => {
        const dir = await tmp();
        const main = path.join(dir, 'build', 'sourceSets', 'main');
        await fsp.mkdir(path.join(main, 'demo'), { recursive: true });
        await fsp.writeFile(path.join(main, 'demo', 'Mod.class'), 'x');
        await fsp.writeFile(path.join(main, 'pack.mcmeta'), '{}');
        assert.deepEqual([...(await scanClasses(dir)).keys()], ['demo.Mod']);
    });
});
