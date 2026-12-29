import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { modelUsedWords, type CloudPlace } from '../src/core/cloud-accounts.js';
import { mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { AgentSession, type DriverEvents, type SessionDriverFactory } from '../src/core/session.js';
import { MODEL_META } from '../src/core/stream-event.js';
import { openAgentThread, openDurableStore } from '../src/core/thread-store.js';
import { ClaudeSignIns, type ClaudeSignInPorts } from '../src/main/claude-sign-ins.js';
import { accountsActionOf } from '../src/core/account-settings.js';
import { cloudSignedIn, signInPageOf, signInToCloud, startCloudProgram, type CloudPage, type CloudProgram } from '../src/main/cloud-sign-in.js';

/**
 * Tynn #752: whether an account on somebody's cloud is signed in is asked of the provider's own program, by how it ends; what it prints is
 * read by nobody (one of them prints a token). Every name here is made up.
 */
const AWS: CloudPlace = { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' };
const GOOGLE: CloudPlace = { kind: 'vertex', project: 'example-project', region: 'global' };
const AZURE: CloudPlace = { kind: 'foundry', resource: 'example-resource' };
const PLACES = [['Bedrock', AWS, 'aws'], ['Vertex', GOOGLE, 'gcloud'], ['Foundry', AZURE, 'az']] as const;

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** A provider's program that ends as told, and what it was asked. */
function program(end: { exitCode: number; stderr?: string } | 'missing' | 'hangs', says = '') {
    const calls: Array<{ binary: string; args: readonly string[]; env: Readonly<Record<string, string>> }> = [], typed: string[] = [];
    let stopped = 0;
    const run: CloudProgram = (binary, args, { env, onText }) => {
        calls.push({ binary, args, env });
        // Only the sign-in itself prints and waits; what it is asked afterwards ends at once.
        const first = calls.length === 1;
        let finish: (r: { exitCode: number; stderr: string }) => void = () => {};
        const ended = end === 'missing' ? Promise.reject(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })) : new Promise<{ exitCode: number; stderr: string }>((done) => { finish = done; });
        ended.catch(() => {});
        if (first && says !== '') onText?.(says);
        const over = () => { if (typeof end === 'object') finish({ exitCode: end.exitCode, stderr: end.stderr ?? '' }); };
        if (!(first && says.includes('Enter authorization code'))) over();
        return { ended, write: (text) => { typed.push(text); over(); }, stop: async () => { stopped += 1; finish({ exitCode: 1, stderr: '' }); } };
    };
    return { run, calls, typed, stopped: () => stopped };
}
const label = 'Work account';

