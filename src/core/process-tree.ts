import { ChildProcess, execFile, execFileSync } from 'node:child_process';
import { readdir, readlink } from 'node:fs/promises';
import { promisify } from 'node:util';
import { resolveProgram } from './program-lookup.js';

const execFileAsync = promisify(execFile);

/**
 * STOP MEANS STOP — reaping what the driver's `kill` leaves behind, without reaping the machine.
 *
 * ## What was measured, including both mistakes
 *
 * The live check first reported **2 processes surviving `stop()`**, and the obvious reading was
 * damning: `ClaudeDriver.kill(signal)` signals the DIRECT child only. That looked exactly like
 * the previous build's defect, where a stop reported success and agents kept running.
 *
 * **It was wrong.** The surviving pids CHANGED IDENTITY between consecutive scans (56372, then
 * 960): one was a pre-existing descendant of the tsx wrapper, the other was the PowerShell the
 * scan itself spawns. The measuring instrument was contaminating the measurement.
 *
 * Measured truth, 2026-10-10 (Linux): `driver.kill('SIGTERM')` terminated **all nine** provider
 * processes. On Windows it does not: prism-acp spawns the provider through `cmd.exe` and its kill
 * reaches that `cmd.exe` only — `claude.exe` and everything under it live on (VM acceptance
 * 2026-10-15; hosting review lifecycle F2, 2026-10-20). There the reap below is the mechanism.
 *
 * ## The second mistake, which cost the owner a morning
 *
 * 06:14 local, same day. `npm run verify:resume` — which reaps for real — ran on the OWNER'S
 * DESKTOP. Six minutes later Genie's host service wrote its last log line and stayed down for
 * four and a half hours, taking the terminal the work was running in with it.
 *
 * Unproven: there is no kill record, the log simply stops. But the reap is the only thing in
 * that window that kills processes by enumeration.
 *
 * **The mechanism is a property of Windows, not a bug in the walk.** WMI `ParentProcessId` is a
 * number, and Windows recycles pids, so a process whose parent has exited keeps a parent pointer
 * that can now name a different, LIVE process — ours. A walk by parent pointer alone returns
 * processes that were never ours, and `taskkill /T` took each one's whole tree.
 *
 * **So a process is known by its pid AND its start time, and the blast radius is bounded:**
 *
 *  1. **No `/T`.** Every genuine descendant is already in the set; expanding each kill into a
 *     tree only adds processes nobody verified.
 *  2. **No graft.** A process that started BEFORE its claimed parent is not its child, whatever
 *     its parent pointer says — that is exactly what a recycled pointer looks like. And a process
 *     is killed only when the reading taken just before shows the SAME process: pid, start time
 *     and image name.
 *  3. **A plausibility cap — on what ONE SESSION asks to reap.** A session that started one
 *     provider asks to reap a handful of processes; if its own subtree claims dozens, the reap is
 *     REFUSED and reported. The cap is never measured against Genie's whole tree. It was, and on
 *     the owner's desktop (165 descendants of Genie) every reap was refused, silently: every Stop
 *     and Restart left `claude.exe` alive, and a restart ran two Claudes on one conversation
 *     (hosting review lifecycle F1, 2026-10-20).
 *  4. **Never on a failed read.** A scan that cannot run is `null`, and nothing must never be
 *     read as "kill everything" — nor as "nothing is running".
 *  5. **No read at all for an empty list.**
 *
 * A defence that can kill the machine's agent host is worse than the leak it defends against.
 *
 * ## Why descendants of OUR spawn, and not "any claude"
 *
 * This runs on a workstation with other agents live. A name-matching sweep would kill a
 * colleague's work, and that has happened on this machine. The right long-term fix is upstream —
 * a driver that owns a process should own its tree (a Job Object / process group), or expose the
 * pid so a caller can — and it is asked of `prism-acp` (hosting plan P1).
 */

