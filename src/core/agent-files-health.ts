/**
 * WHAT THE SYNC DID TO EACH WORKSPACE'S AGENT FILES, kept so Settings can say it (the owner: "workspace agents cannot be
 * left stranded"). A run is a list of steps (gitignore, protocol, routers, skills); each step reports every path it
 * writes or removes, and a step that throws is recorded and does not stop the steps after it. Config-sync results
 * (the four harness configs) are kept beside the run: their failures show until a good run clears them.
 *
 * Each record says WHEN and WHO: Genie's own sync at start (and when a workspace is added) or your Sync now in the
 * workspace's Settings. Without it, Genie start's record read as the result of a click (the owner, 2026-10-13: "I chose
 * one workspace but it updated all workspaces").
 */
import { fileNotWritten, type FileNotWritten } from './file-help.js';

export type SyncSource = 'start' | 'you';

/** The two parts Genie writes into a workspace: its instructions, and its harness configs. */
export type FilesPart = 'docs' | 'config';

/** Why Genie writes nothing into a workspace (Tynn #1231); `missing`: its folder is not there (Tynn #1490). */
export type FilesHold = 'missing' | 'untrusted' | 'unread' | 'no-hosting' | 'asleep';
export const FILES_HOLD_WORDS: Readonly<Record<FilesHold, string>> = {
    missing: 'Genie writes nothing here while this workspace’s folder is not there; it writes these files by itself once the folder is back, or once you show where it is now with Locate folder on the Dashboard.',
    untrusted: 'Genie writes nothing here because this workspace is not trusted; it writes these files as soon as you trust it. What would run then is listed at the top of this page.',
    unread: 'Genie wrote nothing here because it could not read whether this workspace is trusted; it tries again by itself.',
    'no-hosting': 'Genie wrote nothing here because its hosting did not start, so it cannot tell whether this workspace is trusted; it tries again by itself.',
    asleep: 'Genie writes nothing here while it is hibernated.',
};

/** One that was not written: why, and since #1779 where and what to do. */
export interface FailedStep extends FileNotWritten { readonly step: string }

export interface AgentFilesReport {
    readonly workspacePath: string;
    /** When the latest of the docs run and the config sync happened. */
    readonly at: number;
    /** Who started that latest one: Genie at start, or you. */
    readonly source: SyncSource;
    /** Workspace-relative paths the last run wrote or removed. */
    readonly changed: readonly string[];
    readonly failed: ReadonlyArray<FailedStep>;
    /** Files the last config sync wrote and could not make the person's only: no failure, agents have their tools. Absent = none. */
    readonly notPrivate?: readonly string[];
    /** Genie writes nothing here now, and why; the time and the source are those of the last try. Absent = it may write. */
    readonly held?: FilesHold;
}

export interface AgentFilesStep {
    readonly step: string;
    run(touched: (path: string) => void): Promise<void>;
}

export class AgentFilesHealth {
    readonly #runs = new Map<string, { at: number; source: SyncSource; changed: string[]; failed: FailedStep[] }>();
    readonly #config = new Map<string, { at: number; source: SyncSource; failed: FailedStep[]; notPrivate: readonly string[] }>();

    /** Per workspace, per part of the sync (its instructions, its harness configs): why it was not written. */
    readonly #holds = new Map<string, Map<FilesPart, { why: FilesHold; at: number; source: SyncSource }>>();

    /** `onChange`: a record was made. */
    constructor(private readonly onChange: () => void = () => {}) {}

    async run(workspacePath: string, steps: readonly AgentFilesStep[], now = Date.now(), source: SyncSource = 'start'): Promise<AgentFilesReport> {
        const changed: string[] = [];
        const failed: FailedStep[] = [];
        const prefix = `${workspacePath.replace(/[\\/]+$/, '')}/`;
        const touched = (path: string) => {
            const p = path.replace(/\\/g, '/');
            const rel = p.startsWith(prefix.replace(/\\/g, '/')) ? p.slice(prefix.length) : p;
            if (!changed.includes(rel)) changed.push(rel);
        };
        for (const s of steps) {
            try { await s.run(touched); } catch (error) { failed.push({ step: s.step, ...fileNotWritten(`${workspacePath} ${s.step}`, error) }); }
        }
        this.#runs.set(workspacePath, { at: now, source, changed, failed });
        this.onChange();
        return this.#report(workspacePath)!;
    }

