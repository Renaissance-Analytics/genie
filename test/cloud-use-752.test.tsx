// @vitest-environment happy-dom
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsActionOf } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView, type AccountView } from '../src/core/accounts-view.js';
import { cloudModels, cloudWhere, switchNotes, type CloudPlace } from '../src/core/cloud-accounts.js';
import { ProviderModelCache } from '../src/core/provider-models.js';
import { UsageProbes } from '../src/core/usage-probe.js';
import { ClaudeSignIns, type ClaudeSignInPorts } from '../src/main/claude-sign-ins.js';
import { CloudTests, testCloudAccount } from '../src/main/cloud-test.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';
import { PerUseConfirm } from '../src/renderer/components/PerUseConfirm.js';

/** Tynn #752: an account on somebody's cloud in use: tried with one turn the person asks for, never read by Genie, and what a switch to it changes. */
const AWS: CloudPlace = { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' };
const cloudAccount = (over: Partial<AccountRecord> = {}): AccountRecord => ({ id: 'account_1', provider: 'claude', label: 'Work account', labelEdited: true, home: '/h', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-28T00:00:00.000Z', configDir: '/g/account_1', method: 'cloud', cloud: AWS, ...over });
const dirs: string[] = [];
const folder = () => { const d = mkdtempSync(join(tmpdir(), 'cloud-use-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* the runner cleans up */ } } });

/** A stand-in Claude Code: it writes down what it was started with, and answers one turn, or fails it in the provider's words. `works`: its turn goes on and on, its input closed or not. */
function standIn(fails?: { error: string; text: string }, works = false) {
    const dir = folder(), script = join(dir, 'claude.mjs'), told = join(dir, 'told.jsonl');
    writeFileSync(script, `
import { appendFileSync } from 'node:fs';
const fails = ${JSON.stringify(fails ?? null)};
const send = (f) => process.stdout.write(JSON.stringify(f) + String.fromCharCode(10));
const session_id = '5b0c6a1e-84d2-4c3f-9e7a-0752aaaa0001';
appendFileSync(${JSON.stringify(told)}, JSON.stringify({ args: process.argv.slice(2), env: process.env, pid: process.pid }) + String.fromCharCode(10));
const works = ${JSON.stringify(works)};
if (works) setInterval(() => {}, 1000);
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(String.fromCharCode(10));
    buffer = lines.pop();
    for (const line of lines.filter((l) => l.trim() !== '')) {
        const frame = JSON.parse(line);
        if (frame.type === 'control_request') send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: {} } });
        if (frame.type !== 'user' || works) continue;
        send({ type: 'system', subtype: 'init', session_id, claude_code_version: '2.1.330', model: 'example.haiku-1', tools: [], mcp_servers: [], cwd: process.cwd() });
        const text = fails ? fails.text : 'OK';
        send({ type: 'assistant', session_id, parent_tool_use_id: null, ...(fails ? { error: fails.error } : {}), message: { id: 'm', model: fails ? '<synthetic>' : 'example.haiku-1', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } } });
        send({ type: 'result', subtype: 'success', is_error: fails !== null, stop_reason: fails ? 'stop_sequence' : 'end_turn', session_id, num_turns: 1, result: text, usage: { input_tokens: 1, output_tokens: 1 } });
    }
});
process.stdin.on('end', () => { if (!works) process.exit(0); });
`);
    return { script, starts: (): Array<{ args: string[]; env: Record<string, string>; pid: number }> => (existsSync(told) ? readFileSync(told, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as never) : []) };
}
const tryIt = (script: string, place: CloudPlace, env: Record<string, string> = {}) => testCloudAccount({ label: 'Work account', place, configDir: folder(), cwd: join(folder(), 'empty'), launch: { binary: process.execPath, binaryArgs: [script], parentEnv: { ...process.env, ...env } }, timeoutMs: 20_000 });

describe('one small paid turn (Tynn #752)', () => {
    it('goes to that account by its own names, with no tools and nothing kept, and says which model it started on', async () => {
        const s = standIn();
        expect(await tryIt(s.script, { ...AWS, models: { opus: 'example.opus-1', haiku: 'example.haiku-1' } }, { ANTHROPIC_API_KEY: 'made-up', AWS_ACCESS_KEY_ID: 'made-up' })).toEqual({ ok: true, model: 'example.haiku-1' });
        expect(s.starts()).toHaveLength(1);
        const { args, env } = s.starts()[0]!;
        expect(env).toMatchObject({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'example-work', AWS_REGION: 'us-west-2' });
        expect([env['ANTHROPIC_API_KEY'], env['AWS_ACCESS_KEY_ID']]).toEqual([undefined, undefined]);
        expect(args[args.indexOf('--tools') + 1]).toBe('');
        expect(args[args.indexOf('--max-turns') + 1]).toBe('1');
        expect(args).toContain('--no-session-persistence');
        // The cheapest model the account names.
        expect(args[args.indexOf('--model') + 1]).toBe('haiku');
    }, 30_000);
    it('a turn that fails says what the provider said', async () => {
        const r = await tryIt(standIn({ error: 'model_not_found', text: 'API Error: no such model there' }).script, AWS);
        expect(r).toMatchObject({ ok: false });
        expect((r as { reason: string }).reason).toContain('no such model there');
    }, 30_000);
    it('what the provider said is kept whole; one without end is cut, and ends in a sign that it was', async () => {
        const said = `API Error: ${'not allowed here '.repeat(40)}Ask the administrator.`;
        expect(((await tryIt(standIn({ error: 'model_not_found', text: said }).script, AWS)) as { reason: string }).reason).toContain(said);
        const cut = ((await tryIt(standIn({ error: 'model_not_found', text: 'x'.repeat(100_000) }).script, AWS)) as { reason: string }).reason;
        expect(cut.length).toBeLessThan(5_000);
        expect(cut.endsWith('x…')).toBe(true);
    }, 60_000);

    describe('on an account with an API key (Tynn #1452)', () => {
        const KEY = 'made-up-key-one-1452';
        const tried = (script: string, configDir = folder()) => testCloudAccount({ label: 'Work key', key: () => KEY, configDir, cwd: join(folder(), 'empty'), launch: { binary: process.execPath, binaryArgs: [script], parentEnv: { ...process.env, ANTHROPIC_API_KEY: 'somebody-else' } }, timeoutMs: 20_000 } as never);
        it('Claude Code is given that key in its environment, in the account’s own folder, and never in its arguments', async () => {
            const s = standIn(), home = folder();
            expect(await tried(s.script, home)).toEqual({ ok: true, model: 'example.haiku-1' });
            expect(s.starts()).toHaveLength(1);
            const { args, env } = s.starts()[0]!;
            expect(env).toMatchObject({ ANTHROPIC_API_KEY: KEY, CLAUDE_CONFIG_DIR: home });
            expect(args.join(' ')).not.toContain(KEY);
        }, 30_000);
        it('why it failed does not repeat the key', async () => {
            const r = await tried(standIn({ error: 'authentication_failed', text: `Invalid API key ${KEY}` }).script) as { ok: boolean; reason: string };
            expect(r.ok).toBe(false);
            expect(r.reason).toContain('Invalid API key');
            expect(r.reason).not.toContain(KEY);
        }, 30_000);
        it('its Test is one such turn too', async () => {
            const test = vi.fn(async () => ({ ok: true as const, model: null })), { t } = tests(test);
            expect(t.run(cloudAccount({ method: 'key' as never, cloud: undefined as never }))).toEqual({ ok: true });
            await vi.waitFor(() => expect(test).toHaveBeenCalledTimes(1));
        });
    });

    const tests = (test: (account: AccountRecord) => Promise<{ ok: true; model: string | null } | { ok: false; reason: string; onItsRow?: boolean }>) => { const changed = vi.fn(); return { changed, t: new CloudTests({ turn: (run) => run({ signal: new AbortController().signal, gone: () => {} }), test, changed, now: () => 5 }) }; };
    it('is answered at once, shown while it runs, and two presses are one turn', async () => {
        let done: (r: { ok: true; model: string }) => void = () => {};
        const test = vi.fn(() => new Promise<{ ok: true; model: string }>((ok) => { done = ok; })), { t } = tests(test);
        expect([t.run(cloudAccount()), t.run(cloudAccount())]).toEqual([{ ok: true }, { ok: true }]);
        expect(t.states()).toEqual({ account_1: { state: 'running' } });
        await vi.waitFor(() => expect(test).toHaveBeenCalledTimes(1));
        done({ ok: true, model: 'example.haiku-1' });
        await vi.waitFor(() => expect(t.states()).toEqual({ account_1: { state: 'works', model: 'example.haiku-1', at: 5 } }));
    });
    it('one that breaks is said to have failed, and a forgotten account leaves nothing', async () => {
        const { t } = tests(async () => { throw new Error('Claude Code is not installed.'); });
        t.run(cloudAccount());
        await vi.waitFor(() => expect(t.states()).toEqual({ account_1: { state: 'failed', reason: 'Claude Code is not installed.', at: 5 } }));
        t.forget('account_1');
        expect(t.states()).toEqual({});
    });
    it('one that was never asked, because of what its account says already, leaves no failure of its own; any other reason is said (Tynn #1452)', async () => {
        let answer: { ok: false; reason: string; onItsRow?: boolean } = { ok: false, reason: 'The keychain is locked.', onItsRow: true };
        const { t, changed } = tests(async () => answer);
        t.run(cloudAccount());
        await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
        expect(t.states()).toEqual({});
        // THE CONTROL: one nobody says anywhere else.
        answer = { ok: false, reason: 'No keychain here.', onItsRow: false };
        t.run(cloudAccount());
        await vi.waitFor(() => expect(t.states()).toEqual({ account_1: { state: 'failed', reason: 'No keychain here.', at: 5 } }));
    });
    const runs = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    /** A turn that goes on, on a real process, and the tests that asked for it. */
    const going = async () => {
        const s = standIn(undefined, true);
        const t = new CloudTests({ turn: (run) => run({ signal: new AbortController().signal, gone: () => {} }), changed: () => {}, now: () => 5,
            test: (account, reading) => testCloudAccount({ label: account.label, place: AWS, configDir: folder(), cwd: join(folder(), 'empty'), launch: { binary: process.execPath, binaryArgs: [s.script] }, reading }) });
        t.run(cloudAccount());
        await vi.waitFor(() => expect(s.starts()).toHaveLength(1), 15_000);
        const { pid } = s.starts()[0]!;
        return { t, pid, away: () => { try { process.kill(pid, 'SIGKILL'); } catch { /* it ended */ } } };
    };
    it('an account that is forgotten while its test runs: the turn is ended with its process, and costs nothing more', async () => {
        const { t, pid, away } = await going();
        try {
            expect(runs(pid)).toBe(true);
            void t.forget('account_1');
            await vi.waitFor(() => expect(runs(pid)).toBe(false), 15_000);
            expect(t.states()).toEqual({});
        } finally { away(); }
    }, 40_000);
    it.each(['end', 'quit'] as const)('%s: over only when its process is, so its folder is free', async (how) => {
        const { t, pid, away } = await going();
        try {
            expect(await (how === 'end' ? t.end('account_1') : t.quit())).toBe(true);
            expect(runs(pid)).toBe(false);
            expect(t.states()).toEqual({});
        } finally { away(); }
    }, 40_000);
    it('one that still waits for its turn never starts; one whose process stays is said to be there', async () => {
        const turns: Array<() => void> = [];
        const test = vi.fn(async (_account: AccountRecord, reading: { gone: (left: Promise<unknown>) => void }) => { reading.gone(new Promise(() => {})); return { ok: true as const, model: null }; });
        const t = new CloudTests({ turn: (run) => new Promise((ok) => { turns.push(() => ok(run({ signal: new AbortController().signal, gone: () => {} }))); }), test, changed: () => {}, now: () => 5 });
        t.run(cloudAccount());
        expect(await t.end('account_1')).toBe(true);
        turns.shift()!();
        await new Promise((r) => setTimeout(r, 20));
        expect([test.mock.calls.length, t.states()]).toEqual([0, {}]);
        t.run(cloudAccount());
        turns.shift()!();
        await vi.waitFor(() => expect(t.states()).toMatchObject({ account_1: { state: 'works' } }));
        expect(await t.end('account_1', 50)).toBe(false);
        // How that one went is still so.
        expect(t.states()).toMatchObject({ account_1: { state: 'works' } });
    });
    it('is only for a cloud account', () => {
        const test = vi.fn(), { t } = tests(test);
        expect(t.run(cloudAccount({ cloud: undefined as never }))).toMatchObject({ ok: false });
        expect(test).not.toHaveBeenCalled();
    });
    it('is asked for by the account alone', () => {
        expect(accountsActionOf({ kind: 'test-account', id: 'account_1', prompt: 'more' })).toEqual({ kind: 'test-account', id: 'account_1' });
        expect(accountsActionOf({ kind: 'test-account' })).toBeNull();
    });
});

describe('a cloud account has no usage to read (Tynn #752)', () => {
    it('neither Genie’s triggers nor a press start a turn there; a CONTROL account is read', async () => {
        const read = vi.fn(async () => ({}) as never);
        const probes = new UsageProbes({ read, canRead: () => null, lastReadingAt: () => null, offer: () => {}, changed: () => {}, now: () => 0 });
        for (const ask of [{}, { manual: true }, { atOnce: true }]) expect(await probes.request(cloudAccount(), ask)).toBe('skipped');
        // Nor does its row say that one is coming: nothing is waited for.
        const rests = vi.fn(async () => {});
        expect(await probes.soon(cloudAccount(), rests)).toBe('skipped');
        expect(rests).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        const { cloud: _cloud, ...plain } = cloudAccount({ method: 'console' });
        await probes.request(plain, { manual: true });
        expect(read).toHaveBeenCalledTimes(1);
    });
});

describe('before the switch (Tynn #752)', () => {
    it('says what each chosen model becomes, that chats stay, and when a working agent moves', () => {
        const notes = switchNotes(['claude-opus-5-5', 'claude-opus-5-5', undefined, 'haiku'], { ...AWS, models: { opus: 'example.opus-1' } }, 'Work account');
        expect(notes[0]).toBe('2 agents on claude-opus-5-5 use example.opus-1 on Work account.');
        expect(notes[1]).toContain('1 agent on haiku');
        expect(notes.at(-1)).toMatch(/keeps its chat.*step.*30 seconds/);
        // Nobody runs: there is nothing to say of them.
        expect(switchNotes([], AWS, 'Work account')).toEqual([]);
    });
    const signIns = (over: Partial<ClaudeSignInPorts> = {}) => new ClaudeSignIns({
        get: () => cloudAccount(), activeId: () => 'none', addClaude: async () => cloudAccount(), addCloud: async () => cloudAccount(), setActive: async () => {}, activated: () => {}, recordIdentity: async () => {}, forget: async () => {}, removeDir: () => ({ ok: true }),
        open: async () => {}, changed: () => {}, tell: () => {}, platform: 'linux', login: async () => ({ signedIn: false }), cloudState: async () => ({ state: 'ready' }), logout: async () => {}, describe: async () => ({ signedIn: false }), inUse: () => 0,
        payment: async () => ({ payment: 'perUse', billedTo: null }), agents: () => 1, signedInNow: async () => true, prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {}, ...over,
    });
    it('the question carries them, for Switch and for a new account', async () => {
        const s = signIns({ cloudNotes: (place, label) => [`${label} in ${place.kind}`] });
        expect(await s.switchTo('account_1')).toMatchObject({ ok: false, confirm: { notes: ['Work account in bedrock'] } });
        expect(await s.addCloud('Second account', AWS)).toMatchObject({ ok: false, confirm: { notes: ['Second account in bedrock'] } });
    });
    it('signing out ends the test turn there first, and once more before the folder goes; one that will not end keeps both', async () => {
        const events: string[] = [];
        const out = async (...ends: boolean[]) => {
            events.length = 0;
            return signIns({ endTest: async () => { events.push('test ended'); return ends.shift()!; }, logout: async () => { events.push('signed out'); }, removeDir: () => { events.push('folder gone'); return { ok: true }; }, forget: async () => { events.push('forgotten'); } }).signOut('account_1');
        };
        expect(await out(true, true)).toEqual({ ok: true });
        expect(events).toEqual(['test ended', 'signed out', 'test ended', 'folder gone', 'forgotten']);
        const refused = { ok: false, reason: 'The test turn on Work account is still ending. Try again in a moment.' };
        expect(await out(false)).toEqual(refused);
        expect(events).toEqual(['test ended']);
        expect(await out(true, false)).toEqual(refused);
        expect(events).toEqual(['test ended', 'signed out', 'test ended']);
    });
    it('Genie quits: the provider’s program is ended, and quitting waits for that', async () => {
        const events: string[] = [];
        const s = signIns({ cloudState: async () => ({ state: 'signed-out', reason: 'x' }), cloudLogin: (_place, _label, how) => new Promise((_ok, no) => {
            events.push('began');
            how.signal.addEventListener('abort', () => { setTimeout(() => { events.push('ended'); no(Object.assign(new Error('It was ended'), { code: 'cancelled' })); }, 20); });
        }) });
        await s.switchTo('account_1', undefined, { perUse: true });
        await vi.waitFor(() => expect(events).toEqual(['began']));
        await s.quit();
        expect(events).toEqual(['began', 'ended']);
        expect(s.view()).toEqual([]);
        // A program that does not go keeps nobody from quitting.
        const stuck = signIns({ cloudState: async () => ({ state: 'signed-out', reason: 'x' }), cloudLogin: () => new Promise(() => {}) });
        await stuck.switchTo('account_1', undefined, { perUse: true });
        await stuck.quit(30);
    });
});

describe('the models to choose from (Tynn #752)', () => {
    it('the short names, with what the account calls them, and nothing is asked', () => {
        const { availableModels, currentModelId } = cloudModels({ ...AWS, models: { opus: 'example.opus-1' } });
        expect(availableModels.map((m) => m.modelId)).toEqual(['default', 'opus', 'sonnet', 'haiku']);
        expect(availableModels[0]!.isDefault).toBe(true);
        expect(availableModels[1]!.resolvedModel).toBe('example.opus-1');
        expect(availableModels[2]!.resolvedModel).toBeUndefined();
        expect(currentModelId).toBeNull();
    });
    it('after a switch the list is the new account’s, not the kept one', async () => {
        let account = 'one';
        const list = vi.fn(async () => ({ availableModels: [{ modelId: account, name: account }], currentModelId: null }));
        const cache = new ProviderModelCache(list, { account: () => account });
        const ids = async () => { const got = await cache.get('claude'); return got.ok ? got.models.map((m) => m.modelId) : []; };
        expect([await ids(), await ids()]).toEqual([['one'], ['one']]);
        expect(list).toHaveBeenCalledTimes(1);
        account = 'two';
        expect(await ids()).toEqual(['two']);
    });
});

describe('in genie-host (Tynn #752)', () => {
    const source = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
    it('the pieces above are what it uses', () => {
        expect(source).toContain("action.kind === 'test-account'");
        expect(source).toContain('tests: cloudTests.states()');
        expect(source).toContain('switchNotes(host.modelsOf(');
        // A Take Over is looked at as an agent's start is, before its terminal opens.
        const prepare = source.slice(source.indexOf('const takeOverHost = new TakeOverHost({'), source.indexOf('chatReady: (record)'));
        expect(prepare).toContain('whoPaysProblem({');
        // The sign-ins are ended before the host goes.
        const shutdown = source.slice(source.indexOf('async function shutdown(why: string)'));
        expect(shutdown.indexOf('claudeSignIns.quit(')).toBeGreaterThan(-1);
        expect(shutdown.indexOf('claudeSignIns.quit(')).toBeLessThan(shutdown.indexOf('terminalHost.closeAll()'));
    });
    it('a test turn, which costs money, is ended when Genie quits, when its account is forgotten and before a sign-out', () => {
        const shutdown = source.slice(source.indexOf('async function shutdown(why: string)'));
        expect(shutdown.indexOf('cloudTests.quit()')).toBeGreaterThan(-1);
        expect(shutdown.indexOf('cloudTests.quit()')).toBeLessThan(shutdown.indexOf('terminalHost.closeAll()'));
        expect(source.match(/await cloudTests\.forget\(/g)).toHaveLength(2);
        expect(source).toContain('endTest: (id) => cloudTests.end(id),');
        // None begins in a folder that is being signed in to, or taken away.
        const begins = source.indexOf("else if (action.kind === 'test-account')");
        expect(begins).toBeGreaterThan(-1);
        expect(source.slice(begins, source.indexOf("else if (action.kind === 'read-usage')", begins))).toContain('claudeSignIns.busy(');
    });
});

let root: Root, box: HTMLDivElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.body.appendChild(document.createElement('div')); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });

describe('on the page (Tynn #752)', () => {
    const view = (extras: Parameters<typeof accountsView>[4] = {}) => accountsView([cloudAccount(), cloudAccount({ id: 'account_2', label: 'Main', cloud: undefined as never, method: 'subscription' })], [], { claude: 'account_2' }, {}, extras);
    const row = () => box.querySelector<HTMLElement>('[data-settings-account="account_1"]')!;
    const draw = (extras: Parameters<typeof accountsView>[4] = {}) => { const onAct = vi.fn(async () => ({ ok: true as const })); act(() => root.render(<AccountsSettings snapshot={{ providers: view(extras), offers: [], clouds: true }} offerWindows="both" onSetOfferWindows={() => {}} onAct={onAct} />)); return onAct; };

    it('says where it is and that it is paid per use, with no usage and no way to read it', () => {
        const account = view()[0]!.accounts.find((a) => a.id === 'account_1') as AccountView;
        expect(account.cloud).toBe('Amazon Bedrock · example-work · us-west-2');
        expect(cloudWhere({ kind: 'foundry', resource: 'example-resource' })).toBe('Microsoft Foundry · example-resource');
        draw();
        expect(row().textContent).toContain('Amazon Bedrock · example-work · us-west-2');
        expect(row().textContent).toContain('Paid per use');
        expect(row().textContent).not.toMatch(/usage/i);
        expect(row().querySelector('[data-action="check-usage"]')).toBeNull();
    });
    it('the test says that it is paid for before it is pressed', async () => {
        const onAct = draw(), button = row().querySelector<HTMLButtonElement>('[data-action="account-test"]')!;
        expect(button.textContent).toBe('Test: one small paid turn');
        await act(async () => { button.click(); });
        expect(onAct).toHaveBeenCalledWith({ kind: 'test-account', id: 'account_1' });
    });
    it('a long reason ends in a sign that it was cut, and Show all shows the rest', async () => {
        const reason = `The test turn failed: ${'not allowed here '.repeat(40)}Ask the administrator.`;
        const said = () => row().querySelector('[data-account-test="failed"]')!, whole = () => row().querySelector<HTMLButtonElement>('[data-action="account-test-whole"]');
        draw({ tests: { account_1: { state: 'failed', reason, at: 1 } } });
        expect(said().textContent!.length).toBeLessThan(310);
        expect(said().textContent!.endsWith('…')).toBe(true);
        expect(whole()!.textContent).toBe('Show all');
        await act(async () => { whole()!.click(); });
        expect(said().textContent).toBe(reason);
        expect(whole()!.textContent).toBe('Show less');
        // THE CONTROL: a short one is whole, with nothing to press.
        draw({ tests: { account_1: { state: 'failed', reason: 'No such model there.', at: 2 } } });
        expect(said().textContent).toBe('No such model there.');
        expect(whole()).toBeNull();
    });
    it('shows it running, what answered, and why it failed', () => {
        draw({ tests: { account_1: { state: 'running' } } });
        expect(row().querySelector<HTMLButtonElement>('[data-action="account-test"]')!.disabled).toBe(true);
        draw({ tests: { account_1: { state: 'works', model: 'example.haiku-1', at: 1 } } });
        // Claude Code names it as the turn starts. Which one wrote the answer it does not say, so the page does not either.
        expect(row().querySelector('[data-account-test="works"]')!.textContent).toBe('It works. Claude Code started on example.haiku-1.');
        draw({ tests: { account_1: { state: 'failed', reason: 'No such model there.', at: 1 } } });
        expect(row().querySelector('[data-account-test="failed"]')!.textContent).toContain('No such model there.');
    });
    it('in the menu too: the same line and button, and no usage', async () => {
        const onAct = vi.fn(async () => ({ ok: true as const }));
        act(() => root.render(<AccountsChip view={view()[0]!} offer={null} now={0} onAccountsAct={onAct} />));
        await act(async () => { box.querySelector('[data-account-chip="claude"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        const card = document.querySelector<HTMLElement>('[data-account="account_1"]')!;
        expect(card.textContent).toContain('Amazon Bedrock · example-work · us-west-2');
        expect(card.textContent).not.toMatch(/usage/i);
        await act(async () => { card.querySelector<HTMLButtonElement>('[data-action="account-test"]')!.click(); });
        expect(onAct).toHaveBeenCalledWith({ kind: 'test-account', id: 'account_1' });
    });
    it('the notes stand in the question, above its button', () => {
        act(() => root.render(<PerUseConfirm question={{ label: 'Work account', provider: 'claude', known: true, billedTo: null, agents: 2, notes: ['Each agent keeps its chat.'] }} of="account_1" onConfirm={() => {}} onCancel={() => {}} />));
        expect([...box.querySelectorAll('[data-per-use-note]')].map((n) => n.textContent)).toEqual(['Each agent keeps its chat.']);
    });
});