export interface ProcessTree {
    /**
     * One reading of every process on the machine: pid, parent, start time and image name. `null` when it could not
     * look — never an empty machine, which a caller would read as "nothing is running".
     */
    snapshot(): readonly ProcessInfo[] | null;
    /**
     * End exactly these processes, each only if the SAME process (pid, start time, name) is in `now` — a reading the
     * caller took just before. Never its tree: the caller already chose the tree. Never throws.
     *
     * The result says what happened, because a stop has to tell "reaped three" from "refused" — a stop that cannot
     * distinguish those is the promise the previous build broke.
     */
    killTree(targets: readonly ProcessInfo[], now: readonly ProcessInfo[], limit?: number): ReapResult;
    /**
     * `snapshot`, WITHOUT HOLDING THE EVENT LOOP (genie#1201): the reading a stop takes, run off main so the window keeps
     * answering while a quit or an install stops every agent. Readings asked for together are SHARED — fifteen agents
     * stopping take a few readings, not forty-five — and a shared reading always STARTED after its caller asked, so a
     * verification never sees a table read before its kill. `null` when it could not look. Absent on a tree whose OS
     * calls are synchronous only (an injected test tree): its stop stays synchronous.
     */
    read?(): Promise<readonly ProcessInfo[] | null>;
    /** `killTree`, asynchronously: the same rules (no tree, the same process only, the cap), each kill off main. */
    reap?(targets: readonly ProcessInfo[], now: readonly ProcessInfo[], limit?: number): Promise<ReapResult>;
    /**
     * WHICH PROCESSES `fn` CREATED, WITHOUT READING THE MACHINE (beta.53 freezes: a start's before/after `snapshot` was two
     * PowerShell readings on main, 2–20 s each on Windows). Runs `fn` and pushes into `sink` the pid of every child this
     * process creates while it runs — exactly the spawn's own, since nothing else runs on main inside a synchronous call.
     * What `fn` made before a throw is kept; the throw is rethrown. Present with `read`; absent on a synchronous test tree.
     */
    capture?(fn: () => void, sink: number[]): void;
}

/**
 * The folders this user's processes stand in now (Tynn #1362), so nobody's is removed from under them; `null` when that cannot be
 * read. Empty on Windows, which itself refuses to move such a folder.
 */
export async function workingFolders(): Promise<readonly string[] | null> {
    if (process.platform === 'win32') return [];
    if (process.platform === 'linux') {
        const pids = await readdir('/proc').catch(() => null);
        if (pids === null) return null;
        // One that has ended, or is another user's, cannot be read.
        const at = await Promise.all(pids.filter((name) => /^[0-9]+$/.test(name)).map((pid) => readlink(`/proc/${pid}/cwd`).catch(() => '')));
        return at.filter((path) => path !== '');
    }
    // It answers 1 when one process of many could not be read, with the others on stdout.
    const text = await execFileAsync(resolveProgram('lsof'), ['-w', '-d', 'cwd', '-Fn'], { timeout: 20_000, maxBuffer: 1 << 26 }).then((r) => String(r.stdout), (error: { stdout?: unknown }) => String(error.stdout ?? ''));
    const at = text.split('\n').filter((line) => line.startsWith('n/')).map((line) => line.slice(1));
    return at.length > 0 ? at : null;
}

/** One process as the snapshot reads it. `started` is epoch ms (Windows: CreationDate; Linux/macOS: `ps lstart`). */
export interface ProcessInfo {
    readonly pid: number;
    readonly ppid: number;
    readonly started: number;
    readonly name: string;
}

/**
 * A PROCESS WHOSE START TIME WAS NEVER READ (the machine could not be read when it was spawned). No real process has this start time, so `sameProcess` matches nothing: a record
 * with it says a provider was started and ends nothing, because a pid alone is not a process, and it may by now be someone else's.
 */
export const START_UNKNOWN = -1;
export const startTimeUnknown = (pid: number, ppid: number): ProcessInfo => ({ pid, ppid, started: START_UNKNOWN, name: 'start time unknown' });

