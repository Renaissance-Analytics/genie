import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPEARS_MS, CloseQuestion, WHEN_AN_UPDATE_CLOSES, WHEN_THE_LAUNCHER_CLOSES, WHEN_THE_PERSON_CLOSES, answerOf, closeQuestion, type CloseAnswer, type CloseQuestionWords, type CloseTimes } from '../src/core/close-question.js';
import type { AskedOfWindow, SavedInWindow } from '../src/core/unsaved-files.js';
import type { UnsavedPlace } from '../src/core/unsaved-shelf.js';
import { AskWindows, askInDialog, closePorts } from '../src/main/close-windows.js';
import { registerUnsavedFiles } from '../src/main/unsaved-files-ipc.js';
import { installAsked } from '../src/core/install-asked.js';
import { shelfRig } from './helpers/unsaved-shelf.js';

/**
 * BEFORE GENIE CLOSES (Tynn #1360): one question, and only about edits that go with it. Through main's own way to the windows and the
 * real shelf; the windows and the dialog are stand-ins.
 */
const HERE: UnsavedPlace = { machine: '', workspaceId: 'harbour' };
const file = (path: string, text: string) => ({ path, text, read: { text: 'one', sha: 's1' } });

type Page = (asked: AskedOfWindow) => unknown;
const HANGS = new Promise<never>(() => {});
/** Esc, or the question's own X: Electron answers both with the number it was given for them. */
const ESC = -99;
function genie() {
    const { shelf, onDisk, refuses } = shelfRig();
    const on = new Map<string, (event: never, ...args: unknown[]) => unknown>();
    const ipc = { on: (c: string, l: never) => { on.set(c, l); }, handle: (c: string, l: never) => { on.set(c, l); } };
    const windows: AskWindows = new AskWindows(() => live());
    const live = registerUnsavedFiles(ipc as never, shelf, () => {}, (from, id, value) => { windows.answered(from, id, value); });
    const asked: CloseQuestionWords[] = [], told: string[] = [], log: string[] = [], lost: string[][] = [];
    let press: (words: CloseQuestionWords, gone: AbortSignal) => Promise<number> = () => Promise.resolve(2);
    const question = new CloseQuestion(closePorts({
        windows, shelf, notSaved: (words) => told.push(words), goneWithout: (files) => { lost.push(files.map((f) => f.path)); }, log: (line) => log.push(line),
        // As Electron's: taken away, it answers with its cancel button.
        show: (o) => { asked.push(o); return Promise.race([press(o, o.signal).then((b) => (b === ESC ? o.cancelId : b)), new Promise<number>((r) => { o.signal.addEventListener('abort', () => r(o.cancelId)); })]).then((response) => ({ response })); },
    }));
    /** A window with a page. `page`: what it does when it is asked. */
    const window = (id: number, page: Page = () => true) => {
        const heard = new Map<string, () => void>();
        const sender = {
            id, on: (e: string, l: () => void) => { heard.set(e, l); }, once: (e: string, l: () => void) => { heard.set(e, l); },
            send: (channel: string, asks: number, what: AskedOfWindow) => { if (channel === 'genie:unsaved-files-asked') void Promise.resolve(page(what)).then((value) => call('genie:unsaved-files-answer', asks, value)); },
        };
        const call = (channel: string, ...args: unknown[]) => on.get(channel)!({ sender, returnValue: undefined } as never, ...args);
        call('genie:unsaved-files-here');
        return {
            type: (path: string, text: string, at = HERE) => call('genie:unsaved-files-put', at, 'p', [file(path, text)], []),
            saved: (path: string, at = HERE) => call('genie:unsaved-files-put', at, 'p', [], [path]),
            has: (files: object, at = HERE) => call('genie:unsaved-files-not-handed', at, 'p', files),
            goes: () => call('genie:unsaved-files-leave', HERE, 'p', []),
            ends: (how: string) => heard.get(how)!(),
        };
    };
    return { shelf, onDisk, refuses, question, asked, told, log, lost, window, answers: (...list: (CloseAnswer | 'nobody' | 'esc' | (() => Promise<CloseAnswer>))[]) => {
        press = async () => {
            // Asked more often than the test says: Cancel, which each of them sees.
            const next = list.shift() ?? 'cancel', a = typeof next === 'function' ? await next() : next;
            return a === 'nobody' ? HANGS : a === 'esc' ? ESC : ['save', 'close', 'cancel'].indexOf(a);
        };
    } };
}
const names = (g: ReturnType<typeof genie>) => g.asked.map((q) => q.message);
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('it is asked only when something would be lost', () => {
    it('text that is on disk: no question', async () => {
        const g = genie(); await g.window(1).type('a.txt', 'typed');
        expect(g.question.needed()).toBe(false);
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(true);
        expect(g.asked).toEqual([]);
        expect(g.onDisk()).toHaveLength(1);
    });

    it('a file that may hold secrets, and one the disk refuses: both by name, in one question', async () => {
        const g = genie(), w = g.window(1); g.answers('cancel');
        await w.type('app/.env', 'KEY=1');
        g.refuses.now = true; await w.type('b.txt', 'typed');
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(false);
        expect(names(g)).toEqual(['app/.env, b.txt are not saved. If you close without saving, your edits are lost.']);
        expect(g.asked[0]!.buttons).toEqual(['Save', 'Close without saving', 'Cancel']);
    });

    it('a disk that takes it by now: no question', async () => {
        const g = genie(); g.refuses.now = true; await g.window(1).type('b.txt', 'typed'); g.refuses.now = false;
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(true);
        expect(g.onDisk()).toHaveLength(1);
    });

    it('a document its editor cannot give is named', async () => {
        const g = genie(); g.window(1).has({ 'plan.docx': 'document' }); g.answers('cancel');
        await g.question.mayClose(WHEN_THE_PERSON_CLOSES);
        expect(names(g)).toEqual(['plan.docx is not saved. If you close without saving, your edits are lost.']);
    });

    it('a secret file whose page is gone is still asked about', async () => {
        const g = genie(), w = g.window(1); await w.type('.env', 'KEY=1'); g.answers('cancel');
        g.shelf.leave(HERE, '1:p', [file('.env', 'KEY=1')]);
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(false);
    });

    it('with no window there is nobody to ask, and nothing asks', async () => {
        const g = genie(), w = g.window(1); await w.type('.env', 'KEY=1'); w.ends('destroyed');
        expect(g.question.needed()).toBe(false);
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(true);
        expect(g.asked).toEqual([]);
    });

    it('one window closes: only what is in that one, and not on the shelf', async () => {
        const g = genie(), one = g.window(1), two = g.window(2); g.answers('cancel');
        one.has({ 'plan.docx': 'document' }); two.has({ 'other.docx': 'document' }); await one.type('.env', 'KEY=1');
        await g.question.mayClose(WHEN_THE_PERSON_CLOSES, (l) => l.panel === '1:p' && l.edit === null);
        expect(names(g)).toEqual(['plan.docx is not saved. If you close without saving, your edits are lost.']);
    });
});

