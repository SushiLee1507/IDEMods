import { DialogError, DialogProps } from '@theia/core/lib/browser/dialogs';
import { ReactDialog } from '@theia/core/lib/browser/dialogs/react-dialog';

/**
 * Diálogo cuyo botón principal solo está activo cuando se puede usar.
 *
 * Theia recalcula el estado del botón en cada refresco a partir de `isValid`: cambiar
 * `disabled` a mano no sirve, porque lo vuelve a activar y el clic se perdería.
 */
export abstract class IdeModsDialog<T> extends ReactDialog<T> {
    constructor(props: DialogProps) {
        super(props);
    }

    /** Si el botón principal hace algo ahora mismo. */
    protected abstract canAccept(): boolean;

    protected override isValid(): DialogError {
        return this.canAccept();
    }
}