describe('is it signed in (Tynn #752)', () => {
    it.each(PLACES)('%s: its own program is asked, about this place, and is not let print a credential', async (_name, place, binary) => {
        const { run, calls } = program({ exitCode: 0 });
        expect(await cloudSignedIn(place, label, run, {})).toEqual({ state: 'ready' });
        expect(calls).toHaveLength(1);
        expect(calls[0]!.binary).toBe(binary);
        const line = calls[0]!.args.join(' ');
        if (place.kind === 'bedrock') expect(line).toContain('--profile example-work --region us-west-2');
        else expect(line).toMatch(place.kind === 'vertex' ? /--format=none/ : /--output none/);
    });

    it('it is asked as the agents will be: a key in Genie’s own environment does not answer for the account', async () => {
        const { run, calls } = program({ exitCode: 0 });
        await cloudSignedIn(AWS, label, run, { AWS_ACCESS_KEY_ID: 'made-up', aws_session_token: 'made-up', AWS_CONFIG_FILE: '/made/up', PATH: '/bin' });
        expect(calls[0]!.env).toMatchObject({ PATH: '/bin', AWS_PROFILE: 'example-work' });
        // Gone, not empty: an empty AWS_CONFIG_FILE is a file that is not there.
        for (const name of ['AWS_ACCESS_KEY_ID', 'aws_session_token', 'AWS_CONFIG_FILE']) expect(calls[0]!.env).not.toHaveProperty(name);
    });

    it.each(PLACES)('%s: signed out, program missing and no answer are three things, each with what to do and none a file to edit', async (_name, place) => {
        const out = await cloudSignedIn(place, label, program({ exitCode: 1, stderr: 'made-up words' }).run, {});
        const missing = await cloudSignedIn(place, label, program('missing').run, {});
        const hangs = program('hangs');
        const silent = await cloudSignedIn(place, label, hangs.run, {}, 5);
        expect(hangs.stopped()).toBe(1);
        expect([out.state, missing.state, silent.state]).toEqual(['signed-out', 'missing', 'unknown']);
        const said = [out, missing, silent].map((r) => (r.state === 'ready' ? '' : r.reason));
        expect(said[0]).toContain(label);
        expect(said[0]).toContain('Sign in');
        expect(said[1]).toContain('Install');
        expect(said[2]).toContain('Try again');
        expect(new Set(said).size).toBe(3);
        for (const words of said) expect(words).not.toMatch(/made-up|edit|[.]json|credentials file/i);
    });

    it('a profile this machine does not have is said to be that: no sign-in would help', async () => {
        const r = await cloudSignedIn(AWS, label, program({ exitCode: 255, stderr: 'The config profile (example-work) could not be found' }).run, {});
        expect(r).toMatchObject({ state: 'signed-out' });
        expect((r as { reason: string }).reason).toContain('no AWS profile named example-work');
        // What to do (Tynn #1462), and nobody is sent to a file.
        expect((r as { reason: string }).reason).toMatch(/Genie can set it up.*four names/);
        expect((r as { reason: string }).reason).not.toMatch(/\bfiles?\b|configur|edit|~|[.]aws/i);
    });

    it('no network is not “signed out”', async () => {
        const r = await cloudSignedIn(AWS, label, program({ exitCode: 255, stderr: 'Could not connect to the endpoint URL: "https://example.invalid/"' }).run, {});
        expect(r.state).toBe('unknown');
    });
});

