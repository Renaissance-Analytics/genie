import { tabsAfterDelete, tabsAfterRename } from './file-ops.js';
import { editorFor, type ClaimingEditor } from './plugin-editors.js';
import { withLineEndsOf } from './line-ends.js';
import type { UnsavedFile } from './unsaved-files.js';

/**
 * THE FILE PANEL'S TABS — one buffer each (beta.33 items 14 + 15). Pure, so the rules are tested without a DOM.
 *
 * Genie 1's CodePanel kept a buffer PER TAB, so switching tabs never lost an edit; Genie 2 held one buffer and dropped it on
 * every open. Here every text tab keeps what was read (`texts`) and what you typed (`buffers`); a re-read of a dirty tab
 * keeps your text (a dirty buffer is never auto-reloaded, §4.3). A plugin-claimed file (item 14) is a tab whose model lives
 * in its editor: the panel holds only its dirty flag, and a disk change remounts a CLEAN one (`rev`), never a dirty one.
 */

/** A text tab's last read: the file, or why it could not be read. */
export type TabText = { ok: true; path: string; text: string; sha: string; git?: 'committed' | 'modified' | 'untracked' | null | undefined } | { ok: false; path: string; error: string };

export interface PluginTab {
    readonly editor: ClaimingEditor;
    readonly dirty: boolean;
    /** Bumped to remount the editor so it re-reads the file (the disk changed under a clean tab). */
    readonly rev: number;
    /** What was edited in it before and not saved, which its editor opens with instead of the file (Tynn #1360). */
    readonly kept?: UnsavedFile | undefined;
}

export interface Saving { readonly id: number; readonly text: string }

export interface Workbench {
    readonly tabs: readonly string[];
    readonly active: string | null;
    readonly texts: Readonly<Record<string, TabText>>;
    /** What you typed, per text tab — present only while it differs from what was read, or a save of it is out. */
    readonly buffers: Readonly<Record<string, string>>;
    /** The saves per text tab whose answer still counts, oldest first: one without an answer may have written its text (Tynn #1285). */
    readonly saves: Readonly<Record<string, readonly Saving[]>>;
    readonly plugins: Readonly<Record<string, PluginTab>>;
    /** The clean text tabs the last disk change touched: the container re-reads these. */
    readonly reread: readonly string[];
    /** How many disk changes touched one of them. */
    readonly changes: number;
}

export const EMPTY_WORKBENCH: Workbench = { tabs: [], active: null, texts: {}, buffers: {}, saves: {}, plugins: {}, reread: [], changes: 0 };

export type WorkbenchAction =
    | { kind: 'open'; path: string; editor: ClaimingEditor | null }
    | { kind: 'loaded'; file: TabText }
    | { kind: 'edit'; path: string; text: string }
    | { kind: 'saved'; path: string; text: string; sha: string }
    /** A save went to the host; ids only go up. */
    | { kind: 'sending'; path: string; id: number; text: string }
    /** The host wrote it. What was typed meanwhile is kept, and starts from it; the saves before it have nothing more to say. */
    | { kind: 'written'; id: number; text: string; sha: string }
    /** It was not written. */
    | { kind: 'answered'; id: number }
    /** The disk has somebody else's text: the person is asked, and the saves before it have nothing more to say. */
    | { kind: 'conflicted'; id: number }
    | { kind: 'close'; path: string }
    | { kind: 'plugin-dirty'; path: string; dirty: boolean }
    | { kind: 'disk-changed'; paths: readonly string[] }
    /** `documents`: the unsaved ones, by the names they had. Their editors open again under the new name. */
    | { kind: 'renamed'; from: string; to: string; documents?: readonly UnsavedFile[] | undefined }
    | { kind: 'deleted'; path: string }
    /** What was typed in the panel this workspace had before, brought along (Tynn #1312). */
    | { kind: 'brought'; files: readonly UnsavedFile[]; editors?: readonly ClaimingEditor[] | undefined }
    /** The person gave these edits up. */
    | { kind: 'discarded'; paths: readonly string[] }
    /** The enabled plugins' editors became known: a CLEAN text tab one of them claims moves to it, in place. */
    | { kind: 'claim'; editors: readonly ClaimingEditor[] };

export interface TabState { readonly open: string[]; readonly active: string | null }

/** Open (or bring to the front) a path; an open tab is not duplicated (Genie 1 editor-tabs.ts). */
export function openTab(open: readonly string[], path: string): TabState {
    return { open: open.includes(path) ? [...open] : [...open, path], active: path };
}

/** Close a path: a closed front tab hands the front to the neighbour in its slot, or the new last; none when it was the last. */
export function closeTab(open: readonly string[], active: string | null, path: string): TabState {
    const at = open.indexOf(path);
    const next = open.filter((p) => p !== path);
    if (active !== path) return { open: next, active };
    return { open: next, active: next[Math.min(at, next.length - 1)] ?? null };
}

