# IDEMods
IDE para crear mods en minecraft

## Documentación

- [Diseño de arquitectura](docs/diseno-arquitectura.md)
- [Plan de implementación v1](docs/plan-v1.md)

## Desarrollo

Requisitos: Node.js 22, Git, Python 3 y Visual Studio Build Tools con
"Desarrollo para el escritorio con C++" **y** el componente individual
"MSVC v143 - Bibliotecas con mitigación de Spectre (x86/x64)"
(`Microsoft.VisualStudio.Component.VC.Runtimes.x86.x64.Spectre`).
Sin este último fallan los módulos nativos de Theia.

```bash
npm install
npm run download:plugins
npm run build:dev
npm run rebuild
npm start
```

| Comando | Qué hace |
|---|---|
| `npm install` | Instala dependencias de todo el monorepo |
| `npm run download:plugins` | Descarga los plugins de Java y el paquete de idioma a `plugins/` |
| `npm run build:dev` | Compila el núcleo y la app (modo desarrollo, más rápido) |
| `npm run build` | Igual, en modo producción |
| `npm run rebuild` | Recompila los módulos nativos para Electron (tras `npm install`) |
| `npm start` | Abre IDEMods |
| `npm test` / `npm run lint` | Pruebas y revisión de estilo |

## Estructura

```
applications/electron/   App de escritorio (marca, configuración, plugins)
packages/idemods-core/   Extensión núcleo de IDEMods
docs/                    Diseño y plan
```
