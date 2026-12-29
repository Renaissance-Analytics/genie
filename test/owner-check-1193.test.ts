import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { elevationPromptEvent, type ElevationPromptEvent } from '../src/core/elevation.js';
import { classifyDataPath } from '../src/main/data-root.js';
import { ElevationBroker } from '../src/main/elevation-broker.js';
import type { PasswordAnswer, PasswordQuestion } from '../src/main/linux-elevation.js';
import { OwnerTries, TRIES, WAIT_MS, helloCheck, ownerCheckHere, passwordCheck, passwordHelper, runHelper, runHello, type HelloPorts } from '../src/main/owner-check.js';
import { setExecRoute } from '../src/main/toolchain-runner.js';
import type { RunOptions } from '../src/main/spawn-exec.js';
import { NO_OWNER_CHECK, OwnerProofs, type AskedFrom, type OwnerAct, type OwnerCheck } from '../src/main/owner-proof.js';
import { HERE, PASSES, READS } from './helpers/council-page-rig.js';

/**
 * HOW THE PERSON IS CHECKED (Tynn #1193): this machine's own password helper on Linux, Windows Hello on Windows. No device
 * is behind the Hello tests: each answer Windows can give is a stand-in's.
 */
const ACT: OwnerAct = { person: 'person-1', action: 'approve', council: 'cnc_1', ref: 'ui-kit-0001', round: 1, address: null, params: { reason: 'sha256:r' } };
const ASK = { act: ACT, challenge: 'sha256:c', by: HERE, says: 'Approve ui-kit-0001 in UI kit', shows: [{ label: 'atlas wrote, approach', text: 'Replace spaces with tabs.' }, { label: 'Your reason', text: 'We need it.' }] };
/** Obviously made up, and put together here. */
const RIGHT = ['right', 'pass', 'word'].join('-'), WRONG = ['wrong', 'pass', 'word'].join('-');
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });
const why = async (run: Promise<unknown>): Promise<string> => { try { await run; } catch (error) { return (error as Error).message; } return 'it was not refused'; };

/** The helper as it was measured: 0 for the right password, 7 for a wrong one. */
function machine(over: { helper?: string | null; code?: number | null } = {}) {
    const home = mkdtempSync(join(tmpdir(), 'genie-owner-check-'));
    dirs.push(home);
    const file = join(home, 'runtime', 'owner-check.json');
    const at = { now: Date.parse('2026-12-01T10:00:00Z') };
    const ran: { helper: string; args: readonly string[]; password: string }[] = [], asked: { by: AskedFrom; question: PasswordQuestion }[] = [], logs: string[] = [];
    const answers: PasswordAnswer[] = [];
    let during = async (): Promise<void> => {};
    const start = (): OwnerCheck => passwordCheck({
        ask: async (by, question) => { asked.push({ by, question }); return answers.shift() ?? { refused: 'you cancelled' }; },
        helper: () => (over.helper === undefined ? '/usr/bin/unix_chkpwd' : over.helper), user: () => 'sample',
        run: async (helper, args, password) => { ran.push({ helper, args: [...args], password }); await during(); return over.code !== undefined ? over.code : password === RIGHT ? 0 : 7; },
        tries: new OwnerTries(file, () => at.now), log: (line) => { logs.push(line); },
    });
    const type = (...passwords: string[]) => { answers.push(...passwords.map((password) => ({ password }))); };
    return { home, file, at, ran, asked, logs, start, type, answers, during: (run: () => Promise<void>) => { during = run; }, ask: (check = start()) => check.ask(ASK) };
}

