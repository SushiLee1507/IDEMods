import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ViewContainerPart } from '@theia/core/lib/browser/view-container';
import { WidgetManager } from '@theia/core/lib/browser/widget-manager';
import { Widget } from '@theia/core/lib/browser/widgets/widget';
import { Emitter, Event } from '@theia/core/lib/common/event';
import { DebugSession } from '@theia/debug/lib/browser/debug-session';
import { DebugSessionManager } from '@theia/debug/lib/browser/debug-session-manager';
import { DebugWidget } from '@theia/debug/lib/browser/view/debug-widget';
import { ProjectInfoDto } from '../common/project-protocol.js';

/** Secciones plegables que contiene una vista, a cualquier profundidad. */
function partsIn(widget: Widget): ViewContainerPart[] {
    return widget instanceof ViewContainerPart ? [widget] : [...widget.children()].flatMap(partsIn);
}

/** Conecta el depurador de Java con el Minecraft que abrió IDEMods (RF-09). */
@injectable()
export class GameDebugger {

    @inject(DebugSessionManager)
    protected readonly sessions!: DebugSessionManager;

    @inject(WidgetManager)
    protected readonly widgets!: WidgetManager;

    protected session: DebugSession | undefined;
    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange: Event<void> = this.onDidChangeEmitter.event;

    @postConstruct()
    protected init(): void {
        this.sessions.onDidDestroyDebugSession(session => {
            if (session === this.session) {
                this.setSession(undefined);
            }
        });
    }

    get attached(): boolean {
        return !!this.session;
    }

    async attach(project: ProjectInfoDto, port: number): Promise<boolean> {
        const name = `Minecraft · ${project.name}`;
        const started = await this.sessions.start({
            name,
            workspaceFolderUri: project.uri,
            configuration: {
                type: 'java',
                request: 'attach',
                name,
                hostName: '127.0.0.1',
                port,
                // Lo que escribe el juego está en el registro: la consola vacía no debe taparlo.
                internalConsoleOptions: 'neverOpen',
                timeout: 30_000,
                // Nombre del proyecto Gradle: lo usa para evaluar expresiones.
                projectName: project.modId
            }
        });
        this.setSession(typeof started === 'object' ? started : undefined);
        if (this.attached) {
            this.expandViews();
        }
        return this.attached;
    }

    /**
     * Theia restaura plegadas todas las secciones (Variables, Pila…) si la vista no se
     * llegó a mostrar en la sesión anterior. Solo en ese caso se despliegan.
     */
    protected expandViews(): void {
        const view = this.widgets.tryGetWidget<DebugWidget>(DebugWidget.ID);
        const parts = view ? partsIn(view) : [];
        if (parts.every(part => part.collapsed)) {
            parts.forEach(part => { part.collapsed = false; });
        }
    }

    /** Desconecta el depurador sin cerrar el juego. */
    async detach(): Promise<void> {
        if (this.session) {
            await this.sessions.terminateSession(this.session);
            this.setSession(undefined);
        }
    }

    protected setSession(session: DebugSession | undefined): void {
        this.session = session;
        this.onDidChangeEmitter.fire();
    }
}
