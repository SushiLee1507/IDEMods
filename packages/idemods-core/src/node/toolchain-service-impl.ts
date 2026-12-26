import { inject, injectable } from '@theia/core/shared/inversify';
import { InstalledToolchain, ToolchainError, ToolchainManager } from 'idemods-toolchain';
import {
    DiagnosticReportDto, JdkSummary, PrepareResult, RepairResult, ToolchainErrorDto, ToolchainService, ToolchainStatusDto
} from '../common/toolchain-protocol.js';
import { ProgressReporter } from './progress-reporter.js';

export const IdeModsToolchainManager = Symbol('IdeModsToolchainManager');

/** Una instancia por ventana conectada; el `ToolchainManager` es compartido. */
@injectable()
export class ToolchainServiceImpl extends ProgressReporter implements ToolchainService {

    @inject(IdeModsToolchainManager)
    protected readonly manager!: ToolchainManager;

    async getStatus(): Promise<ToolchainStatusDto> {
        const status = await this.manager.status();
        return this.statusDto(status.ready ? status.defaultJdk : undefined);
    }

    async prepare(): Promise<PrepareResult> {
        try {
            const jdk = await this.manager.ensureDefaultJdk(this.sendProgress);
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
            const report = await this.manager.repair(this.sendProgress);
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
