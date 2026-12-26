import type { TemplateModule, TemplateRequest } from 'idemods-module-api';
import { generateContent, TEMPLATES } from 'idemods-templates-fabric';
import { isSupported, since } from 'idemods-templates-fabric/dist/src/versions.js';
import { block } from './blocks.js';
import { createFamilyContext } from './common.js';
import { entity } from './entity.js';
import { forgePlatform, supportsMixins } from './platform.js';

export function activate(): TemplateModule {
    return {
        id: 'templates-forge',
        listTemplates: (version, loader) => isSupported(version)
            ? TEMPLATES.filter(t => t.id !== 'mixin' || supportsMixins(loader, minimum => since(version, minimum)))
            : [],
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
                    return generateContent(context, forgePlatform(context));
            }
        }
    };
}
