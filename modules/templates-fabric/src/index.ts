import type { LocalizedText, QuickTemplate, TemplateModule, TemplateOutput, TemplateRequest } from 'idemods-module-api';
import { block } from './blocks.js';
import { type Context, createContext } from './common.js';
import { api, food, gameRule, hud, item, machine, mixin, ore, sword, wand } from './content.js';
import { entity } from './entity.js';
import type { Platform } from './java.js';
import { fabricPlatform } from './platform.js';
import { isSupported } from './versions.js';

const BASIC: LocalizedText = { en: 'Simple content', es: 'Contenido sencillo' };
const ACTION: LocalizedText = { en: 'Things that do something', es: 'Cosas que hacen algo' };
const WORLD: LocalizedText = { en: 'World and creatures', es: 'Mundo y criaturas' };
const GAME: LocalizedText = { en: 'Change the game', es: 'Cambiar el juego' };
const ADVANCED: LocalizedText = { en: 'Advanced', es: 'Avanzado' };

/** De más fácil a más difícil: la ventana las muestra en este orden. */
export const TEMPLATES: QuickTemplate[] = [
    {
        id: 'item', group: BASIC, icon: 'package',
        name: { en: 'Item', es: 'Objeto' },
        description: { en: 'Something to carry: a gem, a coin, an ingredient.', es: 'Algo que se lleva encima: una gema, una moneda, un ingrediente.' },
        example: { en: 'Ruby', es: 'Rubí' }
    },
    {
        id: 'block', group: BASIC, icon: 'symbol-method',
        name: { en: 'Block', es: 'Bloque' },
        description: { en: 'A block you can place and mine.', es: 'Un bloque que se coloca y se pica.' },
        example: { en: 'Ruby Block', es: 'Bloque de Rubí' }
    },
    {
        id: 'food', group: BASIC, icon: 'heart',
        name: { en: 'Food', es: 'Comida' },
        description: { en: 'Restores hunger and heals for a few seconds.', es: 'Quita el hambre y cura unos segundos.' },
        example: { en: 'Magic Apple', es: 'Manzana Mágica' }
    },
    {
        id: 'action-block', group: ACTION, icon: 'zap',
        name: { en: 'Action block', es: 'Bloque de acción' },
        description: { en: 'Right-click it for a message, a sound and speed.', es: 'Con el clic derecho da un mensaje, un sonido y velocidad.' },
        example: { en: 'Speed Button', es: 'Botón de Velocidad' }
    },
    {
        id: 'sword', group: ACTION, icon: 'flame',
        name: { en: 'Sword', es: 'Espada' },
        description: { en: 'A weapon that sets enemies on fire.', es: 'Un arma que prende fuego a los enemigos.' },
        example: { en: 'Fire Sword', es: 'Espada de Fuego' }
    },
    {
        id: 'wand', group: ACTION, icon: 'wand',
        name: { en: 'Wand', es: 'Varita' },
        description: { en: 'Right-click to launch yourself where you look.', es: 'Con el clic derecho te impulsa hacia donde miras.' },
        example: { en: 'Wind Wand', es: 'Varita del Viento' }
    },
    {
        id: 'machine', group: ACTION, icon: 'gear',
        name: { en: 'Machine', es: 'Máquina' },
        description: { en: 'Has its own window, works over time and remembers what it holds.', es: 'Tiene ventana propia, trabaja sola y recuerda lo que guarda.' },
        example: { en: 'Diamond Press', es: 'Prensa de Diamantes' }
    },
    {
        id: 'ore', group: WORLD, icon: 'globe',
        name: { en: 'Ore', es: 'Mineral' },
        description: { en: 'Appears underground when the world is generated.', es: 'Aparece bajo tierra al generarse el mundo.' },
        example: { en: 'Ruby Ore', es: 'Mineral de Rubí' }
    },
    {
        id: 'entity', group: WORLD, icon: 'bug',
        name: { en: 'Creature', es: 'Criatura' },
        description: { en: 'Peaceful, with its own model, texture and spawn egg.', es: 'Pacífica, con modelo, textura y huevo propios.' },
        example: { en: 'Forest Critter', es: 'Bicho del Bosque' }
    },
    {
        id: 'game-rule', group: GAME, icon: 'settings',
        name: { en: 'Game rule', es: 'Regla del juego' },
        description: { en: 'Reacts to what happens: mining stone may give a diamond.', es: 'Reacciona a lo que pasa: al picar piedra puede salir un diamante.' },
        example: { en: 'Lucky Mining', es: 'Picar con Suerte' }
    },
    {
        id: 'hud', group: GAME, icon: 'screen-full',
        name: { en: 'On-screen text', es: 'Texto en pantalla' },
        description: { en: 'Shows your coordinates while you play.', es: 'Muestra tus coordenadas mientras juegas.' },
        example: { en: 'Coordinates', es: 'Coordenadas' }
    },
    {
        id: 'mixin', group: ADVANCED, icon: 'beaker',
        name: { en: 'Mixin', es: 'Mixin' },
        description: { en: 'Changes the code of Minecraft itself: a higher jump.', es: 'Cambia el código del propio Minecraft: un salto más alto.' },
        example: { en: 'High Jump', es: 'Salto Alto' }
    },
    {
        id: 'api', group: ADVANCED, icon: 'library',
        name: { en: 'API for other mods', es: 'API para otros mods' },
        description: { en: 'Lets other mods connect to yours.', es: 'Permite que otros mods se conecten al tuyo.' },
        example: { en: 'Messages', es: 'Mensajes' }
    }
];

/** Plantillas que se escriben igual para todos los loaders. */
export function generateContent(context: Context, platform: Platform): TemplateOutput {
    const templates: Record<string, (c: Context, p: Platform) => TemplateOutput> = { item, food, sword, wand, machine, ore, 'game-rule': gameRule, hud, mixin, api };
    const template = templates[context.templateId];
    if (!template) {
        throw new Error(`Plantilla desconocida: ${context.templateId}`);
    }
    return template(context, platform);
}

export function activate(): TemplateModule {
    return {
        id: 'templates-fabric',
        listTemplates: version => isSupported(version) ? TEMPLATES : [],
        generate(request: TemplateRequest): TemplateOutput {
            const context = createContext(request);
            switch (request.templateId) {
                case 'block':
                    return block(context, false);
                case 'action-block':
                    return block(context, true);
                case 'entity':
                    return entity(context);
                default:
                    return generateContent(context, fabricPlatform(context));
            }
        }
    };
}
