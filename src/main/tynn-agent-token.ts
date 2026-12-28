import type { TynnMismatchKind } from '../core/tynn-api-version.js';
import { isApart } from '../core/tynn-apart.js';
import { join } from 'node:path';
import { tynnProjectIdOf } from '../core/issue-watch.js';
import type { SyncFlags, SyncFs } from './config-sync-targets.js';
import type { AgentRecord } from '../core/identity.js';
import type { WiderSettings } from '../core/shared-agent-settings.js';
import { tynnConflictNote, tynnConflictWords, type TynnConflict } from '../core/tynn-conflict.js';
import { tynnKeyNote, tynnKeyWords, type TynnKeyState } from '../core/tynn-key-state.js';
import { tynnAgentIdentities, type AgentCredentialPorts, type TynnAgentSettings } from './tynn-agent-identities.js';

/** The scoped desktop account is a main-process API port; it never enters a provider's environment. */
export interface TynnSessionPort {
    status(): { readonly signedIn: boolean };
    userId?(): string | null;
    /**
     * The account id of the SAVED credential, before Tynn has confirmed it this launch (genie#1234): it lets an agent's
     * own stored key be used off grid. `null` once signed out or forgotten. Never a reason to mint or register.
     */
    savedUserId?(): string | null;
    request(path: string, init: { method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; signal?: AbortSignal }): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
}
export interface TynnMcp { readonly url: string; readonly token: string }
export type TynnAgentToken =
    | { readonly status: 'unlinked' }
    | { readonly status: 'already' | 'minted'; readonly mcp: TynnMcp; readonly remoteAgentId?: string;
        /** A stored key handed back without Tynn's word on it (signed out, or Tynn unreachable): checked once Tynn answers. */
        readonly unverified?: true;
        /** MOUNTED (Tynn #1016): this agent was bound to Tynn's shared agent of its name just now; these are the settings Tynn holds. */
        readonly adopted?: TynnAgentSettings;
        /** ...and the ones that would let it do more here than it may: not applied (Tynn #1274). */
        readonly kept?: WiderSettings }
    | { readonly status: 'failed'; readonly reason: string; readonly code?: 'offline' | TynnMismatchKind | 'inactive' | 'conflict' | 'pending' | 'storage' | 'refused';
        /** It has no record here, and only what it has was asked for (Tynn #1016). */
        readonly notMounted?: true;
        /** What is the matter with this agent's key on this computer, when that is why (Tynn #1289). */
        readonly key?: TynnKeyState;
        /** Why it has no place in Tynn here, when that is why (Tynn #1315). */
        readonly conflict?: TynnConflict };
export type TynnFailure = NonNullable<Extract<TynnAgentToken, { status: 'failed' }>['code']>;
const TYNN_NOTES: Record<Exclude<TynnFailure, TynnMismatchKind>, string> = {
    refused: 'Genie is not signed in to Tynn, so this agent started without its Tynn tools. They come back by themselves when you sign in (Settings → Accounts).',
    offline: 'Tynn could not be reached, so this agent started without its Tynn tools. They come back when Genie signs in to Tynn again, or restart this agent once Tynn answers.',
    inactive: tynnKeyNote('revoked'),
    conflict: tynnConflictNote({ why: 'answer' }),
    pending: tynnKeyNote('unconfirmed'),
    storage: 'This agent’s private Tynn credential could not be read from the keychain, so it started without its Tynn tools. Unlock or start the keyring, then restart the agent.',
};
/** What an agent's chat says when it started without its Tynn tools, wherever it was started from. */
export const tynnUnavailableNote = (code: TynnFailure, through: string | null = null, key?: TynnKeyState, conflict?: TynnConflict): string =>
    `Tynn unavailable — ${key ? tynnKeyNote(key) : isApart(code) ? tynnKeyNote(code) : code === 'conflict' && conflict ? tynnConflictNote(conflict) : through ? `Tynn could not be reached through the proxy ${through}, so this agent started without its Tynn tools. Check that proxy, then restart this agent.` : TYNN_NOTES[code] ?? TYNN_NOTES.refused} Nothing else is affected, and no shared workspace credential was used.`;
