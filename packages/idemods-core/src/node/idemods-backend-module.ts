import { ContainerModule } from '@theia/core/shared/inversify';
import { LocalizationContribution } from '@theia/core/lib/node/i18n/localization-contribution';
import { IdeModsLocalizationContribution } from './idemods-localization-contribution.js';

export default new ContainerModule(bind => {
    bind(IdeModsLocalizationContribution).toSelf().inSingletonScope();
    bind(LocalizationContribution).toService(IdeModsLocalizationContribution);
});
