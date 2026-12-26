import { NavigatableWidget } from '@theia/core/lib/browser/navigatable-types';
import { Saveable } from '@theia/core/lib/browser/saveable';
import URI from '@theia/core/lib/common/uri';
import { injectable } from '@theia/core/shared/inversify';
import { FileSystemFrontendContribution } from '@theia/filesystem/lib/browser/filesystem-frontend-contribution';
import { UserFileOperationEvent } from '@theia/filesystem/lib/browser/file-service';
import { IBulkEditOptions, IBulkEditResult, ResourceEdit, ResourceFileEdit, ResourceTextEdit } from '@theia/monaco-editor-core/esm/vs/editor/browser/services/bulkEditService.js';
import { MonacoWorkspace } from '@theia/monaco/lib/browser/monaco-workspace';
import { FileNavigatorContribution } from '@theia/navigator/lib/browser/navigator-contribution';

/**
 * Renombrar un archivo con cambios sin guardar no debe perderlos.
 *
 * Theia guarda una instantánea que lee el texto más tarde, cuando el editor antiguo puede
 * haberse recargado desde el disco. En Windows pasa siempre al cambiar solo mayúsculas
 * (`Bloque.java` → `bloque.java`), porque el nombre antiguo sigue existiendo.
 */
@injectable()
export class SafeRenameContribution extends FileSystemFrontendContribution {
    protected override async pushMove(resourceUri: URI, widget: NavigatableWidget, event: UserFileOperationEvent): Promise<void> {
        const saveable = Saveable.get(widget);
        const text = saveable?.dirty && saveable.createSnapshot ? Saveable.Snapshot.read(saveable.createSnapshot()) : undefined;
        await super.pushMove(resourceUri, widget, event);
        const target = this.createMoveToUri(resourceUri, widget, event);
        const snapshot = target && this.moveSnapshots.get(target.toString());
        if (snapshot?.dirty && text !== undefined) {
            snapshot.dirty = { value: text };
        }
    }
}

/** Ctrl+V dentro de un cuadro de texto pega texto, aunque haya un archivo seleccionado en el explorador. */
@injectable()
export class NavigatorPasteContribution extends FileNavigatorContribution {
    protected override canPasteIntoNavigator(): boolean {
        const active = document.activeElement;
        return !(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && super.canPasteIntoNavigator();
    }
}

/**
 * Al renombrar una clase con F2, Java manda primero el cambio de texto y después el del
 * nombre del archivo. Theia los aplica al revés: escribía en un archivo que ya no existía y
 * quedaban dos, con el contenido cruzado. Aquí se respeta el orden.
 */
@injectable()
export class OrderedEditsWorkspace extends MonacoWorkspace {
    override async applyBulkEdit(edits: ResourceEdit[], options?: IBulkEditOptions): Promise<IBulkEditResult> {
        const steps: ResourceEdit[][] = [];
        for (const edit of edits) {
            const last = steps.at(-1);
            if (last && last[0] instanceof ResourceFileEdit === edit instanceof ResourceFileEdit) {
                last.push(edit);
            } else {
                steps.push([edit]);
            }
        }
        if (steps.length < 2) {
            return super.applyBulkEdit(edits, options);
        }
        const summaries: string[] = [];
        for (const [index, step] of steps.entries()) {
            const result = await super.applyBulkEdit(step, options);
            if (!result.isApplied) {
                return result;
            }
            const texts = step.filter((edit): edit is ResourceTextEdit => edit instanceof ResourceTextEdit);
            if (texts.length) {
                summaries.push(result.ariaSummary);
                if (index < steps.length - 1) {
                    // El archivo se mueve con el texto nuevo ya dentro.
                    await this.saveAll(new Set(texts.map(edit => edit.resource.toString())));
                }
            }
        }
        return { ariaSummary: summaries.join(' '), isApplied: true };
    }
}
