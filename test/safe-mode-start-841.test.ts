/**
 * STARTING WHAT SAFE MODE HELD DOWN (Tynn #841): one list of what was running, each thing once, by workspace; what the
 * estate says of each now; and a start of many, a few at a time, whose failures are kept with their reason.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    START_LANES, SafeModeStarter, bannerWords, safeModeGroups, safeModeItems, safeModeLive, statusOfItem,
    type SafeModeEstate, type SafeModeItemRow, type Sleep, type StartAnswer,
} from '../src/core/safe-mode-start.js';
import type { SafeModeView } from '../src/core/safe-mode.js';
import { SafeMode } from '../src/main/safe-mode-host.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const view = (over: Partial<SafeModeView> = {}): SafeModeView => ({ active: true, at: 1, cause: 'unknown', crashLoop: false, agents: [], processes: [], sites: [], ...over });
const estate = (over: Partial<SafeModeEstate> = {}): SafeModeEstate => ({
    workspaces: [{ id: 'ws_a', name: 'atlas' }, { id: 'ws_b', name: 'borealis' }],
    agents: [{ id: 'a1', name: 'scout', workspaceId: 'ws_a', state: 'stopped', reason: null }, { id: 'a2', name: 'scout', workspaceId: 'ws_b', state: 'stopped', reason: null }],
    processes: [{ id: 'p1', name: 'scout', workspaceId: 'ws_a', state: 'stopped' }, { id: 'p2', name: 'queue', workspaceId: 'ws_b', state: 'stopped', command: 'npm run queue' }, { id: 'p3', name: 'queue', workspaceId: 'ws_b', state: 'stopped', command: 'npm run mail' }],
    sites: [{ id: 's1', host: 'atlas.gen', workspaceId: 'ws_a', state: 'stopped', problem: null }],
    agentsRead: true,
    ...over,
});

describe('each thing is listed once', () => {
    it('an agent on BOTH quit records (it was running, and mid-turn) is on the host’s view once', () => {
        const dir = mkdtempSync(join(tmpdir(), 'safe-841-'));
        dirs.push(dir);
        // A record and no clean-exit marker: the last run did not end cleanly, and nothing was beating when it ended.
        writeFileSync(join(dir, 'safe-mode.json'), JSON.stringify({ uncleanEnds: [], kept: false }));
        const safe = SafeMode.open(dir, { now: () => 1000, pid: 7 });
        expect(safe.active(), 'CONTROL: this boot is in safe mode').toBe(true);
        const running = ['a1', 'a2', 'a3'];
        const interrupted = ['a1', 'a3'];
        safe.wasRunning([...running, ...interrupted]);
        expect(safe.view().agents).toEqual(['a1', 'a2', 'a3']);
    });

    it('a view from an older host that repeats an id still draws it once', () => {
        const items = safeModeItems(view({ agents: ['a1', 'a2', 'a1'] }), estate());
        expect(items.filter((i) => i.kind === 'agent').map((i) => i.id)).toEqual(['a1', 'a2']);
    });

    it('an agent Genie no longer has cannot be started, so it is not offered; before the agents are read it is kept', () => {
        expect(safeModeItems(view({ agents: ['a1', 'gone'] }), estate()).map((i) => i.id)).toEqual(['a1']);
        expect(safeModeItems(view({ agents: ['a1', 'gone'] }), estate({ agentsRead: false })).map((i) => i.id)).toEqual(['a1', 'gone']);
    });
});

describe('by workspace', () => {
    const all = view({ agents: ['a1', 'a2'], processes: [{ id: 'p1', name: 'scout' }, { id: 'p2', name: 'queue' }, { id: 'p3', name: 'queue' }], sites: [{ id: 's1', name: 'atlas.gen' }, { id: 's9', name: 'lost.gen' }] });

    it('groups in the rail’s order, agents then processes then sites, and what has no workspace last', () => {
        const groups = safeModeGroups(safeModeItems(all, estate()), estate());
        expect(groups.map((g) => [g.name, g.items.map((i) => i.id)])).toEqual([['atlas', ['a1', 'p1', 's1']], ['borealis', ['a2', 'p2', 'p3']], ['Other', ['s9']]]);
    });

    it('two different things with one name in a workspace say which is which; a name used once says nothing more', () => {
        const [atlas, borealis] = safeModeGroups(safeModeItems(all, estate()), estate());
        expect(atlas!.items.map((i) => i.detail)).toEqual(['agent', 'process', null]);
        expect(borealis!.items.map((i) => i.detail)).toEqual([null, 'npm run queue', 'npm run mail']);
    });
});

describe('what the estate says of one now', () => {
    const at = (kind: 'agent' | 'process' | 'site', id: string, e: Partial<SafeModeEstate>) => safeModeLive({ kind, id }, estate(e));
    it('an agent, a process and a site started elsewhere are up', () => {
        expect(at('agent', 'a1', {}).phase).toBe('down');
        expect(at('agent', 'a1', { agents: [{ id: 'a1', name: 'scout', workspaceId: 'ws_a', state: 'idle', reason: null }] }).phase).toBe('up');
        expect(at('process', 'p1', { processes: [{ id: 'p1', name: 'x', workspaceId: 'ws_a', state: 'running' }] }).phase).toBe('up');
        expect(at('process', 'p1', { processes: [{ id: 'p1', name: 'x', workspaceId: 'ws_a', state: 'exited', exitCode: 0 }] }).phase, 'it ran and is done').toBe('up');
        expect(at('site', 's1', { sites: [{ id: 's1', host: 'atlas.gen', workspaceId: 'ws_a', state: 'starting', problem: null }] }).phase).toBe('starting');
        expect(at('site', 's1', { sites: [{ id: 's1', host: 'atlas.gen', workspaceId: 'ws_a', state: 'external', problem: null }] }).phase).toBe('up');
    });
    it('one that failed carries its reason', () => {
        expect(at('site', 's1', { sites: [{ id: 's1', host: 'atlas.gen', workspaceId: 'ws_a', state: 'failed', problem: 'port 5173 is in use' }] })).toEqual({ phase: 'failed', reason: 'port 5173 is in use' });
        expect(at('process', 'p1', { processes: [{ id: 'p1', name: 'x', workspaceId: 'ws_a', state: 'failed', exitCode: 3 }] })).toEqual({ phase: 'failed', reason: 'It ended with exit code 3' });
        expect(at('agent', 'a1', { agents: [{ id: 'a1', name: 'scout', workspaceId: 'ws_a', state: 'broken', reason: 'not signed in' }] })).toEqual({ phase: 'failed', reason: 'not signed in' });
    });
    it('the estate wins over what a click here remembers; a click in flight is shown as such', () => {
        expect(statusOfItem(undefined, { phase: 'up' })).toEqual({ kind: 'started' });
        expect(statusOfItem({ phase: 'failed', reason: 'x' }, { phase: 'up' })).toEqual({ kind: 'started' });
        expect(statusOfItem({ phase: 'done' }, { phase: 'failed', reason: 'it died' })).toEqual({ kind: 'failed', reason: 'it died' });
        expect(statusOfItem({ phase: 'done' }, { phase: 'down' })).toEqual({ kind: 'started' });
        expect(statusOfItem({ phase: 'busy' }, { phase: 'down' })).toEqual({ kind: 'starting' });
        expect(statusOfItem(undefined, { phase: 'down' })).toEqual({ kind: 'idle' });
        expect(statusOfItem({ phase: 'failed', reason: 'x' }, { phase: 'down' }, true), 'queued for a retry').toEqual({ kind: 'waiting' });
        expect(statusOfItem(undefined, { phase: 'up' }, true), 'started elsewhere while queued').toEqual({ kind: 'started' });
    });
});

const item = (n: number, kind: 'agent' | 'process' | 'site' = 'agent'): SafeModeItemRow => ({ key: `${kind}:i${n}`, kind, id: `i${n}`, name: `thing ${n}`, workspaceId: 'ws_a', detail: null });
const tick = async (n = 30) => { for (let i = 0; i < n; i += 1) await Promise.resolve(); };

/** No clock: paces and settles pass at once, and no start reaches its limit. */
const quick: Sleep = (_ms, why) => (why === 'limit' ? new Promise(() => {}) : Promise.resolve());

