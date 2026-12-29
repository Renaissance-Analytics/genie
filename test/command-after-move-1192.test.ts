import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessInfo } from '../src/core/process-tree.js';
import { redockReorientation } from '../src/core/redock.js';
import type { DriverEvents, SessionDriver } from '../src/core/session.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { besideTheDisk, readLimitInRealTime } from './helpers/disk-and-clock.js';

/**
 * A COMMAND TYPED TO A CLAUDE AGENT THAT MOVES FIRST (Tynn #1192, #1480). Claude Code runs `/compact` only when the prompt is that and
 * nothing else, so the new run is given it alone; what Genie has to say goes with the message after it.
 *
 * The clock is faked for setTimeout only.
 */
const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d', AT = '2026-11-21T08:00:00.000Z', COOLED_MS = 16_000;
const textOf = (content: unknown): string => (typeof content === 'string' ? content : (content as readonly { text?: string }[]).map((b) => b.text ?? '').join(''));
const account = (n: string): AccountRecord => ({
    id: `account_${n.repeat(32)}`, provider: 'claude', label: `Account ${n}`, labelEdited: true, home: '/home/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-11-21T00:00:00Z', configDir: `/genie/accounts/claude/${n}`, method: 'subscription',
});

describe('a command typed while the agent still has to move', { timeout: 60_000 }, () => {
    let dir = '', host: SessionHost;
    const step = async (ms: number, done: () => boolean = () => false) => {
        for (let gone = 0; gone < ms && !done(); gone += 50) { await vi.advanceTimersByTimeAsync(50); await new Promise((r) => { setImmediate(r); }); }
    };
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1192m-')); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
    afterEach(async () => {
        let ended = false;
        const end = (async () => { host.stopAll(); await host.drained(0); await host.settled(); })().finally(() => { ended = true; });
        while (!ended) await step(50);
        vi.useRealTimers();
        await end;
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });

    it('goes to the new run by itself, once; what Genie has to say goes with the next message', async () => {
        const runs: { account: string | undefined; prompts: string[]; events: DriverEvents }[] = [];
        let active = account('1'), processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const driverFor: DriverFor = (_agent, _cwd, _resume, extras) => ({ events }) => {
            const run = { account: extras?.account?.label, prompts: [] as string[], events }, pid = process.pid + 6_000_001 + runs.length;
            let running = false;
            runs.push(run);
            const driver: SessionDriver = {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' }); },
                prompt: (content) => { run.prompts.push(textOf(content)); }, cancel: () => Promise.resolve(),
                kill: () => { running = false; processes = processes.filter((p) => p.pid !== pid); },
                get running() { return running; }, get cliSessionId() { return THREAD; },
            };
            return driver;
        };
        host = new SessionHost({
            userData: dir, driverFor, stopGraceMs: 0, readLater: readLimitInRealTime, activeAccount: () => active, threadInAccount: () => 'present',
            processTree: { snapshot: () => [...processes], killTree: (gone) => { const ids = new Set(gone.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: gone.length, refused: false }; } },
        });
        // It has not worked since Genie started it again, so the word about that still waits.
        const record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' }), threadId: THREAD, permissions: 'ask' as const, redockAt: AT };
        expect(host.start(record, dir)).toEqual({ ok: true });
        runs[0]!.events.onUpdate?.({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: '' }] });
        await step(COOLED_MS);
        active = account('2');
        host.accountChanged('claude');
        host.accountSwitched('claude', { account: active, headroom: null });
        await step(5_000);
        // It does nothing, so it stays until there is something to do: this is.
        expect(runs).toHaveLength(1);
        expect(host.promptWith(record.id, '/compact', [], 'you')).toEqual({ ok: true });
        await besideTheDisk(step, () => (runs[1]?.prompts.length ?? 0) > 0);
        await step(5_000);
        expect(runs.map((r) => [r.account, r.prompts])).toEqual([['Account 1', []], ['Account 2', ['/compact']]]);
        runs[1]!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: 'end_turn' });
        await step(COOLED_MS);
        host.prompt(record.id, 'the next thing', 'you');
        await besideTheDisk(step, () => runs[1]!.prompts.length > 1);
        expect(runs[1]!.prompts).toHaveLength(2);
        expect(runs[1]!.prompts[1]).toContain(redockReorientation(AT));
        expect(runs[1]!.prompts[1]).toContain('the next thing');
        expect(runs[1]!.prompts[1]).not.toContain('/compact');
    });
});
