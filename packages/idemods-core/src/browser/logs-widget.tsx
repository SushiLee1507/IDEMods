import React from '@theia/core/shared/react';
import { Virtuoso } from '@theia/core/shared/react-virtuoso';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { nls } from '@theia/core/lib/common/nls';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { LogEntryDto, LogLevelDto } from '../common/game-protocol.js';
import { GameStateService } from './game-state.js';

type Filter = 'all' | 'warn' | 'error';

const COLORS: Record<LogLevelDto, string> = {
    error: 'var(--theia-errorForeground)',
    warn: 'var(--theia-editorWarning-foreground)',
    info: 'var(--theia-foreground)',
    debug: 'var(--theia-descriptionForeground)'
};

/** Visor de logs del juego y de Gradle con errores filtrados y resaltados (RF-11). */
@injectable()
export class LogsWidget extends ReactWidget {
    static readonly ID = 'idemods-logs';

    @inject(GameStateService)
    protected readonly game!: GameStateService;

    @inject(EditorManager)
    protected readonly editors!: EditorManager;

    protected filter: Filter = 'all';
    protected search = '';
    protected follow = true;

    @postConstruct()
    protected init(): void {
        this.id = LogsWidget.ID;
        this.title.label = nls.localize('idemods/logs/title', 'Game log');
        this.title.caption = this.title.label;
        this.title.iconClass = 'codicon codicon-output';
        this.title.closable = true;
        this.addClass('idemods-logs');
        this.toDispose.push(this.game.onDidChangeLogs(() => this.update()));
        this.update();
    }

    protected visible(): LogEntryDto[] {
        const query = this.search.trim().toLowerCase();
        return this.game.entries.filter(entry =>
            (this.filter === 'all'
                || (this.filter === 'error' && entry.level === 'error')
                || (this.filter === 'warn' && (entry.level === 'warn' || entry.level === 'error')))
            && (!query || entry.text.toLowerCase().includes(query)));
    }

    protected openLink(entry: LogEntryDto): void {
        if (entry.link) {
            const line = Math.max(0, entry.link.line - 1);
            this.editors.open(new URI(entry.link.uri), { selection: { start: { line, character: 0 }, end: { line, character: 0 } } });
        }
    }

    protected renderFilter(filter: Filter, label: string, count?: number): React.ReactNode {
        const active = this.filter === filter;
        return <button className={`theia-button ${active ? '' : 'secondary'}`} style={{ margin: 0, minWidth: 0, padding: '0 8px' }}
            onClick={() => {
                this.filter = filter;
                this.update();
            }}>
            {label}{count !== undefined && count > 0 ? ` (${count})` : ''}
        </button>;
    }

    protected render(): React.ReactNode {
        const entries = this.visible();
        const errors = this.game.entries.filter(e => e.level === 'error').length;
        const warnings = this.game.entries.filter(e => e.level === 'warn').length;
        return <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px', flexWrap: 'wrap' }}>
                {this.renderFilter('all', nls.localize('idemods/logs/all', 'All'))}
                {this.renderFilter('warn', nls.localize('idemods/logs/warnings', 'Warnings'), warnings + errors)}
                {this.renderFilter('error', nls.localize('idemods/logs/errors', 'Errors'), errors)}
                <input className='theia-input' style={{ flex: 1, minWidth: 120 }} value={this.search}
                    placeholder={nls.localize('idemods/logs/search', 'Search the log')}
                    onChange={e => {
                        this.search = e.target.value;
                        this.update();
                    }} />
                <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input type='checkbox' checked={this.follow} onChange={e => {
                        this.follow = e.target.checked;
                        this.update();
                    }} />
                    {nls.localize('idemods/logs/follow', 'Follow')}
                </label>
                <button className='theia-button secondary' style={{ margin: 0, minWidth: 0 }} title={nls.localize('idemods/logs/clear', 'Clear')}
                    onClick={() => this.game.clear()}>
                    <span className='codicon codicon-clear-all' />
                </button>
            </div>
            <div style={{ flex: 1, minHeight: 0, fontFamily: 'var(--theia-code-font-family)', fontSize: 'var(--theia-code-font-size)' }}>
                {entries.length === 0
                    ? <div style={{ padding: 8, opacity: 0.7 }}>
                        {nls.localize('idemods/logs/empty', 'Press Run or Build .jar and the messages will appear here.')}
                    </div>
                    : <Virtuoso
                        style={{ height: '100%' }}
                        data={entries}
                        followOutput={this.follow ? 'auto' : false}
                        initialTopMostItemIndex={entries.length - 1}
                        itemContent={(_index, entry) => this.renderEntry(entry)}
                    />}
            </div>
        </div>;
    }

    protected renderEntry(entry: LogEntryDto): React.ReactNode {
        const style: React.CSSProperties = {
            color: COLORS[entry.level],
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-all',
            padding: '0 8px',
            fontWeight: entry.source === 'idemods' ? 600 : undefined,
            background: entry.level === 'error' ? 'var(--theia-inputValidation-errorBackground, transparent)' : undefined
        };
        if (entry.link) {
            return <div style={{ ...style, cursor: 'pointer', textDecoration: 'underline' }} title={nls.localize('idemods/logs/openSource', 'Open in the editor')}
                onClick={() => this.openLink(entry)}>{entry.text || ' '}</div>;
        }
        return <div style={style}>{entry.text || ' '}</div>;
    }
}
