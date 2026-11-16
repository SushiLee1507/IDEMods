export type ProjectErrorCode =
    | 'TARGET_EXISTS'
    | 'INVALID_SPEC'
    | 'UNKNOWN_LOADER'
    | 'NOT_A_PROJECT'
    | 'LOADER_CHANGE_UNSUPPORTED'
    | 'MODULE_FAILED';

export class ProjectError extends Error {
    constructor(readonly code: ProjectErrorCode, message: string, readonly detail: Record<string, unknown> = {}, options?: { cause?: unknown }) {
        super(message, options);
        this.name = 'ProjectError';
    }
}
