# Prueba de usabilidad de CU-01 (RNF-01, RNF-02)

Lo que falta para dar por cerrado M6: que 5 personas creen su primer mod en 5 minutos o
menos de interacción, sin ayuda ni documentación externa.

## Preparar el equipo

Un Windows limpio de 64 bits, sin Java ni herramientas de programación. Lo más fácil es
**Windows Sandbox** (Windows 10/11 Pro): se activa en "Activar o desactivar las
características de Windows", pide reiniciar, y cada vez que se abre empieza de cero.
Necesita conexión a internet y 8 GB de RAM libres en el equipo.

Copia `IDEMods-Setup-1.0.0.exe` al escritorio. Como no está firmado, Windows puede avisar
de "editor desconocido": **Más información → Ejecutar de todas formas**.

## Qué se le dice a la persona

> Con este instalador, crea un mod de Minecraft y ábrelo en el juego. Avísame cuando lo veas.

Nada más. No se le explica nada ni se le señala dónde pulsar.

## Qué se apunta

| Persona | Experiencia (programar / mods) | Tiempo total | Esperas (barras de progreso) | Interacción (total − esperas) | ¿Buscó ayuda fuera? | Dónde dudó |
|---|---|---|---|---|---|---|
| 1 | | | | | | |
| 2 | | | | | | |
| 3 | | | | | | |
| 4 | | | | | | |
| 5 | | | | | | |

**Se cumple** si las 5 terminan con 5 minutos o menos de interacción y ninguna busca ayuda.

## Referencia medida (automática, sin personas)

Equipo de desarrollo, perfil de usuario nuevo llamado "José Pérez", conexión rápida:

| Paso | Espera |
|---|---|
| Instalar | 18 s |
| Preparar el entorno (Java) | 8 s |
| Primera ejecución de Minecraft con el mod, con descargas | 67 s |

Las esperas dependen de la conexión: se descargan unos 1,4 GB en total. La persona solo
tiene que abrir el instalador, pulsar Empezar, Nuevo mod, escribir un nombre, Crear mod y
Ejecutar.
