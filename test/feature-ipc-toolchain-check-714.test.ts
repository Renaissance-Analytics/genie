import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ToolStatus } from '../src/core/toolchain.js';
import { composeServices } from './helpers/compose-alone.js';
import { type ComposedServices } from '../src/main/compose.js';
import { handleFeatureAction, type FeaturePorts, type FeatureState } from '../src/main/feature-ipc.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import type { FeatureAction, ToolchainSection } from '../src/renderer/features.js';
import { looksOnOpen } from '../src/renderer/toolchain-view.js';
import { until } from './helpers/until.js';

/**
 * Tynn #714 in main: `toolchain.checkUpdates` checks the rows ONE AT A TIME (never two probes at once), pushes each row's
 * state as it moves (waiting, then checking, then its answer), installs and updates NOTHING, and ends by stamping the
 * last-checked time. `toolchain.stopCheck` ends it after the tool in flight; rows not reached keep their last-known state.
 */
const pty: PtyPort = {
    open: (o) => ({ id: 'term_1', pid: 1, shell: o.command ?? 'sh', scrollback: '' }),
    write: () => true, resize: () => true, kill: () => true, scrollback: () => '',
    onData: () => () => {}, onExit: () => () => {},
};

const tool = (name: string, installed: string | null, tone: ToolStatus['tone'], latest: string | null = null): ToolStatus => ({ tool: name, installed, latest, tone, source: null });
const known = (): ToolStatus[] => [tool('git', '2.56.0', 'unknown'), tool('composer', '2.10.2', 'unknown'), tool('npm', '11.1.0', 'unknown'), tool('rustc', null, 'not-installed')];

let dir: string;
let services: ComposedServices;
let order: string[];
let inFlight: number;
let maxInFlight: number;
let pushes: Array<Record<string, string>>;
let updates: string[];
let installs: string[];
let answers: Record<string, ToolStatus | Error>;
let gate: Record<string, Promise<void>>;

const ports = (): FeaturePorts => ({
    toolchain: {
        probe: async () => known(),
        probeTool: async (name: string) => {
            order.push(name);
            inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight);
            try {
                await gate[name];
                const a = answers[name];
                if (a instanceof Error) throw a;
                return a ?? tool(name, '1.0.0', 'up-to-date', '1.0.0');
            } finally { inFlight -= 1; }
        },
        checking: (run: { rows: Record<string, { state: string }> } | null) => { pushes.push(Object.fromEntries(Object.entries(run?.rows ?? {}).map(([k, v]) => [k, v.state]))); },
        update: async (name: string) => { updates.push(name); return { kind: 'repaired', from: '1', to: '2' }; },
        install: async (name: string) => { installs.push(name); return { kind: 'installed', version: '1' }; },
        now: () => 9_000,
        activity: async () => ({ sessions: [], processes: [], engines: [] }),
    },
} as unknown as FeaturePorts);

const scanned = (): FeatureState => ({ toolStatuses: known(), knowledgeQuery: '', toolchainCheckedAt: 1 });
const act = (action: FeatureAction, state: FeatureState = scanned()) => handleFeatureAction(services, action, state, ports());

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie2-714-'));
    services = await composeServices({ userData: dir, pty, v1Settings: () => null, caddyBin: null, frontDoorPort: 0, roster: () => [] });
    order = []; inFlight = 0; maxInFlight = 0; pushes = []; updates = []; installs = []; answers = { rustc: tool('rustc', null, 'not-installed') }; gate = {};
});
afterEach(async () => {
    await services.shutdown();
    await rm(dir, { recursive: true, force: true });
});

