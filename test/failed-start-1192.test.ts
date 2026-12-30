import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { startFixOf } from '../src/core/claude-start-failure.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { NO_TOOL_RAN } from '../src/core/plugin-guard.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { AgentSession, type DriverEvents } from '../src/core/session.js';
import { openDurableStore } from '../src/core/thread-store.js';
import { sayingFailedStart } from '../src/main/failed-start.js';
import { realDriverFor, SessionHost, type DriverFor } from '../src/main/session-host.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { rmHome } from './helpers/mail.js';

/**
 * TYNN #1192: what follows from a Claude Code that does not get through its start is the same under every tool setting. Through the real
 * session host, Genie's own launch and prism-acp's real ClaudeDriver, with a stand-in Claude Code; each case under a setting that asks too.
 */
const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
const SAID = {
    tooOld: "error: unknown option '--stand-in'",
    signedOut: 'Not logged in · Please run /login',
    noChat: `No conversation found with session ID: ${THREAD}`,
    damaged: 'Configuration error in /home/dev/.claude.json: JSON Parse error',
    notHere: 'This account may not be used here',
} as const;
const noTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const LISTS = { marketplaces: [], disabled: [], allowed: [], continueWithoutPolicy: true };
const SLOW = { timeout: 30_000, interval: 50 };

/**
 * The stand-in. In a folder of `quits.json` it writes that line and ends before it answers; with `silent` it does neither, and with
 * `refuses` it answers the first request with an error, and nothing after that. Otherwise it
 * answers, writes down what each turn was given, and replies.
 */
const program = (dir: string) => `'use strict';
const fs = require('node:fs'), path = require('node:path'), at = (n) => path.join(${JSON.stringify(dir)}, n);
const home = path.basename(process.env.CLAUDE_CONFIG_DIR || 'none'), quits = fs.existsSync(at('quits.json')) ? JSON.parse(fs.readFileSync(at('quits.json'), 'utf8')) : {};
const policy = process.argv.includes('--managed-settings') ? JSON.parse(process.argv[process.argv.indexOf('--managed-settings') + 1]) : {};
const send = (frame) => process.stdout.write(JSON.stringify(frame) + String.fromCharCode(10));
const line = quits[home] ?? quits.all;
fs.appendFileSync(at('starts.txt'), home + String.fromCharCode(10));
fs.appendFileSync(at('pids.txt'), process.pid + String.fromCharCode(10));
let flags = {};
const ANSWERS = {
    initialize: () => ({ models: [], claude_code_version: '2.1.330' }),
    list_permission_rules: () => ({ state: { managedOnly: false, rules: ((policy.permissions || {}).deny || []).map((rule) => ({ rule, source: 'policySettings', behavior: 'deny' })) } }),
    apply_flag_settings: (request) => { flags = request.settings || {}; return {}; },
    get_settings: () => ({ effective: { disableSkillShellExecution: flags.disableSkillShellExecution === true, sandbox: flags.sandbox || {} } }),
};
if (line === 'silent') { process.stdin.resume(); setInterval(() => {}, 1000); }
else if (line !== undefined && line !== 'refuses') process.stderr.write(line + String.fromCharCode(10), () => process.exit(1));
else require('node:readline').createInterface({ input: process.stdin }).on('line', (text) => {
    const m = JSON.parse(text);
    if (m.type === 'control_request' && line === 'refuses') { send({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'not now' } }); return; }
    if (line === 'refuses') return;
    if (m.type === 'control_request') { send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: (ANSWERS[m.request.subtype] || (() => ({})))(m.request) } }); return; }
    if (m.type !== 'user') return;
    fs.appendFileSync(at('got.txt'), JSON.stringify(m.message.content) + String.fromCharCode(10));
    send({ type: 'system', subtype: 'init', session_id: ${JSON.stringify(THREAD)}, claude_code_version: '2.1.330', tools: [], mcp_servers: [], model: 'claude-test', plugins: [{ name: 'cc-plugin-sec-default', path: 'builtin', source: 'cc-plugin-sec-default@builtin' }] });
    send({ type: 'result', subtype: 'success', is_error: false, result: 'done', session_id: ${JSON.stringify(THREAD)}, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } });
});
`;

