import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { downloadVerified, ToolchainError } from '../src/index.js';
import { existsSync, serveAndCut, serveWithRange, sha256, startServer, tempDir, TestServer } from './helpers.js';

const BODY = crypto.randomBytes(256 * 1024);
const GOOD = { algorithm: 'sha256' as const, value: sha256(BODY) };
const FAST = { allowLoopbackHttp: true, retryDelayMs: 10 };

let server: TestServer | undefined;
afterEach(async () => {
    await server?.close();
    server = undefined;
});

function code(expected: string) {
    return (error: unknown) => error instanceof ToolchainError && error.code === expected;
}

describe('descargas verificadas', () => {
    test('descarga el archivo y comprueba su checksum', async () => {
        server = await startServer((req, res) => serveWithRange(res, req, BODY));
        const dest = path.join(await tempDir(), 'jdk.zip');
        await downloadVerified({ url: `${server.base}/jdk.zip`, checksum: GOOD, dest, ...FAST });
        assert.deepEqual(await fsp.readFile(dest), BODY);
        assert.ok(!existsSync(`${dest}.partial`));
    });

    test('RNF-08: rechaza un archivo cuyo checksum no coincide y no deja nada instalado', async () => {
        server = await startServer((req, res) => serveWithRange(res, req, BODY));
        const dest = path.join(await tempDir(), 'jdk.zip');
        const tampered = { algorithm: 'sha256' as const, value: sha256(Buffer.from('otro archivo')) };
        await assert.rejects(downloadVerified({ url: `${server.base}/jdk.zip`, checksum: tampered, dest, ...FAST }), code('CHECKSUM_MISMATCH'));
        assert.ok(!existsSync(dest));
        assert.ok(!existsSync(`${dest}.partial`));
    });

    test('RNF-08: sin checksum válido no descarga nada', async () => {
        const dest = path.join(await tempDir(), 'jdk.zip');
        await assert.rejects(
            downloadVerified({ url: 'https://example.com/jdk.zip', checksum: { algorithm: 'sha256', value: '' }, dest }),
            code('CHECKSUM_MISSING'));
    });

    test('RNF-08: rechaza URLs que no son HTTPS', async () => {
        const dest = path.join(await tempDir(), 'jdk.zip');
        await assert.rejects(downloadVerified({ url: 'http://example.com/jdk.zip', checksum: GOOD, dest }), code('INSECURE_URL'));
        // El servidor local de pruebas solo se acepta si se pide explícitamente.
        await assert.rejects(downloadVerified({ url: 'http://127.0.0.1:1/jdk.zip', checksum: GOOD, dest }), code('INSECURE_URL'));
    });

    test('RNF-08: rechaza una redirección hacia HTTP', async () => {
        server = await startServer((_req, res) => {
            res.writeHead(302, { Location: 'http://example.com/jdk.zip' }).end();
        });
        const dest = path.join(await tempDir(), 'jdk.zip');
        await assert.rejects(downloadVerified({ url: `${server.base}/jdk.zip`, checksum: GOOD, dest, ...FAST }), code('INSECURE_URL'));
    });

    test('RNF-06: si se corta la conexión, reanuda desde donde iba sin empezar de cero', async () => {
        const half = BODY.length / 2;
        server = await startServer((req, res, index) => {
            if (index === 0) {
                serveAndCut(res, BODY, half);
            } else {
                serveWithRange(res, req, BODY);
            }
        });
        const dest = path.join(await tempDir(), 'jdk.zip');
        await downloadVerified({ url: `${server.base}/jdk.zip`, checksum: GOOD, dest, ...FAST });

        assert.deepEqual(await fsp.readFile(dest), BODY);
        assert.equal(server.requests.length, 2);
        assert.equal(server.requests[0].range, undefined);
        const resumedFrom = Number(/^bytes=(\d+)-$/.exec(server.requests[1].range ?? '')?.[1]);
        assert.ok(resumedFrom > 0, `la segunda petición debe pedir un rango; pidió ${server.requests[1].range}`);
    });

    test('RNF-06: reanuda también si se cerró el programa a mitad de descarga', async () => {
        const half = BODY.length / 2;
        server = await startServer((req, res, index) => {
            if (index === 0) {
                serveAndCut(res, BODY, half);
            } else {
                serveWithRange(res, req, BODY);
            }
        });
        const dest = path.join(await tempDir(), 'jdk.zip');
        const url = `${server.base}/jdk.zip`;
        await assert.rejects(downloadVerified({ url, checksum: GOOD, dest, ...FAST, retries: 0 }), code('NETWORK'));
        assert.ok(existsSync(`${dest}.partial`), 'la parte descargada se conserva');

        await downloadVerified({ url, checksum: GOOD, dest, ...FAST });
        assert.deepEqual(await fsp.readFile(dest), BODY);
        assert.match(server.requests[1].range ?? '', /^bytes=\d+-$/);
    });

    test('si el servidor no admite rangos, vuelve a empezar y el resultado sigue siendo correcto', async () => {
        server = await startServer((_req, res, index) => {
            if (index === 0) {
                serveAndCut(res, BODY, BODY.length / 2);
            } else {
                res.writeHead(200, { 'Content-Length': BODY.length }).end(BODY);
            }
        });
        const dest = path.join(await tempDir(), 'jdk.zip');
        await downloadVerified({ url: `${server.base}/jdk.zip`, checksum: GOOD, dest, ...FAST });
        assert.deepEqual(await fsp.readFile(dest), BODY);
    });

    test('reintenta cuando el servidor falla temporalmente (5xx)', async () => {
        server = await startServer((req, res, index) => {
            if (index < 2) {
                res.writeHead(503).end();
            } else {
                serveWithRange(res, req, BODY);
            }
        });
        const dest = path.join(await tempDir(), 'jdk.zip');
        await downloadVerified({ url: `${server.base}/jdk.zip`, checksum: GOOD, dest, ...FAST });
        assert.equal(server.requests.length, 3);
    });

    test('no reintenta un 404', async () => {
        server = await startServer((_req, res) => {
            res.writeHead(404).end();
        });
        const dest = path.join(await tempDir(), 'jdk.zip');
        await assert.rejects(downloadVerified({ url: `${server.base}/jdk.zip`, checksum: GOOD, dest, ...FAST }), code('HTTP_STATUS'));
        assert.equal(server.requests.length, 1);
    });
});
