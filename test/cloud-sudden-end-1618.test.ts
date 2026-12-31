import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ALIVE_FILE, CRASH_LOOP_MS } from '../src/core/safe-mode.js';
import { bannerWords } from '../src/core/safe-mode-start.js';
import { RESUME_AFTER_SUDDEN_END } from '../src/core/upgrade-drain.js';
import { MachineReport, machineTynnCalls } from '../src/main/managed-machine.js';
import { startBeat } from '../src/main/safe-mode-beat.js';
import { SafeMode } from '../src/main/safe-mode-host.js';
import { restoreAfterRelaunch } from '../src/main/relaunch-restore.js';
import { comeBackAfterSuddenEnd } from '../src/main/sudden-end.js';
import { Store } from '../src/main/store.js';

/*
 * A CLOUD WORKSTATION THAT ENDED SUDDENLY GOES ON BY ITSELF (Tynn #1618). Nobody sits at it, so after ONE sudden end its host starts
 * as always and its agents go on; safe mode is for one that ends again within ten minutes. A person's own computer is as before.
 */

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const folder = (): string => { const d = mkdtempSync(join(tmpdir(), 'sudden-end-')); dirs.push(d); return d; };
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 30, 12, 0, 0);

const open = (dir: string, at: number, o: { unattended?: boolean; machineBootedAt?: number; cause?: string } = {}) => SafeMode.open(dir, {
    now: () => at, pid: 7, unattended: o.unattended ?? true, ...(o.machineBootedAt === undefined ? {} : { machineBootedAt: () => o.machineBootedAt! }), cause: () => o.cause ?? 'the host was ended',
});
/** A run that has these agents, some of them mid-turn, and is killed. */
function killed(dir: string, at: number, agents: readonly string[], midTurn: readonly string[], unattended = true): SafeMode {
    const mode = open(dir, at, { unattended });
    mode.beat(agents, midTurn);
    return mode;
}

describe('one sudden end', () => {
    it('is no safe mode: it starts as always, and says who had a session and who was mid-turn', () => {
        const dir = folder();
        killed(dir, T0, ['a', 'b'], ['a']);
        const next = open(dir, T0 + MIN);
        expect(next.active()).toBe(false);
        expect(next.comingBack()).toEqual({ running: ['a', 'b'], midTurn: ['a'] });
    });
    it('also when the whole machine went down with it, and it left no word of why', () => {
        const dir = folder();
        killed(dir, T0, ['a'], ['a']);
        const next = open(dir, T0 + 2 * MIN, { machineBootedAt: T0 + MIN, cause: 'unknown' });
        expect([next.active(), next.comingBack()]).toEqual([false, { running: ['a'], midTurn: ['a'] }]);
    });
    it('and one much later is one again', () => {
        const dir = folder();
        killed(dir, T0, ['a'], []);
        killed(dir, T0 + CRASH_LOOP_MS + MIN, ['a'], ['a']);
        const next = open(dir, T0 + CRASH_LOOP_MS + 2 * MIN);
        expect([next.active(), next.comingBack()]).toEqual([false, { running: ['a'], midTurn: ['a'] }]);
    });
    it('a clean end brings nobody back this way: that has its own record', () => {
        const dir = folder();
        killed(dir, T0, ['a'], ['a']).writeCleanExit('SIGTERM');
        const next = open(dir, T0 + MIN);
        expect([next.active(), next.comingBack()]).toEqual([false, null]);
    });
    it('the first start of all brings nobody back', () => {
        expect(open(folder(), T0).comingBack()).toBeNull();
    });
    it('a sign of life of an older Genie names nobody mid-turn', () => {
        const dir = folder();
        killed(dir, T0, ['a'], ['a']);
        writeFileSync(join(dir, ALIVE_FILE), JSON.stringify({ at: T0, pid: 7, agents: ['a'] }));
        expect(open(dir, T0 + MIN).comingBack()).toEqual({ running: ['a'], midTurn: [] });
    });
});

