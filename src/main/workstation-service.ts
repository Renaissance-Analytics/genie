import { GIVEN_IDENTITY } from './managed-machine.js';
import { addWorkstationAgain, buildWorkstationAuthHeader, ensureWorkstation, identityFrom, REMOVED_FROM_TYNN, registerWorkstationAgain, type RegisterAgainResult, type EnsureWorkstationPorts, type EnsureWorkstationResult, type IdentityStore, type LegacyIdentity, type WorkstationIdentity } from './workstation-identity.js';

/**
 * THIS MACHINE'S KEY, AND WHAT IT SIGNS, ARE THE HOST'S (P3.4; plan §13). The relay lives in the window until P5, so a window asks the host to sign. No method returns the key, and an
 * unlisted method is refused. The window sends one thing the other way: Genie 1's record of this machine, which only it can open, until that record is settled with Tynn.
 */
export interface WorkstationServiceOptions {
    readonly store: IdentityStore;
    readonly request: EnsureWorkstationPorts['request'];
    readonly host: () => string;
    readonly hostname: () => string;
    readonly machineKey: () => Promise<string | null>;
    /** This machine was given its identity when it was made (Tynn #1567; managed-machine.ts): it is that one, and is never registered. */
    readonly managed?: boolean;
    /** The clock; absent = the system's. */
    readonly now?: () => number;
    /** What each registration sent and what Tynn answered, for the lifecycle log (beta.61.1). */
    readonly log?: (line: string) => void;
    /** Whether Tynn says, to a call signed with this header, that the machine was removed (Tynn #1293). No answer, and any other one, is `false`. */
    readonly removedAtTynn?: (host: string, workstationId: string, authHeader: string) => Promise<boolean>;
}

/** The answers a window, or a window's own engine, reads. */
export interface WorkstationPort {
    identity(host: string): Promise<{ readonly workstationId: string; readonly fingerprint: string } | null>;
    sign(host: string, data: Buffer): Promise<Buffer>;
    authHeader(host: string): Promise<string>;
    ensure(options: { readonly host: string; readonly legacy?: LegacyIdentity | null }): Promise<EnsureWorkstationResult>;
    legacyDone(host: string): Promise<string | null>;
    /** Tynn said that this machine, as it was known there, is removed (Tynn #1293): kept until it is added again. */
    markRemoved?(host: string, workstationId: string): Promise<void>;
    addAgain?(host: string): Promise<EnsureWorkstationResult>;
    /** Tynn said that this machine was removed, and it was not added again since. */
    isRemoved?(host: string): Promise<boolean>;
}

export class WorkstationService implements WorkstationPort {
    readonly #options: WorkstationServiceOptions;
    /** Read once per key: making one parses it, and signing happens at each relay hello and ticket. */
    readonly #identities = new Map<string, { pem: string; identity: WorkstationIdentity }>();

    constructor(options: WorkstationServiceOptions) { this.#options = options; }

    async #identity(host: string): Promise<WorkstationIdentity | null> {
        const stored = await this.#options.store.read(host);
        if (!stored) { this.#identities.delete(host); return null; }
        const held = this.#identities.get(host);
        if (held?.pem === stored.privateKeyPem) return held.identity;
        const identity = identityFrom(stored);
        this.#identities.set(host, { pem: stored.privateKeyPem, identity });
        return identity;
    }

    async #must(host: string): Promise<WorkstationIdentity> {
        const identity = await this.#identity(host);
        if (!identity) throw new Error('This machine is not registered with that Tynn.');
        return identity;
    }

    async identity(host: string): Promise<{ workstationId: string; fingerprint: string } | null> {
        const identity = await this.#identity(host);
        return identity ? { workstationId: identity.workstationId, fingerprint: identity.fingerprint } : null;
    }