describe('Linux: this account’s password, by the system’s own helper', () => {
    it('THE RIGHT ONE passes: the helper is asked about this account, and the password is its input alone', async () => {
        const m = machine();
        m.type(RIGHT);
        expect(await m.ask()).toEqual({ method: 'account-password', evidence: { helper: 'unix_chkpwd' } });
        expect(m.ran).toEqual([{ helper: '/usr/bin/unix_chkpwd', args: ['sample', 'nonull'], password: RIGHT }]);
        expect(m.asked).toEqual([{ by: HERE, question: { purpose: 'identity', title: ASK.says, shows: ASK.shows, items: [], commands: [], attempt: 1, retry: null } }]);
    });

    it('a wrong one is asked for again, with how many tries are left; then the right one passes', async () => {
        const m = machine();
        m.type(WRONG, WRONG, RIGHT);
        expect(await m.ask()).toMatchObject({ method: 'account-password' });
        expect(m.asked.map((a) => a.question.retry)).toEqual([null, expect.stringContaining('4 tries left'), expect.stringContaining('3 tries left')]);
        // Each time with all of what they confirm.
        expect(m.asked.map((a) => a.question.shows)).toEqual([ASK.shows, ASK.shows, ASK.shows]);
        // Passing ends the count.
        m.type(WRONG, RIGHT);
        await m.ask();
        expect(m.asked.at(-1)!.question.retry).toContain('4 tries left');
    });

    it('THE PASSWORD IS IN NO LOG, FILE, QUESTION, ANSWER OR ERROR', async () => {
        const m = machine();
        m.type(WRONG, RIGHT);
        const passed = await m.ask();
        m.type(...Array.from({ length: TRIES }, () => WRONG));
        const refused = await why(m.ask());
        const files = (readdirSync(m.home, { recursive: true, encoding: 'utf8' })).filter((f) => f.endsWith('.json')).map((f) => readFileSync(join(m.home, f), 'utf8'));
        expect(files.length).toBeGreaterThan(0);
        for (const secret of [RIGHT, WRONG]) expect(JSON.stringify([passed, refused, files, m.logs, m.asked, m.ran.map(({ password: _, ...r }) => r)])).not.toContain(secret);
        // The helper’s own failure says nothing of it either.
        const broken = machine({ code: 9 });
        broken.type(RIGHT);
        const said = await why(broken.ask());
        expect(said).toContain('9');
        expect(said).not.toContain(RIGHT);
    });

    it('TOO MANY WRONG ONES: the right one is refused too, without the helper being asked, and it says when', async () => {
        const m = machine();
        m.type(...Array.from({ length: TRIES }, () => WRONG), RIGHT);
        expect(await why(m.ask())).toMatch(/Too many wrong passwords.*in 15 minutes/);
        expect(m.ran).toHaveLength(TRIES);
        const asked = m.asked.length;
        m.at.now += WAIT_MS - 60_000;
        m.answers.length = 0; m.type(RIGHT);
        expect(await why(m.ask())).toMatch(/in 1 minute\b/);
        expect([m.ran.length, m.asked.length]).toEqual([TRIES, asked]);
        // CONTROL: the wait ends.
        m.at.now += 60_000;
        expect(await m.ask()).toMatchObject({ method: 'account-password' });
    });

    it('THE COUNT IS THE ACCOUNT’S: another proposal, another window and Genie started again all go on with it', async () => {
        const m = machine();
        m.type(WRONG, WRONG, WRONG);
        await why(m.ask());
        const again = m.start();
        m.type(WRONG, WRONG, RIGHT);
        expect(await why(again.ask({ ...ASK, by: { ...HERE, connectionId: 'conn_2' }, act: { ...ACT, ref: 'ui-kit-0002' } }))).toContain('Too many wrong passwords');
        expect(m.ran).toHaveLength(TRIES);
        m.answers.length = 0; m.type(RIGHT);
        expect(await why(m.start().ask(ASK))).toContain('Too many wrong passwords');
        expect(m.ran).toHaveLength(TRIES);
    });

    it('FIVE WRONG TRIES AND NO MORE: closing the question and opening it again gives none back, nor does a second window, nor Genie started again', async () => {
        expect(TRIES).toBe(5);
        const m = machine(), two = { ...HERE, connectionId: 'conn_2' };
        let proofs = new OwnerProofs(m.start());
        const left: string[] = [];
        // One wrong try, then the question is closed; every other time from the second window, the last two after a new start of Genie.
        for (let i = 0; i < 4; i += 1) {
            if (i === 2) proofs = new OwnerProofs(m.start());
            m.type(WRONG);
            expect(await why(proofs.prove(ACT, i % 2 ? two : HERE, 'x', READS))).toBe('you cancelled');
            left.push(m.asked.at(-1)!.question.retry ?? '');
            // Opened and closed with nothing typed: it takes none and gives none back.
            await why(proofs.prove(ACT, HERE, 'x', READS));
        }
        expect(left).toEqual([4, 3, 2].map((n) => `That password was not accepted. ${n} tries left`).concat('That password was not accepted. 1 try left'));
        m.type(WRONG);
        expect(await why(proofs.prove(ACT, two, 'x', READS))).toContain('Too many wrong passwords');
        m.type(RIGHT);
        for (const by of [HERE, two]) expect(await why(proofs.prove(ACT, by, 'x', READS))).toContain('Too many wrong passwords');
        expect(m.ran.map((r) => r.password)).toEqual([WRONG, WRONG, WRONG, WRONG, WRONG]);
    });

    it('TWO WINDOWS AT ONCE: while one is asked the other is refused, so the tries cannot be made side by side', async () => {
        const m = machine();
        let go!: () => void;
        const held = new Promise<void>((resolve) => { go = resolve; });
        m.during(() => held);
        const proofs = new OwnerProofs(m.start());
        m.type(WRONG);
        const first = why(proofs.prove(ACT, HERE, 'x', READS));
        await vi.waitFor(() => { expect(m.ran).toHaveLength(1); });
        const second = await why(proofs.prove(ACT, { ...HERE, connectionId: 'conn_2' }, 'x', READS));
        go();
        await first;
        expect(second).toMatch(/already asking/);
        expect(new Set(m.asked.map((a) => a.by.connectionId))).toEqual(new Set([HERE.connectionId]));
        // The one wrong try, and this one.
        expect((await new OwnerTries(m.file, () => m.at.now).begin()).left).toBe(TRIES - 2);
    });

    it('A TRY COUNTS BEFORE IT IS CHECKED: Genie ended while the helper ran does not give it back', async () => {
        const m = machine();
        m.during(async () => { throw new Error('ended'); });
        for (let i = 0; i < TRIES; i += 1) { m.answers.length = 0; m.type(WRONG); await why(m.ask()); }
        m.during(async () => {});
        m.answers.length = 0; m.type(RIGHT);
        expect(await why(m.ask())).toContain('Too many wrong passwords');
        expect(m.ran).toHaveLength(TRIES);
        // The wait runs from the last of them, not from when somebody looks again.
        const late = machine();
        late.during(async () => { throw new Error('ended'); });
        for (let i = 0; i < TRIES; i += 1) { late.answers.length = 0; late.type(WRONG); await why(late.ask()); }
        late.during(async () => {});
        late.at.now += WAIT_MS;
        late.answers.length = 0; late.type(RIGHT);
        expect(await late.ask()).toMatchObject({ method: 'account-password' });
    });

    it('a count that cannot be read is a wait, not a new start; one that cannot be kept is a refusal', async () => {
        for (const bad of ['', '{', '[]', '{"wrong":-1,"until":null}', '{"wrong":"0","until":null}', '{"wrong":0}']) {
            const m = machine();
            mkdirSync(join(m.home, 'runtime')); writeFileSync(m.file, bad);
            m.type(RIGHT);
            expect(await why(m.ask()), bad).toContain('Too many wrong passwords');
            expect(m.ran, bad).toEqual([]);
            m.at.now += WAIT_MS;
            expect(await m.ask(), bad).toMatchObject({ method: 'account-password' });
        }
        const m = machine();
        // Its folder cannot be made.
        writeFileSync(join(m.home, 'runtime'), 'x');
        m.type(RIGHT);
        expect(await why(m.ask())).toMatch(/count/);
        expect(m.ran).toEqual([]);
    });

    it('a clock put back does not make the wait longer than one', async () => {
        const m = machine();
        m.type(...Array.from({ length: TRIES }, () => WRONG));
        await why(m.ask());
        m.at.now -= 365 * 86_400_000;
        m.answers.length = 0; m.type(RIGHT);
        expect(await why(m.ask())).toContain('in 15 minutes');
        m.at.now += WAIT_MS;
        expect(await m.ask()).toMatchObject({ method: 'account-password' });
    });

    it('NO HELPER, or one that does not answer as it should: refused with the reason, and nobody’s try is used', async () => {
        const none = machine({ helper: null });
        none.type(RIGHT);
        expect(await none.start().cannot()).toMatch(/password helper/);
        expect(await why(none.ask())).toMatch(/password helper/);
        expect([none.asked, none.ran]).toEqual([[], []]);
        for (const code of [1, 4, 9, 127, -1, null]) {
            const m = machine({ code });
            m.type(RIGHT);
            expect(await why(m.ask()), String(code)).toMatch(/did not answer/);
            expect(await new OwnerTries(m.file, () => m.at.now).waits()).toBeNull();
            expect((await new OwnerTries(m.file, () => m.at.now).begin()).left).toBe(TRIES - 1);
        }
        expect(await machine().start().cannot()).toBeNull();
    });

    it('what the person did not type, or cannot be a password, is not a try', async () => {
        const m = machine();
        m.type('', 'a\nb', 'a\0b', 'x'.repeat(600), RIGHT);
        expect(await m.ask()).toMatchObject({ method: 'account-password' });
        expect(m.ran).toHaveLength(1);
        expect(await why(machine().ask())).toBe('you cancelled');
    });

    it('the helper is only a root-owned one nobody else can change, with the right to read passwords', () => {
        const at = (path: string, uid: number, mode: number) => passwordHelper((p) => (p === path ? { uid, mode, isFile: () => true } : null));
        for (const path of ['/usr/bin/unix_chkpwd', '/usr/sbin/unix_chkpwd', '/sbin/unix_chkpwd']) for (const mode of [0o104755, 0o102755, 0o106755]) expect(at(path, 0, mode), `${path} ${mode.toString(8)}`).toBe(path);
        expect([at('/usr/bin/unix_chkpwd', 1000, 0o104755), at('/usr/bin/unix_chkpwd', 0, 0o100755), at('/usr/bin/unix_chkpwd', 0, 0o104775), at('/usr/bin/unix_chkpwd', 0, 0o104757), at('/usr/local/bin/unix_chkpwd', 0, 0o104755)]).toEqual([null, null, null, null, null]);
        expect(passwordHelper((p) => (p === '/usr/bin/unix_chkpwd' ? { uid: 0, mode: 0o104755, isFile: () => false } : null))).toBeNull();
    });

    it.runIf(process.platform !== 'win32')('THE REAL PIPE: the password and one NUL on stdin; not in the arguments, nor in the environment', async () => {
        const home = mkdtempSync(join(tmpdir(), 'genie-owner-helper-')); dirs.push(home);
        const helper = join(home, 'helper'), saw = join(home, 'saw');
        writeFileSync(helper, `#!/bin/sh\n{ printf '%s|' "$@"; echo; cat | od -An -c | tr -d ' \\n'; echo; env; } > '${saw}'\nexit 7\n`, { mode: 0o755 });
        process.env.GENIE_1193_PROBE = 'must not reach it';
        try { expect(await runHelper(helper, ['sample', 'nonull'], 'made-up')).toBe(7); } finally { delete process.env.GENIE_1193_PROBE; }
        const [args, stdin, ...env] = readFileSync(saw, 'utf8').split('\n');
        expect([args, stdin]).toEqual(['sample|nonull|', 'made-up\\0']);
        expect(env.join('\n')).not.toMatch(/made-up|GENIE_1193/);
        expect(await runHelper(join(home, 'none'), [], 'made-up')).toBeNull();
    });
});

