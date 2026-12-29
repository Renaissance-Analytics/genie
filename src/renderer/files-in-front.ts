import type { PrefsStorage } from '../core/files-panel-prefs.js';

/**
 * WHICH FILES WERE OPEN WHEN THE WINDOW CRASHED (Tynn #1488). A crashed page is loaded again (main/renderer-recovery.ts) at the
 * address it had, with the tabs it had, so a file that ended the page would end it again. Every file a panel shows is written down
 * here, before its text is drawn, and crossed out by a page that goes the ordinary way (`pagehide`); a crash crosses nothing out.
 * What the next page finds is held: it is not opened until the person says so, or closes its tab.
 *
 * It is kept in this window's `sessionStorage`: it outlives the page, and not Genie.
 */
const KEY = 'genie.files.in-front';
type Place = readonly [workspaceId: string, path: string];
const placeOf = (v: unknown): v is Place => Array.isArray(v) && v.length === 2 && v.every((s) => typeof s === 'string');
const same = (a: Place, b: Place): boolean => a[0] === b[0] && a[1] === b[1];

export class FilesInFront {
    readonly #storage: PrefsStorage | null;
    readonly #shown = new Map<string, Place>();
    #held: readonly Place[] = [];

    constructor(storage: PrefsStorage | null) {
        this.#storage = storage;
        try {
            const kept = JSON.parse(storage?.getItem(KEY) ?? 'null') as { held?: unknown; shown?: unknown } | null;
            for (const list of [kept?.held, kept?.shown]) if (Array.isArray(list)) for (const p of list) if (placeOf(p) && !this.held(p[0], p[1])) this.#held = [...this.#held, p];
        } catch { /* nothing to go by: nothing is held */ }
    }

    held(workspaceId: string, path: string): boolean { return this.#held.some((p) => same(p, [workspaceId, path])); }

    /** What the panel `slot` shows now; null: nothing of its own. */
    show(slot: string, workspaceId: string, path: string | null): void {
        const now = this.#shown.get(slot), next: Place | null = path === null ? null : [workspaceId, path];
        if (next === null ? now === undefined : now !== undefined && same(now, next)) return;
        if (next === null) this.#shown.delete(slot); else this.#shown.set(slot, next);
        this.#keep();
    }

    /** The person opens it again, or closed its tab. */
    release(workspaceId: string, path: string): void {
        if (!this.held(workspaceId, path)) return;
        this.#held = this.#held.filter((p) => !same(p, [workspaceId, path]));
        this.#keep();
    }

    /** This page ends the ordinary way. What is held stays held. */
    goodbye(): void { this.#shown.clear(); this.#keep(); }

    #keep(): void {
        try { this.#storage?.setItem(KEY, JSON.stringify({ held: this.#held, shown: [...this.#shown.values()] })); } catch { /* full or refused: the next page opens it as it always did */ }
    }
}

let here: FilesInFront | null = null;
/** This page's own. */
export function filesInFront(): FilesInFront {
    if (here) return here;
    let storage: PrefsStorage | null = null;
    try { storage = typeof window === 'undefined' ? null : window.sessionStorage; } catch { /* none here */ }
    const mine = here = new FilesInFront(storage);
    if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { mine.goodbye(); });
    return mine;
}
