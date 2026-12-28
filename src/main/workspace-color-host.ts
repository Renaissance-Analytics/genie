import { assignWorkspaceColors, colorWrite, manifestColor, type ColorWrite } from '../core/workspace-color.js';
import { nestGoverned } from '../core/rail-view.js';
import type { ChangeProjectJson } from './project-json.js';

/**
 * WORKSPACE COLOURS IN MAIN (genie#1300) — the half over `core/workspace-color.ts`.
 *
 * The colour lives in the workspace's project.json (`appearance.color`), and nowhere else: there is no side file, so an
 * agent reads the colour a person sees, and an agent that sets it is what Genie shows after its next pass.
 *
 * - `ensure` reads every workspace's project.json and gives each one without a colour a palette colour (in the rail's order, so
 *   neighbours differ). A Genie window's pass has it written there, by genie-host (`assign`; Tynn #1370); genie-host's own pass only
 *   shows it. A workspace Genie may not write (no project.json, a newer schema) still gets a colour on screen, held in memory —
 *   never written anywhere else.
 * - `keep` is that write, in genie-host: a workspace that has a colour by now keeps the one it has.
 * - `set` is the workspace's Settings: the chosen colour, written the same way.
 * - `colorOf` answers synchronously from what the last pass read, for the registry's snapshot.
 */

export interface WorkspaceColorFs {
    /** The file's text, or `null` when it does not exist. */
    readText(path: string): Promise<string | null>;
}

export interface WorkspaceColorsOptions {
    readonly mayReadFolder?: (path: string) => boolean;
    readonly fs: WorkspaceColorFs;
    /** Something a window shows changed: the registry re-emits its snapshot. */
    readonly onChanged: () => void;
    readonly log?: (line: string) => void;
    /** Changes a project.json, in the one process that does: genie-host's (project-json.ts). Absent: `set` and `keep` refuse. */
    readonly change?: ChangeProjectJson;
    /**
     * Has the palette colour a pass gave a workspace without one written: a Genie window asks genie-host (`keep`), and is told the
     * colour the file has now. Absent (genie-host's own pass, Tynn #956): it is shown from memory, and nothing is written, so a host
     * with no window open changes no project.json that nobody asked it to.
     */
    readonly assign?: (workspace: { readonly id: string; readonly path: string }, color: string) => Promise<Kept>;
}

type Result = { ok: true } | { ok: false; reason: string };
/** The colour project.json has, or why none was written. */
export type Kept = { ok: true; color: string } | { ok: false; reason: string };
const NOT_HERE = { ok: false as const, reason: 'Genie’s host writes project.json, not this window' };

/** A file in the workspace folder: `/` works on every platform, and keeps the path the one the caller gave. */
const inFolder = (workspacePath: string, name: string): string => `${workspacePath.replace(/[\\/]+$/, '')}/${name}`;
const manifestPath = (workspacePath: string): string => inFolder(workspacePath, 'project.json');

function parsed(text: string | null): unknown {
    if (text === null) return null;
    try { return JSON.parse(text); } catch { return null; }
}

export class WorkspaceColors {
    readonly #mayReadFolder: (path: string) => boolean;
    readonly #fs: WorkspaceColorFs;
    readonly #onChanged: () => void;
    readonly #log: (line: string) => void;
    readonly #change: ChangeProjectJson | undefined;
    readonly #assign: WorkspaceColorsOptions['assign'];
    /** Why a workspace's colour was not written, as the log said it last. */
    readonly #said = new Map<string, string>();
    /** What each workspace path shows: its project.json's colour, else the one assigned in memory. */
    readonly #colors = new Map<string, string>();
    /** One pass at a time; a call during one runs once more after it, with the latest list. */
    #running: Promise<void> | null = null;
    #again: readonly { id: string; path: string }[] | null = null;

    constructor(options: WorkspaceColorsOptions) {
        this.#mayReadFolder = options.mayReadFolder ?? (() => true);
        this.#fs = options.fs;
        this.#onChanged = options.onChanged;
        this.#log = options.log ?? (() => {});
        this.#change = options.change;
        this.#assign = options.assign;
    }

    colorOf(path: string): string | null {
        return this.#colors.get(path) ?? null;
    }

