import { linkOf, linksOf, machineAccessOf, tynnUrlOf, type AccessAnswer, type AccessReading, type NewLinkInput, type WhoHasAccessApi } from '../core/who-has-access.js';
import { ACCESS_METHODS, type AccessMethod, type CallContext, type RemoteMethod } from '../core/remote-protocol.js';
import { isTynnTooOld, tynnTooOld } from '../core/tynn-too-old.js';
import { TYNN_ROLE_RESTRICTED } from '../core/tynn-role.js';
import { saysRemoved } from './tynn-network.js';
import { normalizeExpiryDays } from './tynn-share-links.js';

/**
 * WHO HAS ACCESS TO THIS MACHINE, ASKED OF TYNN BY GENIE-HOST (Tynn #1292). Tynn answers for the machine this Genie is paired as
 * (`/api/v1/this-workstation`, Tynn #1291): no machine is named in any of these calls, so there is no way to reach another one.
 *
 * A TYNN WITHOUT THESE CALLS answers 404, as it does for a machine it does not show. Which of the two it is, the older share-link
 * call says: it answers for a machine this account has. Its links are then what is shown and changed.
 *
 * LOCKED, NARROWED, REMOVED (Tynn #1293). Nothing here unlocks a machine or lets more people in: that is done on Tynn. A machine
 * Tynn runs is always reached from somewhere else, so it is never locked from here, nor is one that Tynn does not say is not; and
 * removing it would destroy its server. Whatever is asked, Tynn's 410 `workstation_removed` is heard: the machine stays off Tynn.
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
    /** Tynn has just locked this machine (Tynn #1351): the devices paired with it are cut off too. */
    readonly locked: (workstationId: string) => Promise<void>;
    /** Tynn has just narrowed whom this machine lets in: everybody's right is judged by that from now on, whatever a read of it says or fails to. */
    readonly nowRestricted: () => void;
    readonly log?: (line: string) => void;
}

export const OWN = '/api/v1/this-workstation';
const older = (id: string) => `/api/v1/workstations/${encodeURIComponent(id)}/share-links`;
const unreachable = (error: unknown): string => (error instanceof Error ? error.message : String(error));
type Body = { message?: unknown; error?: unknown; [key: string]: unknown } | null;
/** An answer's body, read once: `null` when it is not one. */
const bodyOf = async (res: Response): Promise<Body> => { const raw = await res.json().catch(() => null); return raw !== null && typeof raw === 'object' ? (raw as Body) : null; };
const said = (body: Body): string | null => (typeof body?.message === 'string' && body.message.trim() !== '' ? body.message.trim() : null);
export const SIGNED_OUT = 'This Genie is signed out of Tynn. Sign in, then try again.';
export const GONE = 'Tynn no longer has this. The list has been read again.';
const OFF_TYNN = 'This computer is not on Tynn any more.';
const CLOUD = 'Tynn runs this machine in the cloud, and it is always reached from somewhere else. See it on Tynn.';
const NOT_KNOWN = 'Genie could not find out from Tynn whether this machine runs in the cloud, so nothing was changed. Try again.';
export const NOT_SHOWN = 'Tynn does not show this machine to this Genie, so no link was made.';