describe('Node.js installed (Tynn #1767)', () => {
    const before = (): FeatureState => ({ ...scanned(), toolStatuses: [tool('node', null, 'not-installed'), tool('npm', null, 'not-installed'), tool('claude-code', '2.1.0', 'up-to-date'), { ...tool('codex', null, 'broken'), problem: 'node is not recognized' }] });
    const press = async (state: FeatureState, outcome: object) => {
        const p = ports();
        Object.assign(p.toolchain!, { node: { install: async () => outcome, list: async () => ({ managed: [], available: [] }) } });
        return handleFeatureAction(services, { kind: 'toolchain.installNode', version: '26.15.1', consent: true }, state, p);
    };
    it('an agent CLI that could not run is asked again, so nothing says that it still cannot; one that ran is left alone', async () => {
        const snap = await press(before(), { kind: 'installed', version: '26.15.1' });
        expect(order).toEqual(['node', 'npm', 'codex']);
        expect((snap.toolchain as unknown as { tools: ToolStatus[] }).tools.find((x) => x.tool === 'codex')).toMatchObject({ tone: 'up-to-date', installed: '1.0.0' });
    });
    it('CONTROL: not installed, it is not asked', async () => {
        await press(before(), { kind: 'not-installed', reason: 'no answer' });
        expect(order).toEqual(['node', 'npm']);
    });
});

describe('#714 — the check, one tool at a time', () => {
    it('checks each installed tool in the list order, never two at once, then looks for what was not installed', async () => {
        await act({ kind: 'toolchain.checkUpdates' } as FeatureAction);
        expect(order).toEqual(['git', 'composer', 'npm', 'rustc']);
        expect(maxInFlight).toBe(1);
    });

    it('one installed since the last scan is found by the button, with its version; one still not there gets no row', async () => {
        const still = await act({ kind: 'toolchain.checkUpdates' } as FeatureAction);
        const rowsOf = (snap: typeof still) => (snap.toolchain as unknown as { checkRun: { rows: Record<string, unknown> } }).checkRun.rows;
        expect(rowsOf(still)['rustc']).toBeUndefined();
        answers['rustc'] = tool('rustc', '1.90.0', 'up-to-date', '1.90.0');
        const snap = await act({ kind: 'toolchain.checkUpdates' } as FeatureAction);
        expect((snap.toolchain as unknown as { tools: ToolStatus[] }).tools.find((x) => x.tool === 'rustc')).toMatchObject({ installed: '1.90.0', tone: 'up-to-date' });
        expect(rowsOf(snap)['rustc']).toEqual({ state: 'up-to-date' });
    });

    it('one that cannot be looked for stays not installed, and the rest of the check stands', async () => {
        answers['rustc'] = new Error('no answer');
        const snap = await act({ kind: 'toolchain.checkUpdates' } as FeatureAction);
        const tc = snap.toolchain as unknown as { checkedAt: number; tools: ToolStatus[]; checkRun: { rows: Record<string, unknown> } };
        expect(tc.tools.find((x) => x.tool === 'rustc')).toMatchObject({ installed: null, tone: 'not-installed' });
        expect(Object.keys(tc.checkRun.rows)).toEqual(['git', 'composer', 'npm']);
        expect(tc.checkedAt).toBe(9_000);
    });

    it('pushes the states as they move: all waiting, then each row checking then its answer', async () => {
        answers['composer'] = tool('composer', '2.10.2', 'update-available', '2.11.0');
        await act({ kind: 'toolchain.checkUpdates' } as FeatureAction);
        expect(pushes[0]).toEqual({ git: 'waiting', composer: 'waiting', npm: 'waiting' });
        expect(pushes).toContainEqual({ git: 'checking', composer: 'waiting', npm: 'waiting' });
        expect(pushes).toContainEqual({ git: 'up-to-date', composer: 'checking', npm: 'waiting' });
        expect(pushes).toContainEqual({ git: 'up-to-date', composer: 'update-available', npm: 'checking' });
    });

    it('the answer carries the final states, the measured rows, and the last-checked time; the run is over', async () => {
        answers['composer'] = tool('composer', '2.10.2', 'update-available', '2.11.0');
        const snap = await act({ kind: 'toolchain.checkUpdates' } as FeatureAction);
        const tc = snap.toolchain as unknown as { checkedAt: number; tools: ToolStatus[]; checkRun: { running: boolean; rows: Record<string, { state: string }> } };
        expect(tc.checkRun.running).toBe(false);
        expect(Object.fromEntries(Object.entries(tc.checkRun.rows).map(([k, v]) => [k, v.state]))).toEqual({ git: 'up-to-date', composer: 'update-available', npm: 'up-to-date' });
        expect(tc.checkedAt).toBe(9_000);
        expect(tc.tools.find((x) => x.tool === 'composer')).toMatchObject({ tone: 'update-available', latest: '2.11.0' });
        expect(tc.tools.find((x) => x.tool === 'rustc')).toMatchObject({ tone: 'not-installed' });
    });

    it('it installs and updates NOTHING', async () => {
        answers['composer'] = tool('composer', '2.10.2', 'update-available', '2.11.0');
        await act({ kind: 'toolchain.checkUpdates' } as FeatureAction);
        expect(updates).toEqual([]);
        expect(installs).toEqual([]);
    });

    it('a tool that fails to answer is FAILED with the reason, and the rest are still checked', async () => {
        answers['git'] = new Error('git did not answer within 20 s');
        const snap = await act({ kind: 'toolchain.checkUpdates' } as FeatureAction);
        const rows = (snap.toolchain as unknown as { checkRun: { rows: Record<string, { state: string; reason?: string }> } }).checkRun.rows;
        expect(rows['git']).toEqual({ state: 'failed', reason: 'git did not answer within 20 s' });
        expect(rows['composer']!.state).toBe('up-to-date');
        expect(order).toEqual(['git', 'composer', 'npm', 'rustc']);
    });

    it('a tool whose newest version no source could name is FAILED with that said, never "up to date"', async () => {
        answers['npm'] = tool('npm', '11.1.0', 'unknown');
        const snap = await act({ kind: 'toolchain.checkUpdates' } as FeatureAction);
        const row = (snap.toolchain as unknown as { checkRun: { rows: Record<string, { state: string; reason?: string }> } }).checkRun.rows['npm']!;
        expect(row.state).toBe('failed');
        expect(row.reason).toBe('it could not look for newer versions');
    });
});

