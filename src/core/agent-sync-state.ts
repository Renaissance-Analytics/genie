import type { AgentPermissions, AgentRecord } from './identity.js';

/**
 * HOW AN AGENT'S SETTINGS STAND WITH TYNN (Tynn #1005), for the one small mark on its page and the lines under it.
 */
export const SYNC_KEYS = ['provider', 'model', 'instructions', 'permissions', 'mode', 'auto_approve', 'access_scope', 'skills_off', 'mcp_off', 'issue_watch', 'purpose'] as const;
export type SyncKey = (typeof SYNC_KEYS)[number];

export type AgentSyncState =
    /** Tynn has what this machine has. */
    | 'synced'
    /** A change is kept here and goes when Tynn can be asked. */
    | 'waiting'
    /** Somebody else changed the same setting: both values are shown. */
    | 'clash'
    /** A setting stays here: it holds a key or a folder of this computer, or Tynn refuses it. */
    | 'refused'
    /** The signed-in person may not change this project's agents, or has no such project: Tynn answers both alike. */
    | 'not-allowed'
    | 'archived'
    /** Tynn has no such agent (any more). */
    | 'gone'
    /** The change was made under another Tynn account. */
    | 'other-account'
    /** Genie's own list could not be read. */
    | 'unreadable';

/** One setting two people chose differently. `applied`: Tynn's narrower one is already in force here. */
export interface SyncLine { readonly key: SyncKey; readonly label: string; readonly here: string; readonly tynn: string; readonly applied?: true; /** Tynn has none, and this machine must have one: only `mine` can be chosen. */ readonly tynnEmpty?: true }
export interface SyncRefused { readonly key: SyncKey; readonly label: string; readonly why: string }
export interface AgentSyncView {
    readonly state: AgentSyncState; readonly lines?: readonly SyncLine[]; readonly refused?: readonly SyncRefused[];
    /** Changes of other people that let it do more here, one entry for each person (Tynn #1277). */
    readonly waits?: readonly { readonly by: string | null; readonly at: string | null; readonly words: string; readonly token: string }[];
    /** What Tynn has and this machine cannot use, each a sentence. */
    readonly stays?: readonly string[];
    /** Something changed elsewhere goes on at its next session, or once it is free. */
    readonly comes?: true;
}
export const NEVER_EMPTY = 'It cannot be empty here.';
export type SyncChoice = 'mine' | 'tynn';
/** What the person says of somebody else's change that waits. */
export type WaitChoice = 'allow' | 'keep';
export type SyncAnswer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Settings as an agent's record has them, to put here. `null` takes a model, or an IssueWatch choice, off. */
export interface SyncedHere {
    readonly provider?: string; readonly model?: string | null; readonly permissions?: AgentPermissions; readonly mode?: AgentRecord['mode'];
    readonly autoApprove?: boolean; readonly accessScope?: AgentRecord['accessScope']; readonly skillsOff?: readonly string[]; readonly mcpOff?: readonly string[];
    readonly issueWatch?: AgentRecord['issueWatch'] | null; readonly purpose?: string;
}

/** The mark's few words (none where all is well), the whole of it, on hover and for a screen reader, and what the person can do where nothing under the bar says it. */
const WORDS: Record<AgentSyncState, readonly [string, string, string?]> = {
    synced: ['', 'Tynn has this agent’s settings.'],
    waiting: ['Waiting for Tynn', 'A change made here is kept, and goes to Tynn by itself.'],
    clash: ['Differs from Tynn', 'Somebody else changed the same setting. Say below whose is used.'],
    refused: ['Something stays here', 'A setting is not sent to Tynn. It is named below.'],
    'not-allowed': ['Not changed in Tynn', 'Tynn has no such project for the account signed in here, or that account may not change its agents. The change is kept here.', 'Sign in to Tynn with an account that may change them, or ask whoever runs the project.'],
    archived: ['Archived in Tynn', 'This agent is archived in Tynn, so its settings stay here until it is restored there.'],
    gone: ['Not in Tynn', 'Tynn has no such agent, or not for the person signed in here. Its settings stay here.', 'Sign in to Tynn with the account that has it. If it was deleted there, there is nothing to do.'],
    'other-account': ['Other Tynn account', 'A change was made here under another Tynn account, and is kept.', 'Sign in to Tynn with that account to send the change.'],
    unreadable: ['List unreadable', 'Genie cannot read its list of changes, so nothing is sent to Tynn.'],
};
/** The mark for what arrives, beside a state that says nothing itself: a field of its own, so a window from before it draws the state. */
export const COMES: readonly [string, string] = ['New at next start', 'A setting was changed elsewhere. It is used from this agent’s next session.'];
export const ASKS: readonly [string, string] = ['May do more', 'Somebody else let this agent do more. Say below whether it may on this computer.'];
export const syncWords = (state: AgentSyncState): { readonly short: string; readonly long: string; readonly todo: string | null } => {
    const [short, long, todo] = WORDS[state];
    return { short, long: todo === undefined ? long : `${long} ${todo}`, todo: todo ?? null };
};
