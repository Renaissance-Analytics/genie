import { randomUUID } from 'node:crypto';
import { TYNN_ROLE_RESTRICTED, effectiveRoleOf, type TynnRole } from '../core/tynn-role.js';
import type { TynnWorkstationState } from '../renderer/features.js';
import type { RelayHostHandle, RelayHostStatus } from './tynn-network.js';
import { TynnUnreached } from './tynn-unreached.js';
import type { LegacyIdentity } from './workstation-identity.js';
import type { readWorkstationRole } from './workstation-role-reader.js';
import type { WorkstationPort } from './workstation-service.js';

type TynnRequest = Parameters<typeof readWorkstationRole>[0];

/**
 * THIS MACHINE ON THE TYNN RELAY, AS A HOST (Tynn #410, host split P5d.3; the host side of `genie.relay-host`). Its
 * registration with Tynn, the role Tynn gives it, and the relay link run in genie-host, so a client reaches this machine with
 * every window closed. A window reads them through its replica and hands over Genie 1's record, which only it can open.
 */
export interface RelayHostServicePorts {
    /** The Tynn account in use, once it is open. */
    readonly account: () => { host(): string; status(): { signedIn: boolean; tooOld?: { readonly reason: string } }; readonly request: TynnRequest } | null;
    readonly workstation: Pick<WorkstationPort, 'identity' | 'ensure' | 'legacyDone' | 'markRemoved' | 'addAgain'>;
    /** This machine has its own key and its own sign-in (Tynn #1567): it is reached whether or not that sign-in stands. */
    readonly managed?: boolean;
    /** The `remote_access` setting. */
    readonly enabled: () => boolean;
    /** Tynn's role for this sign-in. `unbound`: Tynn answered, and this sign-in is not bound to a workstation (its own null). */
    readonly readRole: (request: TynnRequest) => Promise<TynnRole | null | { readonly role: TynnRole | null; readonly unbound?: boolean; /** Whether this is a cloud machine; absent = Tynn did not say. */ readonly cloud?: boolean | undefined; /** Tynn's answer says the machine of this sign-in is removed; its id when it names one. */ readonly removed?: { readonly workstationId: string | null } | undefined }>;
    /** Settles once this machine can let people in (Tynn #1732): Tynn may answer before, and the link waits for it. Absent = it can. */
    readonly ready?: Promise<void>;
    /** Start the link on this identity (`startRelayHost`, wired in genie-host). */
    readonly start: (input: { host: string; workstationId: string; fingerprint: string; onStatus: (status: RelayHostStatus) => void }) => RelayHostHandle;
    readonly onChange: () => void;
    /** Tynn's word on whether this is a cloud machine is another than before (Tynn #1323). Not in the view, so no window is told by it. */
    readonly onCloud?: (cloud: boolean) => void;
    /** A timer, for reading the role again when Tynn did not answer. Absent = only the callers' own reads. */
    readonly schedule?: (ms: number, fn: () => void) => () => void;
}

/** How long before the role is read again after no answer: 5 s, 15 s, 1 min, then every 5 min until Tynn answers. */
const ROLE_RETRY_MS = [5_000, 15_000, 60_000, 300_000] as const;

export interface RelayHostView {
    readonly workstation: TynnWorkstationState | null;
    readonly role: TynnRole | null;
    /** What Tynn answered, `null` = no answer yet: what a window shows, and what tells a host from "not known". */
    readonly said?: TynnRole | null;
    /** Why the role is not known, in words a person can act on, when genie-host knows; `null` = a read that got no answer. */
    readonly unknownWhy?: string | null;
    readonly relay: RelayHostStatus;
    /**
     * WHICH VIEW THIS IS (Tynn #656): this genie-host's run, and how many changes it had told when the view was taken. A
     * window keeps the newest: a call's reply settles a turn after the read that carried it, so an event that came in the
     * same read — a first ticket failing just after `register` answered "connecting" — was overwritten by the older reply,
     * and the window said "connecting" for good while genie-host said "unavailable".
     */
    readonly epoch: string;
    readonly rev: number;
}