describe('a window that does not answer', () => {
    it('is asked for what is typed in it, and when it hands it over nothing is asked', async () => {
        const g = genie(), w: ReturnType<typeof g.window> = g.window(1, async () => { await w.type('a.docx', 'bytes'); w.has({}); return true; });
        w.has({ 'a.docx': 'late' });
        expect(g.question.needed()).toBe(true);
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(true);
        expect(g.asked).toEqual([]);
        expect(g.onDisk().map((e) => e.path)).toEqual(['a.docx']);
    });

    it('its documents are named as not kept after 3 seconds, never taken for saved', async () => {
        const g = genie(); g.window(1, () => HANGS).has({ 'a.docx': 'late' }); g.answers('cancel');
        const may = g.question.mayClose(WHEN_THE_PERSON_CLOSES);
        await pass(2_999); expect(g.asked).toEqual([]);
        await pass(1); expect(g.asked).toHaveLength(1); expect(await may).toBe(false);
        expect(names(g)).toEqual(['a.docx is not saved. If you close without saving, your edits are lost.']);
        expect(g.asked[0]!.detail).toBe('No answer from the window with a.docx. Saving may not work.');
    });

    it('Save there says that it did not work, and Genie stays', async () => {
        const g = genie(); g.window(1, () => HANGS).has({ 'a.docx': 'late' }); g.answers('save');
        let may: boolean | null = null;
        void g.question.mayClose(WHEN_THE_PERSON_CLOSES).then((m) => { may = m; });
        await pass(3_000 + 20_000);
        expect(may).toBe(false);
        expect(g.told).toEqual(['a.docx was not saved: its window did not answer.\nGenie stays open.']);
    });

    it('after that Save the next close asks again, and Close without saving lets Genie go', async () => {
        const g = genie(); g.window(1, () => HANGS).has({ 'a.docx': 'late' }); g.answers('save', 'close');
        const first = g.question.mayClose(WHEN_THE_PERSON_CLOSES); await pass(3_000 + 20_000);
        expect(await first).toBe(false);
        let may: boolean | null = null;
        void g.question.mayClose(WHEN_THE_PERSON_CLOSES).then((m) => { may = m; });
        await pass(3_000); expect(g.asked).toHaveLength(2);
        // Once more it is given its time: something may have been typed while the question was there.
        await pass(3_000); expect(may).toBe(true);
        expect(g.asked).toHaveLength(2);
        // The person chose it: nothing is said at the next start.
        expect(g.lost).toEqual([]);
    });

    it('only the window that was asked answers', async () => {
        let asks = 0;
        const windows = new AskWindows(() => [{ id: 1, send: (_c, id) => { asks = id as number; } }]);
        const answer = windows.ask(1, { what: 'hand-over' }, 1_000);
        windows.answered(2, asks, 'saved'); await pass(1_000);
        expect(await answer).toBeUndefined();
    });

    it('its page crashed: nothing of it is left to ask about', () => {
        const g = genie(), w = g.window(1); w.has({ 'a.docx': 'document' }); w.ends('render-process-gone');
        expect(g.shelf.lost()).toEqual([]);
    });
});

