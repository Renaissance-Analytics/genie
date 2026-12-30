import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { restoresAtBoot } from '../src/main/boot-restore-owner.js';
import { classifyDataPath, MACHINE_MARK_FILE } from '../src/main/data-root.js';
import { MACHINE_STATUS_MS, startMachineStatus, type MachineStatusNow } from '../src/main/managed-status.js';

/*
 * A CLOUD WORKSTATION IS RESTARTED BY WHAT KEEPS IT (Tynn #1567): no launcher and no window is there. So its host records who
 * ran, starts them again by itself, and keeps a file that says how it is, for the program that started it.
 */

const dirs: string[] = [];
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const NOW: MachineStatusNow = { relay: 'reachable', signedIn: true, why: null, agentsWorking: 0, terminals: 0, safeMode: false };

function rig(write?: (file: string, text: string) => Promise<void>) {
    const files: string[] = [], texts: string[] = [], log: string[] = [], waits: number[] = [];
    let due: (() => void) | null = null, at = 1000;
    const s = { now: NOW };
    const stop = startMachineStatus({
        file: '/run/workstation-status.json', pid: 42, version: '2.0.0', read: () => s.now, now: () => at,
        write: write ?? (async (file, text) => { files.push(file); texts.push(text); }),
        schedule: (ms, fn) => { waits.push(ms); due = fn; return () => { due = null; }; }, log: (line) => log.push(line),
    });
    return { s, files, texts, log, waits, stop, due: () => due !== null, tick: async () => { at += MACHINE_STATUS_MS; const f = due; due = null; f?.(); await settle(); } };
}

describe('how the machine is, for the program that keeps it', () => {
    it('in a file of its own: the mark of which machine this is is not written over, or every restart would be taken for a move', () => {
        // The name the host really gives it.
        const name = readFileSync('src/main/genie-host.ts', 'utf8').split('startMachineStatus({')[1]?.match(/file: join[(]runtime, '([^']+)'[)]/)?.[1];
        expect(name).toBe('workstation-status.json');
        expect(`runtime/${name}`).not.toBe(MACHINE_MARK_FILE);
        expect(classifyDataPath(`runtime/${name}`)?.kind).toBe('machine');
    });

    it('its host says there that its agents wait for a person, after an end that was none', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8').split('startMachineStatus({')[1]?.split('});')[0]).toContain('safeMode: safeNow()');
    });
    it('written at once and again and again, with the time, so that one that hangs is seen to', async () => {
        const t = rig(); await settle();
        t.s.now = { ...NOW, signedIn: false, why: 'Tynn did not answer', agentsWorking: 2, terminals: 1, safeMode: true };
        await t.tick();
        expect(t.files).toEqual(['/run/workstation-status.json', '/run/workstation-status.json']);
        expect(t.texts.map((x) => JSON.parse(x) as unknown)).toEqual([
            { v: 1, pid: 42, version: '2.0.0', at: 1000, ...NOW },
            { v: 1, pid: 42, version: '2.0.0', at: 1000 + MACHINE_STATUS_MS, relay: 'reachable', signedIn: false, why: 'Tynn did not answer', agentsWorking: 2, terminals: 1, safeMode: true },
        ]);
        expect(t.waits).toEqual([MACHINE_STATUS_MS, MACHINE_STATUS_MS]);
    });
    it('a disk that refuses is said once, and it goes on; the next is not begun while one is being written', async () => {
        let fail = true, begun = 0, free: () => void = () => {};
        const t = rig(async () => { begun += 1; if (fail) throw new Error('disk full'); await new Promise<void>((r) => { free = r; }); });
        await settle(); await t.tick();
        expect(t.log).toEqual(['machine status: could not be written: disk full']);
        fail = false; await t.tick();
        expect([begun, t.due()]).toEqual([3, false]);
        free(); await settle();
        expect(t.due()).toBe(true);
    });
    it('stopped: writes no more, not even after one that was under way', async () => {
        let free: () => void = () => {};
        const t = rig(() => new Promise<void>((r) => { free = r; }));
        await settle(); t.stop(); free(); await settle();
        expect(t.due()).toBe(false);
    });
    it('on a disk: a whole file, readable by this user only', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-status-')); dirs.push(dir);
        const file = join(dir, 'workstation-status.json');
        const stop = startMachineStatus({ file, pid: 7, version: '2.0.0', read: () => NOW, schedule: () => () => {}, log: () => {} });
        await expect.poll(() => readFile(file, 'utf8').then((x) => (JSON.parse(x) as { pid: number }).pid, () => null)).toBe(7);
        if (process.platform !== 'win32') expect((await stat(file)).mode & 0o077).toBe(0);
        stop();
    });
});

describe('its agents come back after a restart', () => {
    it('its host starts them, with no launcher and no window; a person’s computer without a launcher is as it was', () => {
        expect(restoresAtBoot('host', {}, true)).toBe(true);
        expect(restoresAtBoot('window', {}, true)).toBe(false);
        expect(restoresAtBoot('host', {}, false)).toBe(false);
        expect(restoresAtBoot('window', {}, false)).toBe(true);
    });
    it('genie-host records who ran before it stops the first of them, and the file goes with the host', async () => {
        const host = await readFile('src/main/genie-host.ts', 'utf8');
        const end = host.slice(host.indexOf('async function shutdown(why: string)'));
        const at = (text: string) => { const i = end.indexOf(text); expect(i, text).toBeGreaterThan(0); return i; };
        expect(at('\n            await recordBeforeStop(recordAtStop, ')).toBeLessThan(at('host.stopAll()'));
        // One record for every host, a cloud workstation's too, and with its limit (Tynn #1602).
        expect([host.split('recordShutdown(').length, host.split('recordBeforeStop(').length]).toEqual([2, 2]);
        expect(at('stopMachineStatus()')).toBeLessThan(at('host.stopAll()'));
        expect(host).toContain("restoresAtBoot('host', process.env, managed !== null)");
        expect(host.indexOf('startMachineStatus({')).toBeGreaterThan(host.indexOf('say(`serving ${endpoint}'));
    });
});
