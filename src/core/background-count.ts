import { agentShells, type AgentShell } from './agent-shells.js';
import { limitedHelpers } from './cut-work.js';
import type { StreamEvent } from './stream-event.js';
import type { TimedEvent } from './stream-view.js';

/**
 * WHAT AN AGENT STILL HAS RUNNING IN THE BACKGROUND, KEPT (the owner, 2026-10-21: an agent doing work "shows as idle").
 * Its turn has ended, but the background shells and tasks it started are running — the Shells tab's count
 * (core/agent-shells.ts: running, not Claude Code's own). That count reads the whole ledger, so it is KEPT and read
 * again only when a row that can change it arrives: a task notice (a task's start or end, or the full live set), a turn's end, or a new
 * provider process (`run`, which leaves nothing running). Any other row — every tool call, every chunk — costs nothing.
 */
export function touchesBackground(e: StreamEvent): boolean {
    return e.kind === 'run' || (e.kind === 'notice' && ((e.task !== undefined && e.task.event !== 'progress') || e.tasks !== undefined));
}

/** Each thing that runs, or may: a command the provider never reported on counts as running, unless its call failed (Tynn #1428). */
export function mayStillRun(rows: readonly TimedEvent[]): AgentShell['kind'][] {
    const { running, unreported } = agentShells(rows);
    const live = running.filter((s) => !s.ambient).map((s) => s.kind);
    if (unreported.length === 0) return live;
    const failed = new Set(rows.flatMap(({ event: e }) => (e.kind === 'tool' && e.status === 'failed' ? [e.toolCallId] : [])));
    return [...live, ...unreported.filter((s) => !failed.has(s.key)).map((s) => s.kind)];
}

export class BackgroundCount {
    #stale = true;
    #count = 0;
    #scans = 0;
    #kindsStale = true;
    #kinds: readonly AgentShell['kind'][] = [];
    #limitedStale = true;
    #limited = false;

    /** A row arrived or was replaced: its event (and, for a replacement, the one it held). */
    changed(e: StreamEvent): void {
        // What the agent waited for ends with its turn (core/agent-shells.ts).
        const changes = touchesBackground(e) || e.kind === 'finished' || e.kind === 'stopped';
        if (changes) this.#stale = true;
        if (changes) this.#limitedStale = true;
        if (e.kind !== 'tool' && !changes) return;
        this.#kindsStale = true;
    }

    /** {@link mayStillRun}, read again when a tool call or a task changed it. */
    kinds(rows: readonly TimedEvent[]): readonly AgentShell['kind'][] {
        if (this.#kindsStale) { this.#kinds = mayStillRun(rows); this.#kindsStale = false; }
        return this.#kinds;
    }

    /** Whether the account's limit ended a helper that nobody has dealt with (Tynn #1542). */
    limited(rows: readonly TimedEvent[]): boolean {
        if (this.#limitedStale) { this.#limited = limitedHelpers(rows).size > 0; this.#limitedStale = false; }
        return this.#limited;
    }

    /** The count, read again from `rows` only if something that can change it arrived. */
    count(rows: readonly TimedEvent[]): number {
        if (this.#stale) {
            this.#count = agentShells(rows).count;
            this.#stale = false;
            this.#scans += 1;
        }
        return this.#count;
    }

    /** How many times the ledger was read (the test's count). */
    get scans(): number {
        return this.#scans;
    }
}
