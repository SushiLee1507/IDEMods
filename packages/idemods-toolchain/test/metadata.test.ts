import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { afterEach, describe, test } from 'node:test';
import { javaMajorForMinecraft, majorOf, parseReleaseFile, resolveLatestTemurin, ToolchainError } from '../src/index.js';
import { startServer, TestServer } from './helpers.js';

let server: TestServer | undefined;
afterEach(async () => {
    await server?.close();
    server = undefined;
});

function json(body: unknown): Buffer {
    return Buffer.from(JSON.stringify(body));
}

describe('metadatos', () => {
    test('lee la versión de Java que pide cada versión de Minecraft y verifica su SHA-1', async () => {
        const modern = json({ id: '1.21.4', javaVersion: { majorVersion: 21 } });
        const legacy = json({ id: '1.12.2' });
        const sha1 = (b: Buffer): string => crypto.createHash('sha1').update(b).digest('hex');
        server = await startServer((req, res) => {
            const base = `http://${req.headers.host}`;
            const routes: Record<string, Buffer> = {
                '/manifest.json': json({
                    latest: { release: '1.21.4', snapshot: '1.21.5-pre1' },
                    versions: [
                        { id: '1.21.4', type: 'release', url: `${base}/1.21.4.json`, sha1: sha1(modern) },
                        { id: '1.12.2', type: 'release', url: `${base}/1.12.2.json`, sha1: sha1(legacy) },
                        { id: 'roto', type: 'release', url: `${base}/1.21.4.json`, sha1: sha1(legacy) }
                    ]
                }),
                '/1.21.4.json': modern,
                '/1.12.2.json': legacy
            };
            const body = routes[req.url ?? ''];
            res.writeHead(body ? 200 : 404).end(body);
        });
        const options = { manifestUrl: `${server.base}/manifest.json`, allowLoopbackHttp: true };

        assert.equal(await javaMajorForMinecraft('latest-release', options), 21);
        assert.equal(await javaMajorForMinecraft('1.12.2', options), 8);
        await assert.rejects(javaMajorForMinecraft('roto', options), (e: unknown) => e instanceof ToolchainError && e.code === 'CHECKSUM_MISMATCH');
        await assert.rejects(javaMajorForMinecraft('no-existe', options), (e: unknown) => e instanceof ToolchainError && e.code === 'METADATA');
    });

    test('obtiene enlace y SHA-256 del JDK desde la API de Adoptium', async () => {
        server = await startServer((req, res) => {
            assert.match(req.url ?? '', /^\/v3\/assets\/latest\/21\/hotspot\?architecture=x64&image_type=jdk&os=windows&vendor=eclipse$/);
            res.writeHead(200).end(json([{
                binary: { package: { link: 'https://github.com/adoptium/x.zip', checksum: 'a'.repeat(64), name: 'x.zip', size: 10 } },
                version: { semver: '21.0.5+11.0.LTS' }
            }]));
        });
        const pkg = await resolveLatestTemurin(21, { apiBase: `${server.base}/v3`, allowLoopbackHttp: true, platform: 'win32', arch: 'x64' });
        assert.equal(pkg.url, 'https://github.com/adoptium/x.zip');
        assert.deepEqual(pkg.checksum, { algorithm: 'sha256', value: 'a'.repeat(64) });
    });

    test('rechaza una plataforma no soportada', async () => {
        await assert.rejects(resolveLatestTemurin(21, { platform: 'win32', arch: 'ia32' }),
            (e: unknown) => e instanceof ToolchainError && e.code === 'UNSUPPORTED_PLATFORM');
    });

    test('interpreta el archivo release y la versión mayor', () => {
        assert.deepEqual(parseReleaseFile('JAVA_VERSION="21.0.5"\r\nOS_NAME="Windows"\n'), { JAVA_VERSION: '21.0.5', OS_NAME: 'Windows' });
        assert.equal(majorOf('1.8.0_412'), 8);
        assert.equal(majorOf('17.0.11'), 17);
        assert.equal(majorOf('25'), 25);
    });
});
