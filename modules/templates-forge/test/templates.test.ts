import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TemplateOutput } from 'idemods-module-api';
import { activate } from '../src/index.js';

const templates = activate();

function generate(loader: string, templateId: string, minecraftVersion: string, argument?: string): TemplateOutput {
    return templates.generate({
        loader, templateId, minecraftVersion, modId: 'mimod', name: 'Cosa', elementId: 'cosa', className: 'Cosa', locale: 'es',
        layout: {
            packageName: 'com.x', java: 'src/main/java', clientJava: 'src/main/java', resources: 'src/main/resources',
            main: argument ? { file: 'M.java', method: '<init>', argument } : undefined
        }
    });
}

function code(output: TemplateOutput, ending: string): string {
    return output.files.find(f => f.path.endsWith(ending))!.content as string;
}

test('cada loader usa sus propias clases', () => {
    const neo = code(generate('neoforge', 'block', '1.21.1'), 'CosaBlock.java');
    assert.match(neo, /import net\.neoforged\.neoforge\.registries\.DeferredHolder;/);
    assert.match(neo, /register\(IEventBus modBus\)/);
    const forge = code(generate('forge', 'block', '1.21.1'), 'CosaBlock.java');
    assert.match(forge, /RegistryObject<CosaBlock> BLOCK/);
    assert.doesNotMatch(forge, /neoforged/);
});

test('sigue los cambios del juego y de Forge entre versiones', () => {
    assert.match(code(generate('forge', 'block', '1.21.5'), 'CosaBlock.java'), /getModEventBus\(\)\.addListener/);
    assert.match(code(generate('forge', 'block', '1.21.8'), 'CosaBlock.java'), /Event\.getBus\(context\.getModBusGroup\(\)\)\.addListener/);
    assert.match(code(generate('forge', 'block', '26.3'), 'CosaBlock.java'), /BuildCreativeModeTabContentsEvent\.BUS\.addListener/);
    assert.match(code(generate('neoforge', 'entity', '1.21.1'), 'CosaEntity.java'), /DeferredSpawnEggItem/);
    assert.match(code(generate('neoforge', 'entity', '26.3'), 'CosaEntity.java'), /Identifier\.fromNamespaceAndPath/);
    assert.match(code(generate('neoforge', 'entity', '1.21.1'), 'CosaEntityModel.java'), /HierarchicalModel/);
    assert.match(code(generate('neoforge', 'entity', '26.3'), 'CosaEntityRenderer.java'), /RegisterRenderers/);
    assert.match(code(generate('neoforge', 'entity', '26.4.1'), 'CosaEntityRenderer.java'), /ClientRegistries\.ENTITY_RENDERER, "/);
    assert.doesNotMatch(code(generate('neoforge', 'entity', '26.4.1'), 'CosaEntityRenderer.java'), /RegisterRenderers/);
});

test('la llamada usa la variable que tenga el proyecto', () => {
    assert.equal(generate('neoforge', 'block', '1.21.1', 'bus').calls[0].statement, 'CosaBlock.register(bus);');
    assert.equal(generate('forge', 'block', '1.21.1').calls[0].statement, 'CosaBlock.register(context);');
});

test('no hay plantillas antes de 1.20', () => {
    assert.equal(templates.listTemplates('1.19.4').length, 0);
    assert.equal(templates.listTemplates('1.20.1', 'neoforge').length, 13);
});

test('Forge solo ofrece mixins donde funcionan en el .jar final', () => {
    const ids = (loader: string, version: string): string[] => templates.listTemplates(version, loader).map(t => t.id);
    assert.ok(!ids('forge', '1.20.4').includes('mixin'));
    assert.ok(ids('forge', '1.20.6').includes('mixin'));
    assert.deepEqual(generate('forge', 'mixin', '1.21.1').appendText?.map(a => a.path), ['build.gradle']);
    assert.deepEqual(generate('neoforge', 'mixin', '1.21.1').appendText?.map(a => a.path), ['src/main/resources/META-INF/neoforge.mods.toml']);
});

test('el mineral se añade al mundo con un archivo del loader', () => {
    assert.match(code(generate('neoforge', 'ore', '1.21.1'), 'neoforge/biome_modifier/cosa.json'), /neoforge:add_features/);
    assert.match(code(generate('forge', 'ore', '1.21.1'), 'forge/biome_modifier/cosa.json'), /"forge:add_features/);
});

test('el mixin pide una versión de Java que el loader conoce', () => {
    const level = (loader: string, version: string): unknown => {
        const config = generate(loader, 'mixin', version).mergeJson.find(m => m.path.endsWith('.mixins.json'));
        return (config?.value as Record<string, unknown>).compatibilityLevel;
    };
    assert.equal(level('forge', '1.20.6'), 'JAVA_17');
    assert.equal(level('neoforge', '1.20.6'), 'JAVA_21');
    assert.equal(level('forge', '26.3'), 'JAVA_21');
    assert.equal(level('neoforge', '26.3'), 'JAVA_25');
});