describe('again and again', () => {
    it('a second one within ten minutes is safe mode, with the agents listed and none brought back', () => {
        const dir = folder();
        killed(dir, T0, ['a'], ['a']);
        killed(dir, T0 + 5 * MIN, ['a', 'b'], ['a']);
        const next = open(dir, T0 + 6 * MIN);
        expect(next.view()).toMatchObject({ active: true, crashLoop: true, agents: ['a', 'b'], cause: 'the host was ended' });
        expect(next.comingBack()).toBeNull();
    });
    it('so is a start that dies before it said a word', () => {
        const dir = folder();
        killed(dir, T0, ['a'], ['a']);
        open(dir, T0 + MIN);
        expect(open(dir, T0 + 2 * MIN).active()).toBe(true);
    });
    it('it stays, restart after restart, until a person leaves it; then the next sudden end is judged anew', () => {
        const dir = folder();
        killed(dir, T0, ['a'], []);
        killed(dir, T0 + MIN, ['a'], []);
        const held = open(dir, T0 + 2 * MIN);
        held.writeCleanExit('SIGTERM');
        const again = open(dir, T0 + 30 * MIN);
        expect(again.active()).toBe(true);
        again.leave();
        expect(again.active()).toBe(false);
        again.beat(['a'], ['a']);
        expect(open(dir, T0 + 31 * MIN).comingBack()).toEqual({ running: ['a'], midTurn: ['a'] });
    });
});

describe('a person’s own computer is as before', () => {
    it('one sudden end is safe mode, and nobody is brought back', () => {
        const dir = folder();
        killed(dir, T0, ['a'], ['a'], false);
        const next = open(dir, T0 + MIN, { unattended: false });
        expect(next.view()).toMatchObject({ active: true, crashLoop: false, agents: ['a'] });
        expect(next.comingBack()).toBeNull();
    });
    it('and its machine going down is no crash of Genie, and brings nobody back', () => {
        const dir = folder();
        const run = SafeMode.open(dir, { now: () => T0, pid: 7 });
        run.beat(['a']);
        // No crash record: the cause is not known.
        const next = SafeMode.open(dir, { now: () => T0 + 2 * MIN, pid: 8, machineBootedAt: () => T0 + MIN, cause: () => 'unknown' });
        expect([next.active(), next.comingBack()]).toEqual([false, null]);
    });
    it('its sign of life is the same file', () => {
        const dir = folder();
        SafeMode.open(dir, { now: () => T0, pid: 7 }).beat(['a']);
        expect(JSON.parse(readFileSync(join(dir, ALIVE_FILE), 'utf8'))).toEqual({ at: T0, pid: 7, agents: ['a'] });
    });
});

describe('the sign of life', () => {
    it('is written when a turn begins and when it ends, not at every word in between', () => {
        let tell = () => {};
        const s = { started: ['a', 'b'], midTurn: [] as string[] }, beats: unknown[] = [];
        const stop = startBeat({ started: () => s.started, midTurn: () => s.midTurn, onChange: (l) => { tell = l; return () => {}; }, beat: (ids, midTurn) => { beats.push([ids, midTurn]); }, every: () => () => {} });
        s.midTurn = ['a']; tell(); tell(); tell();
        s.midTurn = []; tell(); tell();
        stop();
        expect(beats).toEqual([[['a', 'b'], []], [['a', 'b'], ['a']], [['a', 'b'], []]]);
    });
});

