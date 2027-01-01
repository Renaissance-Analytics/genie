import { createPrivateKey } from 'node:crypto';
import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { withTynnVersion } from '../core/tynn-api-version.js';
import { tynnTooOld } from '../core/tynn-too-old.js';
import type { SuddenEnds } from '../core/safe-mode.js';
import { isOwnerOnlyFile } from './private-credentials.js';
import type { IdentityStore, StoredIdentity } from './workstation-identity.js';

/**
 * A MACHINE NOBODY SITS AT (Tynn #1567): a cloud workstation. Who it is was decided when it was made: Tynn has its record and
 * its public key, and it is started with that record's id (`GENIE_MACHINE_ID`) and a file with the private key
 * (`GENIE_MACHINE_KEY_FILE`). So it registers nothing, keeps no key of its own, and signs in to Tynn by itself with that key
 * (Tynn #1563), with the rights Tynn gives a machine and no more. No sign-in code is taken there.
 *
 * The key is in a file and never in a variable: what a host is started with is easily read, and is handed on. The file may be a
 * pipe. A pipe gives its key once: every start of Genie needs one of its own.
 */
export type ManagedMachine = StoredIdentity;
export type ManagedMachineRead = { readonly kind: 'none' } | { readonly kind: 'machine'; readonly machine: ManagedMachine } | { readonly kind: 'refused'; readonly reason: string };

export const MACHINE_ENV = ['GENIE_MACHINE_ID', 'GENIE_MACHINE_KEY_FILE'] as const;
/** The rights Tynn gives a machine that signs in by itself. Its account takes these and no others. */
export const MACHINE_SCOPE = 'genie:cloud-machine';
const KEY_FILE_MAX = 16_384;
const PIPE_WAIT_MS = 10_000;
const PIPE_LOOK_MS = 25;

/**
 * What a pipe gives until whoever writes into it closes it; null when that is not so in time. It never waits for ever: opened
 * without waiting, a pipe nobody writes into reads as ended (0 bytes), and one that is held open says EAGAIN.
 */
async function readPipe(handle: FileHandle, waitMs: number): Promise<string | null> {
    // As much as a key file may have, and no more is ever read.
    const part = Buffer.alloc(KEY_FILE_MAX);
    let size = 0;
    for (const end = Date.now() + waitMs; Date.now() < end; await sleep(PIPE_LOOK_MS)) {
        try {
            for (;;) {
                const { bytesRead } = await handle.read(part, size, part.length - size, null);
                size += bytesRead;
                if (bytesRead === 0 && size > 0) return part.toString('utf8', 0, size);
                if (bytesRead === 0) break;
            }
        } catch (error) {
            if (errorCode(error) !== 'EAGAIN') throw error;
        }
    }
    return null;
}