/** What the click that mounted an agent says when it has no Tynn key yet (Tynn #1016). */
export function mountNote(name: string, failed: Extract<TynnAgentToken, { status: 'failed' }>, signedIn: boolean): string {
    if (failed.key) return tynnKeyWords(failed.key);
    if (failed.conflict) return tynnConflictWords(failed.conflict);
    if (failed.code === 'offline') return tynnKeyWords('no-answer');
    if (isApart(failed.code)) return tynnKeyWords(failed.code);
    if (failed.code === 'storage') return `The keychain did not answer, so ${name} has no Tynn key yet. It gets one at its next start.`;
    return signedIn ? `Tynn gave ${name} no key. Genie asks again at its next start.` : tynnKeyWords('signed-out');
}
export const TYNN_SERVER_KEY = 'tynn';
export const TYNN_TOML_BEGIN = '# >>> tynn — managed by Genie; edits between the markers are replaced on sync';
export const TYNN_TOML_END = '# <<< tynn';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
export function secureMcpUrl(url: string): string {
    let parsed: URL;
    try { parsed = new URL(url); } catch { return url; }
    if (parsed.protocol !== 'http:' || LOOPBACK_HOSTS.has(parsed.hostname)) return url;
    parsed.protocol = 'https:';
    return parsed.toString();
}

interface AskedKey {
    workspacePath: string; fs: SyncFs; agent: AgentRecord; tynn: TynnSessionPort | null; signal?: AbortSignal;
    // Accepted for older callers of the identity module; config switches never govern private credentials.
    flags?: SyncFlags; ignore?: () => Promise<void>;
    /** The person asked for a new key (Tynn #1289); `revokeUnused`: and, by the button's own words, for the unused one to be revoked first. */
    renew?: boolean; revokeUnused?: boolean;
}
/** One private identity vault per Genie. Shared workspace credentials are never read, minted or returned. */
export function tynnAgentTokens(credentials?: AgentCredentialPorts) {
    const identities = credentials ? tynnAgentIdentities(credentials) : null;
    return {
        legacyKeys: async (cipher: { decrypt(bytes: Buffer): string }) => identities?.legacyKeys(cipher) ?? [],
        /** The keys the keychain lost (tynn-agent-identities.ts `lostKeys`). */
        /** The Tynn agents this agent is bound to here, one for each person (Tynn #1005). */
        bindings: async (agentId: string) => identities?.bindings(agentId) ?? [],
        /** Which Tynn agent it is, and who else here is that one (Tynn #1275). */
        places: async (agentId: string) => identities?.places(agentId) ?? [],
        whoIs: async (projectId: string, remoteId: string) => identities?.whoIs(projectId, remoteId) ?? [],
        lostKeys: { ids: async (): Promise<string[]> => identities?.lostKeys.ids() ?? [], forget: async (): Promise<number> => identities?.lostKeys.forget() ?? 0 },
        /** Another name here, and a new record in place of a damaged one (Tynn #1277). */
        renamed: async (agentId: string, name: string): Promise<void> => { await identities?.renamed(agentId, name); },
        startAnew: async (): Promise<boolean> => identities?.startAnew() ?? false,
        /** Taken off this computer, and what is then owed to Tynn (tynn-agent-identities.ts, Tynn #1016). */
        release: async (agentIds: readonly string[]): Promise<void> => { await identities?.release(agentIds); },
        settleOwed: async (tynn: TynnSessionPort | null): Promise<boolean> => identities?.settleOwed(tynn) ?? false,
        /** The key this agent already has here, nothing asked of Tynn (tynn-agent-identities.ts `held`). */
        held: async (input: { projectId: string; agent: AgentRecord; tynn: TynnSessionPort | null }): Promise<TynnAgentToken | null> => identities?.held(input) ?? null,
        ensure: (input: AskedKey): Promise<TynnAgentToken> => ask(input),
        /** Only the key it has, checked with Tynn (Tynn #1016): an agent with none is `notMounted`, not registered. */
        checked: (input: AskedKey): Promise<TynnAgentToken> => ask(input, true),
    };
    async function ask(input: AskedKey, onlyHeld = false): Promise<TynnAgentToken> {
        if (!input.agent) return { status: 'failed', code: 'refused', reason: 'A Genie agent identity is required. Shared workspace credentials are disabled.' };
        if (!identities) return { status: 'failed', code: 'storage', reason: 'Private Tynn agent credential storage is not configured.' };
        try {
            const projectId = tynnProjectIdOf(await input.fs.read(join(input.workspacePath, 'project.json').replace(/\\/g, '/')));
            return projectId ? identities.ensure({ projectId, agent: input.agent, tynn: input.tynn, ...(input.signal ? { signal: input.signal } : {}), ...(input.renew ? { renew: true, revokeUnused: input.revokeUnused === true } : {}), ...(onlyHeld ? { onlyHeld: true } : {}) }) : { status: 'unlinked' };
        } catch { return { status: 'failed', code: 'storage', reason: 'The workspace Tynn link could not be read.' }; }
    }
}
