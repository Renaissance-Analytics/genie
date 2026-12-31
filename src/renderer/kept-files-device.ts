import { UnsavedShelf, readUnsavedEdit, type UnsavedEdit } from '../core/unsaved-shelf.js';
import { newPanelId, type UnsavedFilesPort } from './kept-files.js';

/**
 * WHERE UNSAVED FILE EDITS ARE KEPT (Tynn #1360): on this device, never on the host. Genie's own window hands them to its main
 * process (main/unsaved-file-store.ts); a browser has its own storage, which is small: what does not fit lives as long as the
 * page, and its tab says so.
 */
export const UNSAVED_PREFIX = 'genie.unsaved-file.';
/** About what a browser gives one site in all. */
export const BROWSER_UNSAVED_CHARS = 4_000_000;

export function browserFiles(storage: Storage): UnsavedFilesPort {
    const before: UnsavedEdit[] = [];
    for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (!key?.startsWith(UNSAVED_PREFIX)) continue;
        try {
            const edit = readUnsavedEdit(key.slice(UNSAVED_PREFIX.length), JSON.parse(storage.getItem(key) ?? 'null'));
            if (edit) before.push(edit); else throw new Error('not an edit this Genie knows');
        } catch (error) { console.warn('[genie] what was typed in a file could not be read:', error); }
    }
    const leftOver = new Set<() => void>();
    const shelf = new UnsavedShelf(before, {
        write: ({ id, ...edit }) => {
            try { storage.setItem(`${UNSAVED_PREFIX}${id}`, JSON.stringify(edit)); return true; }
            catch (error) { console.warn('[genie] what is typed in a file could not be kept:', error); return false; }
        },
        remove: (id) => { storage.removeItem(`${UNSAVED_PREFIX}${id}`); },
    }, { newId: newPanelId, totalChars: BROWSER_UNSAVED_CHARS, shared: true, due: () => { for (const listener of [...leftOver]) listener(); } });
    return {
        take: (at, panel, which) => shelf.take(at, panel, which),
        leave: (at, panel, files) => shelf.leave(at, panel, files),
        put: async (at, panel, files, gone) => shelf.put(at, panel, files, gone),
        unsaved: async (machine, workspaceId) => shelf.unsaved(machine, workspaceId),
        letGo: async (machine, workspaceId) => { shelf.letGo(machine, workspaceId); },
        workspaces: (machine, there) => { shelf.workspaces(machine, there); },
        leftOver: async () => shelf.leftOver(),
        onLeftOver: (listener) => { leftOver.add(listener); return () => { leftOver.delete(listener); }; },
        removeLeftOver: async (ids, how) => shelf.removeLeftOver(ids, how),
        // A browser has no files window.
        onFree: () => () => {},
    };
}

/** This device's port: Genie's own window's, else the browser's storage; `null` where there is neither. */
export function deviceFiles(): UnsavedFilesPort | null {
    if (typeof window === 'undefined') return null;
    if (window.genie) return window.genie.unsavedFiles ?? null;
    try { return browserFiles(window.localStorage); }
    catch { return null; } // Storage refused by the browser.
}
