import { linkOf, linksOf, machineAccessOf, tynnUrlOf, type AccessAnswer, type AccessReading, type NewLinkInput, type WhoHasAccessApi } from '../core/who-has-access.js';
import { ACCESS_METHODS, type AccessMethod, type CallContext, type RemoteMethod } from '../core/remote-protocol.js';
import { normalizeExpiryDays } from './tynn-share-links.js';

/**
 * WHO HAS ACCESS TO THIS MACHINE, ASKED OF TYNN BY GENIE-HOST (Tynn #1292). Tynn answers for the machine this Genie is paired as
 * (`/api/v1/this-workstation`, Tynn #1291): no machine is named in any of these calls, so there is no way to reach another one.
 *
 * A TYNN WITHOUT THESE CALLS answers 404, as it does for a machine it does not show. Which of the two it is, the older share-link
 * call says: it answers for a machine this account has. Its links are then what is shown and changed.
 */

type Response = { readonly ok: boolean; readonly status: number; json(): Promise<unknown> };
type Request = (path: string, init: { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown }) => Promise<Response>;

export interface WhoHasAccessPorts {
    /** Settles once this host knows its account, or that it cannot open it: before that it is not known to be signed out. */
    readonly ready: () => Promise<unknown>;
    /** This host's Tynn account; `null` = none. */
    readonly account: () => { readonly host: () => string; readonly signedIn: () => boolean; readonly tooOld: () => string | null; readonly request: Request } | null;
    readonly workstation: () => { readonly registered: true; readonly workstationId: string } | { readonly registered: false; readonly reason: string; readonly removed?: true | undefined } | null;
    /** Register this machine now, when it is not yet; settles once that was tried. */
    readonly register: () => Promise<void>;
    /** Every connection's right is asked again now, so whoever lost theirs is dropped at once. */
    readonly endSessions: () => Promise<void>;
    /** Tynn said that this machine, by this id, is removed: kept, and its link to Tynn ends. */
    readonly removed: (workstationId: string) => Promise<void>;
    readonly addAgain: () => Promise<AccessAnswer>;
    /** Read again from Tynn whom this machine lets in, before anybody's right is asked again. */
    readonly rereadRole: () => Promise<void>;
    readonly log?: (line: string) => void;
}

const OWN = '/api/v1/this-workstation';
const older = (id: string) => `/api/v1/workstations/${encodeURIComponent(id)}/share-links`;
const unreachable = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const said = async (res: Response): Promise<string | null> => {
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
    return typeof body?.message === 'string' && body.message.trim() !== '' ? body.message.trim() : null;
};
export const SIGNED_OUT = 'This Genie is signed out of Tynn. Sign in, then try again.';
export const GONE = 'Tynn no longer has this. The list has been read again.';
export const NOT_YET = 'not yet';
export const NOT_SHOWN = 'Tynn does not show this machine to this Genie, so no link was made.';

