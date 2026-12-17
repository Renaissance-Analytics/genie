import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/*
 * THE UNINSTALL CHECK ASKS FOR THE HOST, NOT FOR A PID (Tynn #801), Linux: scripts/vm-launcher-install-linux.sh.
 * "genie-host still runs after the uninstall" was read from `kill -0 <pid>`, and a pid is handed to the next process once
 * the host stops. Gate 1216-213144-49d452 failed launcher-install on Windows that way (pid 4380 was VSSVC.exe); the
 * Linux twin had the same gap. The row records the host's start time and asks for pid AND start time.
 *
 * Runs the script's OWN helper (between `# >>> SAME HOST` and `# <<< SAME HOST`) in bash against real processes: two
 * live processes stand for the host and for the process that took its pid.
 */

const source = readFileSync(join(__dirname, '..', 'scripts', 'vm-launcher-install-linux.sh'), 'utf8');
const start = source.indexOf('\n# >>> SAME HOST');
const end = source.indexOf('\n# <<< SAME HOST');
const helper = start > -1 && end > start ? source.slice(start + 1, end) : '';

const live = (): ChildProcess => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
const bash = (body: string): string => spawnSync('bash', ['-c', `${helper}\n${body}`], { encoding: 'utf8' }).stdout.trim();
const answer = (pid: number, startTime: string): string => bash(`same_host ${pid} '${startTime}' && echo host || echo gone`);

describe.skipIf(process.platform !== 'linux')('vm-launcher-install-linux.sh: is it still the host?', () => {
    let host: ChildProcess;
    let other: ChildProcess;
    let hostStart = '';
    let otherStart = '';

    beforeAll(async () => {
        host = live();
        await new Promise((r) => setTimeout(r, 120));
        other = live();
        await new Promise((r) => setTimeout(r, 120));
        hostStart = bash(`proc_start ${host.pid}`);
        otherStart = bash(`proc_start ${other.pid}`);
    });
    afterAll(() => {
        host?.kill('SIGKILL');
        other?.kill('SIGKILL');
    });

    it('CONTROL: the helper is in the script, and the two processes have different start times', () => {
        expect(helper).toMatch(/same_host\(\)/);
        expect(hostStart).toMatch(/^\d+$/);
        expect(otherStart).toMatch(/^\d+$/);
        expect(otherStart).not.toBe(hostStart);
    });

    it('CONTROL: the host, by its pid and start time, is the host', () => {
        expect(answer(host.pid!, hostStart)).toBe('host');
    });

    it('another process holding the pid is not the host (the pid was handed on)', () => {
        expect(answer(other.pid!, hostStart)).toBe('gone');
    });

    it('with no start time recorded it is never the host by its pid alone', () => {
        expect(answer(host.pid!, '')).toBe('gone');
    });

    it('a host that stopped is gone', async () => {
        const stopped = live();
        await new Promise((r) => setTimeout(r, 120));
        const t = bash(`proc_start ${stopped.pid}`);
        expect(answer(stopped.pid!, t)).toBe('host');
        stopped.kill('SIGKILL');
        await new Promise((r) => stopped.once('exit', r));
        expect(answer(stopped.pid!, t)).toBe('gone');
    });
});
