import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { mintAgentId } from '../src/core/identity.js';
import { openDurableStore } from '../src/core/thread-store.js';
import { AgentSession, leftAfterCut, nativeVerdictOf, type DriverEvents, type NativeStopVerdict, type SessionDriver } from '../src/core/session.js';
import { processTable } from './support/process-table.js';

/*
 * Tynn #575, the line: prism-acp's supervisor reports what a stop found (`onStopVerdict`). When it confirmed the count itself
 * and nothing of the tree is left, Genie's own pid sweep has nothing to add. Only then: an unobserved count (a killed
 * supervisor) or survivors still get the sweep.
 */
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const SELF = process.pid, SUPERVISOR = 930_001, PROVIDER = 930_002, TOOL = 930_003, SIBLING = 930_100;
type Native = NativeStopVerdict;

/** A tree whose TOOL is still in the table, so a sweep is visible: the driver's verdict alone says whether one is needed. */
function world(native: Native | Record<string, unknown> | null, how: 'event' | 'returned') {
    const t = processTable(SELF);
    t.spawn(SIBLING, SELF, 'fancy-pty-helper.exe');
    let events: DriverEvents = {};
    const driver: SessionDriver = {
        start: () => { t.spawn(SUPERVISOR, SELF, 'prism-acp-supervisor.exe'); t.spawn(PROVIDER, SUPERVISOR, 'claude.exe'); },
        prompt: () => {},
        kill: () => {},
        cliSessionId: null,
        stop: async () => {
            t.exit(PROVIDER); t.exit(SUPERVISOR);
            if (native === null) throw new Error('supervisor gone');
            if (how === 'event') { events.onStopVerdict?.(native); return undefined; }
            return native;
        },
    };
    const dir = mkdtempSync(join(tmpdir(), 'genie-stop-verdict-')); dirs.push(dir);
    const s = new AgentSession({ agentId: mintAgentId(), cwd: dir, store: openDurableStore(dir), processTree: t.tree, driverFactory: (options) => { events = options.events; return driver; } });
    s.start();
    t.spawn(TOOL, PROVIDER, 'bash.exe');
    return { t, s };
}
const clean: Native = { graceful: true, treeEmpty: true, treeSurvivors: 0, treeVerified: true, mayHaveUntrackedSurvivors: true, untrackedClasses: ['started_by_another_service'] };

describe('a stop that kills first', () => {
    it('what is left: nothing only by the driver’s own count, never where a command can leave what it counts; else by whether the provider is still there', () => {
        const some: Native = { ...clean, treeEmpty: false, treeSurvivors: 1 }, uncounted: Native = { ...clean, treeSurvivors: null, treeVerified: false };
        const of = (native: Native | null, there: boolean | null) => leftAfterCut({ native, there });
        const group: Native = { ...clean, untrackedClasses: ['started_by_another_service', 'left_process_group'] };
        expect([of(clean, false), of(clean, null), of(group, false), of(group, null)]).toEqual(['nothing', 'nothing', 'commands', 'commands']);
        for (const native of [some, uncounted, null]) expect([of(native, false), of(native, true), of(native, null)]).toEqual(['commands', 'unknown', 'unknown']);
    });

    it('the driver is told before the processes are read', async () => {
        const { t, s } = world({ ...clean, treeEmpty: false, treeSurvivors: 1 }, 'returned');
        const before = t.snapshots(), stopped = s.stop('SIGTERM', { now: true });
        expect([t.alive(PROVIDER), t.snapshots()]).toEqual([false, before]);
        expect(await stopped).toMatchObject({ verified: false, commandsOnly: true });
        expect(t.snapshots()).toBeGreaterThan(before);
        expect(t.killsOf(SIBLING)).toBe(0);
    });
});

describe("the supervisor's own verdict", () => {
    it.each(['event', 'returned'] as const)('verified and empty (%s): Genie sweeps nothing and the stop is verified', async (how) => {
        const { t, s } = world(clean, how);
        const verdict = await s.stop('SIGTERM', { graceMs: 1_000 });
        expect(verdict).toMatchObject({ verified: true, untracked: ['started_by_another_service'] });
        expect(t.kills()).toEqual([]);
    });

    it('a report of another shape is none: the names of before, a field that is missing, one of another kind', async () => {
        const old = { graceful: true, empty: true, survivors: 0, verified: true }, { untrackedClasses: _none, ...less } = clean;
        expect(nativeVerdictOf(clean)).toEqual(clean);
        for (const raw of [old, less, { ...clean, treeVerified: 'yes' }, { ...clean, mayHaveUntrackedSurvivors: undefined }, { ...clean, untrackedClasses: 'all' }, null, undefined, 'stopped']) expect(nativeVerdictOf(raw), JSON.stringify(raw)).toBeNull();
        const { t, s } = world(old, 'returned');
        await s.stop('SIGTERM', { graceMs: 1_000 });
        expect(t.killsOf(TOOL)).toBe(1);
    });

    it('CONTROL: an empty tree nobody counted (a killed supervisor) still gets the sweep', async () => {
        const { t, s } = world({ ...clean, treeSurvivors: null, treeVerified: false }, 'event');
        await s.stop('SIGTERM', { graceMs: 1_000 });
        expect(t.killsOf(TOOL)).toBe(1);
    });

    it('a report that says it counted, and has no count, did not: Genie looks itself', async () => {
        const without: Native = { ...clean, treeSurvivors: null };
        expect(leftAfterCut({ native: nativeVerdictOf(without), there: null })).toBe('unknown');
        const { t, s } = world(without, 'event');
        await s.stop('SIGTERM', { graceMs: 1_000 });
        expect(t.killsOf(TOOL)).toBe(1);
    });

    it.each<[string, Partial<Native>]>([['says that it did not count', { treeVerified: false }], ['counts one that is left', { treeSurvivors: 1 }]])('a report of an empty tree that %s is not believed: Genie looks itself', async (_which, of) => {
        const native: Native = { ...clean, ...of };
        expect([leftAfterCut({ native, there: null }), leftAfterCut({ native, there: false })]).toEqual(['unknown', 'commands']);
        const { t, s } = world(native, 'event');
        await s.stop('SIGTERM', { graceMs: 1_000 });
        expect(t.killsOf(TOOL)).toBe(1);
    });

    it('CONTROL: survivors still get the sweep', async () => {
        const { t, s } = world({ ...clean, treeEmpty: false, treeSurvivors: 2 }, 'event');
        await s.stop('SIGTERM', { graceMs: 1_000 });
        expect(t.killsOf(TOOL)).toBe(1);
    });

    it('CONTROL: a stop that failed, with no verdict, still gets the sweep; another agent is never touched', async () => {
        const { t, s } = world(null, 'event');
        await s.stop('SIGTERM', { graceMs: 1_000 });
        expect(t.killsOf(TOOL)).toBe(1);
        expect(t.killsOf(SIBLING)).toBe(0);
    });

    it('is wired: the real drivers hand it to the session', () => {
        expect(readFileSync(new URL('../src/main/session-host.ts', import.meta.url), 'utf8')).toMatch(/onStopVerdict: \(verdict\) => events\.onStopVerdict\?\.\(verdict\)/);
    });
});
