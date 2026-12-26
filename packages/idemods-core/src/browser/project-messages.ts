import { nls } from '@theia/core/lib/common/nls';
import type { DependencyChange, LocalizedText, NamingProblem } from 'idemods-module-api';
import { ServiceError } from '../common/project-protocol.js';
import { errorMessage as toolchainErrorMessage } from './toolchain-messages.js';

export function projectErrorMessage(error: ServiceError): string {
    switch (error.code) {
        case 'TARGET_EXISTS':
            return nls.localize('idemods/project/error/targetExists', 'There is already a folder with that mod ID and it is not empty. Choose another ID or folder.');
        case 'INVALID_SPEC':
            return nls.localize('idemods/project/error/invalidSpec', 'Some fields are not valid. Check the highlighted fields.');
        case 'UNKNOWN_LOADER':
            return nls.localize('idemods/project/error/unknownLoader', 'The module for this loader is not installed.');
        case 'NOT_A_PROJECT':
            return nls.localize('idemods/project/error/notProject', 'The open folder is not an IDEMods project.');
        case 'LOADER_CHANGE_UNSUPPORTED':
            return nls.localize('idemods/project/error/loaderChange',
                'Each loader needs different code, so the loader of a mod cannot be changed. Create a new mod with the other loader and copy your textures and ideas to it.');
        case 'MODULE_FAILED':
            return nls.localize('idemods/project/error/moduleFailed', 'A loader module failed to load. Run Help > Diagnose environment or reinstall IDEMods.');
        case 'ELEMENT_EXISTS':
            return nls.localize('idemods/project/error/elementExists', 'Your mod already has something with that ID ({0}). Choose another ID.', String(error.detail?.file ?? ''));
        case 'TEMPLATES_UNAVAILABLE':
            return nls.localize('idemods/project/error/templatesUnavailable', 'There are no templates for this Minecraft version. They are available from 1.20 onwards.');
        case 'INVALID_PROJECT_JSON':
            return nls.localize('idemods/project/error/invalidJson', 'The file {0} has a formatting error. Fix it and try again.', String(error.detail?.file ?? ''));
        case 'LIBRARY_UNAVAILABLE':
            return nls.localize('idemods/project/error/libraryUnavailable', 'One of the libraries has no version for this project. Uncheck it and try again.');
        case 'GIT_BAD_URL':
            return nls.localize('idemods/github/badUrl', 'It must look like https://github.com/your-name/your-mod');
        case 'GIT_REMOTE_AHEAD':
            return nls.localize('idemods/github/error/remoteAhead',
                'The repository on GitHub already has files that are not on this PC. If it is new, delete it and create it again without a README or license.');
        case 'GIT_AUTH':
            return nls.localize('idemods/github/error/auth', 'GitHub did not accept the sign-in, or that account cannot write to this repository. Try again.');
        case 'GIT_REPO_NOT_FOUND':
            return nls.localize('idemods/github/error/notFound', 'GitHub cannot find that repository. Check the address and that you signed in with the right account.');
        case 'GIT_EMAIL_PRIVATE':
            return nls.localize('idemods/github/error/emailPrivate',
                'GitHub is protecting your private email and rejected the upload. Use the private address that appears on GitHub under Settings > Emails.');
        case 'GIT_FAILED':
            return nls.localize('idemods/github/error/failed', 'Git could not finish. This is what it said:');
        case 'UNKNOWN':
            return nls.localize('idemods/project/error/unknown', 'Something went wrong: {0}', error.message);
        default:
            return toolchainErrorMessage(error.code);
    }
}

export function namingProblemMessage(problem: NamingProblem): string {
    switch (problem) {
        case 'EMPTY':
            return nls.localize('idemods/naming/empty', 'This field is required.');
        case 'TOO_SHORT':
            return nls.localize('idemods/naming/tooShort', 'Use at least 2 characters.');
        case 'TOO_LONG':
            return nls.localize('idemods/naming/tooLong', 'Use 64 characters or fewer.');
        case 'BAD_FIRST_CHAR':
            return nls.localize('idemods/naming/badFirstChar', 'It must start with a lowercase letter (a-z).');
        case 'BAD_ELEMENT_CHARS':
            return nls.localize('idemods/naming/badElementChars', 'Use only lowercase letters, numbers and _.');
        case 'BAD_CHARS':
            return nls.localize('idemods/naming/badChars', 'Use only lowercase letters, numbers and _.');
        case 'RESERVED_PREFIX':
            return nls.localize('idemods/naming/reservedPrefix', 'That beginning is reserved for Minecraft or the loaders.');
        case 'BAD_PACKAGE':
            return nls.localize('idemods/naming/badPackage', 'Use lowercase words separated by dots, for example com.yourname.mymod.');
        case 'RESERVED_WORD':
            return nls.localize('idemods/naming/reservedWord', 'It contains a word reserved by Java (class, new, int…).');
        case 'RESERVED_PACKAGE':
            return nls.localize('idemods/naming/reservedPackage', 'That package belongs to Minecraft, Java or a loader.');
    }
}

export function changeLine(change: DependencyChange): string {
    switch (change.kind) {
        case 'added':
            return nls.localize('idemods/project/change/added', '{0}: will be added ({1})', change.label, change.to ?? '');
        case 'removed':
            return nls.localize('idemods/project/change/removed', '{0}: will be removed (was {1})', change.label, change.from ?? '');
        case 'changed':
            return `${change.label}: ${change.from} → ${change.to}`;
    }
}

/** Elige la traducción de un texto que llega de un módulo. */
export function localized(text: LocalizedText): string {
    const locale = nls.locale ?? 'en';
    return text[locale] ?? text[locale.split('-')[0]] ?? text.en;
}
