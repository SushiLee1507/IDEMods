import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    diffDependencies, DependencySet, modIdProblems, packageNameProblems, suggestClassName, suggestModId, suggestPackageName
} from '../src/index.js';

const base: DependencySet = {
    loader: 'fabric',
    minecraft: '1.21.1',
    java: 21,
    entries: [
        { id: 'loader', label: 'Fabric Loader', version: '0.16.0' },
        { id: 'yarn', label: 'Yarn', version: '1.21.1+build.3' },
        { id: 'fabric-api', label: 'Fabric API', version: '0.110.0+1.21.1' }
    ]
};

describe('diferencias de dependencias (RF-04)', () => {
    test('sin cambios no hay diferencias', () => {
        assert.deepEqual(diffDependencies(base, base), []);
    });

    test('lista cambios, altas y bajas, incluidos Minecraft y Java', () => {
        const next: DependencySet = {
            loader: 'fabric',
            minecraft: '26.3',
            java: 25,
            entries: [
                { id: 'loader', label: 'Fabric Loader', version: '0.20.1' },
                { id: 'fabric-api', label: 'Fabric API', version: '0.166.2+26.3' },
                { id: 'extra', label: 'Extra', version: '1.0' }
            ]
        };
        const changes = diffDependencies(base, next).map(c => `${c.kind}:${c.id}:${c.from ?? ''}->${c.to ?? ''}`);
        assert.deepEqual(changes, [
            'changed:minecraft:1.21.1->26.3',
            'changed:java:21->25',
            'changed:loader:0.16.0->0.20.1',
            'changed:fabric-api:0.110.0+1.21.1->0.166.2+26.3',
            'added:extra:->1.0',
            'removed:yarn:1.21.1+build.3->'
        ]);
    });
});

describe('nombres', () => {
    test('valida IDs de mod', () => {
        assert.deepEqual(modIdProblems('mi_mod_2'), []);
        assert.deepEqual(modIdProblems(''), ['EMPTY']);
        assert.ok(modIdProblems('a').includes('TOO_SHORT'));
        assert.ok(modIdProblems('2mod').includes('BAD_FIRST_CHAR'));
        assert.ok(modIdProblems('Mi Mod').includes('BAD_FIRST_CHAR'));
        assert.ok(modIdProblems('mi mod').includes('BAD_CHARS'));
        assert.ok(modIdProblems('mi-mod').includes('BAD_CHARS'), 'NeoForge y Forge no admiten guiones');
        assert.ok(modIdProblems('fabricstuff').includes('RESERVED_PREFIX'));
    });

    test('valida paquetes Java', () => {
        assert.deepEqual(packageNameProblems('com.ejemplo.mimod'), []);
        assert.ok(packageNameProblems('com.Ejemplo').includes('BAD_PACKAGE'));
        assert.ok(packageNameProblems('com.class.mod').includes('RESERVED_WORD'));
        assert.ok(packageNameProblems('net.minecraft.mod').includes('RESERVED_PACKAGE'));
    });

    test('sugiere ID, paquete y clase a partir del nombre', () => {
        assert.equal(suggestModId('  Mi Primer Mod! Árbol '), 'mi_primer_mod_arbol');
        assert.equal(suggestModId('123 Bloques'), 'bloques');
        assert.equal(suggestPackageName('mi-primer-mod'), 'com.example.miprimermod');
        assert.equal(suggestClassName('mi-primer-mod'), 'MiPrimerMod');
        assert.deepEqual(modIdProblems(suggestModId('Mi Primer Mod')), []);
        assert.deepEqual(packageNameProblems(suggestPackageName(suggestModId('Mi Primer Mod'))), []);
    });
});
