import { nls } from '@theia/core/lib/common/nls';
import { DiagnosticIssueDto, ToolchainProgressDto } from '../common/toolchain-protocol.js';

/** `jdk-25` → `Java 25`. */
export function toolchainLabel(id: string | undefined): string {
    switch (id) {
        case 'git':
            return 'Git';
        case 'idemods':
            return 'IDEMods';
        case 'modules':
            return nls.localize('idemods/updates/modulesLabel', 'the modules');
    }
    const major = /^jdk-(\d+)$/.exec(id ?? '')?.[1];
    return major ? `Java ${major}` : 'Java';
}

function megabytes(bytes: number): string {
    return (bytes / (1024 * 1024)).toFixed(0);
}

export function phaseMessage(progress: ToolchainProgressDto | undefined): string {
    const java = toolchainLabel(progress?.toolchain);
    switch (progress?.phase) {
        case undefined:
        case 'resolving':
            if (progress?.toolchain === 'git') {
                return nls.localize('idemods/toolchain/phase/resolvingGit', 'Looking for the latest version of Git…');
            }
            return nls.localize('idemods/toolchain/phase/resolving', 'Checking which Java version Minecraft needs…');
        case 'downloading':
            return progress.total
                ? nls.localize('idemods/toolchain/phase/downloadingSized', 'Downloading {0}… {1} of {2} MB', java, megabytes(progress.received ?? 0), megabytes(progress.total))
                : nls.localize('idemods/toolchain/phase/downloading', 'Downloading {0}…', java);
        case 'installing':
            return nls.localize('idemods/toolchain/phase/installing', 'Installing {0}…', java);
        case 'verifying':
            return nls.localize('idemods/toolchain/phase/verifying', 'Verifying {0}…', java);
        case 'done':
            return nls.localize('idemods/toolchain/phase/done', '{0} is ready.', java);
    }
}

/** Mensajes claros para cada código de error (RNF-06). */
export function errorMessage(code: string): string {
    switch (code) {
        case 'NETWORK':
            return nls.localize('idemods/toolchain/error/network',
                'Could not connect to the internet. Check your connection and press Retry: the download will continue where it stopped.');
        case 'CHECKSUM_MISMATCH':
            return nls.localize('idemods/toolchain/error/checksum',
                'The downloaded file failed the security check and was discarded. Press Retry to download it again.');
        case 'INSECURE_URL':
        case 'CHECKSUM_MISSING':
            return nls.localize('idemods/toolchain/error/insecure',
                'The download was blocked because it could not be verified as safe.');
        case 'HTTP_STATUS':
        case 'METADATA':
        case 'TOO_MANY_REDIRECTS':
            return nls.localize('idemods/toolchain/error/server',
                'The download server is not responding correctly right now. Try again in a few minutes.');
        case 'EXTRACT_FAILED':
        case 'INVALID_JDK':
            return nls.localize('idemods/toolchain/error/install',
                'The downloaded Java could not be installed. Press Retry.');
        case 'FILESYSTEM':
            return nls.localize('idemods/toolchain/error/filesystem',
                'IDEMods could not write to its folder. Check that you have free disk space.');
        case 'UNSUPPORTED_PLATFORM':
            return nls.localize('idemods/toolchain/error/platform', 'Your system is not supported yet.');
        default:
            return nls.localize('idemods/toolchain/error/unknown', 'Something went wrong while preparing the environment.');
    }
}

export function issueMessage(issue: DiagnosticIssueDto): string {
    const java = toolchainLabel(issue.toolchain);
    switch (issue.code) {
        case 'MISSING':
            return nls.localize('idemods/toolchain/issue/missing', '{0} is not installed.', java);
        case 'CORRUPT':
            return nls.localize('idemods/toolchain/issue/corrupt', '{0} is damaged: some files are missing or modified.', java);
        case 'NOT_EXECUTABLE':
            return nls.localize('idemods/toolchain/issue/notExecutable', '{0} is installed but does not start.', java);
        case 'MANIFEST_CORRUPT':
            return nls.localize('idemods/toolchain/issue/manifest', 'The list of installed tools is damaged.');
        case 'GRADLE_HOME_MISSING':
            return nls.localize('idemods/toolchain/issue/gradleHome', 'The Gradle folder is missing.');
    }
}
