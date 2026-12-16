import { parseSpikeGroup, parseSpikeGroups, SPIKES_API, type SpikesView } from '../core/tynn-spikes.js';
import { bodyOf, NOT_LINKED, refusal, SIGNED_OUT, thrownRefusal, type TynnBoardPorts, type TynnBoardRefusal } from './tynn-board-client.js';

/**
 * THE TYNN TAB'S SPIKES (PM GC-3, Tynn #936; workspace-ux 0.15.0 surface `spikes`), read at the contract's doors only, on
 * the WORKSPACE's project through the person's pairing:
 *   1. GET /spike-groups: the groups, newest first;
 *   2. GET /spike-groups/{number}: the group asked for (`group`, a number in the list), else the newest. A group Tynn will
 *      not give is said in its place; the list still draws.
 */
export async function readTynnSpikes(
    ports: TynnBoardPorts,
    workspaceId: string,
    query: unknown,
): Promise<({ ok: true; page: 'spikes'; view: SpikesView }) | TynnBoardRefusal> {
    const projectId = ports.projectFor(workspaceId);
    if (projectId === null) return NOT_LINKED;
    if (!ports.signedIn()) return SIGNED_OUT;
    const base = `/api/v1/projects/${encodeURIComponent(projectId)}`;
    const get = async (path: string) => {
        try { return { res: await ports.request(`${base}${path}`, { method: 'GET' }) }; }
        catch (error) { return { thrown: thrownRefusal(error) }; }
    };

    const listed = await get(SPIKES_API['spike_group.list']!.path);
    if ('thrown' in listed) return listed.thrown;
    if (!listed.res.ok) return refusal(listed.res);
    const groups = parseSpikeGroups(await bodyOf(listed.res));
    if (groups === null) return { ok: false, state: 'error', reason: 'Tynn answered with something that is not its Spike groups.' };
    if (groups.length === 0) return { ok: true, page: 'spikes', view: { groups, chosen: null, group: null, groupRefused: null } };

    const asked = typeof query === 'object' && query !== null && !Array.isArray(query) ? (query as Record<string, unknown>).group : undefined;
    const chosen = groups.find((g) => String(g.number) === asked)?.number ?? groups[0]!.number;
    const detail = await get(SPIKES_API['spike_group.detail']!.path.replace('{groupId}', String(chosen)));
    let group = null;
    let groupRefused: string | null = null;
    if ('thrown' in detail) groupRefused = detail.thrown.reason;
    else if (!detail.res.ok) groupRefused = (await refusal(detail.res)).reason;
    else {
        group = parseSpikeGroup(await bodyOf(detail.res));
        if (group === null) groupRefused = 'Tynn answered with something that is not a Spike group.';
    }
    return { ok: true, page: 'spikes', view: { groups, chosen, group, groupRefused } };
}
