import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { zipSync } from '@particle-academy/holy-sheet';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LONGEST_READ_MS, MEASURE_EVERY_MS, MOST_READER_MB, WORKBOOK_PORT, type WorkbookReadEnd } from '../src/core/workbook-read.js';
import { ENDS_WITH_SOURCE } from '../src/main/ends-with.js';
import { WorkbookReads } from '../src/main/workbook-reads.js';
import { workbookAnswer, type WorkbookAnswer, type WorkbookQuestion } from '../src/renderer/workbook-answer.js';
import { workbookBeside } from '../src/renderer/workbook-beside.js';
import type { OpenedWorkbook } from '../src/renderer/plugin-documents.js';

/*
 * A WORKBOOK IS READ IN A PROCESS OF ITS OWN, WITH ITS OWN LIMITS OF TIME AND MEMORY (Tynn #1660). The window's main process
 * starts it, ends it, and says why it is gone.
 */
const TOO_LONG = 'This workbook takes too long to open here: Genie stopped reading it after 20 seconds.';
const TOO_MUCH = 'This workbook takes too much memory to open here: Genie stopped reading it.';
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

interface Started { port: string | null; ended: number; mb: number | null; exits(): void }
function readers() {
    const started: Started[] = [];
    const reads = new WorkbookReads<string>({
        start: () => {
            let gone = (): void => {};
            const one: Started = { port: null, ended: 0, mb: null, exits: () => { gone(); } };
            started.push(one);
            return { give: (port) => { one.port = port; }, onExit: (listener) => { gone = listener; }, memoryMb: () => one.mb, end: () => { one.ended += 1; } };
        },
    });
    return { reads, started };
}
/** What it has settled to so far, or null. */
function watched(over: Promise<WorkbookReadEnd>): { is: WorkbookReadEnd | null } {
    const seen: { is: WorkbookReadEnd | null } = { is: null };
    void over.then((end) => { seen.is = end; });
    return seen;
}

describe('the processes that read workbooks', () => {
    it('one is ended after 20 seconds, and not before', async () => {
        vi.useFakeTimers();
        const { reads, started } = readers();
        const seen = watched(reads.over(1, 'a'));
        reads.begin(1, 'a', 'port a');
        expect(started.map((s) => s.port)).toEqual(['port a']);
        await vi.advanceTimersByTimeAsync(LONGEST_READ_MS - 1);
        expect([seen.is, started[0]?.ended]).toEqual([null, 0]);
        await vi.advanceTimersByTimeAsync(1);
        expect([seen.is, started[0]?.ended]).toEqual(['late', 1]);
    });

    it('one that takes more memory than it may is ended, and not before', async () => {
        vi.useFakeTimers();
        const { reads, started } = readers();
        const seen = watched(reads.over(1, 'a'));
        reads.begin(1, 'a', 'port a');
        const [one] = started;
        if (!one) throw new Error('none was started');
        await vi.advanceTimersByTimeAsync(MEASURE_EVERY_MS);
        one.mb = MOST_READER_MB;
        await vi.advanceTimersByTimeAsync(MEASURE_EVERY_MS);
        expect([seen.is, one.ended]).toEqual([null, 0]);
        one.mb = MOST_READER_MB + 1;
        await vi.advanceTimersByTimeAsync(MEASURE_EVERY_MS);
        expect([seen.is, one.ended]).toEqual(['ended', 1]);
    });

    it('nothing is measured or ended any more once it is over', async () => {
        vi.useFakeTimers();
        const { reads, started } = readers();
        void reads.over(1, 'a');
        reads.begin(1, 'a', 'port a');
        reads.stop(1, 'a');
        expect(vi.getTimerCount()).toBe(0);
        expect(started[0]?.ended).toBe(1);
    });

    it('one that ends by itself says so', async () => {
        const { reads, started } = readers();
        const seen = watched(reads.over(1, 'a'));
        reads.begin(1, 'a', 'port a');
        started[0]?.exits();
        await Promise.resolve();
        expect(seen.is).toBe('ended');
    });

    it('one that cannot be started says so', async () => {
        const reads = new WorkbookReads<string>({ start: () => { throw new Error('no process'); } });
        const seen = watched(reads.over(1, 'a'));
        reads.begin(1, 'a', 'port a');
        await Promise.resolve();
        expect(seen.is).toBe('ended');
    });

    it('it is ended once it has answered', async () => {
        const { reads, started } = readers();
        const seen = watched(reads.over(1, 'a'));
        reads.begin(1, 'a', 'port a');
        reads.stop(1, 'a');
        await Promise.resolve();
        expect([seen.is, started[0]?.ended]).toEqual(['stopped', 1]);
    });

    it('none is started for a tab that was closed before', () => {
        const { reads, started } = readers();
        void reads.over(1, 'a');
        reads.stop(1, 'a');
        reads.begin(1, 'a', 'port a');
        expect(started).toEqual([]);
    });

    it('a window that is gone takes its own with it, and no other window its', () => {
        const { reads, started } = readers();
        for (const [owner, id] of [[1, 'a'], [1, 'b'], [2, 'a']] as const) { void reads.over(owner, id); reads.begin(owner, id, `${owner}${id}`); }
        reads.stop(2, 'b');
        reads.gone(1);
        expect(started.map((s) => [s.port, s.ended])).toEqual([['1a', 1], ['1b', 1], ['2a', 0]]);
    });
});

