import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { closeQuestion } from '../src/core/close-question.js';
import { askInDialog, type MessageBox } from '../src/main/close-windows.js';
import { inFront, type FrontWindow } from '../src/main/question-in-front.js';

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

    it('a question that fails leaves it as before, and one whose window is gone touches nothing', async () => {
        const g = win(); await expect(inFront(g.w, () => Promise.reject(new Error('no')))).rejects.toThrow('no');
        expect(g.state.top).toBe(false);
        const gone = win(); await inFront(gone.w, async () => { gone.state.destroyed = true; });
        expect(gone.did).toEqual(['on top']);
    });
});

describe('which question', () => {
    const asked = async (ms: number | null) => { const front: unknown[] = []; const show: MessageBox = (_o, f) => { front.push(f); return Promise.resolve({ response: 0 }); }; await askInDialog(show, closeQuestion([], ms), new AbortController().signal); return front; };
    it('one with a limit is; one that waits for the person, who asked for it in Genie, is as any other', async () => {
        expect(await asked(12_000)).toEqual([true]);
        expect(await asked(null)).toEqual([false]);
    });

    it('main asks it so', () => {
        const main = readFileSync('src/main/main.ts', 'utf8');
        expect(main).toContain('return front && over ? inFront(over, ask) : ask();');
        expect(main).toContain('shelf: unsavedFiles, show: message,');
    });
});