describe('who comes back', () => {
    const rig = async () => {
        const home = folder(), store = new Store(home), starts: Array<[string, boolean]> = [];
        const restore = async () => {
            const waits: Array<() => Promise<void>> = [];
            await restoreAfterRelaunch({
                safeMode: () => false, pending: () => store.beginRestore(), started: async (id) => { await store.restoreStarted(id); },
                schedule: (fn) => { waits.push(fn); }, start: async (id, resume) => { starts.push([id, resume]); },
            });
            for (const w of waits) await w();
        };
        return { store, starts, restore };
    };
    it('each once, the one that was mid-turn told to go on, and the next start brings back nobody', async () => {
        const t = await rig();
        await comeBackAfterSuddenEnd(t.store, { running: ['a', 'b'], midTurn: ['a'] });
        await t.restore();
        await t.restore();
        expect(t.starts).toEqual([['a', true], ['b', false]]);
    });
    it('together with those a stop had written down before it was cut short, still each once', async () => {
        const t = await rig();
        await t.store.writeRunningAtQuit(['a', 'c']);
        await t.store.writeInterruptedAtQuit(['a']);
        await comeBackAfterSuddenEnd(t.store, { running: ['a', 'b'], midTurn: ['a'] });
        await t.restore();
        expect(t.starts.map(([id]) => id).sort()).toEqual(['a', 'b', 'c']);
        expect(t.starts.find(([id]) => id === 'a')).toEqual(['a', true]);
    });
    it('nobody, when there was no sudden end', async () => {
        const t = await rig();
        await comeBackAfterSuddenEnd(t.store, null);
        await t.restore();
        expect(t.starts).toEqual([]);
    });
});

describe('an agent the person stopped', () => {
    it('is off the sign of life at the press, before its process has ended: a kill in between does not bring it back', () => {
        const dir = folder();
        const mode = open(dir, T0), running = new Set(['a', 'b']);
        let tell = () => {};
        const stop = startBeat({ started: () => [...running], midTurn: () => [...running], onChange: (l) => { tell = l; return () => {}; }, beat: (ids, midTurn) => { mode.beat(ids, midTurn); }, every: () => () => {} });
        running.delete('a'); tell();
        stop();
        expect(open(dir, T0 + MIN).comingBack()).toEqual({ running: ['b'], midTurn: ['b'] });
    });
});

