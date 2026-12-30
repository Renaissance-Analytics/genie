import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ALIVE_FILE, CRASH_LOOP_MS } from '../src/core/safe-mode.js';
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

describe('wired in genie-host', () => {
    const host = readFileSync('src/main/genie-host.ts', 'utf8');
    it('only a cloud workstation is unattended, and only it says who is mid-turn', () => {
        expect(host).toMatch(/SafeMode\.open\(runtime, \{[^\n]*unattended: managed !== null/);
        expect(host).toMatch(/startBeat\(\{[^\n]*\.\.\.\(managed \? \{ midTurn: \(\) => host\.startedIds\(\)\.filter\(\(id\) => host\.inTurn\(id\)\) \} : \{\}\)/);
    });
    it('who comes back is written down before the list is read for the windows and for the starts', () => {
        const at = host.indexOf('await comeBackAfterSuddenEnd(registryStore, safeMode.comingBack())');
        expect(at).toBeGreaterThan(-1);
        expect(at).toBeLessThan(host.indexOf('restoreStates.expect('));
        expect(at).toBeLessThan(host.indexOf('void restoreAfterRelaunch({'));
    });
});