/**
 * Tynn #1769: a Codex that never answered held the whole check for 80 to 161 seconds, with Stop where the button was. `checkTool` waits
 * a few seconds for one program and answers `null` for one that takes longer; its row comes by itself (features-host.ts toolFound).
 */
describe('#1769 — a program that does not answer holds nobody', () => {
    const late = (names: readonly string[], state: FeatureState = scanned()) => {
        const p = ports();
        const toolchain = { ...p.toolchain!, checkTool: async (name: string) => (names.includes(name) ? (order.push(name), null) : p.toolchain!.probeTool!(name)) };
        return handleFeatureAction(services, { kind: 'toolchain.checkUpdates' } as FeatureAction, state, { ...p, toolchain } as FeaturePorts);
    };
    type Shown = { checkedAt: number; tools: ToolStatus[]; checkRun: { running: boolean; rows: Record<string, unknown> } };

    it('the others are checked, the check is over, and its row says that it is still being checked, with what was known of it', async () => {
        const tc = (await late(['git'])).toolchain as unknown as Shown;
        expect(order).toEqual(['git', 'composer', 'npm', 'rustc']);
        expect(tc.checkRun).toEqual({ running: false, rows: { composer: { state: 'up-to-date' }, npm: { state: 'up-to-date' } } });
        expect(tc.checkedAt).toBe(9_000);
        expect(tc.tools.find((x) => x.tool === 'git')).toEqual({ ...tool('git', '2.56.0', 'unknown'), checking: true });
    });

    it('one that had no version yet, too: it is not called missing', async () => {
        const tc = (await late(['rustc'])).toolchain as unknown as Shown;
        expect(tc.checkRun.running).toBe(false);
        expect(tc.tools.find((x) => x.tool === 'rustc')).toMatchObject({ installed: null, checking: true });
    });

    it('the next check asks it again, also while its row still says that it is being checked', async () => {
        const state = { ...scanned(), toolStatuses: known().map((t) => (t.tool === 'rustc' ? { ...t, unanswered: true as const, checking: true as const } : t)) };
        answers['rustc'] = tool('rustc', '1.90.0', 'up-to-date', '1.90.0');
        const tc = (await late([], state)).toolchain as unknown as Shown;
        expect(order).toEqual(['git', 'composer', 'npm', 'rustc']);
        expect(tc.tools.find((x) => x.tool === 'rustc')).toEqual(answers['rustc']);
    });
});