export interface ReapResult {
    killed: number;
    /** True when the reap was declined as unsafe. `reason` says why, for a surface to report. */
    refused: boolean;
    reason?: string;
}

/** The OS calls, injected so the safety rules above are testable without touching a machine. */
export interface ProcessTreeIo {
    /** Every process on the machine. May throw; callers treat a throw as "cannot look". */
    snapshot(): ProcessInfo[];
    /** Terminate exactly this pid. Not its tree. Never throws for an already-dead pid. */
    killOne(pid: number): void;
    /** `snapshot` without blocking (execFile, not execFileSync). Both async calls present = the tree has `read`/`reap`. */
    snapshotAsync?(): Promise<ProcessInfo[]>;
    /** `killOne` without blocking. Never rejects for an already-dead pid. */
    killOneAsync?(pid: number): Promise<void>;
    /** `ProcessTree.capture`: run `fn`, pushing into `sink` the pid of each child created meanwhile. */
    captureSpawns?(fn: () => void, sink: number[]): void;
}

/**
 * How many processes ONE session may ask to reap before the request is disbelieved.
 *
 * Nine provider processes is the measured real case. The number is a judgement, and the tests pin both sides of it: a
 * six-process session reaps on a desktop with 165 other processes, a forty-process session subtree refuses.
 */
export const PLAUSIBLE_REAP = 24;

/** The same process: the pid alone is not an identity on an OS that recycles pids. */
export function sameProcess(a: ProcessInfo, b: ProcessInfo): boolean {
    return a.pid === b.pid && a.started === b.started && a.name === b.name;
}

/** `p` as it appears in `table`, if the same process is there. */
export function findIn(table: readonly ProcessInfo[], p: ProcessInfo): ProcessInfo | undefined {
    return table.find((q) => sameProcess(q, p));
}

/** Of `known`, the ones still running in `now` (the same process, not merely the same pid). */
export function stillRunning(known: readonly ProcessInfo[], now: readonly ProcessInfo[]): ProcessInfo[] {
    return known.filter((p) => findIn(now, p) !== undefined);
}

/** Processes by pid, the first of each kept: `a` then whatever of `b` is not already in it. */
export function unionOf(a: readonly ProcessInfo[], b: readonly ProcessInfo[]): ProcessInfo[] {
    const out = [...a];
    for (const p of b) if (!out.some((q) => sameProcess(q, p))) out.push(p);
    return out;
}

/** How a list of processes reads in a log line or a reason: `1234(claude.exe), 1240(node.exe)`. */
export function describeProcesses(list: readonly ProcessInfo[]): string {
    return list.map((p) => `${p.pid}(${p.name})`).join(', ');
}

/**
 * `roots` and everything under them in one reading — the tree they own AT THIS MOMENT, however its members came to be
 * there (a provider its shell launched later, a re-exec, a tool's child). A root not in the reading as the same process
 * has no tree. A child that started before its parent is not its child (a recycled parent pointer).
 */
export function subtreeOf(table: readonly ProcessInfo[], roots: readonly ProcessInfo[]): ProcessInfo[] {
    const children = new Map<number, ProcessInfo[]>();
    for (const p of table) {
        const list = children.get(p.ppid);
        if (list) list.push(p);
        else children.set(p.ppid, [p]);
    }
    const out: ProcessInfo[] = [];
    const seen = new Set<number>();
    const queue: ProcessInfo[] = roots.flatMap((r) => { const live = findIn(table, r); return live ? [live] : []; });
    while (queue.length > 0) {
        const p = queue.shift()!;
        if (seen.has(p.pid)) continue;
        seen.add(p.pid);
        out.push(p);
        for (const child of children.get(p.pid) ?? []) {
            if (child.pid !== p.pid && child.started >= p.started) queue.push(child);
        }
    }
    return out;
}

