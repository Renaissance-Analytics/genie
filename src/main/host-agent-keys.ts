import type { McpServer } from '@particle-academy/prism-acp';
import type { AgentRecord } from '../core/identity.js';
import type { RenewTynnKeyAnswer, TynnKeyState } from '../core/tynn-key-state.js';
import type { SyncBinding, SyncFile } from './agent-sync-queue.js';
import { agentTynnPrep, type AgentTynnPrepOptions, type TakeOverKey } from './agent-tynn-prep.js';
import type { AgentSecrets } from './tynn-agent-identities.js';

/**
 * AN AGENT'S TYNN KEY IS THE HOST'S (the owner's decision 3, genie#1457: "this should not happen at all. fix it, don't bandaid it"). The host
 * holds the account and the keychain, so it mints a key the first time, asks after it at each start, and hands it to the provider,
 * with a window open or not. What it could not hand out, it says why, in the agent's chat.
 */
export interface HostAgentKeysOptions {
    readonly vaultFile: string;
    readonly keychain: AgentSecrets;
    readonly tynn: AgentTynnPrepOptions['tynn'];
    readonly workspaces: AgentTynnPrepOptions['workspaces'];
    readonly ready?: AgentTynnPrepOptions['ready'];
    readonly settled?: () => Promise<void>;
    /** The lock a workspace's config is written under (workspace-config-sync.ts). */
    readonly withConfig?: <T>(path: string, run: () => Promise<T>) => Promise<T>;
    /** An agent was prepared: whoever keeps asking for Tynn looks again. */
    readonly onPrepared?: () => void;
    /** A Take Over asked for an agent's key and may have mounted the agent: its settings can now go to Tynn (Tynn #1005). */
    readonly onTakeOverAsked?: AgentTynnPrepOptions['onTakeOverAsked'];
    /** This machine's agents, by id: a Tynn agent one of them registered is never mounted by another (Tynn #1016). */
    readonly whereabouts?: AgentTynnPrepOptions['whereabouts'];
    readonly readAgainFor?: AgentTynnPrepOptions['readAgainFor'];
    /** An agent as it is now, for a mount that is finished later (Tynn #1016). */
    readonly current?: AgentTynnPrepOptions['current'];
    readonly onSettled?: AgentTynnPrepOptions['onSettled'];
    readonly log?: AgentTynnPrepOptions['log'];
    /** A mounted agent takes the settings Tynn holds for it, before its first session gets its servers (Tynn #1016). */
    readonly onAdopted?: AgentTynnPrepOptions['onAdopted'];
    /** How long a Take Over waits for Tynn. Absent = {@link TAKE_OVER_KEY_MS}. */
    readonly takeOverWaitMs?: number;
    /** The wait that all sessions' starts share (Tynn #1277). */
    readonly starts?: AgentTynnPrepOptions['starts'];
    /** Where the mounts that have no key yet are kept (Tynn #1275). */
    readonly unfinished?: SyncFile;
    /** What is the matter with an agent's key here changed (Tynn #1289). */
    readonly onKeyState?: AgentTynnPrepOptions['onKeyState'];
}
/** A click does not wait longer than this for Tynn: the TUI opens with the key the agent already has, or without one and the name denied. */
const TAKE_OVER_KEY_MS = 20_000;

