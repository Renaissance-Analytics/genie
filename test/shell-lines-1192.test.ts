import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId, type AgentPermissions, type AgentRecord } from '../src/core/identity.js';
import { memoryPair } from '../src/core/line-transport.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, PermissionOutcomeLike, PermissionRequestLike } from '../src/core/session.js';
import { BLOCK_FAILED, META_INPUT_TOO_LONG, RUN_FAILED, SETTING_CUT, SETTING_RESTARTED, SETTING_UNSURE, SETTING_UNSURE_NO, ShellLinesGate, tooLongOf, tooLongWords, toolSettingOf, type ShellLines, type ToolSetting } from '../src/core/shell-lines.js';
import { AgentStoresService } from '../src/main/agent-stores-host.js';
import { openAgentStores } from '../src/main/agent-stores-open.js';
import { HostRegistryStore } from '../src/main/agent-stores-replica.js';
import { ApprovalQueue } from '../src/main/approval-queue.js';
import { deferredDriverFactory } from '../src/main/deferred-driver.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { Registry } from '../src/main/registry.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { Store } from '../src/main/store.js';
import { followToolSetting, withToolSetting } from '../src/main/tool-setting.js';
import { rmHomeSync } from './helpers/mail.js';

/**
 * TYNN #1192, THE TOOL SETTING ON A RUNNING SESSION. The driver has a mode for a file's own shell lines, `run` or `block`.
 * It starts with the one the setting asks for. A stricter one is in force before the next call is answered; `run` comes once no
 * question is open.
 * The driver here is a stand-in for the prism-acp version that has it.
 */
const all: ToolSetting = { answer: 'allow' }, ask: ToolSetting = { answer: 'ask' }, edits: ToolSetting = { answer: 'deny' };
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('the mode a setting asks for', () => {
    it('is `run` for all tools and no setting, in a workspace that is trusted; `block` for every other', () => {
        const mode = (permissions: AgentPermissions | undefined, untrusted = false) => new ShellLinesGate({ setting: () => toolSettingOf(permissions, untrusted) }).launch();
        expect([mode('all'), mode(undefined)]).toEqual(['run', 'run']);
        expect([mode('ask'), mode('edits'), mode('all', true), mode('ask', true), mode('edits', true), mode(undefined, true)]).toEqual(Array(6).fill('block'));
        // A run launched in a workspace that was not trusted never gets another.
        expect(new ShellLinesGate({ setting: () => all }).launch('block')).toBe('block');
    });

    it('a run that asks nothing has `run`, whatever the setting is by then: under a stricter one it is not taken to block, and gets no work', async () => {
        let setting = ask;
        const asked: ShellLines[] = [], gate = new ShellLinesGate({ setting: () => setting });
        gate.attach(async (mode) => { asked.push(mode); });
        expect(gate.launch('bare')).toBe('run');
        gate.up();
        expect([gate.blocks, gate.unsure, gate.takesWork(), (await gate.ready()).sure, asked]).toEqual([false, true, false, false, []]);
        setting = all;
        expect([gate.unsure, gate.takesWork()]).toEqual([false, true]);
    });
});

/** What the driver rejects with, by its code. */
const refusal = (code?: string) => Object.assign(new Error('words that say nothing'), code === undefined ? {} : { code });

