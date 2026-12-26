# IDEMods — Diseño de arquitectura (v1)

Estado: borrador 0.1 · 2026-11-16 · deriva del SRS 0.1

Este documento responde *cómo* se construye lo que el SRS define. Cada decisión cita los
requisitos que cubre. Las decisiones tomadas hasta ahora:

| Decisión | Elección | Motivo |
|---|---|---|
| Base del editor | **Eclipse Theia** (app Electron) | Diseñada para productos propios con marca; extensible por paquetes (RNF-04); ejecuta extensiones de VS Code desde Open VSX |
| Primer loader | **Fabric** | Metadatos públicos simples; builds rápidos; Quilt reutiliza casi todo |
| Lenguaje del IDE | TypeScript (frontend y backend Node de Theia) | Es el lenguaje de Theia; portable (RNF-10) |
| Lenguaje de los mods | Java (SRS 2.4) | — |

---

## 1. Vista general

```
┌─────────────────────────── App IDEMods (Electron) ───────────────────────────┐
│ Frontend (Theia)                                                              │
│  ├─ Barra superior: loader · versión MC · [Ejecutar] [Depurar] [Compilar .jar]│
│  ├─ Explorador · Editor Java (JDT LS) · Panel de logs                         │
│  ├─ Asistente "Nuevo mod" · Panel Acceso rápido · Diagnóstico                 │
│  └─ i18n es / en                                                              │
│                         ▲ RPC JSON (Theia)                                    │
│ Backend (Node)          ▼                                                     │
│  ├─ ProjectService      modelo del proyecto (.idemods/project.json)           │
│  ├─ ToolchainService    JDKs, Gradle home, descargas verificadas              │
│  ├─ ModuleHost          carga módulos de loader/plantillas en tiempo de ejec. │
│  ├─ GameRunner          gradlew runClient / build, captura de salida          │
│  └─ LogService          parseo y clasificación de logs                        │
│                                                                               │
│ Plugins VS Code incluidos: redhat.java · vscjava.vscode-java-debug            │
└───────────────────────────────────────────────────────────────────────────────┘
        │ HTTPS + checksum                     │ procesos hijos (JAVA_HOME local)
        ▼                                      ▼
 Mojang / Fabric meta / Maven / Adoptium   Gradle wrapper → Loom → Minecraft
```

Principio rector: **el núcleo no sabe nada de un loader concreto**. Todo lo específico
de Fabric (y luego Quilt, NeoForge, Forge) vive en un módulo.

---

## 2. Estructura del repositorio

```
IDEMods/
├─ applications/
│  └─ electron/              App Theia empaquetada: marca, menú, electron-builder (NSIS)
├─ packages/
│  ├─ idemods-core/          Extensión Theia: interfaz, traducciones y servicios
│  ├─ idemods-toolchain/     Descargas verificadas, JDK, Git, actualizaciones, diagnóstico
│  ├─ idemods-projects/      Carga de módulos, proyectos, Gradle, logs, recarga en caliente
│  ├─ idemods-module-api/    Tipos e interfaces públicos que implementan los módulos
│  └─ idemods-loader-kit/    Piezas comunes de los loaders (se empaquetan dentro de cada uno)
├─ modules/
│  ├─ loader-fabric/  loader-quilt/  loader-neoforge/  loader-forge/
│  ├─ templates-fabric/      Acceso rápido para Fabric y Quilt
│  ├─ templates-forge/       Acceso rápido para NeoForge y Forge
│  └─ libraries/             Catálogo de librerías comunes
├─ test/
│  └─ matrix/                Pruebas de matriz loader × versión (RF-02/03)
└─ docs/
```

Gestor: npm workspaces. CI: GitHub Actions en `windows-latest` (objetivo v1) y
`ubuntu-latest` (vigila RNF-10 a coste bajo).

---

## 3. Sistema de módulos (RF-17, RNF-04, RNF-05)

Las extensiones de Theia se compilan dentro de la app, así que no bastan para añadir
loaders sin recompilar. Por eso hay dos niveles:

