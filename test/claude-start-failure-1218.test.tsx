import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeDriver } from '@particle-academy/prism-acp';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { chatContext } from '../src/core/chat-view.js';
import { claudeStartFailure, refusedStart, shownLine, startProblemWords, type StartFailure } from '../src/core/claude-start-failure.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { LiveSession } from '../src/core/roster.js';
import { AgentSession, type DriverEvents, type SessionDriverFactory } from '../src/core/session.js';
import { openAgentThread, openDurableStore } from '../src/core/thread-store.js';
import { claudeOptionsFor, driverEvents } from '../src/main/session-host.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import type { FeatureData } from '../src/renderer/features.js';
import { fixStart, type StartFixActions } from '../src/renderer/start-fix.js';

/**
 * CLAUDE CODE QUIT AS IT STARTED (Tynn #1218). The chat showed only "Claude exited before permission-hook initialization
 * completed": prism-acp's words for a process that closed before it answered, which name no cause. What Claude Code itself
 * wrote, and how it ended, were kept and never shown.
 *
 * Driven end to end with prism-acp's REAL ClaudeDriver and a stand-in Claude Code that writes a line on stderr and ends. The
 * lines are Claude Code's own, read in its published packages (2.0.10 and 2.1.357).
 */
const DRIVER = 'Claude exited before permission-hook initialization completed';
const SESSION = '11111111-2222-4333-8444-555555555555';
const LINES = {
    'too-old': "error: unknown option '--permission-prompt-tool'",
    'signed-out': 'Not logged in · Please run /login',
    'no-conversation': `No conversation found with session ID: ${SESSION}`,
    settings: 'Error processing settings: Unexpected token } in JSON',
    unknown: 'Error: Invalid MCP configuration:',
} as const;

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const noTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const folder = () => { const d = mkdtempSync(join(tmpdir(), 'genie-start-1218-')); dirs.push(d); return d; };

const errorNotices = async (store: ReturnType<typeof openDurableStore>, id: ReturnType<typeof mintAgentId>) =>
    (await openAgentThread(store, id).messages()).map((r) => r.message as { kind: string; level?: string; message?: string }).filter((m) => m.kind === 'notice' && m.level === 'error').map((m) => m.message).join('\n');

/** A stand-in Claude Code that writes `lines` on stderr and ends with `code` before it answers anything. */
async function quits(lines: readonly string[], code = 1) {
    const dir = folder();
    const script = join(dir, 'claude.cjs');
    writeFileSync(script, `process.stderr.write(${JSON.stringify(lines.map((l) => `${l}\n`).join(''))}, () => process.exit(${code}));\n`);
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'atlas' });
    const driverFactory: SessionDriverFactory = (options) => new ClaudeDriver({ ...claudeOptionsFor(record, dir, null), binary: process.execPath, binaryArgs: [script] }, driverEvents(options.events));
    const store = openDurableStore(dir);
    const session = new AgentSession({ agentId: record.id, cwd: dir, store, driverFactory, processTree: noTree });
    session.start();
    session.prompt('hello');
    await vi.waitFor(() => { expect(session.exit).not.toBeNull(); }, { timeout: 20_000, interval: 50 });
    await session.settled();
    return { session, notices: await errorNotices(store, record.id) };
}

/** A session on a driver this test speaks for. */
function spoken() {
    const dir = folder();
    let events: DriverEvents = {};
    const driverFactory: SessionDriverFactory = (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } }; };
    const session = new AgentSession({ agentId: mintAgentId(), cwd: dir, store: openDurableStore(dir), driverFactory, processTree: noTree });
    session.start();
    return { session, events };
}

describe('a Claude Code that quits as it starts', () => {
    for (const cause of ['too-old', 'signed-out', 'no-conversation', 'settings', 'unknown'] as const) {
        it(`${cause}: the session has the cause, Claude Code's own line and the exit code, never the driver's words`, async () => {
            const { session, notices } = await quits([LINES[cause]]);
            expect(session.turnState).toBe('failed');
            expect(session.startFailure).toMatchObject({ cause, said: [LINES[cause]], ended: 'exit code 1' });
            expect(session.failure).toBe(session.startFailure!.words);
            expect(session.failure).not.toContain(DRIVER);
            expect(notices).toContain(LINES[cause]);
            expect(notices).not.toContain(DRIVER);
            // Only a signed-out agent is one Genie brings back after a sign-in.
            expect(session.signedOut).toBe(cause === 'signed-out');
        }, 30_000);
    }

    it('nothing on stderr: says it gave no reason, and the exit code', async () => {
        const { session } = await quits([], 3);
        expect(session.startFailure).toEqual({ cause: 'unknown', words: 'Claude Code quit as it started and gave no reason.', said: [], ended: 'exit code 3' });
    }, 30_000);

    it('a secret an error quotes reaches neither the card, the process log nor the ledger', async () => {
        const secret = ['sk', 'ant', 'fake1218fake1218'].join('-');
        const { session, notices } = await quits([LINES.unknown, `mcpServers.docs.headers: Authorization: Bearer ${secret}`]);
        expect(session.startFailure!.said).toHaveLength(2);
        for (const shown of [session.startFailure!.said.join('\n'), session.recentStderr.join('\n'), notices]) {
            expect(shown).toContain('mcpServers.docs.headers');
            expect(shown).not.toContain('fake1218');
        }
    }, 30_000);
});

