import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { CodeLayout, TemplateOutput } from 'idemods-module-api';
import { applyTemplate, insertCall, mergeJson, ProjectError } from '../src/index.js';

const LAYOUT: CodeLayout = {
    packageName: 'com.x', java: 'src/main/java', clientJava: 'src/main/java', resources: 'src/main/resources',
    main: { file: 'src/main/java/com/x/Mod.java', method: 'onInitialize' }
};
const CALL = { where: 'main' as const, className: 'com.x.block.RubyBlock', statement: 'RubyBlock.register();' };
const MOD = 'package com.x;\n\nimport a.B;\n\npublic class Mod {\n\t@Override\n\tpublic void onInitialize() {\n\t\tfoo();\n\t}\n}\n';

function output(overrides: Partial<TemplateOutput> = {}): TemplateOutput {
    return {
        files: [{ path: 'src/main/java/com/x/block/RubyBlock.java', content: 'class RubyBlock {}' }],
        mergeJson: [{ path: 'src/main/resources/lang.json', value: { b: 'nuevo' } }],
        calls: [CALL],
        open: 'src/main/java/com/x/block/RubyBlock.java',
        ...overrides
    };
}

async function project(mod = MOD): Promise<string> {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'idemods-qa-'));
    await fsp.mkdir(path.join(dir, 'src/main/java/com/x'), { recursive: true });
    await fsp.writeFile(path.join(dir, LAYOUT.main!.file), mod);
    return dir;
}

async function snapshot(dir: string): Promise<Record<string, string>> {
    const result: Record<string, string> = {};
    for (const entry of await fsp.readdir(dir, { recursive: true, withFileTypes: true })) {
        if (entry.isFile()) {
            const file = path.join(entry.parentPath, entry.name);
            result[path.relative(dir, file)] = await fsp.readFile(file, 'utf8');
        }
    }
    return result;
}

function code(expected: string): (error: unknown) => boolean {
    return error => error instanceof ProjectError && error.code === expected;
}

describe('insertar el registro en la clase del usuario', () => {
    test('añade la llamada y el import, y conserva lo demás', () => {
        assert.equal(insertCall(MOD, 'onInitialize', CALL),
            'package com.x;\n\nimport com.x.block.RubyBlock;\nimport a.B;\n\npublic class Mod {\n\t@Override\n\tpublic void onInitialize() {\n\t\tRubyBlock.register();\n\t\tfoo();\n\t}\n}\n');
    });

    test('respeta espacios, CRLF y métodos vacíos en una línea', () => {
        const source = 'package com.x;\r\n\r\nclass Mod {\r\n    public void onInitialize() {}\r\n}\r\n';
        assert.equal(insertCall(source, 'onInitialize', CALL),
            'package com.x;\r\n\r\nimport com.x.block.RubyBlock;\r\n\r\nclass Mod {\r\n    public void onInitialize() {\r\n        RubyBlock.register();\r\n    }\r\n}\r\n');
    });

    test('ignora comentarios y textos que se parecen al método', () => {
        const source = MOD.replace('import a.B;', 'import a.B;\n// public void onInitialize() {').replace('foo();', 'log("void onInitialize() {");');
        const result = insertCall(source, 'onInitialize', CALL)!;
        assert.ok(result.includes('\tpublic void onInitialize() {\n\t\tRubyBlock.register();'));
        assert.equal(result.split('RubyBlock.register();').length, 2);
    });

    test('si no hay un sitio claro no toca nada', () => {
        assert.equal(insertCall('package com.x;\nclass Mod {}', 'onInitialize', CALL), undefined);
        assert.equal(insertCall(MOD + MOD, 'onInitialize', CALL), undefined);
    });
});

test('mergeJson conserva lo del usuario y no repite valores', () => {
    assert.deepEqual(
        mergeJson({ a: 'mío', values: ['x'], o: { p: 1 } }, { a: 'otro', values: ['x', 'y'], o: { p: 2, q: 3 } }),
        { a: 'mío', values: ['x', 'y'], o: { p: 1, q: 3 } });
});

