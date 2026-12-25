import { asAgentId } from './identity.js';

/**
 * IS AN AGENT STILL ON THIS COMPUTER, when part of Genie's own list of agents cannot be read (Tynn #1315)? What a damaged row
 * still says is used first: it is only in doubt where the row could really be that agent.
 */
export interface DamagedRow {
    /** What it still says, each only when it is there to be read. */
    readonly id?: string;
    readonly name?: string;
    readonly folder?: string;
    readonly workspaceId?: string;
    /** What is wrong with it, for the log. */
    readonly fault: string;
}
/** The agent that is looked for: its name, and the Tynn project it belongs to. */
export interface LookedFor { readonly id: string; readonly name: string; readonly projectId: string }
export type Doubt =
    /** The list as it is now was not read. */
    | { readonly why: 'list'; readonly fault: string }
    /** One row of it cannot be read and could be that agent. `sure`: it has that agent's id. */
    | { readonly why: 'entry'; readonly sure: boolean; readonly workspace: string | null; readonly fault: string };

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined);
/** What a row that does not parse still says. */
export function damagedRow(row: unknown, fault: string): DamagedRow {
    const r = typeof row === 'object' && row !== null ? row as Record<string, unknown> : {};
    const id = text(r.id), name = text(r.name), workspaceId = text(r.workspaceId);
    const folder = /^\.agents[/\u005c]([^/\u005c]+)[/\u005c]/.exec(text(r.instructions) ?? '')?.[1];
    return { fault, ...(id ? { id } : {}), ...(name ? { name } : {}), ...(folder ? { folder } : {}), ...(workspaceId ? { workspaceId } : {}) };
}

/** `projectOf`: the Tynn project a workspace here is linked to; undefined when that cannot be said. */
export function couldBe(row: DamagedRow, agent: LookedFor, projectOf: (workspaceId: string) => string | undefined): boolean {
    // An id is one agent's for good. One that is damaged itself says nothing.
    if (row.id !== undefined && asAgentId(row.id) !== null) return row.id === agent.id;
    const name = row.name ?? row.folder;
    if (name !== undefined && name.trim().toLowerCase() !== agent.name.trim().toLowerCase()) return false;
    const project = row.workspaceId === undefined ? undefined : projectOf(row.workspaceId);
    return project === undefined || project === agent.projectId;
}