const without = <T,>(record: Readonly<Record<string, T>>, keep: (key: string) => boolean): Record<string, T> =>
    Object.fromEntries(Object.entries(record).filter(([k]) => keep(k)));
const moved = <T,>(record: Readonly<Record<string, T>>, map: (key: string) => string): Record<string, T> =>
    Object.fromEntries(Object.entries(record).map(([k, v]) => [map(k), v]));

/** The tab a save belongs to, by the name it has now; `null` once its answer no longer counts. */
export const pathOfSave = (w: Workbench, id: number): string | null => Object.keys(w.saves).find((path) => w.saves[path]!.some((s) => s.id === id)) ?? null;
/** The saves of a tab that still count; a tab without any has no entry. */
const savesOf = (w: Workbench, path: string, keep: (save: Saving) => boolean): Workbench['saves'] => {
    const left = (w.saves[path] ?? []).filter(keep), others = without(w.saves, (k) => k !== path);
    return left.length > 0 ? { ...others, [path]: left } : others;
};

export function workbench(w: Workbench, action: WorkbenchAction): Workbench {
    switch (action.kind) {
        case 'open': {
            const t = openTab(w.tabs, action.path);
            // Text you typed stays in the editor it was typed in.
            const plugins = action.editor && !w.plugins[action.path] && w.buffers[action.path] === undefined ? { ...w.plugins, [action.path]: { editor: action.editor, dirty: false, rev: 0 } } : w.plugins;
            return { ...w, tabs: t.open, active: t.active, plugins };
        }
        case 'loaded': {
            const path = action.file.path;
            const reread = w.reread.filter((p) => p !== path);
            // A read that lands after its tab was closed opens nothing.
            if (!w.tabs.includes(path)) return { ...w, reread };
            // A DIRTY tab is never auto-reloaded (§4.3), and keeps the read your edit is BASED on: its sha is what a save is
            // checked against, so a change on disk meanwhile comes back as a conflict instead of being silently overwritten.
            if (w.buffers[path] !== undefined) return { ...w, reread };
            return { ...w, texts: { ...w.texts, [path]: action.file }, reread };
        }
        case 'edit': {
            const read = w.texts[action.path];
            // The page's text field has one kind of line end: the file keeps its own.
            const text = withLineEndsOf(w.buffers[action.path] ?? (read?.ok ? read.text : ''), action.text);
            // While a save is out, an edit back to what was read is an edit: the disk may have the saved text by now.
            if (read?.ok && read.text === text && w.saves[action.path] === undefined) return { ...w, buffers: without(w.buffers, (k) => k !== action.path) };
            return { ...w, buffers: { ...w.buffers, [action.path]: text } };
        }
        case 'saved': {
            const read = w.texts[action.path];
            const file: TabText = read?.ok ? { ...read, text: action.text, sha: action.sha } : { ok: true, path: action.path, text: action.text, sha: action.sha };
            return { ...w, texts: { ...w.texts, [action.path]: file }, buffers: without(w.buffers, (k) => k !== action.path), saves: savesOf(w, action.path, () => false) };
        }
        case 'sending': return { ...w, saves: { ...w.saves, [action.path]: [...(w.saves[action.path] ?? []), { id: action.id, text: action.text }] } };
        case 'written': {
            const path = pathOfSave(w, action.id);
            if (path === null) return w;
            const typed = w.buffers[path], saves = savesOf(w, path, (s) => s.id > action.id), saved = workbench(w, { kind: 'saved', path, text: action.text, sha: action.sha });
            return typed === undefined || (typed === action.text && saves[path] === undefined) ? { ...saved, saves } : { ...saved, saves, buffers: { ...saved.buffers, [path]: typed } };
        }
        case 'answered': {
            const path = pathOfSave(w, action.id);
            if (path === null) return w;
            const saves = savesOf(w, path, (s) => s.id !== action.id), read = w.texts[path];
            const undone = saves[path] === undefined && read?.ok === true && read.text === w.buffers[path];
            return { ...w, saves, buffers: undone ? without(w.buffers, (k) => k !== path) : w.buffers };
        }
        case 'conflicted': {
            const path = pathOfSave(w, action.id);
            return path === null ? w : { ...w, saves: savesOf(w, path, (s) => s.id > action.id) };
        }
        case 'close': {
            const t = closeTab(w.tabs, w.active, action.path);
            const keep = (k: string) => k !== action.path;
            return { tabs: t.open, active: t.active, texts: without(w.texts, keep), buffers: without(w.buffers, keep), saves: without(w.saves, keep), plugins: without(w.plugins, keep), reread: w.reread.filter(keep), changes: w.changes };
        }
        case 'plugin-dirty': {
            const p = w.plugins[action.path];
            if (!p || p.dirty === action.dirty) return w;
            return { ...w, plugins: { ...w.plugins, [action.path]: { editor: p.editor, rev: p.rev, dirty: action.dirty, ...(action.dirty && p.kept ? { kept: p.kept } : {}) } } };
        }
        case 'disk-changed': {
            const changed = new Set(action.paths);
            const plugins = Object.fromEntries(Object.entries(w.plugins).map(([k, p]) => [k, changed.has(k) && !p.dirty ? { ...p, rev: p.rev + 1 } : p]));
            const reread = w.tabs.filter((t) => changed.has(t) && !w.plugins[t] && w.buffers[t] === undefined);
            return { ...w, plugins, reread: [...new Set([...w.reread, ...reread])], changes: w.changes + (reread.length > 0 ? 1 : 0) };
        }
        case 'renamed': {
            const map = (k: string) => tabsAfterRename([k], action.from, action.to)[0]!;
            const texts = Object.fromEntries(Object.entries(w.texts).map(([k, v]) => [map(k), { ...v, path: map(k) }]));
            const plugins = { ...w.plugins };
            for (const kept of action.documents ?? []) { const p = plugins[kept.path]; if (p?.dirty && map(kept.path) !== kept.path) plugins[kept.path] = { ...p, kept: { ...kept, path: map(kept.path) } }; }
            return { tabs: tabsAfterRename(w.tabs, action.from, action.to), active: w.active === null ? null : map(w.active), texts, buffers: moved(w.buffers, map), saves: moved(w.saves, map), plugins: moved(plugins, map), reread: w.reread.map(map), changes: w.changes };
        }
        case 'brought': {
            // What is typed here already is the newer.
            const news = action.files.filter((f) => w.buffers[f.path] === undefined && !w.plugins[f.path]?.dirty);
            const documents = news.flatMap((f) => { const editor = f.editor === undefined ? null : editorFor(action.editors ?? [], f.path); return editor ? [{ kept: f, editor }] : []; });
            const files = news.filter((f) => f.editor === undefined);
            if (files.length + documents.length === 0) return w;
            const paths = [...files, ...documents.map((d) => d.kept)].map((f) => f.path);
            return {
                ...w,
                tabs: [...w.tabs, ...paths.filter((p) => !w.tabs.includes(p))],
                active: w.active ?? paths[paths.length - 1]!,
                texts: { ...without(w.texts, (k) => !paths.includes(k)), ...Object.fromEntries(files.map((f) => [f.path, { ok: true as const, path: f.path, ...f.read }])) },
                buffers: { ...w.buffers, ...Object.fromEntries(files.map((f) => [f.path, f.text])) },
                plugins: { ...without(w.plugins, (k) => !paths.includes(k)), ...Object.fromEntries(documents.map(({ kept, editor }) => [kept.path, { editor, dirty: true, rev: (w.plugins[kept.path]?.rev ?? 0) + 1, kept }])) },
                reread: w.reread.filter((p) => !paths.includes(p)),
            };
        }
        case 'discarded': {
            const gone = new Set(action.paths);
            const plugins = Object.fromEntries(Object.entries(w.plugins).map(([k, p]) => [k, gone.has(k) && p.dirty ? { editor: p.editor, dirty: false, rev: p.rev + 1 } : p]));
            return { ...w, plugins, buffers: without(w.buffers, (k) => !gone.has(k)) };
        }
        case 'claim': {
            const moving = w.tabs.filter((t) => !w.plugins[t] && w.buffers[t] === undefined && editorFor(action.editors, t) !== null);
            if (moving.length === 0) return w;
            const plugins = { ...w.plugins };
            for (const t of moving) plugins[t] = { editor: editorFor(action.editors, t)!, dirty: false, rev: 0 };
            return { ...w, plugins, texts: without(w.texts, (k) => !moving.includes(k)), reread: w.reread.filter((p) => !moving.includes(p)) };
        }
        case 'deleted': {
            const kept = tabsAfterDelete(w.tabs, action.path);
            let next = w;
            for (const t of w.tabs) if (!kept.includes(t)) next = workbench(next, { kind: 'close', path: t });
            return next;
        }
    }
}

/** The front tab as text, your buffer over what was read — `null` when the front is a plugin tab or nothing. */
export function activeText(w: Workbench): TabText | null {
    if (w.active === null || w.plugins[w.active]) return null;
    const read = w.texts[w.active];
    if (!read) return null;
    const buffer = w.buffers[w.active];
    return read.ok && buffer !== undefined ? { ...read, text: buffer } : read;
}

/** Every tab with unsaved edits — text or plugin — in tab order. */
export function dirtyPaths(w: Workbench): string[] {
    return w.tabs.filter((t) => (w.plugins[t] ? w.plugins[t]!.dirty : w.buffers[t] !== undefined));
}