describe('the page opens within six hours of a scan', () => {
    it('only what was not there is looked for, and found; the time of the last check stays', async () => {
        answers['rustc'] = tool('rustc', '1.90.0', 'up-to-date', '1.90.0');
        const snap = await act({ kind: 'toolchain.check' } as FeatureAction);
        expect(order).toEqual(['rustc']);
        const tc = snap.toolchain as unknown as { checkedAt: number; tools: ToolStatus[] };
        expect(tc.tools.map((x) => [x.tool, x.installed])).toEqual([['git', '2.56.0'], ['composer', '2.10.2'], ['npm', '11.1.0'], ['rustc', '1.90.0']]);
        expect(tc.checkedAt).toBe(1);
    });

    it('the page asks then, and not when everything is there and the scan is new (control)', () => {
        const tc = (tools: ToolStatus[], checkedAt: number | null): ToolchainSection => ({ tools, checkedAt }) as ToolchainSection;
        expect(looksOnOpen(tc(known(), 9_000), 9_000)).toBe(true);
        expect(looksOnOpen(tc(known().slice(0, 3), 9_000), 9_000)).toBe(false);
        expect(looksOnOpen(tc(known().slice(0, 3), 9_000), 9_000 + 6 * 3_600_000)).toBe(true);
        expect(looksOnOpen(null, 9_000)).toBe(true);
        expect(readFileSync('src/renderer/components/ToolScan.tsx', 'utf8')).toMatch(/!asked\.current && looksOnOpen\(tc, Date\.now\(\)\)/);
    });
});

describe('#714 — Stop', () => {
    it('during the look for what was not there: the rest is not looked for, and nothing says it was all checked', async () => {
        let release!: () => void;
        gate['rustc'] = new Promise<void>((resolve) => { release = resolve; });
        const state = { ...scanned(), toolStatuses: [...known(), tool('go', null, 'not-installed')] };
        const run = act({ kind: 'toolchain.checkUpdates' } as FeatureAction, state);
        await until(() => order.includes('rustc'));
        await act({ kind: 'toolchain.stopCheck' } as FeatureAction);
        release();
        const tc = (await run).toolchain as unknown as { checkedAt: number };
        expect(order).toEqual(['git', 'composer', 'npm', 'rustc']);
        expect(tc.checkedAt).toBe(1);
    });

    it('stops after the tool in flight: the rest are not probed, the run is over, the last-checked time is NOT stamped', async () => {
        let release!: () => void;
        gate['composer'] = new Promise<void>((resolve) => { release = resolve; });
        const run = act({ kind: 'toolchain.checkUpdates' } as FeatureAction);
        await new Promise((r) => setTimeout(r, 20));
        expect(order).toEqual(['git', 'composer']);
        await act({ kind: 'toolchain.stopCheck' } as FeatureAction);
        release();
        const snap = await run;
        const tc = snap.toolchain as unknown as { checkedAt: number; checkRun: { running: boolean; rows: Record<string, { state: string }> } };
        expect(order).toEqual(['git', 'composer']);
        expect(tc.checkRun.running).toBe(false);
        expect(tc.checkRun.rows['npm']).toBeUndefined();
        expect(tc.checkRun.rows['git']!.state).toBe('up-to-date');
        expect(tc.checkedAt).toBe(1);
    });
});
