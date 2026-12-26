import type { RpcServer } from '@theia/core/lib/common/messaging/proxy-factory';
import type { Result } from './project-protocol.js';
import type { ToolchainClient } from './toolchain-protocol.js';

/** Contrato para actualizar el IDE y sus módulos (RF-16). */
export const UPDATE_SERVICE_PATH = '/services/idemods/updates';
export const UpdateService = Symbol('UpdateService');

export interface UpdatesDto {
    currentVersion: string;
    ide?: { version: string; notes: string; page: string; size: number };
    modules: Array<{ id: string; displayName: string; version: string }>;
    /** Todavía no hay ninguna versión publicada con la que comparar. */
    nothingPublished: boolean;
}

export interface UpdateService extends RpcServer<ToolchainClient> {
    check(): Promise<Result<UpdatesDto>>;
    installModules(): Promise<Result<void>>;
    /** Descarga el instalador y lo abre: sustituye IDEMods en cuanto se cierre. */
    installIde(): Promise<Result<void>>;
}
