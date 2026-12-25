# IDEMods
IDE para crear mods en minecraft

## Documentación

- [Diseño de arquitectura](docs/diseno-arquitectura.md)
- [Plan de implementación v1](docs/plan-v1.md)
- [Prueba de usabilidad de CU-01](docs/prueba-cu01.md)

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
| `npm run package` | Crea el instalador de Windows en `applications/electron/dist/` |
| `npm test` / `npm run lint` | Pruebas y revisión de estilo |
| `npm run test:integration` | Descarga real de un JDK y comprueba que el sistema no cambia (~200 MB) |
| `npm run test:matrix` | Crea y compila proyectos Fabric, con todas las plantillas, en 3 versiones de Minecraft (tarda varios minutos) |
| `npm run test:run -- 26.3 1.21.1` | Abre Minecraft con un mod de prueba y comprueba que se carga (abre la ventana del juego) |

## Estructura

```
applications/electron/        App de escritorio (marca, configuración, plugins)
packages/idemods-core/        Extensión núcleo de Theia: interfaz y servicios
packages/idemods-toolchain/   Descargas verificadas, JDKs aislados, diagnóstico
packages/idemods-module-api/  Contrato público de los módulos
packages/idemods-projects/    Carga de módulos y gestión de proyectos
modules/loader-fabric/        Módulo de Fabric (se carga en tiempo de ejecución)
modules/templates-fabric/     Plantillas de Acceso rápido para Fabric
test/matrix/                  Prueba de matriz loader × versión
test/integration/             Pruebas reales que abren Minecraft
docs/                         Diseño y plan
```
