import { readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { lockWordOf, webPage, type MachineLockView } from '../core/machine-lock.js';
import { tynnUrlOf } from '../core/who-has-access.js';
import { runtimeDir } from './paths.js';
import { makePrivate, PRIVATE_FILE, writeJsonAtomic } from './store.js';
import { OWN } from './who-has-access.js';

/**
 * WHETHER THIS MACHINE IS LOCKED, KEPT (Tynn #1351): Tynn's last definite word, over a restart and for as long as Tynn cannot be
 * asked. Only an answer for the machine this Genie is signed in with changes it. No answer, an error, a sign-out, "not found"
 * (which is also "not allowed") and "removed" set no lock and lift none; another account's machine, or this one added to Tynn
 * again, answers for itself, and that answer counts.
 *
 * It is asked every 30 seconds while other machines can reach this one, so nobody pairs long into a lock set on tynn.ai; less often
 * while Tynn does not answer. A lock that is kept is asked about whatever that switch says, and when the person comes back to
 * Genie (Tynn #1355), so an unlock there is heard here.
 *
 * A record that cannot be read is treated as none and kept aside: until Tynn answers, the machine is open.
 */
export interface MachineLockPorts {
    readonly account: () => { host(): string; signedIn(): boolean; /** Who that is: another one is another machine at Tynn. */ who(): string | null; request(path: string, init: { method: 'GET' }): Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }> } | null;
    /** Other machines can reach this one: remote access is on. */
    readonly reachable: () => boolean;
    /** Tynn's word from elsewhere (Tynn #1323): a cloud machine is never cut off. */
    readonly cloud: () => boolean | null;
    readonly schedule: (ms: number, fn: () => void) => () => void;
    readonly random?: () => number;
    readonly now?: () => number;
    readonly log: (line: string) => void;
}

interface Kept { readonly locked: boolean; readonly host: string; readonly workstationId: string; readonly url: string }

export const LOCK_ASK_MS = 30_000;
/** Coming back to Genie again and again asks Tynn once in this time. */
const COME_BACK_MS = 3_000;
const LONGEST_ASK_MS = 5 * 60_000;
const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function keptOf(raw: unknown): Kept | null {
    const k = raw as Partial<Record<keyof Kept, unknown>> | null;
    if (k === null || typeof k !== 'object' || typeof k.locked !== 'boolean' || typeof k.host !== 'string' || typeof k.workstationId !== 'string') return null;
    if (webPage(k.host) === null) return null;
    return { locked: k.locked, host: k.host, workstationId: k.workstationId, url: tynnUrlOf(k.url, k.host) };
}

export class MachineLock {
    readonly #ports: MachineLockPorts;
    readonly #file: string;
    readonly #listeners = new Set<(view: MachineLockView | null) => void>();
    #kept: Kept | null;
    #cameBack = Number.NEGATIVE_INFINITY;
    #shown = 'null';
    #asking: Promise<void> | null = null;
    #again = false;
    /** Counts what was learned from the machine itself: an answer to a question asked before that is not newer. */
    #learned = 0;
    #failures = 0;
    #cancel: () => void = () => {};
    #started = false;
    #stopped = false;

    private constructor(ports: MachineLockPorts, file: string, kept: Kept | null) {
        this.#ports = ports;
        this.#file = file;
        this.#kept = kept;
        this.#shown = JSON.stringify(this.view());
    }

    static async open(home: string, ports: MachineLockPorts): Promise<MachineLock> {
        const file = join(runtimeDir(home), 'machine-lock.json');
        await makePrivate(file);
        let kept: Kept | null = null;
        try {
            const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
            if (text !== null) {
                kept = keptOf(JSON.parse(text));
                if (kept === null) throw new Error('it is not a record of a lock');
            }
        } catch (error) {
            const aside = join(runtimeDir(home), 'machine-lock.damaged.json');
            const moved = await rename(file, aside).then(() => `kept as ${aside}`, (failed: unknown) => `left where it is: ${why(failed)}`);
            ports.log(`machine lock: whether this machine is locked could not be read (${why(error)}), so it is open until Tynn answers; the file is ${moved}`);
        }
        return new MachineLock(ports, file, kept);
    }

