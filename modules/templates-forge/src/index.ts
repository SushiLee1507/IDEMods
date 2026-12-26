import type { TemplateModule, TemplateRequest } from 'idemods-module-api';
import { TEMPLATES } from 'idemods-templates-fabric';
import { block } from './blocks.js';
import { createFamilyContext } from './common.js';
import { entity } from './entity.js';
import { isSupported } from 'idemods-templates-fabric/dist/src/versions.js';

export function activate(): TemplateModule {
    return {
        id: 'templates-forge',
        listTemplates: version => isSupported(version) ? TEMPLATES : [],
        generate(request: TemplateRequest) {
            const context = createFamilyContext(request);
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
