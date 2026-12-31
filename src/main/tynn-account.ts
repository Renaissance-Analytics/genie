import { MACHINE_SCOPE } from './managed-machine.js';
import { createHash } from 'node:crypto';
import { chmod, lstat, readFile, rm } from 'node:fs/promises';
import { isUnchecked, TYNN_META_PATH, tynnApiRefusal, tynnMetaVerdict, TynnVersionMismatch, withTynnVersion, type TynnMismatch, type TynnMismatchKind } from '../core/tynn-api-version.js';
import { signInCodeFrom, tynnSignInUrl } from '../core/tynn-sign-in.js';
import { TynnTooOldError, tynnTooOld, type TynnTooOld, type TynnTooOldLatch } from '../core/tynn-too-old.js';
import { HOST_TYNN_TOO_OLD } from './tynn-too-old-latch.js';
import type { KeychainRead, KeychainResult, SecretName } from './keychain.js';
import type { MigrationSource, OldRead } from './keychain-migration.js';
import { PRIVATE_CREDENTIAL_STORE, restrictPrivateFile, type PrivateCredentialStore } from './private-credentials.js';

/** The desktop pairing key is in the OS keychain (P3.4 cut c), and the host holds the account. Exchange cookies are cleared;
 * subsequent API calls use only the scoped bearer, never the browser session. */
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type SessionFetch = (url: string, init: { method: Method; headers: Record<string, string>; body?: string; credentials: 'include' | 'omit'; redirect: 'error'; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface TynnSecrets {
    probe(): Promise<KeychainResult>;
    get(name: SecretName): Promise<KeychainRead>;
    set(name: SecretName, value: string): Promise<KeychainResult>;
    delete(name: SecretName): Promise<KeychainResult>;
}
const PAIRING: SecretName = 'tynn/pairing';

export interface TynnAccountPorts {
    readonly file: string;
    /** Previous shared-home file; migration restricts this file, never its parent directory. */
    readonly legacyFile?: string;
    /** The keychain. No keychain refuses a sign-in; it never falls back to a file (decision 3). */
    readonly secrets: TynnSecrets;
    /**
     * Where the record of who is signed in is kept (the token is not in it). Absent = Genie's private store (main/private-credentials.ts), which is what
     * the app always uses; tests of the ACCOUNT inject a plain-file store, because on Windows the private store's ACL
     * work is PowerShell on every prepare and write (test/tynn-account.test.ts, 'the credential store it is given').
     */
    readonly credentials?: PrivateCredentialStore;
    /** Fixed Tynn origin in production; injected origin in isolated tests. */
    readonly host: () => string;
    /** The session's cookie jar, for the Tynn origin. */
    readonly cookies: {
        set(host: string, name: string, value: string): Promise<void>;
        get(host: string, name: string): Promise<string | null>;
        clear(host: string): Promise<void>;
    };
    /** Electron session fetch; credentials are explicitly included only during the code exchange. */
    readonly fetch: SessionFetch;
    /** Opens the person's browser; absent, or failing, the link stays on screen to open elsewhere. */
    readonly openExternal?: (url: string) => Promise<void>;
    /** One timer (`setTimeout` in the app): the retry after Tynn could not be reached. Absent = no retry (tests, headless). */
    readonly schedule?: (ms: number, fn: () => void) => () => void;
    /** `Math.random`, for the spread of the slow tries. */
    readonly random?: () => number;
    readonly log?: (line: string) => void;
    /** The clock (`Date.now` in the app). */
    readonly now?: () => number;
    /** The Genie this is, as built (genie-build-version.ts): held to Tynn's `min_genie` (PM GC-1). Absent: the date alone decides. */
    readonly genieVersion?: string;
    /** Genie too old for Tynn (Tynn #1106): this host's one latch, which the relay's own Tynn calls write too. */
    readonly tooOld?: TynnTooOldLatch;
    /** A machine that signs in by itself (Tynn #1567): its account takes that sign-in only, with exactly a machine's rights, and no code. */
    readonly machine?: true;
}

/** How long a verdict of /api/meta stands before a refused call asks again (a Tynn may be upgraded under Genie). */
const META_RECHECK_MS = 5 * 60 * 1000;
/** ...and before one that was no verdict at all, a proxy's answer say, is asked for again (Tynn #1313). */
const UNCHECKED_RECHECK_MS = 15_000;

/**
 * A path that answered 404 while /me still answered 200 does not ask /me again for this long (Tynn #755). A 404 is Tynn's
 * "not authorized" as well as "not found", so the first one on a path asks /me; but a caller that polls a route its
 * credential cannot reach (Proof-of-Done before #755, every minute) must not turn each poll into a /me as well. Another
 * path's first 404 still asks at once, so a revocation is still found from anywhere.
 */
const ME_RECHECK_PER_PATH_MS = 10 * 60 * 1000;

/**
 * How long after an UNREACHABLE check Genie asks again (the owner, 2026-10-21: an issue was filed and no agent was told —
 * one unreachable moment at launch had left Genie signed out for good). After these, one try every TYNN_SLOW_RETRY_MS for as long
 * as Tynn is unreachable and has not confirmed the sign-in (Tynn #1574): a Tynn out of reach cannot push that it is back, and a
 * machine nobody sits at would stay cut off after a longer outage. The first real answer ends the slow tries, yes, no or too old,
 * and so does signing out. A "no" is asked again on these four and then no more: it may have been a deploy.
 * Waking the computer and an agent asking IssueWatch ask at once, and the one timer begins again (`recheck`).
 */
export const TYNN_RETRY_MS: readonly number[] = [30_000, 120_000, 600_000, 1_800_000];
export const TYNN_SLOW_RETRY_MS = 30 * 60 * 1000;
/** Up to this much later, at random: not every Genie asks in the same second when Tynn comes back. */
export const TYNN_SLOW_SPREAD_MS = 5 * 60 * 1000;
/** Tynn's first no signs out at once; that Tynn ended the sign-in is said only when it still says no after this (Tynn #1587). */
export const TYNN_SECOND_LOOK_MS = 5_000;
/**
 * While Genie is too old for Tynn (Tynn #1106), how often it asks /me again by itself: a FIXED slow interval, never a
 * backoff, so a Tynn rolled back (or one that never switched) is found without a restart. The first 200 ends the state.
 */
export const TYNN_TOO_OLD_RECHECK_MS = 10 * 60 * 1000;
/** One deadline includes response headers and body; a stalled service must not block account or agent startup. */
export const TYNN_REQUEST_TIMEOUT_MS = 30_000;

export interface TynnUser {
    readonly name: string;
    readonly email: string;
}

/** Signed out, or signed in; `tooOld` while Tynn refuses this Genie (426, Tynn #1106): the sign-in is kept, nothing is asked. */
export type TynnStatus = { readonly signedIn: false; readonly tooOld?: TynnTooOld } | { readonly signedIn: true; readonly host: string; readonly user: TynnUser };
/**
 * WHY A SIGN-IN THE PERSON HAS DOES NOT COUNT NOW (Tynn #1574), in words. `signIn`: only signing in again helps; `retries`: Genie
 * asks again by itself. Somebody who never signed in, or signed out here, has none of this.
 */
export interface TynnSignInLost { readonly reason: string; readonly signIn: boolean; readonly retries: boolean }
export type SignInResult = { readonly ok: true; readonly user: TynnUser } | { readonly ok: false; readonly reason: string };
export type SignOutResult = { readonly ok: true; readonly revoked: true } | { readonly ok: true; readonly revoked: false; readonly reason: string };
export type TynnResponse = { ok: boolean; status: number; json(): Promise<unknown> };

/** The record of who is signed in could not be read or saved (Tynn #1338): not the connection, and not the keychain. */
class RecordRefused extends Error { constructor() { super('Genie could not read or save its record of this sign-in. Restart Genie, then try again.'); } }
const whyNot = (error: unknown): string => error instanceof RecordRefused ? error.message : 'Tynn pairing could not be completed. Check your connection and OS keychain, then try again.';

/** What the Settings surface and the IPC need — the account as a port, faked in tests. */
export interface TynnAccountPort {
    /** The proxy Tynn cannot be reached through, while that is so. */
    unreachableThrough?(): string | null;
    /** Tynn ended the last sign-in here, and nobody signed out: which one it was (no secret), or null. */
    ended?(): string | null;
    status(): TynnStatus;
    host(): string;
    startSignIn(): Promise<{ url: string }>;
    signIn(input: string): Promise<SignInResult>;
    signOut(): Promise<SignOutResult>;
    onChange(listener: () => void): () => void;
}

interface Me {
    readonly id: string;
    readonly user: TynnUser;
}

/** Tynn answered /me, and did not confirm this sign-in; `first`: it did, or was not reached, the time before. */
class NotConfirmed extends Error { constructor(readonly first: boolean) { super(UNREACHABLE); } }
const trimHost = (h: string) => h.trim().replace(/\/+$/, '');
const UNREACHABLE = 'Tynn could not be reached. Check your connection and try again.';
/** No keyring: refused BEFORE the code is exchanged, so the code is not spent (the owner, 2026-11-01). */
/** What a person reads when Tynn is out of reach through a proxy: not signed out, and which proxy to look at. */
export const unreachableThroughMessage = (proxy: string): string => `Tynn could not be reached through the proxy ${proxy}, the one this computer's settings name. Your sign-in is kept. Check that proxy, or the proxy settings.`;
export const NO_KEYRING_FOR_TYNN = 'Genie needs a keyring to keep your sign-in safe, and this computer has none running. Set one up in the card above, then sign in again.';
const REQUIRED_SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:inbox'];
/** Said where a person would sign a cloud workstation in or out. */
const SIGNS_ITSELF_IN = 'This workstation signs in to Tynn by itself. No code is needed here.';
const SIGNED_OUT_IN_TYNN = 'This workstation signs in to Tynn by itself. Sign it out on its page in Tynn.';
const tokenValid = (s: unknown): s is string => typeof s === 'string' && /^gpk_[0-9A-HJKMNP-TV-Z]{26}\.[a-f0-9]{64}$/i.test(s);
interface Credential { readonly token: string; readonly host: string; readonly userId: string; readonly scopes: readonly string[] }
/** Names one sign-in without telling its key: closed once, that one is not said again. */
const endedId = (credential: Credential): string => createHash('sha256').update(credential.token.slice(4, 30)).digest('hex').slice(0, 12);
const parseMe = (body: unknown): Me | null => {
    const b = body as Record<string, unknown> | null;
    return b && (typeof b.id === 'string' || typeof b.id === 'number') && String(b.id) !== '' && typeof b.name === 'string' && typeof b.email === 'string'
        ? { id: String(b.id), user: { name: b.name, email: b.email } } : null;
};

/**
 * THE PAIRING AN OLDER GENIE SEALED, for the one-time move (keychain-migration.ts). Only a window can open it. The delete takes the
 * token field out and leaves the rest of the record: who is signed in is still true.
 */
export async function settleStaleLegacyPairing(options: { file: string; legacyFile: string; log?: (line: string) => void }): Promise<void> {
    if (!await exists(options.legacyFile)) return;
    const text = await readFile(options.file, 'utf8').catch(() => null);
    if (text === null) return;
    let current: unknown;
    try { current = JSON.parse(text); } catch { return; }
    if (typeof current !== 'object' || current === null || typeof (current as { tokenEnc?: unknown }).tokenEnc === 'string') return;
    await rm(options.legacyFile, { force: true });
    options.log?.('tynn/pairing: an older tynn.json beside a sign-in that has already moved was stale, and is gone');
}

const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

/**
 * TWO STORES: an older tynn.json beside credentials/tynn.json. A rename leaves only one, so this takes an older Genie run after a newer one. The store refuses to choose, and that is right for what it
 * knows, but here the answer is known: credentials/tynn.json is the sign-in that is current. So the older file is not brought across while the current one is there. It goes once the current one has
 * moved, or at once if that already happened.
 */
async function bringLegacyAcross(store: PrivateCredentialStore, legacyFile: string, file: string): Promise<void> {
    if (await exists(file)) {
        // Left where it is for now, and still a sealed key: as closed as it would have been coming across.
        if (await exists(legacyFile)) { await chmod(legacyFile, 0o600).catch(() => {}); await restrictPrivateFile(legacyFile).catch(() => {}); }
        return;
    }
    await store.migrate(legacyFile, file);
}

export function tynnPairingSource(options: { file: string; legacyFile?: string; cipher: { decrypt(bytes: Buffer): string }; store?: PrivateCredentialStore; log?: (line: string) => void }): MigrationSource {
    const store = options.store ?? PRIVATE_CREDENTIAL_STORE;
    const record = async (): Promise<Record<string, unknown> | null> => {
        if (options.legacyFile) await bringLegacyAcross(store, options.legacyFile, options.file);
        const text = await readFile(options.file, 'utf8').catch(() => null);
        return text === null ? null : JSON.parse(text) as Record<string, unknown>;
    };
    return {
        name: PAIRING,
        old: {
            read: async (): Promise<OldRead> => {
                try {
                    if (options.legacyFile && await exists(options.legacyFile) && await exists(options.file)) options.log?.('tynn/pairing: an older tynn.json sits beside the current sign-in; the current one moves, and the older one goes after its read-back');
                    const data = await record();
                    if (typeof data?.tokenEnc !== 'string') return { kind: 'none' };
                    const token = options.cipher.decrypt(Buffer.from(data.tokenEnc, 'base64'));
                    if (tokenValid(token)) return { kind: 'value', value: token };
                    options.log?.('tynn/pairing: its seal opened to something that is not a pairing key');
                    return { kind: 'unreadable' };
                } catch (error) {
                    // Words from Node or the OS, about a file or a seal: the value is what could not be read.
                    options.log?.(`tynn/pairing: could not be read: ${error instanceof Error ? error.message : String(error)}`);
                    return { kind: 'unreadable' };
                }
            },
            remove: async () => {
                const data = await record();
                // As above: a window writes this file only to take a sealed key out of it (ended-writes.ts).
                if (typeof data?.tokenEnc !== 'string') { if (options.legacyFile) await rm(options.legacyFile, { force: true }); return; }
                const { tokenEnc: _gone, ...kept } = data;
                await store.write(options.file, JSON.stringify(kept));
                if (options.legacyFile) await rm(options.legacyFile, { force: true });
            },
        },
    };
}

export class TynnAccount implements TynnAccountPort {
    readonly #ports: TynnAccountPorts;
    #me: Me | null = null;
    #meHost = '';
    #credential: Credential | null = null;
    /** Whose the record on disk says it is, whether or not the keychain has answered: a locked keychain is not signed out. */
    #savedUser: string | null = null;
    #through: string | null = null;
    /** Which sign-in Tynn ended (Tynn #1587). Its no has no reason, so none is known. */
    #ended: string | null = null;
    /** The sign-in Tynn said no to, until it says yes: `due` once the second look has come. */
    #no: { readonly credential: Credential; due: boolean; cancel: () => void } | null = null;
    /** Why the kept sign-in does not count, when Tynn did not end it: this computer's keychain has none or does not give it, or Tynn was not reached. */
    #lost: 'gone' | 'unread' | 'unreachable' | null = null;
    /** The slow tries have begun, and Tynn has not answered since. */
    #slow = false;
    /** The check on its way: whoever asks meanwhile waits for it. */
    #asking: { readonly credential: Credential; readonly run: Promise<void> } | null = null;
    /** "This Genie needs a matching Tynn …" while Tynn does not serve the API date Genie speaks (PM GC-1); null when it does. */
    #mismatch: TynnMismatch | null = null;
    #metaAt = Number.NEGATIVE_INFINITY;
    #usedCodes: string[] = [];
    #authWork: Promise<unknown> = Promise.resolve();
    #diskWork: Promise<unknown> = Promise.resolve();
    readonly #listeners = new Set<() => void>();
    #retry: { step: number; cancel: () => void } | null = null;
    /** Path -> when a 404 there was last followed by a /me that confirmed this credential (ME_RECHECK_PER_PATH_MS). */
    readonly #confirmedAfter404 = new Map<string, number>();

    private constructor(ports: TynnAccountPorts) {
        this.#ports = ports;
        // One state for the host (Tynn #1106): a 426 the relay heard reaches every window through this account.
        this.#tooOldLatch.onChange(() => {
            if (this.#tooOldLatch.current()) { this.#retry?.cancel(); this.#retry = null; this.#answered(); this.#askAgainLater(); }
            else { this.#tooOldTimer?.(); this.#tooOldTimer = null; }
            for (const l of this.#listeners) l();
        });
    }

    #tooOldTimer: (() => void) | null = null;
    /** Too old: ask /me again in TYNN_TOO_OLD_RECHECK_MS, and again after that while it still is. One timer, fixed. */
    #askAgainLater(): void {
        if (this.#tooOldTimer || !this.#ports.schedule || !this.#credential || !this.#tooOldLatch.current()) return;
        this.#tooOldTimer = this.#ports.schedule(TYNN_TOO_OLD_RECHECK_MS, () => {
            this.#tooOldTimer = null;
            void this.#ask().catch(() => {}).finally(() => { if (this.#tooOldLatch.current()) this.#askAgainLater(); });
        });
    }

    get #tooOldLatch(): TynnTooOldLatch { return this.#ports.tooOld ?? HOST_TYNN_TOO_OLD; }

    /**
     * TYNN SAID 426 (Tynn #1106): this Genie is too old for it. One state, never "unreachable", never asked again on a
     * backoff: nothing this Genie sends will be served until it is updated.
     */
    async #noteTooOld(res: TynnResponse): Promise<TynnTooOld | null> {
        if (res.status !== 426) return null;
        const tooOld = tynnTooOld(426, await res.json().catch(() => null));
        if (!tooOld) return null;
        this.#tooOldLatch.note(tooOld);
        return this.#tooOldLatch.current() ?? tooOld;
    }

    /** The rights a sign-in must have here: a person's, at least; a machine's, exactly. */
    #enough(scopes: readonly unknown[]): boolean {
        return this.#ports.machine ? scopes.length === 1 && scopes[0] === MACHINE_SCOPE : REQUIRED_SCOPES.every((s) => scopes.includes(s));
    }

    /** Genie's private store, unless the ports name another. */
    get #store(): PrivateCredentialStore { return this.#ports.credentials ?? PRIVATE_CREDENTIAL_STORE; }

    /** `restored`: what is saved here has been read, and Tynn is asked next, which may take as long as a request does (Tynn #1277). */
    static async open(ports: TynnAccountPorts, restored?: (account: TynnAccount) => void): Promise<TynnAccount> {
        const account = new TynnAccount(ports);
        // A legacy browser session cannot recover a once-only pairing secret.
        await ports.cookies.clear(account.host());
        await account.#restore();
        restored?.(account);
        await account.#check();
        return account;
    }

    async #prepareStorage(): Promise<void> {
        if (this.#ports.legacyFile) await bringLegacyAcross(this.#store, this.#ports.legacyFile, this.#ports.file);
        await this.#store.prepare(this.#ports.file).catch(() => { throw new RecordRefused(); });
    }

    async #restore(): Promise<void> {
        try {
            await this.#prepareStorage();
            const text = await readFile(this.#ports.file, 'utf8');
            if (text.length > 32_768) return;
            const data = JSON.parse(text) as Record<string, unknown>;
            if (data.version !== 1 || data.host !== this.host()) return;
            if (Array.isArray(data.usedCodes)) this.#usedCodes = data.usedCodes.filter((s): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)).slice(-8);
            if (typeof data.ended === 'string' && /^[0-9a-f]{12}$/.test(data.ended)) this.#ended = data.ended;
            const scopes = data.scopes;
            if (data.state !== 'signed-in' || typeof data.userId !== 'string' || !Array.isArray(scopes) || !this.#enough(scopes)) return;
            this.#savedUser = data.userId;
            const read = await this.#ports.secrets.get(PAIRING);
            this.#lost = read.kind === 'value' ? null : read.kind === 'missing' ? 'gone' : 'unread';
            if (read.kind === 'value' && tokenValid(read.value)) this.#credential = { token: read.value, host: this.host(), userId: data.userId, scopes: scopes.filter((s): s is string => typeof s === 'string') };
        } catch { /* Missing, corrupt or locked credentials require pairing; never fall back to cookies. */ }
    }

    #persist(credential: Credential | null): Promise<void> {
        const run = async () => {
            if (this.#ports.legacyFile) await bringLegacyAcross(this.#store, this.#ports.legacyFile, this.#ports.file);
            const data = credential ? {
                version: 1, state: 'signed-in', host: credential.host, userId: credential.userId, scopes: credential.scopes, usedCodes: this.#usedCodes,
            } : { version: 1, state: 'signed-out', host: this.host(), usedCodes: this.#usedCodes, ...(this.#ended ? { ended: this.#ended } : {}) };
            if (credential) {
                const held = await this.#ports.secrets.set(PAIRING, credential.token);
                if (!held.ok) throw new Error(held.reason);
            }
            await this.#store.write(this.#ports.file, JSON.stringify(data)).catch(() => { throw new RecordRefused(); });
            // Signed out is on disk. An entry a locked keychain would not give up is revoked below and overwritten by the next sign-in.
            if (!credential) await this.#ports.secrets.delete(PAIRING).catch(() => {});
        };
        const work = this.#diskWork.then(run, run);
        this.#diskWork = work.catch(() => {});
        return work;
    }

    #serial<T>(fn: () => Promise<T>): Promise<T> {
        const work = this.#authWork.then(fn, fn);
        this.#authWork = work.catch(() => {});
        return work;
    }

    /** Ask Tynn who this is; one that failed is asked again: on the timer, or on the fixed one while Genie is too old (Tynn #1106). */
    async #check(next: (error: unknown) => number = () => 0): Promise<void> {
        const credential = this.#credential;
        if (!credential) return;
        try { await this.#ask(); } catch (error) {
            if (this.#credential !== credential) return;
            if (this.#tooOldLatch.current()) { this.#askAgainLater(); return; }
            this.#noteUnreached(error);
            this.#retryAfter(next(error));
        }
    }

    /** /me, never twice at once. */
    #ask(): Promise<void> {
        const credential = this.#credential;
        if (!credential) return Promise.resolve();
        if (this.#asking?.credential === credential) return this.#asking.run;
        const run = this.#whoami().finally(() => { if (this.#asking?.run === run) this.#asking = null; });
        this.#asking = { credential, run };
        return run;
    }

    /** No answer from Tynn, and it has not confirmed this sign-in since Genie started. */
    #noteUnreached(error: unknown): void {
        if (error instanceof NotConfirmed || !this.#credential || this.status().signedIn) return;
        if (this.#ended === null && this.#lost !== 'gone') this.#lose('unreachable');
    }

    #lose(lost: 'gone' | 'unread' | 'unreachable' | null): void {
        if (this.#lost === lost) return;
        this.#lost = lost;
        for (const l of this.#listeners) l();
    }

    /** Why the sign-in the person has does not count now; null when it does, or when they have none. */
    signInLost(): TynnSignInLost | null {
        const status = this.status();
        if (status.signedIn || status.tooOld) return null;
        if (this.#credential && this.#mismatch) return { reason: this.#mismatch.reason, signIn: false, retries: false };
        if (this.#ended !== null || this.#lost === 'gone') return { reason: 'Signed out of Tynn.', signIn: true, retries: false };
        switch (this.#lost) {
            case 'unread': return { reason: 'Genie could not read its Tynn sign-in from this computer’s keychain.', signIn: true, retries: false };
            case 'unreachable': return { reason: this.#through ? `Tynn could not be reached through the proxy ${this.#through}.` : 'Tynn could not be reached.', signIn: false, retries: this.#ports.schedule !== undefined };
            default: return null;
        }
    }

    #retryAfter(step: number): void {
        this.#retry?.cancel(); this.#retry = null;
        if (!this.#credential || !this.#ports.schedule) return;
        const slow = step >= TYNN_RETRY_MS.length && this.#lost === 'unreachable';
        const ms = slow ? TYNN_SLOW_RETRY_MS + Math.floor((this.#ports.random ?? Math.random)() * TYNN_SLOW_SPREAD_MS) : TYNN_RETRY_MS[step];
        if (ms === undefined) return;
        if (slow && !this.#slow) {
            this.#slow = true;
            this.#ports.log?.('tynn: still not reached; it is asked every 30 to 35 minutes from now on, until it answers');
        }
        const cancel = this.#ports.schedule(ms, () => {
            this.#retry = null;
            // A first "no" after the backoff has run out is asked again as any first one is.
            void this.#check((error) => (error instanceof NotConfirmed && error.first && step + 1 >= TYNN_RETRY_MS.length ? 0 : step + 1));
        });
        this.#retry = { step, cancel };
    }

    /** A try of the backoff is set already. */
    #soon(): boolean { return this.#retry !== null && this.#retry.step < TYNN_RETRY_MS.length; }

    /** The slow tries are over: Tynn answered, whatever it said, or there is nobody to ask for. */
    #answered(why = 'Tynn answered'): void {
        if (!this.#slow) return;
        this.#slow = false;
        this.#ports.log?.(`tynn: ${why}; the tries every 30 to 35 minutes are over`);
    }

    host(): string { return trimHost(this.#ports.host()); }
    status(): TynnStatus {
        const tooOld = this.#tooOldLatch.current();
        if (tooOld) return { signedIn: false, tooOld };
        return this.#me && this.#meHost === this.host() ? { signedIn: true, host: this.#meHost, user: this.#me.user } : { signedIn: false };
    }
    userId(): string | null { return this.status().signedIn ? this.#me!.id : null; }
    /** The held pairing credential's public id (`gpk_<id>.…`, never the secret): it changes when the person pairs again. */
    credentialId(): string | null {
        const held = this.#credential;
        return held && held.host === this.host() ? held.token.slice(4, 30) : null;
    }
    /**
     * The saved credential's account, before Tynn has confirmed it this launch (genie#1234): an agent's own stored Tynn key
     * is usable off grid. `null` once signed out or the credential is forgotten.
     */
    savedUserId(): string | null {
        const held = this.#credential;
        return held?.host === this.host() ? held.userId : this.#savedUser;
    }
    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
    /** Who is signed in, and why nobody is: told once, together. */
    #set(me: Me | null, host = this.host(), ended = this.#ended, lost = me ? null : this.#lost): void {
        const now = (): string => JSON.stringify([this.status(), this.#ended, this.#lost]);
        const previous = now();
        this.#me = me; this.#meHost = me ? host : ''; this.#ended = ended; this.#lost = lost;
        if (previous !== now()) for (const l of this.#listeners) l();
    }

    async #forget(credential: Credential): Promise<void> {
        if (this.#credential !== credential) return;
        this.#answered();
        this.#credential = null; this.#savedUser = null; this.#retry?.cancel(); this.#retry = null; this.#settled(); this.#set(null, this.host(), endedId(credential), null);
        await this.#persist(null);
    }

    /*
     * TYNN ANSWERS EVERY UNAUTHORIZED REQUEST WITH 404 — by design, so bots get nothing but 400/404, and it will not change
     * (the owner, genie#1234 / PR #1236). A deploy or a routing fault answers 404 too, and nothing tells the two apart. So a
     * 404 from /me shows SIGNED OUT now, KEEPS the saved credential, and the caller schedules the backoff re-check (the
     * thrown UNREACHABLE does that everywhere a check can fail): a passing 404 heals itself with no new sign-in, and a real
     * revocation stays signed out until the person pairs again, when the new pairing replaces the credential. Forgetting
     * the credential on a 404 signed Genie out for good and broke every Tynn-linked agent.
     *
     * 401/419 (Tynn never sends them; an explicit auth refusal if anything ever does) still forget at once: the account
     * stays signed out until it is paired again, which is what a revocation means.
     */
    /** `true`: the first no since Tynn last said yes, and a second look is set. */
    #unconfirmed(credential: Credential): boolean {
        const held = this.#no?.credential === credential ? this.#no : null;
        this.#answered();
        this.#set(null, this.host(), held?.due ? endedId(credential) : this.#ended, this.#lost === 'unreachable' ? null : this.#lost);
        if (held || !this.#ports.schedule) return false;
        this.#settled();
        const no = { credential, due: false, cancel: () => {} };
        this.#no = no;
        // Beside the backoff, not part of it: a recheck meanwhile neither puts it off nor counts as it.
        no.cancel = this.#ports.schedule(TYNN_SECOND_LOOK_MS, () => {
            no.due = true;
            void this.#ask().then(() => { if (this.status().signedIn) { this.#retry?.cancel(); this.#retry = null; } }, () => {});
        });
        return true;
    }
    #settled(): void { this.#no?.cancel(); this.#no = null; }

    ended(): string | null { return this.#ended; }

    async #whoami(signal?: AbortSignal): Promise<void> {
        const credential = this.#credential;
        if (!credential || credential.host !== this.host()) return;
        const res = await this.#fetch('/api/v1/me', { method: 'GET', ...(signal ? { signal } : {}) }, credential);
        if (this.#credential !== credential) return;
        if (res.status === 401 || res.status === 419) { await this.#forget(credential); return; }
        if (res.status === 404) throw new NotConfirmed(this.#unconfirmed(credential));
        // Too old: the state, and NO throw, so nothing schedules a retry (Tynn #1106).
        if (await this.#noteTooOld(res)) { this.#retry?.cancel(); this.#retry = null; this.#askAgainLater(); return; }
        // A 400 version is the dated contract's refusal (PM GC-1); a 426 is the too-old latch above (Tynn #1106).
        if (await this.#versionRefused(res)) return;
        if (!res.ok) throw new Error(UNREACHABLE);
        const me = parseMe(await res.json());
        if (this.#credential !== credential) return;
        if (!me || me.id !== credential.userId) { await this.#forget(credential); return; }
        this.#answered();
        // Tynn serves this Genie again (it was updated, or Tynn rolled back).
        this.#tooOldLatch.clear();
        this.#settled();
        this.#set(me, credential.host, null);
        await this.#checkMeta(signal);
    }

    /**
     * THE DATED API (PM GC-1). Tynn's /api/meta, read once Tynn has confirmed who is signed in: no credential, no cookies.
     * A Tynn that does not serve the date Genie speaks (older, newer, or past its sunset), or that needs a newer Genie,
     * gives the verdict the person reads, and the account makes no call in the dark while it stands. A fault is no verdict.
     */
    async #checkMeta(signal?: AbortSignal): Promise<void> {
        let res: TynnResponse;
        try { res = await this.#fetch(TYNN_META_PATH, { method: 'GET', ...(signal ? { signal } : {}) }, null, undefined, true); }
        catch { return; }
        if (res.status >= 500) return;
        const body = await res.json().catch(() => null);
        this.#metaAt = (this.#ports.now ?? Date.now)();
        this.#noteMismatch(tynnMetaVerdict(res.status, body, this.#metaAt, this.#ports.genieVersion ?? null, this.status().signedIn));
    }

    /**
     * A 400 version is the account's verdict, not one call's: it stands until /api/meta says otherwise. A 426 update_genie
     * is not read here: it is the host's too-old latch (#noteTooOld, Tynn #1106), which every caller checks first.
     */
    async #versionRefused(res: TynnResponse): Promise<boolean> {
        if (res.status !== 400) return false;
        const refused = tynnApiRefusal(res.status, await res.json().catch(() => null));
        if (!refused || refused.kind === 'removed') return false;
        this.#answered(); this.#retry?.cancel(); this.#retry = null;
        this.#noteMismatch({ kind: refused.kind, reason: refused.reason });
        return true;
    }

    /** What the person reads while Tynn and this Genie do not speak the same API date; null when they do. */
    mismatch(): string | null { return this.#mismatch?.reason ?? null; }
    /** Who must update while they do not match: Genie (this Tynn is newer) or Tynn (it is older); null when they match. */
    mismatchKind(): TynnMismatchKind | null { return this.#mismatch?.kind ?? null; }
    #noteMismatch(verdict: TynnMismatch | null): void {
        if (this.#mismatch?.kind === verdict?.kind && this.#mismatch?.reason === verdict?.reason) return;
        this.#mismatch = verdict;
        for (const l of this.#listeners) l();
        // They match again, and the sign-in was never confirmed.
        if (verdict === null && this.#credential && !this.status().signedIn) this.#retryAfter(0);
    }

    /** Read again what is kept: the move of an older Genie's pairing has finished, or the keychain answers now. */
    reload(): Promise<void> {
        return this.#serial(async () => {
            if (this.#credential) return;
            await this.#restore();
            await this.#check();
        });
    }

    /** The proxy Tynn could not be reached through, while that is so. Not signed out: the sign-in and the credential stand. */
    unreachableThrough(): string | null { return this.#through; }
    #noteRoute(through: string | null): void {
        if (this.#through === through) return;
        this.#through = through;
        for (const l of this.#listeners) l();
    }

    async recheck(): Promise<TynnStatus> {
        this.#retry?.cancel(); this.#retry = null;
        await this.#check();
        return this.status();
    }

    async startSignIn(): Promise<{ url: string }> {
        const url = tynnSignInUrl(this.host());
        try { await this.#ports.openExternal?.(url); } catch { /* The visible link remains usable. */ }
        return { url };
    }

    /**
     * THE SIGN-IN A MACHINE ASKED FOR ITSELF (Tynn #1567; managed-machine.ts): kept as a person's is, so a restart asks for no
     * other, and confirmed with Tynn before it counts.
     */
    machineSignedIn(issued: { readonly token: string; readonly scopes: readonly string[]; readonly userId: string }): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
        return this.#serial(async () => {
            if (!this.#ports.machine) return { ok: false as const, reason: 'This computer is signed in to Tynn by its person.' };
            if (!tokenValid(issued.token) || !this.#enough(issued.scopes)) return { ok: false as const, reason: 'Tynn answered with a sign-in that is not a workstation’s own' };
            await this.#prepareStorage();
            const credential: Credential = { token: issued.token, host: this.host(), userId: issued.userId, scopes: issued.scopes };
            await this.#persist(credential);
            this.#retry?.cancel(); this.#retry = null;
            this.#credential = credential; this.#savedUser = credential.userId;
            await this.#whoami();
            return this.status().signedIn ? { ok: true as const } : { ok: false as const, reason: 'Tynn did not confirm the sign-in it had just given' };
        }).catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) }));
    }

    signIn(input: string): Promise<SignInResult> { if (this.#ports.machine) return Promise.resolve({ ok: false, reason: SIGNS_ITSELF_IN }); return this.#serial(() => this.#signIn(input)).catch((error: unknown) => ({ ok: false, reason: whyNot(error) })); }
    async #signIn(input: string): Promise<SignInResult> {
        const code = signInCodeFrom(input);
        if (code === null) return { ok: false, reason: 'That is not a Tynn sign-in code. Paste the code Tynn shows after you sign in — 64 letters and digits.' };
        const hash = createHash('sha256').update(code).digest('hex');
        if (this.#usedCodes.includes(hash)) return this.status().signedIn ? { ok: true, user: this.#me!.user } : { ok: false, reason: 'That code was already used. Open Tynn again for a fresh sign-in code.' };
        if (!(await this.#ports.secrets.probe()).ok) return { ok: false, reason: NO_KEYRING_FOR_TYNN };
        await this.#prepareStorage();
        const host = this.host();
        const previous = { credential: this.#credential, me: this.#me, host: this.#meHost };
        this.#retry?.cancel(); this.#retry = null; this.#credential = null; this.#set(null);
        let issued: Credential | null = null;
        let accepted = false;
        try {
            await this.#ports.cookies.clear(host);
            await this.#ports.cookies.set(host, 'genie_token', code);
            const res = await this.#fetch('/api/v1/me', { method: 'GET' }, null, host);
            const tooOld = await this.#noteTooOld(res);
            if (tooOld) return { ok: false, reason: tooOld.reason };
            const versionRefusal = res.status === 400 ? tynnApiRefusal(res.status, await res.json().catch(() => null)) : null;
            if (versionRefusal && versionRefusal.kind !== 'removed') { this.#noteMismatch({ kind: versionRefusal.kind, reason: versionRefusal.reason }); return { ok: false, reason: versionRefusal.reason }; }
            if (!res.ok) return { ok: false, reason: 'Tynn did not accept that code. Codes work once and expire 5 minutes after the Tynn page opens — open Tynn again for a fresh one.' };
            const body = await res.json() as Record<string, unknown> | null;
            const me = parseMe(body);
            if (me && tokenValid(body?.pairing_token)) issued = { token: body.pairing_token, host, userId: me.id, scopes: Array.isArray(body.pairing_scopes) ? body.pairing_scopes.filter((s): s is string => typeof s === 'string') : [] };
            if (!issued || !REQUIRED_SCOPES.every((s) => issued!.scopes.includes(s))) return { ok: false, reason: 'Tynn did not issue the required scoped desktop credential. Update Tynn and pair again.' };
            await this.#ports.cookies.clear(host);
            this.#usedCodes = [...this.#usedCodes, hash].slice(-8);
            await this.#persist(issued);
            this.#credential = issued; this.#savedUser = issued.userId; this.#settled(); this.#answered(); this.#set(me, host, null); accepted = true;
            await this.#checkMeta();
            return { ok: true, user: me!.user };
        } catch (error) { return { ok: false, reason: whyNot(error) }; }
        finally {
            if (!accepted) {
                this.#credential = previous.credential;
                this.#set(previous.me, previous.host);
                // The timer was ended for this sign-in, and the one before still waits for its answer.
                if (this.#credential && !this.status().signedIn && !this.#tooOldLatch.current()) this.#retryAfter(0);
                await this.#ports.cookies.clear(host);
            }
            // A key minted but not durably accepted must not silently remain live.
            if (issued && !accepted) await this.#fetch('/api/v1/pairing-token', { method: 'DELETE' }, issued).catch(() => {});
        }
    }

    signOut(): Promise<SignOutResult> { if (this.#ports.machine) return Promise.resolve({ ok: true, revoked: false, reason: SIGNED_OUT_IN_TYNN }); return this.#serial<SignOutResult>(async () => {
        const credential = this.#credential;
        this.#answered('signed out here');
        this.#credential = null; this.#savedUser = null; this.#retry?.cancel(); this.#retry = null; this.#settled(); this.#set(null, this.host(), null, null);
        await this.#persist(null);
        await this.#ports.cookies.clear(this.host());
        if (!credential) return { ok: true, revoked: true };
        try {
            const res = await this.#fetch('/api/v1/pairing-token', { method: 'DELETE' }, credential);
            const body = res.ok ? await res.json() as { revoked?: unknown } : null;
            if (body?.revoked === true) return { ok: true, revoked: true };
        } catch { /* Local sign-out is durable even when remote revocation cannot be confirmed. */ }
        return { ok: true, revoked: false, reason: 'This Genie is signed out. Tynn credential revocation could not be confirmed; revoke this device in Tynn if it remains listed.' };
    }).catch(() => { throw new Error('Local Tynn sign-out could not be saved. Try again before closing Genie.'); }); }

    async request(path: string, init: { method: Method; body?: unknown; signal?: AbortSignal }): Promise<TynnResponse> {
        const credential = this.#credential;
        if (!credential || credential.host !== this.host()) throw new Error('Sign in to Tynn first');
        // Too old: refused here, with no call made, until Tynn answers /me again (Tynn #1106).
        const latched = this.#tooOldLatch.current();
        if (latched) throw new TynnTooOldError(latched);
        if (this.#mismatch !== null) {
            // Asked again at most every META_RECHECK_MS (sooner when the version was not read): Tynn may have been upgraded (or Genie updated) since.
            if ((this.#ports.now ?? Date.now)() - this.#metaAt >= (isUnchecked(this.#mismatch.kind) ? UNCHECKED_RECHECK_MS : META_RECHECK_MS)) await this.#checkMeta(init.signal);
            if (this.#mismatch !== null) throw new TynnVersionMismatch(this.#mismatch.kind, this.#mismatch.reason);
        }
        const res = await this.#fetch(path, init, credential);
        const tooOld = await this.#noteTooOld(res);
        if (tooOld) throw new TynnTooOldError(tooOld);
        if (this.#credential === credential && await this.#versionRefused(res)) return res;
        if (this.#credential === credential) {
            if (res.status === 401 || res.status === 419) await this.#forget(credential);
            else if (res.status === 404 && path === '/api/v1/me') { this.#unconfirmed(credential); if (!this.#soon()) this.#retryAfter(0); }
            else if (res.status === 404) {
                // A 404 is Tynn's "not authorized" as well as "not found": /me decides, and a 404 there signs out (kept).
                // Once per path per ME_RECHECK_PER_PATH_MS while /me keeps confirming (Tynn #755).
                const key = `${credential.token.slice(4, 30)} ${path.split('?')[0]!}`;
                const now = (this.#ports.now ?? Date.now)();
                const confirmed = this.#confirmedAfter404.get(key);
                if (confirmed === undefined || now - confirmed >= ME_RECHECK_PER_PATH_MS || !this.status().signedIn) {
                    this.#confirmedAfter404.delete(key);
                    try {
                        await this.#whoami(init.signal);
                        if (this.#credential === credential && this.status().signedIn) {
                            if (this.#confirmedAfter404.size >= 64) this.#confirmedAfter404.clear();
                            this.#confirmedAfter404.set(key, now);
                        }
                    } catch (error) { if (init.signal?.aborted) throw error; this.#noteUnreached(error); if (!this.#soon()) this.#retryAfter(0); }
                }
            }
        }
        return res;
    }

    async #fetch(path: string, init: { method: Method; body?: unknown; signal?: AbortSignal }, credential: Credential | null, exchangeHost?: string, anonymous = false): Promise<TynnResponse> {
        const host = credential?.host ?? exchangeHost ?? this.host();
        // /api/v1/* only, and the one exact path outside it: /api/meta (PM GC-1), asked with no credential and no cookies.
        const meta = path === TYNN_META_PATH;
        if ((!meta && !path.startsWith('/api/v1/')) || (meta && (credential !== null || !anonymous)) || path.includes('\\') || /[\r\n]/.test(path)) throw new Error('Invalid Tynn API path');
        const url = new URL(`${host}${path}`);
        if (url.origin !== new URL(host).origin || !(meta ? url.pathname === TYNN_META_PATH : url.pathname.startsWith('/api/v1/')) || url.username || url.password) throw new Error('Invalid Tynn API origin or path');
        // Every request names the API date Genie speaks (spec part 5 §3.1); without it Tynn answers 426.
        const headers: Record<string, string> = withTynnVersion({ Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' });
        if (credential) headers.Authorization = `Bearer ${credential.token}`;
        if (init.body !== undefined) headers['Content-Type'] = 'application/json';
        const cancelled = () => Object.assign(new Error('Tynn request cancelled.'), { name: 'AbortError' });
        if (init.signal?.aborted) throw cancelled();
        const controller = new AbortController();
        let interrupt!: () => void;
        const interrupted = new Promise<never>((_resolve, reject) => {
            interrupt = () => {
                reject(init.signal?.aborted ? cancelled() : new Error(UNREACHABLE));
                controller.abort();
            };
        });
        const timer = setTimeout(interrupt, TYNN_REQUEST_TIMEOUT_MS);
        init.signal?.addEventListener('abort', interrupt, { once: true });
        const cleanup = () => {
            clearTimeout(timer);
            init.signal?.removeEventListener('abort', interrupt);
        };
        const failure = (named?: string) => init.signal?.aborted ? cancelled() : new Error(named ?? UNREACHABLE);
        try {
            const res = await Promise.race([this.#ports.fetch(url.href, {
                method: init.method, headers, credentials: credential || anonymous ? 'omit' : 'include', redirect: 'error', signal: controller.signal,
                ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
            }), interrupted]);
            this.#noteRoute(null);
            // Return headers promptly for auth handling; the body retains the same deadline and cancellation.
            const body = Promise.race([res.text(), interrupted]).catch(() => { throw failure(); }).finally(cleanup);
            // A status-only caller need not read json(), but its failed/aborted body must still be handled.
            void body.catch(() => {});
            return { ok: res.ok, status: res.status, json: async () => { const text = await body; return text === '' ? null : JSON.parse(text) as unknown; } };
        } catch (error) {
            cleanup();
            const proxy = (error as { proxy?: unknown } | null)?.proxy;
            if (typeof proxy !== 'string') throw failure();
            this.#noteRoute(proxy);
            throw failure((error as Error).message);
        }
    }

    /** The person's projects — Genie 1's GET /api/v1/projects. Signed out is refused before any request. */
    async projects(): Promise<unknown[]> {
        if (!this.status().signedIn) throw new Error('Sign in to Tynn first (Settings → Accounts → Tynn → Open Tynn in your browser)');
        const res = await this.request('/api/v1/projects', { method: 'GET' });
        if (!res.ok) {
            const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
            throw new Error(`Tynn answered ${res.status}${typeof body?.message === 'string' ? `: ${body.message}` : ''}`);
        }
        const body = (await res.json()) as { data?: unknown };
        return Array.isArray(body.data) ? body.data : [];
    }

    /** Who a new project may belong to — Genie 1's GET /api/v1/projects/owner-options (Tynn's `data`). */
    async ownerOptions(): Promise<unknown[]> {
        if (!this.status().signedIn) throw new Error('Sign in to Tynn first (Settings → Accounts → Tynn → Open Tynn in your browser)');
        const res = await this.request('/api/v1/projects/owner-options', { method: 'GET' });
        if (!res.ok) throw new Error(await tynnRefusal(res));
        const body = (await res.json()) as { data?: unknown } | null;
        return Array.isArray(body?.data) ? body.data : [];
    }

    /**
     * A new Tynn project — Genie 1's POST /api/v1/projects (MeApiController::createProject): the body as given, Tynn's
     * `data` (the same row the project list gives) back. Tynn's own words when it refuses: a 422's message, a 403 named.
     */
    async createProject(body: { name: string; slug?: string; owner_type?: 'user' | 'organization' | 'team'; owner_id?: string }): Promise<unknown> {
        if (!this.status().signedIn) throw new Error('Sign in to Tynn first (Settings → Accounts → Tynn → Open Tynn in your browser)');
        const res = await this.request('/api/v1/projects', { method: 'POST', body });
        if (res.status === 403) throw new Error('Tynn does not let you create a project under that owner');
        if (!res.ok) throw new Error(await tynnRefusal(res));
        const answer = (await res.json()) as { data?: unknown } | null;
        return answer?.data ?? null;
    }
}

/** A refusal in Tynn's words: its `message` (Laravel's validation and errors), else its `error` code, else the status. */
async function tynnRefusal(res: TynnResponse): Promise<string> {
    const body = (await res.json().catch(() => null)) as { message?: unknown; error?: unknown } | null;
    if (typeof body?.message === 'string' && body.message.trim() !== '') return body.message;
    return `Tynn answered ${res.status}${typeof body?.error === 'string' ? `: ${body.error}` : ''}`;
}