export interface HostAgentKeysResult {
    readonly servers: readonly McpServer[];
    readonly note: string | null;
}
export type HostAgentKeys = ((agent: AgentRecord, cwd: string, signal?: AbortSignal) => Promise<HostAgentKeysResult>) & {
    /** The agent's own Tynn server for a Take Over (Tynn #1230), or why there is none. What its session goes by, its note and its restarts, is left alone. */
    takeOver(agent: AgentRecord): Promise<TakeOverKey>;
    /** The mount's Tynn half, for a click (Tynn #1016): what is still missing, in words, or null. Starts nothing. */
    mount(agent: AgentRecord): Promise<string | null>;
    /** What an agent is missing of Tynn here, in words, or null. */
    missing(agentId: string): string | null;
    /** These agents leave this computer: their keys here are owed to Tynn, and taken back once `done` says they are off the list. */
    leave(agentIds: readonly string[]): Promise<{ readonly done: () => void }>;
    /** Which Tynn agent an agent here is, and which agents this vault says are one (Tynn #1275). */
    placeOf(agent: AgentRecord): Promise<SyncBinding | null>;
    whoIs(projectId: string, remoteId: string): Promise<string[]>;
    /** It was restored in Tynn: it asks for its key again. */
    restored(agent: AgentRecord): Promise<void>;
    /** The mounts that were unfinished when Genie last ended are owed again. */
    owedFromBefore(): Promise<void>;
    /** Has it a key here, for anyone? What the question before it leaves says (Tynn #1016). */
    hasKey(agentId: string): Promise<boolean>;
    recovery(options?: { readonly secretsMoved?: boolean }): Promise<string[]>;
    waiting(): boolean;
    /** The keys the keychain lost: their ids on record, and forgetting them so each agent's next start mints one (P7.3). */
    readonly lostKeys: { ids(): Promise<string[]>; forget(): Promise<number> };
    /** The Tynn agents its settings are sent to, one for each person; null = not now (Tynn #1005). */
    bindings(agent: AgentRecord): Promise<readonly SyncBinding[] | null>;
    /** What it is for, as its workspace says it. */
    purposeOf(agent: AgentRecord): Promise<string | null>;
    /** What is the matter with this agent's Tynn key here; null = nothing known to be (Tynn #1289). */
    keyState(agentId: string): TynnKeyState | null;
    /** The person's click on its page: one new key for them on this machine. `revokeUnused`: the button that says it revokes the unused one first. */
    renew(agent: AgentRecord, revokeUnused?: boolean): Promise<RenewTynnKeyAnswer>;
};

export function hostAgentKeys(options: HostAgentKeysOptions): HostAgentKeys {
    const prep = agentTynnPrep({
        vaultFile: options.vaultFile,
        secrets: options.keychain,
        tynn: options.tynn,
        workspaces: options.workspaces,
        ...(options.withConfig ? { withConfig: options.withConfig } : {}),
        ...(options.ready ? { ready: options.ready } : {}),
        ...(options.settled ? { settled: options.settled } : {}),
        ...(options.whereabouts ? { whereabouts: options.whereabouts } : {}),
        ...(options.readAgainFor ? { readAgainFor: options.readAgainFor } : {}),
        ...(options.current ? { current: options.current } : {}),
        ...(options.onSettled ? { onSettled: options.onSettled } : {}),
        ...(options.log ? { log: options.log } : {}),
        ...(options.unfinished ? { unfinished: options.unfinished } : {}),
        ...(options.starts ? { starts: options.starts } : {}),
        ...(options.onAdopted ? { onAdopted: options.onAdopted } : {}),
        ...(options.onTakeOverAsked ? { onTakeOverAsked: options.onTakeOverAsked } : {}),
        ...(options.onKeyState ? { onKeyState: options.onKeyState } : {}),
    });
    const read = async (agent: AgentRecord, _cwd: string, signal: AbortSignal = new AbortController().signal): Promise<HostAgentKeysResult> => {
        const servers = await prep.prepare(agent, signal);
        options.onPrepared?.();
        return { servers, note: prep.note(agent.id) };
    };
    const takeOver = (agent: AgentRecord): Promise<TakeOverKey> => prep.takeOver(agent, options.takeOverWaitMs ?? TAKE_OVER_KEY_MS);
    const mount = async (agent: AgentRecord): Promise<string | null> => { try { return await prep.mount(agent); } finally { options.onPrepared?.(); } };
    // An agent mounted by it has its settings to send, as after a Take Over's asking.
    const recovery = async (asked?: { readonly secretsMoved?: boolean }): Promise<string[]> => { try { return await prep.recovery(asked); } finally { options.onTakeOverAsked?.(); } };
    return Object.assign(read, { takeOver, mount, missing: prep.missing, leave: prep.leave, hasKey: prep.hasKey, placeOf: prep.placeOf, whoIs: prep.whoIs, restored: prep.restored, owedFromBefore: prep.owedFromBefore, recovery, waiting: prep.waiting, lostKeys: prep.lostKeys, bindings: prep.bindings, purposeOf: prep.purposeOf, keyState: prep.keyState, renew: prep.renew });
}
