import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { promisify } from 'node:util';
import { isThisComputer } from '../core/local-models.js';
import { resolveProgram } from '../core/program-lookup.js';
import { judge, NOTHING_SEEN, type Look, type ServerState } from '../core/server-watch.js';
import { askLocal } from './local-http.js';

/**
 * THE WATCH ON A MODEL SERVER WHILE AN AGENT'S TURN RUNS ON IT (Tynn #1610); what the looks mean is in core/server-watch.ts. The programs
 * of a server on this computer are looked at only while it does not answer: on Windows a look starts PowerShell.
 */
export interface WatchPorts {
    readonly now: () => number;
    readonly door: () => Promise<Look['door']>;
    /** Of who listens at this port of this computer. */
    readonly work: (port: number) => Promise<Look['work']>;
    readonly later: (fn: () => void, ms: number) => () => void;
}
const EVERY_MS = 5_000, DOOR_MS = 5_000;

export interface Watched {
    readonly address: string;
    readonly key?: string;
    /** The certificates to trust. Tests name theirs. */
    readonly roots?: () => readonly string[];
    /** Each time it is another state. `gone` and `hanging` are the last ones. */
    readonly seen: (state: ServerState) => void;
}

function realPorts({ address, key, roots }: Watched): WatchPorts {
    return {
        now: Date.now,
        door: async () => {
            const said = await askLocal(`${address}/v1/models`, { timeoutMs: DOOR_MS, headers: key === undefined ? {} : { authorization: `Bearer ${key}` }, ...(roots === undefined ? {} : { roots }) });
            // Any answer is one. No way to that computer for a moment is not "nobody listens there".
            return said.kind === 'answer' ? 'answers' : said.kind === 'absent' && said.how === 'refused' ? 'refused' : 'silent';
        },
        work: (port) => workBehind(port),
        later: (fn, ms) => { const t = setTimeout(fn, ms); t.unref(); return () => { clearTimeout(t); }; },
    };
}

/** Returns: stop it. */
export function watchServer(watched: Watched, ports: WatchPorts = realPorts(watched)): () => void {
    const at = new URL(watched.address), port = Number(at.port || (at.protocol === 'https:' ? 443 : 80)), here = isThisComputer(watched.address);
    let seen = NOTHING_SEEN, said = '', over = false, off = (): void => { /* nothing waits yet */ };
    const look = async (): Promise<void> => {
        const door = await ports.door(), work = door === 'silent' && here && !over ? await ports.work(port) : null;
        if (over) return;
        seen = judge(seen, { at: ports.now(), door, work });
        const { state } = seen, now = JSON.stringify(state);
        over = state.kind === 'gone' || state.kind === 'hanging';
        if (now !== said) { said = now; watched.seen(state); }
        if (!over) off = ports.later(() => void look(), EVERY_MS);
    };
    void look();
    return () => { over = true; off(); };
}

interface Program { readonly pid: number; readonly parent: number; readonly file: string; readonly usedMs: number }
/** The two servers, by where their program is. Another one at that port (a container's door) says nothing about the work behind it. */
const SERVERS = /ollama|lm[ -]?studio/i;

/** The processor time of who listens at this port of this computer, and of all it started. `null`: not known. */
export async function workBehind(port: number, programs: RegExp = SERVERS): Promise<Look['work']> {
    try {
        const { listens, all } = process.platform === 'win32' ? await onWindows(port) : process.platform === 'linux' ? onLinux(port, programs) : { listens: [], all: [] };
        const at = Date.now(), next = all.filter((p) => listens.includes(p.pid) && programs.test(p.file)), counted = new Set<number>();
        if (next.length === 0) return null;
        let usedMs = 0;
        while (next.length > 0) {
            const p = next.pop()!;
            if (counted.has(p.pid)) continue;
            counted.add(p.pid); usedMs += p.usedMs;
            next.push(...all.filter((k) => k.parent === p.pid));
        }
        return { at, usedMs };
    } catch { return null; }
}

/** A tick of /proc is a hundredth of a second on every Linux there is. */
const TICK_MS = 10;
function onLinux(port: number, programs: RegExp): { listens: number[]; all: Program[] } {
    const read = <T>(of: () => T, otherwise: T): T => { try { return of(); } catch { return otherwise; } };
    const all = readdirSync('/proc').filter((d) => /^[0-9]+$/.test(d)).flatMap((d): Program[] => {
        const stat = read(() => readFileSync(`/proc/${d}/stat`, 'latin1'), ''), f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        return stat === '' ? [] : [{ pid: Number(d), parent: Number(f[1]), file: read(() => readlinkSync(`/proc/${d}/exe`), ''), usedMs: (Number(f[11]) + Number(f[12])) * TICK_MS }];
    });
    // `sl local_address rem_address st ... inode`: 0A is "listens".
    const sockets = new Set(['tcp', 'tcp6'].flatMap((t) => read(() => readFileSync(`/proc/net/${t}`, 'latin1'), '').split('\n').slice(1).map((l) => l.trim().split(/\s+/)))
        .filter((c) => c[3] === '0A' && parseInt(c[1]!.split(':')[1]!, 16) === port).map((c) => `socket:[${c[9]!}]`));
    const listens = all.filter((p) => programs.test(p.file) && read(() => readdirSync(`/proc/${p.pid}/fd`), []).some((n) => sockets.has(read(() => readlinkSync(`/proc/${p.pid}/fd/${n}`), '')))).map((p) => p.pid);
    return { listens, all };
}

/** KernelModeTime and UserModeTime are in 100 ns. Lines and not JSON: Windows PowerShell 5.1 writes a list within a list as an object. */
const windowsLook = (port: number): string => `Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue | ForEach-Object { 'listens ' + $_.OwningProcess }; `
    + "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,ExecutablePath,KernelModeTime,UserModeTime | ForEach-Object { 'program ' + $_.ProcessId + ' ' + $_.ParentProcessId + ' ' + [int64](($_.KernelModeTime + $_.UserModeTime) / 10000) + ' ' + $_.ExecutablePath }";
async function onWindows(port: number): Promise<{ listens: number[]; all: Program[] }> {
    const { stdout } = await promisify(execFile)(resolveProgram('powershell'), ['-NoProfile', '-NonInteractive', '-Command', windowsLook(port)], { encoding: 'utf8', timeout: 20_000, maxBuffer: 16 * 1_048_576, windowsHide: true });
    const lines = stdout.split(/\r?\n/);
    return {
        listens: lines.flatMap((l) => { const m = /^listens ([0-9]+)$/.exec(l); return m ? [Number(m[1])] : []; }),
        all: lines.flatMap((l) => { const m = /^program ([0-9]+) ([0-9]+) ([0-9]+) (.*)$/.exec(l); return m ? [{ pid: Number(m[1]), parent: Number(m[2]), usedMs: Number(m[3]), file: m[4]! }] : []; }),
    };
}