describe('escribir una plantilla (RF-07)', () => {
    test('añade texto al final de un archivo una sola vez', async () => {
        const dir = await project();
        const appendText = [{ path: 'build.gradle', marker: 'mimod.mixins.json', text: '// mimod.mixins.json' }];
        await fsp.writeFile(path.join(dir, 'build.gradle'), 'plugins {}\r\n');
        await applyTemplate(dir, LAYOUT, output({ appendText }));
        await applyTemplate(dir, LAYOUT, output({ appendText, files: [{ path: 'src/main/java/com/x/Dos.java', content: '' }], open: 'src/main/java/com/x/Dos.java' }));
        assert.equal(await fsp.readFile(path.join(dir, 'build.gradle'), 'utf8'), 'plugins {}\r\n\r\n// mimod.mixins.json\r\n');
    });

    test('crea, combina y registra', async () => {
        const dir = await project();
        await fsp.mkdir(path.join(dir, 'src/main/resources'), { recursive: true });
        await fsp.writeFile(path.join(dir, 'src/main/resources/lang.json'), '{\n\t"a": "mío"\n}\n');
        const result = await applyTemplate(dir, LAYOUT, output());
        assert.equal(result.created.length, 1);
        assert.equal(result.modified.length, 2);
        assert.deepEqual(result.manualSteps, []);
        assert.equal(await fsp.readFile(path.join(dir, 'src/main/resources/lang.json'), 'utf8'), '{\n\t"a": "mío",\n\t"b": "nuevo"\n}\n');
    });

    test('dos registros en la misma clase se conservan los dos', async () => {
        const dir = await project();
        await applyTemplate(dir, LAYOUT, output({ calls: [CALL, { ...CALL, className: 'com.x.Otro', statement: 'Otro.init();' }] }));
        const mod = await fsp.readFile(path.join(dir, LAYOUT.main!.file), 'utf8');
        assert.ok(mod.includes('RubyBlock.register();') && mod.includes('Otro.init();'));
    });

    test('si el elemento ya existe no cambia ningún archivo', async () => {
        const dir = await project();
        await applyTemplate(dir, LAYOUT, output());
        const before = await snapshot(dir);
        await assert.rejects(applyTemplate(dir, LAYOUT, output()), code('ELEMENT_EXISTS'));
        assert.deepEqual(await snapshot(dir), before);
    });

    test('un JSON del usuario con errores no se pisa', async () => {
        const dir = await project();
        await fsp.mkdir(path.join(dir, 'src/main/resources'), { recursive: true });
        await fsp.writeFile(path.join(dir, 'src/main/resources/lang.json'), '{ roto');
        const before = await snapshot(dir);
        await assert.rejects(applyTemplate(dir, LAYOUT, output()), code('INVALID_PROJECT_JSON'));
        assert.deepEqual(await snapshot(dir), before);
    });

    test('si falla una escritura deshace las anteriores', async () => {
        const dir = await project();
        // `bloqueado` es un archivo: no se puede crear una carpeta con ese nombre.
        await fsp.writeFile(path.join(dir, 'bloqueado'), '');
        const before = await snapshot(dir);
        await assert.rejects(applyTemplate(dir, LAYOUT, output({
            files: [...output().files, { path: 'bloqueado/x.txt', content: '' }]
        })));
        assert.deepEqual(await snapshot(dir), before);
    });

    test('no permite escribir fuera del proyecto', async () => {
        const dir = await project();
        await assert.rejects(applyTemplate(dir, LAYOUT, output({ files: [{ path: '../fuera.txt', content: '' }] })), code('MODULE_FAILED'));
    });

    test('sin un sitio claro para el registro, devuelve el código para pegarlo', async () => {
        const dir = await project('package com.x;\nclass Mod {}\n');
        const result = await applyTemplate(dir, LAYOUT, output());
        assert.deepEqual(result.manualSteps, [{ file: LAYOUT.main!.file, method: 'onInitialize', code: 'com.x.block.RubyBlock.register();' }]);
        assert.equal(await fsp.readFile(path.join(dir, LAYOUT.main!.file), 'utf8'), 'package com.x;\nclass Mod {}\n');
    });
});

test('inserta en el constructor del mod (NeoForge y Forge)', () => {
    const call = { where: 'main' as const, className: 'com.x.block.RubiBlock', statement: 'RubiBlock.register(modBus);' };
    const source = 'package com.x;\n\nimport a.B;\n\npublic class Mod {\n\tstatic Mod other = new Mod(null) {};\n\n\tpublic Mod(IEventBus modBus) {\n\t\tlog();\n\t}\n}\n';
    const result = insertCall(source, '<init>', call);
    assert.match(result ?? '', /public Mod\(IEventBus modBus\) \{\n\t\tRubiBlock\.register\(modBus\);\n\t\tlog\(\);/);
    assert.equal(insertCall(source.replace('log();', 'super();'), '<init>', call), undefined, 'super() debe ir primero');
});
