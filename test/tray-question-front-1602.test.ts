import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { questionInFront } from '../scripts/launcher-row-lib.mjs';

/*
 * A key goes to the window in front, whichever that is. The row that answers the tray's question with the keyboard once pressed Tab
 * and Enter while the question stood open and unanswered: they went elsewhere, and the row could not say where. It looks first now.
 */
describe('the keys for the tray\'s question', () => {
    const question = { title: 'Genie', process: 'Genie', pid: 6292 };

    it('are for the launcher\'s own question', () => {
        expect(questionInFront(question, 6292)).toBe(true);
    });

    it.each([
        ['a question of Windows', { title: 'Pick an app', process: 'OpenWith', pid: 4172 }],
        ['Genie\'s own window, which has the same title', { ...question, pid: 7000 }],
        ['another window of the launcher', { ...question, title: 'Genie panel' }],
        ['a window that could not be read', null],
    ])('are not pressed with %s in front', (_what, front) => {
        expect(questionInFront(front, 6292)).toBe(false);
    });

    it('are not pressed when the launcher is not known', () => {
        expect(questionInFront(null, null)).toBe(false);
    });

    it('are pressed by the row through that look only', () => {
        const row = readFileSync('scripts/stop-remembers-cdp.mjs', 'utf8');
        expect(row).toContain('pressInQuestion(');
        expect(row).not.toMatch(/\bpressKey\b/);
    });
});