const errorCode = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? 'an error';
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Who this machine was given to be. Anything half given, or that cannot be read, is refused: it is never taken for an ordinary computer, which would register itself anew. */
export async function managedMachineFrom(env: Readonly<Record<string, string | undefined>>, seams: { readonly platform?: NodeJS.Platform; /** Whether others on this machine can read the key. A test seam. */ readonly tooOpen?: (file: string, mode: number) => Promise<boolean>; /** How long a pipe may take. A test seam. */ readonly pipeWaitMs?: number } = {}): Promise<ManagedMachineRead> {
    const id = env.GENIE_MACHINE_ID?.trim() ?? '', file = env.GENIE_MACHINE_KEY_FILE?.trim() ?? '';
    const refused = (why: string): ManagedMachineRead => ({ kind: 'refused', reason: `Genie will not start as the workstation it was given to be: ${why}` });
    // Only names that are not there at all make an ordinary computer. A compose file whose values are not set gives them empty.
    const named = MACHINE_ENV.filter((name) => env[name] !== undefined);
    if (named.length === 0) return { kind: 'none' };
    if (id === '' && file === '') return refused(`${named.join(' and ')} ${named.length === 1 ? 'is' : 'are'} there and empty.`);
    if (id === '') return refused('GENIE_MACHINE_KEY_FILE is set and GENIE_MACHINE_ID is not set.');
    if (file === '') return refused('GENIE_MACHINE_ID is set and GENIE_MACHINE_KEY_FILE is not set.');
    if (!/^[0-9a-z]{26}$/i.test(id)) return refused('GENIE_MACHINE_ID is not a workstation id.');
    const tooOpen = seams.tooOpen ?? ((seams.platform ?? process.platform) === 'win32'
        ? async (path: string) => !(await isOwnerOnlyFile(path))
        : async (_path: string, mode: number) => (mode & 0o077) !== 0);
    let pem: string;
    try {
        const handle = await open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
        try {
            const entry = await handle.stat();
            if (!(entry.isFile() || entry.isFIFO()) || entry.size > KEY_FILE_MAX) return refused(`${file} (GENIE_MACHINE_KEY_FILE) is not a key file.`);
            if (await tooOpen(file, entry.mode)) return refused(`${file} (GENIE_MACHINE_KEY_FILE) is a private key that others on this machine can read. Make it readable by the user Genie runs as only.`);
            const waitMs = seams.pipeWaitMs ?? PIPE_WAIT_MS;
            const text = entry.isFIFO() ? await readPipe(handle, waitMs) : await handle.readFile('utf8');
            if (text === null) return refused(`${file} (GENIE_MACHINE_KEY_FILE) is a pipe that gave no whole key within ${Math.round(waitMs / 1000)} seconds. A pipe gives its key once, so each start of Genie needs a new one.`);
            pem = text;
        } finally { await handle.close(); }
    } catch (error) {
        return refused(`${file} (GENIE_MACHINE_KEY_FILE) could not be read (${errorCode(error)}).`);
    }
    // What is in the file is never said.
    try { if (createPrivateKey(pem).asymmetricKeyType !== 'ed25519') throw new Error(); } catch { return refused(`${file} (GENIE_MACHINE_KEY_FILE) does not hold an Ed25519 private key.`); }
    return { kind: 'machine', machine: { workstationId: id, privateKeyPem: pem } };
}

/** Its identity where a computer's own is kept: that one, for that Tynn, and nothing is ever written. */
export function managedIdentityStore(machine: ManagedMachine, tynnHost: string): IdentityStore {
    return {
        canWrite: () => false,
        read: async (host) => (host === tynnHost ? machine : null),
        write: async () => { throw new Error(GIVEN_IDENTITY); },
        recorded: async (host) => (host === tynnHost ? machine.workstationId : null),
    };
}
export const GIVEN_IDENTITY = 'This workstation was given its identity when it was made, so it cannot register itself.';

export type SignInAnswer =
    | { readonly kind: 'signed-in'; readonly token: string; readonly scopes: readonly string[]; readonly userId: string }
    | { readonly kind: 'refused'; readonly error: string; readonly message: string }
    | { readonly kind: 'no-answer'; readonly reason: string };

