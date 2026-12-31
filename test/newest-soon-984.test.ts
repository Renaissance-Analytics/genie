import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Soon } from '../src/main/newest-soon.js';
import type { Latest } from '../src/core/toolchain-indexes.js';

/** Tynn #984: a look at the tools waits a few seconds for what is newest; an answer that comes later is not lost. */
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const NEW: Latest = { version: '11.9.0', source: 'npm' };
function asked() {
    const answers: Array<(v: Latest | null) => void> = [];
    const came: string[] = [];
    const newest = new Soon<Latest>(() => new Promise((resolve) => { answers.push(resolve); }), (tool) => { came.push(tool); });
    return { newest, answers, came };
}

describe('what is newest, while a page waits (Tynn #984)', () => {
    it('an answer in time is the answer, and nothing is told twice', async () => {
        const { newest, answers, came } = asked();
        const row = newest.soon('npm', '11.1.0');
        answers[0]!(NEW);
        expect(await row).toEqual(NEW);
        expect(came).toEqual([]);
    });

    it('a late one: the row goes on without it after 3 seconds, and is told when it comes; the question is not asked again', async () => {
        const { newest, answers, came } = asked();
        let row: unknown = 'held';
        void newest.soon('npm', '11.1.0').then((r) => { row = r; });
        await vi.advanceTimersByTimeAsync(2_900);
        expect(row).toBe('held');
        await vi.advanceTimersByTimeAsync(101);
        expect(row).toBeNull();
        // A second look in the meantime waits for nothing.
        expect(await newest.soon('npm', '11.1.0')).toBeNull();
        answers[0]!(NEW);
        await vi.advanceTimersByTimeAsync(0);
        expect(came).toEqual(['npm']);
        expect(await newest.fully('npm', '11.1.0')).toEqual(NEW);
        expect(answers).toHaveLength(1);
        // It was for that one reading: the next question is a new one.
        void newest.fully('npm', '11.1.0');
        expect(answers).toHaveLength(2);
    });

    it('nobody answers: nothing is told, and Check again asks anew', async () => {
        const { newest, answers, came } = asked();
        void newest.soon('npm', '11.1.0');
        await vi.advanceTimersByTimeAsync(3_001);
        answers[0]!(null);
        await vi.advanceTimersByTimeAsync(0);
        expect(came).toEqual([]);
        void newest.fully('npm', '11.1.0');
        expect(answers).toHaveLength(2);
    });

    it('asked anew while the first question is still open: only the newer answer counts, whichever comes last (Tynn #1769)', async () => {
        const { newest, answers, came } = asked();
        void newest.soon('codex');
        await vi.advanceTimersByTimeAsync(3_001);
        expect(newest.drop('codex')).toBe(true);
        const anew = newest.soon('codex');
        expect(answers).toHaveLength(2);
        answers[1]!(NEW);
        expect(await anew).toEqual(NEW);
        // The first one comes after it: nobody is told, and nobody gets it.
        answers[0]!({ version: '1.0.0', source: 'npm' });
        await vi.advanceTimersByTimeAsync(0);
        expect(came).toEqual([]);
        expect(newest.late('codex')).toBeNull();
        expect(newest.drop('codex')).toBe(false);
    });

    it('asked anew: the first question is ended, and whoever still waits for it gets the newer answer (Tynn #1769)', async () => {
        const answers: Array<(v: Latest | null) => void> = [], signals: AbortSignal[] = [];
        const newest = new Soon<Latest>((_tool, _installed, signal) => new Promise((resolve) => { answers.push(resolve); signals.push(signal); }), () => {});
        const waits = newest.fully('codex');
        void newest.soon('codex');
        expect(answers).toHaveLength(1);
        newest.drop('codex');
        void newest.soon('codex');
        expect(signals.map((s) => s.aborted)).toEqual([true, false]);
        await vi.advanceTimersByTimeAsync(0);
        answers[1]!(NEW);
        expect(await waits).toEqual(NEW);
    });

    it('an answer for one version is not another’s', async () => {
        const { newest, answers } = asked();
        void newest.soon('php', '8.4.1');
        await vi.advanceTimersByTimeAsync(3_001);
        answers[0]!({ version: '8.4.30', source: 'php.net' });
        await vi.advanceTimersByTimeAsync(0);
        void newest.fully('php', '8.5.1');
        expect(answers).toHaveLength(2);
    });
});
