/**
 * Clasifica las líneas que escriben Gradle y Minecraft para el visor de logs
 * (RF-11): nivel, origen y, si apunta al código del usuario, archivo y línea.
 */

export type LogLevel = 'error' | 'warn' | 'info' | 'debug';
export type LogSource = 'gradle' | 'game' | 'idemods';

export interface LogLink {
    /** Ruta absoluta del archivo fuente. */
    path: string;
    /** Línea, empezando en 1. */
    line: number;
}

export interface LogEntry {
    text: string;
    level: LogLevel;
    source: LogSource;
    link?: LogLink;
}

/** Traduce `com.ejemplo.Clase$Interna` + `Clase.java` a una ruta del proyecto, si existe. */
export type SourceResolver = (className: string, fileName: string) => string | undefined;

const GAME_LINE = /^\[[\d:.]+\] \[[^\]]*\/(TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\]/;
const JAVAC = /^\s*(\S.*\.java):(\d+): (error|warning|advertencia): /i;
const FRAME = /^\s+at (?:[\w.-]+\/\/?)?([\w$.]+)\.[\w$<>]+\(([\w$]+\.java):(\d+)\)/;
const EXCEPTION = /^(?:Caused by: |Exception in thread "[^"]*" )?[a-z][\w$]*(?:\.[\w$]+)+(?:Exception|Error|Throwable)(?::|$)/;
/** ForgeGradle escribe esta traza siempre que prepara una versión por primera vez: no es un fallo. */
const HARMLESS = /Stacktrace for Information Only/;
const CONTINUATION = /^\s+(?:at |\.\.\. \d+ more)|^Caused by: |^\s+Suppressed: /;

export class LogClassifier {
    protected lastLevel: LogLevel = 'info';

    constructor(protected readonly resolve: SourceResolver = () => undefined) { }

    classify(text: string, source: LogSource = 'gradle'): LogEntry {
        const entry = this.doClassify(text.replace(/\s+$/, ''), source);
        this.lastLevel = entry.level;
        return entry;
    }

    protected doClassify(text: string, fallbackSource: LogSource): LogEntry {
        const game = GAME_LINE.exec(text);
        if (game) {
            const level = ({ TRACE: 'debug', DEBUG: 'debug', INFO: 'info', WARN: 'warn', ERROR: 'error', FATAL: 'error' } as const)[game[1] as 'INFO'];
            return { text, level, source: 'game' };
        }

        const javac = JAVAC.exec(text);
        if (javac) {
            return {
                text,
                level: javac[3].toLowerCase() === 'error' ? 'error' : 'warn',
                source: 'gradle',
                link: { path: javac[1], line: Number(javac[2]) }
            };
        }

        const frame = FRAME.exec(text);
        if (frame) {
            const path = this.resolve(frame[1], frame[2]);
            return {
                text,
                level: this.inheritedLevel(),
                source: fallbackSource,
                link: path ? { path, line: Number(frame[3]) } : undefined
            };
        }

        if (CONTINUATION.test(text)) {
            return { text, level: this.inheritedLevel(), source: fallbackSource };
        }
        if (HARMLESS.test(text)) {
            return { text, level: 'debug', source: 'gradle' };
        }
        if (EXCEPTION.test(text.trim())) {
            return { text, level: 'error', source: fallbackSource };
        }
        if (/^(FAILURE:|BUILD FAILED|\* What went wrong:|Execution failed for task|Could not resolve|error: )/.test(text) || /^\d+ errors?$/.test(text)) {
            return { text, level: 'error', source: 'gradle' };
        }
        if (/^(warning: |WARNING: |Deprecated Gradle features|\d+ warnings?$)/.test(text)) {
            return { text, level: 'warn', source: 'gradle' };
        }
        if (/^> Task |^BUILD SUCCESSFUL|^\d+ actionable tasks?/.test(text)) {
            return { text, level: 'debug', source: 'gradle' };
        }
        return { text, level: 'info', source: fallbackSource };
    }

    /** Las líneas de una traza heredan el nivel de la excepción (normalmente error). */
    protected inheritedLevel(): LogLevel {
        return this.lastLevel === 'info' ? 'error' : this.lastLevel;
    }
}