describe('what stays as it was', () => {
    it('another provider that ends at its start keeps its own words', () => {
        const { session, events } = spoken();
        events.onStderr?.(LINES['signed-out']);
        events.onProtocolError?.('failed to spawn Codex (Error)');
        events.onExit?.(1, null);
        expect(session.failure).toBe('failed to spawn Codex (Error)');
        expect(session.startFailure).toBeNull();
        expect(session.signedOut).toBe(false);
    });

    it('a Claude Code that fails later keeps its own words, whatever it wrote before', () => {
        const { session, events } = spoken();
        events.onStderr?.(LINES['no-conversation']);
        events.onTurnEnd?.({ stopReason: null, isError: true, raw: 'error_during_execution' } as never);
        events.onExit?.(1, null);
        expect(session.failure).toBe('error_during_execution');
        expect(session.startFailure).toBeNull();
    });

    it('stopped by the person while it starts: no failure and no card', async () => {
        const { session, events } = spoken();
        const stopped = session.stop('SIGTERM', { graceMs: 50 });
        events.onProtocolError?.(DRIVER);
        events.onExit?.(null, 'SIGTERM');
        await stopped;
        expect(session.failure).toBeNull();
        expect(session.startFailure).toBeNull();
        expect(session.turnState).toBe('stopped');
    });
});

describe('the words', () => {
    it('the driver\'s two sentences for it are replaced at once; every other problem is kept', () => {
        for (const said of [DRIVER, 'Claude exited before restricted initialization completed']) expect(startProblemWords(said)).toBe('Claude Code quit as it started.');
        expect(startProblemWords('overloaded')).toBe('overloaded');
    });

    it('a refused settings file: says so, and never asks the person to edit a file', () => {
        expect(claudeStartFailure('Claude Code quit as it started.', 1, null, [LINES.settings])?.words).toBe('Claude Code refused a settings file, so it did not start.');
    });

    it('a version Genie refused has the Update button, and no exit code: Genie ended it', () => {
        expect(refusedStart({ code: 'unsupported_version', noToolRan: true, requiredVersion: '2.1.310', reportedVersion: '2.1.200' }, 'raw')).toEqual({ cause: 'too-old', words: 'Genie needs version 2.1.310 or later of Claude Code and found 2.1.200, so the agent did not start.', said: [], ended: null });
    });

    it('the line that says it is not pushed out by a crash\'s stack', () => {
        const failure = claudeStartFailure('Claude Code quit as it started.', null, 'SIGABRT', ['TypeError: x is not a function', ...Array.from({ length: 20 }, (_, i) => `    at f${i} (/$bunfs/root/cli.js:1:${i})`)]);
        expect(failure).toMatchObject({ said: ['TypeError: x is not a function'], ended: 'ended by SIGABRT' });
    });

    it('takes out every kind of secret, and keeps the words, the paths and the conversation\'s id', () => {
        const run = 'fake1218FAKE';
        const secrets = [
            `Authorization: Basic ${run}Zm9v`, `x-api-key: ${run}`, `"token": "${run} more"`, `ANTHROPIC_AUTH_TOKEN=${run}`, `password='${run}'`,
            `https://someone:${run}@proxy.example:8080`, `https://api.example/mcp?access_token=${run}&x=1`, ['ghp', `${run}${run}`].join('_'),
            ['eyJhbGciOi', run, run].join('.'), `${run}${run}${run}${run}`, 'ab12'.repeat(10),
        ];
        for (const line of secrets) {
            expect(shownLine(line), line).toContain('[hidden]');
            expect(shownLine(line), line).not.toMatch(/fake1218|ab12ab12/);
        }
        for (const line of [LINES['no-conversation'], LINES['too-old'], 'Error: Settings file not found: /home/dev/orbit/.claude/settings.json']) expect(shownLine(line)).toBe(line);
        expect(shownLine('\u001b[31mred\u001b[0m\u202e text')).toBe('red text');
        expect(shownLine('x y '.repeat(200)).length).toBeLessThanOrEqual(300);
    });
});

