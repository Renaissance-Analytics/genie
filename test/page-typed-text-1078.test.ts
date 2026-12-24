// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { hasTypedText, watchTypedText } from '../src/main/page-typed-text.js';

/*
 * WHAT A PERSON TYPED IN A PAGE AND DID NOT SAVE (Tynn #1078): asked before the pages of a machine the person left are
 * closed. The page answers yes or no; the text itself never leaves it.
 */

const focus = (e: Element) => e.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
const input = (e: Element) => e.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
/** As a person does: into the field, then the text, and the page hears it. */
function type(id: string, value: string): void {
    focus(field(id));
    field(id).value = value;
    input(field(id));
}
const FORM = '<form><input id="name" value="Ada"><textarea id="note"></textarea><input id="done" type="checkbox"><select id="team"><option>A</option><option>B</option></select><div id="rich" contenteditable="true">Hello</div></form>';

beforeEach(() => {
    document.body.innerHTML = FORM;
    watchTypedText();
});

describe('typed and not saved', () => {
    it('nothing typed: no, whatever the page itself wrote in its fields', () => {
        field('name').value = 'Grace';
        field('note').value = 'a draft the page loaded';
        expect(hasTypedText()).toBe(false);
    });

    const changes: ReadonlyArray<[string, () => void]> = [
        ['text in a field', () => type('name', 'Grace')],
        ['a note', () => type('note', 'call back on Monday')],
        ['a box ticked', () => { focus(field('done')); field('done').checked = true; input(field('done')); }],
        ['another choice in a list', () => type('team', 'B')],
        ['rich text', () => { focus(field('rich')); field('rich').textContent = 'Hello there'; input(field('rich')); }],
    ];
    it.each(changes)('%s: yes', (_what, change) => {
        expect(hasTypedText()).toBe(false);
        change();
        expect(hasTypedText()).toBe(true);
    });

    it('typed and taken back, sent and emptied by the page, or its field gone: no', () => {
        type('note', 'x');
        type('note', '');
        expect(hasTypedText()).toBe(false);
        type('note', 'sent');
        field('note').value = '';
        expect(hasTypedText()).toBe(false);
        type('note', 'more');
        expect(hasTypedText()).toBe(true);
        field('note').remove();
        expect(hasTypedText()).toBe(false);
    });

    it('a field inside a component of the page is seen too', () => {
        const root = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'open' });
        root.innerHTML = '<input id="in">';
        const inside = root.querySelector('input')!;
        focus(inside);
        inside.value = 'typed';
        input(inside);
        expect(hasTypedText()).toBe(true);
    });

    it('watched again on the same page, what was typed before is still known', () => {
        type('note', 'kept');
        watchTypedText();
        expect(hasTypedText()).toBe(true);
    });
});

describe('the wiring (source)', () => {
    const src = readFileSync('src/main/genie-browser-electron.ts', 'utf8');
    it('it runs in a world of its own on every load, and a page that does not answer in time is not waited for', () => {
        expect(src).toMatch(/wc\.on\('dom-ready', \(\) => \{[^\n]*executeJavaScriptInIsolatedWorld\(TYPED_WORLD, \[\{ code: `\(\$\{watchTypedText\}\)\(\)` \}\]\)/);
        expect(src).toMatch(/typedText: \(\) => within\(TYPED_ANSWER_MS, wc\.executeJavaScriptInIsolatedWorld\(TYPED_WORLD, \[\{ code: `\(\$\{hasTypedText\}\)\(\)` \}\]\)\)/);
    });
});