describe('what Tynn is told (Tynn #1650)', () => {
    const settle = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
    it('each sudden end and safe mode on and off, each with a later order; a start after a clean end says the same again', () => {
        const dir = folder();
        const first = killed(dir, T0, ['a'], []).suddenEnds()!;
        expect(first).toEqual({ order: T0, safeMode: false, ends: [] });
        const second = killed(dir, T0 + 5 * MIN, ['a'], []).suddenEnds()!;
        expect(second).toEqual({ order: T0 + 5 * MIN, safeMode: false, ends: [T0] });
        const held = open(dir, T0 + 6 * MIN), on = held.suddenEnds()!;
        expect(on).toEqual({ order: T0 + 6 * MIN, safeMode: true, ends: [T0, T0 + 5 * MIN] });
        held.writeCleanExit('SIGTERM');
        const again = open(dir, T0 + 20 * MIN);
        expect(again.suddenEnds()).toEqual({ ...on, order: T0 + 20 * MIN });
        again.leave();
        expect(again.suddenEnds()).toEqual({ order: T0 + 20 * MIN + 1, safeMode: false, ends: [T0, T0 + 5 * MIN] });
    });
    it('two changes in one moment, or with the clock put back a little, still have their order; one from a clock that was far ahead is not followed', () => {
        const dir = folder();
        killed(dir, T0, ['a'], []); killed(dir, T0, ['a'], []);
        const held = open(dir, T0 - MIN);
        expect(held.suddenEnds()).toMatchObject({ order: T0 + 2, safeMode: true });
        held.leave();
        expect(held.suddenEnds()).toMatchObject({ order: T0 + 3, safeMode: false });
        held.writeCleanExit('SIGTERM');
        const file = join(dir, 'safe-mode.json');
        writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), changedAt: T0 + 24 * 60 * MIN }));
        killed(dir, T0 + MIN, ['a'], []);
        expect(open(dir, T0 + 2 * MIN).suddenEnds()!.order).toBe(T0 + 2 * MIN);
    });
    /** Tynn as it takes them: no order and no time from more than 5 minutes ahead of its own clock, and what is not later than what it has is answered as taken and dropped. */
    const tynn = (clock: { tynn: number; down?: boolean }) => {
        const has: { order: number; safeMode: boolean; ends: readonly number[] }[] = [], waits: Array<() => void> = [];
        const report = (mode: SafeMode, beforeAnswer = () => {}) => new MachineReport({
            workstationId: () => 'w', what: () => mode.suddenEnds()!, schedule: (_ms, fn) => { waits.push(fn); return () => { waits.splice(waits.indexOf(fn), 1); }; },
            say: async (_id, ends) => {
                if (clock.down === true || Math.max(ends.order, ...ends.ends) > clock.tynn + 5 * MIN) return false;
                if (ends.order > (has.at(-1)?.order ?? 0)) has.push(ends);
                beforeAnswer();
                mode.told(ends.order);
                return true;
            },
        });
        return { has, waits, report };
    };
    /** A cloud workstation in safe mode whose clock can be set. */
    const inSafeMode = (clock: { here: number }) => {
        const dir = folder();
        killed(dir, clock.here - 3 * MIN, ['a'], []); killed(dir, clock.here - 2 * MIN, ['a'], []);
        return { dir, mode: SafeMode.open(dir, { now: () => clock.here, pid: 1, unattended: true }) };
    };
    it('its clock was ahead, Tynn took that, and the clock is set back behind Tynn’s: leaving safe mode still reaches the owner, after a restart too', async () => {
        for (const restart of [false, true]) {
            const clock = { tynn: T0, here: T0 + 4 * MIN }, t = tynn(clock), { dir, mode } = inSafeMode(clock);
            t.report(mode).check(); await settle();
            expect(t.has.map((e) => [e.order, e.safeMode])).toEqual([[T0 + 4 * MIN, true]]); // CONTROL: it was taken
            clock.here = T0 - 2 * MIN;
            if (restart) mode.writeCleanExit('SIGTERM');
            const now = restart ? SafeMode.open(dir, { now: () => clock.here, pid: 1, unattended: true }) : mode;
            now.leave(); t.report(now).check(); await settle();
            expect(t.has.at(-1)).toMatchObject({ order: T0 + 4 * MIN + (restart ? 2 : 1), safeMode: false });
            expect(t.waits).toEqual([]);
        }
    });
    it('its clock is behind what Tynn last took, and the answer to what the start said is lost: leaving safe mode still has a later order, each change its own', () => {
        const clock = { here: T0 + 4 * MIN }, { dir, mode } = inSafeMode(clock);
        mode.told(mode.suddenEnds()!.order);
        mode.writeCleanExit('SIGTERM');
        clock.here = T0 - 2 * MIN;
        const again = SafeMode.open(dir, { now: () => clock.here, pid: 1, unattended: true });
        const on = again.suddenEnds()!;
        expect(on).toMatchObject({ order: T0 + 4 * MIN + 1, safeMode: true });
        expect(again.suddenEnds()).toEqual(on); // asked again without a change, it says the same
        again.leave();
        expect(again.suddenEnds()).toMatchObject({ order: T0 + 4 * MIN + 2, safeMode: false });
    });
    it('its clock was so far ahead that Tynn took nothing: once it is set right the same thing is said with an order and times of now, and what comes after it too', async () => {
        const clock = { tynn: T0, here: T0 + 60 * MIN }, t = tynn(clock), { dir, mode } = inSafeMode(clock);
        t.report(mode).check(); await settle();
        expect([t.has, t.waits.length]).toEqual([[], 1]); // CONTROL: it was refused
        clock.tynn = clock.here = T0 + MIN;
        t.waits.shift()!(); await settle();
        expect(t.has.map((e) => [e.order, e.safeMode])).toEqual([[T0 + MIN, true]]);
        expect(JSON.parse(readFileSync(join(dir, 'safe-mode.json'), 'utf8'))).toMatchObject({ changedAt: T0 + MIN, toldOrder: T0 + MIN });
        expect(t.has.at(-1)!.ends).toEqual([T0 + MIN, T0 + MIN]);
        mode.leave(); t.report(mode).check(); await settle();
        expect(t.has.at(-1)).toMatchObject({ order: T0 + MIN + 1, safeMode: false });
    });
    it('it changed, and its clock was set back, while Tynn was still answering: the change is said with an order after the one Tynn took', async () => {
        const clock = { tynn: T0, here: T0 + 4 * MIN }, t = tynn(clock), { mode } = inSafeMode(clock);
        t.report(mode, () => { clock.here = T0 - 2 * MIN; mode.leave(); }).check(); await settle();
        expect(t.has.map((e) => [e.order, e.safeMode])).toEqual([[T0 + 4 * MIN, true], [T0 + 4 * MIN + 1, false]]);
    });
    it.each([['while Tynn answers', false], ['while Tynn does not answer: it is said later, still after the newest one Tynn took', true]])('a move that goes back: what the machine it was moved to said for a while is over once the old one runs again, %s', async (_when, down) => {
        const clock: { tynn: number; down?: boolean } = { tynn: T0 }, t = tynn(clock), old = folder(), moved = folder();
        const before = killed(old, T0 - 60 * MIN, ['a'], []);
        t.report(before).check(); await settle();
        before.writeCleanExit('SIGTERM');
        cpSync(old, moved, { recursive: true });
        // Genie never comes up there, again and again.
        killed(moved, T0 + MIN, ['a'], []); killed(moved, T0 + 2 * MIN, ['a'], []);
        clock.tynn = T0 + 3 * MIN;
        t.report(open(moved, T0 + 3 * MIN)).check(); await settle();
        const newest = t.has.at(-1)!;
        expect(newest).toMatchObject({ safeMode: true, ends: [T0 + MIN, T0 + 2 * MIN] }); // CONTROL: Tynn has the new one's word
        clock.tynn = T0 + 10 * MIN; clock.down = down;
        t.report(open(old, T0 + 10 * MIN)).check(); await settle();
        if (down) {
            expect([t.has.at(-1), t.waits.length]).toEqual([newest, 1]); // CONTROL: it did not get through
            clock.down = false; clock.tynn = T0 + 40 * MIN;
            t.waits.shift()!(); await settle();
        }
        expect(t.has.at(-1)).toMatchObject({ safeMode: false, ends: [] });
        expect(t.has.at(-1)!.order).toBeGreaterThan(newest.order);
        expect(t.waits).toEqual([]);
    });
    it('only what Tynn really took counts as told: not a Tynn that does not know this machine, nor one that refused it', async () => {
        const told = async (status: number) => {
            let took = false;
            const calls = machineTynnCalls({ tynnHost: 'https://tynn.test', workstationId: 'w', authHeader: () => 'x', fetch: async () => new Response(null, { status }) });
            await calls.suddenEnds({ order: 1, safeMode: false, ends: [] }, () => { took = true; });
            return took;
        };
        expect([await told(204), await told(404), await told(422)]).toEqual([true, false, false]);
    });
    it('a person’s own computer tells nothing, and its record is as before', () => {
        const dir = folder();
        const mode = killed(dir, T0, ['a'], [], false);
        expect(mode.suddenEnds()).toBeNull();
        expect(JSON.parse(readFileSync(join(dir, 'safe-mode.json'), 'utf8'))).toEqual({ uncleanEnds: [], kept: false });
    });
    it('while Tynn cannot be reached it is said again, and what is said is what is true by then', async () => {
        const dir = folder();
        killed(dir, T0, ['a'], []); killed(dir, T0 + MIN, ['a'], []);
        const held = open(dir, T0 + 2 * MIN), said: unknown[] = [], waits: Array<() => void> = [];
        let up = false;
        const report = new MachineReport({ workstationId: () => 'w', what: () => held.suddenEnds()!, say: async (_id, ends) => { if (up) said.push(ends); return up; }, schedule: (_ms, fn) => { waits.push(fn); return () => { waits.splice(waits.indexOf(fn), 1); }; } });
        held.onChange(() => { report.check(); });
        report.check(); await settle();
        expect([said, waits.length]).toEqual([[], 1]);
        held.leave(); await settle();
        up = true; waits.shift()!(); await settle();
        expect(said).toEqual([{ order: T0 + 2 * MIN + 1, safeMode: false, ends: [T0, T0 + MIN] }]);
        expect(waits).toEqual([]);
    });
});

