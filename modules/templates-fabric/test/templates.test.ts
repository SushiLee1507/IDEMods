import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TemplateOutput } from 'idemods-module-api';
import { activate, TEMPLATES } from '../src/index.js';
import { since } from '../src/versions.js';

const templates = activate();

function generate(templateId: string, minecraftVersion: string, locale = 'es'): TemplateOutput {
    return templates.generate({
        loader: 'fabric', templateId, minecraftVersion, modId: 'mimod', name: 'Cosa de Rubí', elementId: 'cosa_de_rubi', className: 'CosaDeRubi', locale,
        layout: { packageName: 'com.x', java: 'src/main/java', clientJava: 'src/client/java', resources: 'src/main/resources' }
    });
}

function text(output: TemplateOutput, ending: string): string {
    const file = output.files.find(f => f.path.endsWith(ending));
    assert.ok(file, `falta ${ending}`);
    return file.content as string;
}

test('compara versiones de los dos formatos', () => {
    assert.ok(since('26.1', '1.21.11'));
    assert.ok(since('1.21.11', '1.21.9'));
    assert.ok(since('1.21', '1.21'));
    assert.ok(!since('1.21.1', '1.21.2'));
});

test('hay plantillas desde 1.20 y ninguna antes', () => {
    assert.equal(templates.listTemplates('1.20').length, 13);
    assert.equal(templates.listTemplates('26.4.1').length, 13);
    assert.ok(TEMPLATES.every(t => t.group));
    assert.deepEqual(templates.listTemplates('1.19.4'), []);
    assert.deepEqual(templates.listTemplates('25w14a'), []);
});

describe('se adaptan a la versión (RF-07)', () => {
    test('carpetas de datos y definición de objetos', () => {
        const paths = (v: string): string[] => { const o = generate('block', v); return [...o.files, ...o.mergeJson].map(f => f.path); };
        assert.ok(paths('1.20.1').some(p => p.includes('/loot_tables/blocks/')) && paths('1.20.1').some(p => p.includes('/tags/blocks/')));
        assert.ok(paths('1.21.1').some(p => p.includes('/loot_table/blocks/')) && paths('1.21.1').some(p => p.includes('/tags/block/')));
        assert.ok(!paths('1.21.3').some(p => p.includes('/items/')) && paths('1.21.4').some(p => p.includes('/items/')));
    });

    test('nombres de Yarn antes de 26 y de Mojang después', () => {
        assert.match(text(generate('action-block', '1.20.1'), 'Block.java'), /public ActionResult onUse\(.*Hand hand/);
        assert.match(text(generate('action-block', '1.21.1'), 'Block.java'), /protected ActionResult onUse\((?!.*Hand)/);
        assert.match(text(generate('action-block', '26.3'), 'Block.java'), /useWithoutItem/);
        assert.match(text(generate('block', '26.3'), 'Block.java'), /SoundType\.STONE/);
        assert.match(text(generate('block', '26.4'), 'Block.java'), /BlockSoundSets\.STONE/);
    });
});

for (const id of TEMPLATES.map(t => t.id)) {
    test(`"${id}": JSON válidos, PNG válidos y todo dentro del mod`, () => {
        for (const version of ['1.20.1', '1.21.1', '1.21.4', '1.21.8', '26.3', '26.4.1']) {
            const output = generate(id, version);
            assert.ok(output.files.some(f => f.path === output.open));
            for (const file of output.files) {
                if (file.path.endsWith('.json')) {
                    JSON.parse(file.content as string);
                } else if (file.path.endsWith('.png')) {
                    assert.deepEqual([...(file.content as Uint8Array).slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
                } else {
                    assert.doesNotMatch(file.content as string, /undefined|\$\{|false/);
                }
            }
            // Traducciones en los dos idiomas, en lo que tiene nombre dentro del juego.
            const named = !['game-rule', 'hud', 'mixin', 'api'].includes(id);
            assert.deepEqual(output.mergeJson.filter(m => m.path.includes('/lang/')).map(m => m.path.split('/').pop()), named ? ['en_us.json', 'es_es.json'] : []);
        }
    });
}

test('los comentarios salen en el idioma del usuario', () => {
    assert.match(text(generate('block', '26.4.1', 'es'), 'Block.java'), /Lo llama la clase principal/);
    assert.match(text(generate('block', '26.4.1', 'en'), 'Block.java'), /Called by the main class/);
});

test('la entidad registra su parte de cliente por separado', () => {
    const output = generate('entity', '1.21.1');
    assert.deepEqual(output.calls.map(c => c.where), ['main', 'client']);
    assert.ok(output.files.some(f => f.path === 'src/client/java/com/x/client/entity/CosaDeRubiEntityRenderer.java'));
});

test('los datos siguen el formato de cada versión del juego', () => {
    const data = (id: string, v: string, ending: string): Record<string, unknown> => JSON.parse(text(generate(id, v), ending));
    const pool = (v: string): object => (data('block', v, '/blocks/cosa_de_rubi.json').pools as object[])[0];
    assert.ok('conditions' in pool('26.2') && !('condition' in pool('26.2')));
    assert.ok('condition' in pool('26.3') && !('conditions' in pool('26.3')));
    assert.ok('config' in data('ore', '26.2', 'worldgen/configured_feature/cosa_de_rubi.json'));
    assert.ok('size' in data('ore', '26.3', 'worldgen/feature/cosa_de_rubi.json'));
});

test('la espada y la máquina se adaptan a la versión', () => {
    assert.match(text(generate('sword', '1.21.4'), 'Item.java'), /extends SwordItem/);
    assert.match(text(generate('sword', '1.21.5'), 'Item.java'), /extends Item[^]*\.sword\(ToolMaterial\.IRON/);
    assert.match(text(generate('machine', '1.20.1'), 'BlockEntity.java'), /public void readNbt\(NbtCompound input\)/);
    assert.match(text(generate('machine', '1.21.8'), 'BlockEntity.java'), /readData\(ReadView input\)/);
    assert.match(text(generate('machine', '26.3'), 'BlockEntity.java'), /loadAdditional\(ValueInput input\)/);
});

test('el mixin se declara en el archivo del loader', () => {
    const paths = (loader: string): string[] => templates.generate({
        loader, templateId: 'mixin', minecraftVersion: '1.21.1', modId: 'mimod', name: 'X', elementId: 'x', className: 'X', locale: 'es',
        layout: { packageName: 'com.x', java: 'j', clientJava: 'c', resources: 'r' }
    }).mergeJson.map(m => m.path);
    assert.deepEqual(paths('fabric'), ['r/mimod.mixins.json', 'r/fabric.mod.json']);
    assert.deepEqual(paths('quilt'), ['r/mimod.mixins.json', 'r/quilt.mod.json']);
});
