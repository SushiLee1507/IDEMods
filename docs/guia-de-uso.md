# Guía de uso de IDEMods

Cómo instalar la app, crear tu primer mod, probarlo en Minecraft y compartirlo. Al final hay
una [lista para probar la versión 1.0.0](#lista-de-prueba-de-la-100) en tu PC.

## Antes de empezar

- Windows 10 (22H2) o Windows 11, de 64 bits.
- 8 GB de RAM; mejor 16 GB.
- Unos 4 GB libres en el disco. Cada versión de Minecraft que uses ocupa algo más.
- Internet la primera vez que uses cada versión.

No hace falta instalar Java ni tener Minecraft abierto. IDEMods descarga lo que necesita y no
cambia el Java de tu PC.

## 1. Instalar

1. Abre `IDEMods-Setup-1.0.0.exe`. Si lo has creado tú, está en `applications/electron/dist/`.
2. Si Windows dice "Windows protegió su PC", pulsa **Más información → Ejecutar de todas
   formas**. Sale porque el instalador todavía no está firmado.
3. IDEMods se abre solo. En **Preparando tu entorno**, pulsa **Empezar** y espera a que
   termine de descargar Java.

## 2. Crear un mod

1. Pulsa **Nuevo mod** en la barra de arriba (o **Archivo → Nuevo mod…**).
2. Escribe un nombre. El ID del mod y el paquete Java se rellenan solos.
3. Elige el loader y la versión de Minecraft. Para la primera prueba: **Fabric** y **1.21.1**.
4. Pulsa **Crear mod**.

Se guarda en `Documentos\IDEMods`, salvo que elijas otra carpeta.

**¿Qué loader elijo?** El loader es el programa que carga los mods en Minecraft. Quien juegue
con tu mod necesita el mismo, y después no se puede cambiar.

| Loader | Cuándo elegirlo |
|---|---|
| Fabric | Para empezar: es ligero y se actualiza rápido |
| NeoForge | Mods grandes en versiones recientes |
| Forge | Si quieres jugar con otros mods que son de Forge |
| Quilt | Si ya usas Quilt. Llega hasta la 26.3 y no admite GeckoLib ni JEI |

## 3. Añadir algo al juego

Pulsa **Acceso rápido**, elige qué quieres, ponle nombre y pulsa **Crear**.

| Opción | Qué hace |
|---|---|
| Bloque | Se coloca, se pica y aparece en el menú creativo |
| Bloque de acción | Al hacer clic derecho muestra un mensaje, suena y te da velocidad |
| Entidad | Una criatura pacífica, con su huevo para hacerla aparecer |

Funciona desde Minecraft 1.20. IDEMods crea el código, con comentarios en español, y también
una textura de muestra.

**Para cambiar cómo se ve**, edita las imágenes `.png` con cualquier programa de dibujo:

- Bloques: `src/main/resources/assets/<id del mod>/textures/block/`
- Entidades: `src/main/resources/assets/<id del mod>/textures/entity/`

**Para cambiar el nombre**, edita `es_es.json` (español) y `en_us.json` (inglés) en
`src/main/resources/assets/<id del mod>/lang/`.

## 4. Probarlo en Minecraft

Pulsa **Ejecutar**. Se abre un Minecraft aparte con tu mod ya cargado: crea un mundo en modo
creativo y busca tu bloque por su nombre.

- **La primera vez con cada versión tarda.** Suele ser un minuto o dos, pero con Forge pueden
  ser varios minutos. Las siguientes son mucho más rápidas.
- El **Registro del juego**, abajo, muestra lo que va pasando. Los errores salen en rojo.
- Para cerrar el juego, pulsa **Detener**.

## 5. Cambiar el código con el juego abierto

1. Con Minecraft abierto, cambia algo dentro de un método. Por ejemplo, en tu bloque de
   acción, cambia `5 * 20` por `30 * 20` para que la velocidad dure 30 segundos.
2. Pulsa **Aplicar cambios** (o **Ctrl+F9**).
3. Vuelve al juego y pruébalo: no hace falta reiniciar.

Si añades o quitas métodos o campos, IDEMods te avisará de que hay que reiniciar Minecraft.

## 6. Depurar: parar el juego en una línea

Sirve para ver qué está pasando dentro de tu código.

1. Espera a que abajo ponga **Java: Ready**.
2. Haz clic a la izquierda del número de una línea. Aparece un punto rojo.
3. Pulsa **Depurar** y haz en el juego lo que ejecuta esa línea.
4. El juego se congela y el editor te enseña los valores en ese momento. Pulsa **F5** para
   seguir.

## 7. Usar librerías

En **Archivo → Librerías…** puedes añadir mods de otras personas para usarlos en el tuyo, como
GeckoLib (animaciones) o Just Enough Items (recetas). Marca las que quieras y pulsa
**Guardar cambios**. Si una no existe para tu versión, lo indica.

## 8. Cambiar de versión de Minecraft

Pulsa la versión en la barra de arriba y elige otra. Antes de tocar nada, IDEMods te enseña
qué va a cambiar.

Tu código no se modifica. Como Minecraft cambia entre versiones, puede que después tengas que
corregirlo a mano. Haz una copia de la carpeta del mod antes de un salto grande.

## 9. Compartir tu mod

Pulsa **Compilar .jar** y luego **Mostrar en la carpeta**. Ese archivo es tu mod.

Para usarlo en un Minecraft normal:

1. Instala el mismo loader, para la misma versión de Minecraft.
2. Copia el `.jar` en la carpeta `%APPDATA%\.minecraft\mods`.
3. Con Fabric o Quilt, pon también ahí **Fabric API**. Si usaste librerías, también van ahí.

Para guardar el código en internet, usa **Archivo → Publicar en GitHub…** y sigue los pasos.
Si el repositorio es público, cualquiera podrá ver el nombre y el correo que escribas.

## Si algo falla

| Qué pasa | Qué hacer |
|---|---|
| Falla la descarga | Revisa internet y pulsa **Reintentar**: sigue donde se quedó |
| Algo dejó de funcionar | **Ayuda → Diagnosticar entorno** y pulsa **Reparar** |
| Minecraft no se abre | Mira los **Errores** del Registro del juego |
| Todo el código sale en rojo | Espera a que abajo ponga **Java: Ready** |
| Parece parado al ejecutar Forge | Está preparando Minecraft. Mira el registro y espera |
| "Realms" o "authentication" en el registro | Es normal: el Minecraft de prueba no usa tu cuenta |

## Actualizar y desinstalar

- **Ayuda → Buscar actualizaciones…** avisará cuando haya versiones publicadas. Todavía no hay
  ninguna.
- Para quitarlo, ve a **Configuración → Aplicaciones** de Windows. Te preguntará si quieres
  borrar también Java, las descargas y los ajustes. Tus mods se quedan en
  `Documentos\IDEMods` en los dos casos.

## Lista de prueba de la 1.0.0

Hazla en orden. Los pasos marcados con ★ todavía no se han comprobado fuera de las pruebas
automáticas, así que son los más importantes.

- [ ] ★ El instalador termina y IDEMods se abre
- [ ] Java se descarga sin errores
- [ ] Creo un mod de Fabric 1.21.1
- [ ] Añado un bloque, un bloque de acción y una entidad
- [ ] **Ejecutar** abre Minecraft y encuentro las tres cosas en el modo creativo
- [ ] ★ El bloque de acción me da velocidad y la entidad se mueve
- [ ] ★ Cambio una textura, vuelvo a ejecutar y se ve la nueva
- [ ] Cambio la duración y **Aplicar cambios** funciona sin reiniciar
- [ ] **Depurar** para el juego en mi punto rojo
- [ ] Añado una librería y el juego sigue abriendo
- [ ] ★ **Compilar .jar** y el mod funciona en mi Minecraft normal
- [ ] ★ **Publicar en GitHub** sube el mod a mi cuenta
- [ ] Repito crear y ejecutar con NeoForge, Forge y Quilt
- [ ] ★ Al desinstalar, mis mods siguen en `Documentos\IDEMods`

Si algo falla, apunta **qué paso era**, **qué loader y versión** usabas y **qué ponía** el
mensaje. Con una captura de pantalla y el texto rojo del Registro del juego suele bastar.
