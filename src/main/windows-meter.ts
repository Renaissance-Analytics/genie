import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { renameOverSync } from '../core/atomic-rename.js';
import { maskCommand } from '../core/command-mask.js';
import type { RawGroup, RawProcess, RawReading } from '../core/load-attribution.js';
import type { LoadReader, PutAnswer } from './load-reader.js';

/**
 * WINDOWS (Tynn #1439): the launcher's `meter` (native/launcher/src/meter.rs), one child of this host for its whole life. It counts with a
 * job around each thing Genie starts, so a program of ten milliseconds is in the numbers; it changes nothing for those programs, and
 * nothing of them ends when it does.
 */

export interface MeterChild {
    readonly stdin: Writable | null;
    readonly stdout: Readable | null;
    kill(): boolean;
    on(event: 'exit' | 'error', listener: (arg: unknown) => void): unknown;
}

const NOBODY: PutAnswer = { ok: false, why: 'the counter is not running', had: 0 };
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export class WindowsMeter implements LoadReader {
    readonly countsTrees = true;
    #child: MeterChild | null = null;
    #run = 0;
    readonly #asked = new Map<string, (answer: PutAnswer) => void>();
    readonly #owned = new Map<string, (late: boolean) => void>();
    #commands = new Map<string, string | null>();
    #examples = new Map<string, string>();

    constructor(private readonly startChild: () => MeterChild) {}

    start(on: Parameters<LoadReader['start']>[0]): void {
        const run = `w${(this.#run += 1)}`;
        const child = this.startChild();
        this.#child = child;
        this.#commands = new Map();
        const ended = (why: string): void => {
            if (this.#child !== child) return;
            this.#child = null;
            for (const answer of this.#asked.values()) answer(NOBODY);
            this.#asked.clear();
            for (const answer of this.#owned.values()) answer(false);
            this.#owned.clear();
            on.ended(why);
        };
        child.on('error', (e) => ended(e instanceof Error ? e.message : String(e)));
        child.on('exit', (code) => ended(`it exited (${String(code)})`));
        child.stdin?.on('error', () => { /* its exit says it */ });
        createInterface({ input: child.stdout! }).on('line', (line) => {
            if (this.#child !== child) return;
            let v: Record<string, unknown>;
            try { v = JSON.parse(line) as Record<string, unknown>; } catch { return; }
            if (typeof v['put'] === 'string') {
                this.#asked.get(v['put'])?.({ ok: v['ok'] === true, why: typeof v['error'] === 'string' ? v['error'] : null, had: Array.isArray(v['had']) ? v['had'].length : 0 });
                this.#asked.delete(v['put']);
                return;
            }
            if (typeof v['own'] === 'string') {
                const key = `${v['own']}/${String(v['pid'])}`;
                this.#owned.get(key)?.(v['late'] === true);
                this.#owned.delete(key);
                return;
            }
            if (!Array.isArray(v['processes'])) return;
            for (const [pid, started, text] of (v['commands'] ?? []) as [number, number, string | null][]) this.#commands.set(`${pid}@${started}`, text === null ? null : maskCommand(text));
            const processes = (v['processes'] as [number, number, number, number, number, string][]).map(([pid, parent, startedAtMs, cpuMs, memoryBytes, name]): RawProcess =>
                ({ pid, parent, startedAtMs, cpuMs, memoryBytes, name, system: (this.#commands.get(`${pid}@${startedAtMs}`) ?? null) === null }));
            const there = new Set(processes.map((p) => `${p.pid}@${p.startedAtMs}`));
            for (const id of this.#commands.keys()) if (!there.has(id)) this.#commands.delete(id);
            const commands = this.#commands;
            // The same few lines come again with every reading.
            const before = this.#examples, examples = (this.#examples = new Map<string, string>());
            const masked = (line: string): string => { const m = examples.get(line) ?? before.get(line) ?? maskCommand(line); examples.set(line, m); return m; };
            const reading: RawReading = {
                run, atMs: num(v['at']), cores: num(v['cores']), busyMs: num(v['busy']), memoryBytes: num(v['memory']), memoryUsedBytes: num(v['used']), processes,
                groups: ((v['groups'] ?? []) as Record<string, unknown>[]).map((g): RawGroup => ({
                    key: String(g['key']), cpuMs: num(g['cpu']), started: num(g['started']), missed: num(g['missed']), live: (g['live'] ?? []) as number[], ...(g['claimed'] === false ? { waiting: true } : {}),
                    ended: ((g['ended'] ?? []) as [string, number, number, string | null][]).map(([name, count, cpuMs, example]) => ({ name, count, cpuMs, example: example === null ? null : masked(example) })),
                })),
                commandOf: (pid, startedAtMs) => commands.get(`${pid}@${startedAtMs}`) ?? null,
                notSeen: processes.some((p) => /^vmmem/i.test(p.name)) ? ['what runs in Docker or WSL is one program here (vmmem), without the names of its programs'] : [],
            };
            // Nothing that goes wrong with a number may reach the host this runs in.
            try { on.reading(reading); } catch (error) { child.stdin?.end(); ended(error instanceof Error ? error.message : String(error)); }
        });
    }

    put(key: string, pid: number, split: boolean): Promise<PutAnswer> {
        if (!this.#child) return Promise.resolve(NOBODY);
        return new Promise((done) => { this.#asked.set(key, done); this.#say({ put: pid, key, split }); });
    }
    own(key: string, pid: number): Promise<boolean> {
        if (!this.#child) return Promise.resolve(false);
        return new Promise((done) => { this.#owned.set(`${key}/${pid}`, done); this.#say({ own: key, pid }); });
    }
    drop(key: string): void { this.#say({ drop: key }); }
    stop(): void { const child = this.#child; this.#child = null; child?.stdin?.end(); }

    #say(v: Record<string, unknown>): void { this.#child?.stdin?.write(`${JSON.stringify(v)}\n`); }
}

/**
 * Its own copy of the launcher's program: the launcher sets its own file aside when it updates itself, and Windows does not delete a file
 * that runs, so a counter that ran from there would stand in the way of the update after that.
 */
export function meterProgram(launcher: string, folder: string): string {
    const name = `genie-meter-${createHash('sha256').update(readFileSync(launcher)).digest('hex').slice(0, 16)}.exe`;
    const path = join(folder, name);
    mkdirSync(folder, { recursive: true });
    if (!existsSync(path)) {
        const part = `${path}.${process.pid}.part`;
        copyFileSync(launcher, part);
        try { renameOverSync(part, path); } catch (error) { rmSync(part, { force: true }); if (!existsSync(path)) throw error; }
    }
    for (const old of readdirSync(folder)) if (old !== name && old.startsWith('genie-meter-')) { try { rmSync(join(folder, old), { force: true }); } catch { /* another host's counter runs from it */ } }
    return path;
}

export const startMeter = (program: string): MeterChild => spawn(program, ['meter'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
