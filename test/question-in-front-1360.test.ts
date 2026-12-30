import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { closeQuestion } from '../src/core/close-question.js';
import { askInDialog, type MessageBox } from '../src/main/close-windows.js';
import { inFront, questionOver, type FrontWindow } from '../src/main/question-in-front.js';

/**
 * A QUESTION THAT DOES NOT WAIT IS SEEN (Tynn #1360). An update is started from the launcher's window, which stands in front of Genie's:
 * the question was behind it for the whole of its 12 seconds.
 */
function win(over: Partial<{ minimized: boolean; visible: boolean; top: boolean }> = {}) {
    const did: string[] = [], state = { minimized: false, visible: true, top: false, destroyed: false, ...over };
    const w: FrontWindow = {
        isDestroyed: () => state.destroyed, isMinimized: () => state.minimized, isVisible: () => state.visible, isAlwaysOnTop: () => state.top,
        setAlwaysOnTop: (on) => { state.top = on; did.push(on ? 'on top' : 'as before'); },
        showInactive: () => { state.minimized = false; state.visible = true; did.push('shown'); },
    };
    return { w, did, state };
}

describe('the window under it', () => {
    it('is in front of other programs while it is asked, and not after', async () => {
        const g = win();
        expect(await inFront(g.w, async () => { g.did.push('asked'); return 7; })).toBe(7);
        expect(g.did).toEqual(['on top', 'asked', 'as before']);
    });

    it.each([['minimised', { minimized: true }], ['hidden', { visible: false }]])('%s: it is shown first, without the keyboard', async (_how, over) => {
        const g = win(over);
        await inFront(g.w, async () => { g.did.push('asked'); });
        expect(g.did).toEqual(['shown', 'on top', 'asked', 'as before']);
    });

    it('one that is always in front stays so', async () => {
        const g = win({ top: true }); await inFront(g.w, async () => {});
        expect(g.state.top).toBe(true);
    });

    it('a second question takes the place of the first: in front until the last is gone, and then not', async () => {
        const g = win(), ends: (() => void)[] = [], ask = () => new Promise<void>((r) => { ends.push(r); });
        const one = inFront(g.w, ask), two = inFront(g.w, ask);
        ends[0]!(); await one; expect(g.state.top).toBe(true);
        ends[1]!(); await two; expect(g.state.top).toBe(false);
        await inFront(g.w, async () => {}); expect(g.state.top).toBe(false);
    });

    it('a question that fails leaves it as before, and one whose window is gone touches nothing', async () => {
        const g = win(); await expect(inFront(g.w, () => Promise.reject(new Error('no')))).rejects.toThrow('no');
        expect(g.state.top).toBe(false);
        const gone = win(); await inFront(gone.w, async () => { gone.state.destroyed = true; });
        expect(gone.did).toEqual(['on top']);
    });
});

describe('which window it is over', () => {
    const at = (id: number, gone = false) => ({ id, isDestroyed: () => gone }), main = at(1), files = at(2), all = [main, files, at(3, true)];
    const over = (holding: readonly number[], usual: ReturnType<typeof at> | null) => questionOver(all, (w) => w.id, holding, usual);
    it('the one that holds the edits, also when another is in front', () => { expect(over([2], main)).toBe(files); });
    it('two hold some: the one the person is in, else the first', () => { expect(over([1, 2], files)).toBe(files); expect(over([1, 2], null)).toBe(main); });
    it('none holds them any more: the usual one, else any that is there', () => { expect(over([], files)).toBe(files); expect(over([3], null)).toBe(main); });
    it('no window: over none', () => { expect(questionOver([], () => 0, [1], null)).toBeNull(); });
});

describe('which question', () => {
    const asked = async (ms: number | null) => { const front: unknown[] = []; const show: MessageBox = (_o, f) => { front.push(f); return Promise.resolve({ response: 0 }); }; await askInDialog(show, closeQuestion([], ms), new AbortController().signal, []); return front; };
    it('one with a limit is; one that waits for the person, who asked for it in Genie, is as any other', async () => {
        expect(await asked(12_000)).toEqual([true]);
        expect(await asked(null)).toEqual([false]);
    });

    it('main asks it so', () => {
        const main = readFileSync('src/main/main.ts', 'utf8');
        expect(main).toContain('return over ? inFront(over, ask) : ask();');
        // Not the system's message box, which has a button that Enter presses.
        expect(main).toContain('const ask = () => askInWindow(here, over, options);');
        expect(main).toContain('const over = questionOver(BrowserWindow.getAllWindows(), (w) => w.webContents.id, holding, overWindow());');
        expect(main).toContain('shelf: unsavedFiles, show: message,');
    });
});