export class RelayHostService {
    readonly #ports: RelayHostServicePorts;
    #workstation: TynnWorkstationState | null = null;
    /** Restricted until Tynn's first answer (fail closed): what connecting out is gated on. */
    #role: TynnRole | null = TYNN_ROLE_RESTRICTED;
    /**
     * What Tynn SAID, and nothing else: what a window shows (beta.61.1). A primary machine whose read had not answered, or had failed,
     * was shown as restricted and lost its host picker; showing is not the boundary (Tynn refuses a restricted one, and connecting out
     * still reads `#role`).
     */
    #said: TynnRole | null = null;
    #unbound = false;
    #cloud: boolean | null = null;
    #retries = 0;
    #registerRetries = 0;
    #registerWaiting = false;
    #retryWaiting = false;
    #cancelRetry: () => void = () => {};
    #relay: RelayHostStatus = { state: 'off' };
    #handle: RelayHostHandle | null = null;
    #relayFor: string | null = null;
    #registering: Promise<void> | null = null;
    #legacy: LegacyIdentity | null = null;
    #again = false;
    #ready: boolean;
    /** Which start of the link is the newest, and how its next try is called off. */
    #start = 0;
    #cancelBegin: () => void = () => {};
    readonly #epoch = randomUUID();
    #rev = 0;