describe('the answers', () => {
    /** A window with a secret file; what it did is in `did`. */
    const secret = async (answer: SavedInWindow = 'saved') => {
        const g = genie(), did: AskedOfWindow[] = [];
        const w: ReturnType<typeof g.window> = g.window(1, async (what) => { if (what.what === 'hand-over') return true; did.push(what); if (answer === 'saved') await w.saved(what.path); return answer; });
        await w.type('.env', 'KEY=1');
        return { ...g, did, w };
    };

    it('Cancel: Genie stays, and nothing is written', async () => {
        const g = await secret(); g.answers('cancel');
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(false);
        expect(g.did).toEqual([]);
        expect(g.shelf.unsaved('')).toEqual(['.env']);
    });

    it('Close without saving: it goes, nothing is written, and it is asked once', async () => {
        const g = await secret(); g.answers('close');
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(true);
        expect(g.did).toEqual([]);
        expect(g.asked).toHaveLength(1);
    });

    it('Save: the panel it is in saves it, and then it goes', async () => {
        const g = await secret(); g.answers('save');
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(true);
        expect(g.did).toEqual([{ what: 'save', at: HERE, path: '.env', file: file('.env', 'KEY=1') }]);
        expect(g.shelf.lost()).toEqual([]);
    });

    it('a save that is refused: Genie stays and says why', async () => {
        const g = await secret({ why: 'the disk is full.' }); g.answers('save');
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(false);
        expect(g.told).toEqual(['.env was not saved: the disk is full.\nGenie stays open.']);
        expect(g.shelf.unsaved('')).toEqual(['.env']);
    });

    it('no page shows it any more: a window of its machine writes it, and it is gone from the shelf', async () => {
        const g = genie(), asked: number[] = [], elsewhere = { machine: 'relay:7', workspaceId: 'harbour' };
        g.window(1, (what) => (what.what === 'save' ? (asked.push(1), 'not-here') : true));
        g.window(2, (what) => (what.what === 'save' ? (asked.push(2), 'saved') : true));
        g.shelf.leave(elsewhere, '9:p', [file('.env', 'KEY=1')]); g.answers('save');
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(true);
        expect([asked, g.shelf.unsaved('relay:7')]).toEqual([[1, 2], []]);
    });

    it('its computer is not connected: said, and Genie stays', async () => {
        const g = genie(); g.window(1, (what) => (what.what === 'save' ? 'not-here' : true));
        g.shelf.leave({ machine: 'relay:7', workspaceId: 'harbour' }, '9:p', [file('.env', 'KEY=1')]); g.answers('save');
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(false);
        expect(g.told).toEqual(['.env was not saved: its computer is not connected.\nGenie stays open.']);
    });

    it('something else is typed while it is asked: that is asked about too', async () => {
        const g = await secret();
        g.answers(async () => { await g.w.type('.env', 'KEY=2'); return 'close'; }, 'cancel');
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(false);
        expect(g.asked).toHaveLength(2);
    });

    it('closed again while it is asked: one question', async () => {
        const g = await secret(); g.answers('nobody');
        void g.question.mayClose(WHEN_THE_PERSON_CLOSES); await pass(0);
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(false);
        expect(g.asked).toHaveLength(1);
    });

    it('Enter and Esc keep Genie open', async () => {
        const seen: unknown[] = [];
        const show = (o: object) => { seen.push(o); return Promise.resolve({ response: 2 }); };
        expect(await askInDialog(show, closeQuestion([], null), new AbortController().signal, [])).toBe('cancel');
        expect(seen[0]).toMatchObject({ defaultId: 2, cancelId: 2 });
        expect([0, 1, 2, 7, -1].map(answerOf)).toEqual(['save', 'close', 'cancel', 'cancel', 'cancel']);
    });
});