export function whoHasAccess(ports: WhoHasAccessPorts): WhoHasAccessApi {
    const machineId = (): string | null => { const w = ports.workstation(); return w?.registered === true ? w.workstationId : null; };

    const read = async (): Promise<AccessReading> => {
        await ports.ready().catch(() => {});
        const account = ports.account();
        if (account?.tooOld()) return { state: 'offline', why: account.tooOld()!, tooOld: true };
        if (!account || !account.signedIn()) return { state: 'signed-out' };
        const removed = (): boolean => { const w = ports.workstation(); return w?.registered === false && w.removed === true; };
        const off: AccessReading = { state: 'removed', tynnUrl: tynnUrlOf(null, account.host()) };
        if (removed()) return off;
        if (machineId() === null) await ports.register().catch(() => {});
        if (removed()) return off;
        const now = ports.workstation(), id = machineId();
        if (id === null) return { state: 'not-registered', why: now?.registered === false ? now.reason : 'Genie has not finished adding it' };
        try {
            const res = await account.request(OWN, { method: 'GET' });
            if (res.status === 401 || res.status === 419) return { state: 'signed-out' };
            const body = await bodyOf(res), old = tynnTooOld(res.status, body);
            if (old) return { state: 'offline', why: old.reason, tooOld: true };
            if (saysRemoved(res.status, body)) { await ports.removed(id); return off; }
            if (res.ok) {
                const machine = machineAccessOf(body);
                if (!machine) return { state: 'offline', why: 'Tynn’s answer could not be read' };
                return { state: 'read', tynnUrl: tynnUrlOf(body?.manage_url, account.host()), machine };
            }
            if (res.status !== 404) return { state: 'offline', why: said(body) ?? `Tynn answered ${res.status}` };
            const links = await account.request(older(id), { method: 'GET' }), tynnUrl = tynnUrlOf(null, account.host());
            if (links.status === 404) return { state: 'not-shown', tynnUrl };
            const listed = await bodyOf(links), rows = links.ok ? listed?.links : null;
            if (!Array.isArray(rows)) return { state: 'offline', why: (links.ok ? null : said(listed)) ?? `Tynn answered ${links.status}` };
            return { state: 'links-only', tynnUrl, links: linksOf(rows) };
        } catch (error) {
            return { state: 'offline', why: unreachable(error), ...(isTynnTooOld(error) ? { tooOld: true as const } : {}) };
        }
    };

    /** Asked of this machine's own call; a Tynn without it (404) is asked the older one, for a share link only. */
    const ask = async (own: string, init: Parameters<Request>[1], olderPath: ((id: string) => string) | null, gone = GONE): Promise<{ ok: true; body: Body } | { ok: false; reason: string; status?: number; error?: unknown; aboutTheCode?: boolean; off?: true }> => {
        await ports.ready().catch(() => {});
        const account = ports.account();
        if (!account || !account.signedIn()) return { ok: false, reason: SIGNED_OUT };
        try {
            // Which machine this is asked for, as an answer may come after it was added again.
            const id = machineId();
            let res = await account.request(`${OWN}${own}`, init);
            if (res.status === 404 && olderPath && id !== null) res = await account.request(olderPath(id), init);
            const body = await bodyOf(res);
            if (res.ok) return { ok: true, body };
            if (saysRemoved(res.status, body)) { if (id !== null) await ports.removed(id); return { ok: false, reason: OFF_TYNN, off: true }; }
            if (res.status === 401 || res.status === 419) return { ok: false, reason: SIGNED_OUT };
            return { ok: false, reason: res.status === 404 ? gone : said(body) ?? `Tynn refused (${res.status})`, status: res.status, error: body?.error, aboutTheCode: res.status === 422 && Array.isArray((body?.errors as { code?: unknown } | null | undefined)?.code) };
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

    /** This machine as Tynn has it now. */
    const itself = async (): Promise<{ ok: true; cloud: boolean | null; narrow: boolean } | { ok: false; reason: string; off?: true }> => {
        const asked = await ask('', { method: 'GET' }, null, NOT_KNOWN);
        if (!asked.ok) return { ok: false, reason: asked.off || asked.reason === SIGNED_OUT ? asked.reason : NOT_KNOWN, ...(asked.off ? { off: true as const } : {}) };
        const w = asked.body?.workstation as { is_local?: unknown; role?: unknown } | null | undefined;
        return { ok: true, cloud: w?.is_local === true ? false : w?.is_local === false ? true : null, narrow: w?.role === TYNN_ROLE_RESTRICTED };
    };
    /** Only for a machine Tynn says is somebody's own computer. */
    const notInTheCloud = async (): Promise<{ ok: true } | { ok: false; reason: string; off?: true }> => {
        const now = await itself();
        return !now.ok ? now : now.cloud === false ? { ok: true } : { ok: false, reason: now.cloud ? CLOUD : NOT_KNOWN };
    };

    return {
        read,
        newLink: async (input: NewLinkInput) => {
            const scope = input.workspaceId === null ? { all_workspaces: true } : { workspace: input.workspaceId };
            const asked = await ask('/share-links', { method: 'POST', body: { ...scope, capability: input.capability, expires_in_days: normalizeExpiryDays(input.expiresInDays) } }, older, NOT_SHOWN);
            if (!asked.ok) return { ok: false, reason: asked.reason };
            const raw = asked.body?.link as { url?: unknown } | null | undefined, link = linkOf(raw);
            return link && typeof raw?.url === 'string' && raw.url !== '' ? { ok: true, url: raw.url, link } : { ok: false, reason: 'Tynn answered without the link. Look at the list before you make another.' };
        },
        endLink: async (linkId) => ended(await ask(`/share-links/${encodeURIComponent(linkId)}`, { method: 'DELETE' }, (id) => `${older(id)}/${encodeURIComponent(linkId)}`)),
        takeAway: async ({ id, by }) => ended(await ask(`/${by === 'invite' ? 'accepted-invites' : 'shares'}/${encodeURIComponent(id)}`, { method: 'DELETE' }, null)),
        lock: async () => {
            const may = await notInTheCloud(), id = machineId();
            if (!may.ok) return { ok: false, reason: may.reason };
            const asked = await ask('/lock', { method: 'POST' }, null, NOT_KNOWN);
            if (asked.ok && id !== null) await ports.locked(id);
            return ended(asked);
        },
        letFewerIn: async (typed) => {
            // The code is sent this once and kept nowhere, nor said in a refusal or a log.
            const code = typed.replace(/\s+/g, '');
            if (!/^\d{6}$/.test(code)) return { ok: false, reason: 'Enter the 6 digits your authenticator app shows now.', at: 'code' };
            const asked = await ask('/role', { method: 'PUT', body: { role: TYNN_ROLE_RESTRICTED, code } }, null, 'Tynn did not change this. Look at the page again before you try it again.');
            if (!asked.ok) {
                if (asked.error === 'two_factor_required') return { ok: false, reason: 'Turn on two-factor authentication in your Tynn account first, then try again.', at: 'authenticator' };
                if (asked.status === 429) return { ok: false, reason: 'Too many tries. Wait a minute, then try again.' };
                // Tynn answers a machine that lets fewer in already as one it does not know: then there is nothing left to do.
                const now = asked.status === 404 ? await itself() : null;
                if (!(now?.ok && now.narrow)) return { ok: false, reason: asked.reason, ...(asked.aboutTheCode ? { at: 'code' as const } : {}) };
            }
            ports.nowRestricted();
            return ended({ ok: true });
        },
        remove: async () => {
            const may = await notInTheCloud(), id = machineId();
            if (!may.ok) return may.off ? { ok: true } : { ok: false, reason: may.reason };
            const asked = await ask('', { method: 'DELETE' }, null, 'Tynn did not remove it. Look at the page again before you try it again.');
            if (!asked.ok) return asked.off ? { ok: true } : { ok: false, reason: asked.reason };
            if (id !== null) await ports.removed(id);
            return { ok: true };
        },
        addAgain: () => ports.addAgain(),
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
    const no: AccessAnswer = { ok: false, reason: 'Nobody was named.' };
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
        'access.lockMachine': here((api) => api.lock()),
        'access.letIn': here((api, arg) => api.letFewerIn(typeof arg === 'string' ? arg : '')),
        'access.remove': here((api) => api.remove()),
        'access.addAgain': here((api) => api.addAgain()),
    };
}
