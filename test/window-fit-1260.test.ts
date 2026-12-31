import { describe, expect, it } from 'vitest';
import { AnswerParts, joinParts, PARTS_HELD, PARTS_MAX_BYTES, partsRef } from '../src/core/answer-parts.js';
import { nextWindow, openWindow, widenWindow, type WireRow } from '../src/core/mobile-wire.js';
import { fitDetail, fitRow, roomForRows } from '../src/core/window-fit.js';

/** What one frame to another machine holds (Tynn #1260): the pure half of remote-long-chat-1260.test.ts. */
const FRAME = 384 * 1024;
const size = (v: unknown): number => Buffer.byteLength(JSON.stringify(v));
const row = (n: number, bytes = 1_000): WireRow & { text: string } => ({ id: `r${n}`, text: 'é'.repeat(bytes / 2) });
const many = (n: number): (WireRow & { text: string })[] => Array.from({ length: n }, (_, i) => row(i));

describe('a window bounded in bytes', () => {
    it('opens with the newest rows that fit, widens to the first, and holds every row once', () => {
        const rows = many(500);
        let { state, rows: sent } = openWindow(rows, {}, 50_000);
        let held = [...sent.append];
        expect(held.at(-1)).toBe(rows.at(-1));
        expect(size(sent.append)).toBeLessThanOrEqual(50_000 + 2);
        for (let i = 0; i < 100 && sent.earlier !== 0; i += 1) {
            ({ state, rows: sent } = widenWindow(state, rows));
            expect(size(sent.prepend) + size(sent.append)).toBeLessThanOrEqual(50_000 + 4);
            held = [...sent.prepend!, ...held.slice(0, sent.keep), ...sent.append];
        }
        expect(held).toEqual(rows);
    });

    it('widening carries what changed since the last push too', () => {
        const rows = many(100);
        const opened = openWindow(rows, {}, 20_000);
        const moved = [...rows, row(100)];
        const wide = widenWindow(opened.state, moved);
        expect(wide.rows.append).toEqual([moved[100]]);
        expect(wide.rows.prepend!.length).toBeGreaterThan(0);
        // CONTROL: the next push is on it, with nothing left to say.
        expect(nextWindow(wide.state, moved).rows).toMatchObject({ base: wide.state.seq, append: [] });
    });

    it('a cursor with more after it than fits is answered with the newest, not with a frame too large', () => {
        const rows = many(500);
        const sent = openWindow(rows, { resume: { from: 'r0', after: 'r1' } }, 50_000).rows;
        expect(sent.base).toBeNull();
        expect(size(sent.append)).toBeLessThanOrEqual(50_000 + 2);
    });
});

describe('one row too large for a frame', () => {
    const big = 'z'.repeat(FRAME * 2);
    it.each([
        ['a message', { kind: 'message', speaker: 'agent', peerName: null, text: big }],
        ['a thought', { kind: 'think', text: big, tokens: null }],
        ['a tool call', { kind: 'tool', toolCallId: 't1', name: 'Read', title: 'Read', status: 'completed', toolKind: 'read', rawInput: null, output: big }],
        ['anything else', { kind: 'notice', level: 'info', message: big }],
    ])('%s keeps its id and kind, fits, and says why there is no more of it', (_name, event) => {
        const fitted = fitRow({ id: 'r1', at: 5, event }, FRAME);
        expect([fitted.id, fitted.at, fitted.event.kind]).toEqual(['r1', 5, event.kind]);
        expect(size(fitted)).toBeLessThan(FRAME / 4);
        expect(JSON.stringify(fitted)).toContain('too large to show here');
    });
    it('more of a thought is still that', () => {
        const event = { kind: 'think', text: big, tokens: null, joins: true };
        expect(fitRow({ id: 'r1', event }, FRAME).event).toMatchObject({ kind: 'think', joins: true });
    });
    it('CONTROL: a row that fits is itself', () => {
        const small = { id: 'r1', event: { kind: 'message', text: 'hello' } };
        expect(fitRow(small, FRAME)).toBe(small);
    });
});

it('mail and log lines give way to the rows, the newest kept', () => {
    const list = Array.from({ length: 300 }, (_, n) => ({ id: n, text: 'x'.repeat(4_000) }));
    const fitted = fitDetail({ agent: { id: 'a' }, comms: list, log: list }, FRAME);
    expect(roomForRows(fitted, FRAME)).toBeGreaterThan(FRAME / 2);
    expect([fitted.comms.at(-1)?.id, fitted.log.at(-1)?.id]).toEqual([299, 299]);
    const small = { agent: { id: 'a' }, comms: list.slice(0, 2) };
    expect(fitDetail(small, FRAME)).toBe(small);
});

describe('an answer read in parts', () => {
    const value = { text: 'é"\\'.repeat(300_000) };
    it('is the same answer, no part larger than a frame, and gone once read', async () => {
        const parts = new AnswerParts();
        const { id, count } = partsRef(parts.hold(JSON.stringify(value), FRAME))!;
        const read = async (i: number): Promise<string> => { const p = parts.read(id, i)!; expect(p.length + 1_024).toBeLessThanOrEqual(FRAME); return p; };
        expect(count).toBeGreaterThan(2);
        expect(await joinParts(count, read)).toEqual(value);
        expect(parts.read(id, 0)).toBeNull();
    });
    it('another connection cannot read it, and the oldest of too many is let go', () => {
        const mine = new AnswerParts(), theirs = new AnswerParts();
        const { id } = partsRef(mine.hold(JSON.stringify(value), FRAME))!;
        expect(theirs.read(id, 0)).toBeNull();
        expect(mine.read(id, 0)).not.toBeNull();
        for (let i = 0; i < PARTS_HELD; i += 1) mine.hold(JSON.stringify(value), FRAME);
        expect(mine.read(id, 0)).toBeNull();
    });
    it('over the most it may be, it is refused as before', () => {
        expect(new AnswerParts().hold('x'.repeat(PARTS_MAX_BYTES + 1), FRAME)).toBeNull();
    });
});