describe.each([['“all tools”', { unasked: true }], ['a setting that asks', { plugins: LISTS }]] as const)('under %s', (_setting, extras) => {
    let dir = '';
    const hosts: SessionHost[] = [];
    beforeEach(() => {
        dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-failed-start-')));
        for (const d of ['ws', 'data', 'one', 'two']) mkdirSync(join(dir, d));
        writeFileSync(join(dir, 'cli.cjs'), program(dir));
        vi.stubEnv('GENIE2_CLAUDE_BINARY', join(dir, 'cli.cjs'));
        vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
    });
    afterEach(async () => {
        for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); }
        // None of them is left when Genie has stopped its agents.
        await vi.waitFor(() => { expect(linesOf('pids.txt').filter((pid) => alive(Number(pid)))).toEqual([]); }, SLOW);
        vi.unstubAllEnvs();
        // On Windows the driver's own helper stands in that folder too, and ends a moment after the program it ran: this waits for it.
        await rmHome(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 });
    }, 60_000);

    const quits = (of: Record<string, string>) => writeFileSync(join(dir, 'quits.json'), JSON.stringify(of));
    const linesOf = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8').split('\n').filter(Boolean) : []);
    const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const got = () => linesOf('got.txt').join('\n');
    const real: DriverFor = (record, cwd, thread, more) => realDriverFor(record, cwd, thread, { ...more, ...extras } as never);
    const agent = (more: Partial<AgentRecord> = {}): AgentRecord => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'atlas' }), ...more });
    const hostOn = (options: object = {}) => { const h = new SessionHost({ userData: join(dir, 'data'), driverFor: real, processTree: noTree, stopGraceMs: 0, ...options } as ConstructorParameters<typeof SessionHost>[0]); hosts.push(h); return h; };
    const chat = (h: SessionHost, id: AgentRecord['id']) => h.ledgerFor(id).map((r) => r.event as { kind: string; message?: string }).filter((e) => e.kind === 'notice').map((e) => e.message ?? '');
    const broken = async (h: SessionHost, id: AgentRecord['id']) => {
        await vi.waitFor(() => { expect(h.probe(id)?.failure?.start).toBeTruthy(); }, SLOW);
        await vi.waitFor(() => { expect(h.probe(id)?.running).toBe(false); }, SLOW);
        return h.probe(id)!;
    };

    it.each([
        ['too old', SAID.tooOld, { cause: 'too-old' }, 'Update Claude Code'],
        ['its settings file is damaged', SAID.damaged, { cause: 'unknown', repair: 'claude-config' }, 'Repair it'],
        ['the chat is not on this computer', SAID.noChat, { cause: 'no-conversation' }, 'Start a new conversation'],
        ['something else', SAID.notHere, { cause: 'unknown' }, 'Try again'],
    ] as const)('%s: the reason and the button that puts it right, on this screen and on a phone', async (_why, line, card, label) => {
        quits({ all: line });
        const h = hostOn(), record = agent({ threadId: THREAD });
        expect(h.start(record, join(dir, 'ws'))).toEqual({ ok: true });
        const seen = await broken(h, record.id), start = seen.failure!.start!;
        expect([seen.turnState, seen.failure!.reason]).toEqual(['failed', start.words]);
        expect(start).toMatchObject({ ...card, ended: 'exit code 1' });
        expect(startFixOf(start).label).toBe(label);
        expect(JSON.stringify([seen, chat(h, record.id)])).not.toContain('Claude exited before');
        expect(chat(h, record.id).filter((n) => n.startsWith('The run failed: '))).toHaveLength(1);
        const phone = renderToStaticMarkup(createElement(MobileAgent, {
            detail: { agent: { id: record.id, name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: seen, rows: [], turns: 0, cost: null, refusal: null },
            sending: false, onBack: () => {}, onSend: () => {}, onStart: () => {}, onResumeLimit: () => {}, onFixStart: async () => ({ ok: true }), hostName: 'studio',
        } as unknown as Parameters<typeof MobileAgent>[0]));
        expect([phone.includes('data-mobile-start-failure'), phone.includes(start.words), phone.includes(label)]).toEqual([true, true, true]);
    }, 60_000);

    it('Claude Code is not installed: that, with the button that installs it', async () => {
        const none = join(dir, 'none'); mkdirSync(none);
        vi.stubEnv('GENIE2_CLAUDE_BINARY', undefined);
        for (const name of ['PATH', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) vi.stubEnv(name, none);
        for (const name of ['PNPM_HOME', 'SCOOP']) vi.stubEnv(name, undefined);
        const h = hostOn({ prepareMcpServers: async () => [] }), record = agent();
        h.start(record, join(dir, 'ws'));
        const start = (await broken(h, record.id)).failure!.start!;
        expect(start).toMatchObject({ install: 'claude-code', words: 'Claude Code is not installed on this computer, so the agent did not start.' });
        expect(startFixOf(start).label).toBe('Install Claude Code');
    }, 60_000);

    it('signed out: it says so, and is one of the agents a sign-in starts again', async () => {
        quits({ all: SAID.signedOut });
        const h = hostOn(), record = agent();
        h.start(record, join(dir, 'ws'));
        const seen = await broken(h, record.id);
        expect([seen.signedOut, startFixOf(seen.failure!.start!).label]).toEqual([true, 'Sign in again']);
        expect(h.signedOutAgents('claude')).toEqual([record.id]);
    }, 60_000);

    // The driver's own words for these two, and for a prompt whose session ended under it (the next test), are what Genie goes by: a driver that says them otherwise fails here.
    it.each([
        ['gives no answer in time', 'silent', 'did not finish starting in time'],
        ['answers with an error', 'refuses', 'answered its start with an error'],
    ])('it %s: it is ended, with that as the reason, and what it was given is kept', async (_which, line, words) => {
        // The driver waits 30 seconds for an answer; here half a second for the one that never comes. An error takes as long as the program takes to start.
        const real = globalThis.setTimeout;
        vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fire: () => void, ms?: number, ...rest: []) => real(fire, ms === 30_000 && line === 'silent' ? 500 : ms, ...rest)) as typeof setTimeout);
        try {
            quits({ all: line });
            const h = hostOn(), record = agent();
            h.start(record, join(dir, 'ws'));
            h.prompt(record.id, 'count the files', 'you');
            await vi.waitFor(() => { expect(h.probe(record.id)?.failure?.start?.words).toContain(words); }, { timeout: 45_000, interval: 50 });
            await vi.waitFor(() => { expect(h.probe(record.id)?.running).toBe(false); }, SLOW);
            await vi.waitFor(() => { expect(linesOf('pids.txt').filter((pid) => alive(Number(pid)))).toEqual([]); }, SLOW);
            await h.settled();
            expect(h.probe(record.id)!.failure!.start!.words).toContain(words);
            expect(chat(h, record.id).filter((n) => n === NO_TOOL_RAN)).toHaveLength(1);
            expect(linesOf('starts.txt')).toHaveLength(1);
        } finally { vi.mocked(globalThis.setTimeout).mockRestore(); }
    }, 90_000);

    it('the message it was given is kept, that is said once, and the next start brings it, once', async () => {
        quits({ all: SAID.tooOld });
        const h = hostOn(), record = agent();
        h.start(record, join(dir, 'ws'));
        h.prompt(record.id, 'count the files', 'you');
        await broken(h, record.id);
        await h.settled();
        expect(chat(h, record.id).filter((n) => n === NO_TOOL_RAN)).toHaveLength(1);
        quits({});
        h.stop(record.id, { graceful: false }); await h.ended(record.id);
        expect(h.start(record, join(dir, 'ws'))).toEqual({ ok: true });
        expect(await h.deliverOwed(record.id)).toBe(1);
        await vi.waitFor(() => { expect(got()).toContain('count the files'); }, SLOW);
        expect(await h.deliverOwed(record.id)).toBe(0);
        expect(got().split('count the files')).toHaveLength(2);
    }, 60_000);

    it('the retry of a busy provider starts it again and it quits: the message of that retry is kept as well', async () => {
        const waits: Array<{ fire: () => void }> = [], first: DriverEvents[] = [];
        const h = hostOn({
            // Every wait of a session comes through here; one that is called off is gone.
            retryLater: (_ms: number, fire: () => void) => { const wait = { fire }; waits.push(wait); return () => { const i = waits.indexOf(wait); if (i !== -1) waits.splice(i, 1); }; },
            driverFor: ((record, cwd, thread, more) => (first.length === 0
                ? (options) => { first.push(options.events); return { start: () => {}, prompt: () => {}, kill: () => {}, running: true, cliSessionId: THREAD }; }
                : real(record, cwd, thread, more))) as DriverFor,
        }), record = agent({ threadId: THREAD });
        quits({ all: SAID.tooOld });
        h.start(record, join(dir, 'ws'));
        h.prompt(record.id, 'count the files', 'you');
        first[0]!.onTurnEnd!({ stopReason: null, isError: true, raw: 'error', failure: { reason: 'server_error', kind: 'overloaded', retryable: true, resumable: true } } as never);
        first[0]!.onExit!(1, null);
        expect(h.probe(record.id)?.overloadRetry).toBeTruthy();
        expect(waits).toHaveLength(1);
        waits.splice(0)[0]!.fire();
        expect((await broken(h, record.id)).failure!.start).toMatchObject({ cause: 'too-old' });
        await h.settled();
        // One start and no more: a start that failed is not a busy provider.
        expect([linesOf('starts.txt').length, h.probe(record.id)?.overloadRetry]).toEqual([1, null]);
        quits({});
        h.stop(record.id, { graceful: false }); await h.ended(record.id);
        h.start(record, join(dir, 'ws'));
        await h.deliverOwed(record.id);
        await vi.waitFor(() => { expect(got()).toContain('count the files'); }, SLOW);
        expect(got().split('count the files')).toHaveLength(2);
    }, 60_000);

    it('it quits on the account it was moved to: it goes back to the one it came from, its chat says why, and never that it runs there', async () => {
        const account = (n: string, label: string): AccountRecord => ({
            id: `account_${n.repeat(32)}`, provider: 'claude', label, labelEdited: true, home: join(dir, 'home'), legacy: false,
            identity: { name: null, email: null, plan: null }, createdAt: '2026-11-21T00:00:00Z', configDir: join(dir, n === '1' ? 'one' : 'two'), method: 'subscription',
        });
        const One = account('1', 'First'), Two = account('2', 'Second');
        let active = One;
        const h = hostOn({ activeAccount: () => active, threadInAccount: () => 'present' }), record = agent({ threadId: THREAD });
        quits({ two: SAID.notHere });
        h.start(record, join(dir, 'ws'));
        h.prompt(record.id, 'hello', 'you');
        await vi.waitFor(() => { expect(got()).toContain('hello'); }, SLOW);
        active = Two; h.accountChanged('claude'); h.accountSwitched('claude', { account: Two, headroom: null }); h.moveNow('claude');
        await vi.waitFor(() => { expect(linesOf('starts.txt')).toEqual(['one', 'two', 'one']); }, SLOW);
        await vi.waitFor(() => { expect(chat(h, record.id).join('\n')).toContain(`could not start on Second: ${SAID.notHere}`); }, SLOW);
        expect(chat(h, record.id).join('\n')).not.toContain('Running on Second');
        expect([h.probe(record.id)?.running, h.probe(record.id)?.failure]).toEqual([true, null]);
    }, 90_000);

    it('stopped by the person while it starts: that is no failure', async () => {
        quits({ all: 'silent' });
        const h = hostOn(), record = agent();
        h.start(record, join(dir, 'ws'));
        await vi.waitFor(() => { expect(linesOf('starts.txt')).toHaveLength(1); }, SLOW);
        h.stop(record.id, { graceful: false });
        expect(await h.ended(record.id)).toMatchObject({ verified: true });
        await h.settled();
        expect(chat(h, record.id).join('\n')).not.toMatch(/The run failed|quit as it started/);
    }, 60_000);
});

