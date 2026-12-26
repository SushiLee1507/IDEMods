import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FileUri } from '@theia/core/lib/common/file-uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { DependencySet, GameVersion, NewModSpec, QuickTemplate } from 'idemods-module-api';
import { ProjectInfo, ProjectManager, QuickAccess } from 'idemods-projects';
import { ToolchainManager } from 'idemods-toolchain';
import {
    ChangePlanDto, CreatedElementDto, LibraryDto, LoaderInfoDto, NewElementDto, ProjectInfoDto, ProjectService, Result
} from '../common/project-protocol.js';
import { attempt } from './service-result.js';
import { IdeModsToolchainManager } from './toolchain-service-impl.js';

export const IdeModsProjectManager = Symbol('IdeModsProjectManager');

@injectable()
export class ProjectServiceImpl implements ProjectService {

    @inject(IdeModsProjectManager)
    protected readonly projects!: ProjectManager;

    @inject(IdeModsToolchainManager)
    protected readonly toolchains!: ToolchainManager;

    listLoaders(): Promise<Result<LoaderInfoDto[]>> {
        return attempt(async () => (await this.projects.listLoaders()).map(l => ({ id: l.id, displayName: l.displayName })));
    }

    listGameVersions(loader: string, includeUnstable: boolean): Promise<Result<GameVersion[]>> {
        return attempt(() => this.projects.listGameVersions(loader, includeUnstable));
    }

    resolveDependencies(loader: string, minecraftVersion: string): Promise<Result<DependencySet>> {
        return attempt(() => this.projects.resolveDependencies(loader, minecraftVersion));
    }

    createProject(spec: NewModSpec, parentUri: string): Promise<Result<ProjectInfoDto>> {
        return attempt(async () => {
            // Gradle necesita un JDK; el que pide la última versión de Minecraft sirve para compilar todas.
            await this.toolchains.ensureDefaultJdk();
            const info = await this.projects.createProject(spec, FileUri.fsPath(parentUri));
            // El editor importa el proyecto nada más abrirlo, y NeoForge y Forge piden el Java del juego.
            await this.ensureGameJdk(info);
            return this.toDto(info);
        });
    }

    async readProject(uri: string): Promise<ProjectInfoDto | undefined> {
        try {
            const info = await this.projects.readProject(FileUri.fsPath(uri));
            if (info) {
                // Por ejemplo, un proyecto traído de otro PC. Sin esperar: la descarga puede tardar.
                void this.ensureGameJdk(info);
            }
            return info && await this.toDto(info);
        } catch (error) {
            console.warn(`IDEMods: no se pudo leer el proyecto ${uri}: ${(error as Error).message}`);
            return undefined;
        }
    }

    planChange(uri: string, loader: string, minecraftVersion: string): Promise<Result<ChangePlanDto>> {
        return attempt(() => this.projects.planChange(FileUri.fsPath(uri), loader, minecraftVersion));
    }

    applyChange(uri: string, loader: string, minecraftVersion: string): Promise<Result<ProjectInfoDto>> {
        return attempt(async () => {
            const info = await this.projects.applyChange(FileUri.fsPath(uri), loader, minecraftVersion);
            await this.ensureGameJdk(info);
            return this.toDto(info);
        });
    }

    listTemplates(uri: string): Promise<Result<QuickTemplate[]>> {
        return attempt(() => new QuickAccess(this.projects).listTemplates(FileUri.fsPath(uri)));
    }

    createElement(uri: string, element: NewElementDto): Promise<Result<CreatedElementDto>> {
        return attempt(async () => {
            const result = await new QuickAccess(this.projects).create(FileUri.fsPath(uri), element);
            return {
                openUri: FileUri.create(result.open).toString(),
                fileCount: result.created.length,
                manualSteps: result.manualSteps
            };
        });
    }

    listLibraries(uri: string): Promise<Result<LibraryDto[]>> {
        return attempt(() => this.projects.listLibraries(FileUri.fsPath(uri)));
    }

    setLibraries(uri: string, ids: string[]): Promise<Result<void>> {
        return attempt(() => this.projects.setLibraries(FileUri.fsPath(uri), ids));
    }

    async defaultProjectsFolder(): Promise<string> {
        const documents = path.join(os.homedir(), 'Documents');
        const base = await fsp.stat(documents).then(s => s.isDirectory(), () => false) ? documents : os.homedir();
        return FileUri.create(path.join(base, 'IDEMods')).toString();
    }

    async folderHasContent(uri: string): Promise<boolean> {
        try {
            return (await fsp.readdir(FileUri.fsPath(uri))).length > 0;
        } catch {
            return false;
        }
    }

    /** Si falla la descarga, el proyecto sigue siendo válido: se reintenta al ejecutar. */
    protected async ensureGameJdk(info: ProjectInfo): Promise<void> {
        try {
            await this.toolchains.ensureJdk(info.dependencies.java);
        } catch (error) {
            console.warn(`IDEMods: no se pudo instalar Java ${info.dependencies.java}: ${(error as Error).message}`);
        }
    }

    protected async toDto(info: ProjectInfo): Promise<ProjectInfoDto> {
        const loaders = await this.projects.listLoaders();
        return {
            uri: FileUri.create(info.dir).toString(),
            loader: info.loader,
            loaderName: loaders.find(l => l.id === info.loader)?.displayName ?? info.loader,
            modId: info.modId,
            name: info.name,
            dependencies: info.dependencies
        };
    }
}