describe('Sign in (Tynn #752)', () => {
    const AWS_SAYS = 'Browser will not be automatically opened.\nPlease visit the following URL:\n\nhttps://device.sso.us-west-2.amazonaws.com/\n\nThen enter the code:\n\nABCD-EFGH\n\nAlternatively, you may visit the following URL which will autofill the code upon loading:\nhttps://device.sso.us-west-2.amazonaws.com/?user_code=ABCD-EFGH\n';
    const AZURE_SAYS = 'To sign in, use a web browser to open the page https://microsoft.com/devicelogin and enter the code ABCD12345 to authenticate.\n';
    const GOOGLE_SAYS = 'Go to the following link in your browser, and complete the sign-in prompts:\n\n    https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=example\n\nOnce finished, enter the verification code provided in your browser: Enter authorization code: ';
    const how = (over: Partial<Parameters<typeof signInToCloud>[2]> = {}) => { const pages: CloudPage[] = []; return { pages, onPage: (p: CloudPage) => { pages.push(p); }, onCodeRequested: async () => 'made-up-code', signal: new AbortController().signal, ...over }; };

    it.each([
        ['Bedrock', AWS, AWS_SAYS, 'sso login --profile example-work --no-browser --use-device-code', { url: 'https://device.sso.us-west-2.amazonaws.com/?user_code=ABCD-EFGH', code: 'ABCD-EFGH' }, []],
        ['Vertex', GOOGLE, GOOGLE_SAYS, 'auth application-default login --no-launch-browser', { url: 'https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=example' }, ['made-up-code\n']],
        ['Foundry', AZURE, AZURE_SAYS, 'login --use-device-code', { url: 'https://microsoft.com/devicelogin', code: 'ABCD12345' }, []],
    ] as const)('%s: its program opens no browser; its page and code are handed on once, and then it is asked whether it worked', async (_name, place, says, line, page, typed) => {
        const p = program({ exitCode: 0 }, says), h = how();
        expect(await signInToCloud(place, label, h, p.run, {})).toEqual({ signedIn: true });
        expect(p.calls[0]!.args.join(' ')).toContain(line);
        expect(h.pages).toEqual([page]);
        expect(p.typed).toEqual(typed);
        expect(p.calls).toHaveLength(2);
    });

    it('a page is handed on only whole, and only on the provider’s own address', () => {
        expect(signInPageOf('bedrock', AWS_SAYS.slice(0, AWS_SAYS.indexOf('ABCD-EFGH') + 4))).toBeNull();
        expect(signInPageOf('bedrock', AWS_SAYS.slice(0, -3))).toBeNull();
        expect(signInPageOf('foundry', AZURE_SAYS.replace('microsoft.com', 'microsoft.com.example.invalid'))).toBeNull();
        expect(signInPageOf('foundry', AZURE_SAYS.replace('https://', 'http://'))).toBeNull();
        expect(signInPageOf('vertex', GOOGLE_SAYS.replace('accounts.google.com', 'somebody@example.invalid'))).toBeNull();
        expect(signInPageOf('bedrock', AWS_SAYS.replaceAll('device.sso.us-west-2.amazonaws.com', 'amazonaws.com.example.invalid'))).toBeNull();
    });

    it('one that fails is not signed in, in Genie’s words', async () => {
        await expect(signInToCloud(AWS, label, how(), program({ exitCode: 1, stderr: 'made-up words' }).run, {})).rejects.toThrow(/Work account/);
        await expect(signInToCloud(AWS, label, how(), program('missing').run, {})).rejects.toThrow(/Install/);
    });

    it('Cancel ends the program at once, and the sign-in is over only when it is gone', async () => {
        const stop = new AbortController(), p = program('hangs', AWS_SAYS);
        const signing = signInToCloud(AWS, label, how({ signal: stop.signal }), p.run, {});
        stop.abort();
        await expect(signing).rejects.toMatchObject({ code: 'cancelled' });
        expect(p.stopped()).toBe(1);
        expect(p.calls).toHaveLength(1);
    });

    it('the real thing: the program goes with what it started, and nothing else does', async () => {
        const waits = 'setInterval(() => {}, 1000)';
        const starts = `const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(waits)}], { stdio: 'ignore' }); console.log('child ' + c.pid + ' .'); ${waits}`;
        const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
        const run = () => { let said = ''; const it = startCloudProgram(process.execPath, ['-e', starts], { env: process.env as Record<string, string>, onText: (t) => { said += t; } }); it.ended.catch(() => {}); return { it, child: () => Number(/child (\d+) \./.exec(said)?.[1] ?? 0) }; };
        const ours = run(), other = run();
        await vi.waitFor(() => { expect(ours.child()).toBeGreaterThan(0); expect(other.child()).toBeGreaterThan(0); }, { timeout: 20_000 });
        // CONTROL: both are there before.
        expect([alive(ours.child()), alive(other.child())]).toEqual([true, true]);
        await ours.it.stop();
        await ours.it.ended;
        await vi.waitFor(() => { expect(alive(ours.child())).toBe(false); }, { timeout: 10_000 });
        expect(alive(other.child())).toBe(true);
        await other.it.stop();
    }, 60_000);

    it('what is typed reaches the program, and one that is not there is ENOENT', async () => {
        const echo = startCloudProgram(process.execPath, ['-e', "process.stdin.once('data', (d) => process.exit(String(d).trim() === 'made-up-code' ? 7 : 1))"], { env: process.env as Record<string, string>, onText: () => {} });
        echo.write('made-up-code\n');
        expect((await echo.ended).exitCode).toBe(7);
        await expect(startCloudProgram('genie-made-up-program', [], { env: process.env as Record<string, string> }).ended).rejects.toMatchObject({ code: 'ENOENT' });
    }, 30_000);

    const id = `account_${'a'.repeat(32)}`;
    const account = { id, provider: 'claude', label, configDir: '/made/up', method: 'cloud', cloud: AWS, identity: { name: null, email: null, plan: null } } as unknown as AccountRecord;
    function signIns(over: Partial<ClaudeSignInPorts> = {}) {
        const said: string[] = [], active: string[] = [];
        let now = 'another';
        const ports = {
            get: () => account, activeId: () => now, setActive: async (to: string) => { now = to; active.push(to); }, activated: () => {}, tell: (words: string) => { said.push(words); }, changed: () => {},
            platform: 'linux', payment: async () => ({ payment: 'perUse', billedTo: null }), agents: () => 1, prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {}, recordIdentity: async () => {},
            login: vi.fn(async () => ({ signedIn: true })), cloudLogin: vi.fn(async () => ({ signedIn: true })), signedInNow: async () => null, cloudState: async () => ({ state: 'signed-out', reason: 'made-up' }), cloudRefusal: () => null, ...over,
        } as unknown as ClaudeSignInPorts;
        return { it: new ClaudeSignIns(ports), ports, said, active };
    }

    it('its provider signs it in, never Claude, and it is not switched to by that', async () => {
        const s = signIns();
        expect(await s.it.signIn(id)).toEqual({ ok: true });
        await vi.waitFor(() => expect(s.said.join()).toContain('is signed in'));
        expect(s.ports.cloudLogin).toHaveBeenCalledTimes(1);
        expect(s.ports.login).not.toHaveBeenCalled();
        expect(s.active).toEqual([]);
    });

    it('the page and code stand with the sign-in, the code field when one is asked for, and the window that presses opens the page', async () => {
        const opened: Array<[string, unknown]> = [];
        let answer = '';
        const s = signIns({
            open: async (url, context) => { opened.push([url, context]); },
            cloudLogin: async (_place, _label, h) => { h.onPage({ url: 'https://accounts.google.com/made-up' }); answer = await h.onCodeRequested(h.signal); return { signedIn: true }; },
        });
        await s.it.signIn(id, { window: 'first' } as never);
        const [shown] = s.it.view();
        expect(shown).toMatchObject({ accountId: id, state: 'code', page: { url: 'https://accounts.google.com/made-up' }, by: 'Amazon Bedrock' });
        expect(opened).toEqual([]);
        expect(await s.it.openPage(id, { window: 'second' } as never)).toEqual({ ok: true });
        expect(opened).toEqual([['https://accounts.google.com/made-up', { window: 'second' }]]);
        s.it.submitCode(shown!.requestId!, 'made-up-code');
        await vi.waitFor(() => expect(s.it.view()).toEqual([]));
        expect(answer).toBe('made-up-code');
        expect(await s.it.openPage(id)).toMatchObject({ ok: false });
        expect(accountsActionOf({ kind: 'open-sign-in', id })).toEqual({ kind: 'open-sign-in', id });
        // The code never stands in what Genie says.
        expect(s.said.join()).not.toContain('made-up-code');
    });

    it('a switch asks who is billed; with the person’s yes it signs in and then switches', async () => {
        const s = signIns();
        expect(await s.it.switchTo(id)).toMatchObject({ ok: false, confirm: { label, known: true } });
        expect(s.ports.cloudLogin).not.toHaveBeenCalled();
        expect(await s.it.switchTo(id, undefined, { perUse: true })).toEqual({ ok: true });
        await vi.waitFor(() => expect(s.active).toEqual([id]));
    });

    it('a switch that cannot be asked about says why in its own words, and nothing changes', async () => {
        const s = signIns({ cloudState: async () => ({ state: 'unknown', reason: 'made-up: it did not answer' }) });
        expect(await s.it.switchTo(id, undefined, { perUse: true })).toEqual({ ok: false, reason: 'made-up: it did not answer' });
        expect(s.ports.cloudLogin).not.toHaveBeenCalled();
        expect(s.active).toEqual([]);
    });

    it('Genie never switches to it by itself', async () => {
        const s = signIns({ cloudState: async () => ({ state: 'ready' }) });
        expect(await s.it.switchTo(id, undefined, { signIn: false, perUse: true })).toMatchObject({ ok: false });
        expect(s.active).toEqual([]);
    });

    it('settings of a workspace that would change who pays stop the switch, before it is asked for and after a sign-in', async () => {
        const s = signIns({ cloudState: async () => ({ state: 'ready' }), cloudRefusal: () => 'Shop: made-up reason' });
        expect(await s.it.switchTo(id, undefined, { perUse: true })).toEqual({ ok: false, reason: 'Shop: made-up reason' });
        let refusal: string | null = null;
        const later = signIns({ cloudRefusal: () => refusal, cloudLogin: async () => { refusal = 'Shop: made-up reason'; return { signedIn: true }; } });
        await later.it.switchTo(id, undefined, { perUse: true });
        await vi.waitFor(() => expect(later.said.join()).toContain('Shop: made-up reason'));
        expect([s.active, later.active]).toEqual([[], []]);
    });
});

