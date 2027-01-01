import { pluginFileExtension } from './plugin-editors.js';
import { secretFile } from './secret-files.js';
import type { UnsavedFile } from './unsaved-files.js';

/**
 * WHAT IS TYPED IN A FILE AND NOT SAVED (Tynn #1360), kept on the computer where the person types until it is saved, discarded or
 * typed back. One shelf for every panel, pane and window, and for every machine they show: a panel hands over what is unsaved in
 * it, and the next one that shows the file takes it.
 *
 * A panel HOLDS what is typed in it. The same file typed in two panels is two edits, and neither replaces the other: a
 * panel takes the newest nobody holds, and the other one comes once that is saved or discarded.
 *
 * What cannot be on disk is still held here for as long as Genie runs, and the panel is told why. That, and what a panel says it has not
 * handed over, is what Genie asks about before it closes (close-question.ts).
 *
 * `document`: its editor cannot give its bytes, so it is not held here either.
 */
export type NotKept = 'secret' | 'too-large' | 'full' | 'disk' | 'document';
/** What a panel has and the shelf has not: typed since it last handed over, or a document that cannot be handed over. */
export type NotHanded = 'late' | 'document';

/** The machine by its address ('' = this one), and the workspace on it. */
export interface UnsavedPlace { readonly machine: string; readonly workspaceId: string }

/** `goneSince`: its workspace was not in the machine's list then, nor since. `told`: the person has closed the notice that named it. */
export interface UnsavedEdit extends UnsavedFile, UnsavedPlace { readonly id: string; readonly at: number; readonly goneSince?: number; readonly told?: true }

/**
 * One edit that is left over, without its text. `known`: its machine's list of workspaces is read, and the workspace has not been in it for
 * LEFT_OVER_MS. Otherwise there is no such list now (not connected, not read since the start, or it could not be read), and the edit is that old.
 */
export interface LeftOver extends UnsavedPlace { readonly id: string; readonly path: string; readonly at: number; readonly known: boolean }

/** How it stands with a panel's files: which are not on disk and why, and which have another unsaved version waiting. */
export interface ShelfAnswer {
    readonly notKept: Readonly<Record<string, NotKept>>;
    readonly others: readonly string[];
}
export interface ShelfTaken extends ShelfAnswer { readonly files: readonly UnsavedFile[] }

/**
 * How long after a key what is typed is handed over. Each time costs as much as the text and the read it was typed over are long, in
 * the process every window waits for: a large file is written less often.
 */
export const UNSAVED_DELAY_MS = 300;
const CHARS_A_PAUSE = 1_000_000;
export const pauseAfter = (chars: number): number => Math.round(UNSAVED_DELAY_MS * Math.max(1, chars / CHARS_A_PAUSE));

/** How long the edits of a workspace that is gone are kept without a word, and a file of the shelf that could not be read. */
export const LEFT_OVER_MS = 30 * 24 * 60 * 60 * 1000;

/** Edits that go when Genie does. One name on one machine is one, whatever is held of it. */
export interface LostEdit extends UnsavedPlace {
    readonly path: string;
    readonly why: NotKept | 'late';
    /** The panel it is in, or `null` when no page shows it. */
    readonly panel: string | null;
    /** Another number once something else is typed. */
    readonly at: number;
    /** The edit itself, where it is held. */
    readonly edit: UnsavedEdit | null;
}

/** What went with Genie, by its name. */
export type GoneWithout = Pick<LostEdit, 'machine' | 'workspaceId' | 'path'>;

/** What a panel asks for: `documents` are the file types it has a plugin's editor for, and a document of another type stays here. */
export interface TakeWhich { readonly only?: string | undefined; readonly without?: readonly string[] | undefined; readonly documents?: readonly string[] | undefined }

export interface UnsavedDisk {
    /** On disk when it returns. False when the disk refused it: what was there before is still there. */
    write(edit: UnsavedEdit): boolean;
    /** The same without holding anybody up. `wanted`: asked right before it takes its place; a newer one may be there by then. */
    writeSoon?(edit: UnsavedEdit, wanted: () => boolean): Promise<boolean>;
    remove(id: string): void;
}

