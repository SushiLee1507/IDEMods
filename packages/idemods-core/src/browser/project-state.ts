import { Emitter, Event } from '@theia/core/lib/common/event';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { ProjectInfoDto, ProjectService } from '../common/project-protocol.js';

/** Proyecto de mod abierto en la ventana (si lo hay) y avisos cuando cambia. */
@injectable()
export class ProjectStateService {

    @inject(WorkspaceService)
    protected readonly workspace!: WorkspaceService;

    @inject(ProjectService)
    protected readonly service!: ProjectService;

    protected current: ProjectInfoDto | undefined;
    protected loaded = false;
    protected readonly onDidChangeEmitter = new Emitter<ProjectInfoDto | undefined>();
    readonly onDidChange: Event<ProjectInfoDto | undefined> = this.onDidChangeEmitter.event;

    @postConstruct()
    protected init(): void {
        this.workspace.onWorkspaceChanged(() => this.refresh());
        this.workspace.ready.then(() => this.refresh());
    }

    get project(): ProjectInfoDto | undefined {
        return this.current;
    }

    /** `false` mientras aún no se ha mirado si la carpeta abierta es un proyecto. */
    get isLoaded(): boolean {
        return this.loaded;
    }

    async refresh(): Promise<void> {
        const roots = await this.workspace.roots;
        const root = roots[0];
        this.update(root ? await this.service.readProject(root.resource.toString()) : undefined);
    }

    update(project: ProjectInfoDto | undefined): void {
        this.current = project;
        this.loaded = true;
        this.onDidChangeEmitter.fire(project);
    }
}
