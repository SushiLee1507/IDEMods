import type { QuickTemplate, TemplateModule, TemplateOutput, TemplateRequest } from 'idemods-module-api';
import { block } from './blocks.js';
import { createContext } from './common.js';
import { entity } from './entity.js';
import { isSupported } from './versions.js';

export const TEMPLATES: QuickTemplate[] = [
    {
        id: 'block',
        icon: 'symbol-method',
        name: { en: 'Block', es: 'Bloque' },
        description: {
            en: 'A block you can place, mine and find in the creative menu.',
            es: 'Un bloque que se coloca, se pica y aparece en el menú creativo.'
        },
        example: { en: 'Ruby Block', es: 'Bloque de Rubí' }
    },
    {
        id: 'action-block',
        icon: 'zap',
        name: { en: 'Action block', es: 'Bloque de acción' },
        description: {
            en: 'A block that does something on right-click: a message, a sound and a speed boost.',
            es: 'Un bloque que hace algo con el clic derecho: un mensaje, un sonido y velocidad.'
        },
        example: { en: 'Speed Button', es: 'Botón de Velocidad' }
    },
    {
        id: 'entity',
        icon: 'bug',
        name: { en: 'Entity', es: 'Entidad' },
        description: {
            en: 'A peaceful creature with its own model, texture and spawn egg.',
            es: 'Una criatura pacífica con modelo, textura y huevo propios.'
        },
        example: { en: 'Forest Critter', es: 'Bicho del Bosque' }
    }
];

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
                    throw new Error(`Plantilla desconocida: ${request.templateId}`);
            }
        }
    };
}