/** What a machine asks Tynn with its own key: no session, no cookies, no account. */
export function machineTynnCalls(input: { tynnHost: string; workstationId: string; authHeader: () => string | Promise<string>; fetch: (url: string, init?: RequestInit) => Promise<Response>; log?: (line: string) => void }) {
    const url = (what: string): string => `${input.tynnHost.replace(/\/+$/, '')}/api/v1/workstations/${encodeURIComponent(input.workstationId)}/${what}`;
    const headers = async (): Promise<Record<string, string>> => withTynnVersion({ accept: 'application/json', authorization: await input.authHeader() });
    return {
        async signIn(): Promise<SignInAnswer> {
            let res: Response;
            try { res = await input.fetch(url('tynn-sign-in'), { method: 'POST', headers: await headers() }); } catch (error) { return { kind: 'no-answer', reason: `Tynn could not be reached (${said(error)})` }; }
            const body = (await res.json().catch(() => null)) as { token?: unknown; scopes?: unknown; workstation_id?: unknown; user?: { id?: unknown } | null; error?: unknown; message?: unknown } | null;
            const tooOld = tynnTooOld(res.status, body);
            if (tooOld) return { kind: 'no-answer', reason: tooOld.reason };
            if (res.status === 409 && typeof body?.error === 'string') return { kind: 'refused', error: body.error, message: typeof body.message === 'string' && body.message !== '' ? body.message : `Tynn refused the sign-in (${body.error})` };
            if (res.status === 410) return { kind: 'refused', error: 'workstation_removed', message: 'This workstation was removed in Tynn.' };
            // Tynn's one answer for no proof, a wrong one and no such machine.
            if (res.status === 404) return { kind: 'no-answer', reason: 'Tynn did not take this workstation’s key' };
            if (!res.ok) return { kind: 'no-answer', reason: `Tynn answered ${res.status}` };
            if (typeof body?.token !== 'string' || !Array.isArray(body.scopes) || !body.user || (typeof body.user.id !== 'string' && typeof body.user.id !== 'number') || String(body.workstation_id).toLowerCase() !== input.workstationId.toLowerCase()) return { kind: 'no-answer', reason: 'Tynn answered without a sign-in for this workstation' };
            return { kind: 'signed-in', token: body.token, scopes: body.scopes.filter((s): s is string => typeof s === 'string'), userId: String(body.user.id) };
        },
        /** Whether remote access is on here, so its owner's list can say why it is not connected (Tynn #1574). `false`: not taken. */
        async remoteAccess(on: boolean): Promise<boolean> {
            const not = (why: string): false => { input.log?.(`Tynn was not told whether remote access is on here: ${why}; it is told again`); return false; };
            try {
                const res = await input.fetch(url('remote-access'), { method: 'PUT', headers: { ...await headers(), 'content-type': 'application/json' }, body: JSON.stringify({ on }) });
                return res.ok || not(`HTTP ${res.status}`);
            } catch (error) { return not(said(error)); }
        },
        /** When this machine was cut off, and whether it is in safe mode, for its owner (Tynn #1650); `took` = Tynn has it. `false`: not taken. A Tynn that does not answer to it (404: one from before it, or this machine was removed) is asked again at the next start or change, not before. */
        async suddenEnds(ends: SuddenEnds, took: () => void = () => {}): Promise<boolean> {
            const not = (why: string): false => { input.log?.(`Tynn was not told of this machine’s sudden ends: ${why}; it is told again`); return false; };
            try {
                const res = await input.fetch(url('sudden-ends'), { method: 'PUT', headers: { ...await headers(), 'content-type': 'application/json' }, body: JSON.stringify({ order: ends.order, safe_mode: ends.safeMode, ends: ends.ends }) });
                if (res.ok) took();
                return res.ok || res.status === 404 || not(`HTTP ${res.status}`);
            } catch (error) { return not(said(error)); }
        },
    };
}

export type Schedule = (ms: number, fn: () => void) => () => void;
const nth = (steps: readonly number[], n: number): number => steps[Math.min(n, steps.length - 1)]!;

/** How long before Tynn is asked for the sign-in again: longer each time, and never given up, for nobody is there to press anything. */
const SIGN_IN_RETRY_MS = [5_000, 15_000, 60_000, 300_000] as const;
/** Its owner signed it out: in within a minute of their allowing it again. */
const SIGNED_OUT_RETRY_MS = 60_000;
/** A sign-in that ended sooner than this did not last: the next is not asked for at once (two machines given one identity would take it from each other without end). */
const LASTED_MS = 10 * 60_000;

export interface MachineSignInPorts {
    readonly account: {
        status(): { readonly signedIn: boolean };
        onChange(listener: () => void): () => void;
        machineSignedIn(issued: { readonly token: string; readonly scopes: readonly string[]; readonly userId: string }): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
    };
    readonly ask: () => Promise<SignInAnswer>;
    readonly schedule: Schedule;
    readonly now?: () => number;
    readonly log: (line: string) => void;
}

