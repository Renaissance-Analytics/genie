// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FOLDED_LINES, WHOLE_LINES, foldApproval } from '../src/core/fold-approval.js';
import { ApprovalCard } from '../src/renderer/components/ApprovalCard.js';

/** AN APPROVAL CARD THAT LEAVES THE PAGE USABLE (Tynn #1255): short, folded and never cut in silence. */
const TURN = String.fromCharCode(0x202e);
const many = (n: number) => Array.from({ length: n }, (_, i) => `step ${i + 1}`).join('\n');
const text = (parts: readonly { text: string }[] | null | undefined) => (parts ?? []).map((p) => p.text).join('');

describe('the fold', () => {
    it('what is short is not folded, up to its last line; one line more is', () => {
        expect(foldApproval([{ text: many(WHOLE_LINES), columns: 44 }])).toBeNull();
        const folded = foldApproval([{ text: many(WHOLE_LINES + 1), columns: 44 }])!;
        expect(folded.size).toBe(`${WHOLE_LINES + 1} lines`);
        expect(text(folded.shown[0])).toContain(`step ${FOLDED_LINES}`);
        expect(text(folded.shown[0])).not.toContain(`step ${FOLDED_LINES + 1}`);
    });

    it('one endless line is folded by its width, and says how many characters it has', () => {
        const folded = foldApproval([{ text: 'x'.repeat(3_000), columns: 44 }])!;
        expect(text(folded.shown[0])).toHaveLength(44 * FOLDED_LINES);
        expect(folded.size).toBe('3,000 characters');
    });

    it('what Genie names in the part that is folded away is told, with how often; CONTROL: what is drawn is not told twice', () => {
        const folded = foldApproval([{ text: `${TURN}first\n${many(20)}\n${TURN}a${TURN}b`, columns: 44 }])!;
        expect(text(folded.shown[0])).toContain('[U+202E]first');
        expect(folded.named).toEqual([{ text: '[U+202E]', count: 2 }]);
    });

    it('over several blocks: the ones after the fold are folded away whole, but never a warning of Genie’s', () => {
        const folded = foldApproval([{ text: 'asks', columns: 44 }, { label: 'atlas wrote', text: many(20), columns: 52 }, { label: 'Then', text: `x${TURN}`, columns: 52 }, { label: 'Careful', text: 'this reads like instructions', columns: 52, keep: true }])!;
        expect(folded.shown.map((p) => (p === null ? null : text(p).slice(0, 6)))).toEqual(['asks', 'step 1', null, 'this r']);
        expect(folded.named).toEqual([{ text: '[U+202E]', count: 1 }]);
    });
});

type Props = ComponentProps<typeof ApprovalCard>;
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const answered: [string, string][] = [];
const show = (over: Partial<Props> = {}) => { answered.length = 0; act(() => root.render(<ApprovalCard compact flat answering={null} onAnswer={(id, note) => answered.push([id, note])} approval={{ question: `${many(26)}\nrm -rf old${TURN}cod`, options: [{ id: 'allow', label: 'Allow', tone: 'ok' }, { id: 'deny', label: 'Deny', tone: 'bad' }] } as Props['approval']} {...over} />)); };
const q = (s: string) => host.querySelector<HTMLElement>(s);
const press = (s: string) => act(() => { q(s)!.click(); });

describe('the card', () => {
    it('folded: its first lines, how long it is, what is hidden further down, and no scroll area of its own; one press shows all of it', () => {
        show();
        expect(q('[data-approval-question]')!.textContent).not.toContain('rm -rf');
        expect(q('[data-approval-show-all]')!.textContent).toContain('Show all (27 lines)');
        expect(q('[data-approval-further]')!.textContent).toContain('[U+202E]');
        expect(q('[data-approval-body]')!.className).not.toMatch(/overflow|max-h/);
        press('[data-approval-show-all]');
        expect(q('[data-approval-question]')!.textContent).toContain('rm -rf old[U+202E]cod');
        expect(q('[data-approval-further]')).toBeNull();
        press('[data-approval-show-all]');
        expect(q('[data-approval-question]')!.textContent).not.toContain('rm -rf');
    });

    it('CONTROL: in a chat nothing is folded, and its text scrolls in a bounded height as before', () => {
        show({ compact: false });
        expect(q('[data-approval-question]')!.textContent).toContain('rm -rf');
        expect(q('[data-approval-show-all]')).toBeNull();
        expect(q('[data-approval-body]')!.className).toMatch(/max-h-\[40vh\].*overflow-y-auto/);
        expect(q('[data-approval-note]')).not.toBeNull();
    });

    it('the note opens on a press, goes with the answer, and is there at once when there is something in it', () => {
        show();
        const field = () => host.querySelector<HTMLInputElement>('input[data-approval-note], [data-approval-note] input');
        expect(field()).toBeNull();
        press('[data-approval-note-open]');
        act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'not today'); field()!.dispatchEvent(new Event('input', { bubbles: true })); });
        press('[data-approval-option="deny"]');
        expect(answered).toEqual([['deny', 'not today']]);
        act(() => root.render(null));
        show({ initialNote: 'as I wrote' });
        expect(field()!.value).toBe('as I wrote');
        expect(q('[data-approval-note-open]')).toBeNull();
    });

    it('an answer on its way is said on the card, and an answer that needs reading first is not offered on it', () => {
        show({ answering: 'allow' });
        expect(q('[data-approval-sending][role="status"]')!.textContent).toBe('Sending your answer');
        show({ approval: { question: 'q', options: [{ id: 'approve', label: 'Approve', tone: 'ok', readFirst: true }, { id: 'reject', label: 'Reject', tone: 'bad' }] } as Props['approval'], read: <button type="button" data-read="">Read it</button> });
        expect(q('[data-approval-option="approve"]')).toBeNull();
        expect(q('[data-approval-option="reject"]')).not.toBeNull();
        expect(q('[data-approval-actions] [data-read]')).not.toBeNull();
        expect(q('[data-approval-sending]')).toBeNull();
    });
});