describe('the process is Genie’s own runner’s to start', () => {
    const seen: { binary: string; args: readonly string[]; options: RunOptions | undefined }[] = [];
    let answer: () => { stdout: string; exitCode: number } = () => ({ stdout: '', exitCode: 7 });
    beforeEach(() => {
        seen.length = 0;
        setExecRoute({ exec: async (binary, args, options) => { seen.push({ binary, args, options }); const { stdout, exitCode } = answer(); return { stdout, exitCode, streams: { stdout, stderr: '' } }; }, stream: () => ({ stop: () => {} }) });
    });
    afterEach(() => { setExecRoute(null); });

    it('THE PASSWORD IS THE INPUT, and in nothing else it is given; no answer is no exit code', async () => {
        expect(await runHelper('/usr/bin/unix_chkpwd', ['sample', 'nonull'], RIGHT)).toBe(7);
        const [{ options, ...rest }] = seen as [typeof seen[number]];
        const { input, ...others } = options!;
        expect(input).toBe(`${RIGHT}\0`);
        expect(JSON.stringify([rest, others])).not.toContain(RIGHT);
        expect(others).toMatchObject({ onlyEnv: true, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } });
        answer = () => { throw Object.assign(new Error('gone'), { code: 'ESPAWNHOST' }); };
        expect(await runHelper('/usr/bin/unix_chkpwd', ['sample', 'nonull'], RIGHT)).toBeNull();
    });

    it('Hello: GENIE’S OWN PROGRAM IS WHAT IS STARTED, and nothing else; what the person reads is its input alone', async () => {
        answer = () => ({ stdout: 'Verified\n', exitCode: 0 });
        expect(await runHello(PART, ['owner-check', 'verify', '66324'], 'Approve ui-kit-0001', 1_000)).toEqual({ code: 0, out: 'Verified' });
        expect(seen).toEqual([{ binary: PART, args: ['owner-check', 'verify', '66324'], options: { input: 'Approve ui-kit-0001', timeoutMs: 1_000 } }]);
        // Without an exit code it said nothing.
        answer = () => { throw Object.assign(new Error('late'), { code: 'ETIMEDOUT' }); };
        expect(await runHello(PART, ['owner-check', 'available'], '', 1_000)).toEqual({ code: null, out: '' });
    });
});