1. **Núcleo**: extensiones Theia en `packages/`. Cambian solo con una versión del IDE.
2. **Módulos IDEMods**: carpetas que `ModuleHost` carga en tiempo de ejecución, incluidas
   con la app o descargadas en `%LOCALAPPDATA%\IDEMods\modules\`. Si un módulo está en los
   dos sitios gana la versión más nueva: uno descargado hace meses no tapa al de un IDE nuevo.

Cada módulo es `module.json` (id, versión, tipo, compatibilidad y punto de entrada) más un
solo archivo `dist/index.js`, sin node_modules. El contrato completo y un ejemplo están en
[crear-modulos.md](crear-modulos.md).

- **Versiones nuevas de Minecraft** aparecen solas: los módulos consultan metadatos en
  vivo (con caché), nunca listas fijas en el código (RNF-05).
- **Seguridad**: el código de un módulo corre con permisos del backend. En la v1 solo se
  publican módulos propios, y se comprueba su SHA-256; no llevan firma. La apertura a
  terceros (RF-17 "más adelante") necesita firma y un modelo de permisos aparte.
- **Actualización** (RF-16): ver 4.5.

---

## 4. Toolchains y descargas (RF-01, RF-13, RNF-06/07/08)

### 4.1 Aislamiento

Todo vive bajo `%LOCALAPPDATA%\IDEMods\`:

```
toolchains\jdk-21.0.x\     JDKs Temurin, uno por versión mayor
gradle-home\               GRADLE_USER_HOME propio (caches, wrappers, Loom)
modules\                   módulos IDEMods
downloads\.partial\        descargas en curso (reanudables)
```

- `JAVA_HOME`, `PATH` y `GRADLE_USER_HOME` se fijan **solo en el entorno del proceso
  hijo** que lanza Gradle. No se toca el registro, el PATH ni el Java del sistema (RNF-07).
- La prueba de RNF-07 compara `java -version` y `PATH` antes y después de instalar.

### 4.2 Elección del JDK

El JSON de cada versión de Minecraft (desde
`piston-meta.mojang.com/mc/game/version_manifest_v2.json`) trae
`javaVersion.majorVersion`. Esa es la fuente de verdad. Si falta (versiones antiguas),
se usa Java 8. No hay tablas fijas en el código. Los JDK se obtienen de la API de Adoptium,
que entrega el SHA-256 de cada paquete.

> Nota: la numeración de Minecraft ya no es siempre `1.x` y las versiones recientes se
> publican sin ofuscar. El código no debe suponer el formato `1.x.y` ni que siempre
> hagan falta mappings: es decisión del módulo según la versión.

### 4.3 Gestor de descargas

| Propiedad | Implementación |
|---|---|
| Solo HTTPS (RNF-08) | URLs `http:` rechazadas |
| Checksum (RNF-08) | SHA-256 (Adoptium, `distributionSha256Sum` de Gradle) o SHA-1 (Mojang); sin checksum conocido no se instala |
| Reanudar (RNF-06) | Cabecera `Range` sobre `.partial`; reintentos con espera exponencial |
| Nunca a medias (RNF-06) | Extraer a carpeta temporal y renombrar al final; un manifiesto de instalación marca qué está completo |
| Errores claros | Cada fallo se traduce a un código y a un mensaje i18n con la acción sugerida |

El **diagnóstico** (RF-13) recorre el manifiesto, verifica checksums y vuelve a ejecutar
el paso que falte o esté corrupto.

### 4.4 Qué hace el instalador (RF-01)

- El instalador NSIS (electron-builder) instala solo la app, para el usuario actual, sin
  preguntas ni permisos de administrador. Pesa unos 230 MB y ocupa 650 MB.
- Los plugins y los módulos van fuera de `app.asar`; `scripts/main.mjs` indica dónde están.
- El desinstalador pregunta si borrar también Java, la caché y los ajustes. Los mods del
  usuario no se tocan nunca. Al actualizar no se pregunta ni se borra nada.
- `THIRD_PARTY_NOTICES.txt` recoge las licencias de todo lo incluido y se genera en cada
  empaquetado.
- Sin certificado, el instalador sale sin firmar y Windows avisa de "editor desconocido".
- En el primer arranque, una pantalla "Preparando tu entorno" descarga el JDK más
  reciente con el gestor de 4.3. Es el mismo código que el
  diagnóstico, así que reanudar y reparar salen gratis.
- Los archivos del juego y los mappings los descarga Loom en el primer build del
  proyecto (paso 4 de CU-01), dentro de `gradle-home`.

### 4.5 Actualizaciones (RF-16)

- **IDE**: se consulta la última versión de GitHub Releases. El instalador se descarga con
  el gestor de 4.3 y la huella SHA-256 que publica GitHub; después se cierra IDEMods, el
  instalador lo sustituye en silencio y lo vuelve a abrir.
- **Módulos**: se publican en la versión `modules`, con un índice `modules.json` (versión y
  SHA-256 de cada .zip). Se instalan en una carpeta temporal y se cambian de golpe. Sirven
  sin reiniciar, así que una versión nueva de Minecraft no obliga a actualizar el IDE.
- Se busca una vez al arrancar, en silencio si no hay nada, y desde Ayuda.
- Solo funciona si las versiones del repositorio son públicas.

### 4.6 Git y GitHub (RF-15)

- Se usa el Git del PC. Si no hay, se descarga MinGit (unos 50 MB) a la carpeta de IDEMods.
- El control de código es el plugin Git de VS Code. "Archivo > Publicar en GitHub" añade el
  camino guiado: crear el repositorio en la web, pegar su dirección y subir el mod.
- La sesión de GitHub la gestiona Git Credential Manager en el navegador: IDEMods no ve ni
  guarda contraseñas. El nombre y el correo se guardan solo en ese proyecto.

---

## 5. Módulos de loader (RF-02 a RF-05, RF-14)

### 5.1 Fabric

| Dato | Fuente |
|---|---|
| Versiones del juego | `meta.fabricmc.net/v2/versions/game` |
| Versiones del loader | `meta.fabricmc.net/v2/versions/loader` |
| Yarn (si aplica) | `meta.fabricmc.net/v2/versions/yarn/{game}` |
| Fabric API | `maven.fabricmc.net/net/fabricmc/fabric-api/fabric-api/maven-metadata.xml` |
| Fabric Loom | `maven.fabricmc.net/net/fabricmc/fabric-loom/maven-metadata.xml` |
| JDK | `javaVersion` del JSON de Mojang |

- **Nuevo proyecto**: plantilla propia equivalente al *example mod* de Fabric, con
  marcadores (`modId`, `nombre`, `paquete`, versiones). Incluye el Gradle wrapper con
  `distributionSha256Sum`.
- **Cambio de versión** (RF-04): calcula el `DependencyDiff` (loader, Loom, Fabric API,
  JDK, mappings) y lo muestra antes de aplicar. Reescribe `gradle.properties` y
  `fabric.mod.json`, nunca el código del usuario. El aviso de posibles incompatibilidades
  de código se queda en "puede romper la API X" en la v1.

### 5.2 Los demás loaders

| Loader | Herramienta | Versiones | Particularidades |
|---|---|---|---|
| Quilt | Quilt Loom | De 1.14 a 26.3; plantillas desde 1.20 | Usa Fabric API: la API propia de Quilt no se publica desde 1.21.1. El Loom de Quilt aún falla con la 26.4 (`unsupportedSince` en `quilt-meta.json`) y rechaza GeckoLib y JEI |
| NeoForge | ModDevGradle | Desde 1.20.4 | Sus herramientas usan el JDK de Gradle, para no pedir otro |
| Forge | ForgeGradle 7 | Desde 1.20.1 | Antes de 1.20.6, el .jar se traduce a nombres SRG al compilar |

- NeoForge y Forge comparten `ForgeFamilyLoader`; Quilt reutiliza el módulo de Fabric.
- El ID del mod no lleva guiones en ningún loader: NeoForge y Forge no cargan un mod así.
- Quilt compila `src/client` junto con el resto: su cargador no encuentra las librerías que
  Loom divide en cliente y común.
- Los JDK de IDEMods se apuntan en el `gradle.properties` propio de Gradle, porque el editor
  de Java lo lanza por su cuenta y así encuentra el que pide cada versión.
- ForgeGradle prepara Minecraft en una carpeta compartida sin protegerla. Un script en
  `init.d` da turnos: si se pulsa Ejecutar mientras el editor importa, uno espera al otro.
- En Forge, el editor compila en `bin/` y el juego en `build/sourceSets`. ForgeGradle los
  junta de serie, y el editor dejaba allí un `mods.toml` sin rellenar que el juego rechaza.
- Quilt lanza el juego con `-XX:StackShadowPages=32`, como el lanzador oficial y Fabric Loom.
  Sin ella, la 26.3 se cerraba de golpe al depurar (4 de 8 veces; con ella, 0 de 8).
- Forge no arranca si la lista de librerías pasa de unos 31 000 caracteres (límite de Windows).
  Con la carpeta normal hay unos 5 000 de margen; con `%LOCALAPPDATA%` en una ruta muy larga, no.
- Una versión es "estable" en NeoForge si no es solo beta, y en Forge si la recomiendan.
- El loader de un mod no se puede cambiar después: cada uno necesita código distinto. El
  IDE lo explica y propone crear un mod nuevo.

### 5.3 Librerías comunes (RF-14)

- El catálogo es un módulo (`libraries`) y las versiones salen de Modrinth en vivo. Se
  añaden también las que cada librería necesita.
- El loader escribe un bloque delimitado en `build.gradle` (`// idemods:libraries
  begin/end`) y declara como obligatorias las que el mod usa en su código.
- Al cambiar de versión de Minecraft se actualizan solas. Si una no existe para la nueva,
  se avisa antes y se quita.
- En Forge anterior a 1.20.6 no se ofrecen: esos .jar usan nombres SRG.

---

## 6. Editor, ejecución y depuración

### 6.1 Editor Java (RF-06)

Se incluyen como plugins de Theia, desde Open VSX:

- `redhat.java` (Eclipse JDT Language Server): autocompletado, navegación y
  refactorización. Se importa el proyecto Gradle automáticamente.
- `vscjava.vscode-java-debug`: depurador.

Se preconfigura `java.jdt.ls.java.home` y `java.import.gradle.java.home` apuntando al JDK
gestionado, y `java.import.gradle.user.home` al `gradle-home` propio.

### 6.2 Ejecutar, compilar y logs (RF-08, RF-11, RF-12)

- **Ejecutar**: `GameRunner` lanza `gradlew runClient` (tarea del módulo) con el entorno
  aislado de 4.1.
- **Compilar .jar**: `gradlew build`. El artefacto es el que indica el `artifactGlob` del
  módulo (para Fabric, el jar remapeado de `build/libs/` sin `-sources`). Se ofrece
  "Abrir carpeta" o "Copiar a…".
- **Logs**: `LogService` lee la salida del proceso y `run/logs/latest.log`, clasifica por
  nivel, agrupa trazas de excepción y convierte cada `at com.miempresa.MiClase(MiClase.java:42)`
  en un enlace si el paquete pertenece al código fuente del proyecto (CU-04, paso 1).

### 6.3 Depuración y recarga en caliente (RF-09, RF-10)

Todo se configura desde un script de inicialización de Gradle (`gradle-init/idemods.gradle`),
sin tocar el `build.gradle` del usuario.

- **Depurar**: el juego arranca esperando al depurador en `127.0.0.1` (puerto 5005 o el
  primero libre) y el frontend conecta java-debug con una configuración `attach`.
- **Recarga en caliente**: funciona con Ejecutar y con Depurar. Al pulsar "Aplicar cambios"
  se compila con el Gradle del proyecto y un agente Java dentro del juego sustituye las
  clases que cambiaron. El agente se conecta a IDEMods por la red local con una clave de
  un solo uso. Se compila en el equipo del usuario, con el JDK de IDEMods, la primera vez.
  - No se usa el Hot Code Replace de java-debug: recompila con el compilador de Eclipse,
    que nombra las lambdas de otra forma que `javac`, y la JVM rechaza esos cambios.
  - Al depurar, el depurador se reconecta tras cada recarga para que los breakpoints
    caigan en las líneas nuevas. Si el juego estaba en pausa, continúa.
- **Cambios estructurales** (métodos, campos o clases base nuevos): Java no los admite. El
  IDE lo explica y ofrece "Reiniciar Minecraft" con un clic (reinicio guiado).
  - "Recarga ampliada" con **JetBrains Runtime** (`-XX:+AllowEnhancedClassRedefinition`):
    sin prototipo todavía. El agente serviría igual. Propuesta: dejarla para después de la v1.
- **Cierre**: Gradle vigila el proceso de IDEMods y cierra el juego si desaparece. En
  Windows el backend termina de golpe y no puede hacerlo él mismo.

---

## 7. Acceso rápido (RF-07)

- Las plantillas son módulos aparte (`templates-fabric` y `templates-forge`). Son funciones
  que generan el código para la versión exacta del proyecto: la API de Minecraft cambia
  casi en cada versión, y un archivo con marcadores no bastaría.
- El módulo solo describe el resultado (archivos nuevos, JSON que combinar y llamadas de
  registro). Lo escribe el núcleo, que nunca sobrescribe archivos y deshace todo si falla.
- Cada elemento es una clase con su propio `register()`. IDEMods añade una línea al
  principio del método que inicia el mod. Si no hay un único sitio claro, no toca la clase
  y muestra el código para pegarlo.
- Cada plantilla genera código comentado en el idioma del usuario **más** modelo, textura
  de muestra propia, traducciones (es/en), botín y etiqueta de herramienta.
- Versiones: todas las estables desde 1.20, de 1.20 a 26.4.1, compiladas una a una. Con
  1.19 y anteriores se avisa de que no hay plantillas.
- Cambiar la versión de Minecraft de un mod no actualiza lo ya generado: es código del
  usuario.

---

## 8. Interfaz e idioma (SRS 5.1, RNF-03)

- La barra superior es una contribución de toolbar de Theia con el selector de loader
  y versión y los tres botones.
- Toda cadena visible pasa por `nls.localize` de Theia. Hay paquetes `es` y `en`, y el
  idioma se cambia desde Preferencias.
- La marca (nombre, iconos, splash, "Acerca de") vive en `applications/electron/`.

---

## 9. Calidad (RNF-09)

| Nivel | Qué | Dónde |
|---|---|---|
| Unitarias | Resolución de versiones, diff de dependencias, gestor de descargas (con servidor HTTP falso que corta la conexión), plantillas | Cada paquete y módulo, en cada PR |
| Matriz | Por loader: crear proyecto + `gradlew build` en 3 versiones (antigua, intermedia, última) | A mano (`npm run test:matrix`) antes de publicar |
| Plantillas | Generar cada plantilla y compilar sin editar | Dentro de la matriz |
| Juego | Abrir Minecraft con cada loader, depurar y recargar | A mano (`npm run test:run`) antes de publicar |
| Sistema/manual | Ejecutar, depurar, recargar, logs; jar en cliente real | Checklist por release |
| Usabilidad | CU-01 cronometrado en VM limpia, 5 personas | Antes de la v1 |

---

## 10. Trazabilidad

| Requisito | Componente | Hito |
|---|---|---|
| RF-01 | ToolchainService, instalador | M1, M6 |
| RF-02, RF-03 | Módulos de loader, barra superior | M2, M7 |
| RF-04 | LoaderModule.diffDependencies | M2 |
| RF-05 | Asistente Nuevo mod | M2 |
| RF-06 | redhat.java | M0, M4 |
| RF-07 | templates-fabric, templates-forge | M5, M7 |
| RF-08, RF-11, RF-12 | GameRunner, LogService | M3 |
| RF-09, RF-10 | java-debug, JBR opcional | M4 |
| RF-13 | Diagnóstico | M1 |
| RF-14 | Módulo libraries | M7 |
| RF-15 | GitManager, plugin vscode.git | M7 |
| RF-16 | Updater, flujos de GitHub | M7 |
| RF-17 | ModuleHost, crear-modulos.md | M7 |
| RNF-03 | idemods-core/i18n | Desde M0 |
| RNF-04, RNF-05 | ModuleHost | M2 |
| RNF-06 a RNF-08 | Gestor de descargas | M1 |
| RNF-09 | CI | Desde M0 |

---

## 11. Riesgos y preguntas que siguen abiertas

| Tema | Riesgo / pregunta | Propuesta |
|---|---|---|
| Licencias | Theia (EPL-2.0) y redhat.java (EPL-2.0) permiten usarlos en un producto cerrado si no se modifican sus fuentes; si se modifican, esos cambios se publican | Consumir sin forkear; revisar antes de distribuir |
| Hardware mínimo | JDT LS + Gradle + Minecraft consumen mucha RAM | Mínimo 8 GB, recomendado 16 GB; 4 GB de disco; Windows 10 22H2 o posterior de 64 bits. Medido en M6: 5,6 GB con el editor, Gradle y Minecraft abiertos |
| Servicios externos | Caída de Mojang, Fabric o Adoptium rompe la instalación | Caché de metadatos y mensajes claros; mirror propio fuera de v1 |
| Recarga estructural | JBR añade peso y casos raros | Fuera de la v1; reinicio guiado en su lugar (propuesta) |
| Alcance de loaders | 4 loaders en la v1 multiplican la matriz | Fabric primero, luego Quilt, NeoForge y Forge (M7) |
