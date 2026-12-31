import { clockOff } from '../core/tynn-clock.js';
import { DEVICE_REMOVED, GRANT_UNANSWERED, NOT_ALLOWED } from '../core/relay-connect.js';
import { withTynnVersion } from '../core/tynn-api-version.js';
import type { ServerTransport } from '../core/remote-protocol.js';
import { notReachableOf, type NotReachable } from '../core/not-reachable.js';
import { isTynnTooOld, TynnTooOldError, tynnTooOld } from '../core/tynn-too-old.js';
import { verifyMemberGrant, type GrantCheck, type TynnJwk } from './relay-grant.js';
import { relayHostLink, type RelayHostLinkDeps } from './relay-host.js';
import { REMOVED_FROM_TYNN } from './workstation-identity.js';
import { buildTicketHostHello, type PopJwk, type RelaySocketFactory } from './relay-wire.js';

/**
 * THE TYNN NETWORK, WIRED (Tynn #837 + #838) — the Tynn calls behind the relay's two ends, as Genie 1 made them
 * (`v1:main/backend/tynn.ts` connectable / connectGrant, `host-core/relay-host/service.ts`).
 *
 * A MEMBER asks over the signed-in session: which workstations this person may reach, and a grant for one, bound to
 * this connection's proof key. A HOST asks with its own proof (`Authorization: Workstation …`, never the session): a
 * relay ticket and the relay to dial, Tynn's grant keys, and whether a grant is still active.
 */