/** The machine's sign-in to Tynn, kept: asked for at its start, whenever it ends, and again until there is one. */
export class MachineSignIn {
    readonly #p: MachineSignInPorts;
    #why: string | null = null;
    #tries = 0;
    #at = Number.NEGATIVE_INFINITY;
    #busy = false;
    #stopped = false;
    #cancel: (() => void) | null = null;
    #off: () => void = () => {};
    constructor(ports: MachineSignInPorts) { this.#p = ports; }

    /** Why it is not signed in, in words; null while it is, or while it has not asked yet. */
    why(): string | null { return this.#p.account.status().signedIn ? null : this.#why; }
    start(): void { this.#off = this.#p.account.onChange(() => { this.#look(); }); this.#look(); }
    stop(): void { this.#stopped = true; this.#off(); this.#cancel?.(); this.#cancel = null; }

    #now(): number { return (this.#p.now ?? Date.now)(); }
    #look(): void {
        if (this.#stopped || this.#busy) return;
        if (this.#p.account.status().signedIn) { this.#cancel?.(); this.#cancel = null; this.#why = null; return; }
        if (this.#cancel) return;
        if (this.#now() - this.#at < LASTED_MS) { this.#later('Tynn ended this workstation’s sign-in', nth(SIGN_IN_RETRY_MS, this.#tries)); return; }
        this.#tries = 0;
        void this.#ask();
    }
    #later(why: string, ms: number): void {
        if (this.#stopped) return;
        if (why !== this.#why) this.#p.log(`tynn sign-in: not signed in: ${why}; it asks again by itself`);
        this.#why = why;
        this.#tries += 1;
        this.#cancel = this.#p.schedule(ms, () => { this.#cancel = null; if (!this.#p.account.status().signedIn) void this.#ask(); });
    }
    async #ask(): Promise<void> {
        if (this.#stopped || this.#busy) return;
        this.#busy = true;
        let why: string, wait = nth(SIGN_IN_RETRY_MS, this.#tries);
        try {
            const answer = await this.#p.ask();
            if (this.#stopped) return;
            if (answer.kind === 'signed-in') {
                const taken = await this.#p.account.machineSignedIn(answer);
                if (taken.ok) { this.#at = this.#now(); this.#why = null; this.#p.log('tynn sign-in: signed in as this workstation’s owner, with this workstation’s own rights'); return; }
                why = taken.reason;
            } else {
                why = answer.kind === 'refused' ? answer.message : answer.reason;
                if (answer.kind === 'refused' && answer.error === 'signed_out_by_owner') wait = SIGNED_OUT_RETRY_MS;
            }
        } catch (error) { why = said(error); } finally { this.#busy = false; }
        this.#later(why, wait);
    }
}

const REPORT_RETRY_MS = [15_000, 60_000, 300_000, 3_600_000] as const;

interface ReportPorts<T> { readonly workstationId: () => string | null; readonly what: () => T; readonly say: (workstationId: string, what: T) => Promise<boolean>; readonly schedule: Schedule }

/** What Tynn is told of a machine, once and at each change. What was not taken is said again later; a change meanwhile does not wait for that. */
export class MachineReport<T> {
    readonly #p: ReportPorts<T>;
    #said: string | null = null;
    /** What Tynn did not take, while it waits to be said again. */
    #refused: string | null = null;
    #tries = 0;
    #busy = false;
    #cancel: (() => void) | null = null;
    #stopped = false;
    constructor(ports: ReportPorts<T>) { this.#p = ports; }

    stop(): void { this.#stopped = true; this.#cancel?.(); this.#cancel = null; }
    check(): void {
        const id = this.#p.workstationId();
        if (this.#stopped || this.#busy || id === null) return;
        const now = this.#p.what(), what = `${id} ${JSON.stringify(now)}`;
        if (this.#cancel) {
            if (what === this.#refused) return;
            this.#cancel(); this.#cancel = null; this.#tries = 0;
        }
        if (what === this.#said) return;
        this.#busy = true;
        void this.#p.say(id, now).catch(() => false).then((taken) => {
            this.#busy = false;
            if (this.#stopped) return;
            if (taken) { this.#said = what; this.#tries = 0; this.check(); return; }
            // It may have been taken all the same, with only the answer lost: what Tynn has now is not known.
            this.#said = null; this.#refused = what;
            this.#cancel = this.#p.schedule(nth(REPORT_RETRY_MS, this.#tries), () => { this.#cancel = null; this.check(); });
            this.#tries += 1;
            // Changed while it was being said: that does not wait either.
            this.check();
        });
    }
}

/** Whether remote access is on here (Tynn #1574): every machine with a key, a person's too. */
export class RemoteAccessReport extends MachineReport<boolean> {
    constructor({ on, ...ports }: Omit<ReportPorts<boolean>, 'what'> & { readonly on: () => boolean }) { super({ ...ports, what: on }); }
}
