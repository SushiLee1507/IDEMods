/**
 * Códigos de error estables. La interfaz los traduce a mensajes claros en el idioma
 * elegido (RNF-06): nunca se muestra al usuario un error técnico en crudo.
 */
export type ToolchainErrorCode =
    | 'INSECURE_URL'
    | 'CHECKSUM_MISSING'
    | 'CHECKSUM_MISMATCH'
    | 'NETWORK'
    | 'HTTP_STATUS'
    | 'TOO_MANY_REDIRECTS'
    | 'CANCELLED'
    | 'EXTRACT_FAILED'
    | 'INVALID_JDK'
    | 'UNSUPPORTED_PLATFORM'
    | 'METADATA'
    | 'FILESYSTEM';

export class ToolchainError extends Error {
    constructor(
        readonly code: ToolchainErrorCode,
        message: string,
        readonly detail: Record<string, unknown> = {},
        options?: { cause?: unknown }
    ) {
        super(message, options);
        this.name = 'ToolchainError';
    }
}

/** Errores transitorios que merece la pena reintentar (cortes de red, fallos 5xx). */
export function isRetryable(error: unknown): boolean {
    if (!(error instanceof ToolchainError)) {
        return false;
    }
    if (error.code === 'NETWORK') {
        return true;
    }
    const status = error.detail.status;
    return error.code === 'HTTP_STATUS' && typeof status === 'number' && (status >= 500 || status === 429);
}

export function toToolchainError(error: unknown, fallback: ToolchainErrorCode, message: string): ToolchainError {
    if (error instanceof ToolchainError) {
        return error;
    }
    return new ToolchainError(fallback, `${message}: ${error instanceof Error ? error.message : String(error)}`, {}, { cause: error });
}
