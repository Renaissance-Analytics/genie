import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { McpServer } from '@particle-academy/prism-acp';
import { agentConfigsOf } from '../core/agent-config.js';
import type { AgentRecord } from '../core/identity.js';
import type { Doubt, LookedFor } from '../core/agent-whereabouts.js';
import { tynnProjectIdOf } from '../core/issue-watch.js';
import { OS_WORKSPACE } from '../core/os-agent.js';
import { isNoTynn, type NoTynn } from '../core/take-over-tynn.js';
import type { SyncBinding } from './agent-sync-queue.js';
import { McpPreparationError } from './mcp-preparation-error.js';
import type { WiderSettings } from '../core/shared-agent-settings.js';
import type { TynnConflict } from '../core/tynn-conflict.js';
import type { RenewTynnKeyAnswer, TynnKeyState } from '../core/tynn-key-state.js';
import type { AgentSecrets, TynnAgentSettings } from './tynn-agent-identities.js';
import { tynnAgentTokens, tynnUnavailableNote, type TynnAgentToken, type TynnFailure, type TynnSessionPort } from './tynn-agent-token.js';
import { nodeTynnConfigFs, reconcileLegacyTynnConfig } from './tynn-config-cleanup.js';

/** What a Take Over is given (Tynn #1230): the agent's own server, or why there is none; `null` when its workspace is not linked to Tynn. */
export interface TakeOverKey { readonly server: McpServer | null; readonly why: NoTynn | null }

/**
 * PREPARING AN AGENT'S TYNN SERVER: its own key, minted the first time, asked after at each start, held in the keychain. genie-host does
 * this (host-agent-keys.ts), with or without a window; a window running its own engine, because the host could not start, does it through
 * compose. One piece of code either way, and never both for one vault.
 *
 * OFF GRID (genie#1234, the owner 2026-10-26: "Genie must work off grid"). An agent whose credential could not be prepared starts WITHOUT the
 * `tynn` server and is told why, and a sign-in brings the server back. It never starts on a shared workspace credential.
 *
 * WHAT THE WORKSPACE'S OWN FILES HOLD STOPS NO AGENT AND CHANGES NOTHING HERE (Tynn #1230): Claude Code takes one whole entry of a
 * name, Genie's, and Codex is given Genie's under a name no file of its has (codex-server-names.ts).
 */
export interface AgentTynnPrepOptions {
    readonly vaultFile: string;
    readonly secrets: AgentSecrets;
    readonly tynn: () => (TynnSessionPort & { unreachableThrough?(): string | null }) | null | undefined;
    readonly workspaces: () => readonly { readonly id: string; readonly path: string; readonly asleep?: boolean | undefined }[] | undefined;
    /** Cleanup and normal config sync share one writer in a process. Absent = none here to share with. */
    readonly withConfig?: <T>(path: string, run: () => Promise<T>) => Promise<T>;
    /** What must finish before a key is read: the account opening, or a window's one-time move. */
    readonly ready?: () => Promise<unknown>;
    /**
     * A workspace this does not know, or knows as asleep, may be one a write in flight is about to change: a window's add goes over the same
     * socket as its start, and the host runs its calls concurrently. Waits for those writes, so an ordinary click is never refused.
     */
    readonly settled?: () => Promise<void>;
    /** Is this one of this machine's agents, or why Genie cannot tell? A Tynn agent another local agent has is never mounted by a second (Tynn #1016, #1315). */
    readonly whereabouts?: (agent: LookedFor) => boolean | Doubt;
    /** Before that is asked at a start: the list is read again if it was not read whole, or does not have this agent. */
    readonly readAgainFor?: (id: string) => Promise<void>;
    readonly log?: (line: string) => void;
    /**
     * MOUNTED (Tynn #1016): the agent was bound to Tynn's shared agent of its name; these are the settings Tynn holds for it.
     * `kept`: those that would let it do more here than it may, which are not applied (Tynn #1274). Awaited BEFORE its servers are handed back, so its first session already runs under them.
     */
    readonly onAdopted?: (agent: AgentRecord, settings: TynnAgentSettings, kept: WiderSettings) => Promise<void>;
    /** A Take Over's asking is over, also when the person no longer waited for it: it may have mounted the agent (Tynn #1005). */
    readonly onTakeOverAsked?: () => void;
    /** What is the matter with an agent's key here changed: its page is told (Tynn #1289). */
    readonly onKeyState?: (agentId: string) => void;
}