/** As much as a file that opens in the panel can have. */
export const UNSAVED_FILE_CHARS = 8 * 1024 * 1024;
export const UNSAVED_TOTAL_CHARS = 128 * 1024 * 1024;

interface Held {
    edit: UnsavedEdit;
    panel: string | null;
    /** The panel that let it go, which may still say something about it. */
    last: string | null;
    notKept: NotKept | null;
    /** What of it is on disk, which may be an earlier text. */
    written: UnsavedEdit | null;
    /** The write that is out: one at a time, and the last text is the next. */
    writing: Promise<void> | null;
}

export interface ShelfOptions {
    readonly newId: () => string;
    readonly now?: () => number;
    readonly fileChars?: number;
    readonly totalChars?: number;
    /** Other pages write to the same disk: what is taken gets a name of its own, so two of them never write over each other. */
    readonly shared?: boolean;
    /** What is held, or not handed over, may be another now. */
    readonly changed?: () => void;
    /** What is left over is another list now (`leftOver`). `paths`: the files of it the person has not been told of yet. */
    readonly due?: (paths: readonly string[]) => void;
}

export const sizeOf = (f: UnsavedFile): number => f.text.length + f.read.text.length;

export class UnsavedShelf {
    readonly #held = new Map<string, Held>();
    /** What the person let go while a panel still shows it: that text is not taken back from it, what is typed after it is. */
    readonly #letGo = new Map<string, Map<string, string>>();
    /** What each panel says it has not handed over. */
    readonly #notHanded = new Map<string, readonly LostEdit[]>();
    /** Of a workspace that has been gone too long: said to the person, and removed by them only. */
    readonly #due = new Set<Held>();
    /** Those the person was told of, also where the disk refused to note it. */
    readonly #told = new Set<Held>();
    /** Which machine's list each window has as it is now. */
    readonly #lists = new Map<string, string>();
    #dueSaid = '[[],[]]';
    readonly #disk: UnsavedDisk;
    readonly #options: ShelfOptions;

    constructor(before: readonly UnsavedEdit[], disk: UnsavedDisk, options: ShelfOptions) {
        this.#disk = disk;
        this.#options = options;
        for (const edit of before) {
            // Written down before its name was known as a secret one.
            const secret = secretFile(edit.path);
            if (secret) disk.remove(edit.id);
            this.#held.set(edit.id, { edit, panel: null, last: null, notKept: secret ? 'secret' : null, written: secret ? null : edit, writing: null });
        }
    }

