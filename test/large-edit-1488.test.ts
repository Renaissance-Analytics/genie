import { describe, expect, it } from 'vitest';
import { attributionFrom, type FileEvent } from '../src/core/files-panel.js';
import { inspectorFor } from '../src/core/inspector.js';
import { COMPARE_MAX_CELLS } from '../src/core/large-file.js';
import { DIFF_TOO_LARGE } from '../src/core/file-edits.js';
import { editLineCounts } from '../src/core/stream-view.js';

/**
 * A VERY LARGE EDIT IS NOT COMPARED (Tynn #1488). Its line counts come from comparing its old text with its new one, and that costs the
 * old lines times the new lines. Above the limit the edit has no counts, as one that sent no old text: never a guess, never a zero.
 */
const lines = (n: number): string => Array.from({ length: n }, () => 'a').join('\n');
const over = Math.floor(Math.sqrt(COMPARE_MAX_CELLS)) + 1;
const big = { file_path: '/w/a.ts', old_string: lines(over), new_string: `b\n${lines(over)}` };
const small = { file_path: '/w/a.ts', old_string: 'a', new_string: 'a\nb' };

describe('the counts of a large edit', () => {
    it('OVER THE LIMIT THERE ARE NONE, alone or beside a small one', () => {
        expect(editLineCounts(big)).toBeNull();
        expect(editLineCounts({ file_path: '/w/a.ts', edits: [small, big] })).toBeNull();
    });

    it('UNDER THE LIMIT IT IS COUNTED, however many lines one side has', () => {
        expect(editLineCounts({ ...big, old_string: lines(over - 3), new_string: `b\n${lines(over - 3)}` })).toEqual({ plus: 1, minus: 0, newFile: false });
        expect(editLineCounts({ file_path: '/w/a.ts', old_string: '', new_string: lines(over * 2) })).toEqual({ plus: over * 2, minus: 0, newFile: true });
    });

    it('A FILE WITH ONE LARGE EDIT HAS NO SUM: a sum without it would be wrong', () => {
        const edit = (rawInput: unknown): FileEvent => ({ agentId: 'one', agentName: 'one', toolKind: 'edit', status: 'completed', rawInput, at: 1 });
        const file = (...inputs: unknown[]) => { const f = attributionFrom(inputs.map(edit), '/w').get('a.ts'); return [f?.plus, f?.minus]; };
        expect(file(small, small)).toEqual([2, 0]);
        expect(file(small, big, small)).toEqual([null, null]);
    });

    it('OPENED, it says that it is too large, from 2,001 lines on each side', () => {
        const n = 2_000;
        const event = (rawInput: unknown) => ({ kind: 'tool', toolKind: 'edit', status: 'completed', rawInput }) as unknown as Parameters<typeof inspectorFor>[0];
        expect(inspectorFor(event({ file_path: '/w/a.ts', old_string: lines(n), new_string: `b\n${lines(n)}` }))).toEqual({ kind: 'none', reason: DIFF_TOO_LARGE });
        expect(inspectorFor(event({ file_path: '/w/a.ts', old_string: lines(n), new_string: `b\n${lines(n - 1)}` })).kind).toBe('diff');
        expect(inspectorFor(event(small)).kind).toBe('diff');
    });
});
