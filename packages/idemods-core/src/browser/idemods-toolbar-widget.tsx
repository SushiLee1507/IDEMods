import React from '@theia/core/shared/react';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { CommandService } from '@theia/core/lib/common/command';
import { nls } from '@theia/core/lib/common/nls';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { GameDebugger } from './game-debugger.js';
import { GameStateService } from './game-state.js';
import { IdeModsGameCommands, IdeModsProjectCommands } from './project-commands.js';
import { ProjectStateService } from './project-state.js';

const TOOLBAR_HEIGHT = 36;

const bar: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '4px 10px',
    borderBottom: '1px solid var(--theia-panel-border, var(--theia-border-color))',
    background: 'var(--theia-titleBar-activeBackground, var(--theia-editorGroupHeader-tabsBackground))',
    height: TOOLBAR_HEIGHT,
    boxSizing: 'border-box'
};
const chip: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, margin: 0, minWidth: 0 };

/**
 * Barra superior siempre visible: loader y versión del proyecto (se cambian desde
 * aquí) y los botones Ejecutar, Depurar y Compilar .jar (SRS 5.1).
 */
@injectable()
export class IdeModsToolbarWidget extends ReactWidget {
    static readonly ID = 'idemods-toolbar';

    @inject(ProjectStateService)
    protected readonly state!: ProjectStateService;

    @inject(CommandService)
    protected readonly commands!: CommandService;

    @inject(GameStateService)
    protected readonly game!: GameStateService;

    @inject(GameDebugger)
    protected readonly debugger!: GameDebugger;

    @postConstruct()
    protected init(): void {
        this.id = IdeModsToolbarWidget.ID;
        this.addClass('idemods-toolbar');
        // La disposición de la ventana reserva el alto a partir de este mínimo.
        this.node.style.minHeight = `${TOOLBAR_HEIGHT}px`;
        this.node.style.overflow = 'hidden';
        this.toDispose.push(this.state.onDidChange(() => this.update()));
        this.toDispose.push(this.game.onDidChangeState(() => this.update()));
        this.toDispose.push(this.debugger.onDidChange(() => this.update()));
        this.update();
    }

    protected run(commandId: string): void {
        this.commands.executeCommand(commandId);
    }

    protected render(): React.ReactNode {
        if (!this.state.isLoaded) {
            return <div style={bar} />;
        }
        const project = this.state.project;
        if (!project) {
            return <div style={bar}>
                <span style={{ opacity: 0.8 }}>{nls.localize('idemods/toolbar/noProject', 'No mod project is open.')}</span>
                <button className='theia-button' style={chip} onClick={() => this.run(IdeModsProjectCommands.NEW_MOD.id)}>
                    <span className='codicon codicon-add' /> {nls.localize('idemods/toolbar/newMod', 'New mod')}
                </button>
                <button className='theia-button secondary' style={chip} onClick={() => this.run('workspace:openFolder')}>
                    <span className='codicon codicon-folder-opened' /> {nls.localize('idemods/toolbar/openFolder', 'Open folder')}
                </button>
            </div>;
        }
        const { running, building, reloading, canReload, debugPort } = this.game.state;
        const reconnect = debugPort !== undefined && !this.debugger.attached;
        return <div style={bar}>
            <button className='theia-button secondary' style={chip} title={nls.localize('idemods/toolbar/changeLoader', 'Change loader')}
                onClick={() => this.run(IdeModsProjectCommands.CHANGE_LOADER.id)}>
                {project.loaderName} <span className='codicon codicon-chevron-down' />
            </button>
            <button className='theia-button secondary' style={chip} title={nls.localize('idemods/toolbar/changeVersion', 'Change Minecraft version')}
                onClick={() => this.run(IdeModsProjectCommands.CHANGE_VERSION.id)}>
                Minecraft {project.dependencies.minecraft} <span className='codicon codicon-chevron-down' />
            </button>
            <span style={{ opacity: 0.7, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {project.name} · Java {project.dependencies.java}
            </span>
            <button className='theia-button secondary' style={chip} onClick={() => this.run(IdeModsProjectCommands.QUICK_ACCESS.id)}
                title={nls.localize('idemods/toolbar/quickAccessTitle', 'Add items, blocks, machines, creatures and more to your mod')}>
                <span className='codicon codicon-add' /> {nls.localize('idemods/toolbar/quickAccess', 'Quick access')}
            </button>
            <span style={{ flex: 1 }} />
            {running
                ? <button className='theia-button' style={chip} onClick={() => this.run(IdeModsGameCommands.STOP.id)}
                    title={nls.localize('idemods/toolbar/stopTitle', 'Close Minecraft')}>
                    <span className='codicon codicon-debug-stop' /> {nls.localize('idemods/toolbar/stop', 'Stop')}
                </button>
                : <button className='theia-button' style={chip} onClick={() => this.run(IdeModsGameCommands.RUN.id)}
                    title={nls.localize('idemods/toolbar/runTitle', 'Open Minecraft with your mod loaded')}>
                    <span className='codicon codicon-play' /> {nls.localize('idemods/toolbar/run', 'Run')}
                </button>}
            <button className='theia-button secondary' style={chip} disabled={running && !reconnect}
                onClick={() => this.run(IdeModsGameCommands.DEBUG.id)}
                title={reconnect
                    ? nls.localize('idemods/toolbar/reconnectTitle', 'Connect the debugger to Minecraft again')
                    : nls.localize('idemods/toolbar/debugTitle', 'Open Minecraft and stop at your breakpoints')}>
                <span className='codicon codicon-debug-alt' /> {nls.localize('idemods/toolbar/debug', 'Debug')}
            </button>
            {running && <button className='theia-button secondary' style={chip} disabled={!canReload || reloading || building}
                onClick={() => this.run(IdeModsGameCommands.APPLY_CHANGES.id)}
                title={nls.localize('idemods/toolbar/applyTitle', 'Use your new code in the open game, without restarting it (Ctrl+F9)')}>
                <span className={`codicon ${reloading ? 'codicon-loading codicon-modifier-spin' : 'codicon-flame'}`} />{' '}
                {nls.localize('idemods/toolbar/apply', 'Apply changes')}
            </button>}
            <button className='theia-button secondary' style={chip} disabled={building || reloading} onClick={() => this.run(IdeModsGameCommands.BUILD.id)}
                title={nls.localize('idemods/toolbar/buildTitle', 'Create the .jar file to share your mod')}>
                <span className={`codicon ${building ? 'codicon-loading codicon-modifier-spin' : 'codicon-package'}`} />{' '}
                {building ? nls.localize('idemods/toolbar/building', 'Building…') : nls.localize('idemods/toolbar/build', 'Build .jar')}
            </button>
            <button className='theia-button secondary' style={chip} onClick={() => this.run(IdeModsGameCommands.SHOW_LOGS.id)}
                title={nls.localize('idemods/command/showLogs', 'Show game log')}>
                <span className='codicon codicon-output' />
            </button>
        </div>;
    }
}