    /** What nobody holds of this workspace is this panel's from now on. `without`: files with unsaved edits in it already. */
    take(at: UnsavedPlace, panel: string, which: TakeWhich = {}): ShelfTaken {
        const newest = new Map<string, Held>();
        for (const held of this.#in(at)) {
            const { path, editor } = held.edit;
            if (editor !== undefined && !which.documents?.includes(pluginFileExtension(path))) continue;
            if (held.panel !== null || (which.only !== undefined && path !== which.only) || which.without?.includes(path)) continue;
            const other = newest.get(path);
            if (other === undefined || held.edit.at > other.edit.at) newest.set(path, held);
        }
        for (const held of newest.values()) {
            held.panel = panel;
            this.#due.delete(held);
            // The same words twice are one edit.
            for (const twin of this.#in(at)) if (twin !== held && twin.panel === null && twin.edit.path === held.edit.path && twin.edit.text === held.edit.text) this.#remove(twin);
            if (this.#options.shared) this.#rename(held);
        }
        this.#sayDue();
        const files = [...newest.values()].map(({ edit: { path, text, read, editor } }) => ({ path, text, read, ...(editor === undefined ? {} : { editor }) }));
        return { files, ...this.#answer(at, panel) };
    }

    /** What changed in a panel: these are unsaved as they are now, and those are not any more. */
    put(at: UnsavedPlace, panel: string, files: readonly UnsavedFile[], gone: readonly string[]): ShelfAnswer {
        this.#options.changed?.();
        for (const file of files) this.#keep(at, panel, file);
        for (const held of this.#in(at)) if (this.#isOf(held, panel) && gone.includes(held.edit.path)) this.#remove(held);
        return this.#answer(at, panel);
    }

    /** The same while the window goes on: nobody waits for the disk but the answer. */
    async putSoon(at: UnsavedPlace, panel: string, files: readonly UnsavedFile[], gone: readonly string[]): Promise<ShelfAnswer> {
        const going = this.#in(at).filter((h) => this.#isOf(h, panel) && gone.includes(h.edit.path)).map((held) => ({ held, edit: held.edit }));
        const writes = files.map((file) => this.#keep(at, panel, file, true));
        // A renamed file has its new name on disk before the old one goes.
        if (writes.some((w) => w !== null)) await Promise.all(writes);
        for (const { held, edit } of going) if (held.edit === edit) this.#remove(held);
        this.#options.changed?.();
        return this.#answer(at, panel);
    }

    /** What a panel has that it has not handed over: all of it, each time that changes. */
    notHanded(at: UnsavedPlace, panel: string, files: Readonly<Record<string, NotHanded>>): void {
        const before = this.#notHanded.get(panel) ?? [];
        const now = Object.entries(files).map(([path, why]) => before.find((b) => b.path === path && b.why === why && b.machine === at.machine && b.workspaceId === at.workspaceId)
            ?? { machine: at.machine, workspaceId: at.workspaceId, path, why, panel, at: this.#now(), edit: null });
        if (now.length === 0) this.#notHanded.delete(panel); else this.#notHanded.set(panel, now);
        this.#options.changed?.();
    }

    /** What goes when Genie goes now. Write what can be written first (`flush`), or that is among it. */
    lost(): LostEdit[] {
        const all = new Map<string, LostEdit>();
        const add = (one: LostEdit) => { all.set(JSON.stringify([one.machine, one.workspaceId, one.path]), one); };
        for (const held of this.#held.values()) if (held.written !== held.edit) { const { machine, workspaceId, path, at } = held.edit; add({ machine, workspaceId, path, why: held.notKept ?? 'late', panel: held.panel, at, edit: held.edit }); }
        for (const files of this.#notHanded.values()) for (const one of files) add(one);
        return [...all.values()].sort((a, b) => a.path.localeCompare(b.path));
    }

    /** From when the newest edit of this file is that is on disk, or `null`. */
    keptAt(file: GoneWithout): number | null {
        const at = this.#in(file).flatMap(({ edit, written }) => (edit.path === file.path && written !== null ? [written.at] : []));
        return at.length === 0 ? null : Math.max(...at);
    }

    /** It is in its file now, saved from outside a panel. */
    saved(edit: UnsavedEdit): void {
        const held = this.#held.get(edit.id);
        if (held?.edit === edit) this.#remove(held);
        this.#options.changed?.();
    }

    /** A panel goes: this is all it had unsaved, and it holds nothing any more. A window that closes may say it twice. */
    leave(at: UnsavedPlace, panel: string, files: readonly UnsavedFile[]): void {
        const paths = files.map((f) => f.path);
        this.put(at, panel, files, this.#in(at).filter((h) => h.panel === panel && !paths.includes(h.edit.path)).map((h) => h.edit.path));
        this.#free((p) => p === panel);
        this.#notHanded.delete(panel);
    }

    /** Panels that are gone without a word: what they had handed over is free for the next. */
    release(gone: (panel: string) => boolean): void {
        this.#free(gone);
        for (const said of [this.#letGo, this.#notHanded]) for (const panel of [...said.keys()]) if (gone(panel)) said.delete(panel);
        this.#options.changed?.();
    }

    /** The files with unsaved edits on a machine, or in one workspace of it. */
    unsaved(machine: string, workspaceId?: string): string[] {
        return [...new Set(this.#of(machine, workspaceId).map((h) => h.edit.path))].sort();
    }

    /** The person gave it up. */
    letGo(machine: string, workspaceId?: string): void {
        for (const held of this.#of(machine, workspaceId)) {
            const shows = held.panel ?? held.last;
            if (shows !== null) {
                const of = this.#letGo.get(shows) ?? new Map<string, string>();
                this.#letGo.set(shows, of.set(held.edit.path, held.edit.text));
            }
            this.#remove(held);
        }
        this.#sayDue();
        this.#options.changed?.();
    }

    /**
     * All the workspaces a machine has, from a list that was read whole. Once one is not among them for LEFT_OVER_MS, its edits are named to
     * the person (`due`), and stay until `removeLeftOver`; those of one that is there have no limit.
     * `null`: window `from` has no such list any more. Not known is not gone.
     */
    workspaces(machine: string, there: readonly string[] | null, from = 'page'): void {
        if (there === null) { if (this.#lists.get(from) === machine) this.noList(from); return; }
        this.#lists.set(from, machine);
        const now = this.#now();
        for (const held of this.#of(machine)) {
            this.#due.delete(held);
            const { goneSince, told, ...edit } = held.edit;
            if (there.includes(edit.workspaceId)) { this.#told.delete(held); if (goneSince !== undefined) this.#dated(held, edit); continue; }
            // A page shows it, or it is on its way to the disk.
            if (held.panel !== null || held.writing !== null) continue;
            if (goneSince === undefined || goneSince > now) { this.#told.delete(held); this.#dated(held, { ...edit, goneSince: now }); }
            else if (now - goneSince >= LEFT_OVER_MS) this.#due.add(held);
        }
        this.#sayDue();
    }

    /** That window has no machine's list any more. */
    noList(from: string): void {
        this.#lists.delete(from);
        this.#sayDue();
    }

    /** What is left over, on every machine. */
    leftOver(): LeftOver[] {
        return this.#left().map(({ held: { edit: { id, machine, workspaceId, path, at } }, known }) => ({ id, machine, workspaceId, path, at, known }))
            .sort((a, b) => a.workspaceId.localeCompare(b.workspaceId) || a.path.localeCompare(b.path));
    }

    /** The person has read which they are: they are not named again, and stay. */
    leftOverTold(): void {
        for (const held of this.#due) { this.#told.add(held); if (held.edit.told !== true) this.#dated(held, { ...held.edit, told: true }); }
        this.#sayDue();
    }

    /**
     * The person gives up these, by the ids of `leftOver`, and `how` says what they were told: that the workspace is gone, or that it could not
     * be checked. What is not so any more stays, as does one whose workspace is there again or that a panel shows. How many went.
     */
    removeLeftOver(ids: readonly string[], how: 'checked' | 'unchecked' = 'checked'): number {
        const wanted = new Set(ids), going = this.#left().filter(({ held, known }) => known === (how === 'checked') && wanted.has(held.edit.id));
        for (const { held } of going) this.#remove(held);
        this.#sayDue();
        if (going.length > 0) this.#options.changed?.();
        return going.length;
    }

    /** Genie goes: what is still on its way, or was refused, is written now. */
    flush(): void {
        for (const held of this.#held.values()) this.#store(held);
    }

    /** `soon`: answers with the write that is out, or `null` when there is none. */
    #keep(at: UnsavedPlace, panel: string, file: UnsavedFile, soon = false): Promise<void> | null {
        const given = this.#letGo.get(panel);
        if (given?.get(file.path) === file.text) return null;
        given?.delete(file.path);
        const same = this.#in(at).filter((h) => h.edit.path === file.path);
        // It let this go, and another panel has it now.
        if (same.some((h) => h.last === panel && h.panel !== null && h.panel !== panel && h.edit.text === file.text)) return null;
        const had = same.find((h) => this.#isOf(h, panel));
        const as = had !== undefined && had.edit.text === file.text && had.edit.read.sha === file.read.sha && had.edit.editor === file.editor ? had.edit : null;
        const edit: UnsavedEdit = as ?? { id: had?.edit.id ?? this.#options.newId(), at: this.#now(), machine: at.machine, workspaceId: at.workspaceId, path: file.path, text: file.text, read: file.read, ...(file.editor === undefined ? {} : { editor: file.editor }) };
        const held: Held = had ?? { edit, panel, last: null, notKept: null, written: null, writing: null };
        held.edit = edit;
        held.panel = panel;
        this.#held.set(edit.id, held);
        return this.#store(held, soon);
    }

    /** Why it may not be on disk. What is there of it then is the last that fitted: better than nothing. */
    #refusal(held: Held): NotKept | null {
        const { edit } = held, { fileChars = UNSAVED_FILE_CHARS, totalChars = UNSAVED_TOTAL_CHARS } = this.#options;
        if (secretFile(edit.path)) return 'secret';
        if (edit.text.length > fileChars) return 'too-large';
        let others = 0;
        for (const h of this.#held.values()) if (h !== held) others += h.writing !== null ? sizeOf(h.edit) : h.written !== null ? sizeOf(h.written) : 0;
        return others + sizeOf(edit) > totalChars ? 'full' : null;
    }

    #store(held: Held, soon = false): Promise<void> | null {
        if (held.written === held.edit) { held.notKept = null; return null; }
        if (soon && this.#disk.writeSoon) return held.writing ??= this.#writeOut(held);
        held.notKept = this.#refusal(held);
        if (held.notKept !== null) return null;
        if (this.#disk.write(held.edit)) held.written = held.edit; else held.notKept = 'disk';
        return null;
    }

    /** Until what is on disk is what is held. Something written at once meanwhile, or given up, is not written over. */
    async #writeOut(held: Held): Promise<void> {
        try {
            // Only once #store has it as the write that is out.
            await Promise.resolve();
            while (this.#held.get(held.edit.id) === held && held.written !== held.edit) {
                held.notKept = this.#refusal(held);
                if (held.notKept !== null) return;
                const { edit, written } = held, wanted = () => this.#held.get(edit.id) === held && held.written === written;
                const done = await this.#disk.writeSoon!(edit, wanted);
                if (!wanted()) continue;
                if (!done) { held.notKept = 'disk'; return; }
                held.written = edit;
            }
        } finally { held.writing = null; }
    }

    /** The same text with another date. A disk that refuses it has the edit as it was. */
    #dated(held: Held, edit: UnsavedEdit): void {
        const kept = held.written === held.edit;
        if (held.writing !== null || (kept && !this.#disk.write(edit))) return;
        held.edit = edit;
        if (kept) held.written = edit;
    }

    #rename(held: Held): void {
        if (held.written !== held.edit) return;
        const was = held.edit, edit = { ...was, id: this.#options.newId() };
        if (!this.#disk.write(edit)) return;
        this.#disk.remove(was.id);
        this.#held.delete(was.id);
        held.edit = edit;
        held.written = edit;
        this.#held.set(edit.id, held);
    }

    #left(): { readonly held: Held; readonly known: boolean }[] {
        const read = new Set(this.#lists.values()), now = this.#now();
        return [...this.#held.values()].flatMap((held) => {
            const known = read.has(held.edit.machine);
            if (held.panel !== null || held.writing !== null || (known ? !this.#due.has(held) : now - (held.edit.goneSince ?? held.edit.at) < LEFT_OVER_MS)) return [];
            return [{ held, known }];
        });
    }

    #sayDue(): void {
        const news = [...this.#due].filter((h) => h.edit.told !== true && !this.#told.has(h));
        const paths = [...new Set(news.map((h) => h.edit.path))].sort(), said = JSON.stringify([paths, this.#left().map(({ held, known }) => `${held.edit.id} ${known}`).sort()]);
        if (said === this.#dueSaid) return;
        this.#dueSaid = said;
        this.#options.due?.(paths);
    }

    #remove(held: Held): void {
        this.#due.delete(held);
        this.#told.delete(held);
        this.#held.delete(held.edit.id);
        if (held.written !== null || held.writing !== null) this.#disk.remove(held.edit.id);
    }

    #free(gone: (panel: string) => boolean): void {
        for (const held of this.#held.values()) if (held.panel !== null && gone(held.panel)) { held.last = held.panel; held.panel = null; }
    }

    #now(): number { return (this.#options.now ?? Date.now)(); }
    #isOf(held: Held, panel: string): boolean { return held.panel === panel || (held.panel === null && held.last === panel); }

    #answer(at: UnsavedPlace, panel: string): ShelfAnswer {
        const here = this.#in(at), mine = here.filter((h) => h.panel === panel);
        return {
            notKept: Object.fromEntries(mine.flatMap((h) => (h.notKept === null ? [] : [[h.edit.path, h.notKept]]))),
            others: mine.map((h) => h.edit.path).filter((path) => here.some((h) => h.panel === null && h.edit.path === path)),
        };
    }

    #in(at: UnsavedPlace): Held[] { return this.#of(at.machine, at.workspaceId); }
    #of(machine: string, workspaceId?: string): Held[] {
        return [...this.#held.values()].filter((h) => h.edit.machine === machine && (workspaceId === undefined || h.edit.workspaceId === workspaceId));
    }
}

const isText = (value: unknown): value is string => typeof value === 'string';

/** A file's unsaved text as it comes from a window or from the disk; `null` when it is none. */
export function readUnsavedFile(raw: unknown): UnsavedFile | null {
    const { path, text, read, editor } = (typeof raw === 'object' && raw !== null ? raw : {}) as { path?: unknown; text?: unknown; editor?: unknown; read?: { text?: unknown; sha?: unknown } | null };
    if (!isText(path) || path === '' || !isText(text) || typeof read !== 'object' || read === null || !isText(read.text) || !isText(read.sha)) return null;
    if (editor !== undefined && (!isText(editor) || editor === '')) return null;
    return { path, text, read: { text: read.text, sha: read.sha }, ...(editor === undefined ? {} : { editor }) };
}

/** One edit as it was written down. */
export function readUnsavedEdit(id: string, raw: unknown): UnsavedEdit | null {
    const file = readUnsavedFile(raw);
    const { machine, workspaceId, at, goneSince, told } = (file === null ? {} : raw) as { machine?: unknown; workspaceId?: unknown; at?: unknown; goneSince?: unknown; told?: unknown };
    return file === null || !isText(machine) || !isText(workspaceId) || typeof at !== 'number' ? null : { ...file, id, machine, workspaceId, at, ...(typeof goneSince === 'number' ? { goneSince, ...(told === true ? { told } : {}) } : {}) };
}

/** Why an edit is not on disk: one short line in the file's tab. */
export function notKeptWords(why: NotKept): string {
    const lost = 'Your edits are not kept if Genie closes.';
    switch (why) {
        case 'secret': return `This file may hold secrets. ${lost}`;
        case 'too-large': return `This file is too large. ${lost}`;
        case 'full': return `There are too many unsaved edits. ${lost}`;
        case 'document': return `Genie cannot read this document out of its editor. ${lost}`;
        case 'disk': return `Genie could not write them down. ${lost}`;
    }
}

const NAMED = 8;
/** The same where the number says more than the first few names. */
export const filesWords = (paths: readonly string[]): string => (paths.length > NAMED ? `${paths.length.toLocaleString('en-US')} files` : paths.join(', '));
/** As many whole names as go to the notice in one piece (main/protocol-tunnels.ts), a line each; the rest is counted. */
const LISTED_CHARS = 3_900;
export function listOf(paths: readonly string[]): string {
    let shown = 0;
    for (let chars = 0; shown < paths.length; shown += 1) { chars += paths[shown]!.length + 1; if (chars > LISTED_CHARS) break; }
    return [...paths.slice(0, shown), ...(shown < paths.length ? [`and ${(paths.length - shown).toLocaleString('en-US')} more`] : [])].join('\n');
}
/** The files a question is about, by name; more than a few are counted. */
export function namesOf(paths: readonly string[]): string {
    const shown = paths.slice(0, NAMED).join(', ');
    return paths.length > NAMED ? `${shown} and ${paths.length - NAMED} more` : shown;
}