    config(workspacePath: string, results: ReadonlyArray<{ label: string; ok: boolean; error?: string; path?: string; todo?: string; notPrivate?: string }>, now = Date.now(), source: SyncSource = 'start'): void {
        this.#config.set(workspacePath, { at: now, source, failed: results.filter((r) => !r.ok).map((r) => ({ step: r.label, error: r.error ?? 'failed', ...(r.path === undefined ? {} : { path: r.path }), ...(r.todo === undefined ? {} : { todo: r.todo }) })), notPrivate: results.flatMap((r) => r.notPrivate ?? []) });
        this.onChange();
    }

    /** One part was not written, and why; `null` = it may be written now. */
    hold(workspacePath: string, part: FilesPart, why: FilesHold | null, now = Date.now(), source: SyncSource = 'start'): void {
        const parts = this.#holds.get(workspacePath) ?? new Map<FilesPart, { why: FilesHold; at: number; source: SyncSource }>();
        if (why === null) {
            if (!parts.delete(part)) return;
            if (parts.size === 0) this.#holds.delete(workspacePath);
        } else {
            parts.set(part, { why, at: now, source });
            this.#holds.set(workspacePath, parts);
        }
        this.onChange();
    }

    /** Why Genie writes nothing here now, from its last try; `null` = nothing is held. */
    holds(workspacePath: string): FilesHold | null { return this.#lastHold(workspacePath)?.why ?? null; }

    /** The parts held now, from each one's last try. */
    heldParts(workspacePath: string): FilesPart[] { return [...(this.#holds.get(workspacePath)?.keys() ?? [])]; }

    #lastHold(workspacePath: string): { why: FilesHold; at: number; source: SyncSource } | null {
        return [...(this.#holds.get(workspacePath)?.values() ?? [])].reduce<{ why: FilesHold; at: number; source: SyncSource } | null>((last, h) => (last === null || h.at >= last.at ? h : last), null);
    }

    list(): AgentFilesReport[] {
        return [...new Set([...this.#runs.keys(), ...this.#config.keys(), ...this.#holds.keys()])].map((w) => this.#report(w)!);
    }

    #report(workspacePath: string): AgentFilesReport | null {
        const held = this.#lastHold(workspacePath);
        if (held) return { workspacePath, at: held.at, source: held.source, changed: [], failed: [], held: held.why };
        const run = this.#runs.get(workspacePath);
        const config = this.#config.get(workspacePath);
        if (!run && !config) return null;
        // The latest of the two says when, and who.
        const latest = !config || (run && run.at > config.at) ? run! : config;
        // Both write `.gitignore`: one file, said once.
        const failed = run?.failed ?? [], said = new Set(failed.map((f) => agentFilesStepName(f.step)));
        return { workspacePath, at: latest.at, source: latest.source, changed: run?.changed ?? [], failed: [...failed, ...(config?.failed ?? []).filter((f) => !said.has(f.step))],
            ...(config && config.notPrivate.length > 0 ? { notPrivate: config.notPrivate } : {}) };
    }
}

/** The one line Settings shows for a workspace. */
export function agentFilesLine(r: AgentFilesReport): string {
    if (r.failed.length > 0) return `failed: ${r.failed.map((f) => `${f.step}: ${f.error}`).join('; ')}`;
    if (r.changed.length === 0) return 'current';
    const shown = r.changed.slice(0, 3).join(', ');
    return r.changed.length > 3 ? `upgraded: ${shown} (+${r.changed.length - 3} more)` : `upgraded: ${shown}`;
}

/** What a workspace's Settings say of files that could not be made private (`notPrivate`, one at least). */
export function agentFilesNote(files: readonly string[]): string {
    const one = files.length === 1, names = one ? files[0] : `${files.slice(0, -1).join(', ')} and ${files.at(-1)}`;
    return `Genie could not make ${names} private, so other accounts on this computer may be able to read ${one ? 'it' : 'them'}, with the key to Genie that is in ${one ? 'it' : 'them'}.`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STEP_FILES: Readonly<Record<string, string>> = { gitignore: '.gitignore', dirty: '.ai/_dirty', protocol: '.agents/_genie', routers: 'AGENTS.md, CLAUDE.md and RULES.md', skills: 'Genie’s skills' };
/** What a step writes, as the page names it; a harness config is already named by its label. */
export const agentFilesStepName = (step: string): string => STEP_FILES[step] ?? step;

/** When, and who: `at Genie start · 11:54`, `by you · 12:55` (local time); with the day when it was not `now`'s. */
export function agentFilesWhen(r: AgentFilesReport, now = r.at): string {
    const d = new Date(r.at);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const day = d.toDateString() === new Date(now).toDateString() ? '' : `, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
    return `${r.source === 'you' ? 'by you' : 'at Genie start'} · ${hhmm}${day}`;
}
