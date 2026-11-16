import { injectable } from '@theia/core/shared/inversify';
import { LocalizationContribution, LocalizationRegistry } from '@theia/core/lib/node/i18n/localization-contribution';

/**
 * Registra las traducciones propias de IDEMods. El inglés es el texto por defecto
 * escrito en cada `nls.localize`; aquí solo se añaden los demás idiomas.
 */
@injectable()
export class IdeModsLocalizationContribution implements LocalizationContribution {
    async registerLocalizations(registry: LocalizationRegistry): Promise<void> {
        registry.registerLocalizationFromRequire('es', (await import('../../i18n/nls.es.json', { with: { type: 'json' } })).default);
    }
}
