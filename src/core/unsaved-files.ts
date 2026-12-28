import { dirtyPaths, type Workbench } from './editor-workbench.js';

/**
 * WHAT IS TYPED IN A FILE AND NOT SAVED, as a panel hands it over (Tynn #1312, #1360): with the read it was typed over, so the save is
 * still checked against that, and a file that changed meanwhile is a conflict and is not overwritten. Text goes to the shelf
 * (unsaved-shelf.ts). A plugin's editor keeps its document to itself, so that one cannot, and is asked about.
 */
export interface UnsavedFile {
    readonly path: string;
    readonly text: string;
    readonly read: { readonly text: string; readonly sha: string };
    readonly editor?: string | undefined;
}

export type AskedOfWindow =
    | { readonly what: 'hand-over' }
    | { readonly what: 'save'; readonly at: { readonly machine: string; readonly workspaceId: string }; readonly path: string; readonly file: UnsavedFile | null };
export type SavedInWindow = 'saved' | 'not-here' | { readonly why: string };

/** A files window that stays open for the person's answer, and the documents it is about. */
export interface FilesWaiting {
    readonly workspaceId: string;
    readonly paths: readonly string[];
}

/** The text that can go along. */
export function unsavedText(w: Workbench): UnsavedFile[] {
    return w.tabs.flatMap((path) => {
        const read = w.texts[path], text = w.buffers[path];
        return !w.plugins[path] && read?.ok && text !== undefined ? [{ path, text, read: { text: read.text, sha: read.sha } }] : [];
    });
}

/** The documents that cannot. */
export function unsavedDocuments(w: Workbench): string[] {
    return dirtyPaths(w).filter((path) => w.plugins[path] !== undefined);
}

/** The words where the files' window waits for an answer. */
export function waitingWords(paths: readonly string[]): string {
    const what = paths.length === 1 ? `${paths[0]!.split('/').pop()} is` : `${paths.length} files are`;
    return `${what} not saved. Save or discard in the files window.`;
}
