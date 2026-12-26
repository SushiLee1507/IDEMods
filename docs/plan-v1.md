# IDEMods — Plan de implementación v1

Estado: borrador 0.1 · 2026-11-16 · ver [diseno-arquitectura.md](diseno-arquitectura.md)

Estrategia: **un corte vertical primero**. Se lleva CU-01 de punta a punta con Fabric
(M0–M6) y después se amplía a más loaders y a los requisitos *Should* (M7). Cada hito
termina con algo que se puede ejecutar y probar.

## Requisitos del equipo de desarrollo

Para compilar Theia en Windows hace falta:

- Node.js 22 LTS
- Git en el PATH (ahora mismo solo está el de GitHub Desktop, que no queda en el PATH)
- Python 3 y Visual Studio Build Tools con "Desarrollo para el escritorio con C++"
  (módulos nativos de node-gyp)

---

## M0 — Esqueleto y CI

**Entrega**: la app IDEMods arranca en Electron con su marca y abre una carpeta con un
proyecto Java, con resaltado y autocompletado.

- Monorepo con npm workspaces (estructura del diseño, sección 2)
- `applications/electron` basado en la plantilla de producto de Theia; nombre, iconos y
  "Acerca de" propios
- Plugins `redhat.java` y `vscode-java-debug` incluidos
- Paquete i18n es/en con el selector de idioma (RNF-03)
- CI: lint, tests y build en Windows y Linux (RNF-09)

**Hecho cuando**: CI en verde y `npm start` abre IDEMods en español o inglés.

## M1 — Toolchains y descargas

**Entrega**: IDEMods descarga e instala un JDK aislado y es capaz de repararlo.

- Gestor de descargas: HTTPS, checksum, `Range`, reintentos, instalación atómica
- `ToolchainService`: JDK Temurin por versión mayor, `gradle-home` propio
- Pantalla de primer arranque "Preparando tu entorno"
- Diagnóstico con "Reparar" (RF-13)

**Hecho cuando**: pasan las pruebas de RNF-06 (cortar la red y reanudar), RNF-07 (PATH y
`java -version` intactos) y RNF-08 (rechaza un checksum alterado).

## M2 — Módulos y proyecto Fabric

**Entrega**: "Nuevo mod" crea un proyecto Fabric que compila, y el loader y la versión
se pueden cambiar desde la barra superior.

- `idemods-module-api` y `ModuleHost` (carga desde `%LOCALAPPDATA%\IDEMods\modules`)
- `loader-fabric`: versiones, dependencias, generación de proyecto, diff de dependencias
- Asistente Nuevo mod (RF-05) y barra superior con selector (RF-02, RF-03, RF-04)

**Hecho cuando**: la prueba de matriz con 3 versiones de Fabric crea el proyecto y pasa
`gradlew build`, y la prueba de RNF-04 (añadir un módulo sin tocar el núcleo) se cumple.

## M3 — Ejecutar, compilar y logs

**Entrega**: Minecraft se abre con el mod de un clic, y otro clic genera el `.jar`.

- `GameRunner`: Ejecutar (RF-08) y Compilar .jar (RF-12)
- Panel de logs con filtros, errores resaltados y enlaces a líneas de código (RF-11)

**Hecho cuando**: el `.jar` generado carga en un cliente normal de Fabric.

## M4 — Depuración y recarga en caliente

**Entrega**: breakpoints, inspección de variables y Hot Code Replace con el juego
abierto.

- Botón Depurar: el juego espera al depurador, que se conecta solo (RF-09)
- Botón Aplicar cambios: agente propio de recarga en caliente (RF-10)
- Reinicio guiado para los cambios estructurales
- Pendiente: prototipo de "Recarga ampliada" con JetBrains Runtime (ver decisiones)

**Hecho cuando**: CU-04 funciona de principio a fin con Fabric.

## M5 — Acceso rápido

**Entrega**: plantillas de entidad, bloque y bloque de acción.

- Contrato de módulos de plantillas y escritura segura en el proyecto
- `templates-fabric`: código comentado, modelo, textura y `lang`
- Inserción del registro en la clase principal, o código para pegarlo si no está claro

**Hecho cuando**: cada plantilla compila y aparece en el juego sin editar (prueba
automática de compilación más verificación manual en el juego).

## M6 — Instalador y validación de CU-01

**Entrega**: instalador NSIS por usuario, firmado si hay certificado.

- electron-builder, accesos directos, desinstalador que limpia `%LOCALAPPDATA%\IDEMods`
  (preguntando antes)
- Medición en una VM con Windows limpio y prueba de usabilidad con 5 personas
  (RNF-01, RNF-02)
- Fijar el hardware mínimo (hecho: 8 GB, recomendado 16 GB)
- Pendiente: Windows limpio y las 5 personas, con la guía [prueba-cu01.md](prueba-cu01.md)

**Hecho cuando**: las 5 personas completan CU-01 en 5 minutos o menos de interacción y
sin documentación externa. **Aquí acaba el corte vertical.**

## M7 — Ampliación hasta la v1 completa

En orden sugerido:

1. `loader-quilt` (reutiliza buena parte de Fabric)
2. `loader-neoforge`
3. `loader-forge`
4. Librerías comunes (RF-14)
5. Integración Git y GitHub (RF-15)
6. Actualización del IDE y de sus módulos (RF-16)
7. Documentar la API de módulos (RF-17): [crear-modulos.md](crear-modulos.md)

**Hecho cuando**: todos los *Must* pasan su verificación con los 4 loaders (SRS
sección 7).

Estado: los 4 loaders crean, compilan, ejecutan y recargan en caliente un mod con las tres
plantillas (NeoForge y Forge en todas sus versiones estables; Quilt y Fabric en una muestra).
La depuración se probó en 2 a 4 versiones por loader.
Falta fuera del código: Windows limpio, 5 personas (CU-01), el .jar en un Minecraft normal,
publicar en GitHub con una cuenta real y la primera versión pública (de ella dependen las
actualizaciones).

---

## Decisiones pendientes y cuándo tomarlas

| Decisión | Cuándo |
|---|---|
| Contenido de las plantillas | Decidido en M5: código + recursos |
| Recarga estructural con JBR: ¿entra en la v1? (propuesta: no, basta el reinicio guiado) | Antes de M6 |
| Hardware y versiones de Windows mínimos | Decidido en M6: 8 GB de RAM (16 recomendado), Windows 10 22H2 de 64 bits |
| Licencia y distribución, certificado de firma | Antes de M6 |
| ¿Lanzar la v1 con Fabric + Quilt y dejar Forge/NeoForge para la 1.1? | Decidido en M7: los 4 loaders entran en la v1 |
| Repositorio público o privado: las actualizaciones solo funcionan con versiones públicas | Antes de publicar la v1 |
