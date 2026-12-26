import { ProjectError } from 'idemods-projects';
import { GitError, ToolchainError } from 'idemods-toolchain';
import { Result, ServiceError } from '../common/project-protocol.js';

/** Convierte las excepciones en un resultado que la interfaz sabe explicar. */
export async function attempt<T>(run: () => Promise<T>): Promise<Result<T>> {
    try {
        return { ok: true, value: await run() };
    } catch (error) {
        return { ok: false, error: toServiceError(error) };
    }
}

function toServiceError(error: unknown): ServiceError {
    if (error instanceof ProjectError || error instanceof ToolchainError) {
        return { code: error.code, message: error.message, detail: error.detail };
    }
    if (error instanceof GitError) {
        return { code: error.code, message: error.message };
    }
    return { code: 'UNKNOWN', message: error instanceof Error ? error.message : String(error) };
}