describe('starting many', () => {
    it('70 things: never more than a few at once, each exactly once, progress counted', async () => {
        const open: Array<{ id: string; settle: (a: StartAnswer) => void }> = [];
        const asked: string[] = [];
        let most = 0;
        const s = new SafeModeStarter({
            start: (_k, id) => { asked.push(id); return new Promise((settle) => { open.push({ id, settle }); most = Math.max(most, open.length); }); },
            live: () => ({ phase: 'down' }), sleep: quick, onChange: () => {},
        });
        const items = Array.from({ length: 70 }, (_, n) => item(n));
        const done = s.startMany(items);
        await tick();
        expect(asked).toHaveLength(START_LANES);
        expect(s.run()).toMatchObject({ phase: 'running', total: 70, begun: START_LANES });
        while (open.length > 0) { open.shift()!.settle({ ok: true }); await tick(); }
        await done;
        expect(most).toBe(START_LANES);
        expect(asked).toEqual(items.map((i) => i.id));
        expect(s.run()).toMatchObject({ phase: 'ended', total: 70, begun: 70 });
    });

    it('a lane waits between starts, so quick answers cannot start them all at once', async () => {
        const naps: Array<() => void> = [];
        const asked: string[] = [];
        const s = new SafeModeStarter({ start: async (_k, id) => { asked.push(id); return { ok: true }; }, live: () => ({ phase: 'down' }), sleep: (_ms, why) => (why === 'pace' ? new Promise<void>((r) => { naps.push(r); }) : why === 'limit' ? new Promise(() => {}) : Promise.resolve()), onChange: () => {} });
        void s.startMany(Array.from({ length: 10 }, (_, n) => item(n)));
        await tick();
        expect(asked).toHaveLength(START_LANES);
        naps.shift()!();
        await tick();
        expect(asked).toHaveLength(START_LANES + 1);
    });

    it('one that is up already is never started again (an agent’s Start is its Restart)', async () => {
        const asked: string[] = [];
        const s = new SafeModeStarter({ start: async (_k, id) => { asked.push(id); return { ok: true }; }, live: (i) => ({ phase: i.id === 'i1' ? 'up' : 'down' }), sleep: quick, onChange: () => {} });
        await s.startMany([item(0), item(1), item(2)]);
        expect(asked).toEqual(['i0', 'i2']);
    });

    it('a refusal, a throw and a site that then fails are kept with their reasons; the rest still start', async () => {
        const s = new SafeModeStarter({
            start: async (_k, id) => { if (id === 'i0') return { ok: false, reason: 'the agent cap of 1 is reached' }; if (id === 'i1') throw new Error('no process i1'); return { ok: true }; },
            live: (i) => (i.id === 'i2' ? { phase: 'failed', reason: 'port 5173 is in use' } : { phase: 'down' }), sleep: quick, onChange: () => {},
        });
        await s.startMany([item(0), item(1, 'process'), item(2, 'site'), item(3)]);
        expect(s.step('agent:i0')).toEqual({ phase: 'failed', reason: 'the agent cap of 1 is reached' });
        expect(s.step('process:i1')).toEqual({ phase: 'failed', reason: 'no process i1' });
        expect(s.step('site:i2')).toEqual({ phase: 'failed', reason: 'port 5173 is in use' });
        expect(s.step('agent:i3')).toEqual({ phase: 'done' });
    });

    it('a site still starting holds its lane until it answers', async () => {
        let phase: 'starting' | 'up' = 'starting';
        const naps: Array<() => void> = [];
        const s = new SafeModeStarter({ start: async () => ({ ok: true }), live: () => ({ phase: s.step('site:i0') ? phase : 'down' }), sleep: (_ms, why) => (why === 'settle' ? new Promise<void>((r) => { naps.push(r); }) : why === 'limit' ? new Promise(() => {}) : Promise.resolve()), onChange: () => {} });
        void s.startOne(item(0, 'site'));
        await tick(); naps.shift()!(); await tick();
        expect(s.step('site:i0')).toEqual({ phase: 'busy' });
        phase = 'up';
        naps.shift()!(); await tick();
        expect(s.step('site:i0')).toEqual({ phase: 'done' });
    });

    it('a start that never answers does not hold the others for ever', async () => {
        const s = new SafeModeStarter({ start: (_k, id) => (id === 'i0' ? new Promise(() => {}) : Promise.resolve({ ok: true as const })), live: () => ({ phase: 'down' }), sleep: async (_ms, why) => { await tick(why === 'limit' ? 200 : 1); }, onChange: () => {} });
        await s.startMany([item(0), item(1)]);
        expect(s.step('agent:i0')).toEqual({ phase: 'failed', reason: 'It did not answer within 2 minutes' });
        expect(s.step('agent:i1')).toEqual({ phase: 'done' });
    });

    it('things added when only one lane is still busy get the other lanes back', async () => {
        const open: Array<(a: StartAnswer) => void> = [];
        const s = new SafeModeStarter({ start: () => new Promise((r) => { open.push(r); }), live: () => ({ phase: 'down' }), sleep: quick, onChange: () => {} });
        void s.startMany([item(0)]);
        await tick();
        void s.startMany([1, 2, 3, 4].map((n) => item(n)));
        await tick();
        expect(open).toHaveLength(START_LANES);
    });

    it('once the estate has shown it up, stopping it elsewhere reads as not started again', async () => {
        const s = new SafeModeStarter({ start: async () => ({ ok: true }), live: () => ({ phase: 'down' }), sleep: async () => { await tick(50); }, onChange: () => {} });
        await s.startOne(item(0));
        expect(statusOfItem(s.step('agent:i0'), { phase: 'down' }), 'CONTROL: the snapshot may lag the answer').toEqual({ kind: 'started' });
        s.seenUp('agent:i0');
        expect(statusOfItem(s.step('agent:i0'), { phase: 'down' })).toEqual({ kind: 'idle' });
    });

    it('Stop starts nothing more; what is in flight finishes', async () => {
        const open: Array<(a: StartAnswer) => void> = [];
        const s = new SafeModeStarter({ start: () => new Promise((r) => { open.push(r); }), live: () => ({ phase: 'down' }), sleep: quick, onChange: () => {} });
        const done = s.startMany(Array.from({ length: 10 }, (_, n) => item(n)));
        await tick();
        s.stop();
        for (const r of open.splice(0)) r({ ok: true });
        await done;
        expect(open).toHaveLength(0);
        expect(s.run()).toMatchObject({ phase: 'ended', begun: START_LANES, total: 10, stopped: true });
    });

    it('a second workspace started meanwhile joins the same run, still a few at a time', async () => {
        const open: Array<(a: StartAnswer) => void> = [];
        const s = new SafeModeStarter({ start: () => new Promise((r) => { open.push(r); }), live: () => ({ phase: 'down' }), sleep: quick, onChange: () => {} });
        void s.startMany([0, 1, 2, 3].map((n) => item(n)));
        await tick();
        // Two of these are queued or in flight already: counted once.
        void s.startMany([3, 0, 7, 8].map((n) => item(n)));
        await tick();
        expect(open).toHaveLength(START_LANES);
        expect(s.run()).toMatchObject({ total: 6 });
    });
});

describe('the one line', () => {
    const clock = () => '11:12 PM';
    it('says when and that nothing was started, in few words', () => {
        expect(bannerWords(view(), clock)).toBe('Genie stopped unexpectedly at 11:12 PM. Nothing was started.');
        expect(bannerWords(view({ at: null }), clock)).toBe('Genie stopped unexpectedly. Nothing was started.');
    });
    it('a crash loop says so', () => {
        expect(bannerWords(view({ crashLoop: true }), clock)).toBe('Genie stopped twice within 10 minutes, last at 11:12 PM. Nothing was started.');
    });
    it('on another machine it names it: a cloud workstation stopped itself, on a person’s computer Genie did (Tynn #1618)', () => {
        expect(bannerWords(view({ crashLoop: true, unattended: true }), clock, 'render-box')).toBe('render-box stopped twice within 10 minutes, last at 11:12 PM. Nothing was started.');
        expect(bannerWords(view(), clock, 'Office PC')).toBe('Genie on Office PC stopped unexpectedly at 11:12 PM. Nothing was started.');
    });
});
