import React from '@theia/core/shared/react';
import { injectable } from '@theia/core/shared/inversify';
import { AboutDialog, ABOUT_CONTENT_CLASS } from '@theia/core/lib/browser/about-dialog';
import { nls } from '@theia/core/lib/common/nls';
import { IDEMODS_NAME } from '../common/index.js';

/** Ventana "Acerca de" con la marca de IDEMods en lugar de la de Theia. */
@injectable()
export class IdeModsAboutDialog extends AboutDialog {

    protected override render(): React.ReactNode {
        const version = this.applicationInfo?.version;
        return <div className={ABOUT_CONTENT_CLASS}>
            <h1 className='idemods-about-title'>{IDEMODS_NAME}</h1>
            <p>{nls.localize('idemods/about/tagline', 'IDE for creating Minecraft mods')}</p>
            {version && <p>{nls.localize('idemods/about/version', 'Version {0}', version)}</p>}
            <p className='idemods-about-credits'>
                {nls.localize('idemods/about/builtOn', 'Built on Eclipse Theia.')}
            </p>
        </div>;
    }
}
