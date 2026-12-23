import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GateView } from '../src/core/rate-limit-gate.js';
import { latestUnseen } from '../src/core/sound-cues.js';
import { ACTIVITY_LOG_FILE, ActivityLogStore, ActivityRecorder } from '../src/main/activity-log-host.js';
import { CueSlot } from '../src/renderer/components/SoundCues.js';

/**
 * THE SIDEBAR'S PAUSE MARK GOES WITH THE PAUSE (Tynn #1089, #1248): an agent held on a spent account was moved to one with room and
 * answered there, and its workspace still showed the orange pause: only going to the workspace marked it seen, and the person was
 * there already. The real store and the real recorder, fed what genie-host's registry says. Names are fixtures.
 */
const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const OPEN: GateView = { state: 'open' };
const PAUSED: GateView = { state: 'paused', window: '7d', resetsAtMs: NOW + 3_600_000, resumeAtMs: NOW + 3_660_000, message: null };

let dir: string;
let stores: ActivityLogStore[];
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-pause-mark-')); stores = []; });
afterEach(async () => { for (const s of stores) await s.flushed(); await rm(dir, { recursive: true, force: true }); });

/** One run of genie-host over the same file. */
async function host(at = NOW) {
    const store = await ActivityLogStore.open(join(dir, ACTIVITY_LOG_FILE), { now: () => at });
    stores.push(store);
    let n = 0;
    const recorder = new ActivityRecorder({ store, settings: () => ({ sound_replied: 'chime' }), agent: (id) => ({ id, name: id, workspaceId: 'shop' }), now: () => at + n, id: () => `id${at}_${++n}`, later: (run) => run() });
    return {
        store, recorder,
        limits: (all: Record<string, GateView | null>) => recorder.limits(Object.entries(all).map(([id, limit]) => ({ id, limit }))),
        paused: (id: string) => recorder.action({ agentId: id, kind: 'limited' }),
        mark: (person = 'owner') => /data-sound-cue="([^"]+)"/.exec(renderToStaticMarkup(<CueSlot cue={latestUnseen(store.cuesFor(person), { workspaceId: 'shop' })} />))?.[1] ?? null,
    };
}

describe('the pause mark beside a workspace', () => {
    it('shows while the agent is held, and not once it runs with room; the event stays in the history, for everyone seen', async () => {
        const h = await host();
        h.paused('atlas');
        h.limits({ atlas: PAUSED });
        expect(h.mark()).toBe('limited');
        // Between two accounts it has no run: nothing is known yet.
        h.limits({ atlas: null });
        expect(h.mark()).toBe('limited');
        h.limits({ atlas: OPEN });
        expect(h.mark()).toBeNull();
        expect(h.mark('guest:pat')).toBeNull();
        expect(h.store.cuesFor('owner').map((c) => [c.kind, c.seen])).toEqual([['limited', true]]);
    });

    it('a look from just before the hold does not take it', async () => {
        const h = await host();
        h.limits({ atlas: OPEN });
        h.paused('atlas');
        h.limits({ atlas: OPEN });
        expect(h.mark()).toBe('limited');
        h.limits({ atlas: PAUSED });
        h.limits({ atlas: OPEN });
        expect(h.mark()).toBeNull();
    });

    it('one agent let go: the mark of another that is still held stays', async () => {
        const h = await host();
        h.paused('atlas');
        h.paused('wren');
        h.limits({ atlas: PAUSED, wren: PAUSED });
        h.limits({ atlas: OPEN, wren: PAUSED });
        expect(h.mark()).toBe('limited');
        expect(h.store.cuesFor('owner').map((c) => [c.agentId, c.seen])).toEqual([['wren', false], ['atlas', true]]);
        h.limits({ atlas: OPEN, wren: OPEN });
        expect(h.mark()).toBeNull();
    });

    it('held again later: a mark of its own', async () => {
        const h = await host();
        h.paused('atlas');
        h.limits({ atlas: PAUSED });
        h.limits({ atlas: OPEN });
        h.paused('atlas');
        h.limits({ atlas: PAUSED });
        expect(h.mark()).toBe('limited');
        expect(h.store.cuesFor('owner').map((c) => c.seen)).toEqual([false, true]);
    });

    it('let go while Genie was closed: the next run takes it once the agent runs with room, and keeps it while it is held', async () => {
        const first = await host();
        first.paused('atlas');
        first.limits({ atlas: PAUSED });
        await first.store.flushed();
        const second = await host(NOW + 60_000);
        second.limits({ atlas: null });
        expect(second.mark()).toBe('limited');
        second.limits({ atlas: PAUSED });
        expect(second.mark()).toBe('limited');
        await second.store.flushed();
        const third = await host(NOW + 120_000);
        third.limits({ atlas: OPEN });
        expect(third.mark()).toBeNull();
    });

    it('CONTROL: what else the agent did keeps its mark', async () => {
        const h = await host();
        h.paused('atlas');
        h.limits({ atlas: PAUSED });
        h.recorder.action({ agentId: 'atlas', kind: 'replied' });
        h.limits({ atlas: OPEN });
        expect(h.mark()).toBe('replied');
    });
});

describe('the Broken mark beside a workspace', () => {
    const agents = (h: Awaited<ReturnType<typeof host>>, all: Record<string, string>) => h.recorder.snapshot({ deckItems: [], agents: Object.entries(all).map(([id, state]) => ({ id, name: id, workspaceId: 'shop', state, reason: state === 'broken' ? 'It broke.' : null })) });

    it('goes once the agent is no longer broken; another agent’s stays, and the event stays in the history', async () => {
        const h = await host();
        agents(h, { atlas: 'idle', wren: 'idle' });
        agents(h, { atlas: 'broken', wren: 'broken' });
        agents(h, { atlas: 'broken', wren: 'broken' });
        expect(h.store.cuesFor('owner').map((c) => [c.kind, c.agentId, c.seen]).sort()).toEqual([['broken', 'atlas', false], ['broken', 'wren', false]]);
        agents(h, { atlas: 'working', wren: 'broken' });
        expect(h.store.cuesFor('owner').map((c) => [c.kind, c.agentId, c.seen]).sort()).toEqual([['broken', 'atlas', true], ['broken', 'wren', false]]);
        expect(h.mark()).toBe('broken');
        agents(h, { atlas: 'working', wren: 'stopped' });
        expect(h.mark()).toBeNull();
    });

    it('after a restart of genie-host nothing runs yet: the mark stays until the agent does', async () => {
        const before = await host();
        agents(before, { atlas: 'idle' });
        agents(before, { atlas: 'broken' });
        await before.store.flushed();
        const h = await host(NOW + 60_000);
        agents(h, { atlas: 'stopped' });
        expect(h.mark()).toBe('broken');
        agents(h, { atlas: 'starting' });
        expect(h.mark()).toBeNull();
    });
});