describe('nothing waits for ever', () => {
    const waiting = async (page: Page = () => true) => { const g = genie(); await g.window(1, page).type('.env', 'KEY=1'); return g; };

    it('nobody answers a close the person asked for: Genie stays open', async () => {
        const g = await waiting(); g.answers('nobody'); let done = false;
        void g.question.mayClose(WHEN_THE_PERSON_CLOSES).then(() => { done = true; });
        await pass(24 * 60 * 60 * 1_000);
        expect([done, g.asked.length]).toEqual([false, 1]);
    });

    it.each([['an update', WHEN_AN_UPDATE_CLOSES, 12_000], ['the launcher', WHEN_THE_LAUNCHER_CLOSES, 8_000]] as const)('nobody answers and %s waits: it closes at its limit, and the log names the file', async (_who, times: CloseTimes, limit) => {
        const g = await waiting(); g.answers('nobody'); let may: boolean | null = null;
        void g.question.mayClose(times).then((m) => { may = m; });
        // The time it says is time it can be read: it needs a moment to appear.
        await pass(APPEARS_MS + limit - 1); expect(may).toBeNull();
        await pass(1); expect(may).toBe(true);
        expect(g.log).toEqual(['closing without an answer: .env not saved']);
        // No Cancel, which it could not keep; and it says how long there is.
        expect(g.asked[0]!.buttons).toEqual(['Save', 'Close without saving']);
        expect(g.asked[0]!.closesIn).toBe(limit / 1_000);
    });

    it.each([['an update', WHEN_AN_UPDATE_CLOSES], ['the launcher', WHEN_THE_LAUNCHER_CLOSES]] as const)('Esc or the X while %s waits is no answer: it closes, and the names are written down', async (_who, times: CloseTimes) => {
        const g = await waiting(); g.answers('esc');
        expect(await g.question.mayClose(times)).toBe(true);
        expect(g.lost.at(-1)).toEqual(['.env']);
        expect(g.log).toEqual(['closing without an answer: .env not saved']);
    });

    it('Close without saving pressed there is the person’s choice: no name stays written down', async () => {
        const g = await waiting(); g.answers('close');
        expect(await g.question.mayClose(WHEN_AN_UPDATE_CLOSES)).toBe(true);
        expect([g.lost.at(-1), g.log]).toEqual([[], []]);
    });

    it('Esc where Genie can stay: it stays, and no name is written down', async () => {
        const g = await waiting(); g.answers('esc');
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES)).toBe(false);
        expect([g.lost, g.asked.length]).toEqual([[], 1]);
    });

    it.each([['launcher', WHEN_THE_LAUNCHER_CLOSES, 15_000], ['update', WHEN_AN_UPDATE_CLOSES, 20_000]] as const)('all of it, with a window that hangs, is over before the %s gives up on the window', async (_who, times: CloseTimes, end) => {
        const g = await waiting(() => HANGS); let may: boolean | null = null;
        // Save is pressed at the last moment, and that hangs too.
        g.answers(async () => { await new Promise((r) => { setTimeout(r, APPEARS_MS + times.answerMs! - 1); }); return 'save'; });
        void g.question.mayClose(times).then((m) => { may = m; });
        await pass(end - 1_000);
        expect(may).toBe(true);
        expect(g.lost.at(-1)).toEqual(['.env']);
        expect(g.log).toEqual(['closing: .env was not saved: its window did not answer.']);
    });

    describe.each([['the launcher', WHEN_THE_LAUNCHER_CLOSES, 15_000], ['an update', WHEN_AN_UPDATE_CLOSES, 20_000]] as const)('somebody goes on typing while %s waits', (_who, times: CloseTimes, end) => {
        const later = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
        /** `.env` is asked about; `key.pem` is typed while that question is there. */
        const typing = async (answer: 'save' | 'close' | 'nobody', after: number, ...then: ('save' | 'close' | 'nobody')[]) => {
            const g = genie(), w: ReturnType<typeof g.window> = g.window(1, async (what) => { if (what.what === 'hand-over') return true; await w.saved(what.path); return 'saved'; });
            await w.type('.env', 'KEY=1');
            g.answers(async () => { await later(after); await w.type('key.pem', 'typed'); return answer === 'nobody' ? (HANGS as never) : answer; }, ...then);
            const out = { g, may: null as boolean | null, at: 0 }, start = Date.now();
            void g.question.mayClose(times).then((m) => { out.may = m; out.at = Date.now() - start; });
            return out;
        };

        it('answered at once: what was typed is asked about too, and the whole of it has one end', async () => {
            const o = await typing('close', 3_000, 'nobody');
            await pass(end - 1_000);
            expect(names(o.g)).toEqual(['.env', 'key.pem'].map((n) => `${n} is not saved. If you close without saving, your edits are lost.`));
            expect(o.may).toBe(true);
            expect(o.g.asked[1]!.closesIn).toBeLessThan(o.g.asked[0]!.closesIn!);
            expect(o.g.lost.at(-1)).toEqual(['key.pem']);
        });

        it('answered at the last moment: no second question, and the name is written down', async () => {
            const o = await typing('close', APPEARS_MS + times.answerMs! - 1);
            await pass(end - 1_000);
            expect([o.may, o.g.asked.length, o.g.lost.at(-1)]).toEqual([true, 1, ['key.pem']]);
            expect(o.g.log).toEqual(['closing without an answer: key.pem not saved']);
        });

        it('Save: what was typed meanwhile does not go without a word', async () => {
            const o = await typing('save', 1_000, 'save');
            await pass(end - 1_000);
            expect([o.may, o.g.asked.length, o.g.lost.at(-1), o.g.shelf.unsaved('')]).toEqual([true, 2, [], []]);
        });

        it('nobody answers: both names are written down', async () => {
            const o = await typing('nobody', 1_000);
            await pass(end - 1_000);
            expect([o.may, o.g.asked.length, o.g.lost.at(-1)]).toEqual([true, 1, ['.env', 'key.pem']]);
        });
    });

    it('the names are written down before anything is waited for: whoever ends the window early leaves them', async () => {
        const g = await waiting(() => HANGS); g.answers('nobody');
        void g.question.mayClose(WHEN_THE_LAUNCHER_CLOSES); await pass(0);
        expect([g.asked.length, g.lost]).toEqual([0, [['.env']]]);
        await pass(5_000);
        expect([g.asked.length, g.lost.at(-1)]).toEqual([1, ['.env']]);
    });

    it('a close the person asked for writes no name: Genie waits for them', async () => {
        const g = await waiting(); g.answers('nobody');
        void g.question.mayClose(WHEN_THE_PERSON_CLOSES); await pass(60_000);
        expect(g.lost).toEqual([]);
    });

    it('the time starts once the question was put up: showing a window that was minimised takes none of it', async () => {
        const g = await waiting(); let running = -1;
        g.answers(() => { running = vi.getTimerCount(); return HANGS; });
        void g.question.mayClose(WHEN_THE_LAUNCHER_CLOSES); await pass(0);
        expect([running, vi.getTimerCount()]).toEqual([0, 1]);
    });

    it('it is said which windows hold the edits, for the question to go over one of them', async () => {
        const over: (readonly number[])[] = [], { shelf } = shelfRig();
        const windows: AskWindows = new AskWindows(() => [{ id: 1, send: (_c, id) => { windows.answered(1, id, true); } }]);
        const question = new CloseQuestion(closePorts({ windows, shelf, notSaved: () => {}, goneWithout: () => {}, log: () => {}, show: (_o, _front, holding) => { over.push(holding); return Promise.resolve({ response: 1 }); } }));
        shelf.put(HERE, '7:p', [file('.env', 'KEY=1')], []); shelf.put(HERE, '9:p', [file('b/.env', 'KEY=1')], []);
        // Of a page that is gone: no window has it.
        shelf.leave(HERE, '4:p', [file('c/.env', 'KEY=1')]);
        await question.mayClose(WHEN_AN_UPDATE_CLOSES);
        expect(over).toEqual([[7, 9]]);
    });

    it('a save that hangs does not hold it up either', async () => {
        const g = await waiting((what) => (what.what === 'save' ? HANGS : true)); g.answers('save'); let may: boolean | null = null;
        void g.question.mayClose(WHEN_THE_LAUNCHER_CLOSES).then((m) => { may = m; });
        await pass(WHEN_THE_LAUNCHER_CLOSES.saveMs);
        expect(may).toBe(true);
        expect(g.log).toEqual(['closing: .env was not saved: its window did not answer.']);
    });

    it('the computer shuts down: the question goes, and nothing follows from it', async () => {
        const g = await waiting(); g.answers('nobody');
        let may: boolean | null = null;
        void g.question.mayClose(WHEN_THE_PERSON_CLOSES).then((m) => { may = m; }); await pass(0);
        expect(g.asked).toHaveLength(1);
        g.question.force(); await pass(0);
        expect(may).toBe(false);
        expect([g.told, g.log]).toEqual([[], []]);
        // Nobody is asked, and the next start says it.
        expect(g.lost).toEqual([['.env']]);
    });

    it('an update comes while the person is asked: that question takes its place', async () => {
        const g = await waiting(); g.answers('nobody', 'close');
        const first = g.question.mayClose(WHEN_THE_PERSON_CLOSES); await pass(0);
        expect(await g.question.mayClose(WHEN_AN_UPDATE_CLOSES)).toBe(true);
        expect(await first).toBe(false);
    });

    it('answered before the update began: not asked again when it closes Genie, unless something else was typed', async () => {
        const g = genie(), w = g.window(1); await w.type('.env', 'KEY=1'); g.answers('close', 'close');
        await g.question.mayClose(WHEN_THE_PERSON_CLOSES);
        await g.question.mayClose(WHEN_AN_UPDATE_CLOSES);
        expect(g.asked).toHaveLength(1);
        await w.type('.env', 'KEY=2'); await g.question.mayClose(WHEN_AN_UPDATE_CLOSES);
        expect(g.asked).toHaveLength(2);
    });

    it('the quit was cancelled after it: the next close asks again', async () => {
        const g = await waiting(); g.answers('close', 'close');
        await g.question.mayClose(WHEN_THE_PERSON_CLOSES); g.question.stays();
        await g.question.mayClose(WHEN_THE_LAUNCHER_CLOSES);
        expect(g.asked).toHaveLength(2);
    });
});

