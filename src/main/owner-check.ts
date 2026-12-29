import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { release, userInfo } from 'node:os';
import { join } from 'node:path';
import { CouncilError } from '../core/council/index.js';
import type { PasswordAnswer, PasswordQuestion } from './linux-elevation.js';
import type { AskedFrom, OwnerCheck } from './owner-proof.js';
import { runtimeDir } from './paths.js';
import { writeJsonAtomic } from './store.js';
import { execFileRunner } from './toolchain-runner.js';
import { ownLauncherPath } from './win-launcher.js';

/**
 * HOW A PERSON SHOWS WHO THEY ARE, on this machine (Tynn #1193). Only owner-proof.ts asks, and only for this machine's own
 * window. Anything but a clear yes is a refusal, in words.
 *
 * LINUX: the account's own password, by `unix_chkpwd`, the helper every PAM login uses: it runs as root, answers only about
 * the account that calls it, and starts nothing. THE PASSWORD GOES ONE PLACE, that helper's stdin, by Genie's own runner
 * (toolchain-runner.ts), which writes down nothing it is given. It is in no argument, environment, file, log line or error,
 * and nothing here keeps it once the helper has answered.
 *
 * WRONG TRIES ARE COUNTED HERE, for the account and across restarts, since the helper itself counts none. A program that
 * runs as this person can call the helper without Genie; no count of Genie's reaches that.
 *
 * WINDOWS: Genie's window shows what is confirmed, then Windows Hello's own dialog asks over it. Genie's own program, the one
 * of this install (ownLauncherPath), asks Windows (native/launcher/src/owner_check.rs) and names that window. Only the word Verified counts. That Hello is there is not
 * that somebody passed it.
 *
 * WHAT IT IS: Genie asks the system whether the person at the computer confirms, and keeps the answer it got. It does not protect
 * against a program that already changes Genie's own files under the same account.
 */

export const TRIES = 5;
export const WAIT_MS = 15 * 60_000;
const HELPER_MS = 30_000;
/** As long as Genie's own prompt waits (elevation-broker.ts). */
const HELLO_MS = 5 * 60_000;
const LOOK_MS = 30_000;
/** How long an answer to "is Hello set up" is good for; the page asks at each read. */
const LOOKED_MS = 60_000;

const NO_COUNT = 'Genie cannot keep its count of wrong passwords on this machine, so it checks none';
const waitText = (ms: number): string => { const n = Math.max(1, Math.ceil(ms / 60_000)); return `Too many wrong passwords. You can try again in ${n} minute${n === 1 ? '' : 's'}`; };

interface Count { readonly wrong: number; /** Until when none is taken, or null. */ readonly until: number | null }
const FRESH: Count = { wrong: 0, until: null };
function countOf(text: string): Count | null {
    let v: unknown;
    try { v = JSON.parse(text); } catch { return null; }
    if (typeof v !== 'object' || v === null) return null;
    const { wrong, until } = v as Partial<Record<keyof Count, unknown>>;
    return Number.isSafeInteger(wrong) && (wrong as number) >= 0 && (until === null || Number.isSafeInteger(until)) ? { wrong: wrong as number, until: until as number | null } : null;
}