    /** The identity while Tynn still has this machine: one that was removed there is no workstation, though its key is still here (Tynn #1293). */
    async standing(host: string): Promise<{ workstationId: string; fingerprint: string } | null> { return (await this.#isRemoved(host)) ? null : this.identity(host); }

    async sign(host: string, data: Buffer): Promise<Buffer> { return (await this.#must(host)).sign(data); }
    async authHeader(host: string): Promise<string> { return (await this.#must(host)).authHeader(); }

    /*
     * ONE REGISTRATION AT A TIME, AND NO PROOF TWICE (beta.61.1). Tynn takes a re-attach proof once, and a request whose
     * proof it does not accept is the same machine registering unproven: restricted. The proof signs a time in whole seconds,
     * so two registrations in one second were one proof. Each waits for the one before, and each proof's second is its own.
     */
    #registering: Promise<unknown> = Promise.resolve();
    #lastProofSecond = 0;

    ensure(options: { readonly host: string; readonly legacy?: LegacyIdentity | null }): Promise<EnsureWorkstationResult> {
        const run = this.#registering.then(() => this.#ensureOne(options));
        this.#registering = run.catch(() => {});
        return run;
    }

    /** What was removed and could not be written down is still not put back while this host runs. */
    readonly #removed = new Set<string>();
    async #isRemoved(host: string): Promise<boolean> { return this.#removed.has(host) || (await this.#options.store.removed?.(host)) === true; }
    isRemoved(host: string): Promise<boolean> { return this.#isRemoved(host); }
    async #keepRemoved(host: string, workstationId: string): Promise<void> {
        if ((await this.#options.store.recorded?.(host)) !== workstationId) return;
        this.#removed.add(host);
        this.#options.log?.(`tynn registration: Tynn says workstation ${workstationId} was removed; it stays off until it is added again`);
        await this.#options.store.markRemoved?.(host, workstationId).catch((error: unknown) => this.#options.log?.(`tynn registration: that could not be written down: ${error instanceof Error ? error.message : String(error)}`));
    }

    async #ensureOne(options: { readonly host: string; readonly legacy?: LegacyIdentity | null }): Promise<EnsureWorkstationResult> {
        if (this.#options.managed) {
            const given = await this.recorded(options.host);
            return given !== null ? { ok: true, status: 'exists', workstationId: given } : { ok: false, reason: GIVEN_IDENTITY };
        }
        // Off Tynn until somebody adds it again (Tynn #1293): not asked, not registered.
        if (await this.#isRemoved(options.host)) return { ok: false, removed: true, reason: REMOVED_FROM_TYNN };
        const result = await ensureWorkstation(this.#ports(options));
        if (!result.ok && result.removed) await this.#keepRemoved(options.host, (await this.#options.store.recorded?.(options.host)) ?? '');
        return result;
    }

    #ports(options: { readonly host: string; readonly legacy?: LegacyIdentity | null }): EnsureWorkstationPorts {
        const legacy = options.legacy ?? null;
        const clock = this.#options.now ?? Date.now;
        const request: EnsureWorkstationPorts['request'] = async (path, init) => {
            if (path !== '/api/v1/workstations/self-register') return this.#options.request(path, init);
            const proof = (init.body as { proof?: { workstation_id?: unknown } } | undefined)?.proof;
            const sent = proof ? `proved (${String(proof.workstation_id)})` : 'unproven (nothing on record)';
            try {
                const res = await this.#options.request(path, init);
                if (!res.ok) {
                    // Tynn's own code and reason when it gives them (tynn.ai#450: 422 `proof_rejected`); read once, handed on as read.
                    const refused = (await res.json().catch(() => null)) as { code?: unknown; reason?: unknown } | null;
                    const why = [typeof refused?.code === 'string' ? refused.code : '', typeof refused?.reason === 'string' ? refused.reason : ''].filter(Boolean).join(': ');
                    this.#options.log?.(`tynn registration: ${sent}; Tynn refused it, HTTP ${res.status}${why ? ` ${why}` : ''}`);
                    return { ok: res.ok, status: res.status, json: async () => refused };
                }
                // Read once here for the log, and handed on as read.
                const body = (await res.json().catch(() => null)) as { workstation?: { id?: unknown }; enrollment?: unknown } | null;
                this.#options.log?.(`tynn registration: ${sent}; Tynn answered HTTP ${res.status}, workstation ${String(body?.workstation?.id ?? 'none')}, ${body?.enrollment ? 'a new enrollment' : 'no new enrollment'}`);
                return { ok: res.ok, status: res.status, json: async () => body };
            } catch (error) {
                this.#options.log?.(`tynn registration: ${sent}; Tynn was not reached: ${error instanceof Error ? error.message : String(error)}`);
                throw error;
            }
        };
        return {
            host: () => options.host,
            hostname: this.#options.hostname,
            request,
            store: this.#options.store,
            machineKey: this.#options.machineKey,
            legacy: async () => legacy,
            removedAtTynn: async (identity) => (await this.#options.removedAtTynn?.(options.host, identity.workstationId, buildWorkstationAuthHeader(identity.privateKeyPem, identity.workstationId, clock())).catch(() => false)) === true,
            // Each proof's second is later than the last one's, so no two proofs are the same signature.
            now: () => {
                const second = Math.max(Math.floor(clock() / 1000), this.#lastProofSecond + 1);
                this.#lastProofSecond = second;
                return second * 1000;
            },
        };
    }

    markRemoved(host: string, workstationId: string): Promise<void> {
        const run = this.#registering.then(() => this.#keepRemoved(host, workstationId));
        this.#registering = run.catch(() => {});
        return run;
    }

    addAgain(host: string): Promise<EnsureWorkstationResult> {
        if (this.#options.managed) return this.ensure({ host });
        const run = this.#registering.then(async (): Promise<EnsureWorkstationResult> => {
            // Pressed twice, or added elsewhere meanwhile: it is there.
            const there = (await this.#isRemoved(host)) ? null : await this.recorded(host);
            if (there !== null) return { ok: true, status: 'exists', workstationId: there };
            const result = await addWorkstationAgain(this.#ports({ host }));
            if (result.ok) this.#removed.delete(host);
            return result;
        });
        this.#registering = run.catch(() => {});
        return run;
    }

    /** This machine registered again with a new key, its old one gone (workstation-identity.ts `registerWorkstationAgain`); one registration at a time, as `ensure`. */
    registerAgain(host: string): Promise<RegisterAgainResult> {
        if (this.#options.managed) return Promise.resolve({ ok: false, reason: GIVEN_IDENTITY });
        const run = this.#registering.then(async (): Promise<RegisterAgainResult> => (await this.#isRemoved(host)) ? { ok: false, reason: `${REMOVED_FROM_TYNN}.` } : registerWorkstationAgain({
            host: () => host,
            hostname: this.#options.hostname,
            request: async (path, init) => {
                const res = await this.#options.request(path, init);
                if (path === '/api/v1/workstations/self-register') this.#options.log?.(`tynn registration: again, unproven (the key is gone); Tynn answered HTTP ${res.status}`);
                return res;
            },
            store: this.#options.store,
            machineKey: this.#options.machineKey,
        }));
        this.#registering = run.catch(() => {});
        return run;
    }

    /** The workstation id on record for that Tynn, key or no key. */
    async recorded(host: string): Promise<string | null> { return (await this.#options.store.recorded?.(host)) ?? null; }

    async legacyDone(host: string): Promise<string | null> { return (await this.#options.store.legacyDone?.(host)) ?? null; }

    async call(method: string, args: readonly unknown[]): Promise<unknown> {
        const host = String(args[0] ?? '');
        switch (method) {
            case 'identity': return this.identity(host);
            case 'sign': return (await this.sign(host, Buffer.from(String(args[1] ?? ''), 'base64'))).toString('base64');
            case 'authHeader': return this.authHeader(host);
            case 'ensure': return this.ensure(args[0] as { host: string; legacy?: LegacyIdentity | null });
            case 'legacyDone': return this.legacyDone(host);
            default: throw new Error(`The workstation has no ${method}.`);
        }
    }
}
