// Comprueba que cada texto visible de IDEMods tiene traducción en todos los idiomas (RNF-03).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');
const I18N = path.join(__dirname, '..', 'i18n');
const LOCALES = ['es'];

function sourceFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return sourceFiles(full);
        }
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
}

function usedKeys() {
    const keys = new Set();
    // Cualquier literal 'idemods/...' es una clave: nls.localize, Command.toLocalizedCommand…
    const pattern = /['"](idemods\/[^'"]+)['"]/g;
    for (const file of sourceFiles(SRC)) {
        for (const match of fs.readFileSync(file, 'utf8').matchAll(pattern)) {
            keys.add(match[1]);
        }
    }
    return keys;
}

/** Convierte { idemods: { about: { x: '..' } } } en { 'idemods/about/x': '..' }. */
function flatten(obj, prefix = '') {
    return Object.entries(obj).reduce((acc, [key, value]) => {
        const full = prefix ? `${prefix}/${key}` : key;
        return typeof value === 'object' && value !== null
            ? { ...acc, ...flatten(value, full) }
            : { ...acc, [full]: value };
    }, {});
}

test('el código usa al menos una clave de traducción', () => {
    assert.ok(usedKeys().size > 0);
});

for (const locale of LOCALES) {
    test(`todas las claves usadas están traducidas a "${locale}"`, () => {
        const translations = flatten(JSON.parse(fs.readFileSync(path.join(I18N, `nls.${locale}.json`), 'utf8')));
        const missing = [...usedKeys()].filter(key => !translations[key]);
        assert.deepEqual(missing, [], `Faltan traducciones en nls.${locale}.json`);
    });

    test(`"${locale}" no tiene claves que ya no se usan`, () => {
        const translations = flatten(JSON.parse(fs.readFileSync(path.join(I18N, `nls.${locale}.json`), 'utf8')));
        const used = usedKeys();
        const unused = Object.keys(translations).filter(key => !used.has(key));
        assert.deepEqual(unused, [], `Claves sobrantes en nls.${locale}.json`);
    });
}
