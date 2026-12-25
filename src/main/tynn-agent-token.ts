import { join } from 'node:path';
import { tynnProjectIdOf } from '../core/issue-watch.js';
import type { SyncFlags, SyncFs } from './config-sync-targets.js';
import type { AgentRecord } from '../core/identity.js';
import type { WiderSettings } from '../core/shared-agent-settings.js';
import { tynnConflictNote, type TynnConflict } from '../core/tynn-conflict.js';
import { tynnKeyNote, type TynnKeyState } from '../core/tynn-key-state.js';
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
    | { readonly status: 'failed'; readonly reason: string; readonly code?: 'offline' | 'inactive' | 'conflict' | 'pending' | 'storage' | 'refused';
        /** What is the matter with this agent's key on this computer, when that is why (Tynn #1289). */
        readonly key?: TynnKeyState;
        /** Why it has no place in Tynn here, when that is why (Tynn #1315). */
        readonly conflict?: TynnConflict };
export type TynnFailure = NonNullable<Extract<TynnAgentToken, { status: 'failed' }>['code']>;
const TYNN_NOTES: Record<TynnFailure, string> = {
    refused: 'Genie is not signed in to Tynn, so this agent started without its Tynn tools. They come back by themselves when you sign in (Settings → Accounts).',
    offline: 'Tynn could not be reached, so this agent started without its Tynn tools. They come back when Genie signs in to Tynn again, or restart this agent once Tynn answers.',
    inactive: tynnKeyNote('revoked'),
    conflict: tynnConflictNote({ why: 'answer' }),
    pending: tynnKeyNote('unconfirmed'),
    storage: 'This agent’s private Tynn credential could not be read from the keychain, so it started without its Tynn tools. Unlock or start the keyring, then restart the agent.',
};
/** What an agent's chat says when it started without its Tynn tools, wherever it was started from. */
export const tynnUnavailableNote = (code: TynnFailure, through: string | null = null, key?: TynnKeyState, conflict?: TynnConflict): string =>
    `Tynn unavailable — ${key ? tynnKeyNote(key) : code === 'conflict' && conflict ? tynnConflictNote(conflict) : through ? `Tynn could not be reached through the proxy ${through}, so this agent started without its Tynn tools. Check that proxy, then restart this agent.` : TYNN_NOTES[code] ?? TYNN_NOTES.refused} Nothing else is affected, and no shared workspace credential was used.`;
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

/** One private identity vault per Genie. Shared workspace credentials are never read, minted or returned. */
export function tynnAgentTokens(credentials?: AgentCredentialPorts) {
    const identities = credentials ? tynnAgentIdentities(credentials) : null;
    return {
        legacyKeys: async (cipher: { decrypt(bytes: Buffer): string }) => identities?.legacyKeys(cipher) ?? [],
        /** The keys the keychain lost (tynn-agent-identities.ts `lostKeys`). */
        /** A later setting change, sent to the Tynn agent this agent is bound to (Tynn #1001). */
        async push(input: { workspacePath: string; fs: SyncFs; agent: AgentRecord; tynn: TynnSessionPort | null }): Promise<'sent' | 'unbound' | 'failed' | 'unlinked'> {
            if (!identities) return 'failed';
            let projectId: string | null;
            try { projectId = tynnProjectIdOf(await input.fs.read(join(input.workspacePath, 'project.json').replace(/\\/g, '/'))); } catch { return 'failed'; }
            return projectId ? identities.push({ projectId, agent: input.agent, tynn: input.tynn }) : 'unlinked';
        },
        lostKeys: { ids: async (): Promise<string[]> => identities?.lostKeys.ids() ?? [], forget: async (): Promise<number> => identities?.lostKeys.forget() ?? 0 },
        /** The key this agent already has here, nothing asked of Tynn (tynn-agent-identities.ts `held`). */
        held: async (input: { projectId: string; agent: AgentRecord; tynn: TynnSessionPort | null }): Promise<TynnAgentToken | null> => identities?.held(input) ?? null,
        async ensure(input: {
            workspacePath: string; fs: SyncFs; agent: AgentRecord; tynn: TynnSessionPort | null; signal?: AbortSignal;
            // Accepted for older callers of the identity module; config switches never govern private credentials.
            flags?: SyncFlags; ignore?: () => Promise<void>;
            /** The person asked for a new key (Tynn #1289); `revokeUnused`: and, by the button's own words, for the unused one to be revoked first. */
            renew?: boolean; revokeUnused?: boolean;
        }): Promise<TynnAgentToken> {
            if (!input.agent) return { status: 'failed', code: 'refused', reason: 'A Genie agent identity is required. Shared workspace credentials are disabled.' };
            if (!identities) return { status: 'failed', code: 'storage', reason: 'Private Tynn agent credential storage is not configured.' };
            try {
                const projectId = tynnProjectIdOf(await input.fs.read(join(input.workspacePath, 'project.json').replace(/\\/g, '/')));
                return projectId ? identities.ensure({ projectId, agent: input.agent, tynn: input.tynn, ...(input.signal ? { signal: input.signal } : {}), ...(input.renew ? { renew: true, revokeUnused: input.revokeUnused === true } : {}) }) : { status: 'unlinked' };
            } catch { return { status: 'failed', code: 'storage', reason: 'The workspace Tynn link could not be read.' }; }
        },
    };
}
