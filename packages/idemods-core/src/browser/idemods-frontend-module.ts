import { ContainerModule } from '@theia/core/shared/inversify';
import { AboutDialog } from '@theia/core/lib/browser/about-dialog';
import { IdeModsAboutDialog } from './idemods-about-dialog.js';

export default new ContainerModule((bind, _unbind, isBound, rebind) => {
    bind(IdeModsAboutDialog).toSelf().inSingletonScope();
    if (isBound(AboutDialog)) {
        rebind(AboutDialog).toService(IdeModsAboutDialog);
    } else {
        bind(AboutDialog).toService(IdeModsAboutDialog);
    }
});