const projectText = async (workspacePath: string): Promise<string | null> => {
    try {
        const file = join(workspacePath, 'project.json');
        const stat = await lstat(file);
        if (stat.isSymbolicLink() || !stat.isFile()) throw new Error();
        const text = await readFile(file, 'utf8');
        const data: unknown = JSON.parse(text);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
        return text;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new McpPreparationError('workspace');
    }
};

const tynnServer = (mcp: { readonly url: string; readonly token: string }): McpServer => ({ type: 'http', name: 'tynn', url: mcp.url, headers: [{ name: 'Authorization', value: `Bearer ${mcp.token}` }] });
/** Reading the key from the keychain, once the wait for Tynn is over. */
const HELD_KEY_MS = 5_000;
/** What it answers, or `null` once this long has gone by. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([work, new Promise<null>((done) => { timer = setTimeout(() => done(null), ms); })]); } finally { clearTimeout(timer); }
}

export function agentTynnPrep(options: AgentTynnPrepOptions) {
    const tokens = tynnAgentTokens({ file: options.vaultFile, secrets: options.secrets, ...(options.whereabouts ? { whereabouts: options.whereabouts } : {}), ...(options.log ? { log: options.log } : {}) });
    const withConfig = options.withConfig ?? (<T>(_path: string, run: () => Promise<T>) => run());
    /** What is the matter with an agent's own key here, as Tynn last said it (Tynn #1289): for its page and its chat. */
    const keys = new Map<string, TynnKeyState>();
    const keep = (id: string, state: TynnKeyState | null): void => {
        if ((keys.get(id) ?? null) === state) return;
        if (state) keys.set(id, state); else keys.delete(id);
        options.onKeyState?.(id);
    };
    /** Why an agent has no place in Tynn here (Tynn #1315): for its chat. */
    const conflicts = new Map<string, TynnConflict>();
    /** `null`: its workspace is not linked to Tynn. */
    const heard = (id: string, result: TynnAgentToken | null): void => {
        if (result?.status === 'failed' && result.conflict) conflicts.set(id, result.conflict); else conflicts.delete(id);
        keep(id, result?.status === 'failed' ? result.key ?? null : null);
    };
    /** What an agent's session goes by: its note, and whether a sign-in restarts it. */
    const book = (hears: typeof heard) => ({
        hears,
        without: new Map<string, TynnFailure>(),
        /** What each of them needs to ask again. */
        prepared: new Map<string, { agent: AgentRecord; path: string; text: string | null }>(),
        unverified: new Map<string, { agent: AgentRecord; path: string; text: string | null }>(),
        restart: new Set<string>(),
    });
    type Book = ReturnType<typeof book>;
    const sessions = book(heard);
    const { without, prepared, unverified, restart } = sessions;

    const note = (agentId: string): string | null => {
        const code = without.get(agentId);
        return code ? tynnUnavailableNote(code, code === 'offline' ? options.tynn()?.unreachableThrough?.() ?? null : null, keys.get(agentId), conflicts.get(agentId)) : null;
    };

    /** Signed out or unreachable: the failures a sign-in can cure. The rest need the person, and are not restarted in a loop. */
    const SIGN_IN_CURES: ReadonlySet<TynnFailure> = new Set<TynnFailure>(['refused', 'offline']);

    const ask = (held: { agent: AgentRecord; path: string; text: string | null }, tynn: TynnSessionPort | null, renew = false, revokeUnused = false) => tokens.ensure({
        workspacePath: held.path, agent: held.agent, tynn, renew, revokeUnused,
        fs: { read: async () => held.text, write: async () => { throw new Error('Private agent credentials never enter a workspace'); } },
    });

    /**
     * WHO SHOULD RESTART. Only an agent the host now holds a key for: a restart is not a way of finding out. The key is asked for HERE, so a Tynn
     * that answers /me and fails its agent endpoints restarts nobody, and the agent keeps running as it is until this can really help it. What
     * Tynn refuses outright stops being a wait. `secretsMoved`: an older Genie's keys have just reached the keychain, which may cure what could not
     * be found there.
     */
    const recovery = async (asked: { readonly secretsMoved?: boolean } = {}): Promise<string[]> => {
        const tynn = options.tynn() ?? null;
        const signedIn = tynn?.status().signedIn === true;
        const named = new Set<string>(signedIn ? restart : []);
        for (const [id, code] of [...without]) {
            if (!(signedIn && SIGN_IN_CURES.has(code)) && !(asked.secretsMoved && code === 'storage')) continue;
            const held = prepared.get(id);
            if (!held) continue;
            const result = await ask(held, tynn);
            heard(id, result);
            if (result.status === 'failed') without.set(id, result.code ?? 'refused');
            else if (result.status !== 'unlinked' && !result.unverified) named.add(id);
        }
        if (!signedIn) return [...named];
        // The keys handed out unverified are checked now; one Tynn refuses is taken away by a restart without it.
        for (const [id, held] of [...unverified]) {
            const result = await ask(held, tynn);
            if (result.status === 'failed') {
                if (result.code === 'offline') continue;
                heard(id, result);
                unverified.delete(id); restart.add(id); named.add(id);
            } else if (result.status === 'unlinked' || !result.unverified) unverified.delete(id);
        }
        return [...named];
    };

    const prepare = (agent: AgentRecord, signal: AbortSignal): Promise<readonly McpServer[]> => prepareIn(sessions, agent, signal);
    /**
     * FOR A TAKE OVER (Tynn #1230), beside the agent's session, whose own book it never touches. A person waits, so only for
     * `waitMs`; then the key the agent already has is used. The asking itself is never cut off: a session's start may be waiting
     * for the same answer, and a key Tynn is just making would be left unconfirmed.
     */
    const takeOver = async (agent: AgentRecord, waitMs: number): Promise<TakeOverKey> => {
        // Its page hears what is the matter with the key; only the session's own start may say that nothing is.
        const own = book((id, result) => { if (result?.status === 'failed' && result.key) keep(id, result.key); });
        const asked = prepareIn(own, agent, new AbortController().signal).then(
            ([server]): TakeOverKey => ({ server: server ?? null, why: server ? null : own.without.get(agent.id) ?? null }),
            (error: unknown): TakeOverKey => ({ server: null, why: error instanceof McpPreparationError && isNoTynn(error.code) ? error.code : 'failed' }),
        );
        void asked.then(() => options.onTakeOverAsked?.());
        return (await within(asked, waitMs)) ?? (await within(alreadyHeld(agent), HELD_KEY_MS)) ?? { server: null, why: 'offline' };
    };
    const alreadyHeld = async (agent: AgentRecord): Promise<TakeOverKey | null> => {
        const path = options.workspaces()?.find((w) => w.id === agent.workspaceId)?.path;
        const projectId = path === undefined ? null : tynnProjectIdOf(await projectText(path).catch(() => null));
        const key = projectId === null ? null : await tokens.held({ projectId, agent, tynn: options.tynn() ?? null });
        return key?.status === 'already' ? { server: tynnServer(key.mcp), why: null } : null;
    };
    /** Agents being prepared, for a session or a Take Over: one that mounts a shared agent has its key a moment before it has that agent's settings. */
    const preparing = new Map<string, number>();
    const prepareIn = async (of: Book, agent: AgentRecord, signal: AbortSignal): Promise<readonly McpServer[]> => {
        preparing.set(agent.id, (preparing.get(agent.id) ?? 0) + 1);
        try { return await prepareNow(of, agent, signal); }
        finally { const left = preparing.get(agent.id)! - 1; if (left > 0) preparing.set(agent.id, left); else preparing.delete(agent.id); }
    };
    const prepareNow = async ({ hears, without, prepared, unverified, restart }: Book, agent: AgentRecord, signal: AbortSignal): Promise<readonly McpServer[]> => {
        const checkStop = () => { if (signal.aborted) throw new McpPreparationError('cancelled'); };
        checkStop();
        if (agent.workspaceId === OS_WORKSPACE) return [];
        const known = () => options.workspaces()?.find((w) => w.id === agent.workspaceId);
        let workspace = known();
        if (!workspace || workspace.asleep) { await options.settled?.(); workspace = known(); checkStop(); }
        if (!workspace || workspace.asleep) throw new McpPreparationError('workspace');
        const here = workspace;
        const text = await projectText(here.path);
        await withConfig(here.path, () => reconcileLegacyTynnConfig({ workspacePath: here.path, fs: nodeTynnConfigFs(here.path) }));
        checkStop();
        const projectId = tynnProjectIdOf(text);
        if (projectId === null) { hears(agent.id, null); return []; }
        await options.ready?.();
        const ensure = (tynn: TynnSessionPort | null) => tokens.ensure({
            workspacePath: here.path, agent, signal, tynn,
            fs: { read: async () => text, write: async () => { throw new Error('Private agent credentials never enter a workspace'); } },
        });
        // Just added: the write that adds it, and the one before that took another off, are in the list before anything is read off it.
        if (options.whereabouts?.({ id: agent.id, name: agent.name, projectId }) !== true) { await options.settled?.(); checkStop(); }
        await options.readAgainFor?.(agent.id);
        checkStop();
        const asked = options.tynn() ?? null;
        const signedInThen = asked?.status().signedIn === true;
        let result = await ensure(asked);
        checkStop();
        // The account signed in WHILE this agent prepared (at launch it opens after the first agents start): its change
        // event has already gone by, so nothing would recover this agent later. Asked once more, now.
        const now = options.tynn() ?? null;
        if (result.status === 'failed' && result.code === 'refused' && now?.status().signedIn && (now !== asked || !signedInThen)) {
            result = await ensure(now);
            checkStop();
        }
        restart.delete(agent.id); unverified.delete(agent.id); hears(agent.id, result);
        // No credential: the agent starts WITHOUT the tynn server (genie#1234), never on a shared workspace credential.
        if (result.status === 'failed') { without.set(agent.id, result.code ?? 'refused'); prepared.set(agent.id, { agent, path: here.path, text }); return []; }
        if (result.status === 'unlinked') throw new McpPreparationError('workspace');
        const current = options.workspaces()?.find((w) => w.id === agent.workspaceId);
        if (!current || current.asleep || current.path !== here.path || tynnProjectIdOf(await projectText(here.path)) !== projectId) throw new McpPreparationError('workspace');
        checkStop();
        if (result.adopted && options.onAdopted) { await options.onAdopted(agent, result.adopted, result.kept ?? {}); checkStop(); }
        without.delete(agent.id);
        prepared.delete(agent.id);
        if (result.unverified) unverified.set(agent.id, { agent, path: here.path, text });
        return [tynnServer(result.mcp)];
    };

    /** Is an agent running without what Tynn answering would give it: no key for want of Tynn, or a key nobody has checked? */
    const waiting = (): boolean => unverified.size > 0 || [...without.values()].includes('offline');

    const linkedText = async (agent: AgentRecord): Promise<string | null> => {
        const workspace = options.workspaces()?.find((w) => w.id === agent.workspaceId);
        return agent.workspaceId === OS_WORKSPACE || !workspace || workspace.asleep ? null : projectText(workspace.path);
    };
    /** What this agent's settings are sent to (Tynn #1005): its Tynn agent in the project its workspace is linked to, for each person. null = not now. */
    const bindings = async (agent: AgentRecord): Promise<readonly SyncBinding[] | null> => {
        if (preparing.has(agent.id)) return null;
        const projectId = tynnProjectIdOf(await linkedText(agent));
        return projectId === null ? [] : (await tokens.bindings(agent.id)).filter((b) => b.projectId === projectId);
    };
    /** What the agent is for, as its workspace's project.json says it. */
    const purposeOf = async (agent: AgentRecord): Promise<string | null> => {
        const text = await linkedText(agent);
        return text === null ? null : agentConfigsOf(JSON.parse(text))[agent.name]?.purpose ?? null;
    };

    /**
     * "MAKE A NEW KEY" on the agent's page (Tynn #1289), the only way a key that no longer works is replaced: one for this
     * person on this machine. An agent that went without its tools is then named by `recovery`, so a running one gets them at
     * its next idle; one that is stopped, at its next start. `revokeUnused`: the button that says so revokes the unused key first.
     */
    const renew = async (agent: AgentRecord, revokeUnused = false): Promise<RenewTynnKeyAnswer> => {
        const workspace = options.workspaces()?.find((w) => w.id === agent.workspaceId);
        if (agent.workspaceId === OS_WORKSPACE || !workspace || workspace.asleep) return { ok: false, reason: 'This agent’s workspace is not open here.' };
        let text: string | null;
        try { text = await projectText(workspace.path); } catch { return { ok: false, reason: 'The workspace’s link to Tynn could not be read.' }; }
        await options.ready?.();
        const result = await ask({ agent, path: workspace.path, text }, options.tynn() ?? null, true, revokeUnused);
        if (result.status === 'unlinked') return { ok: false, reason: 'This workspace is not linked to Tynn.' };
        if (result.status === 'failed') { if (result.key) keep(agent.id, result.key); return { ok: false, reason: result.reason, ...(result.key ? { state: result.key } : {}) }; }
        const made = result.status === 'minted';
        if (made || without.has(agent.id)) restart.add(agent.id);
        without.delete(agent.id); prepared.delete(agent.id); unverified.delete(agent.id); keep(agent.id, null);
        return { ok: true, made };
    };
    const keyState = (agentId: string): TynnKeyState | null => keys.get(agentId) ?? null;

    return { prepare, takeOver, note, recovery, waiting, bindings, purposeOf, renew, keyState, legacyKeys: tokens.legacyKeys, lostKeys: tokens.lostKeys };
}