describe('the model that is really used is said (Tynn #752)', () => {
    const named: CloudPlace = { ...AWS, models: { opus: 'us.anthropic.example-opus-9' } };

    it('nothing when it is the one the account names', () => {
        expect(modelUsedWords('opus', 'us.anthropic.example-opus-9', named, label)).toBeNull();
        expect(modelUsedWords('claude-opus-5-6', 'us.anthropic.example-opus-9[1m]', named, label)).toBeNull();
    });

    it('another one than the account names, or than the agent asked for, is a warning; one the account does not name is told', () => {
        expect(modelUsedWords('opus', 'us.anthropic.example-opus-8', named, label)).toEqual({ level: 'warning', message: 'This agent asked for us.anthropic.example-opus-9 on Work account, and Claude Code uses us.anthropic.example-opus-8 instead.' });
        expect(modelUsedWords('opus', 'us.anthropic.example-sonnet-9', AWS, label)).toEqual({ level: 'warning', message: 'This agent asked for opus on Work account, and Claude Code uses us.anthropic.example-sonnet-9 instead.' });
        expect(modelUsedWords('sonnet', 'us.anthropic.example-sonnet-8', AWS, label)).toEqual({ level: 'info', message: 'On Work account this agent uses us.anthropic.example-sonnet-8. The account names no model for sonnet, so Claude Code chose it.' });
        expect(modelUsedWords(undefined, 'us.anthropic.example-sonnet-8', AWS, label)).toEqual({ level: 'info', message: 'On Work account this agent uses us.anthropic.example-sonnet-8. No model was chosen for it, so Claude Code chose it.' });
    });

    it('it stands in the agent’s chat, once, and again only when it changes', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'genie-752-model-')); dirs.push(dir);
        let events: DriverEvents = {};
        const factory: SessionDriverFactory = (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } }; };
        const noTree: ProcessTree = { snapshot: () => [], killTree: (p) => ({ killed: p.length, refused: false }) };
        const store = openDurableStore(dir), agentId = mintAgentId();
        const session = new AgentSession({ agentId, cwd: dir, store, driverFactory: factory, processTree: noTree, turnsBefore: 0, modelUsed: (model) => modelUsedWords('opus', model, AWS, label) });
        session.start();
        const uses = (model: string) => events.onUpdate?.({ sessionUpdate: 'notice', notice: { level: 'info', message: 'made-up start' }, _meta: { [MODEL_META]: model } } as never);
        const rows = async () => { await session.settled(); return (await openAgentThread(store, agentId).messages()).map((r) => r.message as { kind: string; chat?: true; message?: string }).filter((m) => m.kind === 'notice' && m.chat === true); };
        uses('us.anthropic.example-sonnet-9'); uses('us.anthropic.example-sonnet-9');
        await vi.waitFor(async () => expect(await rows()).toHaveLength(1));
        uses('us.anthropic.example-haiku-9');
        await vi.waitFor(async () => expect(await rows()).toHaveLength(2));
        expect((await rows())[0]!.message).toContain('example-sonnet-9 instead');
    });
});
