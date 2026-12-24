// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasTypedText, watchTypedText } from '../src/main/page-typed-text.js';
import { typedTextOf, type TypedFrame, type TypedPage } from '../src/main/page-typed-text-frames.js';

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

    it('the page wrote its document anew, as an editor in a frame does: heard again after the next watch', () => {
        const forget = vi.spyOn(document, 'addEventListener');
        watchTypedText();
        expect(forget.mock.calls.map(([event]) => event)).toEqual(['focusin', 'input']);
        forget.mockRestore();
    });

    it('a page nothing watched yet does not answer no', () => {
        const world = globalThis as typeof globalThis & { genieTypedText?: unknown };
        const kept = world.genieTypedText;
        delete world.genieTypedText;
        expect(hasTypedText()).toBeNull();
        world.genieTypedText = kept;
    });
});

const WATCH = `(${watchTypedText})()`;
const ASK = `(${hasTypedText})()`;

/** A page of Electron's, as far as this asks: its top frame's answer, and those of the frames inside it. */
function page(top: unknown = false) {
    const heard = new Map<string, Array<(...args: never[]) => void>>();
    const frames: TypedFrame[] = [];
    const ran: string[] = [];
    const frame = (name: string, answer: () => unknown, parent: unknown = 'the page'): TypedFrame & { ready: () => void } => {
        let ready = (): void => {};
        return {
            parent, on: (_event, listener) => { ready = listener; }, ready: () => ready(),
            executeJavaScript: async (code) => { ran.push(`${name} ${code === WATCH ? 'watch' : code === ASK ? 'ask' : 'OTHER'}`); return code === ASK ? answer() : undefined; },
        };
    };
    frames.push(frame('top', () => { throw new Error('the top frame is asked in a world of its own'); }, null));
    const it: TypedPage = {
        on: (event: string, listener: (...args: never[]) => void) => { heard.set(event, [...(heard.get(event) ?? []), listener]); },
        mainFrame: { framesInSubtree: frames },
        executeJavaScriptInIsolatedWorld: async (_world, [script]) => { ran.push(`page ${script?.code === WATCH ? 'watch' : 'ask'}`); return script?.code === ASK ? top : undefined; },
    };
    const say = (event: string, ...args: unknown[]) => { for (const l of heard.get(event) ?? []) (l as (...a: unknown[]) => void)(...args); };
    const add = (name: string, answer: () => unknown) => { const f = frame(name, answer); frames.push(f); say('frame-created', {}, { frame: f }); return f; };
    return { it, ran, say, add };
}

describe('every frame of the page is asked', () => {
    it('nothing typed in the page or in any frame: no; each was asked', async () => {
        const p = page();
        const typed = typedTextOf(p.it, 50);
        p.add('a', () => false);
        p.add('b', () => false);
        p.ran.length = 0;
        expect(await typed()).toBe(false);
        expect(p.ran.sort()).toEqual(['a ask', 'b ask', 'page ask']);
    });

    it('typed in a frame inside the page, of whichever site: yes', async () => {
        const p = page();
        const typed = typedTextOf(p.it, 50);
        p.add('a', () => false);
        p.add('b', () => true);
        expect(await typed()).toBe(true);
    });

    it('a frame that does not answer in time, fails, or says something else counts as one with text', async () => {
        for (const answer of [() => new Promise(() => {}), () => { throw new Error('gone'); }, () => null, () => 'no']) {
            const p = page();
            const typed = typedTextOf(p.it, 20);
            p.add('a', () => false);
            p.add('b', answer);
            expect(await typed(), String(answer)).toBe(true);
        }
    });

    it('the same limit is for all of them together, not for one after another', async () => {
        vi.useFakeTimers();
        try {
            const p = page();
            const typed = typedTextOf(p.it, 2_000);
            for (const name of ['a', 'b', 'c']) p.add(name, () => new Promise(() => {}));
            let answer: boolean | null = null;
            void typed().then((a) => { answer = a; });
            await vi.advanceTimersByTimeAsync(2_000);
            expect(answer).toBe(true);
        } finally { vi.useRealTimers(); }
    });

    it('the page itself: as before', async () => {
        expect(await typedTextOf(page(true).it, 50)()).toBe(true);
        expect(await typedTextOf(page(null).it, 50)()).toBe(true);
    });

    it('a frame is watched as it is made, when it is ready, and when a load in the page ends', () => {
        const p = page();
        typedTextOf(p.it, 50);
        const a = p.add('a', () => false);
        expect(p.ran).toEqual(['a watch']);
        a.ready();
        expect(p.ran).toEqual(['a watch', 'a watch']);
        p.say('did-frame-finish-load');
        expect(p.ran).toEqual(['a watch', 'a watch', 'a watch']);
        p.say('dom-ready');
        expect(p.ran.at(-1)).toBe('page watch');
    });
});

describe('the wiring (source)', () => {
    it('each page of the browser is asked so, within 2 seconds', () => {
        const src = readFileSync('src/main/genie-browser-electron.ts', 'utf8');
        expect(src).toMatch(/typedText: typedTextOf\(wc, TYPED_ANSWER_MS\)/);
        expect(src).toMatch(/const TYPED_ANSWER_MS = 2_000;/);
    });

    it('a frame inside a page runs these two scripts of Genie’s and no other', () => {
        const src = readFileSync('src/main/page-typed-text-frames.ts', 'utf8');
        expect(src.match(/executeJavaScript\(\w+\)/g)).toEqual(['executeJavaScript(code)']);
        expect(src.match(/inFrame\([^)]*\)/g)).toEqual(['inFrame(frame, WATCH)', 'inFrame(f, ASK)']);
    });
});
