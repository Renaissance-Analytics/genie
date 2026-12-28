import { readUnsavedFile, type ShelfTaken, type UnsavedPlace, type UnsavedShelf } from '../core/unsaved-shelf.js';

/**
 * THE WINDOWS' WAY TO THE SHELF (Tynn #1360). A panel is known by its window too, so one that crashed or was closed without a word
 * holds nothing any more, and its edits are there for the next. What a window sends is read before it is believed.
 */
interface Sender { readonly id: number; once(event: 'destroyed', listener: () => void): unknown; on(event: 'render-process-gone', listener: () => void): unknown }
interface UnsavedIpc {
    on(channel: string, listener: (event: { readonly sender: Sender; returnValue: unknown }, ...args: unknown[]) => void): unknown;
    handle(channel: string, listener: (event: { readonly sender: Sender }, ...args: unknown[]) => unknown): unknown;
}

const isText = (value: unknown): value is string => typeof value === 'string';
const texts = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter(isText) : []);
const files = (raw: unknown) => (Array.isArray(raw) ? raw : []).flatMap((one) => { const file = readUnsavedFile(one); return file ? [file] : []; });
function placeOf(raw: unknown): UnsavedPlace | null {
    const { machine, workspaceId } = (typeof raw === 'object' && raw !== null ? raw : {}) as { machine?: unknown; workspaceId?: unknown };
    return isText(machine) && isText(workspaceId) && workspaceId !== '' ? { machine, workspaceId } : null;
}
const NOTHING: ShelfTaken = { files: [], notKept: {}, others: [] };

/** `freed`: a panel of window `from` let go of what it had there. */
export function registerUnsavedFiles(ipcMain: UnsavedIpc, shelf: UnsavedShelf, freed: (at: UnsavedPlace, from: number) => void, _answered: (from: number, id: unknown, value: unknown) => void = () => {}): () => readonly { readonly id: number; send(channel: string, ...args: unknown[]): void }[] {
    const known = new Set<number>();
    /** The panel's name in the shelf, or `null` for what is no panel. */
    const panelOf = (sender: Sender, panel: unknown): string | null => {
        if (!isText(panel) || panel === '') return null;
        if (!known.has(sender.id)) {
            known.add(sender.id);
            const gone = () => shelf.release((p) => p.startsWith(`${sender.id}:`));
            sender.on('render-process-gone', gone);
            sender.once('destroyed', () => { known.delete(sender.id); gone(); });
        }
        return `${sender.id}:${panel}`;
    };
    // The window waits for these two, and Electron sends the FIRST `returnValue` that is set: it is set once, at the end, whatever was sent.
    const answers = (channel: string, none: unknown, answer: (sender: Sender, ...args: unknown[]) => unknown): void => {
        ipcMain.on(channel, (event, ...args) => {
            let said = none;
            try { said = answer(event.sender, ...args); } finally { event.returnValue = said; }
        });
    };
    answers('genie:unsaved-files-take', NOTHING, (sender, rawAt, rawPanel, rawWhich) => {
        const at = placeOf(rawAt), panel = panelOf(sender, rawPanel);
        if (at === null || panel === null) return NOTHING;
        const { only, without } = (typeof rawWhich === 'object' && rawWhich !== null ? rawWhich : {}) as { only?: unknown; without?: unknown };
        return shelf.take(at, panel, { only: isText(only) ? only : undefined, without: texts(without) });
    });
    answers('genie:unsaved-files-leave', null, (sender, rawAt, rawPanel, rawFiles) => {
        const at = placeOf(rawAt), panel = panelOf(sender, rawPanel);
        if (at === null || panel === null) return null;
        shelf.leave(at, panel, files(rawFiles));
        freed(at, sender.id);
        return null;
    });
    ipcMain.handle('genie:unsaved-files-put', (event, rawAt, rawPanel, rawFiles, rawGone) => {
        const at = placeOf(rawAt), panel = panelOf(event.sender, rawPanel);
        if (at === null || panel === null) throw new Error('that is no file panel');
        return shelf.putSoon(at, panel, files(rawFiles), texts(rawGone));
    });
    ipcMain.handle('genie:unsaved-files-list', (_event, machine, workspaceId) => (isText(machine) ? shelf.unsaved(machine, isText(workspaceId) ? workspaceId : undefined) : []));
    ipcMain.handle('genie:unsaved-files-let-go', (_event, machine, workspaceId) => {
        // A workspace that is not named rightly is never taken for the whole machine.
        const named = isText(workspaceId) ? workspaceId : undefined;
        if (!isText(machine) || named !== workspaceId || named === '') throw new Error('that is no workspace and no machine');
        shelf.letGo(machine, named);
    });
    ipcMain.on('genie:unsaved-files-not-handed', () => {});
    ipcMain.on('genie:unsaved-files-here', () => {});
    ipcMain.on('genie:unsaved-files-answer', () => {});
    return () => [];
}
