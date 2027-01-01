import { readUnsavedFile, type NotHanded, type ShelfTaken, type UnsavedPlace, type UnsavedShelf } from '../core/unsaved-shelf.js';

/**
 * THE WINDOWS' WAY TO THE SHELF (Tynn #1360). A panel is known by its window too, so one that crashed or was closed without a word
 * holds nothing any more, and its edits are there for the next. What a window sends is read before it is believed.
 */
export interface Sender { readonly id: number; send(channel: string, ...args: unknown[]): void; once(event: 'destroyed', listener: () => void): unknown; on(event: 'render-process-gone', listener: () => void): unknown }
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

/**
 * `freed`: a panel of window `from` let go of what it had there. `answered`: a window answers what it was asked (close-windows.ts).
 * Returns the windows that have a page which can be asked: one whose page is gone has nothing any more.
 */
export function registerUnsavedFiles(ipcMain: UnsavedIpc, shelf: UnsavedShelf, freed: (at: UnsavedPlace, from: number) => void, answered: (from: number, id: unknown, value: unknown) => void = () => {}): () => readonly Sender[] {
    const known = new Set<number>(), live = new Map<number, Sender>();
    const knows = (sender: Sender): void => {
        live.set(sender.id, sender);
        if (known.has(sender.id)) return;
        known.add(sender.id);
        const gone = () => { live.delete(sender.id); shelf.noList(String(sender.id)); shelf.release((p) => p.startsWith(`${sender.id}:`)); };
        sender.on('render-process-gone', gone);
        sender.once('destroyed', () => { known.delete(sender.id); gone(); });
    };
    /** The panel's name in the shelf, or `null` for what is no panel. */
    const panelOf = (sender: Sender, panel: unknown): string | null => {
        if (!isText(panel) || panel === '') return null;
        knows(sender);
        return `${sender.id}:${panel}`;
    };
    // A page that loads has read no list of workspaces yet, whatever the one before it had.
    ipcMain.on('genie:unsaved-files-here', (event) => { knows(event.sender); shelf.noList(String(event.sender.id)); });
    ipcMain.on('genie:unsaved-files-answer', (event, id, value) => { answered(event.sender.id, id, value); });
    // The window waits for these two, and Electron sends the FIRST `returnValue` that is set: it is set once, at the end, whatever was sent.
    const answers = (none: unknown, answer: (sender: Sender, ...args: unknown[]) => unknown) => (event: { readonly sender: Sender; returnValue: unknown }, ...args: unknown[]): void => {
        let said = none;
        try { said = answer(event.sender, ...args); } finally { event.returnValue = said; }
    };
    ipcMain.on('genie:unsaved-files-take', answers(NOTHING, (sender, rawAt, rawPanel, rawWhich) => {
        const at = placeOf(rawAt), panel = panelOf(sender, rawPanel);
        if (at === null || panel === null) return NOTHING;
        const { only, without, documents } = (typeof rawWhich === 'object' && rawWhich !== null ? rawWhich : {}) as { only?: unknown; without?: unknown; documents?: unknown };
        return shelf.take(at, panel, { only: isText(only) ? only : undefined, without: texts(without), documents: texts(documents) });
    }));
    ipcMain.on('genie:unsaved-files-leave', answers(null, (sender, rawAt, rawPanel, rawFiles) => {
        const at = placeOf(rawAt), panel = panelOf(sender, rawPanel);
        if (at === null || panel === null) return null;
        shelf.leave(at, panel, files(rawFiles));
        freed(at, sender.id);
        return null;
    }));
    ipcMain.handle('genie:unsaved-files-put', (event, rawAt, rawPanel, rawFiles, rawGone) => {
        const at = placeOf(rawAt), panel = panelOf(event.sender, rawPanel);
        if (at === null || panel === null) throw new Error('that is no file panel');
        return shelf.putSoon(at, panel, files(rawFiles), texts(rawGone));
    });
    ipcMain.on('genie:unsaved-files-not-handed', (event, rawAt, rawPanel, raw) => {
        const at = placeOf(rawAt), panel = panelOf(event.sender, rawPanel);
        if (at === null || panel === null || typeof raw !== 'object' || raw === null) return;
        shelf.notHanded(at, panel, Object.fromEntries(Object.entries(raw).filter((one): one is [string, NotHanded] => one[0] !== '' && (one[1] === 'late' || one[1] === 'document'))));
    });
    ipcMain.on('genie:unsaved-files-workspaces', (event, machine, there) => {
        // Taken whole or not at all: one that is missing here counts as gone. `null`: that window has no list now.
        if (!isText(machine) || (there !== null && !(Array.isArray(there) && there.every(isText)))) return;
        knows(event.sender);
        shelf.workspaces(machine, there, String(event.sender.id));
    });
    ipcMain.handle('genie:unsaved-files-list', (_event, machine, workspaceId) => (isText(machine) ? shelf.unsaved(machine, isText(workspaceId) ? workspaceId : undefined) : []));
    ipcMain.handle('genie:unsaved-files-let-go', (_event, machine, workspaceId) => {
        // A workspace that is not named rightly is never taken for the whole machine.
        const named = isText(workspaceId) ? workspaceId : undefined;
        if (!isText(machine) || named !== workspaceId || named === '') throw new Error('that is no workspace and no machine');
        shelf.letGo(machine, named);
    });
    ipcMain.handle('genie:unsaved-files-left-over-list', () => shelf.leftOver());
    ipcMain.handle('genie:unsaved-files-left-over-remove', (_event, ids, how) => shelf.removeLeftOver(texts(ids), how === 'unchecked' ? 'unchecked' : 'checked'));
    return () => [...live.values()];
}