describe('what the driver’s answer to its first request says', () => {
    let dir = '';
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'genie-failed-start-')); });
    afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

    /** A session on a driver this test speaks for, `answer` being that of `initialize`. */
    function spoken() {
        let events: DriverEvents = {}, answer!: (error: Error | null) => void;
        const killed: string[] = [], models = new Promise<unknown>((yes, no) => { answer = (error) => { if (error === null) yes({ models: [] }); else no(error); }; });
        const session = new AgentSession({
            agentId: mintAgentId(), cwd: dir, store: openDurableStore(dir), processTree: noTree,
            driverFactory: (options) => sayingFailedStart(options.events, (e) => { events = e; return { start: () => {}, prompt: () => {}, kill: () => { killed.push('kill'); }, modelState: () => models as never, running: true, cliSessionId: null }; }),
        });
        session.start();
        return { session, killed, events: () => events, answer: async (error: Error | null) => { answer(error); await new Promise((r) => { setImmediate(r); }); } };
    }

    it.each([
        ['none in time', 'the Claude CLI did not answer initialize within 30000 ms', 'did not finish starting in time'],
        ['an error', 'the Claude CLI refused the initialize request', 'answered its start with an error'],
    ])('%s: it is ended, with that as the reason, and what it was given is kept', async (_which, error, words) => {
        const s = spoken();
        s.session.prompt('hello');
        await s.answer(new Error(error));
        expect([s.session.turnState, s.killed.length]).toEqual(['failed', 1]);
        expect(s.session.failure).toContain(words);
        s.events().onTurnEnd!({ stopReason: null, isError: true, raw: 'Claude exited before prompt completion' });
        s.events().onExit!(null, 'SIGTERM');
        await s.session.settled();
        expect(s.session.failure).toContain(words);
        expect(s.session.startFailure).toMatchObject({ cause: 'unknown', words: s.session.failure });
    });

    it('any other error of it says nothing by itself', async () => {
        const s = spoken();
        await s.answer(new Error('driver is not started, or its stdin has closed'));
        expect([s.session.failure, s.killed]).toEqual([null, []]);
    });

    it.each([['once it has answered', true], ['once it has written anything of the conversation', false]])('%s, an end is no failed start', async (_when, answers) => {
        const s = spoken();
        if (answers) await s.answer(null); else s.events().onUpdate!({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hi' } });
        s.events().onStderr!(SAID.tooOld);
        s.events().onExit!(1, null);
        expect([s.session.startFailure, s.session.failure, s.session.turnState]).toEqual([null, null, 'stopped']);
    });
});