/**
 * The processes that are NEW in `after` and DIRECT children of `parentPid` — what a spawn made, and nothing a sibling
 * did in the same instant (another agent's tool, a terminal's command: those appear deeper, under their own parents).
 */
export function newChildrenOf(before: readonly ProcessInfo[], after: readonly ProcessInfo[], parentPid: number): ProcessInfo[] {
    return after.filter((p) => p.ppid === parentPid && findIn(before, p) === undefined);
}

/** Why a reap of `targets` is refused, or `null` when it may go ahead (the plausibility cap, rule 3 above). */
function refusal(targets: readonly ProcessInfo[], limit: number): ReapResult | null {
    if (targets.length <= limit) return null;
    return {
        killed: 0,
        refused: true,
        reason:
            `Refusing to reap ${targets.length} processes for one session — more than ` +
            `${limit} means its tree is not what it seems. The provider's own kill has already run.`,
    };
}

/**
 * ONE READING AT A TIME, SHARED BY EVERYONE WHO ASKED FOR IT: every caller joins the next reading, which starts once
 * the one in flight (if any) has ended and the callers of this turn of the event loop have all asked — so it began
 * after each of them asked. A failed reading is `null` for all who shared it.
 */
function sharedReader(look: () => Promise<ProcessInfo[]>): () => Promise<readonly ProcessInfo[] | null> {
    let running = false;
    let next: { promise: Promise<readonly ProcessInfo[] | null>; resolve: (r: readonly ProcessInfo[] | null) => void } | null = null;
    const pump = (): void => {
        if (running || next === null) return;
        const batch = next;
        next = null;
        running = true;
        look().then((r) => r, () => null).then((r) => {
            running = false;
            batch.resolve(r);
            if (next !== null) setTimeout(pump, 0);
        });
    };
    return () => {
        if (next === null) {
            let resolve!: (r: readonly ProcessInfo[] | null) => void;
            const promise = new Promise<readonly ProcessInfo[] | null>((r) => { resolve = r; });
            next = { promise, resolve };
            setTimeout(pump, 0);
        }
        return next.promise;
    };
}

export function makeProcessTree(io: ProcessTreeIo): ProcessTree {
    const snapshotAsync = io.snapshotAsync?.bind(io);
    const killOneAsync = io.killOneAsync?.bind(io);
    const async = snapshotAsync && killOneAsync ? {
        read: sharedReader(snapshotAsync),
        async reap(targets: readonly ProcessInfo[], now: readonly ProcessInfo[], limit = PLAUSIBLE_REAP): Promise<ReapResult> {
            if (targets.length === 0) return { killed: 0, refused: false };
            const refused = refusal(targets, limit);
            if (refused) return refused;
            // The same process in the reading taken just before, as killTree; each kill off main, together.
            const same = targets.filter((t) => findIn(now, t));
            await Promise.all(same.map((t) => killOneAsync(t.pid).catch(() => {})));
            return { killed: same.length, refused: false };
        },
        ...(io.captureSpawns ? { capture: io.captureSpawns.bind(io) } : {}),
    } : {};
    return {
        ...async,
        snapshot() {
            try {
                return io.snapshot();
            } catch {
                return null;
            }
        },

        // `limit`: the cap, `PLAUSIBLE_REAP` unless the caller's targets are each RECORDED processes (the boot sweep).
        killTree(targets, now, limit = PLAUSIBLE_REAP) {
            // Nothing to do, and no reason to read the machine to find that out.
            if (targets.length === 0) return { killed: 0, refused: false };

            const refused = refusal(targets, limit);
            if (refused) return refused;

            let killed = 0;
            for (const target of targets) {
                // The same process in a reading taken just before — a pid that exited and had its number reused would
                // otherwise be somebody else's process, and on this machine that is another agent's work.
                if (!findIn(now, target)) continue;
                io.killOne(target.pid);
                killed += 1;
            }
            return { killed, refused: false };
        },
    };
}