/** Genie's own program, as win-launcher.ts finds it. */
const PART = 'C:/Genie/resources/bin/genie-launch.exe', WINDOW = '66324';
describe('Windows: Hello', () => {
    type Said = { code: number | null; out: string };
    const said = (availability: Said, verified: Said = availability, over: { answer?: PasswordAnswer; part?: string | null; system?: string } = {}) => {
        const ran: { helper: string; args: readonly string[]; message: string }[] = [], asked: { by: AskedFrom; question: PasswordQuestion; ran: number }[] = [];
        const at = { now: 1_000_000, part: over.part === undefined ? PART : over.part };
        let changed = 0;
        const ports: HelloPorts = {
            ask: async (by, question) => { asked.push({ by, question, ran: ran.length }); return over.answer ?? { password: WINDOW }; },
            helper: () => at.part, system: () => over.system ?? '10.0.26100',
            run: async (helper, args, message) => { ran.push({ helper, args: [...args], message }); return args[1] === 'verify' ? verified : availability; },
            now: () => at.now, changed: () => { changed += 1; },
        };
        return { ran, asked, at, check: helloCheck(ports), changed: () => changed };
    };
    const YES: Said = { code: 0, out: 'Available' }, IT_IS: Said = { code: 0, out: 'Verified' };
    const settle = async (check: OwnerCheck) => { await check.cannot(); await new Promise((r) => setTimeout(r, 0)); return check.cannot(); };

    it('ONLY “Verified” COUNTS; what is kept says which Windows answered, and that Genie’s window was named to it', async () => {
        const s = said(YES, IT_IS);
        expect(await s.check.ask(ASK)).toEqual({ method: 'windows-hello', evidence: { answer: 'Verified', window: 'named', system: '10.0.26100' } });
        expect(s.ran).toEqual([{ helper: PART, args: ['owner-check', 'verify', WINDOW], message: ASK.says }]);
        expect(await settle(s.check)).toBeNull();
    });

    it('WHAT IS CONFIRMED IS READ FIRST, in Genie’s own window with nothing to type; Windows is asked after that', async () => {
        const s = said(YES, IT_IS);
        await s.check.ask(ASK);
        expect(s.asked).toEqual([{ by: HERE, ran: 0, question: { purpose: 'identity', confirm: true, title: ASK.says, shows: ASK.shows, items: [], commands: [], attempt: 1, retry: null } }]);
        // Cancelled there, Windows is not asked at all.
        const no = said(YES, IT_IS, { answer: { refused: 'you cancelled, so nothing was decided' } });
        expect(await why(no.check.ask(ASK))).toBe('you cancelled, so nothing was decided');
        expect(no.ran).toEqual([]);
    });

    it.each(['', '0', '-1', '0x10', '1 2', ' 66324', '66324\n', '1e3', 'verify', '9'.repeat(21)])('A WINDOW THAT DOES NOT SAY WHICH IT IS (%j): Windows is not asked', async (password) => {
        const s = said(YES, IT_IS, { answer: { password } });
        expect(await why(s.check.ask(ASK))).toMatch(/which window/);
        expect(s.ran).toEqual([]);
    });

    it.each<[string, number | null, string, RegExp]>([
        ['Available', 0, 'Available', /did not say/], ['cancelled', 0, 'Canceled', /cancelled/], ['busy', 0, 'DeviceBusy', /busy/], ['no device', 0, 'DeviceNotPresent', /not set up/], ['not set up', 0, 'NotConfiguredForUser', /not set up/],
        ['switched off by a rule', 0, 'DisabledByPolicy', /switched off/], ['too many tries', 0, 'RetriesExhausted', /too many/i], ['a timeout', null, '', /in time/], ['a timeout that said it', null, 'Verified', /in time/],
        ['an error', 1, '', /did not say/], ['an error that said it', 1, 'Verified', /did not say/], ['nothing', 0, '', /did not say/], ['more than it', 0, 'Verified Verified', /did not say/], ['another case', 0, 'verified', /did not say/], ['a name of every object', 0, 'constructor', /did not say/],
        ['an older launcher', 125, '', /Update Genie/], ['an older launcher that said it', 125, 'Verified', /Update Genie/],
    ])('%s refuses, in words', async (_name, code, out, words) => {
        expect(await why(said(YES, { code, out }).check.ask(ASK))).toMatch(words);
    });

    it('NOT SET UP: one line that says what to do, before anything can be switched on', async () => {
        for (const out of ['DeviceNotPresent', 'NotConfiguredForUser']) expect(await settle(said({ code: 0, out }).check)).toBe('Windows Hello is not set up on this computer. Set up a PIN in Windows Settings first');
        expect(await settle(said({ code: 125, out: '' }).check)).toMatch(/Update Genie/);
    });

    it.each(['10.0.19045', '10.0.20348', '10.0.21999', '6.3.9600', '', 'x'])('WINDOWS 10 AND OLDER (%j) are refused in one line, and nothing is started', async (system) => {
        const s = said(YES, IT_IS, { system });
        expect(await settle(s.check)).toBe('This check needs Windows 11');
        expect(await why(s.check.ask(ASK))).toBe('This check needs Windows 11');
        expect([s.ran, s.asked]).toEqual([[], []]);
        // CONTROL: the first Windows 11.
        expect(await settle(said(YES, IT_IS, { system: '10.0.22000' }).check)).toBeNull();
    });

    it('GENIE’S OWN PROGRAM IS NOT THERE: refused in one line, nobody is asked, and nothing else is tried', async () => {
        const s = said(YES, IT_IS, { part: null });
        expect(await settle(s.check)).toEqual(expect.stringMatching(/part of Genie/));
        expect(await why(s.check.ask(ASK))).toMatch(/part of Genie/);
        expect([s.ran, s.asked]).toEqual([[], []]);
        // Gone after it was looked at.
        const gone = said(YES, IT_IS);
        expect(await settle(gone.check)).toBeNull();
        gone.at.part = null;
        expect(await gone.check.cannot()).toMatch(/part of Genie/);
    });

    it('whether it is set up is looked at in the background: until then, and when it is not, it says so', async () => {
        const s = said({ code: 0, out: 'DeviceNotPresent' });
        expect(await s.check.cannot()).toMatch(/still asking/);
        expect(await settle(s.check)).toMatch(/not set up/);
        expect([s.changed(), s.ran]).toEqual([1, [{ helper: PART, args: ['owner-check', 'available'], message: '' }]]);
        // Looked at again later, and told only when it is another answer.
        s.at.now += 10 * 60_000;
        await settle(s.check);
        expect([s.changed(), s.ran.length]).toEqual([1, 2]);
        for (const [code, out] of [[0, ''], [0, 'Verified'], [1, 'Available'], [null, 'Available']] as const) expect(await settle(said({ code, out }).check), `${code} ${out}`).toEqual(expect.any(String));
    });

    it('GENIE’S OWN PROGRAM IS WHAT ASKS, in every part of it', () => {
        const source = readFileSync(join(import.meta.dirname, '../src/main/owner-check.ts'), 'utf8');
        // CONTROL: it is the file that asks.
        expect(source).toContain("'owner-check', 'verify'");
        expect(source).not.toMatch(/powershell|EncodedCommand|Add-Type|cmd\.exe|systemProgram/i);
    });

    it('the row that runs the real one says it is on a test machine, only when it is', () => {
        const rows = readFileSync(join(import.meta.dirname, '../scripts/ci/windows.ps1'), 'utf8').replaceAll('\r', '');
        const row = /^function Row-launcher-unit {$([^]*?)^}$/m.exec(rows)?.[1] ?? '', says = row.indexOf("if ($env:USERNAME -eq 'genie') { $env:GENIE_TEST_MACHINE = '1' }");
        expect(says).toBeGreaterThan(0);
        expect(row.indexOf('cargo test')).toBeGreaterThan(says);
    });
});

