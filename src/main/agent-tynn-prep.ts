import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { McpServer } from '@particle-academy/prism-acp';
import type { AgentRecord } from '../core/identity.js';
import { tynnProjectIdOf } from '../core/issue-watch.js';
import { OS_WORKSPACE } from '../core/os-agent.js';
import { isNoTynn, type NoTynn } from '../core/take-over-tynn.js';
import { McpPreparationError } from './mcp-preparation-error.js';
import type { WiderSettings } from '../core/shared-agent-settings.js';
import type { AgentSecrets, TynnAgentSettings } from './tynn-agent-identities.js';
import { tynnAgentTokens, tynnUnavailableNote, type TynnFailure, type TynnSessionPort } from './tynn-agent-token.js';
import { CODEX_MCP_FILE, nodeTynnConfigFs, reconcileLegacyTynnConfig, tynnHeldByFileNote } from './tynn-config-cleanup.js';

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
 * WHAT THE WORKSPACE'S OWN FILES HOLD STOPS NO AGENT (Tynn #1230), and each provider's start looks at its own file only:
 *
 * - CODEX merges a server it is handed into the entry of that name in its own file. Genie's key beside an address, a command or
 *   headers Genie did not write could go elsewhere, so then no key is made or handed out: the agent starts without Tynn's
 *   tools, that entry off (session-host.ts mcpPolicyOptions), and its chat says so.
 * - CLAUDE CODE documents that it takes one whole entry of a name and merges none, so it is always handed Genie's.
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
    /** Is this id one of this machine's agents? A Tynn agent another local agent registered is never mounted by a second (Tynn #1016). */
    readonly isLocalAgent?: (id: string) => boolean;
    /**
     * MOUNTED (Tynn #1016): the agent was bound to Tynn's shared agent of its name; these are the settings Tynn holds for it.
     * `kept`: those that would let it do more here than it may, which are not applied (Tynn #1274). Awaited BEFORE its servers are handed back, so its first session already runs under them.
     */
    readonly onAdopted?: (agent: AgentRecord, settings: TynnAgentSettings, kept: WiderSettings) => Promise<void>;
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
    const tokens = tynnAgentTokens({ file: options.vaultFile, secrets: options.secrets, ...(options.isLocalAgent ? { isLocalAgent: options.isLocalAgent } : {}) });
    const withConfig = options.withConfig ?? (<T>(_path: string, run: () => Promise<T>) => run());
    /** What an agent's session goes by: its note, and whether a sign-in restarts it. */
    const book = () => ({
        without: new Map<string, TynnFailure>(),
        /** The agents their provider's own file keeps Tynn's tools from, and what their chat says of it. */
        heldByFile: new Map<string, string>(),
        /** What each of them needs to ask again. */
        prepared: new Map<string, { agent: AgentRecord; path: string; text: string | null }>(),
        unverified: new Map<string, { agent: AgentRecord; path: string; text: string | null }>(),
        restart: new Set<string>(),
    });
    type Book = ReturnType<typeof book>;
    const sessions = book();
    const { without, heldByFile, prepared, unverified, restart } = sessions;

    const note = (agentId: string): string | null => {
        const held = heldByFile.get(agentId);
        if (held !== undefined) return held;
        const code = without.get(agentId);
        return code ? tynnUnavailableNote(code, code === 'offline' ? options.tynn()?.unreachableThrough?.() ?? null : null) : null;
    };

    /** Signed out or unreachable: the failures a sign-in can cure. The rest need the person, and are not restarted in a loop. */
    const SIGN_IN_CURES: ReadonlySet<TynnFailure> = new Set<TynnFailure>(['refused', 'offline']);

    const ask = (held: { agent: AgentRecord; path: string; text: string | null }, tynn: TynnSessionPort | null) => tokens.ensure({
        workspacePath: held.path, agent: held.agent, tynn,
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
            if (result.status === 'failed') without.set(id, result.code ?? 'refused');
            else if (result.status !== 'unlinked' && !result.unverified) named.add(id);
        }
        if (!signedIn) return [...named];
        // The keys handed out unverified are checked now; one Tynn refuses is taken away by a restart without it.
        for (const [id, held] of [...unverified]) {
            const result = await ask(held, tynn);
            if (result.status === 'failed') {
                if (result.code === 'offline') continue;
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
        const own = book();
        const asked = prepareIn(own, agent, new AbortController().signal).then(
            ([server]): TakeOverKey => ({ server: server ?? null, why: server ? null : own.without.get(agent.id) ?? null }),
            (error: unknown): TakeOverKey => ({ server: null, why: error instanceof McpPreparationError && isNoTynn(error.code) ? error.code : 'failed' }),
        );
        return (await within(asked, waitMs)) ?? (await within(alreadyHeld(agent), HELD_KEY_MS)) ?? { server: null, why: 'offline' };
    };
    const alreadyHeld = async (agent: AgentRecord): Promise<TakeOverKey | null> => {
        const path = options.workspaces()?.find((w) => w.id === agent.workspaceId)?.path;
        const projectId = path === undefined ? null : tynnProjectIdOf(await projectText(path).catch(() => null));
        const key = projectId === null ? null : await tokens.held({ projectId, agent, tynn: options.tynn() ?? null });
        return key?.status === 'already' ? { server: tynnServer(key.mcp), why: null } : null;
    };
    const prepareIn = async ({ without, heldByFile, prepared, unverified, restart }: Book, agent: AgentRecord, signal: AbortSignal): Promise<readonly McpServer[]> => {
        const checkStop = () => { if (signal.aborted) throw new McpPreparationError('cancelled'); };
        checkStop();
        if (agent.workspaceId === OS_WORKSPACE) return [];
        const known = () => options.workspaces()?.find((w) => w.id === agent.workspaceId);
        let workspace = known();
        if (!workspace || workspace.asleep) { await options.settled?.(); workspace = known(); checkStop(); }
        if (!workspace || workspace.asleep) throw new McpPreparationError('workspace');
        const here = workspace;
        const text = await projectText(here.path);
        const codexFile = await withConfig(here.path, () => reconcileLegacyTynnConfig({ workspacePath: here.path, fs: nodeTynnConfigFs(here.path) }));
        checkStop();
        heldByFile.delete(agent.id);
        const projectId = tynnProjectIdOf(text);
        if (projectId === null) return [];
        if (agent.provider === 'codex' && codexFile !== 'clear') {
            // Nothing of an earlier start waits for a sign-in: none can change this.
            without.delete(agent.id); prepared.delete(agent.id); restart.delete(agent.id); unverified.delete(agent.id);
            heldByFile.set(agent.id, tynnHeldByFileNote(CODEX_MCP_FILE, codexFile));
            return [];
        }
        await options.ready?.();
        const ensure = (tynn: TynnSessionPort | null) => tokens.ensure({
            workspacePath: here.path, agent, signal, tynn,
            fs: { read: async () => text, write: async () => { throw new Error('Private agent credentials never enter a workspace'); } },
        });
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
        restart.delete(agent.id); unverified.delete(agent.id);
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

    /** A later setting change of this agent, sent to its Tynn agent (Tynn #1001). Nothing for an agent with no Tynn-linked workspace. */
    const push = async (agent: AgentRecord): Promise<'sent' | 'unbound' | 'failed' | 'unlinked'> => {
        const workspace = options.workspaces()?.find((w) => w.id === agent.workspaceId);
        if (agent.workspaceId === OS_WORKSPACE || !workspace || workspace.asleep) return 'unlinked';
        let text: string | null;
        try { text = await projectText(workspace.path); } catch { return 'failed'; }
        if (tynnProjectIdOf(text) === null) return 'unlinked';
        return tokens.push({ workspacePath: workspace.path, agent, tynn: options.tynn() ?? null, fs: { read: async () => text, write: async () => { throw new Error('Private agent credentials never enter a workspace'); } } });
    };

    return { prepare, takeOver, note, recovery, waiting, push, legacyKeys: tokens.legacyKeys, lostKeys: tokens.lostKeys };
}
