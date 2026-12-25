/**
 * Entrada de la app instalada. En desarrollo no se usa: `npm start` abre
 * directamente `lib/backend/electron-main.js`.
 *
 * Indica dónde están los plugins y módulos incluidos, que van fuera del archivo
 * app.asar porque Java y el propio IDE los leen como archivos normales.
 */
import path from 'node:path';

const bundled = path.join(process.resourcesPath, 'app');
process.env.THEIA_DEFAULT_PLUGINS = `local-dir:${path.join(bundled, 'plugins')}`;
process.env.IDEMODS_BUNDLED_MODULES = path.join(bundled, 'modules');

await import('../lib/backend/electron-main.js');