/**
 * Windows: ONE `Get-CimInstance Win32_Process` read, everything else in JavaScript (the old scan walked parents in
 * PowerShell, O(n²)). The scan's own PowerShell, and anything under it, is left out — THE OBSERVER EFFECT, measured
 * 2026-10-10: counting it made a clean stop look like two survivors.
 */
const WIN32_SCRIPT = [
        '$ErrorActionPreference = "Stop";',
        '"self|$PID";',
        '$epoch = New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc);',
        'Get-CimInstance Win32_Process | ForEach-Object {',
        '  $ms = 0; if ($_.CreationDate) { $ms = [long]($_.CreationDate.ToUniversalTime() - $epoch).TotalMilliseconds };',
        '  "$($_.ProcessId)|$($_.ParentProcessId)|$ms|$($_.Name)"',
        '}',
].join(' ');
const WIN32_ARGS = ['-NoProfile', '-NonInteractive', '-Command', WIN32_SCRIPT];
const WIN32_OPTIONS = { encoding: 'utf8' as const, timeout: 30_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true };

function win32Snapshot(): ProcessInfo[] {
    return parseWin32Snapshot(execFileSync(resolveProgram('powershell'), WIN32_ARGS, WIN32_OPTIONS), process.pid);
}

/**
 * WHO READS IT, WHERE A LONG-LIVED HELPER RUNS (genie-host): 1.8 to 2.2 s a launch, about 65 ms through the helper. Its failure is not the reading's: a launch still answers. The helper is left out of
 * the reading the same way a scan's own PowerShell is, by the pid the script reports.
 */
let win32Reader: ((script: string) => Promise<string>) | null = null;
export function setWin32ProcessReader(reader: ((script: string) => Promise<string>) | null): void { win32Reader = reader; }

/** The same reading, off the event loop (genie#1201). */
async function win32SnapshotAsync(): Promise<ProcessInfo[]> {
    if (win32Reader) {
        const text = await win32Reader(WIN32_SCRIPT).catch(() => null);
        if (text !== null) return parseWin32Snapshot(text, process.pid);
    }
    const { stdout } = await execFileAsync(resolveProgram('powershell'), WIN32_ARGS, WIN32_OPTIONS);
    return parseWin32Snapshot(stdout, process.pid);
}

/** The Windows scan's output, parsed: `self|<scanner pid>` then `pid|ppid|startedMs|name` per process. */
export function parseWin32Snapshot(out: string, selfPid: number): ProcessInfo[] {
    let scanner = -1;
    const rows: ProcessInfo[] = [];
    for (const line of out.split(/\r?\n/)) {
        const parts = line.trim().split('|');
        if (parts[0] === 'self') { scanner = Number(parts[1]); continue; }
        if (parts.length < 4) continue;
        const pid = Number(parts[0]);
        const ppid = Number(parts[1]);
        const started = Number(parts[2]);
        if (!Number.isFinite(pid) || !Number.isFinite(ppid) || !Number.isFinite(started)) continue;
        rows.push({ pid, ppid, started, name: parts.slice(3).join('|') });
    }
    // A reading always includes the process taking it. One that does not is not a reading.
    if (!rows.some((r) => r.pid === selfPid)) throw new Error('the process listing did not include Genie itself');
    const scan = rows.find((r) => r.pid === scanner);
    const mine = new Set(scan ? subtreeOf(rows, [scan]).map((p) => p.pid) : [scanner]);
    return rows.filter((r) => !mine.has(r.pid));
}

/**
 * Linux and macOS: one `ps` (no shell — the old scan ran a login shell per descendant, recursively, which cost seconds
 * per stop). `lstart` is the start time to the second, in the C locale. The `ps` itself is left out.
 */