    ensure(workspaces: readonly { id: string; path: string }[]): Promise<void> {
        if (this.#running) {
            this.#again = workspaces;
            return this.#running;
        }
        this.#running = (async () => {
            try {
                let list: readonly { id: string; path: string }[] | null = workspaces;
                while (list) {
                    this.#again = null;
                    await this.#pass(list);
                    list = this.#again;
                }
            } finally {
                this.#running = null;
            }
        })();
        return this.#running;
    }

    async #pass(workspaces: readonly { id: string; path: string }[]): Promise<void> {
        workspaces = workspaces.filter((w) => this.#mayReadFolder(w.path));
        const texts = await Promise.all(workspaces.map((w) => this.#fs.readText(manifestPath(w.path)).catch(() => null)));
        const own = texts.map((t) => manifestColor(parsed(t)));
        const assigned = assignWorkspaceColors(workspaces.map((w, i) => ({ id: w.id, color: own[i] ?? null })));
        let changed = false;
        for (let i = 0; i < workspaces.length; i++) {
            const w = workspaces[i]!;
            if (!this.#mayReadFolder(w.path)) continue;
            let color = assigned[w.id]!;
            // Asked only where the file as this pass read it can take one: none, not JSON or a newer schema is left alone.
            if (own[i] === null && this.#assign && colorWrite(texts[i] ?? null, color).ok) {
                const kept = await this.#assign(w, color).catch((error: unknown): Kept => ({ ok: false, reason: error instanceof Error ? error.message : String(error) }));
                if (!this.#mayReadFolder(w.path)) continue;
                if (kept.ok) {
                    color = kept.color;
                    this.#said.delete(w.path);
                    this.#log(`[workspace-color] ${w.id}: ${color} is in project.json`);
                } else if (this.#said.get(w.path) !== kept.reason) {
                    this.#said.set(w.path, kept.reason);
                    this.#log(`[workspace-color] ${w.id}: ${color} is shown, not saved: ${kept.reason}`);
                }
            } else if (own[i] !== null) {
                color = own[i]!;
            }
            if (this.#colors.get(w.path) !== color) {
                this.#colors.set(w.path, color);
                changed = true;
            }
        }
        if (changed) this.#onChanged();
    }

    /** A palette colour a window's pass gave this workspace, written unless its project.json has one by now. */
    async keep(path: string, color: string): Promise<Kept> {
        const kept = await this.#write(path, (text) => (manifestColor(parsed(text)) === null ? colorWrite(text, color) : { ok: true, text: text!, changed: false, backup: null }));
        if (kept.ok && this.#colors.get(path) !== kept.color) {
            this.#colors.set(path, kept.color);
            this.#onChanged();
        }
        return kept;
    }

    async #write(path: string, make: (text: string | null) => ColorWrite): Promise<Kept> {
        if (!this.#change) return NOT_HERE;
        // Asked again at the write itself: it may have been put to sleep meanwhile.
        const write = await this.#change(path, (text): ColorWrite => (this.#mayReadFolder(path) ? make(text) : { ok: false, reason: 'workspace is hibernated; redock it first' }));
        return write.ok ? { ok: true, color: manifestColor(parsed(write.text))! } : write;
    }

    async set(path: string, color: string): Promise<Result> {
        if (!this.#mayReadFolder(path)) return { ok: false, reason: 'workspace is hibernated; redock it first' };
        const kept = await this.#write(path, (text) => colorWrite(text, color));
        if (!kept.ok) return { ok: false, reason: `The colour was not saved: ${kept.reason}` };
        const now = kept.color;
        if (this.#colors.get(path) !== now) {
            this.#colors.set(path, now);
            this.#onChanged();
        }
        return { ok: true };
    }
}

/** What a colour pass follows: a registry's snapshots (main's Registry, genie-host's phoneRegistry). */
export interface ColoredRegistry<W extends ColoredWorkspace = ColoredWorkspace> {
    subscribe(listener: (snapshot: { readonly workspaces?: readonly W[] | null | undefined }) => void): unknown;
    snapshot(): { readonly workspaces?: readonly W[] | null | undefined };
}
export type ColoredWorkspace = { readonly id: string; readonly path: string; readonly color?: string | null | undefined; readonly governedBy?: string | null | undefined };

/**
 * FOLLOW A REGISTRY WITH COLOUR PASSES (Tynn #956): on a snapshot with a workspace still uncoloured (or at most every 5 s),
 * one pass in the rail's order (governed workspaces under their governor) so neighbours differ, then `after` with the
 * workspaces it saw. main and genie-host both follow theirs with this, so they assign the same colours: since Tynn #898
 * step 2d-4b this machine's Dashboard is genie-host's, and its WorkspaceColors had never run a pass.
 */
export function followWorkspaceColors<W extends ColoredWorkspace>(registry: ColoredRegistry<W>, colors: WorkspaceColors, options: { readonly after?: (current: readonly W[]) => unknown; readonly log?: (line: string) => void } = {}): void {
    let passAt = 0;
    let queued = false;
    registry.subscribe((snapshot) => {
        const ws = snapshot.workspaces;
        if (!ws || queued) return;
        if (ws.every((w) => w.color) && Date.now() - passAt < 5_000) return;
        queued = true;
        setTimeout(() => {
            queued = false;
            passAt = Date.now();
            const current = registry.snapshot().workspaces ?? [];
            const order = nestGoverned(current, (id) => current.find((w) => w.id === id)?.governedBy ?? null);
            void colors.ensure(order.map((w) => ({ id: w.id, path: w.path })))
                .catch((error: unknown) => options.log?.(`workspace colours: ${error instanceof Error ? error.message : String(error)}`))
                .then(() => options.after?.(current));
        }, 0);
    });
}