describe('a process that ends with another', () => {
    it('is gone soon after it, also in the middle of its work; until then it goes on', async () => {
        const run = (code: string, ...args: string[]) => spawn(process.execPath, ['-e', code, ...args], { stdio: 'ignore', windowsHide: true });
        const other = run('setInterval(() => {}, 1000)');
        const busy = run("const { Worker } = require('node:worker_threads'); new Worker(process.argv[1], { eval: true, workerData: Number(process.argv[2]) }); setTimeout(() => { for (;;); }, 500);", ENDS_WITH_SOURCE, String(other.pid));
        const gone = new Promise<string>((resolve) => { busy.once('exit', () => { resolve('gone'); }); });
        const wait = (ms: number) => new Promise<string>((resolve) => { setTimeout(() => { resolve('there'); }, ms); });
        try {
            expect(await Promise.race([gone, wait(3_000)])).toBe('there');
            other.kill('SIGKILL');
            expect(await Promise.race([gone, wait(10_000)])).toBe('gone');
        } finally { other.kill('SIGKILL'); busy.kill('SIGKILL'); }
    }, 20_000);

    it('the one that reads a workbook ends with the window’s main process', () => {
        expect(readFileSync('src/main/workbook-process.ts', 'utf8')).toContain('endsWith(Number(process.argv[2]));');
        expect(readFileSync('src/main/workbook-reads-electron.ts', 'utf8')).toContain('[String(process.pid)]');
    });
});

describe('the page asks for one', () => {
    const OPENED: OpenedWorkbook = { workbook: { sheets: [], activeSheetId: '' }, source: { kind: 'csv' }, readOnly: null };
    function begin(answer: ((question: WorkbookQuestion) => WorkbookAnswer) | null, signal?: AbortSignal) {
        let end: (why: WorkbookReadEnd) => void = () => {};
        const said: string[] = [], ports: MessagePort[] = [];
        vi.stubGlobal('window', { postMessage: (message: Record<string, unknown>, _to: string, given: MessagePort[]) => {
            said.push(`port of ${String(message[WORKBOOK_PORT])}`);
            for (const port of given) {
                ports.push(port);
                if (answer) port.onmessage = (event: MessageEvent<WorkbookQuestion>) => { port.postMessage(answer(event.data)); };
            }
        } });
        vi.stubGlobal('Worker', class { constructor() { said.push('a worker'); } });
        const here = vi.fn(() => OPENED);
        const reader = {
            over: (id: string) => { said.push(`over ${id}`); return new Promise<WorkbookReadEnd>((resolve) => { end = resolve; }); },
            stop: (id: string) => { said.push(`stop ${id}`); },
        };
        const settled = workbookBeside('a.xlsx', new Uint8Array([1, 2]), here, signal, reader).then((value) => ({ value }), (error: Error) => ({ error: error.message }))
            .finally(() => { for (const port of ports) port.close(); });
        return { settled, said, here, end: (why: WorkbookReadEnd) => { end(why); } };
    }

    it('and has the workbook that process read; the process is told that this was all', async () => {
        const asked: WorkbookQuestion[] = [];
        const { settled, said, here } = begin((question) => { asked.push(question); return { kind: 'opened', opened: OPENED }; });
        expect(await settled).toEqual({ value: OPENED });
        expect(asked.map((q) => [q.path, [...q.bytes]])).toEqual([['a.xlsx', [1, 2]]]);
        const id = said[0]?.slice('over '.length);
        expect(said).toEqual([`over ${id}`, `port of ${id}`, `stop ${id}`]);
        expect(here).not.toHaveBeenCalled();
    });

    it('and the person reads why it was refused', async () => {
        const { settled } = begin(() => ({ kind: 'refused', why: 'It has too many cells.' }));
        expect(await settled).toEqual({ error: 'It has too many cells.' });
    });

    it.each([['late', TOO_LONG], ['ended', TOO_MUCH]] as const)('a process that is gone (%s) has its sentence, and the window does not read the file itself', async (why, sentence) => {
        const { settled, said, here, end } = begin(null);
        end(why);
        expect(await settled).toEqual({ error: sentence });
        expect(said).not.toContain('a worker');
        expect(here).not.toHaveBeenCalled();
    });

    it('a tab that is closed ends the process at once', async () => {
        const closed = new AbortController();
        const { settled, said } = begin(null, closed.signal);
        closed.abort();
        expect(said.at(-1)).toMatch(/^stop /);
        expect(await settled).toHaveProperty('error');
    });
});

describe('what the process answers', () => {
    it('a workbook, or the sentence of the reading', () => {
        expect(workbookAnswer({ path: 'a.csv', bytes: new TextEncoder().encode('Berth,Fee\nNorth,12\n') })).toMatchObject({ kind: 'opened', opened: { source: { kind: 'csv' } } });
        const refused = workbookAnswer({ path: 'a.xlsx', bytes: zipSync([{ name: 'a.txt', data: new Uint8Array([1]) }]) });
        expect(refused.kind === 'refused' && refused.why.length > 10).toBe(true);
    });

    it('it is one of the files the main process is built from', () => {
        expect(readFileSync('vite.main.config.ts', 'utf8')).toContain("'workbook-process': 'src/main/workbook-process.ts'");
    });
});
