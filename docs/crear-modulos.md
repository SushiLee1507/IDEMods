# Crear un módulo para IDEMods (RF-17)

Un módulo añade algo a IDEMods sin tocar el programa: un loader, plantillas de Acceso
rápido o un catálogo de librerías. Es una carpeta con dos archivos:

```
mi-modulo/
├─ module.json      quién es y qué aporta
└─ index.js         el código, con una función activate()
```

IDEMods lo encuentra al arrancar. No hace falta recompilar nada.

> En la v1 IDEMods solo publica módulos propios. El código de un módulo se ejecuta con
> los mismos permisos que IDEMods: **no instales módulos de alguien en quien no confíes**.

## Un ejemplo completo

Este módulo añade a Acceso rápido una plantilla que crea una clase con una constante.

`module.json`

```json
{
  "id": "templates-ejemplo",
  "version": "1.0.0",
  "kind": "templates",
  "displayName": "Plantillas de ejemplo",
  "main": "index.js",
  "apiVersion": 1,
  "loaders": ["fabric", "quilt"]
}
```

`package.json` (para que Node lea el archivo como módulo moderno)

```json
{ "type": "module" }
```

`index.js`

```js
export function activate(context) {
    return {
        id: 'templates-ejemplo',
        listTemplates: minecraftVersion => [{
            id: 'constante',
            name: { en: 'Constant', es: 'Constante' },
            description: { en: 'A class with a value.', es: 'Una clase con un valor.' },
            example: { en: 'Speed', es: 'Velocidad' },
            icon: 'symbol-constant'
        }],
        generate: ({ layout, className }) => {
            const path = `${layout.java}/${layout.packageName.replaceAll('.', '/')}/${className}.java`;
            return {
                files: [{ path, content: `package ${layout.packageName};\n\npublic class ${className} {\n\tpublic static final int VALUE = 1;\n}\n` }],
                mergeJson: [],
                calls: [],
                open: path
            };
        }
    };
}
```

Para probarlo, guarda la carpeta dentro de otra (por ejemplo `C:\modulos\mi-modulo`) y
abre IDEMods indicando esa carpeta:

```powershell
$env:IDEMODS_MODULES_PATH = 'C:\modulos'; npm start
```

Los módulos de `IDEMODS_MODULES_PATH` ganan siempre a los demás. Si algo falla, el motivo
aparece en la consola: `módulo ignorado en …`.

## module.json

| Campo | Obligatorio | Qué es |
|---|---|---|
| `id` | Sí | Nombre único: letras, números, `-` y `_` |
| `version` | Sí | `1.0.0`. Si hay dos módulos con el mismo `id`, gana la más nueva |
| `kind` | Sí | `loader`, `templates` o `libraries` |
| `displayName` | Sí | Nombre visible |
| `main` | Sí | Archivo de entrada, dentro de la carpeta del módulo |
| `apiVersion` | Sí | `1`. Cambia solo si IDEMods deja de ser compatible |
| `loader` | En `loader` | ID del loader, por ejemplo `fabric` |
| `loaders` | En `templates` | Loaders para los que sirven las plantillas |

## Qué recibe activate(context)

| Dato o función | Para qué |
|---|---|
| `moduleDir` | Carpeta del módulo, para leer sus archivos |
| `fetchJson(url)`, `fetchText(url)` | Leer datos por HTTPS, con caché |
| `javaMajorForMinecraft(version)` | Java que pide una versión de Minecraft |
| `log` | Escribir en el registro de IDEMods: `info`, `warn`, `error` |

`activate` devuelve un objeto con las funciones de su tipo. La referencia exacta, con
comentarios, está en
[`packages/idemods-module-api/src/types.ts`](../packages/idemods-module-api/src/types.ts).

### `templates`: Acceso rápido

- `listTemplates(minecraftVersion)`: plantillas disponibles; lista vacía si no hay.
- `generate(request)`: **describe** el resultado, no escribe nada. IDEMods crea los
  archivos, nunca sobrescribe los del usuario y lo deshace todo si algo falla.
  - `files`: archivos nuevos, con rutas relativas al proyecto.
  - `mergeJson`: datos que se añaden a un JSON existente (traducciones, etiquetas).
  - `calls`: instrucciones que se insertan donde arranca el mod, por ejemplo
    `RubiBlock.register();`. En NeoForge y Forge, `layout.main.argument` es la variable que
    hay que pasarles.
  - `open`: archivo que se abre al terminar.

### `loader`: crear, leer y cambiar proyectos

| Función | Qué hace |
|---|---|
| `listGameVersions({ includeUnstable })` | Versiones de Minecraft, de la más nueva a la más antigua |
| `resolveDependencies(version)` | Todo lo que necesita esa versión |
| `createProject(spec, dir, deps)` | Escribe un proyecto que compila sin editar |
| `readProject(dir)` | Reconoce un proyecto suyo, o `undefined` |
| `applyDependencies(dir, deps)` | Cambia de versión sin tocar el código del usuario |
| `compatibilityWarnings(from, to)` | Avisos antes de cambiar de versión |
| `tasks` | Tareas de Gradle para ejecutar, depurar y compilar |
| `codeLayout(dir)` *(opcional)* | Dónde va el código; sin ella no hay Acceso rápido |
| `applyLibraries(dir, libs, removed)` *(opcional)* | Añade y quita librerías |
| `supportsLibraries(version)` *(opcional)* | `false` si esa versión no las admite |

Consulta las versiones por internet en vez de escribirlas en el código: así las nuevas de
Minecraft aparecen solas.

`packages/idemods-loader-kit` tiene piezas comunes: el Gradle wrapper, la lectura de
`gradle.properties`, el bloque de librerías y una base para loaders de la familia de Forge.

### `libraries`: catálogo de librerías

- `listLibraries()`: nombre, descripción y página de cada una.
- `resolve(ids, loader, version)`: versión concreta de cada una, más las que necesite.

El catálogo incluido está en [`modules/libraries/catalog.json`](../modules/libraries/catalog.json).

## Módulos dentro de este repositorio

Están en `modules/`, en TypeScript. `npm run build:modules` deja cada uno en un solo
archivo, `dist/index.js`, sin dependencias externas.

Comprobaciones para un loader nuevo:

```powershell
npm test
npm run test:matrix -- miloader          # crea y compila proyectos reales
npm run test:run -- --debug miloader     # abre el juego, depura y recarga
```

## Publicar una actualización de un módulo

1. Sube el número de `version` en su `module.json` y en su `package.json`.
2. En GitHub, abre **Actions > Publicar módulos > Run workflow**.

El flujo ejecuta las pruebas y deja los `.zip` y el índice `modules.json` en la versión
`modules` de GitHub Releases. IDEMods avisa a cada usuario y comprueba la huella SHA-256 de
cada archivo antes de instalarlo.
