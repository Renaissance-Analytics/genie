// CI: WINDOWS ONLY (it runs vm-launcher-install.ps1's host check in Windows PowerShell 5.1)
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/*
 * THE UNINSTALL CHECK ASKS FOR THE HOST, NOT FOR A PID (Tynn #801), Windows: scripts/vm-launcher-install.ps1.
 * Gate 1216-213144-49d452 failed launcher-install with "genie-host (pid 4380) still runs after the uninstall": the host
 * with pid 4380 had been stopped and seen gone earlier in the same run, and by the check pid 4380 was VSSVC.exe. The
 * row records the host's StartTime and asks for pid AND process name AND StartTime.
 *
 * Runs the script's OWN helper (between `# >>> SAME HOST` and `# <<< SAME HOST`) in Windows PowerShell 5.1 against real
 * processes: two live node processes stand for the host and for the process that took its pid.
 */

const source = readFileSync(join(__dirname, '..', 'scripts', 'vm-launcher-install.ps1'), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('\n# >>> SAME HOST');
const end = source.indexOf('\n# <<< SAME HOST');
const helper = start > -1 && end > start ? source.slice(start + 1, end) : '';

const live = (): ChildProcess => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore', windowsHide: true });

/** Runs the helper and `body` in Windows PowerShell 5.1; returns its output lines. */
function ps(body: string): string[] {
    const dir = mkdtempSync(join(tmpdir(), 'same-host-'));
    const file = join(dir, 'check.ps1');
    writeFileSync(file, `$ErrorActionPreference = 'Continue'\n${helper}\n${body}\n`);
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
    return r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

/** Asks Test-SameHost about `pid`, with the start time of `startOf` (a pid) and the name `name`. */
const answer = (pid: number, startOf: number, name: string): string =>
    ps(`$t = (Get-Process -Id ${startOf}).StartTime; if (Test-SameHost -Id ${pid} -Start $t -Name '${name}') { 'host' } else { 'gone' }`)[0] ?? '(no answer)';

describe.skipIf(process.platform !== 'win32')('vm-launcher-install.ps1: is it still the host?', () => {
    let host: ChildProcess;
    let other: ChildProcess;

    beforeAll(async () => {
        host = live();
        await new Promise((r) => setTimeout(r, 300));
        other = live();
        await new Promise((r) => setTimeout(r, 300));
    });
    afterAll(() => {
        host?.kill();
        other?.kill();
    });

    it('CONTROL: the helper is in the script, and the two processes started at different times', () => {
        expect(helper).toMatch(/function Test-SameHost/);
        const [a, b] = ps(`(Get-Process -Id ${host.pid}).StartTime.Ticks; (Get-Process -Id ${other.pid}).StartTime.Ticks`);
        expect(a).toMatch(/^\d+$/);
        expect(b).toMatch(/^\d+$/);
        expect(b).not.toBe(a);
    }, 60_000);

    it('CONTROL: the host, by its pid, name and start time, is the host', () => {
        expect(answer(host.pid!, host.pid!, 'node')).toBe('host');
    }, 60_000);

    it('another process holding the pid is not the host (the pid was handed on)', () => {
        expect(answer(other.pid!, host.pid!, 'node')).toBe('gone');
    }, 60_000);

    it('a process of another name is not the host (VSSVC.exe took pid 4380)', () => {
        expect(answer(host.pid!, host.pid!, 'genie-host')).toBe('gone');
    }, 60_000);

    it('with no start time recorded it is never the host by its pid alone', () => {
        expect(ps(`if (Test-SameHost -Id ${host.pid} -Start $null -Name 'node') { 'host' } else { 'gone' }`)[0]).toBe('gone');
    }, 60_000);

    it('a host that stopped is gone', async () => {
        const stopped = live();
        await new Promise((r) => setTimeout(r, 300));
        const t = ps(`(Get-Process -Id ${stopped.pid}).StartTime.Ticks`)[0];
        expect(ps(`if (Test-SameHost -Id ${stopped.pid} -Start ([datetime]${t}) -Name 'node') { 'host' } else { 'gone' }`)[0]).toBe('host');
        stopped.kill();
        await new Promise((r) => stopped.once('exit', r));
        expect(ps(`if (Test-SameHost -Id ${stopped.pid} -Start ([datetime]${t}) -Name 'node') { 'host' } else { 'gone' }`)[0]).toBe('gone');
    }, 60_000);
});
