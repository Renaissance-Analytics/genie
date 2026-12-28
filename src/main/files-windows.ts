import type { FilesWaiting, UnsavedFile } from '../core/unsaved-files.js';

/**
 * THE POPPED-OUT PANELS' WINDOWS (§4.3), tracked in main. One per workspace: popping out a panel
 * that is already out re-opens its route (the window layer focuses the existing window) and changes
 * nothing here; a window closing — by the user or by "bring it back" — returns the panel. Every
 * change is pushed to the renderers as the whole list, so a dock can draw the bar or the panel from
 * one fact and never guess.
 *
 * What was typed and not saved (Tynn #1312): text a panel leaves waits here, in memory, for the next panel on that workspace.
 * A document that cannot go along keeps its window open until the person saves or discards it.
 */

export interface FilesWindowsDeps {
    openWindow(route: string): void;
    closeWindow(route: string): void;
}

export class FilesWindows {
    readonly #deps: FilesWindowsDeps;
    readonly #open = new Set<string>();
    readonly #listeners = new Set<(list: readonly string[]) => void>();
    readonly #left = new Map<string, readonly UnsavedFile[]>();
    readonly #held = new Map<string, readonly string[]>();
    readonly #asked = new Set<string>();
    readonly #waitingListeners = new Set<(list: readonly FilesWaiting[]) => void>();

    constructor(deps: FilesWindowsDeps) {
        this.#deps = deps;
    }

    static route(workspaceId: string): string {
        return `genie://files/${workspaceId}`;
    }

    popOut(workspaceId: string): void {
        const had = this.#open.has(workspaceId);
        this.#deps.openWindow(FilesWindows.route(workspaceId));
        if (had) return;
        this.#open.add(workspaceId);
        this.#emit();
    }

    /** Asks the window layer to close that route; the panel returns when the window's close event arrives. */
    bringBack(workspaceId: string): void {
        if (!this.#open.has(workspaceId)) return;
        this.#deps.closeWindow(FilesWindows.route(workspaceId));
    }

    windowClosed(workspaceId: string): void {
        this.hold(workspaceId, []);
        if (!this.#open.delete(workspaceId)) return;
        this.#emit();
    }

    list(): readonly string[] {
        return [...this.#open];
    }

    onChange(listener: (list: readonly string[]) => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    /** A panel goes, and leaves this. The same file left twice is as it was left last. */
    leave(workspaceId: string, files: readonly UnsavedFile[]): void {
        if (files.length === 0) return;
        const kept = (this.#left.get(workspaceId) ?? []).filter((was) => !files.some((f) => f.path === was.path));
        this.#left.set(workspaceId, [...kept, ...files]);
    }

    /** A panel is there, and has it from now on. */
    take(workspaceId: string): readonly UnsavedFile[] {
        const files = this.#left.get(workspaceId) ?? [];
        this.#left.delete(workspaceId);
        return files;
    }

    /** The documents in that workspace's window that would be lost with it. */
    hold(workspaceId: string, paths: readonly string[]): void {
        if (paths.length === 0) { this.#held.delete(workspaceId); this.stay(workspaceId); return; }
        this.#held.set(workspaceId, paths);
        if (this.#asked.has(workspaceId)) this.#emitWaiting();
    }

    /** Whether that window may close now. If not, it waits for the person's answer from here on. */
    mayClose(workspaceId: string): boolean {
        if (!this.#held.has(workspaceId)) return true;
        this.#asked.add(workspaceId);
        this.#emitWaiting();
        return false;
    }

    /** The person answered, or keeps editing: nothing waits any more. */
    stay(workspaceId: string): void {
        if (this.#asked.delete(workspaceId)) this.#emitWaiting();
    }

    waiting(): readonly FilesWaiting[] {
        return [...this.#asked].map((workspaceId) => ({ workspaceId, paths: this.#held.get(workspaceId) ?? [] }));
    }

    onWaiting(listener: (list: readonly FilesWaiting[]) => void): () => void {
        this.#waitingListeners.add(listener);
        return () => { this.#waitingListeners.delete(listener); };
    }

    #emitWaiting(): void {
        const list = this.waiting();
        for (const l of this.#waitingListeners) l(list);
    }

    #emit(): void {
        const list = this.list();
        for (const l of this.#listeners) l(list);
    }
}
