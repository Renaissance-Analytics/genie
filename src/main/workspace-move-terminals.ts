import { reopenTerminalsPlan, retargetTerminalTabs, type HeldTerminal } from '../core/workspace-move.js';
import type { Terminal, TerminalOptions } from './terminal-host.js';

/**
 * MOVE WORKSPACE: THE TERMINALS COME BACK (Tynn #1140, issue #827; the owner asked that everything keeps working after a
 * move). The move hibernates the workspace for the copy, and the hibernation closes its terminals. Before it does, each one
 * is HELD here (where it was opened and how, and the folder its shell last reported); after the switch, or a rollback, the
 * wake REOPENS each (core/workspace-move.ts reopenTerminalsPlan says where and as what) and every designed tab cell that
 * showed an old terminal is pointed at its reopened one (the workspace's `workspace_tabs` setting), so it is where it was.
 *
 * New ids, never the old ones: an old pty's exit can still arrive after the move, and under its old id it would close the
 * reopened terminal.
 */

export interface MoveTerminalPorts {
    list(): readonly Terminal[];
    /** Open one (genie-host: the terminal host's openReady); rejects in words (its limit). */
    open(options: TerminalOptions): Promise<{ readonly id: string }>;
    /** The environment a reopened terminal gets, as a new one of its kind would: a person's shell, or an agent's. */
    envFor(workspaceId: string, personal: boolean): Readonly<Record<string, string>>;
    readonly tabs: { read(workspaceId: string): string | null; write(workspaceId: string, raw: string): Promise<void> };
}

/** What the hibernation is about to close in this workspace (a throwaway terminal is never in the list, so never held). */
export function holdTerminals(ports: Pick<MoveTerminalPorts, 'list'>, workspaceId: string): HeldTerminal[] {
    return ports.list().filter((t) => t.workspaceId === workspaceId).map((t) => ({ id: t.id, cwd: t.cwd ?? null, spec: t.spec ?? null }));
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Reopen what was held, in the folder carried from `from` to `to` (equal after a rollback); the notes a person reads. */
export async function reopenHeldTerminals(
    ports: MoveTerminalPorts,
    workspaceId: string,
    held: readonly HeldTerminal[],
    where: { readonly from: string; readonly to: string; readonly caseInsensitive: boolean; readonly log?: (line: string) => void },
): Promise<string[]> {
    const plan = reopenTerminalsPlan(held, where.from, where.to, where.caseInsensitive);
    const notes = [...plan.notes];
    const ids = new Map<string, string>();
    for (const r of plan.reopen) {
        const before = held.find((t) => t.id === r.from);
        const was = before?.cwd ?? before?.spec?.cwd ?? where.from;
        try {
            const env = ports.envFor(workspaceId, r.personal);
            const opened = await ports.open({ workspaceId, cwd: r.cwd, ...(r.personal ? { personal: true } : {}), ...(Object.keys(env).length > 0 ? { env } : {}) });
            ids.set(r.from, opened.id);
            try { where.log?.(`terminal ${r.from} reopened as ${opened.id} in ${r.cwd} (it was in ${was})`); } catch { /* a log never stops it */ }
        } catch (error) {
            notes.push(`A terminal that was in ${was} could not be reopened: ${reasonOf(error)}.`);
        }
    }
    if (ids.size > 0) {
        const raw = ports.tabs.read(workspaceId);
        const next = raw === null ? null : retargetTerminalTabs(raw, ids);
        if (next !== null) {
            try { await ports.tabs.write(workspaceId, next); } catch (error) { notes.push(`The reopened terminals are open, but your tabs could not be pointed at them: ${reasonOf(error)}.`); }
        }
    }
    return notes;
}
