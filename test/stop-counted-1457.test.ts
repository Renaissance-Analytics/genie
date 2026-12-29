import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { presentationFixture, type PresentationFixture } from './helpers/features-host-presentation.js';

/**
 * A STOP THAT ENDED IS NO LONGER COUNTED (Tynn #1457). A window may have 32 unfinished actions. The Toolchain's Stop was counted
 * when it was pressed and never taken off again, so after 32 of them that window was refused everything until it reconnected.
 */
const STOP = { kind: 'toolchain.stopCheck' } as const;
let f: PresentationFixture;
beforeEach(async () => { f = await presentationFixture(); });
afterEach(async () => { vi.restoreAllMocks(); await f?.close(); });

/** How many of `n` further actions are taken while one is held; the held one is the first of the 32. */
async function takenBesideHeld(n: number, beside: () => Promise<unknown> = async () => {}): Promise<{ taken: number; refusals: string[] }> {
    const held = f.holdSetting(), first = held.start();
    await held.entered;
    await beside();
    const refusals: string[] = [];
    const asked = Array.from({ length: n }, (_, i) => f.invoke({ kind: 'knowledge.search', query: `queued-${i}` }).then((r) => { if (!r.ok) refusals.push(r.reason); return r; }));
    await f.settle();
    const early = [...refusals];
    held.release();
    await Promise.all([first, ...asked]);
    return { taken: n - early.length, refusals: early };
}

describe('Stop pressed often', () => {
    it('forty times, one after another: each is answered, and the window is still heard', async () => {
        const said: string[] = [];
        for (let i = 0; i < 40; i++) { const r = await f.invoke(STOP); if (!r.ok) said.push(`${i}: ${r.reason}`); }
        expect(said).toEqual([]);
        await f.answer({ kind: 'knowledge.search', query: 'still heard' });
        expect((await f.snapshot()).knowledge.query).toBe('still heard');
    });

    it('one that failed is no longer counted either', async () => {
        const broken = vi.spyOn(f.settings, 'snapshot').mockImplementation(() => { throw new Error('the settings cannot be read'); });
        const said = new Set<string>();
        for (let i = 0; i < 40; i++) { const r = await f.invoke(STOP); said.add(r.ok ? 'answered' : r.reason); }
        broken.mockRestore();
        expect([...said]).toEqual(['the settings cannot be read']);
        await f.answer({ kind: 'knowledge.search', query: 'still heard' });
    });
});

describe('the limit of 32 unfinished actions', () => {
    it('is the same after Stops: one held and 31 more are taken, the next is refused', async () => {
        for (let i = 0; i < 5; i++) await f.answer(STOP);
        const { taken, refusals } = await takenBesideHeld(33);
        expect(taken).toBe(31);
        expect(refusals).toEqual(Array(2).fill(expect.stringContaining('too many pending actions')));
    });

    it('is the same with Stops pressed while an action runs: each is answered at once and takes no place, nor gives one', async () => {
        const { taken } = await takenBesideHeld(33, async () => { for (let i = 0; i < 5; i++) await f.answer(STOP); });
        expect(taken).toBe(31);
    });

    it('CONTROL: without a Stop', async () => {
        const { taken, refusals } = await takenBesideHeld(33);
        expect(taken).toBe(31);
        expect(refusals).toHaveLength(2);
    });
});