describe('where it can be asked', () => {
    const passing = () => { let asked = 0; return { check: { ...PASSES, ask: async (a) => { asked += 1; return PASSES.ask(a); } } satisfies OwnerCheck, asked: () => asked }; };

    it('ONLY IN THIS MACHINE’S OWN WINDOW, by what the host knows of the connection; and only by its owner', async () => {
        const p = passing(), proofs = new OwnerProofs(p.check);
        for (const over of [{ origin: 'device' }, { origin: 'relay' }, { origin: 'remote-window' }, { isOwner: false }, { readonly: true }] as Partial<AskedFrom>[]) {
            expect(await proofs.cannot({ ...HERE, ...over }), JSON.stringify(over)).toEqual({ why: expect.stringContaining('on the machine itself'), elsewhere: true });
            expect(await why(proofs.prove(ACT, { ...HERE, ...over }, 'x', READS))).toContain('on the machine itself');
        }
        expect(p.asked()).toBe(0);
        expect(await proofs.cannot(HERE)).toBeNull();
        await proofs.prove(ACT, HERE, 'x', READS);
        expect(p.asked()).toBe(1);
    });

    it('a machine that has none says so to everybody, and nobody is asked', async () => {
        const p = passing(), none = new OwnerProofs({ ...p.check, cannot: async () => 'it has none' });
        for (const by of [HERE, { ...HERE, origin: 'relay' as const }]) expect(await none.cannot(by)).toEqual({ why: 'it has none', elsewhere: false });
        expect(await why(none.prove(ACT, HERE, 'x', READS))).toBe('it has none');
        expect(p.asked()).toBe(0);
        expect(await new OwnerProofs(null).cannot(HERE)).toEqual({ why: NO_OWNER_CHECK, elsewhere: false });
        const broken = new OwnerProofs({ ...p.check, cannot: async () => { throw new Error('x'); } });
        expect(await broken.cannot(HERE)).toMatchObject({ elsewhere: false });
        expect(await why(broken.prove(ACT, HERE, 'x', READS))).not.toBe('it was not refused');
    });

    it('NOTHING TO READ, NOTHING TO CONFIRM: a caller that shows nothing is refused, and nobody is asked', async () => {
        const p = passing();
        expect(await why(new OwnerProofs(p.check).prove(ACT, HERE, 'x', []))).toMatch(/cannot show/);
        expect(p.asked()).toBe(0);
    });

    it('one at a time', async () => {
        let answer!: () => void;
        const proofs = new OwnerProofs({ cannot: async () => null, ask: () => new Promise((resolve) => { answer = () => resolve({ method: 'test', evidence: {} }); }) });
        const first = proofs.prove(ACT, HERE, 'x', READS);
        await new Promise((r) => setTimeout(r, 0));
        expect(await why(proofs.prove(ACT, HERE, 'x', READS))).toMatch(/already asking/);
        answer();
        await first;
        const next = proofs.prove(ACT, HERE, 'x', READS);
        await new Promise((r) => setTimeout(r, 0));
        answer();
        await next;
    });

    it('each system has its own; any other has none, in words', async () => {
        const ports = { home: '/nowhere', ask: async () => ({ refused: 'x' }), changed: () => {} };
        expect(await ownerCheckHere({ ...ports, platform: 'darwin' }).cannot()).toBe('Genie cannot check who you are on a Mac yet');
        expect(await why(ownerCheckHere({ ...ports, platform: 'darwin' }).ask(ASK))).toBe('Genie cannot check who you are on a Mac yet');
        expect(await ownerCheckHere({ ...ports, platform: 'freebsd' }).cannot()).toMatch(/Linux and Windows/);
    });

    it('WINDOWS IS ASKED BY THE PROGRAM OF THIS INSTALL, found from where the host runs; what the environment names is not used', async () => {
        const root = mkdtempSync(join(tmpdir(), 'own-part-')), was = { exe: process.env.GENIE_LAUNCHER_EXE, resources: process.env.GENIE_RESOURCES };
        try {
            const put = (...p: string[]) => { const f = join(root, ...p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, 'x'); return f; };
            process.env.GENIE_LAUNCHER_EXE = put('elsewhere', 'Genie.exe');
            process.env.GENIE_RESOURCES = dirname(dirname(put('elsewhere', 'bin', 'genie-launch.exe')));
            const from = join(root, 'home', 'host', 'abc123', 'dist', 'main'), ran: string[] = [];
            const check = ownerCheckHere({ home: root, ask: async () => ({ password: '66324' }), changed: () => {}, platform: 'win32', from, system: () => '10.0.26100', run: async (helper) => { ran.push(helper); return { code: 0, out: 'Verified' }; } });
            expect(await check.cannot()).toMatch(/is missing/);
            expect(await why(check.ask(ASK))).toMatch(/is missing/);
            expect(ran).toEqual([]);
            // CONTROL: its own is there.
            const own = put('home', 'host', 'abc123', 'genie-launch.exe');
            expect(await check.ask(ASK)).toMatchObject({ method: 'windows-hello' });
            expect(ran).toEqual([own]);
        } finally {
            for (const [key, value] of [['GENIE_LAUNCHER_EXE', was.exe], ['GENIE_RESOURCES', was.resources]] as const) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
            rmSync(root, { recursive: true, force: true });
        }
    });

    it('the count of wrong tries is this machine’s own file: it goes to no other', () => {
        expect(classifyDataPath('runtime/owner-check.json')).toMatchObject({ kind: 'machine' });
    });
});

