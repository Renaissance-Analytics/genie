import { useSyncExternalStore } from 'react';
import type { LeftOver, NotHanded, ShelfAnswer, ShelfTaken, TakeWhich, UnsavedPlace } from '../core/unsaved-shelf.js';
import type { AskedOfWindow, SavedInWindow, UnsavedFile } from '../core/unsaved-files.js';
import type { GenieBridge, GenieSnapshot } from './bridge.js';

/**
 * WHERE A FILE PANEL KEEPS WHAT IS TYPED IN IT AND NOT SAVED (Tynn #1360): on this device, whichever machine the files are on
 * (core/unsaved-shelf.ts has the rules, kept-files-device.ts the place). The panels of a window show one machine at a time;
 * `filesOf` says which.
 */
export interface UnsavedFilesPort {
    /** Both answer before they return: a panel draws with what it took, and a window that closes has no time to wait. */
    take(at: UnsavedPlace, panel: string, which: TakeWhich): ShelfTaken;
    leave(at: UnsavedPlace, panel: string, files: readonly UnsavedFile[]): void;
    put(at: UnsavedPlace, panel: string, files: readonly UnsavedFile[], gone: readonly string[]): Promise<ShelfAnswer>;
    /** The files with unsaved edits on a machine, or in one workspace of it. */
    unsaved(machine: string, workspaceId?: string): Promise<readonly string[]>;
    letGo(machine: string, workspaceId?: string): Promise<void>;
    /** All the workspaces of a machine (core/unsaved-shelf.ts `workspaces`). */
    workspaces?(machine: string, there: readonly string[]): void;
    /** The edits of workspaces that have been gone too long, on every machine (core/unsaved-shelf.ts `leftOver`); told each time they are others. */
    leftOver?(): Promise<readonly LeftOver[]>;
    onLeftOver?(listener: () => void): () => void;
    /** Removes these for good, by id, but none whose workspace is there again. How many went. */
    removeLeftOver?(ids: readonly string[]): Promise<number>;
    /** A panel elsewhere let go of something the panel in this window is to show. */
    onFree(listener: (at: UnsavedPlace) => void): () => void;
    /** What a panel has that it has not handed over, each time that changes. These three are Genie's own windows': a browser has nobody to ask before it closes. */
    notHanded?(at: UnsavedPlace, panel: string, files: Readonly<Record<string, NotHanded>>): void;
    /** Genie wants to close, and asks this window first. */
    onAsked?(answer: (what: AskedOfWindow) => Promise<SavedInWindow | true>): () => void;
    /** Whether the person lets an update close Genie, asked before it starts. */
    mayInstall?(): Promise<boolean>;
    /** It may, and nothing was installed: what the person gave up for it counts again. */
    notInstalled?(): void;
}

let port: UnsavedFilesPort | null = null;
let offAsked: (() => void) | undefined;
let machine = '';
/** The files of that machine, for an edit that no panel shows any more. */
let there: Pick<GenieBridge['files'], 'write' | 'writeBytes'> | null = null;
const listeners = new Set<() => void>();
export interface PanelOnScreen {
    /** Hands over what it has not yet. */
    handOver(): Promise<void>;
    /** Saves a file of its own, or `null` when it has no unsaved edits of that one. */
    save?(at: UnsavedPlace, path: string): Promise<SavedInWindow> | null;
}
const panels = new Set<PanelOnScreen>();

export function keepFilesWith(device: UnsavedFilesPort | null): void {
    offAsked?.();
    listed = '';
    port = device;
    offAsked = device?.onAsked?.(answerAsked);
}
/** The list that was said last. */
let listed = '';
/** A machine's list as this window reads it, which must be all of it: with a workspace missing, that one's edits would go in time. */
export function workspacesIn(which: string, { workspaces, hibernatedWorkspaces }: Pick<GenieSnapshot, 'workspaces' | 'hibernatedWorkspaces'>): void {
    if (workspaces === null) return;
    const there = [...new Set([...workspaces, ...(hibernatedWorkspaces ?? [])].map((w) => w.id))].sort(), now = JSON.stringify([which, there]);
    if (now === listed) return;
    listed = now;
    port?.workspaces?.(which, there);
}
export const keptFiles = (): UnsavedFilesPort | null => port;

/** The files this window shows are this machine's now, by its address ('' = its own). */
export function filesOf(which: string, files: typeof there = null): void {
    there = files;
    if (which === machine) return;
    machine = which;
    for (const listener of [...listeners]) listener();
}
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useFilesMachine = (): string => useSyncExternalStore(subscribe, () => machine, () => machine);

export function panelOnScreen(panel: PanelOnScreen): () => void {
    panels.add(panel);
    return () => { panels.delete(panel); };
}

const handOverAll = async (): Promise<void> => { await Promise.all([...panels].map((panel) => panel.handOver())); };

async function answerAsked(asked: AskedOfWindow): Promise<SavedInWindow | true> {
    if (asked.what === 'hand-over') { await handOverAll(); return true; }
    const { at, path, file } = asked;
    for (const panel of panels) { const saving = panel.save?.(at, path); if (saving) return saving; }
    if (file === null || at.machine !== machine || there === null) return 'not-here';
    if (file.editor !== undefined && !there.writeBytes) return 'not-here';
    // Over the read it was typed on, as its panel would: a file that changed since is not written over.
    const saved = file.editor === undefined ? await there.write(at.workspaceId, path, file.text, file.read.sha) : await there.writeBytes!(at.workspaceId, file.editor, path, file.text, file.read.sha);
    return saved.ok ? 'saved' : { why: saved.conflict ? CHANGED : saved.reason };
}
export const CHANGED = 'it changed on disk since you opened it.';

/** What would be lost with a workspace, or with a machine: up to the last key typed in this window. */
export async function unsavedIn(which: string, workspaceId?: string): Promise<readonly string[]> {
    if (port === null) return [];
    await handOverAll();
    return port.unsaved(which, workspaceId);
}

/** The person said yes to losing it. */
export function letFilesGo(which: string, workspaceId?: string): void {
    port?.letGo(which, workspaceId).catch((error: unknown) => { console.error('[genie] edits that were given up are still kept:', error); });
}

export function newPanelId(): string { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`; }
