// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeSignInView } from '../src/core/claude-accounts.js';
import { SignInPending } from '../src/renderer/components/ClaudeSignIn.js';

/** Tynn #752: a cloud's own sign-in page, and its code, in the window the person is at. */
const id = `account_${'a'.repeat(32)}`;
let root: Root, box: HTMLDivElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.body.appendChild(document.createElement('div')); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });
const draw = (over: Partial<ClaudeSignInView>) => {
    const onAct = vi.fn(async () => ({ ok: true }));
    act(() => root.render(<SignInPending signIn={{ accountId: id, label: 'Work account', state: 'browser', by: 'Amazon Bedrock', ...over }} onAct={onAct} />));
    return onAct;
};
const button = (name: string) => box.querySelector<HTMLButtonElement>(`[data-action="${name}"]`);

describe('the sign-in card of a cloud account (Tynn #752)', () => {
    it('shows the code to type, and opens the page from this window with one press', async () => {
        const onAct = draw({ page: { url: 'https://microsoft.com/devicelogin', code: 'ABCD12345' } });
        expect(box.querySelector('[data-sign-in-page-code]')!.textContent).toContain('ABCD12345');
        expect(button('sign-in-copy-code')).not.toBeNull();
        expect(box.querySelector('[data-sign-in-code]')).toBeNull();
        await act(async () => { button('sign-in-open')!.click(); });
        expect(onAct).toHaveBeenCalledWith({ kind: 'open-sign-in', id });
    });

    it('a page that gives a code has the field to bring it back, and names who asks', () => {
        draw({ state: 'code', requestId: 'made-up', by: 'Google Vertex', page: { url: 'https://accounts.google.com/made-up' } });
        expect(button('sign-in-open')).not.toBeNull();
        expect(box.querySelector('[data-sign-in-code]')).not.toBeNull();
        expect(box.querySelector('[data-sign-in-page-code]')).toBeNull();
        expect(box.textContent).not.toContain('Claude Code');
    });

    it('until the page is known it says it is being asked for, and can be cancelled', () => {
        draw({});
        expect(box.textContent).toContain('Asking Amazon Bedrock for its sign-in page');
        expect(button('sign-in-open')).toBeNull();
        expect(button('sign-in-cancel')).not.toBeNull();
    });

    it('Claude’s own sign-in is as it was', () => {
        act(() => root.render(<SignInPending signIn={{ accountId: id, label: 'Work account', state: 'browser' }} onAct={async () => {}} />));
        expect(box.textContent).toContain('Finish signing in to Work account in your browser.');
    });
});
