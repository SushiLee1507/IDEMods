import type { RpcServer } from '@theia/core/lib/common/messaging/proxy-factory';

/**
 * Contrato entre la interfaz y el backend para preparar y reparar el entorno
 * (RF-01, RF-13). Los tipos se duplican aquí a propósito: el código del navegador
 * no debe importar `idemods-toolchain`, que solo funciona en Node.
 */
export const TOOLCHAIN_SERVICE_PATH = '/services/idemods/toolchain';
export const ToolchainService = Symbol('ToolchainService');

export type ToolchainPhase = 'resolving' | 'downloading' | 'verifying' | 'installing' | 'done';

export interface JdkSummary {
    id: string;
    major: number;
    version: string;
}

export interface ToolchainStatusDto {
    ready: boolean;
    jdk?: JdkSummary;
    /** Carpeta del JDK por defecto (para configurar el soporte de Java del editor). */
    javaHome?: string;
    /** GRADLE_USER_HOME propio de IDEMods. */
    gradleHome: string;
}

export interface ToolchainProgressDto {
    toolchain: string;
    phase: ToolchainPhase;
    received?: number;
    total?: number;
}

export interface ToolchainErrorDto {
    /** Código estable (`NETWORK`, `CHECKSUM_MISMATCH`…) que la interfaz traduce. */
    code: string;
    /** Detalle técnico, solo para mostrar en pequeño o en los logs. */
    message: string;
}

export type PrepareResult = { ok: true; status: ToolchainStatusDto } | { ok: false; error: ToolchainErrorDto };

export interface DiagnosticIssueDto {
    code: 'MISSING' | 'CORRUPT' | 'NOT_EXECUTABLE' | 'MANIFEST_CORRUPT' | 'GRADLE_HOME_MISSING';
    toolchain?: string;
    detail?: string;
}

export interface DiagnosticReportDto {
    ok: boolean;
    issues: DiagnosticIssueDto[];
    jdks: JdkSummary[];
}

export type RepairResult = { ok: true; report: DiagnosticReportDto } | { ok: false; error: ToolchainErrorDto };

export interface ToolchainClient {
    onProgress(event: ToolchainProgressDto): void;
}

export interface ToolchainService extends RpcServer<ToolchainClient> {
    getStatus(): Promise<ToolchainStatusDto>;
    /** Instala lo que falte para crear mods (por ahora, el JDK por defecto). */
    prepare(): Promise<PrepareResult>;
    diagnose(): Promise<DiagnosticReportDto>;
    repair(): Promise<RepairResult>;
}
