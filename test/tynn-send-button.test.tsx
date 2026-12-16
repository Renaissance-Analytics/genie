// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Button } from '@particle-academy/react-fancy';
import { SendButton } from '../src/renderer/components/TynnBoardForms.js';

/**
 * GC-3 review (Tynn #936, 13c): the Tynn tab's send buttons (Decide, Propose, Accept, Send back, Save…) are the form's
 * primary action, so an ENABLED one must look like the other primary sends in Genie: the chat's Send, which is Fancy's
 * solid `color="violet"` Button. SendButton was a `variant="ghost"` Button painted with `bg-[var(--accent)]`: in dark mode
 * the ghost's own `dark:text-…zinc-300` survives the class merge (washed-out text and icon) and `--accent` is the pale
 * violet-400 text accent, so an enabled Decide looked disabled. The faded look is for disabled or pending only, which
 * Fancy's base `disabled:opacity-50` gives once the button is disabled.
 */

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

/** The colour-bearing classes: backgrounds, text colours, borders, at any state or theme prefix. */
const colourClasses = (el: Element | null): string[] => (el?.getAttribute('class') ?? '').split(/\s+/)
    .filter((c) => /^(?:[a-z-]+:)*(?:bg|text|border)-(?!\[?(?:\d|xs|sm|base|lg|xl|start|left|right|center))/.test(c) && !/^(?:[a-z-]+:)*text-\[\d/.test(c))
    .sort();

function render(node: React.ReactNode): HTMLButtonElement {
    act(() => root.render(node));
    const b = host.querySelector('button');
    if (!b) throw new Error('no button rendered');
    return b;
}

describe('SendButton is the solid primary, like the chat Send', () => {
    it('when enabled, carries exactly the colour classes of Fancy\'s violet primary Button, and no ghost or accent paint', () => {
        const reference = colourClasses(render(<Button color="violet" size="sm">send</Button>));
        expect(reference.length).toBeGreaterThan(0);
        const send = render(<SendButton icon="check-check" label="Decide" busyLabel="Deciding…" busy={false} disabled={false} />);
        expect(send.disabled).toBe(false);
        expect(colourClasses(send)).toEqual(reference);
        const cls = send.getAttribute('class') ?? '';
        expect(cls).not.toMatch(/var\(--accent/);
        expect(cls).not.toMatch(/fancy-text-soft|bg-transparent/);
        // Nothing fades an enabled send: no bare opacity class, only the disabled: one.
        expect(cls.split(/\s+/).filter((c) => /^opacity-/.test(c))).toEqual([]);
    });

    it('fades only when disabled or pending', () => {
        for (const props of [{ busy: true, disabled: false }, { busy: false, disabled: true }]) {
            const send = render(<SendButton icon="check-check" label="Decide" busyLabel="Deciding…" {...props} />);
            expect(send.disabled).toBe(true);
            expect(send.getAttribute('class') ?? '').toMatch(/(?:^|\s)disabled:opacity-50(?:\s|$)/);
        }
        const pending = render(<SendButton icon="check-check" label="Decide" busyLabel="Deciding…" busy disabled={false} />);
        expect((pending.innerText ?? pending.textContent ?? '').trim()).toBe('Deciding…');
    });
});
