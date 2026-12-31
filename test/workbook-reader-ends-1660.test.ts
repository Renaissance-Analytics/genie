import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CrashRecord } from '../src/core/crash-record.js';
import { UNKNOWN_HEADER } from '../src/core/crash-record.js';
import { OwnEnds } from '../src/main/own-ends.js';
import { WindowCrashRecorder } from '../src/main/window-crash-recorder.js';

/**
 * HOW THE PROCESS THAT READS A WORKBOOK ENDS (Tynn #1660): what the page hears of it, once, and what is kept of it. One that
 * Genie ended is no crash; one that ended in any other way is still recorded.
 */
class Child extends EventEmitter {
    pid: number | undefined = undefined;
    kills = 0;
    kill(): boolean { this.kills += 1; return true; }
    postMessage(): void { /* the port */ }
}
interface Port { said: unknown[]; postMessage(value: unknown): void }
type Heard = (event: { sender: EventEmitter & { id: number }; ports: Port[] }, ...args: unknown[]) => unknown;
const at = vi.hoisted(() => ({ forked: [] as { child: unknown; args: string[]; options: Record<string, unknown> }[], on: new Map<string, unknown>(), make: (): unknown => null }));
vi.mock('electron', () => ({
    app: { getAppMetrics: () => [] },
    ipcMain: { handle: (name: string, heard: unknown) => { at.on.set(name, heard); }, on: (name: string, heard: unknown) => { at.on.set(name, heard); } },
    utilityProcess: { fork: (_path: string, args: string[], options: Record<string, unknown>) => { const child = at.make(); at.forked.push({ child, args, options }); return child; } },
}));
const { readerEnds, serveWorkbookReads } = await import('../src/main/workbook-reads-electron.js');