/** One try, counted already. */
export interface OwnerTry {
    /** It was the right password: the count starts again. */
    right(): Promise<void>;
    /** Nothing was checked: it does not count. */
    void(): Promise<void>;
    /** How many are left when it was wrong. */
    readonly left: number;
}
export class OwnerTries {
    readonly #file: string;
    readonly #now: () => number;
    constructor(file: string, now: () => number = Date.now) { this.#file = file; this.#now = now; }

    /** Why none is taken now, or null. */
    async waits(): Promise<string | null> {
        const { until } = await this.#read();
        return until === null ? null : waitText(until - this.#now());
    }

    /** Counts a try before it is checked, so that ending Genie while it is does not give it back. */
    async begin(): Promise<OwnerTry> {
        const now = await this.#read();
        if (now.until !== null) throw new CouncilError(waitText(now.until - this.#now()));
        const wrong = now.wrong + 1;
        await this.#write({ wrong, until: wrong >= TRIES ? this.#now() + WAIT_MS : null });
        return { left: TRIES - wrong, right: () => this.#write(FRESH), void: () => this.#write(now) };
    }

    async #read(): Promise<Count> {
        let kept: Count | null;
        try { kept = countOf(await readFile(this.#file, 'utf8')); } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new CouncilError(NO_COUNT);
            return FRESH;
        }
        const latest = this.#now() + WAIT_MS;
        if (kept !== null && kept.until === null) return kept.wrong < TRIES ? kept : this.#wait(latest);
        // One that cannot be read is no new start, and a clock put back makes no longer wait.
        if (kept === null || kept.until! > latest) return this.#wait(latest);
        return kept.until! > this.#now() ? kept : FRESH;
    }
    async #wait(until: number): Promise<Count> { const count = { wrong: TRIES, until }; await this.#write(count); return count; }
    async #write(count: Count): Promise<void> {
        try { await writeJsonAtomic(this.#file, count, { mode: 0o600 }); } catch { throw new CouncilError(NO_COUNT); }
    }
}

export interface PasswordPorts {
    /** Asks the window the act came from (elevation-broker.ts). */
    ask(by: AskedFrom, question: PasswordQuestion): Promise<PasswordAnswer>;
    /** The helper's whole path, or null when there is none to trust. */
    helper(): string | null;
    /** The helper's exit code; null when it did not answer. */
    run(helper: string, args: readonly string[], password: string): Promise<number | null>;
    /** The OS account Genie runs as. */
    user(): string;
    readonly tries: OwnerTries;
    /** Never given the password. */
    log?(line: string): void;
}
const NO_HELPER = 'This machine has no password helper Genie can trust (unix_chkpwd, from Linux-PAM), so it cannot check who you are';
/** What the helper would read as another password than was typed, or as none. */
const notOne = (password: string): string | null => (password === '' ? 'Type your password' : /[\0\r\n]/.test(password) || Buffer.byteLength(password) > 511 ? 'That cannot be a password of this computer' : null);

export function passwordCheck(ports: PasswordPorts): OwnerCheck {
    return {
        cannot: async () => (ports.helper() === null ? NO_HELPER : null),
        async ask({ by, says, shows }) {
            let retry: string | null = null;
            for (let attempt = 1; ; attempt += 1) {
                const wait = await ports.tries.waits();
                if (wait !== null) throw new CouncilError(wait);
                const helper = ports.helper();
                if (helper === null) throw new CouncilError(NO_HELPER);
                const answer = await ports.ask(by, { purpose: 'identity', title: says, shows, items: [], commands: [], attempt, retry });
                if ('refused' in answer) throw new CouncilError(answer.refused);
                retry = notOne(answer.password);
                if (retry !== null) continue;
                const one = await ports.tries.begin();
                // `nonull`: an account with no password passes nothing.
                const code = await ports.run(helper, [ports.user(), 'nonull'], answer.password);
                ports.log?.(`owner check: password helper exit=${code ?? 'none'}`);
                if (code === 0) {
                    await one.right();
                    return { method: 'account-password', evidence: { helper: 'unix_chkpwd' } };
                }
                if (code !== 7) {
                    await one.void();
                    throw new CouncilError(`This machine’s password helper did not answer as it should (${code === null ? 'no answer' : `exit ${code}`}), so Genie cannot tell whether it is you`);
                }
                retry = `That password was not accepted. ${one.left === 1 ? '1 try' : `${one.left} tries`} left`;
            }
        },
    };
}

/** From root's own folders only, and only one that root alone can change and that may read the passwords. */
export function passwordHelper(stat: (path: string) => { uid: number; mode: number; isFile(): boolean } | null = (p) => { try { return statSync(p); } catch { return null; } }): string | null {
    return ['/usr/bin/unix_chkpwd', '/usr/sbin/unix_chkpwd', '/sbin/unix_chkpwd'].find((p) => { const s = stat(p); return s !== null && s.isFile() && s.uid === 0 && (s.mode & 0o6000) !== 0 && (s.mode & 0o022) === 0; }) ?? null;
}

/** The password and one NUL, on stdin; what the helper prints is not looked at. */
export const runHelper: PasswordPorts['run'] = (helper, args, password) =>
    execFileRunner(helper, args, { input: `${password}\0`, timeoutMs: HELPER_MS, cwd: '/', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, onlyEnv: true }).then((r) => r.exitCode, () => null);

// --- Windows Hello ---------------------------------------------------------------------------------------------------------

export interface HelloPorts {
    /** Asks the window the act came from (elevation-broker.ts): what is confirmed is read there, and Windows' own dialog follows. */
    ask: PasswordPorts['ask'];
    /** Genie's own program that asks Windows, by its whole path; null: it is not here. */
    helper(): string | null;
    /** Runs it, with `message` on its stdin. `code` null: it did not end in time, or did not start. */
    run(helper: string, args: readonly string[], message: string, timeoutMs: number): Promise<{ readonly code: number | null; readonly out: string }>;
    /** Which Windows this is: `10.0.<build>`. */
    system(): string;
    now(): number;
    /** Told when "is it set up" has another answer than before. */
    changed(): void;
}
const AVAILABLE = ['owner-check', 'available'], verify = (window: string): readonly string[] => ['owner-check', 'verify', window];

const NOT_SET_UP = 'Windows Hello is not set up on this computer. Set up a PIN in Windows Settings first';
const HELLO_SAYS: Readonly<Record<string, string>> = {
    DeviceNotPresent: NOT_SET_UP, NotConfiguredForUser: NOT_SET_UP, DisabledByPolicy: 'Windows Hello is switched off on this computer by a rule',
    DeviceBusy: 'Windows Hello is busy. Try again in a moment', RetriesExhausted: 'Windows Hello took too many tries. Try again later', Canceled: 'You cancelled Windows Hello, so nothing was decided',
};
const NOT_SAID = 'Windows did not say that it is you, so nothing was decided';
const LOOKING = 'Genie is still asking Windows whether Hello is set up on this computer';
const LATE = 'Nobody answered Windows Hello in time, so nothing was decided';
const NO_HELLO = 'Windows did not say whether Hello is set up on this computer';
/** The first Windows that lets a desktop program ask over its own window. */
const WINDOWS_11 = 22_000;
const NEEDS_11 = 'This check needs Windows 11';
const NO_PART = 'The part of Genie that asks Windows Hello is missing. Install Genie again';
const NO_WINDOW = 'Genie could not tell Windows which window asks, so nothing was decided';
/** What the program answers to words it does not know: the launcher is updated on its own, and may be older than this host. */
const NOT_KNOWN = 125, OLD_PART = 'This Genie is too old to ask Windows Hello. Update Genie first';
const inWords = ({ code, out }: { readonly code: number | null; readonly out: string }, other: string): string => (code === NOT_KNOWN ? OLD_PART : code === 0 && Object.hasOwn(HELLO_SAYS, out) ? HELLO_SAYS[out]! : other);

export function helloCheck(ports: HelloPorts): OwnerCheck {
    let known: { readonly why: string | null; readonly at: number } | null = null, looking = false;
    /** What asks Windows here, or why nothing can. */
    const part = (): { readonly helper: string } | { readonly why: string } => {
        if (!(Number(/^10\.0\.(\d+)$/.exec(ports.system())?.[1]) >= WINDOWS_11)) return { why: NEEDS_11 };
        const helper = ports.helper();
        return helper === null ? { why: NO_PART } : { helper };
    };
    const look = async (helper: string): Promise<void> => {
        looking = true;
        const said = await ports.run(helper, AVAILABLE, '', LOOK_MS).catch(() => ({ code: null, out: '' }));
        const why = said.code === 0 && said.out === 'Available' ? null : inWords(said, NO_HELLO), was = known;
        known = { why, at: ports.now() };
        looking = false;
        if (was === null || was.why !== why) ports.changed();
    };
    return {
        // Asking Windows takes seconds, so a page never waits for it: it reads again when the answer is another one.
        async cannot() {
            const here = part();
            if ('why' in here) return here.why;
            if (!looking && (known === null || ports.now() - known.at >= LOOKED_MS)) void look(here.helper);
            return known === null ? LOOKING : known.why;
        },
        async ask({ by, says, shows }) {
            const here = part();
            if ('why' in here) throw new CouncilError(here.why);
            // Windows’ dialog has room for a line. What is confirmed is read in Genie’s own window first.
            const read = await ports.ask(by, { purpose: 'identity', confirm: true, title: says, shows, items: [], commands: [], attempt: 1, retry: null });
            if ('refused' in read) throw new CouncilError(read.refused);
            // The window answers with which one it is, for Windows to ask over it.
            const window = read.password;
            if (!/^[1-9]\d{0,19}$/.test(window)) throw new CouncilError(NO_WINDOW);
            const said = await ports.run(here.helper, verify(window), says, HELLO_MS);
            if (said.code === 0 && said.out === 'Verified') return { method: 'windows-hello', evidence: { answer: said.out, window: 'named', system: ports.system() } };
            throw new CouncilError(said.code === null ? LATE : inWords(said, NOT_SAID));
        },
    };
}

/** What the program prints is one word and a line end. */
export const runHello: HelloPorts['run'] = (helper, args, message, timeoutMs) =>
    execFileRunner(helper, args, { input: message, timeoutMs }).then((r) => ({ code: r.exitCode, out: r.streams.stdout.replace(/\r?\n$/, '') }), () => ({ code: null, out: '' }));

// ---------------------------------------------------------------------------------------------------------------------------

export interface OwnerCheckPorts {
    readonly home: string;
    ask: PasswordPorts['ask'];
    /** Whether it can be passed here is another answer than before. */
    changed(): void;
    log?(line: string): void;
    readonly platform?: NodeJS.Platform;
    /** For a test: where the host runs, which Windows this is, and how the program is run. */
    readonly from?: string;
    readonly system?: HelloPorts['system'];
    readonly run?: HelloPorts['run'];
}
const NOT_HERE = 'Genie can check who you are on Linux and Windows only so far', NOT_ON_A_MAC = 'Genie cannot check who you are on a Mac yet';

/** This machine's own check. Handed over by genie-host, to host-councils.ts alone. */
export function ownerCheckHere({ home, ask, changed, log, platform = process.platform, from, system = release, run = runHello }: OwnerCheckPorts): OwnerCheck {
    if (platform === 'linux') return passwordCheck({ ask, helper: passwordHelper, run: runHelper, user: () => userInfo().username, tries: new OwnerTries(join(runtimeDir(home), 'owner-check.json')), ...(log ? { log } : {}) });
    if (platform === 'win32') return helloCheck({ ask, helper: () => ownLauncherPath({ platform, ...(from === undefined ? {} : { from }) }), run, system, now: Date.now, changed });
    const none = platform === 'darwin' ? NOT_ON_A_MAC : NOT_HERE;
    return { cannot: async () => none, ask: async () => { throw new CouncilError(none); } };
}