    constructor(ports: RelayHostServicePorts) {
        this.#ports = ports;
        this.#ready = ports.ready === undefined;
        void ports.ready?.then(() => { this.#ready = true; return this.apply(); });
    }

    status(): RelayHostView { return { workstation: this.#workstation, role: this.#role, said: this.#said, unknownWhy: this.unknownWhy(), relay: this.#relay, epoch: this.#epoch, rev: this.#rev }; }

    /** Every change is numbered before the windows are told, so the view they are sent is newer than any taken before it. */
    #changed(): void {
        this.#rev += 1;
        this.#ports.onChange();
    }

    /** Why connecting out cannot be decided, when it is not "Tynn did not answer" (beta.61.1): true words, with what to do. */
    unknownWhy(): string | null {
        if (this.#said !== null || this.#role === null) return null;
        if (this.#workstation && !this.#workstation.registered) return `This machine is not registered with Tynn, so it did not connect: ${this.#workstation.reason}`;
        if (this.#unbound) return 'Tynn says this sign-in is not attached to this workstation yet, so Genie did not connect. Genie is attaching it again; try again in a moment. If this stays, sign out of Tynn in Genie and sign in again.';
        return null;
    }
    said(): TynnRole | null { return this.#said; }
    role(): TynnRole | null { return this.#role; }
    /** Whether this is a cloud machine, by Tynn's last word on it (Tynn #1323); `null` = it never said. No answer and no sign-in change nothing: it is the same machine. */
    cloud(): boolean | null { return this.#cloud; }

    /** Register with the Tynn in use, one at a time. Genie 1's record arriving during a run gets a run of its own. */
    register(legacy: LegacyIdentity | null = null): Promise<void> {
        if (legacy) { this.#legacy = legacy; this.#again = this.#registering !== null; }
        this.#registering ??= (async () => {
            do { this.#again = false; await this.#registerOnce(); } while (this.#again);
        })().finally(() => { this.#registering = null; });
        return this.#registering;
    }

    async #registerOnce(): Promise<void> {
        const account = this.#ports.account();
        if (!account) return;
        const host = account.host();
        const now = account.status();
        if (!now.signedIn && !this.#ports.managed) {
            // Too old for Tynn (Tynn #1106) is said as that: signing in again would not help.
            this.#workstation = { registered: false, reason: now.tooOld?.reason ?? 'sign in to Tynn to register this machine', role: null };
        } else {
            // Kept until a registration WITH it succeeds (the security review of #2120): one that fails tries it again.
            const legacy = this.#legacy;
            const settled = legacy ? await this.#ports.workstation.legacyDone(host).catch(() => null) : null;
            const result = await this.#ports.workstation.ensure({ host, legacy: legacy && legacy.workstationId !== settled ? legacy : null })
                .catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error), ...(error instanceof TynnUnreached ? { unreached: { proxy: error.wrongProxy } } : {}) }));
            // Not registered (a key that could not be read, Tynn not reached): tried again by itself, backing off.
            // One that was removed is not (Tynn #1293): only a person adds it again.
            const removed = !result.ok && 'removed' in result && result.removed === true;
            if (removed) this.#registerRetries = 0; else if (!result.ok) this.#registerLater(); else { this.#registerRetries = 0; if (this.#legacy === legacy) this.#legacy = null; }
            this.#workstation = result.ok ? { registered: true, host, workstationId: result.workstationId, role: this.#said } : { registered: false, reason: result.reason, ...(removed ? { removed: true as const } : {}), ...('unreached' in result && result.unreached ? { unreached: result.unreached } : {}), role: this.#said };
        }
        await this.readRole();
        await this.apply();
        this.#changed();
    }

    /** Tynn said that this machine, by this id, is removed (Tynn #1293): kept, its link to Tynn ends, and it is not registered again by itself. */
    async removed(workstationId: string): Promise<void> {
        const host = this.#ports.account()?.host();
        if (host === undefined) return;
        await this.#ports.workstation.markRemoved?.(host, workstationId);
        await this.#registerAnew();
    }

    async addAgain(): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
        const account = this.#ports.account();
        if (!account || !account.status().signedIn) return { ok: false, reason: 'Sign in to Tynn to add this machine again.' };
        const added = await this.#ports.workstation.addAgain?.(account.host());
        if (!added?.ok) return { ok: false, reason: added?.reason ?? 'This Genie cannot add it again.' };
        await this.#registerAnew();
        return { ok: true };
    }

    /** A registration that began before what was just learned does not have the last word. */
    async #registerAnew(): Promise<void> {
        this.#again = this.#registering !== null;
        await this.register();
    }

    /** Tynn has just made this machine one that lets fewer in (Tynn #1293): known without asking, so no failed read keeps anybody in. */
    nowRestricted(): void {
        this.#role = TYNN_ROLE_RESTRICTED;
        this.#said = TYNN_ROLE_RESTRICTED;
        this.#unbound = false;
        if (this.#workstation) this.#workstation = { ...this.#workstation, role: TYNN_ROLE_RESTRICTED };
        this.#changed();
    }

    /** What Tynn says this machine is: Tynn's answer only; signed in, no answer is restricted. */
    async readRole(): Promise<void> {
        const account = this.#ports.account();
        const signedIn = account?.status().signedIn === true;
        // A read that fails is no answer: connecting out fails closed, and nothing is said in the window's name.
        const answer = signedIn && account ? await this.#ports.readRole((path, init) => account.request(path, init)).catch(() => null) : null;
        const role = answer !== null && typeof answer === 'object' ? answer.role : answer;
        const unbound = answer !== null && typeof answer === 'object' && answer.unbound === true && role === null;
        const cloud = answer !== null && typeof answer === 'object' ? answer.cloud : undefined;
        if (cloud !== undefined && cloud !== this.#cloud) { this.#cloud = cloud; this.#ports.onCloud?.(cloud); }
        const next = signedIn ? effectiveRoleOf({ signedIn: true, role }) : effectiveRoleOf({ signedIn: false });
        // Signed in and unanswered: read again by itself, backing off, so a slow or failed first read is not the session's.
        if (signedIn && role === null) this.#readRoleLater();
        else { this.#retries = 0; this.#cancelRetry(); this.#cancelRetry = () => {}; this.#retryWaiting = false; }
        const gone = answer !== null && typeof answer === 'object' ? answer.removed : undefined, here = this.#workstation?.registered ? this.#workstation.workstationId : null;
        // Not waited for: a registration that is under way reads the role itself.
        if (gone && here !== null && (gone.workstationId === null || gone.workstationId === here)) void this.removed(here).catch(() => {});
        if (next === this.#role && role === this.#said && unbound === this.#unbound) return;
        this.#role = next;
        this.#said = role;
        this.#unbound = unbound;
        if (this.#workstation) this.#workstation = { ...this.#workstation, role };
        this.#changed();
    }

    #registerLater(): void {
        if (!this.#ports.schedule || this.#registerWaiting) return;
        this.#registerWaiting = true;
        const wait = ROLE_RETRY_MS[Math.min(this.#registerRetries, ROLE_RETRY_MS.length - 1)]!;
        this.#registerRetries += 1;
        this.#ports.schedule(wait, () => { this.#registerWaiting = false; void this.register().catch(() => {}); });
    }

    #readRoleLater(): void {
        if (!this.#ports.schedule || this.#retryWaiting) return;
        this.#retryWaiting = true;
        const wait = ROLE_RETRY_MS[Math.min(this.#retries, ROLE_RETRY_MS.length - 1)]!;
        this.#retries += 1;
        // With a workstation on record, no role may mean this sign-in is not bound to it: register again (its proof attaches
        // it), which reads the role again. With none, only the read.
        this.#cancelRetry = this.#ports.schedule(wait, () => {
            this.#retryWaiting = false;
            if (this.#workstation?.registered) void this.register().catch(() => {}); else void this.readRole();
        });
    }

    /** The link follows the switch and the registration: on while `remote_access` is on, this machine is registered and can let people in. */
    async apply(): Promise<void> {
        const registered = this.#workstation?.registered ? this.#workstation : null;
        const want = this.#ready && registered && this.#ports.account() && this.#ports.enabled() ? `${registered.host} ${registered.workstationId}` : null;
        if (want === this.#relayFor) return;
        this.#stopLink();
        this.#relayFor = want;
        if (!want || !registered) { this.#changed(); return; }
        this.#relay = { state: 'connecting' };
        this.#changed();
        await this.#begin(registered.host, this.#start, 0);
    }

    /** Start the link on this machine's own key. One that cannot be read is said and read again; only the newest start goes on (Tynn #1732). */
    async #begin(host: string, start: number, tries: number): Promise<void> {
        let why = '';
        const identity = await this.#ports.workstation.identity(host).catch((error: unknown) => { why = ` (${error instanceof Error ? error.message : String(error)})`; return null; });
        if (this.#start !== start) return;
        if (!identity) {
            this.#relay = { state: 'unavailable', reason: `Genie could not read this machine’s key${why}. It tries again by itself.` };
            this.#cancelBegin = this.#ports.schedule?.(ROLE_RETRY_MS[Math.min(tries, ROLE_RETRY_MS.length - 1)]!, () => { if (this.#start === start) void this.#begin(host, start, tries + 1); }) ?? (() => {});
            this.#changed();
            return;
        }
        this.#handle = this.#ports.start({
            host, workstationId: identity.workstationId, fingerprint: identity.fingerprint,
            onStatus: (status) => { this.#relay = status; this.#changed(); },
        });
        this.#changed();
    }

    stop(): void {
        this.#stopLink();
        this.#relayFor = null;
        this.#changed();
    }

    #stopLink(): void {
        this.#start += 1;
        this.#cancelBegin();
        this.#cancelBegin = () => {};
        this.#handle?.stop();
        this.#handle = null;
        this.#relay = { state: 'off' };
    }

    /** Whom this machine lets in changed here: who it no longer does is out now, and nobody is asked about the others. */
    judge(): void {
        this.#handle?.judge();
    }

    /** From a local window, over `engine.relayHost`; `start`, `stop` and `health` are the handlers `genie.relay-host` names. */
    async call(method: string, args: readonly unknown[]): Promise<unknown> {
        switch (method) {
            case 'status': return this.status();
            case 'register': await this.register((args[0] ?? null) as LegacyIdentity | null); return this.status();
            case 'readRole': await this.readRole(); return this.#role;
            case 'revalidate': await this.#handle?.revalidate(); return true;
            case 'start': await this.apply(); return this.status();
            case 'stop': this.stop(); return this.status();
            case 'health': return { registered: this.#workstation?.registered === true, role: this.#role, relay: this.#relay.state };
            default: throw new Error(`The relay host has no ${method}.`);
        }
    }
}
