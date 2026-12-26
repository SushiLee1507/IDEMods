import type { RpcServer } from '@theia/core/lib/common/messaging/proxy-factory';
import type { Result } from './project-protocol.js';
import type { ToolchainClient } from './toolchain-protocol.js';

/** Contrato para guardar el mod en GitHub (RF-15). */
export const GIT_SERVICE_PATH = '/services/idemods/git';
export const GitService = Symbol('GitService');

export interface GitStatusDto {
    /** Dirección del repositorio, si el proyecto ya está conectado. */
    remote?: string;
    name?: string;
    email?: string;
    /** Archivos con cambios sin guardar en el historial. */
    changes: number;
}

export interface GitIdentityDto {
    name: string;
    email: string;
}

export interface GitService extends RpcServer<ToolchainClient> {
    /** Instala Git dentro de IDEMods si el PC no lo tiene y mira cómo está el proyecto. */
    prepare(uri: string): Promise<Result<GitStatusDto>>;
    /** Ruta del Git que instaló IDEMods; `undefined` si no hizo falta. */
    managedGit(): Promise<string | undefined>;
    /** Conecta el proyecto con un repositorio vacío y lo sube. */
    publish(uri: string, repository: string, message: string, identity?: GitIdentityDto): Promise<Result<void>>;
    /** Guarda los cambios y los sube al repositorio ya conectado. */
    upload(uri: string, message: string, identity?: GitIdentityDto): Promise<Result<void>>;
}
