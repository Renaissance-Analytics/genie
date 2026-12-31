import { describe, expect, it } from 'vitest';
import { DOCKER_QUIT, DOCKER_START_MS, DockerKeeper, RECOVER_ONCE_MS, type DockerView } from '../src/core/docker-keeper.js';

/** GENIE STARTS DOCKER ITSELF (Tynn #1156): the rules, on a fake clock and a fake Docker. */

function world(over: { up?: boolean; canStart?: boolean; safe?: boolean; answersAfterMs?: number; startFails?: string } = {}) {
    const w = { up: over.up ?? false, safe: over.safe ?? false, clock: 1_000_000, starts: 0, cameUp: 0, answersAfter: over.answersAfterMs ?? 6_000, views: [] as (DockerView | null)[], onSleep: null as ((ms: number) => void) | null };
    let answersAt = Number.POSITIVE_INFINITY;
    const keeper = new DockerKeeper({
        available: async () => { if (w.clock >= answersAt) { w.up = true; answersAt = Number.POSITIVE_INFINITY; } return w.up ? { ok: true, version: '29' } : { ok: false, reason: 'the daemon is not running' }; },
        canStart: async () => over.canStart ?? true,
        start: async () => { w.starts += 1; if (over.startFails) throw new Error(over.startFails); answersAt = w.clock + w.answersAfter; },
        safeMode: () => w.safe, cameUp: () => { w.cameUp += 1; }, now: () => w.clock,
        sleep: async (ms) => { w.clock += ms; w.onSleep?.(ms); }, log: () => {},
    });
    keeper.onChange(() => { w.views.push(keeper.view()); });
    return { w, keeper };
}
/** Up, seen to be up, and then gone. */
async function wasUp(over: Parameters<typeof world>[0] = {}) {
    const x = world({ ...over, up: true });
    await x.keeper.ensure('boot');
    x.w.up = false;
    return x;
}

describe('an engine is needed', () => {
    it('Docker already answers: nothing is started and nothing is shown', async () => {
        const { w, keeper } = world({ up: true });
        expect(await keeper.ensure('boot')).toEqual({ ok: true, version: '29' });
        expect([w.starts, w.views, keeper.view()]).toEqual([0, [], null]);
    });
    it('down: started ONCE however many ask, shown as starting, and waited for', async () => {
        const { w, keeper } = world();
        const [a, b, c] = await Promise.all([keeper.ensure('boot'), keeper.ensure('work'), keeper.ensure('person')]);
        expect([a.ok, b.ok, c.ok]).toEqual([true, true, true]);
        expect(w.starts).toBe(1);
        expect(w.views).toEqual([{ state: 'starting', since: 1_000_000 }, null]);
    });
    it('safe mode: a boot starts nothing; the person’s own Start still does', async () => {
        const { w, keeper } = world({ safe: true });
        expect((await keeper.ensure('boot')).ok).toBe(false);
        expect(w.starts).toBe(0);
        expect(keeper.view()).toMatchObject({ state: 'down', why: 'held', canStart: true });
        expect((await keeper.ensure('person')).ok).toBe(true);
        expect(w.starts).toBe(1);
    });
    it('not startable here (no Docker Desktop): Docker’s own reason, and nothing is started', async () => {
        const { w, keeper } = world({ canStart: false });
        expect(await keeper.ensure('person')).toEqual({ ok: false, reason: 'the daemon is not running' });
        expect(w.starts).toBe(0);
        expect(keeper.view()).toMatchObject({ state: 'down', why: 'down', canStart: false });
    });
    it('it never answers: the wait ends, says so, and the person can try again', async () => {
        const { w, keeper } = world({ answersAfterMs: DOCKER_START_MS * 3 });
        const r = await keeper.ensure('boot');
        expect(r).toEqual({ ok: false, reason: 'Genie started Docker, and it did not answer within 5 minutes' });
        expect(keeper.view()).toMatchObject({ why: 'failed', canStart: true });
        expect(w.starts).toBe(1);
        await keeper.ensure('person');
        expect(w.starts).toBe(2);
    });
    it('the start itself fails: its words', async () => {
        const { keeper } = world({ startFails: 'not found' });
        expect(await keeper.ensure('work')).toEqual({ ok: false, reason: 'Docker could not be started: not found' });
    });
});

