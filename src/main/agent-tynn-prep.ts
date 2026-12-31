import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { McpServer } from '@particle-academy/prism-acp';
import { agentConfigsOf } from '../core/agent-config.js';
import type { AgentRecord } from '../core/identity.js';
import type { Doubt, LookedFor } from '../core/agent-whereabouts.js';
import { tynnProjectIdOf } from '../core/issue-watch.js';
import { OS_WORKSPACE } from '../core/os-agent.js';
import { isNoTynn, type NoTynn } from '../core/take-over-tynn.js';
import type { SyncBinding, SyncFile } from './agent-sync-queue.js';
import { startWait, type StartWait } from './start-wait.js';
import { McpPreparationError } from './mcp-preparation-error.js';
import type { WiderSettings } from '../core/shared-agent-settings.js';
import { tynnConflictWords, type TynnConflict } from '../core/tynn-conflict.js';
import { isApart } from '../core/tynn-apart.js';
import { tynnKeyWords, type RenewTynnKeyAnswer, type TynnKeyState } from '../core/tynn-key-state.js';
import type { AgentSecrets, TynnAgentSettings } from './tynn-agent-identities.js';
import { mountNote, tynnAgentTokens, tynnUnavailableNote, type TynnAgentToken, type TynnFailure, type TynnSessionPort } from './tynn-agent-token.js';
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
    /** The agent as it is now, for a mount that is finished later; null = no longer here (Tynn #1016). Absent = as it was. */
    readonly current?: (id: string) => AgentRecord | null;
    /** What was owed to Tynn was looked at after an unmount: some of it may wait for Tynn. */
    readonly onSettled?: () => void;
    /** How long a click waits for a mount. Absent = {@link MOUNT_WAIT_MS}. */
    readonly mountWaitMs?: number;
    /** The wait that all sessions' starts and Take Overs share (Tynn #1277, #1356). Absent = one of its own, no longer than `mountWaitMs`. */
    readonly starts?: StartWait;
    /**
     * MOUNTED (Tynn #1016): the agent was bound to Tynn's shared agent of its name; these are the settings Tynn holds for it.
     * `kept`: those that would let it do more here than it may, which are not applied (Tynn #1274). Awaited BEFORE its servers are handed back, so its first session already runs under them.
     */
    readonly onAdopted?: (agent: AgentRecord, settings: TynnAgentSettings, kept: WiderSettings) => Promise<void>;
    /** A Take Over's asking is over, also when the person no longer waited for it: it may have mounted the agent (Tynn #1005). */
    readonly onTakeOverAsked?: () => void;
    /**
     * WHERE THE UNFINISHED MOUNTS ARE KEPT (Tynn #1275): the agents a click mounted that have no key yet, so the next sign-in brings
     * it also after Genie was started again. Ids alone. Never an agent nobody mounted. Absent = remembered until Genie ends.
     */
    readonly unfinished?: SyncFile;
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
/** A Take Over of an agent that has no key here waits this long at least: its window gets no Tynn later, as a session does. */
const FIRST_KEY_MS = 2_000;
/** A click does not wait longer than this for Tynn to give an agent its first key; a session's start waits less (start-wait.ts). The key it then makes is kept. */
const MOUNT_WAIT_MS = 20_000;
const NO_ANSWER: Extract<TynnAgentToken, { status: 'failed' }> = { status: 'failed', code: 'offline', reason: 'Tynn did not answer in time.' };
/** Tynn's own no to the key an agent has here. */
const REFUSED: ReadonlySet<TynnKeyState> = new Set<TynnKeyState>(['revoked', 'suspended', 'archived']);
/** What an agent goes by: its workspace, as it was read. */
interface Held { readonly agent: AgentRecord; readonly path: string; readonly text: string | null }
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
        tell(id, true);
    };
    /** What each agent was last said to miss (`missing`), so whoever shows it hears of every change, also of one a sign-in made. */
    const told = new Map<string, string>();
    const tell = (id: string, changed = false): void => {
        const words = missing(id), before = told.get(id) ?? null;
        if (words === null) told.delete(id); else told.set(id, words);
        if (changed || words !== before) options.onKeyState?.(id);
    };
    /** Why an agent has no place in Tynn here (Tynn #1315): for its chat. */
    const conflicts = new Map<string, TynnConflict>();
    /** `null`: its workspace is not linked to Tynn. */
    const heard = (id: string, result: TynnAgentToken | null): void => {
        if (result?.status === 'failed' && result.conflict) conflicts.set(id, result.conflict); else conflicts.delete(id);
        keep(id, result?.status === 'failed' ? result.key ?? null : null);
        tell(id);
    };
    /** What an agent's session goes by: its note, and whether a sign-in restarts it. */
    const book = (hears: typeof heard) => ({
        hears,
        without: new Map<string, TynnFailure>(),
        /** What each of them needs to ask again. */
        prepared: new Map<string, { agent: AgentRecord; path: string; text: string | null }>(),
        unverified: new Map<string, { agent: AgentRecord; path: string; text: string | null }>(),
        /** For whom a new run brings a key, or takes a refused one away. */
        restart: new Map<string, { readonly held: Held; readonly who: string | null }>(),
    });
    type Book = ReturnType<typeof book>;
    const sessions = book(heard);
    const { without, prepared, unverified, restart } = sessions;

    const note = (agentId: string): string | null => {
        const code = without.get(agentId);
        return code ? tynnUnavailableNote(code, code === 'offline' ? options.tynn()?.unreachableThrough?.() ?? null : null, keys.get(agentId), conflicts.get(agentId)) : null;
    };

    /** Signed out or unreachable: the failures a sign-in can cure. The rest need the person, and are not restarted in a loop. */
    const signInCures = (code: TynnFailure): boolean => code === 'refused' || code === 'offline' || isApart(code);

    const about = (held: Held, tynn: TynnSessionPort | null) => ({
        workspacePath: held.path, agent: held.agent, tynn,
        fs: { read: async () => held.text, write: async () => { throw new Error('Private agent credentials never enter a workspace'); } },
    });
    const mounting = new Map<string, { readonly work: Promise<TynnAgentToken>; readonly signal?: AbortSignal | undefined }>();
    /** Agents being taken off this computer: nothing is asked for them any more. */
    const leaving = new Set<string>();
    /**
     * THE MOUNT (Tynn #1016), and the only place that lets Tynn register an agent or make its first key: a click's, a
     * start's of an agent whose mount is still owed, or a sign-in's are this one function, and at the same time one request.
     * The settings Tynn holds for a shared agent are its own before anybody has the key. `signal`: a start that is stopped ends
     * it, until the key is asked for.
     */
    const mountInTynn = (held: Held, tynn: TynnSessionPort | null, signal?: AbortSignal): Promise<TynnAgentToken> => {
        const id = held.agent.id;
        const running = mounting.get(id);
        // The start that began it was stopped: whoever still wants the key asks for it again.
        if (running) return running.work.then((result) => (result.status === 'failed' && running.signal?.aborted && !signal?.aborted ? mountInTynn(held, tynn, signal) : result));
        const work = (async (): Promise<TynnAgentToken> => {
            if (leaving.has(id) || options.current?.(id) === null) return { status: 'failed', code: 'refused', reason: 'This agent is no longer on this computer.' };
            const result = await tokens.ensure({ ...about(held, tynn), ...(signal ? { signal } : {}) });
            if ((result.status === 'minted' || result.status === 'already') && result.adopted) await options.onAdopted?.(held.agent, result.adopted, result.kept ?? {});
            return result;
        })().finally(() => { if (mounting.get(id)?.work === work) mounting.delete(id); });
        mounting.set(id, { work, signal });
        return work;
    };
    /** The key an agent has here; one that has none yet is mounted. `waitMs`: whoever asks goes on without it after that. */
    const keyOf = async (held: Held, tynn: TynnSessionPort | null, asked: { readonly signal?: AbortSignal; readonly waitMs?: number } = {}): Promise<TynnAgentToken> => {
        // One being mounted has its key a moment before it has its settings.
        if (!mounting.has(held.agent.id)) {
            const result = await tokens.checked({ ...about(held, tynn), ...(asked.signal ? { signal: asked.signal } : {}) });
            if (result.status !== 'failed' || !result.notMounted) return result;
            if (asked.signal?.aborted) throw new McpPreparationError('cancelled');
        }
        const mounted = mountInTynn(held, tynn, asked.signal);
        return asked.waitMs === undefined ? mounted : (await within(mounted, asked.waitMs)) ?? NO_ANSWER;
    };
    const waitMs = options.mountWaitMs ?? MOUNT_WAIT_MS;
    const starts = options.starts ?? startWait({ ms: options.mountWaitMs });
    /**
     * A SESSION'S START (Tynn #1277) waits for Tynn's word no longer than all starts do together. Then it uses the key the agent
     * already has, not checked, as when Tynn cannot be reached; one with none starts without its tools, and `recovery` brings them.
     */
    const keyForStart = async (held: Held, tynn: TynnSessionPort | null, signal: AbortSignal): Promise<TynnAgentToken> => {
        const refused = keys.get(held.agent.id);
        return standing(refused, tynn, await keyInTime(held, tynn, signal));
    };
    /** Nobody asked Tynn again, and it had refused this key: that stands until Tynn says otherwise. */
    const standing = (refused: TynnKeyState | undefined, tynn: TynnSessionPort | null, result: TynnAgentToken): TynnAgentToken => {
        const stands = (result.status === 'already' && result.unverified === true) || (result.status === 'failed' && result.code === 'offline' && !result.key);
        return stands && refused && REFUSED.has(refused) ? { ...NO_ANSWER, code: tynn?.status().signedIn === true ? 'offline' : 'refused', key: refused } : result;
    };
    const keyInTime = async (held: Held, tynn: TynnSessionPort | null, signal: AbortSignal): Promise<TynnAgentToken> => {
        const work = keyOf(held, tynn, { signal });
        // Signed out, nothing is asked of Tynn: only the keychain is.
        const said = await (tynn?.status().signedIn === true ? starts.within(work) : within(work, HELD_KEY_MS));
        if (said) return said;
        const projectId = tynnProjectIdOf(held.text);
        // One being mounted has its key a moment before it has its settings.
        if (projectId === null || mounting.has(held.agent.id)) return NO_ANSWER;
        return (await within(tokens.held({ projectId, agent: held.agent, tynn }), HELD_KEY_MS)) ?? NO_ANSWER;
    };
    /** As it is now: its settings may have changed since, and it may be gone. */
    const now = (held: Held): Held | null => {
        if (!options.current) return held;
        const agent = options.current(held.agent.id);
        return agent ? { ...held, agent } : null;
    };

    const keyState = (agentId: string): TynnKeyState | null => {
        const code = owing.get(agentId)?.code;
        return keys.get(agentId) ?? (code === undefined ? null : code === 'offline' ? 'no-answer' : isApart(code) ? code : options.tynn()?.status().signedIn === true ? null : 'signed-out');
    };
    /** What an agent on the list is missing of Tynn, in words, or null. */
    const missing = (agentId: string): string | null => {
        const state = keyState(agentId), of = conflicts.get(agentId);
        return state ? tynnKeyWords(state) : of ? tynnConflictWords(of) : null;
    };
    /** Mounted by a click, and still without a key that a sign-in (another person's too) or Tynn's answer would bring. */
    const owing = new Map<string, { readonly held: Held; readonly code: TynnFailure }>();
    const comesByItself = (result: TynnAgentToken): boolean => result.status === 'failed' && (!result.key || result.key === 'not-allowed') && signInCures(result.code ?? 'refused');
    const mounted = (held: Held, result: TynnAgentToken): void => {
        const id = held.agent.id;
        heard(id, result);
        if (result.status === 'failed' && comesByItself(result)) owing.set(id, { held, code: result.code ?? 'refused' });
        else { owing.delete(id); finished(id); }
        tell(id);
    };
    /** The same on disk, from the click until the key is there or will not come by itself. */
    const unfinished = new Set<string>();
    let kept: Promise<unknown> = Promise.resolve();
    /** Has the list of the last run been read? Until then it is not written over: those in it would be lost. */
    let known = false, unread = false;
    const keepUnfinished = (): Promise<unknown> => (kept = kept.then(async () => {
        if (!known) return;
        await options.unfinished?.write(JSON.stringify({ version: 1, agents: [...unfinished] }));
    }).catch((error: unknown) => { options.log?.(`the unfinished mounts could not be written down: ${error instanceof Error ? error.message : String(error)}`); }));
    const begun = async (id: string): Promise<void> => { if (options.unfinished && !unfinished.has(id)) { await resumed(); unfinished.add(id); await keepUnfinished(); } };
    const finished = (id: string): void => { if (unfinished.delete(id)) void keepUnfinished(); };
    let resuming: Promise<void> | null = null;
    /** Those of the last run of Genie, once. A list that cannot be read now is read the next time it is asked for. */
    const resumed = (): Promise<void> => (resuming ??= (async () => {
        const file = options.unfinished, text = await file?.read();
        if (!file || !text) { known = true; return; }
        let ids: unknown = null;
        try { ids = (JSON.parse(text) as { agents?: unknown }).agents; } catch { ids = null; }
        if (!Array.isArray(ids)) await file.setAside();
        else for (const id of ids) if (typeof id === 'string') unfinished.add(id);
        known = true;
    })().then(() => { if (unread) { unread = false; void keepUnfinished(); } }).catch((error: unknown) => { resuming = null; unread = true; options.log?.(`the unfinished mounts could not be read: ${error instanceof Error ? error.message : String(error)}`); }));
    /** Owed again, as they were before Genie ended: not an agent that is gone, nor yet one whose workspace is asleep or cannot be read. */
    const owedFromBefore = async (): Promise<void> => {
        await resumed();
        for (const id of [...unfinished]) {
            if (owing.has(id) || without.has(id) || mounting.has(id) || preparing.has(id)) continue;
            const agent = options.current?.(id) ?? null, path = agent && options.workspaces()?.find((w) => w.id === agent.workspaceId)?.path;
            if (!agent || !path) continue;
            const text = await linkedText(agent).catch(() => null);
            if (text === null || tynnProjectIdOf(text) === null || owing.has(id) || without.has(id)) continue;
            owing.set(id, { held: { agent, path, text }, code: 'refused' });
            tell(id);
        }
    };
    /**
     * A CLICK'S MOUNT: the agent is on this computer; this finds or registers it in Tynn and gets this person's key. Nothing is
     * started. Answers what is still missing, in words, or null.
     */
    const mount = async (agent: AgentRecord): Promise<string | null> => {
        const about: { held?: Held } = {};
        const work = (async (): Promise<TynnAgentToken | null> => {
            await options.settled?.();
            const text = await linkedText(agent);
            if (tynnProjectIdOf(text) === null) return null;
            const held = about.held = { agent, path: options.workspaces()!.find((w) => w.id === agent.workspaceId)!.path, text };
            await begun(agent.id);
            await options.ready?.();
            await options.readAgainFor?.(agent.id);
            return keyOf(held, options.tynn() ?? null);
        })();
        const nothing = Symbol('no answer');
        const timeout = new Promise<typeof nothing>((done) => { setTimeout(() => done(nothing), waitMs).unref?.(); });
        let result: TynnAgentToken | null | typeof nothing;
        // Not read is not "not linked": it is said, and the agent's start reads it again.
        try { result = await Promise.race([work, timeout]); } catch { return `The workspace’s link to Tynn could not be read, so ${agent.name} has no Tynn key yet. Genie looks again at its next start.`; }
        if (result === null) return null;
        const said = result === nothing ? NO_ANSWER : result;
        if (about.held) mounted(about.held, said);
        return said.status === 'failed' ? mountNote(agent.name, said, options.tynn()?.status().signedIn === true) : null;
    };

    /**
     * AGENTS TAKEN OFF THIS COMPUTER (Tynn #1016), once nothing of them runs and before they leave the list: their keys here are
     * owed to Tynn. Throws when that could not be written down; then nothing has changed. `done`: they are off the list.
     */
    const leave = async (ids: readonly string[]): Promise<{ readonly done: () => void }> => {
        for (const id of ids) leaving.add(id);
        const stay = () => { for (const id of ids) leaving.delete(id); };
        try {
            await Promise.allSettled(ids.flatMap((id) => mounting.get(id)?.work ?? []));
            await tokens.release(ids);
        } catch (error) { stay(); throw error; }
        for (const id of ids) { owing.delete(id); finished(id); without.delete(id); prepared.delete(id); unverified.delete(id); opened.delete(id); restart.delete(id); heard(id, null); }
        return { done: () => { stay(); void settleOwed().then(() => options.onSettled?.()); } };
    };
    /** Has this agent a key on this computer, for anyone (Tynn #1016)? */
    const hasKey = async (agentId: string): Promise<boolean> => (await tokens.bindings(agentId)).length > 0;
    /** Tynn was away when something owed was to be taken back: looked at again like an agent that waits. */
    let owedAway = false;
    let settling: Promise<void> = Promise.resolve();
    const settleOwed = (): Promise<void> => {
        const run = async (): Promise<void> => { owedAway = await tokens.settleOwed(options.tynn() ?? null); };
        settling = settling.then(run).catch((error: unknown) => { options.log?.(`a Tynn key could not be taken back yet: ${error instanceof Error ? error.message : String(error)}`); });
        return settling;
    };

    const signedInNow = (): string | null => { const tynn = options.tynn(); return tynn?.status().signedIn === true ? tynn.userId?.() ?? null : null; };

    /**
     * WHO SHOULD RESTART. Only an agent the host now holds a key for: a restart is not a way of finding out. The key is asked for HERE, so a Tynn
     * that answers /me and fails its agent endpoints restarts nobody, and the agent keeps running as it is until this can really help it. What
     * Tynn refuses outright stops being a wait. `secretsMoved`: an older Genie's keys have just reached the keychain, which may cure what could not
     * be found there.
     */
    const recovery = async (asked: { readonly secretsMoved?: boolean } = {}): Promise<string[]> => {
        const tynn = options.tynn() ?? null;
        const signedIn = tynn?.status().signedIn === true, account = accountOf(tynn);
        // Beside it: many agents take a while, and nobody's restart waits for that.
        if (account === null) seen = null; else if (seen !== account) void look();
        await owedFromBefore();
        const who = signedIn ? tynn?.userId?.() ?? null : null;
        const named = new Set<string>();
        if (signedIn) for (const [id, { held, who: whose }] of [...restart]) {
            if (whose === who) { named.add(id); continue; }
            // Another person signed in: for them it is an agent that went without, and is asked about below.
            restart.delete(id); without.set(id, 'refused'); prepared.set(id, held);
        }
        // Mounts that are still owed: nothing needs to run for them.
        if (signedIn) for (const [id, { held: was }] of [...owing]) {
            const held = now(was);
            if (held) mounted(held, await keyOf(held, tynn)); else { owing.delete(id); finished(id); }
        }
        for (const [id, code] of [...without]) {
            if (!(signedIn && signInCures(code)) && !(asked.secretsMoved && code === 'storage')) continue;
            const was = prepared.get(id), held = was ? now(was) : null;
            if (!held) continue;
            const result = await keyOf(held, tynn);
            heard(id, result);
            if (result.status === 'failed') without.set(id, result.code ?? 'refused');
            // Found, and nobody could check it: it waits for that now, no longer for the keychain, and the next sign-in asks again.
            else if (result.status !== 'unlinked' && result.unverified) { if (code === 'storage') without.set(id, signedIn ? 'offline' : 'refused'); }
            // Kept, with whose key it is: one that came from an older Genie is asked about only this once.
            else if (result.status !== 'unlinked') { restart.set(id, { held, who }); named.add(id); }
            if (!comesByItself(result)) finished(id);
        }
        await settleOwed();
        if (!signedIn) return [...named];
        // The sign-in ended, or became another person's, while Tynn was asked: that is no word on any key. Who signs in asks again.
        const same = (): boolean => tynn?.status().signedIn === true && (tynn.userId?.() ?? null) === who;
        // The keys handed out unverified are checked now; one Tynn refuses is taken away by a restart without it.
        for (const [id, held] of [...unverified]) {
            const result = await keyOf(held, tynn);
            if (!same()) break;
            if (result.status === 'failed') {
                if (result.code === 'offline' || isApart(result.code)) continue;
                heard(id, result);
                unverified.delete(id); restart.set(id, { held, who }); named.add(id);
            } else if (result.status === 'unlinked' || !result.unverified) unverified.delete(id);
        }
        // A Take Over is not restarted: the agent's page says what is the matter.
        for (const [id, held] of [...opened]) {
            const result = await keyOf(held, tynn);
            if (!same()) break;
            if (result.status === 'failed') {
                if (result.code === 'offline' || isApart(result.code)) continue;
                if (result.key) keep(id, result.key);
            } else if (result.status !== 'unlinked' && result.unverified) continue;
            opened.delete(id);
        }
        return [...named];
    };

    /** The keys on record here for whoever is signed in, or was last; for all while nobody is known. */
    const onRecord = () => {
        const tynn = options.tynn();
        return tokens.onRecord((tynn?.status().signedIn === true ? tynn.userId?.() : tynn?.savedUserId?.()) ?? null);
    };
    /** Who is signed in; null = nobody. One account can follow another with no signed-out moment in between. */
    const accountOf = (tynn: TynnSessionPort | null): string | null => (tynn?.status().signedIn === true ? tynn.userId?.() ?? '' : null);
    /** For whom every key here was looked at since they signed in; null = for nobody. `away`: Tynn did not answer, so it is asked again. */
    let seen: string | null = null, away = false;
    let looking: Promise<void> | null = null;
    /**
     * AFTER A SIGN-IN EVERY KEY HERE IS LOOKED AT (Tynn #1616), also those of agents that were not started: when this computer was
     * taken out of Tynn, all of them ended with it. It only reads. It registers nothing, makes no key, and restarts nobody.
     */
    const look = (): Promise<void> => (looking ??= (async () => { while (await lookOnce()); })()
        .catch((error: unknown) => { seen = null; away = true; options.log?.(`the agents' Tynn keys could not be looked at: ${error instanceof Error ? error.message : String(error)}`); }).finally(() => { looking = null; }));
    /** True: somebody signed in meanwhile, the same one or another, so all of them are looked at again. */
    const lookOnce = async (): Promise<boolean> => {
        const tynn = options.tynn() ?? null, account = accountOf(tynn);
        if (account === null) return false;
        seen = account; away = false;
        const changed = (): boolean => seen !== account || accountOf(tynn) !== account;
        for (const { agentId } of await onRecord()) {
            const agent = options.current?.(agentId), path = agent && options.workspaces()?.find((w) => w.id === agent.workspaceId)?.path;
            // One being mounted or prepared is asked about by that.
            if (!agent || !path || leaving.has(agentId) || mounting.has(agentId) || preparing.has(agentId)) continue;
            const text = await linkedText(agent).catch(() => null);
            if (text === null || tynnProjectIdOf(text) === null) continue;
            const result = await tokens.checked(about({ agent, path, text }, tynn));
            // Another sign-in, or no answer: what is not known is not said.
            if (changed()) break;
            if (result.status === 'already' ? result.unverified === true : result.status === 'failed' && (result.code === 'offline' || isApart(result.code))) { seen = null; away = true; return false; }
            if (result.status === 'failed') { if (result.key) keep(agentId, result.key); }
            else if (!without.has(agentId)) keep(agentId, null);
        }
        if (!changed()) return false;
        seen = null;
        return accountOf(tynn) !== null;
    };
    /** The look that is under way, if there is one. */
    const looked = (): Promise<void> => looking ?? Promise.resolve();

    const prepare = (agent: AgentRecord, signal: AbortSignal): Promise<readonly McpServer[]> => prepareIn(sessions, agent, signal);
    /**
     * FOR A TAKE OVER (Tynn #1230), beside the agent's session, whose own book it never touches. It shares the starts' wait
     * (Tynn #1356); then the key the agent already has is used, unless Tynn refused it, and is checked when Tynn answers.
     * One that has none gives Tynn a moment, also when the starts have used that wait: Tynn may answer again by now.
     * The asking itself is never cut off: a session's start may be waiting for the same answer, and a key Tynn is just making would
     * be left unconfirmed.
     */
    const takeOver = async (agent: AgentRecord): Promise<TakeOverKey> => {
        // Its page hears what is the matter with the key; only the session's own start may say that nothing is.
        let key: TynnKeyState | undefined;
        const own = book((id, result) => { key = result?.status === 'failed' ? result.key : undefined; if (key) keep(id, key); });
        const asked = prepareIn(own, agent, new AbortController().signal).then(
            ([server]): TakeOverKey => {
                const held = own.unverified.get(agent.id);
                if (held) opened.set(agent.id, held); else opened.delete(agent.id);
                return { server: server ?? null, why: server ? null : key === 'not-kept' ? key : key && REFUSED.has(key) ? 'inactive' : own.without.get(agent.id) ?? null };
            },
            (error: unknown): TakeOverKey => ({ server: null, why: error instanceof McpPreparationError && isNoTynn(error.code) ? error.code : 'failed' }),
        );
        void asked.then(() => options.onTakeOverAsked?.());
        const signedIn = options.tynn()?.status().signedIn === true;
        // Signed out, nothing is asked of Tynn: only the keychain is.
        const from = Date.now();
        return (await (signedIn ? starts.within(asked) : within(asked, HELD_KEY_MS))) ?? (await within(alreadyHeld(agent), HELD_KEY_MS))
            ?? (signedIn ? await within(asked, Math.max(0, FIRST_KEY_MS - (Date.now() - from))) : null) ?? { server: null, why: signedIn ? 'offline' : 'refused' };
    };
    /** Take Overs that opened on a key nobody has checked. */
    const opened = new Map<string, Held>();
    const alreadyHeld = async (agent: AgentRecord): Promise<TakeOverKey | null> => {
        const refused = keys.get(agent.id);
        if (refused && REFUSED.has(refused)) return { server: null, why: 'inactive' };
        // One being mounted has its key a moment before it has its settings.
        if (mounting.has(agent.id)) return null;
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
        if (leaving.has(agent.id)) throw new McpPreparationError('cancelled');
        const known = () => options.workspaces()?.find((w) => w.id === agent.workspaceId);
        let workspace = known();
        if (!workspace || workspace.asleep) { await options.settled?.(); workspace = known(); checkStop(); }
        if (!workspace || workspace.asleep) throw new McpPreparationError('workspace');
        const here = workspace;
        const text = await projectText(here.path);
        await withConfig(here.path, () => reconcileLegacyTynnConfig({ workspacePath: here.path, fs: nodeTynnConfigFs(here.path) }));
        checkStop();
        const projectId = tynnProjectIdOf(text);
        if (projectId === null) { owing.delete(agent.id); hears(agent.id, null); return []; }
        const session = without === sessions.without;
        const ready = options.ready?.();
        if (ready) await starts.within(ready);
        const held: Held = { agent, path: here.path, text };
        const ensure = async (tynn: TynnSessionPort | null) => (session ? keyForStart(held, tynn, signal) : standing(keys.get(agent.id), tynn, await keyOf(held, tynn, { signal, waitMs })));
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
        const later = options.tynn() ?? null;
        if (result.status === 'failed' && result.code === 'refused' && later?.status().signedIn && (later !== asked || !signedInThen)) {
            result = await ensure(later);
            checkStop();
        }
        restart.delete(agent.id); unverified.delete(agent.id); hears(agent.id, result);
        // A Take Over's own asking ends no wait but by an answer.
        if (session || result.status !== 'failed') { owing.delete(agent.id); tell(agent.id); }
        if (!comesByItself(result)) finished(agent.id);
        // No credential: the agent starts WITHOUT the tynn server (genie#1234), never on a shared workspace credential.
        if (result.status === 'failed') { without.set(agent.id, result.code ?? 'refused'); prepared.set(agent.id, { agent, path: here.path, text }); return []; }
        if (result.status === 'unlinked') throw new McpPreparationError('workspace');
        const current = options.workspaces()?.find((w) => w.id === agent.workspaceId);
        if (!current || current.asleep || current.path !== here.path || tynnProjectIdOf(await projectText(here.path)) !== projectId) throw new McpPreparationError('workspace');
        checkStop();
        without.delete(agent.id);
        prepared.delete(agent.id);
        if (result.unverified) unverified.set(agent.id, { agent, path: here.path, text });
        return [tynnServer(result.mcp)];
    };

    /** Is an agent running without what Tynn answering would give it: no key for want of Tynn, or a key nobody has checked? */
    const waiting = (): boolean => unverified.size > 0 || opened.size > 0 || owedAway || away || [...without.values(), ...[...owing.values()].map((o) => o.code)].some((code) => code === 'offline' || isApart(code));

    const linkedText = async (agent: AgentRecord): Promise<string | null> => {
        const workspace = options.workspaces()?.find((w) => w.id === agent.workspaceId);
        return agent.workspaceId === OS_WORKSPACE || !workspace || workspace.asleep ? null : projectText(workspace.path);
    };
    /** What this agent's settings are sent to (Tynn #1005): its Tynn agent in the project its workspace is linked to, for each person. null = not now. */
    const bindings = async (agent: AgentRecord): Promise<readonly SyncBinding[] | null> => {
        if (preparing.has(agent.id) || mounting.has(agent.id)) return null;
        const projectId = tynnProjectIdOf(await linkedText(agent));
        return projectId === null ? [] : (await tokens.bindings(agent.id)).filter((b) => b.projectId === projectId);
    };
    /** Which Tynn agent this one is, in the project its workspace is linked to: this person's when they have one. */
    const placeOf = async (agent: AgentRecord): Promise<SyncBinding | null> => {
        const projectId = tynnProjectIdOf(await linkedText(agent));
        if (projectId === null) return null;
        const tynn = options.tynn(), me = tynn?.status().signedIn === true ? tynn.userId?.() : tynn?.savedUserId?.();
        const places = (await tokens.places(agent.id)).filter((p) => p.projectId === projectId);
        return places.find((p) => p.userId === me) ?? places[0] ?? null;
    };
    /**
     * TYNN HAS IT AGAIN (Tynn #1275): an agent that went without because it was archived asks for its key, and is named by
     * `recovery` if it gets it, so a running one has its tools at its next idle.
     */
    const restored = async (agent: AgentRecord): Promise<void> => {
        const wasWithout = without.has(agent.id);
        await mount(agent);
        if (!wasWithout || missing(agent.id) !== null || !(await hasKey(agent.id))) return;
        const path = options.workspaces()?.find((w) => w.id === agent.workspaceId)?.path;
        if (path !== undefined) restart.set(agent.id, { held: { agent, path, text: await linkedText(agent).catch(() => null) }, who: signedInNow() });
        without.delete(agent.id); prepared.delete(agent.id);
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
        const result = await tokens.ensure({ ...about({ agent, path: workspace.path, text }, options.tynn() ?? null), renew: true, revokeUnused });
        if (result.status === 'unlinked') return { ok: false, reason: 'This workspace is not linked to Tynn.' };
        if (result.status === 'failed') { if (result.key) keep(agent.id, result.key); return { ok: false, reason: result.reason, ...(result.key ? { state: result.key } : {}) }; }
        const made = result.status === 'minted';
        if (made || without.has(agent.id)) restart.set(agent.id, { held: { agent, path: workspace.path, text }, who: signedInNow() });
        without.delete(agent.id); prepared.delete(agent.id); unverified.delete(agent.id); keep(agent.id, null);
        return { ok: true, made };
    };

    return { mount, missing, leave, hasKey, placeOf, whoIs: tokens.whoIs, restored, owedFromBefore, settleOwed, prepare, takeOver, note, recovery, waiting, bindings, purposeOf, renew, keyState, look, looked, onRecord, legacyKeys: tokens.legacyKeys };
}
