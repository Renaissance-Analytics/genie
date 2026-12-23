import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { CouncilError } from '../core/council/index.js';
import { systemProgram } from '../core/program-lookup.js';
import type { PasswordAnswer, PasswordQuestion } from './linux-elevation.js';
import type { AskedFrom, OwnerCheck } from './owner-proof.js';
import { runtimeDir } from './paths.js';
import { writeJsonAtomic } from './store.js';

/**
 * HOW A PERSON SHOWS WHO THEY ARE, on this machine (Tynn #1193). Only owner-proof.ts asks, and only for this machine's own
 * window. Anything but a clear yes is a refusal, in words.
 *
 * LINUX: the account's own password, by `unix_chkpwd`, the helper every PAM login uses: it runs as root, answers only about
 * the account that calls it, and starts nothing. THE PASSWORD GOES ONE PLACE, that helper's stdin. It is in no argument,
 * environment, file, log line or error, and nothing here holds it once the helper has answered.
 *
 * WRONG TRIES ARE COUNTED HERE, for the account and across restarts, since the helper itself counts none. A program that
 * runs as this person can call the helper without Genie; no count of Genie's reaches that.
 *
 * WINDOWS: Windows Hello's own dialog. Only the word Verified counts. That Hello is there is not that somebody passed it.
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
        async ask({ by, says }) {
            let retry: string | null = null;
            for (let attempt = 1; ; attempt += 1) {
                const wait = await ports.tries.waits();
                if (wait !== null) throw new CouncilError(wait);
                const helper = ports.helper();
                if (helper === null) throw new CouncilError(NO_HELPER);
                const answer = await ports.ask(by, { purpose: 'identity', title: says, items: [], commands: [], attempt, retry });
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

/** The password and one NUL, on stdin; what the helper prints is read by nobody. */
export const runHelper: PasswordPorts['run'] = (helper, args, password) => new Promise((resolve) => {
    const input = Buffer.from(`${password}\0`, 'utf8');
    const done = (code: number | null): void => { clearTimeout(timer); input.fill(0); resolve(code); };
    const child = spawn(helper, [...args], { stdio: ['pipe', 'ignore', 'ignore'], env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, cwd: '/', shell: false });
    const timer = setTimeout(() => { child.kill('SIGKILL'); done(null); }, HELPER_MS);
    child.on('error', () => done(null));
    child.on('close', (code) => done(code));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
});

// --- Windows Hello ---------------------------------------------------------------------------------------------------------

export interface HelloPorts {
    /** Runs one of the two scripts, with `message` on its stdin. `code` null: it did not end in time, or did not start. */
    run(script: string, message: string, timeoutMs: number): Promise<{ readonly code: number | null; readonly out: string }>;
    now(): number;
    /** Told when "is it set up" has another answer than before. */
    changed(): void;
}
/** Both scripts are constants: what the person reads reaches Windows as data. It says what Windows answers, by name, and nothing else. */
const hello = (type: string, call: string): string => `$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    [void][Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
    $message = (New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)).ReadToEnd()
    $task = $asTask.MakeGenericMethod([Windows.Security.Credentials.UI.${type}]).Invoke($null, @([Windows.Security.Credentials.UI.UserConsentVerifier]::${call}))
    $task.Wait()
    [Console]::Out.Write($task.Result.ToString())
    exit 0
} catch { exit 1 }
`;
export const HELLO_AVAILABLE = hello('UserConsentVerifierAvailability', 'CheckAvailabilityAsync()');
export const HELLO_VERIFY = hello('UserConsentVerificationResult', 'RequestVerificationAsync($message)');

const HELLO_SAYS: Readonly<Record<string, string>> = {
    DeviceNotPresent: 'Windows Hello is not set up on this machine', NotConfiguredForUser: 'Windows Hello is not set up on this machine', DisabledByPolicy: 'Windows Hello is switched off on this machine by a rule',
    DeviceBusy: 'Windows Hello is busy. Try again in a moment', RetriesExhausted: 'Windows Hello took too many tries. Try again later', Canceled: 'You cancelled Windows Hello, so nothing was decided',
};
const NOT_SAID = 'Windows did not say that it is you, so nothing was decided';
const LOOKING = 'Genie is still asking Windows whether Hello is set up on this machine';
const LATE = 'Nobody answered Windows Hello in time, so nothing was decided';
const NO_HELLO = 'Windows did not say whether Hello is set up on this machine';
const inWords = (out: string, other: string): string => (Object.hasOwn(HELLO_SAYS, out) ? HELLO_SAYS[out]! : other);

export function helloCheck(ports: HelloPorts): OwnerCheck {
    let known: { readonly why: string | null; readonly at: number } | null = null, looking = false;
    const look = async (): Promise<void> => {
        looking = true;
        const { code, out } = await ports.run(HELLO_AVAILABLE, '', LOOK_MS).catch(() => ({ code: null, out: '' }));
        const why = code === 0 && out === 'Available' ? null : inWords(code === 0 ? out : '', NO_HELLO), was = known;
        known = { why, at: ports.now() };
        looking = false;
        if (was === null || was.why !== why) ports.changed();
    };
    return {
        // Asking Windows takes seconds, so a page never waits for it: it reads again when the answer is another one.
        async cannot() {
            if (!looking && (known === null || ports.now() - known.at >= LOOKED_MS)) void look();
            return known === null ? LOOKING : known.why;
        },
        async ask({ says }) {
            const { code, out } = await ports.run(HELLO_VERIFY, says, HELLO_MS);
            if (code === 0 && out === 'Verified') return { method: 'windows-hello', evidence: { answer: out } };
            throw new CouncilError(code === null ? LATE : inWords(code === 0 ? out : '', NOT_SAID));
        },
    };
}

export const runHello: HelloPorts['run'] = (script, message, timeoutMs) => new Promise((resolve) => {
    // Windows PowerShell: the newer one cannot call these.
    const child = spawn(systemProgram('powershell'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, shell: false });
    let out = '';
    const done = (code: number | null): void => { clearTimeout(timer); resolve({ code, out: code === null ? '' : out }); };
    const timer = setTimeout(() => { child.kill(); done(null); }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (text: string) => { if (out.length < 1_000) out += text; });
    child.on('error', () => done(null));
    child.on('close', (code) => done(code));
    child.stdin.on('error', () => {});
    child.stdin.end(message, 'utf8');
});

// ---------------------------------------------------------------------------------------------------------------------------

export interface OwnerCheckPorts {
    readonly home: string;
    ask: PasswordPorts['ask'];
    /** Whether it can be passed here is another answer than before. */
    changed(): void;
    log?(line: string): void;
    readonly platform?: NodeJS.Platform;
}
const NOT_HERE = 'Genie can check who you are on Linux and Windows only so far';

/** This machine's own check. Handed over by genie-host, to host-councils.ts alone. */
export function ownerCheckHere({ home, ask, changed, log, platform = process.platform }: OwnerCheckPorts): OwnerCheck {
    if (platform === 'linux') return passwordCheck({ ask, helper: passwordHelper, run: runHelper, user: () => userInfo().username, tries: new OwnerTries(join(runtimeDir(home), 'owner-check.json')), ...(log ? { log } : {}) });
    if (platform === 'win32') return helloCheck({ run: runHello, now: Date.now, changed });
    return { cannot: async () => NOT_HERE, ask: async () => { throw new CouncilError(NOT_HERE); } };
}