const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const };
const failureOf = (cause: StartFailure['cause']): StartFailure => ({ cause, words: `Words of ${cause}.`, said: [LINES[cause]], ended: 'exit code 1' });
const live = (start: StartFailure | undefined, more: object = {}): LiveSession => ({
    failure: { reason: start?.words ?? 'the provider broke', fixes: ['Restart'], ...(start ? { start } : {}) }, pendingApproval: null, running: false, turnState: 'failed', plan: null, contextUsed: null, contextSize: null, startedAt: 1, ...more,
} as unknown as LiveSession);
const chatOf = (session: LiveSession, may = true) => {
    const thread: ChatThread = { agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: chatContext({ agent, session, rows: [] }), messages: [] };
    return renderToStaticMarkup(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} {...(may ? { onFixStart: () => Promise.resolve({ ok: true as const }) } : {})} />).replace(/&#x27;/g, "'");
};
const viewOf = (session: LiveSession) => renderToStaticMarkup(
    <AgentView agent={{ ...agent, cwd: '/w/orbit', instructions: null }} session={session} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={0} cost={null} onNavigate={() => {}} onSelect={() => {}} onStart={() => {}} onStop={() => {}} onTakeOver={() => {}} now={() => 2_000}
        ops={{ mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null } as unknown as AgentOpsProps} onFixStart={() => Promise.resolve({ ok: true })} />,
).replace(/&#x27;/g, "'");
const buttons = (html: string) => [...html.matchAll(/data-start-fix="([^"]*)"/g)].map((m) => m[1]);

describe('the card, in the chat and in the Agent view', () => {
    for (const [cause, fix, label] of [['too-old', 'update', 'Update Claude Code'], ['signed-out', 'sign-in', 'Sign in again'], ['no-conversation', 'new-conversation', 'Start a new conversation'], ['settings', 'retry', 'Try again'], ['unknown', 'retry', 'Try again']] as const) {
        it(`${cause}: the sentence, Claude Code's line, the exit code and the one button "${label}"`, () => {
            const session = live(failureOf(cause), { signedOut: cause === 'signed-out' });
            for (const html of [chatOf(session), viewOf(session)]) {
                expect(html).toContain(`data-start-failure="${cause}"`);
                const card = html.slice(html.indexOf('data-start-failure='));
                expect(card).toContain(`Words of ${cause}.`);
                expect(card).toContain(LINES[cause]);
                expect(card).toContain('exit code 1');
                expect(buttons(html)).toEqual([fix]);
                expect(card).toContain(label);
            }
        });
    }

    it('a window that may not act shows the reason without a button', () => {
        const html = chatOf(live(failureOf('unknown')), false);
        expect(html).toContain('data-start-failure="unknown"');
        expect(buttons(html)).toEqual([]);
    });

    it('control: any other failure keeps its line, with no card', () => {
        for (const html of [chatOf(live(undefined)), viewOf(live(undefined))]) {
            expect(html).toContain('the provider broke');
            expect(html).not.toContain('data-start-failure');
        }
    });

    it('is wired from the host to both, with who can press it where this window may not', () => {
        const read = (p: string) => readFileSync(join(import.meta.dirname, '..', p), 'utf8');
        expect(read('src/main/session-host.ts')).toContain('start: session.startFailure');
        expect(read('src/renderer/App.tsx')).toMatch(/onFixStart=\{\(agentId, fix\) => fixStart\(agentId, fix, \{/);
        expect(read('src/renderer/Shell.tsx').match(/onFixStart=\{onFixStart\} programAtWork=\{features\.toolchain\?\.updating\?\.tool\} startInstead=\{startInstead\((?:agentDetail|chatSession)\b/g)).toHaveLength(2);
    });
});

describe('what its button does', () => {
    const actions = (refusals: readonly object[] = []) => {
        const did: string[] = [];
        const a: StartFixActions = {
            restart: async (id) => { did.push(`restart ${id}`); return { ok: true }; },
            fresh: async (id) => { did.push(`fresh ${id}`); return { ok: true }; },
            signIn: async (id) => { did.push(`sign in ${id}`); return { ok: false, reason: 'No login here.' }; },
            repair: async (id) => { did.push(`repair ${id}`); return { ok: true, done: true, put: null }; },
            switchOff: async (id) => { did.push(`switch off ${id}`); return { ok: true, done: true, off: [] }; },
            act: async (action) => { did.push(JSON.stringify(action)); return { toolchain: { refusals } } as unknown as FeatureData; },
        };
        return { did, a };
    };

    it('Try again restarts it; a new conversation starts fresh; Sign in opens the login, and a refusal is said', async () => {
        const { did, a } = actions();
        expect(await fixStart('a1', 'retry', a)).toEqual({ ok: true });
        expect(await fixStart('a1', 'new-conversation', a)).toEqual({ ok: true });
        expect(await fixStart('a1', 'sign-in', a)).toEqual({ ok: false, reason: 'No login here.' });
        expect(did).toEqual(['restart a1', 'fresh a1', 'sign in a1']);
    });

    it('Update Claude Code updates it, then starts the agent; a refused update starts nothing', async () => {
        const done = actions();
        expect(await fixStart('a1', 'update', done.a)).toEqual({ ok: true });
        expect(done.did).toEqual(['{"kind":"toolchain.update","tool":"claude-code"}', 'restart a1']);
        const refused = actions([{ tool: 'claude-code', reason: 'The download failed.' }]);
        expect(await fixStart('a1', 'update', refused.a)).toEqual({ ok: false, reason: 'The download failed.' });
        expect(refused.did).toHaveLength(1);
    });
});
