import type { SharedOnly } from '../core/agent-adoption.js';
import type { ArchivedAgent } from '../core/agent-archive.js';
import { isAcpProvider, type AcpProvider } from '../core/engine.js';
import { isWider, onlyMaintainerIn, splitShared, type WiderSettings } from '../core/shared-agent-settings.js';
import { remoteAgentsOf, settingsFrom } from './tynn-agent-identities.js';
import type { TynnSessionPort } from './tynn-agent-token.js';

type Asking = Pick<TynnSessionPort, 'status' | 'userId' | 'request'>;

/** Is the signed-in person the only one who can change this project's agents, as far as Tynn's answer shows? No answer is no. */
export async function isOnlyMaintainer(input: { projectId: string; tynn: Asking; signal?: AbortSignal }): Promise<boolean> {
    const userId = input.tynn.userId?.();
    if (!userId) return false;
    try {
        const response = await input.tynn.request(`/api/v1/projects/${encodeURIComponent(input.projectId)}/home?section=details`, { method: 'GET', ...(input.signal ? { signal: input.signal } : {}) });
        return response.ok && onlyMaintainerIn(await response.json(), input.projectId, userId);
    } catch { return false; }
}

/** What Tynn has for a project's agents, from one answer. `agents`: the active ones no agent of this computer is (Tynn #1016). `archived`: those it can restore (Tynn #1275). */
export interface SharedAgents { readonly wider: WiderShared; readonly agents: readonly SharedOnly[]; readonly archived?: readonly ArchivedAgent[]; /** Tynn was asked and did not say. */ readonly unanswered?: true }
/** What a mounted agent of this name and provider would be asked about, or null. */
export type WiderShared = (name: string, provider: AcpProvider) => WiderSettings | null;

/**
 * THE MOUNT STEP'S QUESTION TO TYNN (Tynn #1274): for each of the project's active agents, the settings that would let it
 * do more here than a new agent may. None when nobody is signed in, Tynn does not answer, or the settings are the
 * person's own (the project's only maintainer): the mount step then has no line, and the first start applies the rule itself.
 */
export async function sharedAgentsOf(input: { projectId: string | null; tynn: Asking | null; /** Has an agent here this one, by its id there or by the id Genie gave it? */ hasIt?(remoteId: string, externalId: string | null): boolean; /** Is it deleted here and not archived yet (Tynn #1275)? */ isLeaving?(remoteId: string): boolean }): Promise<SharedAgents> {
    const none: SharedAgents = { wider: () => null, agents: [] };
    const { projectId, tynn } = input;
    if (projectId === null || !tynn?.status().signedIn) return none;
    let agents: ReturnType<typeof remoteAgentsOf>, away = false;
    try {
        const response = await tynn.request(`/api/v1/projects/${encodeURIComponent(projectId)}/agents`, { method: 'GET' });
        agents = response.ok ? remoteAgentsOf(await response.json(), projectId) : null;
        away = response.ok || response.status >= 500 || response.status === 408 || response.status === 429;
    } catch { return { ...none, unanswered: true }; }
    if (agents === null) return away ? { ...none, unanswered: true } : none;
    const shown = (a: (typeof agents)[number]): SharedOnly => {
        const provider = (a.config as { provider?: unknown } | null | undefined)?.provider;
        return { name: a.name, provider: typeof provider === 'string' && isAcpProvider(provider) ? provider : null };
    };
    const stays = agents.filter((a) => input.isLeaving?.(a.id) !== true);
    const others = stays.filter((a) => a.status === 'active' && input.hasIt?.(a.id, a.external_id) !== true).map(shown);
    // A Tynn that says no revision cannot restore one: then it is not offered.
    const archived = stays.filter((a) => a.status === 'archived' && typeof (a as { revision?: unknown }).revision === 'number').map((a) => ({ remoteId: a.id, ...shown(a) }));
    const wider: WiderShared = (name, provider) => {
        // Exactly the agent a first start mounts (tynn-agent-identities.ts): one of that name, registered elsewhere, active.
        const named = agents!.filter((a) => a.name.toLowerCase() === name.toLowerCase());
        const same = named.length === 1 && named[0]!.name === name && named[0]!.external_id !== null && named[0]!.status === 'active' ? named[0]! : null;
        if (!same) return null;
        const found = splitShared(settingsFrom(same.config, { provider }), { provider, accessScope: 'self' }).wider;
        return isWider(found) ? found : null;
    };
    const asks = agents.some((a) => wider(a.name, 'claude') !== null) && !(await isOnlyMaintainer({ projectId, tynn }));
    return { wider: asks ? wider : none.wider, agents: others, ...(archived.length > 0 ? { archived } : {}) };
}
