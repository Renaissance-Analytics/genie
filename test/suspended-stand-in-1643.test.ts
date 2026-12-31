import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clearSuspended, leftSuspended, machinePorts, type Left } from '../scripts/suspended-stand-in.mjs';

/** What a row may clear away after its Genie has ended, and what stays and makes it red (Tynn #1643). */
const FILE = 'C:/tmp/run-1/claude-1070.mjs';
const LEFT: Left = { pid: 40, ppid: 30, created: 1_000, cmd: `"C:/genie/electron.exe" ${FILE} auth status --json`, cpu: 0, threads: 1, suspended: 1 };
/** Every process there is: the check itself, and what is left. */
const rows = (over: Partial<Left> = {}, ...more: Left[]): Left[] => [{ pid: 1, ppid: 0, created: 1, cmd: 'node.exe row.mjs', cpu: 9, threads: 4, suspended: 0 }, { ...LEFT, ...over }, ...more];
const PARENT: Left = { pid: 30, ppid: 1, created: 900, cmd: 'prism-acp-supervisor.exe', cpu: 1, threads: 3, suspended: 0 };

describe('what is taken for it', () => {
    it('the stand-in by its full path, asleep since it was made, its parent gone', () => { expect(leftSuspended(rows(), FILE).map((r) => r.pid)).toEqual([40]); });
    it('also in quotes, and where its parent’s number was given to a later process', () => {
        expect(leftSuspended(rows({ cmd: `"C:/genie/electron.exe" "${FILE}" auth status` }), FILE)).toHaveLength(1);
        expect(leftSuspended(rows({}, { ...PARENT, created: 5_000 }), FILE)).toHaveLength(1);
    });
    it.each<[string, Left[]]>([
        ['one that runs', rows({ suspended: 0 })],
        ['one with a thread that runs', rows({ threads: 2, suspended: 1 })],
        ['one whose threads are not known', rows({ threads: 0, suspended: 0 })],
        ['one that has worked', rows({ cpu: 1 })],
        ['one whose parent lives', rows({}, PARENT)],
        ['another stand-in of that name', rows({ cmd: LEFT.cmd.replace('run-1', 'run-2') })],
        ['one that only names a file beside it', rows({ cmd: LEFT.cmd.replace('.mjs', '.mjs.log') })],
        ['the real program', rows({ cmd: '"C:/tools/claude.exe" auth status --json' })],
    ])('never %s', (_what, table) => { expect(leftSuspended(table, FILE)).toEqual([]); });
});

describe('clearing it away', () => {
    const over = (...tables: Left[][]) => { const killed: number[] = [], said: string[] = []; return { killed, said, ports: { table: async () => tables.length > 1 ? tables.shift()! : tables[0]!, kill: (pid: number) => { killed.push(pid); }, log: (line: string) => { said.push(line); } } }; };
    it('is said in one line, with how many, their numbers and whose fault it is', async () => {
        const w = over(rows({}, { ...LEFT, pid: 41 }), rows({ suspended: 0 }).slice(0, 1));
        expect(await clearSuspended(FILE, w.ports)).toBe(2);
        expect([w.killed, w.said.length]).toEqual([[40, 41], 1]);
        expect(w.said[0]).toMatch(/2 .*prism-acp.*40, 41/);
    });
    it('says nothing and ends nothing where there is none, or only one that runs', async () => {
        for (const table of [rows().slice(0, 1), rows({ suspended: 0 })]) { const w = over(table); expect([await clearSuspended(FILE, w.ports), w.killed, w.said]).toEqual([0, [], []]); }
    });
});

/** On Windows itself: one made asleep by a process that then ends is cleared; one that runs, its parent gone too, is refused and stays. */
describe.runIf(process.platform === 'win32')('on Windows', () => {
    it('clears the one that sleeps and refuses the one that runs', { timeout: 120_000 }, async () => {
        const dir = mkdtempSync(join(tmpdir(), 'left-')), file = join(dir, 'claude-1070.mjs'), make = join(dir, 'make.ps1');
        writeFileSync(file, 'setInterval(() => {}, 1000);');
        writeFileSync(make, MAKE);
        const made = (asleep: boolean): number => {
            const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', make, '-Command_', `"${process.execPath}" "${file}" auth status --json`, '-Flags', asleep ? '4' : '0'], { encoding: 'utf8', timeout: 60_000 });
            const pid = Number(/PID ([0-9]+)/.exec(r.stdout)?.[1]);
            if (!pid) throw new Error(`${r.stdout} ${r.stderr}`);
            return pid;
        };
        const lives = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
        const sleeps = made(true), runs = made(false), child = spawn(process.execPath, [file], { stdio: 'ignore' }), said: string[] = [];
        try {
            await new Promise((r) => setTimeout(r, 1_500));
            expect([sleeps, runs, child.pid!].map(lives), 'CONTROL: all three are there').toEqual([true, true, true]);
            expect(await clearSuspended(file, machinePorts((line) => { said.push(line); }))).toBe(1);
            expect([sleeps, runs, child.pid!].map(lives)).toEqual([false, true, true]);
            expect(said.join()).toContain(String(sleeps));
        } finally {
            for (const pid of [sleeps, runs, child.pid!]) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
            await new Promise((r) => setTimeout(r, 500));
            rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
        }
    });
});

/** Starts a program as prism-acp does (asleep), or running, and ends: what it started has no parent then. */
const MAKE = `param([string]$Command_, [uint32]$Flags)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Made {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Startup { public int cb; public string a, b, c; public int d, e, f, g, h, i, j, k; public short l, m; public IntPtr n, o, p, q; }
    [StructLayout(LayoutKind.Sequential)] struct Info { public IntPtr process, thread; public int pid, tid; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string app, StringBuilder line, IntPtr x, IntPtr y, bool inherit, uint flags, IntPtr env, string cwd, ref Startup s, out Info i);
    public static int Start(string line, uint flags) { var s = new Startup(); s.cb = Marshal.SizeOf(typeof(Startup)); Info i; if (!CreateProcessW(null, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, false, flags | 0x08000000, IntPtr.Zero, null, ref s, out i)) throw new Exception("error " + Marshal.GetLastWin32Error()); return i.pid; }
}
'@
"PID $([Made]::Start($Command_, $Flags))"
`;