describe('a change on a running session', () => {
    const gateOf = (first: ToolSetting, change: (mode: ShellLines) => Promise<void>, limitMs?: number) => {
        const state = { setting: first, changed: 0, failed: [] as Array<[ShellLines, boolean]> }, asked: ShellLines[] = [];
        const gate = new ShellLinesGate({ setting: () => state.setting, onChanged: () => { state.changed++; }, onFailed: (mode, ended) => { state.failed.push([mode, ended]); }, ...(limitMs === undefined ? {} : { limitMs }) });
        gate.attach((mode) => { asked.push(mode); return change(mode); });
        gate.launch();
        gate.up();
        return { gate, state, asked };
    };

    it('to `block`: at once, also with a question open; each call waits for it, and so does work', async () => {
        let confirm = (): void => {};
        const { gate, state, asked } = gateOf(all, () => new Promise((r) => { confirm = r; }));
        expect(await gate.ready()).toEqual({ ...all, mode: 'run', sure: true });
        const answered = gate.asked();
        state.setting = ask;
        // Also when nobody has said yet that the setting changed.
        let judged = 0;
        const waiting = [gate.ready(), gate.ready()].map((p) => p.then((now) => { judged++; return now; }));
        expect([gate.unsure, gate.takesWork(), asked]).toEqual([true, false, ['block']]);
        await tick(20);
        expect(judged).toBe(0);
        confirm();
        expect(await Promise.all(waiting)).toEqual(Array(2).fill({ ...ask, mode: 'block', sure: true }));
        expect([gate.takesWork(), state.changed, state.failed, gate.restart]).toEqual([true, 1, [], null]);
        // The same mode for another setting: nothing to change.
        state.setting = edits;
        expect(await gate.ready()).toEqual({ ...edits, mode: 'block', sure: true });
        expect(asked).toEqual(['block']);
        answered();
    });

    it('to `run`: once each open question is answered; meanwhile a call is judged at once, by the stricter mode', async () => {
        const { gate, state, asked } = gateOf(ask, async () => {});
        const first = gate.asked(), second = gate.asked();
        state.setting = all;
        gate.sync();
        first(); first();
        expect(asked).toEqual([]);
        expect(await gate.ready()).toEqual({ ...all, mode: 'run', sure: true });
        // It is safe as it is, so work goes in.
        expect(gate.takesWork()).toBe(true);
        second();
        await tick();
        expect(asked).toEqual(['run']);
        expect(gate.now()).toMatchObject({ mode: 'run' });
    });

    it('a `block` replaces a `run` that is under way, and what becomes of that one is nobody’s concern', async () => {
        let replaced = (_: Error): void => {};
        const { gate, state, asked } = gateOf(ask, (mode) => (mode === 'run' ? new Promise((_, no) => { replaced = no; }) : Promise.resolve()));
        state.setting = all;
        gate.sync();
        state.setting = ask;
        expect(gate.unsure).toBe(true);
        const now = gate.ready();
        expect(asked).toEqual(['run', 'block']);
        replaced(refusal('shell_lines_unavailable'));
        expect(await now).toEqual({ ...ask, mode: 'block', sure: true });
        await tick();
        expect([state.failed, gate.restart, gate.takesWork()]).toEqual([[], null, true]);
    });

    it('one made while a `block` is under way comes after it', async () => {
        const confirm: Array<() => void> = [];
        const { gate, state, asked } = gateOf(all, () => new Promise((r) => { confirm.push(r); }));
        state.setting = ask;
        gate.sync();
        state.setting = all;
        gate.sync();
        expect(asked).toEqual(['block']);
        confirm[0]!();
        await tick();
        expect(asked).toEqual(['block', 'run']);
        confirm[1]!();
        await tick();
        expect(gate.now()).toMatchObject({ mode: 'run', sure: true });
    });

    it('a `block` that failed, whatever the reason: no yes by itself and no work until the next start, and told once', async () => {
        const ways: Array<[string, (mode: ShellLines) => Promise<void>, boolean]> = [
            ['refused', () => Promise.reject(refusal('shell_lines_refused')), true],
            ['no answer', () => Promise.reject(refusal('shell_lines_no_answer')), true],
            ['unavailable', () => Promise.reject(refusal('shell_lines_unavailable')), false],
            ['no code', () => Promise.reject(refusal()), false],
            ['a question open, which is not for `block`', () => Promise.reject(refusal('shell_lines_question_open')), false],
            ['thrown', () => { throw refusal('shell_lines_refused'); }, true],
            ['late', () => new Promise(() => {}), false],
        ];
        for (const [name, change, ended] of ways) {
            const { gate, state, asked } = gateOf(all, change, 20);
            state.setting = ask;
            expect(await gate.ready(), name).toEqual({ ...ask, mode: 'block', sure: false });
            expect(await gate.ready(), name).toMatchObject({ sure: false });
            expect([gate.unsure, gate.takesWork(), state.failed, state.changed, gate.restart, asked], name).toEqual([true, false, [['block', ended]], 0, { mode: 'block', ended }, ['block']]);
            // All tools again: nothing has to be blocked, so nothing is unsure; it still starts again.
            state.setting = all;
            expect(await gate.ready(), name).toMatchObject({ mode: 'run', sure: true });
            expect(gate.takesWork(), name).toBe(false);
        }
    });

    it('a `run` that failed leaves the stricter mode, which is safe: work goes on, and the next `block` is still made sure of', async () => {
        for (const [code, ended] of [['shell_lines_refused', false], ['shell_lines_no_answer', true], ['shell_lines_unavailable', false], [undefined, false]] as const) {
            const { gate, state, asked } = gateOf(ask, (mode) => (mode === 'run' ? Promise.reject(refusal(code)) : Promise.resolve()));
            state.setting = all;
            gate.sync();
            await tick();
            expect([state.failed, gate.restart, gate.unsure, gate.takesWork()], code).toEqual([[['run', ended]], { mode: 'run', ended }, false, true]);
            expect(gate.now(), code).toMatchObject({ sure: true });
            gate.sync();
            expect(asked, code).toEqual(['run']);
            state.setting = ask;
            expect(await gate.ready(), code).toMatchObject({ mode: 'block', sure: true });
            // Refused, it is known to have `block`; else it is asked for again.
            expect(asked, code).toEqual(code === 'shell_lines_refused' ? ['run'] : ['run', 'block']);
        }
    });

    it('`shell_lines_question_open` is no failure: tried again after the answer, or a little later when no question is known', async () => {
        for (const known of [true, false]) {
            let open = true;
            const { gate, state, asked } = gateOf(ask, () => (open ? Promise.reject(refusal('shell_lines_question_open')) : Promise.resolve()));
            state.setting = all;
            gate.sync();
            const answered = known ? gate.asked() : () => {};
            await tick();
            expect([asked, state.failed, gate.restart, gate.takesWork(), gate.blocks]).toEqual([['run'], [], null, true, true]);
            open = false;
            answered();
            await vi.waitFor(() => { expect([asked, gate.blocks]).toEqual([['run', 'run'], false]); }, { timeout: 3_000 });
            expect([asked, state.failed]).toEqual([['run', 'run'], []]);
        }
    });

    it('while the agent starts, it waits for the start; a driver that was never given a mode has none to change', async () => {
        const { gate, state, asked } = (() => {
            const kept = { setting: all }, list: ShellLines[] = [], g = new ShellLinesGate({ setting: () => kept.setting });
            g.attach(async (mode) => { list.push(mode); });
            g.launch();
            return { gate: g, state: kept, asked: list };
        })();
        state.setting = ask;
        gate.sync();
        expect(asked).toEqual([]);
        gate.up();
        expect(asked).toEqual(['block']);
        const bare = new ShellLinesGate({ setting: () => ask });
        expect([await bare.ready(), bare.takesWork()]).toEqual([{ ...ask, mode: 'block', sure: true }, true]);
    });
});

