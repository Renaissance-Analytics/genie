import { useSyncExternalStore } from 'react';
import type { NotHanded, ShelfAnswer, ShelfTaken, UnsavedPlace } from '../core/unsaved-shelf.js';
import type { AskedOfWindow, SavedInWindow, UnsavedFile } from '../core/unsaved-files.js';

/**
 * WHERE A FILE PANEL KEEPS WHAT IS TYPED IN IT AND NOT SAVED (Tynn #1360): on this device, whichever machine the files are on
 * (core/unsaved-shelf.ts has the rules, kept-files-device.ts the place). The panels of a window show one machine at a time;
 * `filesOf` says which.
 */
export interface UnsavedFilesPort {
    /** Both answer before they return: a panel draws with what it took, and a window that closes has no time to wait. */
    take(at: UnsavedPlace, panel: string, which: { readonly only?: string | undefined; readonly without?: readonly string[] | undefined }): ShelfTaken;
    leave(at: UnsavedPlace, panel: string, files: readonly UnsavedFile[]): void;
    put(at: UnsavedPlace, panel: string, files: readonly UnsavedFile[], gone: readonly string[]): Promise<ShelfAnswer>;
    /** The files with unsaved edits on a machine, or in one workspace of it. */
    unsaved(machine: string, workspaceId?: string): Promise<readonly string[]>;
    letGo(machine: string, workspaceId?: string): Promise<void>;
    /** A panel elsewhere let go of something the panel in this window is to show. */
    onFree(listener: (at: UnsavedPlace) => void): () => void;
    notHanded?(at: UnsavedPlace, panel: string, files: Readonly<Record<string, NotHanded>>): void;
    onAsked?(answer: (what: AskedOfWindow) => Promise<SavedInWindow | true>): () => void;
}

let port: UnsavedFilesPort | null = null;
let machine = '';
const listeners = new Set<() => void>();
/** Each panel on screen, asked to hand over what it has not yet. */
const panels = new Set<() => Promise<void>>();

export function keepFilesWith(device: UnsavedFilesPort | null): void { port = device; device?.onAsked?.(async () => 'not-here'); }
export const keptFiles = (): UnsavedFilesPort | null => port;

/** The files this window shows are this machine's now, by its address ('' = its own). */
export function filesOf(which: string, _files: unknown = null): void {
    if (which === machine) return;
    machine = which;
    for (const listener of [...listeners]) listener();
}
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useFilesMachine = (): string => useSyncExternalStore(subscribe, () => machine, () => machine);

export function panelOnScreen(handOver: () => Promise<void>): () => void {
    panels.add(handOver);
    return () => { panels.delete(handOver); };
}

/** What would be lost with a workspace, or with a machine: up to the last key typed in this window. */
export async function unsavedIn(which: string, workspaceId?: string): Promise<readonly string[]> {
    if (port === null) return [];
    await Promise.all([...panels].map((handOver) => handOver()));
    return port.unsaved(which, workspaceId);
}

/** The person said yes to losing it. */
export function letFilesGo(which: string, workspaceId?: string): void {
    port?.letGo(which, workspaceId).catch((error: unknown) => { console.error('[genie] edits that were given up are still kept:', error); });
}

export function newPanelId(): string { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`; }