type SessionRequest = (path: string, init: { method: 'GET' | 'POST' | 'PUT'; body?: unknown }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** A workstation Tynn says this person can see — reachable (`connectable`) or not. */
export interface TynnWorkstation {
    readonly id: string;
    readonly name: string;
    readonly active: boolean;
    /** Active AND this person is entitled to it. */
    readonly connectable: boolean;
    /** A desktop (rides the shared relay) rather than a cloud box. */
    readonly local: boolean;
    /** owner | grant | invite; `null` when not entitled. */
    readonly source: string | null;
    /**
     * THIS ACCOUNT'S OWN MACHINE (Tynn #757, security): Tynn says `owner` AND that this account registered it
     * (`registered_by_you`). Anything else, a Tynn that does not say included, is shared with you: never filed beside
     * your own machines.
     */
    readonly mine: boolean;
    /**
     * Its Genie is connected to its relay right now (genie#1278 presence): Tynn asks the relay as it lists. `null` = not
     * known (the relay could not be asked, or an older Tynn that does not say). `active` above is the RECORD's state.
     */
    readonly online: boolean | null;
    /** Reached by a share LINK this person opened (Tynn #724, #1299). Listed while it lasts, never `mine`, never remembered. */
    readonly sessionOnly?: true | undefined;
    /** Until when it may be opened again (Tynn #1319), `null` = until it is cancelled. Absent: a Tynn where a link is good for one visit. */
    readonly accessUntil?: string | null | undefined;
    /** Why it is not connected, as Tynn knows it (Tynn #1574). Only for `mine`; absent = connected, or Tynn does not know. */
    readonly notReachable?: NotReachable | undefined;
}

/** `refusedByTynn`: Tynn refused THIS caller (401/404/419 — it never says why), as against Tynn unreachable or broken. */
export type TynnWorkstations = { readonly ok: true; readonly workstations: readonly TynnWorkstation[] } | { readonly ok: false; readonly reason: string; readonly refusedByTynn?: true };

const signedOut = (status: number) => status === 401 || status === 404 || status === 419;

async function tynnSays(res: { status: number; json(): Promise<unknown> }, fallback: string): Promise<string> {
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
    return typeof body?.message === 'string' && body.message !== '' ? body.message : `${fallback} (${res.status})`;
}

/** Genie too old for Tynn (Tynn #1106), thrown by the account or answered as a 426: said as that, never "could not be reached". */
const unreached = (error: unknown): string => isTynnTooOld(error) ? error.message : `Tynn could not be reached (${error instanceof Error ? error.message : String(error)})`;
async function tooOldSaid(res: { status: number; json(): Promise<unknown> }): Promise<string | null> {
    return res.status === 426 ? tynnTooOld(426, await res.json().catch(() => null))?.reason ?? null : null;
}

/**
 * `GET /api/v1/workstations/connectable`, never this machine itself, each once. `thisMachine` is EVERY Tynn identity this
 * machine holds (this-machine.ts): Tynn does not leave the caller out, and one machine can be two records.
 */
export async function connectableWorkstations(request: SessionRequest, thisMachine: ReadonlySet<string>): Promise<TynnWorkstations> {
    let res: Awaited<ReturnType<SessionRequest>>;
    try {
        res = await request('/api/v1/workstations/connectable', { method: 'GET' });
    } catch (error) {
        return { ok: false, reason: unreached(error) };
    }
    const tooOld = await tooOldSaid(res);
    if (tooOld) return { ok: false, reason: tooOld };
    if (signedOut(res.status)) return { ok: false, reason: 'sign in to Tynn to see your workstations', refusedByTynn: true };
    if (!res.ok) return { ok: false, reason: await tynnSays(res, 'Tynn did not list your workstations') };
    const rows = ((await res.json().catch(() => null)) as { workstations?: unknown } | null)?.workstations;
    const byId = new Map<string, TynnWorkstation>();
    for (const row of Array.isArray(rows) ? rows : []) {
        const r = row as Record<string, unknown>;
        if (typeof r.id !== 'string' || thisMachine.has(r.id) || byId.has(r.id)) continue;
        // No entitlement at all: Tynn still lists a machine whose share link was claimed, after its one session is over
        // (tynn.ai #394), with no source and not connectable. It is not this person's to reach, so it is not offered.
        if (typeof r.source !== 'string' || r.source === '') continue;
        // A share LINK this person opened (Tynn #724): marked, and listed so its window can be opened again (#1299). Tynn says it by
        // `share_origin`; since its links last (Tynn #1319), `session_only` is false for them too (Tynn #1382). A Tynn before that says
        // `session_only`, and there one that cannot be opened is over. Now one that is over is not in the answer at all, and one
        // that cannot be opened (its owner locked the machine) still lasts, so it stays, without Open.
        const oneVisit = r.session_only === true, link = oneVisit || r.share_origin === 'link';
        if (oneVisit && r.connectable !== true) continue;
        // Never a link's, whatever the row says: mail between a person's own machines goes by this.
        const mine = !link && r.source === 'owner' && r.registered_by_you === true;
        const why = mine ? notReachableOf(r.not_reachable) : null;
        byId.set(r.id, {
            id: r.id,
            name: typeof r.name === 'string' && r.name !== '' ? r.name : r.id,
            active: r.status === 'active',
            connectable: r.connectable === true,
            local: r.is_local === true,
            source: typeof r.source === 'string' ? r.source : null,
            mine,
            online: typeof r.online === 'boolean' ? r.online : null,
            ...(why ? { notReachable: why } : {}),
            ...(link ? { sessionOnly: true as const } : {}),
            ...(link && 'access_until' in r ? { accessUntil: typeof r.access_until === 'string' ? r.access_until : null } : {}),
        });
    }
    return { ok: true, workstations: [...byId.values()] };
}

/** What Tynn answers for a share link that opens nothing any more (410), in the person's words. */
const LINK_OVER: Readonly<Record<string, string>> = {
    link_expired: 'The share link that opened this machine has expired. Ask its owner for a new one.',
    link_cancelled: 'The owner of this machine cancelled the share link that opened it. Ask them for a new one.',
    link_ended: 'The share link that opened this machine has ended. Ask its owner for a new one.',
};

/** `POST /api/v1/workstations/{id}/connect-grant {pop_jwk}`: the grant and the relay to dial. */
/**
 * `hostPublicKey` (audit M-a, P9.2): the key the workstation enrolled, as Tynn names it with this grant (SPKI DER,
 * base64). The member checks the host against it and nothing else (relay-e2e.ts); `null` = Tynn named none, and the
 * member then refuses, in words, before it dials.
 */
export async function mintConnectGrant(request: SessionRequest, workstationId: string, popJwk: PopJwk): Promise<{ ok: true; token: string; relayEndpoint: string; hostPublicKey: string | null } | { ok: false; reason: string; refusedByTynn?: true; /** Tynn knows this person, and their access there reaches nothing any more. */ accessEnded?: true; /** It was busy or faulty: not a no (Tynn #1587). */ unanswered?: true; /** The Genie on this computer has to sign in to Tynn (Tynn #1654). */ signIn?: true }> {
    let res: Awaited<ReturnType<SessionRequest>>;
    try {
        res = await request(`/api/v1/workstations/${encodeURIComponent(workstationId)}/connect-grant`, { method: 'POST', body: { pop_jwk: popJwk } });
    } catch (error) {
        return { ok: false, reason: unreached(error) };
    }
    const tooOld = await tooOldSaid(res);
    if (tooOld) return { ok: false, reason: tooOld };
    // Since tynn.ai#303 an unauthenticated OR unentitled request is one 404: Tynn no longer says which.
    if (signedOut(res.status)) return { ok: false, reason: 'Tynn did not give this machine a way in: sign in to Tynn, and check the workstation is shared with you', refusedByTynn: true, signIn: true };
    if (!res.ok) {
        const said = (await res.json().catch(() => null)) as { error?: unknown } | null;
        // A share link that is over (Tynn #1319) is said as what became of it, and ends here as access that is taken away does.
        const over = res.status === 410 && typeof said?.error === 'string' ? LINK_OVER[said.error] : undefined;
        const ended = over !== undefined || (res.status === 403 && said?.error === 'workspace_out_of_scope');
        const unanswered = res.status === 408 || res.status === 429 || res.status >= 500;
        return { ok: false, reason: over ?? await tynnSays({ status: res.status, json: async () => said }, 'Tynn refused a connection'), ...(ended ? { accessEnded: true as const } : {}), ...(unanswered ? { unanswered: true as const } : {}), ...(said?.error === 'device_removed' ? { signIn: true as const } : {}) };
    }
    const body = (await res.json().catch(() => null)) as { token?: unknown; relay_endpoint?: unknown; host_public_key?: unknown } | null;
    if (typeof body?.token !== 'string' || typeof body.relay_endpoint !== 'string' || body.relay_endpoint === '') return { ok: false, reason: 'Tynn answered without a grant and a relay' };
    return { ok: true, token: body.token, relayEndpoint: body.relay_endpoint, hostPublicKey: typeof body.host_public_key === 'string' && body.host_public_key !== '' ? body.host_public_key : null };
}

/** Tynn's answer to a machine that was taken off it (Tynn #1321): this status with this word, and nothing else, is that. */
export class WorkstationRemovedError extends Error {}
export const saysRemoved = (status: number, body: unknown): boolean => status === 410 && typeof body === 'object' && body !== null && (body as { error?: unknown }).error === 'workstation_removed';

/** Tynn did not say whether a grant still holds: it was busy, faulty or not reached (Tynn #1587). Not a yes, and not a no. */
export class TynnUnansweredError extends Error {}

export interface RelayHostPorts {
    ticket(): Promise<{ ticket: string; relayEndpoint: string }>;
    keys(): Promise<TynnJwk[]>;
    /** Whether Tynn says the grant still holds, or that its device was removed; throws {@link TynnUnansweredError} when it does not say. */
    introspect(token: string): Promise<boolean | 'device removed'>;
}

/** The host's own calls to Tynn: its proof header, no session, no cookies. */
export function relayHostPorts(input: { tynnHost: string; workstationId: string; authHeader: () => string | Promise<string>; fetch: (url: string, init?: RequestInit) => Promise<Response>; /** Nobody sits at this machine, so nobody is asked to set its clock. */ cloud?: boolean; now?: () => number }): RelayHostPorts {
    const base = input.tynnHost.replace(/\/+$/, '');
    return {
        async ticket() {
            let res: Response;
            try {
                res = await input.fetch(`${base}/api/v1/workstations/${encodeURIComponent(input.workstationId)}/relay-ticket`, { method: 'POST', headers: withTynnVersion({ accept: 'application/json', authorization: await input.authHeader() }) });
            } catch (error) {
                throw new Error(`Tynn could not be reached (${error instanceof Error ? error.message : String(error)})`);
            }
            const body = (await res.json().catch(() => ({}))) as { ticket?: unknown; relay_endpoint?: unknown; message?: unknown };
            const tooOld = tynnTooOld(res.status, body);
            if (tooOld) throw new TynnTooOldError(tooOld);
            if (saysRemoved(res.status, body)) throw new WorkstationRemovedError(REMOVED_FROM_TYNN);
            // Tynn tells a proof from a wrong clock no more than it tells a stranger; the person who can set it right is told here (Tynn #1574).
            const clock = clockOff(res.status, res.headers.get('date'), (input.now ?? Date.now)());
            if (clock) throw new Error(`This ${input.cloud ? 'workstation' : 'computer'}'s clock is ${clock.by} ${clock.ahead ? 'ahead' : 'behind'}, so Tynn does not accept its sign-in.${input.cloud ? '' : ' Set the clock right.'}`);
            if (!res.ok || typeof body.ticket !== 'string' || typeof body.relay_endpoint !== 'string') {
                throw new Error(typeof body.message === 'string' && body.message !== '' ? body.message : `Tynn refused a relay ticket (${res.status})`);
            }
            return { ticket: body.ticket, relayEndpoint: body.relay_endpoint };
        },
        async keys() {
            const res = await input.fetch(`${base}/api/v1/workstations/grants/public-keys`, { headers: withTynnVersion({ accept: 'application/json' }) });
            const body = (await res.json()) as { keys?: unknown };
            // A busy Tynn publishes no keys here: that is no list, not an empty one (Tynn #1587).
            if (!res.ok || !Array.isArray(body.keys)) throw new Error(`Tynn did not answer with its grant keys (${res.status})`);
            return body.keys as TynnJwk[];
        },
        async introspect(token) {
            let res: Response;
            try {
                res = await input.fetch(`${base}/api/v1/workstations/grants/introspect`, { method: 'POST', headers: withTynnVersion({ 'content-type': 'application/json', accept: 'application/json' }), body: JSON.stringify({ token }) });
            } catch (error) {
                throw new TynnUnansweredError(error instanceof Error ? error.message : String(error));
            }
            if (res.status === 408 || res.status === 429 || res.status >= 500) throw new TynnUnansweredError(`Tynn answered ${res.status}`);
            const said = (await res.json().catch(() => null)) as { active?: unknown; device_removed?: unknown } | null;
            // A 200 that cannot be read, or that does not speak of the grant, is some page in between: no answer. Any other that does not say active is a no.
            if (res.status === 200 && typeof said?.active !== 'boolean' && said?.device_removed !== true) throw new TynnUnansweredError('Tynn answered with something that says nothing about the grant');
            return said?.active === true || (said?.device_removed === true && 'device removed');
        },
    };
}

/** Tynn's signature first (keys fetched again once for a new key id), then still active — a forged grant never asks. */
export function grantValidator(input: { workstationId: string; keys: () => Promise<TynnJwk[]>; introspect: RelayHostPorts['introspect'] }): (token: string) => Promise<GrantCheck> {
    let keys: TynnJwk[] | null = null;
    /** Whether Tynn gave its keys; if not, those known before stay. */
    const refresh = async () => { try { keys = await input.keys(); return true; } catch { return false; } };
    return async (token) => {
        if (keys === null) await refresh();
        let check = verifyMemberGrant(token, { keys: keys ?? [], workstationId: input.workstationId });
        if (!check.ok && check.reason === 'unknown signing key') {
            // Its key is not known because the list could not be read (Tynn may sign with a new one): no answer, not a no (Tynn #1587).
            if (!await refresh()) return { ok: false, reason: GRANT_UNANSWERED, unanswered: true };
            check = verifyMemberGrant(token, { keys: keys ?? [], workstationId: input.workstationId });
        }
        if (!check.ok) return check;
        try {
            const holds = await input.introspect(token);
            return holds === true ? check : { ok: false, reason: holds === 'device removed' ? DEVICE_REMOVED : NOT_ALLOWED, refusedByTynn: true };
        } catch {
            return { ok: false, reason: GRANT_UNANSWERED, unanswered: true };
        }
    };
}

export type RelayHostStatus =
    | { readonly state: 'off' }
    | { readonly state: 'connecting' }
    | { readonly state: 'reachable'; readonly relay: string }
    /** The link was up and was lost at `since` (epoch ms), for `reason`; it is being redialled (Tynn #940). */
    | { readonly state: 'reconnecting'; readonly since: number; readonly reason: string }
    /** `last`: Genie does not try again by itself; the reason says what has to be done. */
    | { readonly state: 'unavailable'; readonly reason: string; readonly last?: true };

export interface RelayHostHandle {
    status(): RelayHostStatus;
    stop(): void;
    /** Re-check every live session's grant with Tynn now, rather than at the next timer (a link was just revoked): one Tynn does not confirm ends. */
    revalidate(): Promise<void>;
}

/**
 * This Genie reachable over the Tynn relay: the first ticket names the relay; the link dials it with that ticket and
 * asks for a fresh one on every redial. The link is handed to `attach` (RemoteHost's transports) while it lives.
 */
export function startRelayHost(input: {
    ports: RelayHostPorts;
    socket: RelaySocketFactory;
    workstationId: string;
    fingerprint: string;
    sign: (data: Buffer) => Buffer | Promise<Buffer>;
    /** The Tynn account signed in on this machine (Tynn #757): the only one admitted as the owner. */
    signedInHere: () => string | null;
    attach?: (transport: ServerTransport) => () => void;
    onStatus?: (status: RelayHostStatus) => void;
    /** Tynn answered that this machine was removed (Tynn #1293): the link has ended and is not dialled again. */
    onRemoved?: () => void;
    /** Whether this workstation has that relationship (Tynn #1556): what mail of a contact's workstation is let in by. */
    knowsContact?: import('./relay-grant.js').KnowsContact;
    /** Tynn's last word on this machine is that it lets only the owner's machines and share links in (Tynn #1293). */
    restrictedNow?: () => boolean;
    reconnect?: { minMs: number; maxMs: number };
    /** How long to wait before asking Tynn again for a first ticket that failed: doubling from `minMs` up to `maxMs`. */
    ticketRetry?: { minMs: number; maxMs: number };
    log?: (message: string) => void;
    /** This host's `.gen` sites for the owner's windows elsewhere (relay-site.ts `dialFrontDoor`). */
    site?: RelayHostLinkDeps['site'];
}): RelayHostHandle {
    let status: RelayHostStatus = { state: 'connecting' };
    let stopped = false;
    let link: ReturnType<typeof relayHostLink> | null = null;
    let detach: (() => void) | null = null;
    const set = (next: RelayHostStatus) => {
        status = next;
        input.onStatus?.(next);
    };
    set({ state: 'connecting' });

    // A FIRST TICKET THAT FAILS IS ASKED FOR AGAIN (Tynn issue #707): a host runs with nobody at it, so a Tynn that was
    // unreachable when the link started must not leave it off until someone toggles remote access. Said in the log.
    const retry = input.ticketRetry ?? { minMs: 5_000, maxMs: 5 * 60_000 };
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const firstTicket = (attempt: number): Promise<{ ticket: string; relayEndpoint: string } | null> => input.ports.ticket().catch(async (error: unknown) => {
        if (stopped) return null;
        const reason = error instanceof Error ? error.message : String(error);
        // Too old for Tynn (Tynn #1106): asking again cannot help until Genie is updated. Said, and not asked again.
        if (isTynnTooOld(error)) { set({ state: 'unavailable', reason, last: true }); input.log?.(`unavailable: ${reason} (not asking Tynn again until Genie is updated)`); return null; }
        // Taken off Tynn (Tynn #1293): asking again cannot help until somebody adds it again.
        if (error instanceof WorkstationRemovedError) { set({ state: 'unavailable', reason, last: true }); input.log?.('unavailable: this machine was removed from Tynn'); input.onRemoved?.(); return null; }
        const wait = Math.min(retry.maxMs, retry.minMs * 2 ** attempt);
        set({ state: 'unavailable', reason });
        input.log?.(`unavailable: ${reason} (asking Tynn again in ${Math.round(wait / 1000)} s)`);
        await new Promise<void>((resolve) => { retryTimer = setTimeout(resolve, wait); });
        retryTimer = null;
        return stopped ? null : firstTicket(attempt + 1);
    });

    void (async () => {
        const first = await firstTicket(0);
        if (stopped || first === null) return;
        let pending: { ticket: string } | null = first;
        const relay = first.relayEndpoint;
        link = relayHostLink({
            socket: input.socket,
            relayUrl: relay,
            workstationId: input.workstationId,
            // The enrolled key: what the end-to-end handshake proves this host by (relay-e2e.ts).
            fingerprint: input.fingerprint,
            sign: input.sign,
            // The first dial uses the ticket already fetched; every redial asks Tynn again.
            hello: async () => {
                const t = pending ?? (await input.ports.ticket().catch((error: unknown) => {
                    // A redial refused as too old (Tynn #1106) ends the link: no redial can be served until Genie is updated.
                    // So does one that was taken off Tynn (Tynn #1293), until somebody adds it again.
                    if ((isTynnTooOld(error) || error instanceof WorkstationRemovedError) && !stopped) {
                        stopped = true;
                        set({ state: 'unavailable', reason: error.message, last: true });
                        input.log?.(`unavailable: ${error.message}${isTynnTooOld(error) ? ' (not asking Tynn again until Genie is updated)' : ''}`);
                        if (error instanceof WorkstationRemovedError) input.onRemoved?.();
                        queueMicrotask(() => { link?.close(); detach?.(); detach = null; });
                    }
                    throw error;
                }));
                pending = null;
                return buildTicketHostHello({ ticket: t.ticket, workstationId: input.workstationId, fingerprint: input.fingerprint, sign: input.sign });
            },
            validateGrant: grantValidator({ workstationId: input.workstationId, keys: () => input.ports.keys(), introspect: (t) => input.ports.introspect(t) }),
            signedInHere: input.signedInHere,
            ...(input.knowsContact ? { knowsContact: input.knowsContact } : {}),
            ...(input.restrictedNow ? { restrictedNow: input.restrictedNow } : {}),
            ...(input.reconnect ? { reconnect: input.reconnect } : {}),
            ...(input.site ? { site: input.site } : {}),
            onState: (state, detail) => {
                if (stopped) return;
                if (state === 'open') set({ state: 'reachable', relay });
                // A link that was up and is lost is RECONNECTING since it was lost (Tynn #940), through every redial and
                // refusal until it is up again; one that never came up is unavailable, in the words it was refused in.
                else if (state === 'closed' && detail && status.state === 'reachable') set({ state: 'reconnecting', since: Date.now(), reason: detail });
                else if (state === 'closed' && detail && status.state === 'reconnecting') { if (status.reason !== detail) set({ ...status, reason: detail }); }
                else if (state === 'closed' && detail) set({ state: 'unavailable', reason: detail });
                else if (state === 'connecting' && status.state !== 'unavailable' && status.state !== 'reconnecting') set({ state: 'connecting' });
            },
            ...(input.log ? { log: input.log } : {}),
        });
        detach = input.attach?.(link) ?? null;
        link.connect();
    })();

    return {
        status: () => status,
        revalidate: async () => { await link?.revalidate(); },
        stop() {
            stopped = true;
            if (retryTimer) clearTimeout(retryTimer);
            link?.close();
            detach?.();
            detach = null;
            set({ state: 'off' });
        },
    };
}