const window = Object.assign(new EventEmitter(), { id: 1 });
const port = (): Port => { const said: unknown[] = []; return { said, postMessage: (value) => { said.push(value); } }; };
const ask = (name: string, ports: Port[], ...args: unknown[]) => (at.on.get(name) as Heard)({ sender: window, ports }, ...args);
let count = 0;
/** One that is read: its process, and what the page has heard so far. */
function begun() {
    const id = `w${(count += 1)}`, heard: unknown[] = [];
    void (ask('genie:workbook-over', [], id) as Promise<unknown>).then((end) => { heard.push(end); });
    ask('genie:workbook-begin', [port()], id);
    const child = at.forked.at(-1)?.child as Child;
    const starts = () => { child.pid = 2_147_000_000 + count; child.emit('spawn'); child.emit('message', 'here'); };
    return { id, heard, child, starts, exits: async (code: number) => { child.emit('exit', code); await Promise.resolve(); await Promise.resolve(); } };
}
beforeAll(() => { serveWorkbookReads(); });
beforeEach(() => { at.make = () => new Child(); vi.spyOn(process, 'kill').mockImplementation(() => true); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('what the page hears', () => {
    it('one whose engine gives up is over once, for the memory where that is what it says, and nothing is thrown', async () => {
        for (const [location, why] of [['CALL_AND_RETRY_LAST Allocation failed - JavaScript heap out of memory', 'memory'], ['v8::ToLocalChecked Empty MaybeLocal', 'crashed']] as const) {
            const one = begun(); one.starts();
            expect(() => { one.child.emit('error', 'FatalError', location, '{}'); }).not.toThrow();
            await one.exits(5);
            expect(one.heard).toEqual([why]);
        }
    });

    it('one that is gone before it began was not started; one that is gone later ended by itself', async () => {
        const never = begun(); await never.exits(1);
        expect(never.heard).toEqual(['not-started']);
        const broken = begun(); broken.child.emit('spawn'); await broken.exits(1);
        expect(broken.heard).toEqual(['not-started']);
        const later = begun(); later.starts(); await later.exits(1);
        expect(later.heard).toEqual(['crashed']);
    });
});

describe('how it is started and ended', () => {
    it('it gets nothing of Genie’s environment, and the number of the process it ends with', async () => {
        const one = begun();
        expect(at.forked.at(-1)).toMatchObject({ args: [String(process.pid)], options: { env: {}, stdio: 'ignore' } });
        await one.exits(0);
    });

    it('one that has answered is left to end by itself, and ended when it does not', async () => {
        vi.useFakeTimers();
        const good = begun(); good.starts();
        ask('genie:workbook-stop', [], good.id, true);
        await good.exits(0);
        const stays = begun(); stays.starts();
        ask('genie:workbook-stop', [], stays.id, true);
        expect(stays.child.kills).toBe(0);
        await vi.advanceTimersByTimeAsync(3_000);
        expect([good.child.kills, stays.child.kills]).toEqual([0, 1]);
        await stays.exits(0);
    });

    it('one that nobody waits for is ended at once, also when it has not begun yet', async () => {
        const one = begun(); one.starts();
        ask('genie:workbook-stop', [], one.id, false);
        expect(one.child.kills).toBe(1);
        await one.exits(0);
        const early = begun();
        ask('genie:workbook-stop', [], early.id, false);
        early.starts();
        expect(early.child.kills).toBe(2);
        await early.exits(0);
    });

    it('what app says a moment after one of them is gone is still about it; after that it is about another', async () => {
        const one = begun(); one.starts();
        ask('genie:workbook-stop', [], one.id, false);
        vi.useFakeTimers();
        one.child.emit('exit', 0);
        const said = { name: 'Genie workbook reader', reason: 'killed' };
        expect([readerEnds.has(said), readerEnds.has(said), readerEnds.has({ ...said })]).toEqual([true, true, false]);
        const next = begun(); next.starts();
        ask('genie:workbook-stop', [], next.id, false);
        next.child.emit('exit', 0);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(readerEnds.has({ ...said })).toBe(false);
    });

    it('it ends when the page has closed its channel', () => {
        expect(readFileSync('src/main/workbook-process.ts', 'utf8')).toContain("port.on('close', () => { process.exit(0); });");
        expect(readFileSync('src/main/workbook-process.ts', 'utf8')).toContain("process.parentPort.postMessage('here');");
    });
});

describe('what is kept of it', () => {
    const NAME = 'Genie workbook reader';
    const gone = (reason: string, name = NAME) => ({ type: 'Utility', reason, exitCode: 9, serviceName: 'node.mojom.NodeService', name });
    function kept(ends: OwnEnds) {
        const app = new EventEmitter(), records: CrashRecord[] = [], lines: string[] = [];
        new WindowCrashRecorder({ pid: 1, rss: () => 0, agents: () => [], write: (r) => { records.push(r); return 'f'; }, remove: () => {}, header: () => UNKNOWN_HEADER, ownEnd: (d) => ends.has(d) }).install(new EventEmitter(), app);
        // As main.ts gives it to the log.
        app.on('child-process-gone', (_e: unknown, d: { reason: string }) => { if (!ends.has(d)) lines.push(d.reason); });
        return { says: (d: object) => { app.emit('child-process-gone', {}, d); }, records, lines };
    }

    it('nothing of one that Genie ended, however often', () => {
        const ends = new OwnEnds(NAME), k = kept(ends);
        for (let i = 0; i < 3; i += 1) { ends.ended(); k.says(gone('killed')); }
        expect([k.records, k.lines]).toEqual([[], []]);
    });

    it.each([['crashed', gone('crashed')], ['out of memory', gone('oom')], ['ended by something else', gone('killed')]] as const)('one that is %s is recorded and in the log', (_name, details) => {
        const ends = new OwnEnds(NAME), k = kept(ends);
        ends.ended(); k.says(gone('killed'));
        k.says(details);
        expect([k.records.length, k.lines]).toEqual([1, [details.reason]]);
    });

    it('one that Genie ended, of which nothing is said, does not hide the next one', () => {
        vi.useFakeTimers();
        const ends = new OwnEnds(NAME), k = kept(ends), gone1 = ends.ended();
        gone1();
        vi.advanceTimersByTime(1_000);
        k.says(gone('killed'));
        expect([k.records.length, k.lines]).toEqual([1, ['killed']]);
    });

    it.each([['one that crashes', gone('crashed')], ['another process of Genie', gone('killed', 'Audio Service')]] as const)('%s while a reader is being ended is recorded', (_name, details) => {
        const ends = new OwnEnds(NAME), k = kept(ends);
        ends.ended(); k.says(details); k.says(gone('killed'));
        expect([k.records.length, k.lines]).toEqual([1, [details.reason]]);
    });

    it('the window asks it in both places', () => {
        const main = readFileSync('src/main/main.ts', 'utf8');
        expect(main).toContain('ownEnd: (details) => readerEnds.has(details),');
        expect(main).toContain('if (!readerEnds.has(details)) stallWatchdog.processGone(details);');
        expect(readerEnds.has(gone('killed'))).toBe(false);
    });
});