describe('Docker goes away with Genie running', () => {
    it('THE PERSON QUIT IT: left closed, and no agent or wake opens it, however often they ask; the person’s Start does', async () => {
        const { w, keeper } = await wasUp();
        await keeper.lost();
        for (let i = 0; i < 5; i += 1) expect(await keeper.ensure('work')).toEqual({ ok: false, reason: DOCKER_QUIT });
        expect(w.starts).toBe(0);
        expect(keeper.view()).toMatchObject({ why: 'quit', canStart: true });
        expect((await keeper.ensure('person')).ok).toBe(true);
        expect([w.starts, w.cameUp]).toEqual([1, 1]);
    });
    it('ended with something Genie ended (told before, or just after): started again, outside, and the engines looked at', async () => {
        const before = await wasUp();
        before.keeper.ended();
        await before.keeper.lost();
        expect([before.w.starts, before.w.cameUp, before.keeper.view()]).toEqual([1, 1, null]);
        const after = await wasUp();
        after.w.onSleep = () => { after.w.onSleep = null; after.keeper.ended(); };
        await after.keeper.lost();
        expect(after.w.starts).toBe(1);
    });
    it('something ended long before is not the cause', async () => {
        const { w, keeper } = await wasUp();
        keeper.ended();
        w.clock += 60_000;
        await keeper.lost();
        expect(w.starts).toBe(0);
    });
    it('NEVER A LOOP: gone again soon after Genie brought it back is the person’s, even beside another ending', async () => {
        const { w, keeper } = await wasUp();
        keeper.ended();
        await keeper.lost();
        w.up = false; w.clock += 60_000;
        keeper.ended();
        await keeper.lost();
        expect(w.starts).toBe(1);
        expect(keeper.view()).toMatchObject({ why: 'quit' });
        // CONTROL: long after, an ending is an ending again.
        w.up = true; keeper.seen(); w.up = false; w.clock += RECOVER_ONCE_MS;
        keeper.ended();
        await keeper.lost();
        expect(w.starts).toBe(2);
    });
    it('safe mode: taken down with an agent, and still nothing starts by itself', async () => {
        const { w, keeper } = await wasUp({ safe: true });
        keeper.ended();
        await keeper.lost();
        expect(w.starts).toBe(0);
        expect(keeper.view()).toMatchObject({ why: 'taken', canStart: true });
    });
    it('Docker restarted itself: nothing is started, and the engines are looked at again', async () => {
        const { w, keeper } = await wasUp();
        w.onSleep = () => { w.up = true; };
        await keeper.lost();
        expect([w.starts, w.cameUp, keeper.view()]).toEqual([0, 1, null]);
    });
    it('the person opens it again themselves: Genie sees it, and it is nobody’s quit any more', async () => {
        const { w, keeper } = await wasUp();
        await keeper.lost();
        w.up = true;
        keeper.seen();
        expect([w.cameUp, keeper.view()]).toEqual([1, null]);
    });
    it('Genie is closing: nothing is started', async () => {
        const { w, keeper } = await wasUp();
        keeper.ended();
        w.onSleep = () => { keeper.close(); };
        await keeper.lost();
        expect(w.starts).toBe(0);
    });
});

describe('Start Docker pressed in Genie where Docker needs a password (Linux): the start is another’s, and the Services tab says it (Tynn #1629)', () => {
    /** The start under way until `done`; Docker answers from then on, or does not. */
    const pressed = (x: ReturnType<typeof world>) => {
        let done!: (up: boolean) => void;
        const start = new Promise<boolean>((r) => { done = r; }).then((up) => { x.w.up = up; return up ? 'started' : 'refused'; });
        return { said: x.keeper.startedBy(() => start), done };
    };
    it('“Docker is starting” from the press until it answers, never “not running”; then the engines are looked at, once', async () => {
        const x = world({ canStart: false });
        await x.keeper.ensure('boot');
        const p = pressed(x);
        expect(x.keeper.view()).toEqual({ state: 'starting', since: 1_000_000 });
        // Whoever looks meanwhile does not take the words away, and does not wait for the person's password.
        expect((await x.keeper.look()).ok).toBe(false);
        expect((await x.keeper.ensure('work')).ok).toBe(false);
        expect(x.keeper.view()).toMatchObject({ state: 'starting' });
        p.done(true);
        expect(await p.said).toBe('started');
        x.keeper.seen();
        expect([x.keeper.view(), x.w.cameUp, x.w.starts]).toEqual([null, 1, 0]);
        expect(x.w.views.map((v) => v?.state ?? null)).toEqual(['down', 'starting', null]);
    });
    it('nobody had asked for Docker before: the same', async () => {
        const x = world({ canStart: false });
        const p = pressed(x);
        expect(x.keeper.view()).toMatchObject({ state: 'starting' });
        p.done(true);
        await p.said;
        expect([x.keeper.view(), x.w.cameUp]).toEqual([null, 1]);
    });
    it('it answers before the start itself has ended: no longer “starting”, and the engines are looked at once', async () => {
        const x = world({ canStart: false });
        await x.keeper.ensure('boot');
        const p = pressed(x);
        x.w.up = true;
        x.keeper.seen();
        expect([x.keeper.view(), x.w.cameUp]).toEqual([null, 1]);
        p.done(true);
        await p.said;
        expect([x.keeper.view(), x.w.cameUp]).toEqual([null, 1]);
        expect(x.w.views.map((v) => v?.state ?? null)).toEqual(['down', 'starting', null]);
    });
    it('the password was not given, or the start failed: Docker is down again, as it was said before', async () => {
        const x = world({ canStart: false });
        await x.keeper.ensure('boot');
        const before = x.keeper.view(), p = pressed(x);
        p.done(false);
        expect(await p.said).toBe('refused');
        expect([x.keeper.view(), x.w.cameUp]).toEqual([before, 0]);
        await expect(x.keeper.startedBy(async () => { throw new Error('no window'); })).rejects.toThrow('no window');
        expect(x.keeper.view()).toEqual(before);
    });
});