describe('Genie is still there after "Close without saving"', () => {
    const givenUp = async (which?: () => boolean) => {
        const g = genie(); await g.window(1).type('.env', 'KEY=1'); g.answers('close', 'close');
        expect(await g.question.mayClose(WHEN_THE_PERSON_CLOSES, which)).toBe(true);
        expect(g.asked).toHaveLength(1);
        return g;
    };

    it('the update it was given up for ended and Genie did not close: the next close asks', async () => {
        const g = await givenUp();
        g.question.updating(true); g.question.updating(false);
        await g.question.mayClose(WHEN_THE_LAUNCHER_CLOSES);
        expect(g.asked).toHaveLength(2);
    });

    it('CONTROL: while that update goes on it is not asked again', async () => {
        const g = await givenUp();
        g.question.updating(false); g.question.updating(true); g.question.updating(true);
        await g.question.mayClose(WHEN_AN_UPDATE_CLOSES);
        expect(g.asked).toHaveLength(1);
    });

    it('it was one window that closed: the next close asks', async () => {
        const g = await givenUp(() => true);
        await g.question.mayClose(WHEN_THE_LAUNCHER_CLOSES);
        expect(g.asked).toHaveLength(2);
    });

    it.each([['is refused', () => Promise.reject(new Error('no'))], ['has nothing to install', () => Promise.resolve(null)]])('an install that %s is said to main', async (_how, install: () => Promise<object | null>) => {
        const notInstalled = vi.fn();
        await installAsked({ mayInstall: async () => true, notInstalled }, install).catch(() => null);
        expect(notInstalled).toHaveBeenCalledTimes(1);
    });

    it('an install that starts, and one the person cancels, say nothing; cancelled, it answers null and nothing is installed', async () => {
        const notInstalled = vi.fn(), install = vi.fn(async () => ({ report: 'done' }));
        expect(await installAsked({ mayInstall: async () => false, notInstalled }, install)).toBeNull();
        expect(install).not.toHaveBeenCalled();
        expect(await installAsked({ mayInstall: async () => true, notInstalled }, install)).toEqual({ report: 'done' });
        expect(notInstalled).not.toHaveBeenCalled();
    });
});