describe('the prompt', () => {
    const broker = (capable: (purpose?: 'identity') => boolean = () => true) => {
        const sent: ElevationPromptEvent[] = [];
        return { sent, broker: new ElevationBroker({ send: (_id, e) => { sent.push(e); return true; }, capable: (_id, purpose) => capable(purpose), newId: () => 'p1' }) };
    };
    const QUESTION: PasswordQuestion = { purpose: 'identity', title: ASK.says, shows: ASK.shows, items: [], commands: [], attempt: 1, retry: null };

    it('says that it checks who you are; only the window that was asked can answer', async () => {
        const b = broker();
        const answer = b.broker.ask(HERE, QUESTION);
        expect(b.sent).toMatchObject([{ kind: 'ask', purpose: 'identity', title: ASK.says, shows: ASK.shows }]);
        expect(b.sent[0]).not.toHaveProperty('confirm');
        expect(elevationPromptEvent(JSON.parse(JSON.stringify(b.sent[0])))).toEqual(b.sent[0]);
        expect(b.broker.answer('conn_2', 'p1', RIGHT)).toBe(false);
        expect(b.broker.answer('conn_1', 'p1', RIGHT)).toBe(true);
        expect(await answer).toEqual({ password: RIGHT });
        // CONTROL: an administrator's step is none, and one this window does not know is not shown.
        const step = broker();
        void step.broker.ask(HERE, { title: 'Install git', items: ['git'], commands: [], attempt: 1, retry: null });
        expect(step.sent[0]).not.toHaveProperty('purpose');
        expect(elevationPromptEvent({ ...b.sent[0], purpose: 'something' })).toBeNull();
        // A check that came without what it is of is not shown.
        for (const shows of [undefined, null, [], 'x', [{ label: 'x' }], [null]]) expect(elevationPromptEvent({ ...b.sent[0], shows }), JSON.stringify(shows)).toBeNull();
        // One that asks for nothing to be typed says so on the way.
        const hello = broker();
        void hello.broker.ask(HERE, { ...QUESTION, confirm: true });
        expect(elevationPromptEvent(JSON.parse(JSON.stringify(hello.sent[0])))).toMatchObject({ purpose: 'identity', confirm: true, shows: ASK.shows });
    });

    it('its refusals speak of no administrator, and a window that would call it that is not asked', async () => {
        const old = broker((purpose) => purpose !== 'identity');
        const cancelled = broker(), left = broker();
        const first = cancelled.broker.ask(HERE, QUESTION), second = left.broker.ask(HERE, QUESTION);
        cancelled.broker.answer('conn_1', 'p1', null); left.broker.dropConnection('conn_1');
        const all = [await old.broker.ask(HERE, QUESTION), await old.broker.ask(null, QUESTION), await old.broker.ask({ ...HERE, readonly: true }, QUESTION), await first, await second];
        expect(old.sent).toEqual([]);
        for (const answer of all) { expect(answer).toHaveProperty('refused'); expect(JSON.stringify(answer)).not.toMatch(/administrator|nothing was run/i); }
    });
});
