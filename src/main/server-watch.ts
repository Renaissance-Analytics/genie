import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { promisify } from 'node:util';
import type { RawReading } from '../core/load-attribution.js';
import { isThisComputer } from '../core/local-models.js';
import { resolveProgram } from '../core/program-lookup.js';
import { judge, NOTHING_SEEN, type Look, type ServerState } from '../core/server-watch.js';
import { askLocal } from './local-http.js';

/**
 * THE WATCH ON A MODEL SERVER WHILE AN AGENT'S TURN RUNS ON IT (Tynn #1610); what the looks mean is in core/server-watch.ts. The programs
 * of a server on this computer are looked at only while it does not answer.
 */
export type Counted = Pick<RawReading, 'atMs' | 'processes'>;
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
    /** What Genie counted last of this computer. `null`: nothing counts here. */
    readonly counted: () => Counted | null;
    /** Each time it is another state. `gone` and `hanging` are the last ones. */
    readonly seen: (state: ServerState) => void;
}

function realPorts({ address, key, roots, counted }: Watched): WatchPorts {
    return {
        now: Date.now,
        door: async () => {
            const said = await askLocal(`${address}/v1/models`, { timeoutMs: DOOR_MS, headers: key === undefined ? {} : { authorization: `Bearer ${key}` }, ...(roots === undefined ? {} : { roots }) });
            // Any answer is one. No way to that computer for a moment is not "nobody listens there".
            return said.kind === 'answer' ? 'answers' : said.kind === 'absent' && said.how === 'refused' ? 'refused' : 'silent';
        },
        work: (port) => workBehind(port, counted()),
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

/** The two servers, by the name of their program. Another one at that port (a container's door) says nothing about the work behind it. */
const SERVERS = /ollama|lm[ -]?studio|llmster/i;
/** A count older than this is no standstill of the server but of the counter. */
const OLD_MS = 30_000;

/**
 * The processor time of who listens at this port, and of all it started, from what Genie counts of this computer anyway
 * (computer-load-host.ts): a look of its own took Windows 16 seconds (measured 2026-12-30). `null`: not known.
 */
export async function workBehind(port: number, counted: Counted | null, { listens = whoListens, now = Date.now }: { readonly listens?: typeof whoListens; readonly now?: () => number } = {}): Promise<Look['work']> {
    if (counted === null || now() - counted.atMs > OLD_MS) return null;
    const pid = await listens(port, counted.processes).catch(() => null), first = counted.processes.find((p) => p.pid === pid);
    if (!first || !SERVERS.test(first.name)) return null;
    const next = [first], done = new Set<number>();
    let usedMs = 0;
    while (next.length > 0) {
        const p = next.pop()!;
        if (done.has(p.pid)) continue;
        done.add(p.pid); usedMs += p.cpuMs;
        next.push(...counted.processes.filter((k) => k.parent === p.pid));
    }
    return { at: counted.atMs, usedMs };
}

/** `netstat -ano`: who listens has no other end, whatever the word for it is in the person's language. */
export function listenerOf(netstat: string, port: number): number | null {
    for (const line of netstat.split(/\r?\n/)) {
        const c = line.trim().split(/\s+/), pid = Number(c.at(-1));
        if (c[0] === 'TCP' && c[1]?.endsWith(`:${port}`) && c[2]?.endsWith(':0') && pid > 0) return pid;
    }
    return null;
}

/** The program that listens at this port of this computer. */
export async function whoListens(port: number, processes: Counted['processes']): Promise<number | null> {
    if (process.platform === 'linux') return onLinux(port, processes);
    const run = async (program: string, args: string[]): Promise<string> => (await promisify(execFile)(program, args, { encoding: 'utf8', timeout: 5_000, maxBuffer: 16 * 1_048_576, windowsHide: true })).stdout;
    if (process.platform === 'win32') return listenerOf(await run(resolveProgram('netstat'), ['-ano']), port);
    return Number(/^p([0-9]+)$/m.exec(await run('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp']))?.[1] ?? 0) || null;
}

function onLinux(port: number, processes: Counted['processes']): number | null {
    const read = <T>(of: () => T, otherwise: T): T => { try { return of(); } catch { return otherwise; } };
    // `sl local_address rem_address st tx:rx tr:when retrnsmt uid timeout inode`: 0A is "listens".
    const doors = ['tcp', 'tcp6'].flatMap((t) => read(() => readFileSync(`/proc/net/${t}`, 'latin1'), '').split('\n').slice(1).map((l) => l.trim().split(/\s+/)))
        .filter((c) => c[3] === '0A' && parseInt(c[1]!.split(':')[1]!, 16) === port);
    if (doors.length === 0) return null;
    const sockets = new Set(doors.map((c) => `socket:[${c[9]!}]`));
    for (const d of read(() => readdirSync('/proc'), [])) {
        if (/^[0-9]+$/.test(d) && read(() => readdirSync(`/proc/${d}/fd`), []).some((n) => sockets.has(read(() => readlinkSync(`/proc/${d}/fd/${n}`), '')))) return Number(d);
    }
    // Ollama's own installer lets it run as a user of its own, whose programs' files nobody else may look at. The user of the door may be read.
    const users = new Set(doors.map((c) => Number(c[7])));
    return processes.find((p) => SERVERS.test(p.name) && users.has(read(() => statSync(`/proc/${p.pid}`).uid, -1)))?.pid ?? null;
}