/** main.ts is Electron, so its lines are read; comments are taken out. */
describe('main asks at each way out', () => {
    const main = readFileSync('src/main/main.ts', 'utf8').split(/\r?\n/).map((l) => l.replace(/^\s*(\/\/|\*|\/\*).*$/, '')).join('\n');
    const part = (from: string, to: string) => { const a = main.indexOf(from), b = main.indexOf(to, a); expect(a, from).toBeGreaterThan(-1); expect(b, to).toBeGreaterThan(a); return main.slice(a, b); };

    it('a quit, before anything of it is chosen', () => {
        const quit = part("app.on('before-quit'", '\n});'), asks = quit.indexOf('closing.mayClose(WHEN_THE_PERSON_CLOSES)');
        expect(asks).toBeGreaterThan(-1);
        expect(asks).toBeLessThan(quit.indexOf('quit.beforeQuit('));
        expect(quit).toContain('if (!quit.quitting && !unsavedAnswered && closing?.needed() === true) {');
        expect(quit).toContain("if (step === 'cancel') closing?.stays();");
    });

    it('a window: the main one, a workspace’s own, another machine’s, a flow’s and a terminal’s', () => {
        expect(main.match(/^ {4}askBeforeClosing\((win|window)\);$/gm)).toHaveLength(5);
        const closes = part('function askBeforeClosing(', '\n}\n');
        // One that keeps itself open is not asked about twice, and a quit is past its question.
        expect(closes).toContain('if (leaving.defaultPrevented || quit.quitting || closing === null) return;');
        expect(part('function openRouteWindow(', '\n}\n').indexOf('mayClose(win)')).toBeLessThan(part('function openRouteWindow(', '\n}\n').indexOf('askBeforeClosing(win)'));
    });

    it('the launcher and an update, with their limits; and the update where it is pressed', () => {
        expect(part('function closeForLauncher(', '\n}\n')).toContain('closing?.mayClose(WHEN_THE_LAUNCHER_CLOSES)');
        // A question whose place another one took ends nothing: that other one is still to be answered.
        expect(part('function closeForLauncher(', '\n}\n')).toContain('.catch(() => true).then((may) => { if (may) endClient(');
        expect(part('replica.onInstalling(', '\n        });')).toMatch(/[.]catch\(\(\) => true\)[.]then\(\(may\) => \{\s+if \(!may\) return;/);
        expect(part('replica.onInstalling(', '\n        });')).toContain('closing?.mayClose(WHEN_AN_UPDATE_CLOSES)');
        expect(part("ipcMain.handle('genie:unsaved-files-may-install'", '\n    });')).toContain('closing?.mayClose(WHEN_THE_PERSON_CLOSES)');
        const bridge = readFileSync('src/renderer/bridge.ts', 'utf8');
        expect(bridge).toContain('install: (ask) => installAsked(preload.unsavedFiles, () => local.updates.install(ask))');
    });

    it('an update that leaves Genie open is said to the question, each way it can end', () => {
        expect(main).toContain("updates.onChange((state) => { closing?.updating(state.phase === 'installing'); });");
        expect(part("if (how === 'stay')", '\n')).toContain('closing?.stays();');
        expect(main).toContain("ipcMain.on('genie:unsaved-files-not-installed', () => { if (updates?.state().phase !== 'installing') closing?.stays(); });");
    });

    it('a shutdown asks nothing, and takes an open question away', () => {
        expect(main).toContain("window.on('session-end', () => { closing?.force(); });");
        expect(main).toContain("powerMonitor.on('shutdown', () => { closing?.force(); });");
        expect(part("powerMonitor.on('shutdown', (event", '\n});')).not.toContain('mayClose');
    });
});
