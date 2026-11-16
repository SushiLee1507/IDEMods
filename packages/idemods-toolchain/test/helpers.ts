import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import yazl from 'yazl';

export interface RecordedRequest {
    url: string;
    range?: string;
}

export interface TestServer {
    base: string;
    requests: RecordedRequest[];
    close(): Promise<void>;
}

export type Handler = (req: http.IncomingMessage, res: http.ServerResponse, index: number) => void;

export async function startServer(handler: Handler): Promise<TestServer> {
    const requests: RecordedRequest[] = [];
    const server = http.createServer((req, res) => {
        requests.push({ url: req.url ?? '', range: req.headers.range });
        handler(req, res, requests.length - 1);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return {
        base: `http://127.0.0.1:${port}`,
        requests,
        close: () => new Promise(resolve => {
            server.closeAllConnections();
            server.close(() => resolve());
        })
    };
}

/** Sirve `body` respetando `Range`, como un CDN real. */
export function serveWithRange(res: http.ServerResponse, req: http.IncomingMessage, body: Buffer): void {
    const match = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
    if (match) {
        const start = Number(match[1]);
        if (start >= body.length) {
            res.writeHead(416).end();
            return;
        }
        res.writeHead(206, { 'Content-Length': body.length - start, 'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}` });
        res.end(body.subarray(start));
        return;
    }
    res.writeHead(200, { 'Content-Length': body.length });
    res.end(body);
}

/** Envía solo los primeros `bytes` y corta la conexión (simula perder internet). */
export function serveAndCut(res: http.ServerResponse, body: Buffer, bytes: number): void {
    res.writeHead(200, { 'Content-Length': body.length });
    res.write(body.subarray(0, bytes), () => {
        setTimeout(() => res.socket?.destroy(), 20);
    });
}

export function sha256(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

export async function tempDir(prefix = 'idemods-test-'): Promise<string> {
    return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

/** Crea un .zip con la forma de un JDK Temurin (sin Java real dentro). */
export async function fakeJdkZip(major: number, options: { omitRelease?: boolean } = {}): Promise<Buffer> {
    const zip = new yazl.ZipFile();
    const root = `jdk-${major}.0.1+1/`;
    if (!options.omitRelease) {
        zip.addBuffer(Buffer.from(`IMPLEMENTOR="Eclipse Adoptium"\nJAVA_VERSION="${major}.0.1"\n`), `${root}release`);
    }
    zip.addBuffer(Buffer.from('fake java'), `${root}bin/java.exe`);
    zip.addBuffer(Buffer.from('fake java'), `${root}bin/java`);
    zip.addBuffer(crypto.randomBytes(64 * 1024), `${root}lib/modules`);
    zip.end();
    const chunks: Buffer[] = [];
    for await (const chunk of zip.outputStream) {
        chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks);
}

export async function writeTemp(dir: string, name: string, content: Buffer): Promise<string> {
    const file = path.join(dir, name);
    await fsp.writeFile(file, content);
    return file;
}

export function existsSync(target: string): boolean {
    return fs.existsSync(target);
}