export function whoHasAccess(ports: WhoHasAccessPorts): WhoHasAccessApi {
    const machineId = (): string | null => { const w = ports.workstation(); return w?.registered === true ? w.workstationId : null; };

    const read = async (): Promise<AccessReading> => {
        await ports.ready().catch(() => {});
        const account = ports.account();
        if (account?.tooOld()) return { state: 'offline', why: account.tooOld()! };
        if (!account || !account.signedIn()) return { state: 'signed-out' };
        if (machineId() === null) await ports.register().catch(() => {});
        const now = ports.workstation(), id = machineId();
        if (id === null) return { state: 'not-registered', why: now?.registered === false ? now.reason : 'Genie has not finished adding it' };
        try {
            const res = await account.request(OWN, { method: 'GET' });
            if (res.status === 401 || res.status === 419) return { state: 'signed-out' };
            if (res.ok) {
                const body = await res.json().catch(() => null), machine = machineAccessOf(body);
                if (!machine) return { state: 'offline', why: 'Tynn’s answer could not be read' };
                return { state: 'read', tynnUrl: tynnUrlOf((body as { manage_url?: unknown }).manage_url, account.host()), machine };
            }
            if (res.status !== 404) return { state: 'offline', why: (await said(res)) ?? `Tynn answered ${res.status}` };
            const links = await account.request(older(id), { method: 'GET' }), tynnUrl = tynnUrlOf(null, account.host());
            if (links.status === 404) return { state: 'not-shown', tynnUrl };
            const rows = links.ok ? ((await links.json().catch(() => null)) as { links?: unknown } | null)?.links : null;
            if (!Array.isArray(rows)) return { state: 'offline', why: (links.ok ? null : await said(links)) ?? `Tynn answered ${links.status}` };
            return { state: 'links-only', tynnUrl, links: linksOf(rows) };
        } catch (error) {
            return { state: 'offline', why: unreachable(error) };
        }
    };

    /** Asked of this machine's own call; a Tynn without it (404) is asked the older one, for a share link only. */
    const ask = async (own: string, init: Parameters<Request>[1], olderPath: ((id: string) => string) | null, gone = GONE): Promise<{ ok: true; res: Response } | { ok: false; reason: string }> => {
        await ports.ready().catch(() => {});
        const account = ports.account();
        if (!account || !account.signedIn()) return { ok: false, reason: SIGNED_OUT };
        try {
            let res = await account.request(`${OWN}${own}`, init);
            const id = machineId();
            if (res.status === 404 && olderPath && id !== null) res = await account.request(olderPath(id), init);
            if (res.ok) return { ok: true, res };
            if (res.status === 401 || res.status === 419) return { ok: false, reason: SIGNED_OUT };
            return { ok: false, reason: res.status === 404 ? gone : (await said(res)) ?? `Tynn refused (${res.status})` };
        } catch (error) {
            return { ok: false, reason: `Tynn could not be reached (${unreachable(error)})` };
        }
    };
    const ended = async (asked: { ok: true } | { ok: false; reason: string }): Promise<AccessAnswer> => {
        if (!asked.ok) return { ok: false, reason: asked.reason };
        // Taken away at Tynn whatever comes of this: each connection is asked about again within 30 s in any case.
        await ports.endSessions().catch((error: unknown) => ports.log?.(`access: the connections were not looked at again at once: ${unreachable(error)}`));
        return { ok: true };
    };

    return {
        read,
        newLink: async (input: NewLinkInput) => {
            const scope = input.workspaceId === null ? { all_workspaces: true } : { workspace: input.workspaceId };
            const asked = await ask('/share-links', { method: 'POST', body: { ...scope, capability: input.capability, expires_in_days: normalizeExpiryDays(input.expiresInDays) } }, older, NOT_SHOWN);
            if (!asked.ok) return asked;
            const raw = ((await asked.res.json().catch(() => null)) as { link?: { url?: unknown } } | null)?.link, link = linkOf(raw);
            return link && typeof raw?.url === 'string' && raw.url !== '' ? { ok: true, url: raw.url, link } : { ok: false, reason: 'Tynn answered without the link. Look at the list before you make another.' };
        },
        endLink: async (linkId) => ended(await ask(`/share-links/${encodeURIComponent(linkId)}`, { method: 'DELETE' }, (id) => `${older(id)}/${encodeURIComponent(linkId)}`)),
        takeAway: async ({ id, by }) => ended(await ask(`/${by === 'invite' ? 'accepted-invites' : 'shares'}/${encodeURIComponent(id)}`, { method: 'DELETE' }, null)),
        lock: async () => ({ ok: false, reason: NOT_YET }),
        letFewerIn: async () => ({ ok: false, reason: NOT_YET }),
        remove: async () => ({ ok: false, reason: NOT_YET }),
        addAgain: async () => ({ ok: false, reason: NOT_YET }),
    };
}

const NOT_HERE = 'Who has access to a machine is seen and changed in its own window, or on Tynn.';
const STARTING = 'Genie is still starting; try again in a moment.';
export const isAccessMethod = (method: string): method is AccessMethod => (ACCESS_METHODS as readonly string[]).includes(method);

/**
 * genie-host's answers for `access.*`. RemoteHost refuses them to every connection but this machine's own window (`local`); a call
 * that says it came from anywhere else, or does not say, is refused here as well.
 */
export function accessOwnAnswers(port: () => WhoHasAccessApi | null): Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>> {
    const here = <T>(perform: (api: WhoHasAccessApi, arg: unknown) => Promise<T>) => async ([arg]: unknown[], context?: CallContext) => {
        if (context?.origin !== 'local-window') throw new Error(NOT_HERE);
        const api = port();
        if (!api) throw new Error(STARTING);
        return perform(api, arg);
    };
    const no = { ok: false as const, reason: 'Nobody was named.' };
    return {
        'access.read': here((api) => api.read()),
        'access.newLink': here((api, arg) => {
            const i = (arg ?? {}) as { workspaceId?: unknown; capability?: unknown; expiresInDays?: unknown };
            // Whole machine only when it says so itself, never because a workspace was left out.
            if (i.workspaceId !== null && (typeof i.workspaceId !== 'string' || i.workspaceId === '')) return Promise.resolve({ ok: false as const, reason: 'Say what the link opens.' });
            return api.newLink({ workspaceId: i.workspaceId, capability: i.capability === 'control' ? 'control' : 'readonly', expiresInDays: typeof i.expiresInDays === 'number' ? i.expiresInDays : 7 });
        }),
        'access.endLink': here((api, arg) => (typeof arg === 'string' && arg !== '' ? api.endLink(arg) : Promise.resolve(no))),
        'access.takeAway': here((api, arg) => {
            const p = (arg ?? {}) as { id?: unknown; by?: unknown };
            return typeof p.id === 'string' && p.id !== '' && (p.by === 'share' || p.by === 'invite') ? api.takeAway({ id: p.id, by: p.by }) : Promise.resolve(no);
        }),
        'access.lock': here((api) => api.lock()),
        'access.letIn': here((api, arg) => api.letFewerIn(typeof arg === 'string' ? arg : '')),
        'access.remove': here((api) => api.remove()),
        'access.addAgain': here((api) => api.addAgain()),
    };
}
