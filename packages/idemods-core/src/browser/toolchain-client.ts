import { Emitter, Event } from '@theia/core/lib/common/event';
import { injectable } from '@theia/core/shared/inversify';
import { ToolchainClient, ToolchainProgressDto } from '../common/toolchain-protocol.js';

/** Recibe del backend el progreso de las descargas y lo reparte a quien escuche. */
@injectable()
export class ToolchainClientImpl implements ToolchainClient {
    protected readonly onDidProgressEmitter = new Emitter<ToolchainProgressDto>();
    readonly onDidProgress: Event<ToolchainProgressDto> = this.onDidProgressEmitter.event;

    onProgress(event: ToolchainProgressDto): void {
        this.onDidProgressEmitter.fire(event);
    }
}