describe('the words', () => {
    it('the banner names the machine, and an agent is told what may have cut it off', () => {
        const dir = folder();
        killed(dir, T0, ['a'], []); killed(dir, T0 + MIN, ['a'], []);
        expect(bannerWords(open(dir, T0 + 2 * MIN).view(), () => '12:01 PM', 'render-box')).toBe('render-box stopped twice within 10 minutes, last at 12:01 PM. Nothing was started.');
        expect(RESUME_AFTER_SUDDEN_END).toMatch(/stopped suddenly.*out of memory.*Continue.*careful with the step/);
        expect(RESUME_AFTER_SUDDEN_END).not.toMatch(/quit|upgraded/);
    });
});

describe('wired in genie-host', () => {
    const host = readFileSync('src/main/genie-host.ts', 'utf8');
    it('only a cloud workstation is unattended, and only it says who is mid-turn', () => {
        expect(host).toMatch(/SafeMode\.open\(runtime, \{[^\n]*unattended: managed !== null/);
        expect(host).toMatch(/startBeat\(\{[^\n]*\.\.\.\(managed \? \{ midTurn: \(\) => host\.startedIds\(\)\.filter\(\(id\) => host\.inTurn\(id\)\) \} : \{\}\)/);
    });
    it('one that was mid-turn is told of the sudden end, also when its start did not go through', () => {
        const at = host.indexOf('const goOn = safeMode.comingBack()?.midTurn.includes(record.id) === true ? RESUME_AFTER_SUDDEN_END : RESUME_AFTER_RESTART;');
        expect(at).toBeGreaterThan(-1);
        const start = host.slice(at, at + 1600);
        expect(start).toContain("host.recordOwed(record.id, goOn, 'genie')");
        expect(start).toContain("resume ? { text: goOn, by: 'genie' } : undefined");
    });
    it('Tynn is told by a cloud workstation only, at its start and at each change', () => {
        expect(host).toMatch(/if \(managed\) \{\n\s+const endsReport = new MachineReport\([^\n]*safeMode\.suddenEnds\(\)[^\n]*\.suddenEnds\(ends, \(\) => \{ safeMode\.told\(ends\.order\); \}\)[^\n]*\n\s+safeMode\.onChange\(\(\) => \{ endsReport\.check\(\); \}\);\n\s+endsReport\.check\(\);/);
    });
    it('the window tells the banner which machine it is on', () => {
        expect(readFileSync('src/renderer/Shell.tsx', 'utf8')).toMatch(/<SafeModeBanner\n\s+view=\{snapshot\.safeMode\}\n\s+machine=\{remote\?\.host\}/);
    });
    it('who comes back is written down before the list is read for the windows and for the starts', () => {
        const at = host.indexOf('await comeBackAfterSuddenEnd(registryStore, safeMode.comingBack())');
        expect(at).toBeGreaterThan(-1);
        expect(at).toBeLessThan(host.indexOf('restoreStates.expect('));
        expect(at).toBeLessThan(host.indexOf('void restoreAfterRelaunch({'));
    });
});
