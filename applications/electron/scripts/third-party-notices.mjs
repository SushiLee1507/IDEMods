/**
 * Genera dist/THIRD_PARTY_NOTICES.txt con las licencias de todo lo que se incluye en
 * el instalador: dependencias de npm y plugins de VS Code. Falla si una dependencia
 * no declara su licencia, para que nadie la distribuya sin mirarla.
 */
import fs from 'node:fs';
import path from 'node:path';

const app = path.resolve(import.meta.dirname, '..');
const root = path.resolve(app, '..', '..');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function locate(name, from) {
    for (let dir = from; ; dir = path.dirname(dir)) {
        const candidate = path.join(dir, 'node_modules', name);
        if (fs.existsSync(path.join(candidate, 'package.json'))) {
            return fs.realpathSync(candidate);
        }
        if (dir === path.dirname(dir)) {
            return undefined;
        }
    }
}

const found = new Map();
function visit(dir) {
    if (found.has(dir)) {
        return;
    }
    const pkg = read(path.join(dir, 'package.json'));
    found.set(dir, pkg);
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies })) {
        const next = locate(name, dir);
        if (next) {
            visit(next);
        }
    }
}
visit(app);

const licenseOf = pkg => typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? pkg.licenses?.map(l => l.type ?? l).join(' OR ');
const urlOf = pkg => String(pkg.repository?.url ?? pkg.repository ?? pkg.homepage ?? '').replace(/^git\+/, '').replace(/\.git$/, '');
const textOf = dir => {
    const file = fs.readdirSync(dir).find(f => /^(licen[sc]e|copying)(\.|-|$)/i.test(f) && fs.statSync(path.join(dir, f)).isFile());
    return file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : '';
};

const entries = [];
for (const [dir, pkg] of found) {
    if (!pkg.private) {
        entries.push({ name: pkg.name, version: pkg.version, license: licenseOf(pkg), url: urlOf(pkg), text: textOf(dir) });
    }
}
const plugins = path.join(root, 'plugins');
for (const name of fs.existsSync(plugins) ? fs.readdirSync(plugins) : []) {
    const dir = path.join(plugins, name, 'extension');
    const pkg = read(path.join(dir, 'package.json'));
    entries.push({ name: `${pkg.publisher}.${pkg.name} (plugin)`, version: pkg.version, license: licenseOf(pkg), url: urlOf(pkg), text: textOf(dir) });
}
entries.push({ name: 'Gradle Wrapper', version: read(path.join(root, 'modules/loader-fabric/fabric-meta.json')).gradle.version, license: 'Apache-2.0', url: 'https://github.com/gradle/gradle', text: '' });

const unlicensed = entries.filter(e => !e.license && !e.text);
if (unlicensed.length) {
    console.error(`Sin licencia declarada: ${unlicensed.map(e => `${e.name}@${e.version}`).join(', ')}`);
    process.exit(1);
}
entries.sort((a, b) => a.name.localeCompare(b.name));
const unique = [...new Map(entries.map(e => [`${e.name}@${e.version}`, e])).values()];
const output = path.join(app, 'dist', 'THIRD_PARTY_NOTICES.txt');
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, `IDEMods incluye los siguientes componentes de terceros. El código fuente de cada uno
está disponible en la dirección indicada. IDEMods no modifica ninguno de ellos.

IDEMods includes the following third-party components. The source code of each one is
available at the address shown. IDEMods does not modify any of them.

${unique.map(e => `${'='.repeat(78)}\n${e.name} ${e.version}\n${e.license ?? 'Ver texto / See text'}\n${e.url}\n${e.text ? `\n${e.text}\n` : ''}`).join('\n')}`);
const count = {};
unique.forEach(e => { count[e.license ?? '(texto)'] = (count[e.license ?? '(texto)'] ?? 0) + 1; });
console.log(`${unique.length} componentes`, count);
