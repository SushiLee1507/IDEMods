import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

export type ReloadResult =
    /** `reloaded`: clases sustituidas; `pending`: aún no cargadas, se usarán al cargarse. */
    | { status: 'ok'; reloaded: number; pending: number }
    /** Cambió la estructura (métodos, campos…): Java necesita reiniciar el juego. */
    | { status: 'structural'; detail: string }
    | { status: 'error'; detail: string }
    | { status: 'not-connected' };

export interface ClassFile {
    className: string;
    file: string;
    hash: string;
}

/** Dónde deja Gradle las clases, una carpeta por conjunto. ForgeGradle las junta con los recursos en `sourceSets`. */
const CLASS_ROOTS = [['classes', 'java'], ['sourceSets']];

/** Clases compiladas del proyecto, sin las de pruebas. */
export async function scanClasses(projectDir: string): Promise<Map<string, ClassFile>> {
    const result = new Map<string, ClassFile>();
    const roots = (await Promise.all(CLASS_ROOTS.map(async parts => {
        const base = path.join(projectDir, 'build', ...parts);
        const sets = await fsp.readdir(base, { withFileTypes: true }).catch(() => []);
        return sets.filter(set => set.isDirectory() && set.name !== 'test').map(set => path.join(base, set.name));
    }))).flat();
    for (const root of roots) {
        const walk = async (dir: string): Promise<void> => {
            for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
                const file = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    await walk(file);
                } else if (entry.name.endsWith('.class')) {
                    const className = path.relative(root, file).slice(0, -'.class'.length).split(path.sep).join('.');
                    const hash = crypto.createHash('sha256').update(await fsp.readFile(file)).digest('hex');
                    result.set(className, { className, file, hash });
                }
            }
        };
        await walk(root);
    }
    return result;
}

export function changedClasses(before: Map<string, ClassFile>, after: Map<string, ClassFile>): ClassFile[] {
    return [...after.values()].filter(c => before.get(c.className)?.hash !== c.hash);
}

/** Lado de IDEMods de la recarga en caliente: espera al agente del juego y le envía clases. */
export class HotReloadServer {
    protected readonly token = crypto.randomBytes(24).toString('hex');
    protected socket: net.Socket | undefined;
    protected waiting: ((result: ReloadResult) => void) | undefined;
    protected server: net.Server | undefined;

    /** `onConnect` avisa cuando el juego está listo para recibir cambios. */
    constructor(protected readonly onConnect: () => void = () => undefined) { }

    get connected(): boolean {
        return !!this.socket;
    }

    /** Empieza a escuchar (solo en este PC) y escribe el archivo que lee el agente. */
    async start(configFile: string): Promise<void> {
        const server = net.createServer(socket => this.accept(socket));
        this.server = server;
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        const { port } = server.address() as net.AddressInfo;
        await fsp.mkdir(path.dirname(configFile), { recursive: true });
        await fsp.writeFile(configFile, `port=${port}\ntoken=${this.token}\n`, { mode: 0o600 });
    }

    reload(classes: ClassFile[], timeoutMs = 30_000): Promise<ReloadResult> {
        const socket = this.socket;
        if (!socket) {
            return Promise.resolve({ status: 'not-connected' });
        }
        if (this.waiting) {
            return Promise.resolve({ status: 'error', detail: 'Ya hay una recarga en curso' });
        }
        return new Promise(resolve => {
            const timer = setTimeout(() => {
                // Sin respuesta no se sabe en qué estado quedó: se corta para no mezclar respuestas.
                this.waiting?.({ status: 'error', detail: 'El juego no respondió a tiempo' });
                socket.destroy();
            }, timeoutMs);
            this.waiting = result => {
                clearTimeout(timer);
                this.waiting = undefined;
                resolve(result);
            };
            socket.write(`RELOAD ${classes.length}\n${classes.map(c => `${c.className}\t${c.file}\n`).join('')}`);
        });
    }

    dispose(): void {
        this.socket?.destroy();
        this.server?.close();
    }

    protected accept(socket: net.Socket): void {
        let buffer = '';
        let trusted = false;
        socket.setEncoding('utf8');
        socket.on('error', () => undefined);
        socket.on('close', () => {
            if (this.socket === socket) {
                this.socket = undefined;
                this.waiting?.({ status: 'not-connected' });
            }
        });
        socket.on('data', (chunk: string) => {
            buffer += chunk;
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
                if (!trusted) {
                    if (line !== `HELLO ${this.token}` || this.socket) {
                        socket.destroy();
                        return;
                    }
                    trusted = true;
                    this.socket = socket;
                    this.onConnect();
                } else {
                    this.waiting?.(parseReply(line));
                }
            }
        });
    }
}

function parseReply(line: string): ReloadResult {
    const [, kind, rest] = /^(\w+) ?(.*)$/.exec(line.trim()) ?? [];
    if (kind === 'OK') {
        const [reloaded, pending] = rest.split(' ').map(Number);
        return { status: 'ok', reloaded, pending };
    }
    return { status: kind === 'STRUCTURAL' ? 'structural' : 'error', detail: rest ?? line };
}
