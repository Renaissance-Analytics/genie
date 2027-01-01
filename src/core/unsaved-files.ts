import { dirtyPaths, type Workbench } from './editor-workbench.js';

/**
 * WHAT IS TYPED IN A FILE AND NOT SAVED, as a panel hands it over (Tynn #1312, #1360): with the read it was typed over, so the save is
 * still checked against that, and a file that changed meanwhile is a conflict and is not overwritten. Text goes to the shelf
 * (unsaved-shelf.ts), and so does a document in a plugin's editor: the bytes its Save would write. Only a document whose editor cannot
 * give those is asked about.
 */
export interface UnsavedFile {
    readonly path: string;
    /** A document's is its bytes in base64. */
    readonly text: string;
    /** Of a document only the version counts, and its text is empty. */
    readonly read: { readonly text: string; readonly sha: string };
    /** The plugin whose editor the document was in; absent for text. */
    readonly editor?: string | undefined;
}

/** What a document's editor hands over: the bytes as Save would write them, or why it cannot. */
export type DocumentNow = { readonly ok: true; readonly base64: string; readonly sha: string } | { readonly ok: false; /** It is not there yet: what it opens with is what it has. */ readonly opening: boolean };

/**
 * A document in its editor. `now` answers at once: a window that closes has no time to wait. `ahead` has a large one turned into bytes
 * beside the window first, so that `now` then has them; `false` where it was edited meanwhile, `null` where there is nothing to wait for.
 */
export interface DocumentContent { readonly now: () => DocumentNow; readonly ahead: () => Promise<boolean> | null }

/** What main asks of a window before Genie closes (main/close-windows.ts), and what a save there came to. */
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

/** The plugins' documents with unsaved edits. */
export function unsavedDocuments(w: Workbench): string[] {
    return dirtyPaths(w).filter((path) => w.plugins[path] !== undefined);
}

/** The words where the files' window waits for an answer. */
export function waitingWords(paths: readonly string[]): string {
    const what = paths.length === 1 ? `${paths[0]!.split('/').pop()} is` : `${paths.length} files are`;
    return `${what} not saved. Save or discard in the files window.`;
}