const PS_ARGS = ['-A', '-o', 'pid=,ppid=,stat=,lstart=,comm='];
const psOptions = () => ({ encoding: 'utf8' as const, timeout: 20_000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C', LANG: 'C' } });

function posixSnapshot(): ProcessInfo[] {
    return parsePosixSnapshot(execFileSync(resolveProgram('ps'), PS_ARGS, psOptions()), process.pid);
}

/** The same reading, off the event loop (genie#1201). */
async function posixSnapshotAsync(): Promise<ProcessInfo[]> {
    const { stdout } = await execFileAsync(resolveProgram('ps'), PS_ARGS, psOptions());
    return parsePosixSnapshot(stdout, process.pid);
}

/**
 * `ps -A -o pid=,ppid=,stat=,lstart=,comm=` parsed; the `ps` this process ran is left out. So is a process that HAS ENDED
 * and that its parent never collected (state Z, or X): it holds no program and no file, only its number, and no signal ends
 * it. In a container whose first program collects nothing (measured 2026-12-29) it stayed for good, and an agent whose
 * processes had all ended was never started again. `Zl` is not one: its main thread ended and its other threads still run.
 */
export function parsePosixSnapshot(out: string, selfPid: number): ProcessInfo[] {
    const rows: ProcessInfo[] = [];
    for (const line of out.split('\n')) {
        const m = /^\s*(\d+)\s+(\d+)\s+(?!X|Z(?!\S*l))\S+\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/.exec(line);
        if (!m) continue;
        const started = Date.parse(m[3]!);
        rows.push({ pid: Number(m[1]), ppid: Number(m[2]), started: Number.isFinite(started) ? started : 0, name: m[4]!.trim() });
    }
    if (!rows.some((r) => r.pid === selfPid)) throw new Error('the process listing did not include Genie itself');
    return rows.filter((r) => !(r.ppid === selfPid && /(^|\/)ps$/.test(r.name)));
}

/**
 * The children THIS process creates while `fn` runs: Node's `child_process` creates every child through
 * `ChildProcess.prototype.spawn` (spawn, execFile and fork included, whatever module imported them), and the pid is set
 * when it returns. Hooked for the length of the synchronous call only, restored on every path.
 */
function captureChildSpawns(fn: () => void, sink: number[]): void {
    const proto = ChildProcess.prototype as unknown as { spawn: (...args: unknown[]) => unknown };
    const original = proto.spawn;
    proto.spawn = function capturing(this: ChildProcess, ...args: unknown[]): unknown {
        const result = original.apply(this, args);
        if (typeof this.pid === 'number') sink.push(this.pid);
        return result;
    };
    try {
        fn();
    } finally {
        proto.spawn = original;
    }
}

export const systemProcessTree: ProcessTree = makeProcessTree({
    captureSpawns: captureChildSpawns,
    snapshot: () => (process.platform === 'win32' ? win32Snapshot() : posixSnapshot()),
    snapshotAsync: () => (process.platform === 'win32' ? win32SnapshotAsync() : posixSnapshotAsync()),
    // The same kill as killOne below — one pid, never `/T` — without holding the event loop.
    killOneAsync: async (pid) => {
        try {
            if (process.platform === 'win32') await execFileAsync(resolveProgram('taskkill'), ['/PID', String(pid), '/F'], { timeout: 20_000, windowsHide: true });
            else process.kill(pid, 'SIGKILL');
        } catch {
            // Already gone is the common case and is a success, not an error.
        }
    },

    killOne: (pid) => {
        try {
            if (process.platform === 'win32') {
                /*
                 * NO `/T`, and that is the whole correction.
                 *
                 * `/T` takes the pid's entire tree, so one wrongly-enumerated pid becomes
                 * everything beneath it — which is how a reap of one provider can reach an
                 * unrelated service. Every genuine descendant is already in the verified set,
                 * so the tree flag adds only processes nobody checked.
                 */
                execFileSync(resolveProgram('taskkill'), ['/PID', String(pid), '/F'], { stdio: 'ignore', timeout: 20_000, windowsHide: true });
            } else {
                process.kill(pid, 'SIGKILL');
            }
        } catch {
            // Already gone is the common case and is a success, not an error.
        }
    },
});