    /** The lock in force; `null` = none. */
    view(): MachineLockView | null {
        const kept = this.#kept;
        if (!kept?.locked || this.#ports.cloud() === true) return null;
        return { tynn: new URL(kept.host).host, url: kept.url, ...(this.#ports.account()?.signedIn() === true ? {} : { signedOut: true as const }) };
    }

    /** Told now, and whenever it is another. */
    onChange(listener: (view: MachineLockView | null) => void): () => void {
        this.#listeners.add(listener);
        listener(this.view());
        return () => { this.#listeners.delete(listener); };
    }

    /** Something it rests on may have changed (the sign-in, whether this is a cloud machine). */
    look(): void {
        const view = this.view(), text = JSON.stringify(view);
        if (text === this.#shown) return;
        this.#shown = text;
        for (const l of [...this.#listeners]) l(view);
    }

    /** Ask at once, and by itself from here on, at a moment of its own, so not every Genie asks together. Also when remote access is turned on or the sign-in changed. */
    start(): void {
        this.#started = true;
        this.#failures = 0;
        void this.check();
        this.#arm(Math.round((this.#ports.random ?? Math.random)() * LOCK_ASK_MS));
    }

    stop(): void {
        this.#stopped = true;
        this.#cancel();
    }

    #arm(ms: number): void {
        if (this.#stopped) return;
        this.#cancel();
        this.#cancel = this.#ports.schedule(ms, () => {
            const asked = this.#ports.reachable() || this.#kept?.locked === true ? this.check() : Promise.resolve();
            void asked.then(() => this.#arm(Math.min(LOCK_ASK_MS * 2 ** Math.min(this.#failures, 10), LONGEST_ASK_MS)));
        });
    }

    /** Ask Tynn now, one question at a time; asked for again meanwhile, it asks once more. */
    check(): Promise<void> {
        if (this.#asking) { this.#again = true; return this.#asking; }
        this.#asking = (async () => { do { this.#again = false; await this.#ask(); } while (this.#again); })().finally(() => { this.#asking = null; });
        return this.#asking;
    }

    /** The person came back to a locked Genie, maybe from unlocking it on Tynn (Tynn #1355). Whether Tynn answered. */
    async askNow(): Promise<boolean> {
        const now = (this.#ports.now ?? Date.now)();
        if (this.#asking) await this.#asking;
        else if (now - this.#cameBack >= COME_BACK_MS) { this.#cameBack = now; await this.check(); }
        return this.#failures === 0;
    }

    async #ask(): Promise<void> {
        this.look();
        const account = this.#ports.account();
        if (!account?.signedIn()) { this.#failures = 0; return; }
        const host = account.host(), who = account.who(), learned = this.#learned;
        let body: unknown;
        try {
            const res = await account.request(OWN, { method: 'GET' });
            if (!res.ok) { this.#failures += 1; return; }
            body = await res.json();
        } catch { this.#failures += 1; return; }
        // It answers again: the long wait that a time without answers left is over too.
        if (this.#failures > 0 && this.#started) this.#arm(LOCK_ASK_MS);
        this.#failures = 0;
        // Asked before this machine was locked here, or for whoever was signed in before: not the last word.
        const now = this.#ports.account();
        if (learned !== this.#learned || now?.signedIn() !== true || now.who() !== who || now.host() !== host) return;
        const said = lockWordOf(body);
        if (said.word === null) { if (said.why) this.#ports.log(`machine lock: nothing was changed: ${said.why}`); return; }
        await this.#keep({ locked: said.word === 'locked', host, workstationId: said.workstationId, url: tynnUrlOf((body as { manage_url?: unknown }).manage_url, host) });
    }

    /** Tynn has just locked it because it was asked to here. */
    async lockedHere(workstationId: string): Promise<void> {
        const host = this.#ports.account()?.host();
        if (host === undefined) return;
        this.#learned += 1;
        await this.#keep({ locked: true, host, workstationId, url: tynnUrlOf(null, host) });
    }

    async #keep(next: Kept): Promise<void> {
        const before = this.#kept;
        if (before && before.locked === next.locked && before.host === next.host && before.workstationId === next.workstationId && before.url === next.url) return;
        this.#kept = next;
        if ((before?.locked ?? false) !== next.locked) this.#ports.log(next.locked ? 'machine lock: this machine is locked: no paired device is let in until it is unlocked on Tynn' : 'machine lock: this machine is not locked any more');
        // In force before it is on disk: whoever is connected is cut off now.
        this.look();
        await writeJsonAtomic(this.#file, next, PRIVATE_FILE).catch((error: unknown) => { this.#ports.log(`machine lock: this holds until Genie closes: it could not be kept (${why(error)})`); });
    }
}
