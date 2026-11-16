import { inject, injectable } from '@theia/core/shared/inversify';
import { InstalledToolchain, ProgressEvent, ToolchainError, ToolchainManager } from 'idemods-toolchain';
import {
    DiagnosticReportDto, JdkSummary, PrepareResult, RepairResult, ToolchainClient, ToolchainErrorDto, ToolchainService, ToolchainStatusDto
} from '../common/toolchain-protocol.js';

export const IdeModsToolchainManager = Symbol('IdeModsToolchainManager');

/** Una instancia por ventana conectada; el `ToolchainManager` es compartido. */
@injectable()
export class ToolchainServiceImpl implements ToolchainService {

    @inject(IdeModsToolchainManager)
    protected readonly manager!: ToolchainManager;

    protected client: ToolchainClient | undefined;
    protected lastProgressSent = 0;

    setClient(client: ToolchainClient | undefined): void {
        this.client = client;
    }

    dispose(): void {
        this.client = undefined;
    }

    async getStatus(): Promise<ToolchainStatusDto> {
        const status = await this.manager.status();
        return this.statusDto(status.ready ? status.defaultJdk : undefined);
    }

    async prepare(): Promise<PrepareResult> {
        try {
            const jdk = await this.manager.ensureDefaultJdk(event => this.sendProgress(event));
            return { ok: true, status: await this.statusDto(jdk) };
        } catch (error) {
            return { ok: false, error: toErrorDto(error) };
        }
    }

    async diagnose(): Promise<DiagnosticReportDto> {
        const report = await this.manager.diagnose();
        return { ok: report.ok, issues: report.issues, jdks: report.toolchains.map(summary) };
    }

    async repair(): Promise<RepairResult> {
        try {
            const report = await this.manager.repair(event => this.sendProgress(event));
            return { ok: true, report: { ok: report.ok, issues: report.issues, jdks: report.toolchains.map(summary) } };
        } catch (error) {
            return { ok: false, error: toErrorDto(error) };
        }
    }

    protected async statusDto(jdk: InstalledToolchain | undefined): Promise<ToolchainStatusDto> {
        const env = jdk && await this.manager.environmentFor(jdk, {});
        return {
            ready: !!jdk,
            jdk: jdk && summary(jdk),
            javaHome: env?.JAVA_HOME,
            gradleHome: this.manager.paths.gradleHome
        };
    }

    /** Envía el progreso como mucho cada 200 ms para no saturar la conexión. */
    protected sendProgress(event: ProgressEvent): void {
        const now = Date.now();
        if (event.phase === 'downloading' && now - this.lastProgressSent < 200) {
            return;
        }
        this.lastProgressSent = now;
        this.client?.onProgress(event);
    }
}

function summary(toolchain: InstalledToolchain): JdkSummary {
    return { id: toolchain.id, major: toolchain.major, version: toolchain.version };
}

function toErrorDto(error: unknown): ToolchainErrorDto {
    if (error instanceof ToolchainError) {
        return { code: error.code, message: error.message };
    }
    return { code: 'UNKNOWN', message: error instanceof Error ? error.message : String(error) };
}