const request = (title: string, rawInput: unknown): PermissionRequestLike => ({ toolCall: { toolCallId: 'c1', title, rawInput }, options: [{ optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' }] });
const yes = { outcome: 'selected' as const, optionId: 'allow_once' }, no = { outcome: 'selected' as const, optionId: 'reject_once' };
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
const folder = () => { const d = mkdtempSync(join(tmpdir(), 'genie-1192-lines-')); dirs.push(d); return d; };
const placesIn = (cwd: string) => ({ cwd, configDir: join(cwd, 'account'), home: join(cwd, 'person'), root: join(cwd, 'data'), managedDir: join(cwd, 'managed'), since: Date.now() });

describe('a call that comes while the setting changes', () => {
    function calls(first: ToolSetting, change: (mode: ShellLines) => Promise<void>, decide: (r: PermissionRequestLike) => Promise<PermissionOutcomeLike>) {
        const state = { setting: first }, dir = folder(), asked: string[] = [], skillFile = join(dir, '.claude', 'skills', 'status', 'SKILL.md');
        mkdirSync(join(skillFile, '..'), { recursive: true });
        writeFileSync(skillFile, '!`git status`');
        const gate = new ShellLinesGate({ setting: () => state.setting });
        gate.attach(change);
        gate.launch();
        gate.up();
        const events: DriverEvents = withToolSetting({ onRequestPermission: (r) => { asked.push(String(r.toolCall['title'])); return decide(r); } }, { ...placesIn(dir), since: Date.now() + 60_000 }, gate);
        return { state, asked, dir, gate, call: (title: string, input: unknown) => events.onRequestPermission!(request(title, input)) };
    }

    it('is judged by the new one, also when the answer was a yes from the one before', async () => {
        const c = calls(all, async () => {}, async () => {
            if (c.state.setting === all) { c.state.setting = edits; return yes; }
            return no;
        });
        expect(await c.call('Bash: git push', { command: 'git push' })).toEqual(no);
        expect(c.asked).toEqual(['Bash: git push', 'Bash: git push']);
        // Looser meanwhile: the answer stands.
        const d = calls(ask, async () => {}, async () => { d.state.setting = all; return yes; });
        expect(await d.call('Bash: git push', { command: 'git push' })).toEqual(yes);
        expect(d.asked).toHaveLength(1);
    });

    it('a stricter setting is in force before a call is answered, also while another question is open', async () => {
        const changed: ShellLines[] = [];
        let confirm = (): void => {};
        const c = calls(all, (mode) => { changed.push(mode); return new Promise((r) => { confirm = r; }); }, () => new Promise(() => {})), path = join(c.dir, 'src', 'a.ts');
        void c.call('Bash: ls', { command: 'ls' });
        await tick();
        c.state.setting = edits;
        let answered = false;
        const write = c.call('Write', { file_path: path }).then((o) => { answered = true; return o; });
        await tick(20);
        expect([changed, answered]).toEqual([['block'], false]);
        confirm();
        expect(await write).toEqual(yes);
        expect(c.asked).toEqual(['Bash: ls']);
    });

    it('a skill with shell lines goes at once only where the session is known to block them; after a change that failed it is asked about with them', async () => {
        const blocked = calls(ask, async () => {}, async () => no);
        expect(await blocked.call('Skill', { skill: 'status' })).toEqual(yes);
        expect(blocked.asked).toEqual([]);
        const failed = calls(all, () => Promise.reject(refusal('shell_lines_unavailable')), async () => no);
        failed.state.setting = ask;
        for (let i = 0; i < 2; i++) expect(await failed.call('Skill', { skill: 'status' })).toEqual(no);
        expect(failed.asked).toEqual(Array(2).fill('Skill status: git status'));
    });

    it('gets no yes by itself once a `block` has failed: asked about, or refused with when to try again', async () => {
        for (const code of ['shell_lines_refused', 'shell_lines_no_answer', 'shell_lines_unavailable', undefined]) {
            const c = calls(all, () => Promise.reject(refusal(code)), async () => yes), path = join(c.dir, 'src', 'a.ts');
            expect(await c.call('Write', { file_path: path }), code).toEqual(yes);
            expect(c.asked, code).toEqual([]);
            c.state.setting = ask;
            await c.call('Write', { file_path: path });
            await c.call('ScheduleWakeup', { prompt: 'look at the build' });
            expect(c.asked, code).toEqual([`Write ${path}: ${SETTING_UNSURE}`, `ScheduleWakeup: ${SETTING_UNSURE}`]);
            c.state.setting = edits;
            expect(await c.call('Write', { file_path: path }), code).toEqual({ ...no, reason: SETTING_UNSURE_NO });
            expect(c.asked, code).toHaveLength(2);
        }
    });
});

/** A driver with the mode, for the host: what it was launched with, and what it was changed to. */
interface Fake { readonly launched: ShellLines; readonly changed: ShellLines[]; readonly events: DriverEvents; readonly prompts: unknown[]; readonly resumed: string | undefined }
const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

describe('a Claude agent whose tool setting changes while it runs', () => {
    let runs: Fake[], record: AgentRecord, host: SessionHost, change: ((mode: ShellLines) => Promise<void>) | undefined, untrusted: boolean, dir: string;
    const driverFor: DriverFor = () => (options) => {
        const fake: Fake = { launched: options.shellLines!.launch(), changed: [], events: options.events, prompts: [], resumed: options.resumeSessionId };
        runs.push(fake);
        return {
            start: () => {}, prompt: (content: unknown) => { fake.prompts.push(content); }, kill: () => { options.events.onExit?.(0, null); }, cliSessionId: null,
            ...(change ? { setShellLines: (mode: ShellLines) => { fake.changed.push(mode); return change!(mode); } } : {}),
        };
    };
    const set = (permissions: AgentPermissions) => { record = { ...record, permissions }; host.toolSettingChanged(record.id); };
    const start = async (permissions: AgentPermissions) => {
        record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' }), permissions, threadId: '11111111-2222-4333-8444-555555555555' };
        expect(host.start(record, dir)).toEqual({ ok: true });
        await tick();
    };
    const notices = () => host.rowsFor(record.id).map((r) => r.event).flatMap((e) => (e.kind === 'notice' ? [e.message] : []));
    beforeEach(() => {
        runs = []; change = async () => {}; untrusted = false; dir = folder();
        host = new SessionHost({ userData: dir, driverFor, processTree: noProcessTree, currentRecord: () => record, untrustedNow: () => untrusted });
    });
    afterEach(async () => { vi.useRealTimers(); host.stopAll(); await host.settled(); });

    it('starts with the mode of its setting, and each change reaches the same session; nothing starts again', async () => {
        await start('all');
        for (const p of ['ask', 'edits', 'all'] as const) { set(p); await tick(); }
        expect(runs.map((r) => [r.launched, r.changed])).toEqual([['run', ['block', 'run']]]);
        await start('edits');
        expect(runs[1]!.launched).toBe('block');
        expect(notices()).not.toContain(BLOCK_FAILED);
    });

    it('a message waits until the change is confirmed, and goes then', async () => {
        let confirm = (): void => {};
        change = () => new Promise((r) => { confirm = r; });
        await start('all');
        set('ask');
        expect(host.promptWith(record.id, 'look at the build', [], 'you')).toEqual({ ok: true });
        await tick();
        expect(runs[0]!.prompts).toEqual([]);
        confirm();
        await tick(20);
        expect(runs[0]!.prompts).toHaveLength(1);
    });

    /** Its turn is under way. */
    const busy = () => { host.prompt(record.id, 'first', 'you'); runs[0]!.events.onUpdate!({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'on it' } }); };

    it.each([['is not there', undefined], ['fails with the session still running', () => Promise.reject(refusal('shell_lines_unavailable'))]] as const)('a change to a stricter setting that %s: the agent starts again once it is quiet, on the same conversation, and gets what waited', async (_, fails) => {
        change = fails;
        await start('all');
        busy();
        set('ask');
        await tick(20);
        expect(notices().filter((n) => n === BLOCK_FAILED)).toHaveLength(1);
        host.prompt(record.id, 'second', 'you');
        await tick(20);
        // Not in the middle of its turn, and the message is not lost on the old run.
        expect([runs.length, runs[0]!.prompts.length]).toEqual([1, 1]);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
        runs[0]!.events.onTurnEnd!({ stopReason: 'end_turn', isError: false, raw: null });
        // Past Cooling, in which the CLI can still open a turn of its own.
        await vi.advanceTimersByTimeAsync(20_000);
        await vi.waitFor(() => { expect(runs).toHaveLength(2); expect(runs[1]!.prompts).toHaveLength(1); });
        expect(runs[1]).toMatchObject({ launched: 'block', resumed: record.threadId });
        expect(JSON.stringify(runs[1]!.prompts)).toContain('second');
        expect(JSON.stringify(runs[1]!.prompts)).not.toContain(SETTING_CUT);
    });

    it.each(['goes on by itself once it is over', 'comes back after an update that begins meanwhile'])('the driver ended the session over it while a start has to wait: it says so, and %s', async (how) => {
        const HELD = 'Claude Code is being updated; the agent starts once that is done.';
        let wait: string | null = HELD;
        host = new SessionHost({ userData: dir, driverFor, processTree: noProcessTree, currentRecord: () => record, untrustedNow: () => untrusted, launchHeld: () => wait });
        change = () => { runs[0]!.events.onExit!(null, 'SIGKILL'); return Promise.reject(refusal('shell_lines_refused')); };
        wait = null; await start('all'); busy(); wait = HELD;
        set('ask');
        await vi.waitFor(() => { expect(host.refusals.get(record.id)).toBe(HELD); }, { timeout: 10_000 });
        await tick(100);
        expect([runs.length, host.startHeld(record.id)]).toEqual([1, true]);
        if (how.startsWith('comes back')) {
            const returns: unknown[] = [];
            host.setReturns((...said) => { returns.push(said); });
            host.holdForShutdown();
            expect([returns, host.endedForShutdown(record.id), host.startHeld(record.id)]).toEqual([[[record.id, true, true]], true, false]);
            return;
        }
        wait = null; host.launchUnblocked();
        await vi.waitFor(() => { expect(runs).toHaveLength(2); expect(JSON.stringify(runs[1]!.prompts)).toContain(SETTING_CUT); }, { timeout: 10_000 });
        await tick(50);
        expect([runs.length, notices().filter((n) => n === SETTING_RESTARTED).length, JSON.stringify(runs[1]!.prompts).split(SETTING_CUT).length - 1]).toEqual([2, 1, 1]);
    });

    it.each(['shell_lines_refused', 'shell_lines_no_answer'].flatMap((code) => [[code, 'before'], [code, 'after']]))('the driver ended the session over it (%s, the exit %s the answer): started again at once, and told that its turn was cut', async (code, when) => {
        change = () => {
            const end = () => { runs[0]!.events.onExit!(null, 'SIGKILL'); };
            if (when === 'before') end(); else setTimeout(end, 30);
            return Promise.reject(refusal(code));
        };
        await start('all');
        busy();
        set('ask');
        await vi.waitFor(() => { expect(runs).toHaveLength(2); expect(JSON.stringify(runs[1]!.prompts)).toContain(SETTING_CUT); }, { timeout: 10_000 });
        expect(runs[1]).toMatchObject({ launched: 'block', resumed: record.threadId });
        expect(notices()).toContain(SETTING_RESTARTED);
        expect(host.rowsFor(record.id).filter(({ event: e }) => e.kind === 'notice' && e.message === SETTING_RESTARTED && e.chat === true)).toHaveLength(1);
        await tick(50);
        expect(runs).toHaveLength(2);
    });

    it('a Restart by the person while the new run is still being given what waited starts the agent', async () => {
        change = undefined;
        await start('all');
        let given = (): void => {};
        vi.spyOn(host, 'deliverOwed').mockImplementationOnce(() => new Promise((r) => { given = () => { r(0); }; }));
        set('ask');
        await vi.waitFor(() => { expect([runs.length, vi.mocked(host.deliverOwed).mock.calls.length]).toEqual([2, 1]); });
        host.stop(record.id, { graceful: false });
        await host.ended(record.id);
        expect(host.start(record, dir)).toEqual({ ok: true });
        await tick();
        expect(runs).toHaveLength(3);
        given();
    });

    it('a session that was over for another reason is not started again', async () => {
        change = () => Promise.reject(refusal('shell_lines_unavailable'));
        await start('all');
        runs[0]!.events.onExit!(1, null);
        set('ask');
        await tick(50);
        expect(runs).toHaveLength(1);
    });

    it('all tools refused while it runs: it is safe as it is, so it works on, says so, and starts again only when it is quiet', async () => {
        change = () => Promise.reject(refusal('shell_lines_refused'));
        await start('ask');
        busy();
        set('all');
        await tick(20);
        expect(notices().filter((n) => n === RUN_FAILED)).toHaveLength(1);
        host.prompt(record.id, 'second', 'you');
        await tick(20);
        expect([runs.length, runs[0]!.prompts.length]).toEqual([1, 2]);
        expect(await runs[0]!.events.onRequestPermission!(request('Bash: ls', { command: 'ls' }))).toEqual(yes);
    });

    it('all tools while a question is undecided: nothing starts again and nothing is said; the session changes after the answer', async () => {
        let open = true;
        change = () => (open ? Promise.reject(refusal('shell_lines_question_open')) : Promise.resolve());
        await start('ask');
        set('all');
        await tick(20);
        expect(runs[0]!.changed).toEqual(['run']);
        open = false;
        await vi.waitFor(() => { expect(runs[0]!.changed).toEqual(['run', 'run']); }, { timeout: 3_000 });
        await tick(50);
        expect(runs).toHaveLength(1);
        for (const words of [BLOCK_FAILED, RUN_FAILED, SETTING_RESTARTED]) expect(notices()).not.toContain(words);
    });

    it('until then an Autonomous agent’s calls are asked about too', async () => {
        change = () => Promise.reject(new Error('no'));
        await start('all');
        record = { ...record, autoApprove: true };
        host.prompt(record.id, 'first', 'you');
        runs[0]!.events.onUpdate!({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'on it' } });
        expect(await runs[0]!.events.onRequestPermission!(request('Bash: ls', { command: 'ls' }))).toEqual(yes);
        set('ask');
        await tick(20);
        const parked = runs[0]!.events.onRequestPermission!(request('Bash: ls', { command: 'ls' }));
        expect(host.probe(record.id)?.pendingApproval).toMatchObject({ question: 'Bash: ls' });
        // Not settled with a yes by itself either; the person can.
        expect(host.settleParked(record.id, 'allow')).toBe(false);
        host.answerApproval(record.id, 'allow_once');
        expect(await parked).toEqual(yes);
    });

    it('a /name the person types is sent, whatever the setting', async () => {
        const file = join(dir, '.claude', 'skills', 'status', 'SKILL.md');
        mkdirSync(join(file, '..'), { recursive: true });
        writeFileSync(file, '!`git status`');
        const server = new SessionEngineServer({ token: 'a'.repeat(64), build: 'test' });
        // As genie-host makes it: the window's messages come in over the engine's line.
        host = new SessionHost({ ...server.hostOptions(), userData: dir, processTree: noProcessTree, currentRecord: () => record, untrustedNow: () => untrusted,
            driverFor: (...of) => (options) => { const events = withToolSetting(options.events, placesIn(dir), options.shellLines!); return driverFor(...of)!({ ...options, events }); } });
        server.attach(host);
        const [hostSide, windowSide] = memoryPair(), client = new SessionEngineClient();
        server.accept(hostSide);
        await client.connect(windowSide, 'a'.repeat(64));
        for (const [i, setting] of (['ask', 'edits', 'all'] as const).entries()) {
            await start(setting);
            expect(await client.promptWith(record.id, '/status now', []), setting).toEqual({ ok: true });
            await vi.waitFor(() => { expect(JSON.stringify(runs[i]?.prompts), setting).toContain('/status now'); });
        }
    });

    it('an Autonomous agent on "ask" has `block`, and its ordinary commands still go through unasked', async () => {
        record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' }), permissions: 'ask', autoApprove: true };
        expect(host.start(record, dir)).toEqual({ ok: true });
        expect(runs[0]!.launched).toBe('block');
        expect(await runs[0]!.events.onRequestPermission!(request('Bash: git status', { command: 'git status' }))).toEqual(yes);
        expect(host.probe(record.id)?.pendingApproval).toBeNull();
    });

    it('a call whose input is too long is said in the chat once, with its size and the limit', async () => {
        const said = () => notices().filter((n) => n.includes('123,456')).length;
        const refused = (toolCallId: string) => { runs[0]!.events.onUpdate!({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', _meta: { [META_INPUT_TOO_LONG]: { code: 'input_too_long', limit: 'executed_text', size: 123456, max: 100000, unit: 'characters' } } }); };
        await start('ask');
        host.prompt(record.id, 'go', 'you');
        for (const [call, times] of [['c1', 1], ['c1', 1], ['c2', 2]] as const) {
            refused(call);
            await tick(20);
            expect(said(), call).toBe(times);
        }
        // Another turn's call is another one.
        runs[0]!.events.onTurnEnd!({ stopReason: 'end_turn', isError: false, raw: null });
        host.prompt(record.id, 'again', 'you');
        refused('c1');
        await tick(20);
        expect(said()).toBe(3);
    });
});

describe('where it is wired', () => {
    it('a record changed through the host’s stores reaches the sessions, with the new setting there to read; another agent’s does not', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'genie-1192-registry-'));
        const store = new Store(dir), model = new HostRegistry(store);
        await model.refresh();
        const own = await openAgentStores(dir, () => new Date().toISOString());
        try {
            const stores = new AgentStoresService({ ...own, approvals: new ApprovalQueue(), registry: { store, model } });
            const registry = new Registry(new Store(dir));
            registry.useStore(new HostRegistryStore({ call: (s, method, args) => stores.call(s, method, args), registryDropped: () => store.dropped }));
            await registry.load({ name: 'test', healthy: true });
            mkdirSync(join(dir, 'project'));
            await registry.addWorkspace({ id: 'ws-a', path: join(dir, 'project') });
            const changed = await registry.register({ workspaceId: 'ws-a', provider: 'claude', name: 'atlas' });
            await registry.register({ workspaceId: 'ws-a', provider: 'claude', name: 'other' });
            await stores.registrySettled();
            const told: unknown[] = [];
            followToolSetting(model, { toolSettingChanged: (id) => { told.push([id, model.find(id)?.permissions]); } });
            await registry.setPermissions(changed.id, 'edits');
            await stores.registrySettled();
            expect(told).toEqual([[changed.id, 'edits']]);
            // Read again with nothing changed.
            await model.refresh();
            expect(told).toHaveLength(1);
        } finally {
            own.knowledge.close();
            rmHomeSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
        }
    });

    it('genie-host does so with its own registry', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8').match(/^ {4}followToolSetting\(hostRegistry, host\);$/gm)).toHaveLength(1);
    });
});

describe('the seam', () => {
    it('a too long input is read by the driver’s mark only, where the driver puts it', () => {
        const mark = { [META_INPUT_TOO_LONG]: { code: 'input_too_long' } }, failed = { sessionUpdate: 'tool_call_update', status: 'failed' };
        expect(tooLongOf({ ...failed, _meta: mark })).toEqual({ limit: null });
        const others = [{}, { ...failed }, { ...failed, _meta: null }, { ...failed, _meta: { [META_INPUT_TOO_LONG]: 'input_too_long' } }, { ...failed, _meta: { [META_INPUT_TOO_LONG]: { code: 'other' } } }, { ...failed, rawOutput: mark },
            { sessionUpdate: 'tool_call_update', status: 'completed', _meta: mark }, { sessionUpdate: 'tool_call', _meta: mark }, { sessionUpdate: 'agent_message_chunk', _meta: mark }];
        for (const other of others) expect(tooLongOf(other), JSON.stringify(other)).toBeNull();
    });

    it('a too long input says which limit it met; one told without numbers still says it was too long', () => {
        const read = (said: Record<string, unknown>) => tooLongWords(tooLongOf({ sessionUpdate: 'tool_call_update', status: 'failed', _meta: { [META_INPUT_TOO_LONG]: { code: 'input_too_long', ...said } } })!);
        expect(META_INPUT_TOO_LONG).toBe('particle.academy/input_too_long');
        expect(read({ limit: 'executed_text', size: 123456, max: 100000, unit: 'characters' })).toContain('it is 123,456 characters long, and at most 100,000 can be shown to you for a yes');
        // Any tool's, so it says nothing of a command.
        const whole = read({ limit: 'whole_input', size: 17000000, max: 16000000, unit: 'bytes' });
        expect(whole).toContain('all it was given is 17,000,000 bytes, and at most 16,000,000 can be checked');
        expect(whole).not.toMatch(/command/i);
        expect(read({})).toContain('its input is too long');
    });

    it('a driver that is prepared first passes the mode in and the change on', async () => {
        const changed: ShellLines[] = [], gate = new ShellLinesGate({ setting: () => ask });
        let launched: ShellLines | null = null;
        const driver = deferredDriverFactory(async () => (options) => {
            launched = options.shellLines!.launch();
            return { start: () => {}, prompt: () => {}, kill: () => {}, cliSessionId: null, setShellLines: async (mode) => { changed.push(mode); } };
        })({ cwd: '.', events: {}, shellLines: gate });
        driver.start();
        await driver.ready;
        await driver.setShellLines!('run');
        expect([launched, changed]).toEqual(['block', ['run']]);
        driver.kill();
    });
});
