import { injectable } from '@theia/core/shared/inversify';
import { ProgressEvent } from 'idemods-toolchain';
import { ToolchainClient } from '../common/toolchain-protocol.js';

/** Base de los servicios que informan del progreso de una descarga a su ventana. */
@injectable()
export abstract class ProgressReporter {
    protected client: ToolchainClient | undefined;
    protected lastProgressSent = 0;

    setClient(client: ToolchainClient | undefined): void {
        this.client = client;
    }

    dispose(): void {
        this.client = undefined;
    }

    /** Como mucho uno cada 200 ms, para no saturar la conexión. */
    protected readonly sendProgress = (event: ProgressEvent): void => {
        const now = Date.now();
        if (event.phase === 'downloading' && now - this.lastProgressSent < 200) {
            return;
        }
        this.lastProgressSent = now;
        this.client?.onProgress(event);
    };
}
