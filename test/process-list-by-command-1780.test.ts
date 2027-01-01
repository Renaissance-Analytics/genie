import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { processesIn } from '../src/main/process-list.js';

/**
 * A PROCESS OF ANOTHER USER, WHOSE PROGRAM LINUX DOES NOT SHOW (Tynn #1780). A normal machine has many of them (those of root), so they cannot all
 * count as "could not look": then nothing was ever removed. Their command line can be read, and says the program where it names its path.
 */
let proc: string;
beforeEach(() => { proc = mkdtempSync(join(tmpdir(), 'genie-proc-')); });
afterEach(() => { rmSync(proc, { recursive: true, force: true }); });
/** No `exe` in it: as unreadable as one of another user. */
const put = (pid: number, ...args: string[]): void => { mkdirSync(join(proc, String(pid))); writeFileSync(join(proc, String(pid), 'cmdline'), args.map((a) => `${a}\0`).join('')); writeFileSync(join(proc, String(pid), 'stat'), `${pid} (x) S 1 1`); };

it('it is listed by the path its command line begins with, only for who asks for that', () => {
    put(20, '/t/24/bin/node', 'work.js'); put(21, 'sshd: genie [priv]'); put(22);
    expect(processesIn(proc)).toEqual([]);
    expect(processesIn(proc, true)).toEqual([{ pid: 20, parentPid: 1, executable: '/t/24/bin/node', commandLine: '/t/24/bin/node work.js' }]);
});
