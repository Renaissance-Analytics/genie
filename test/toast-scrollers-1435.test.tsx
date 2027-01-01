// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastColumn } from '../src/renderer/components/ToastColumn.js';

/*
 * NOTHING ON ANY PAGE STAYS UNDER THE CARDS (Tynn #1435): the card column marks what scrolls and reaches under it (`data-toast-room`),
 * and one rule of the style sheet gives that the room at its end. A page of 800 px; the cards lie in its left corner. The layout is
 * stated here, with the room counted in as the rule does; that the rule does it is measured in the app (scripts/notices-narrow-cdp.mjs --pages).
 */
const FOOT = 800, GAP = 16;
interface Box { top: number; bottom: number; left?: number; right?: number }
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let page: HTMLDivElement, root: Root, cards: number, looks: number, resized: () => void, boxes: Map<Element, Box>, asked: number, watched: { on: number; off: number };

beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    cards = 0; looks = 0; asked = 0; boxes = new Map(); resized = () => {}; watched = { on: 0, off: 0 };
    vi.stubGlobal('ResizeObserver', class { constructor(say: () => void) { resized = say; } observe() {} unobserve() {} disconnect() {} });
    const Real = globalThis.MutationObserver;
    vi.stubGlobal('MutationObserver', class extends Real { override observe(...of: Parameters<MutationObserver['observe']>) { watched.on++; super.observe(...of); } override disconnect() { watched.off++; super.disconnect(); } });
    const column = (el: Element) => el.hasAttribute('data-toast-column');
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { if (!column(this)) return 0; looks++; return cards; });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        asked++;
        const b = column(this) ? { top: FOOT - GAP - cards, bottom: FOOT - GAP, left: 16, right: 388 } : boxes.get(this) ?? { top: 0, bottom: 0, left: 0, right: 0 };
        const left = b.left ?? 0, right = b.right ?? 700;
        return { ...b, left, right, x: left, y: b.top, width: right - left, height: b.bottom - b.top, toJSON: () => ({}) } as DOMRect;
    });
    page = document.createElement('div'); document.body.appendChild(page);
    const mount = document.createElement('div'); mount.style.display = 'contents'; page.appendChild(mount);
    root = createRoot(mount);
});
afterEach(() => { act(() => root.unmount()); page.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const region = () => page.querySelector('[data-toast-column]')!.parentElement!;
const room = () => Number.parseInt(region()?.style.getPropertyValue('--toast-clear') || '0', 10);
const marked = (el: Element) => el.getAttribute('data-toast-room');
/** Long enough for a change right after another one, too. */
const frame = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 20)); });
const stand = async (height: number) => { await act(async () => { cards = height; resized(); }); await frame(); };
const open = async (height = 0) => { cards = height; await act(async () => { root.render(<ToastColumn>card</ToastColumn>); }); await act(async () => resized()); };

/** Something that scrolls: its box, and how high what it holds is. It never scrolls past its end, as in a browser. */
function scroller(box: Box, content: number, over: { into?: Element; style?: string; grows?: boolean } = {}) {
    const el = document.createElement('div'); el.setAttribute('style', `overflow-y:auto;${over.style ?? ''}`);
    let top = 0, holds = content;
    // A list that follows its end is made shorter by the room; anything else has it after its end.
    const given = () => (el.hasAttribute('data-toast-room') ? room() : 0), shorter = () => el.getAttribute('data-react-fancy-virtual-list-following') === 'true';
    const added = () => (shorter() ? 0 : given()), high = () => box.bottom - box.top + (over.grows ? added() : 0) - (shorter() ? given() : 0);
    const end = () => Math.max(0, Math.max(high(), holds + added()) - high());
    Object.defineProperties(el, {
        clientHeight: { get: high }, scrollHeight: { get: () => Math.max(high(), holds + added()) },
        scrollTop: { get: () => (top = Math.min(top, end())), set: (to: number) => { top = Math.max(0, Math.min(to, end())); } },
    });
    boxes.set(el, box); (over.into ?? region()).appendChild(el);
    return Object.assign(el, { end, holds: (now: number) => { holds = now; } });
}
function words(into: Element, box: Box, tag = 'p') { const el = document.createElement(tag); el.textContent = 'words'; boxes.set(el, box); into.appendChild(el); return el; }
const scrollTo = (el: HTMLElement, to: number) => { el.scrollTop = to; el.dispatchEvent(new Event('scroll')); };

describe('what is marked', () => {
    it('what scrolls and reaches under the cards, while they stand; not what ends above them or lies beside them', async () => {
        await open();
        const list = scroller({ top: 100, bottom: 800 }, 2000), above = scroller({ top: 0, bottom: 90 }, 2000), beside = scroller({ top: 100, bottom: 800, left: 400, right: 700 }, 2000);
        await stand(200);
        expect([marked(list), marked(above), marked(beside)]).toEqual(['end', null, null]);
        expect(room()).toBe(232);
        await stand(0);
        expect([marked(list), room()]).toEqual([null, 0]);
    });
    it('a page that fits is marked only where some of it lies under the cards', async () => {
        await open();
        const short = scroller({ top: 0, bottom: 800 }, 800), low = scroller({ top: 0, bottom: 800 }, 800);
        words(short, { top: 20, bottom: 40 }); words(low, { top: 760, bottom: 780 }, 'button');
        await stand(200);
        expect([marked(short), marked(low)]).toEqual([null, 'end']);
    });
    it('a page that fits loses it again once nothing of it lies under the cards: its own room does not make it a page that scrolls', async () => {
        await open();
        const page_ = scroller({ top: 0, bottom: 800 }, 800), low = words(page_, { top: 760, bottom: 780 }, 'button');
        await stand(200);
        expect(marked(page_), 'CONTROL').toBe('end');
        low.remove(); await frame();
        expect(marked(page_)).toBeNull();
    });
    it('one room, never two: the list that fills a page has it, and not the page', async () => {
        await open();
        const main = scroller({ top: 0, bottom: 800 }, 800), list = scroller({ top: 100, bottom: 800 }, 2000, { into: main });
        words(list, { top: 700, bottom: 720 });
        await stand(200);
        expect([marked(main), marked(list)]).toEqual([null, 'end']);
    });
    it('...and a page that scrolls itself has it, not the list in it: that comes free with the page', async () => {
        await open();
        const main = scroller({ top: 0, bottom: 800 }, 3000), list = scroller({ top: 500, bottom: 780 }, 2000, { into: main });
        await stand(200);
        expect([marked(main), marked(list)]).toEqual(['end', null]);
    });
    it('a page also has it for what stands beside its list', async () => {
        await open();
        const main = scroller({ top: 0, bottom: 800 }, 800); scroller({ top: 100, bottom: 700 }, 2000, { into: main });
        words(main, { top: 750, bottom: 780 }, 'button');
        await stand(200);
        expect(marked(main)).toBe('end');
    });
    it('a list as high as what it holds would only push the page: the page has it', async () => {
        await open();
        const main = scroller({ top: 0, bottom: 800 }, 800), list = scroller({ top: 600, bottom: 780 }, 180, { into: main, grows: true });
        words(list, { top: 700, bottom: 720 });
        await stand(200);
        expect([marked(main), marked(list)]).toEqual(['end', null]);
    });
    it('a terminal is left alone, and so is the page that holds nothing else', async () => {
        await open();
        const main = scroller({ top: 0, bottom: 800 }, 800), terminal = document.createElement('div'); terminal.className = 'xterm'; boxes.set(terminal, { top: 0, bottom: 800 }); main.appendChild(terminal);
        const own = scroller({ top: 0, bottom: 800 }, 5000, { into: terminal }); words(own, { top: 700, bottom: 720 });
        await stand(200);
        expect([marked(main), marked(own)]).toEqual([null, null]);
    });
    it('in a row a block at the end would stand beside: the room goes under it', async () => {
        await open();
        const lanes = scroller({ top: 0, bottom: 800 }, 2000, { style: 'display:flex;padding-bottom:12px' });
        await stand(200);
        expect([marked(lanes), lanes.style.getPropertyValue('--toast-own')]).toEqual(['row', '12px']);
        await stand(0);
        expect([marked(lanes), lanes.style.getPropertyValue('--toast-own')]).toEqual([null, '']);
    });
});

describe('a page whose content runs out of its own box', () => {
    /** As a workspace's page: as high as the window, and what is in it longer. */
    const runsOut = (into: HTMLElement, box: Box, content: () => number, style = '') => {
        const child = document.createElement('section'); child.setAttribute('style', style); boxes.set(child, box);
        Object.defineProperty(child, 'scrollHeight', { get: content }); into.appendChild(child); return child;
    };
    const over = (el: HTMLElement) => el.style.getPropertyValue('--toast-over');
    it('the room is after the content and not after the box, which would be under it', async () => {
        await open();
        const main = scroller({ top: 0, bottom: 800 }, 3000); runsOut(main, { top: 0, bottom: 800 }, () => 3000);
        await stand(200);
        expect([marked(main), over(main)]).toEqual(['end', '2200px']);
        await stand(0);
        expect([marked(main), over(main)]).toEqual([null, '']);
    });
    it('...wherever it is scrolled, and it follows the content', async () => {
        await open();
        let high = 3000; const box = { top: 0, bottom: 800 };
        const main = scroller({ top: 0, bottom: 800 }, 3000), child = runsOut(main, box, () => high);
        // So far that its box has left the window at the top.
        await stand(200); scrollTo(main, 1000); box.top = -1000; box.bottom = -200; await act(async () => resized());
        expect(over(main)).toBe('2200px');
        high = 1500; main.holds(1500); child.className = 'shorter'; await frame();
        expect(over(main)).toBe('700px');
    });
    it('CONTROL: what scrolls in its own box, and a page that is as high as its content, need nothing more', async () => {
        await open();
        const main = scroller({ top: 0, bottom: 800 }, 3000); runsOut(main, { top: 0, bottom: 3000 }, () => 3000); runsOut(main, { top: 100, bottom: 700 }, () => 5000, 'overflow-y:auto');
        await stand(200);
        expect([marked(main), over(main)]).toEqual(['end', '']);
    });
});

describe('it follows the page', () => {
    it('a list that was made shorter and so ends above the cards keeps its mark: without it, it would be under them again', async () => {
        await open();
        const stream = scroller({ top: 100, bottom: 800 }, 2000);
        boxes.set(stream, { top: 100, get bottom() { return 800 - (stream.hasAttribute('data-toast-room') ? room() : 0); } });
        stream.setAttribute('data-react-fancy-virtual-list', ''); stream.setAttribute('data-react-fancy-virtual-list-following', 'true');
        await stand(200);
        for (let i = 0; i < 4; i++) { expect(marked(stream), `look ${i}`).toBe('list'); await act(async () => resized()); }
        await stand(0);
        expect(marked(stream)).toBeNull();
    });
    it('an area that appears while cards stand, one that is opened, and another page', async () => {
        await open(); await stand(200);
        const first = scroller({ top: 0, bottom: 800 }, 2000); await frame();
        expect(marked(first)).toBe('end');
        const box = document.createElement('div'); region().appendChild(box);
        const closed = scroller({ top: 0, bottom: 0 }, 0, { into: box }); await frame();
        expect(marked(closed)).toBeNull();
        boxes.get(closed)!.bottom = 800; closed.holds(2000);
        box.className = 'open'; await frame();
        expect(marked(closed)).toBe('end');
        first.remove(); box.remove();
        const next = scroller({ top: 0, bottom: 800 }, 2000); await frame();
        expect(marked(next)).toBe('end');
    });
    it.each(['xterm', 'webview', 'iframe'])('what changes inside a terminal or a web page starts no look: %s', async (what) => {
        await open(); await stand(200);
        const box = document.createElement(what === 'xterm' ? 'div' : what), line = document.createElement('span'), beside = document.createElement('span');
        if (what === 'xterm') box.className = 'xterm';
        box.appendChild(line); region().append(box, beside); await frame();
        looks = 0;
        line.style.width = '12px'; line.className = 'cursor'; line.appendChild(document.createElement('i')); box.style.opacity = '0.9'; await frame();
        expect(looks).toBe(0);
        beside.className = 'open'; await frame();
        expect(looks, 'CONTROL: beside it, it does').toBe(1);
    });
    it('a page that changes all the time is looked at ten times a second at most, the first change at once and the last one too', async () => {
        await open(); await stand(200);
        const busy = document.createElement('span'), box = document.createElement('div'); region().append(busy, box); await frame();
        const late = scroller({ top: 0, bottom: 0 }, 0, { into: box }); await frame(); await frame();
        looks = 0;
        busy.className = 'turn'; await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
        expect(looks, 'the first at once').toBe(1);
        const from = performance.now();
        await act(async () => { for (let i = 0; i < 40; i++) { busy.style.width = `${i}px`; await new Promise((r) => setTimeout(r, 10)); } });
        const time = performance.now() - from;
        expect(looks).toBeGreaterThan(1);
        expect(looks).toBeLessThanOrEqual(Math.ceil(time / 100) + 2);
        boxes.get(late)!.bottom = 800; late.holds(2000); box.className = 'open'; await frame();
        expect(marked(late)).toBe('end');
    });
    it('a resize: what no longer reaches under them loses it, what does now has it', async () => {
        await open();
        const list = scroller({ top: 0, bottom: 800 }, 2000); await stand(200);
        expect(marked(list)).toBe('end');
        boxes.set(list, { top: 0, bottom: 800, left: 400, right: 700 }); await act(async () => resized());
        expect(marked(list)).toBeNull();
        boxes.set(list, { top: 0, bottom: 800 }); await act(async () => resized());
        expect(marked(list)).toBe('end');
    });
    it('while no card stands nothing is watched and nothing is measured', async () => {
        await open();
        const list = scroller({ top: 0, bottom: 800 }, 2000); await frame();
        expect(watched.on).toBe(0);
        asked = 0;
        scroller({ top: 0, bottom: 800 }, 2000); scrollTo(list, 300); await frame();
        expect(asked).toBe(0);
        // CONTROL: with a card it is.
        await stand(200);
        expect([watched.on > 0, asked > 0]).toEqual([true, true]);
        scrollTo(list, 0); await stand(0);
        expect(watched.off).toBeGreaterThan(0);
        asked = 0;
        scroller({ top: 0, bottom: 800 }, 2000); await frame();
        expect(asked).toBe(0);
    });
});

describe('what the person is reading does not move', () => {
    it('scrolled up in a list: it stays where it is as cards come, grow and go', async () => {
        await open();
        const list = scroller({ top: 0, bottom: 800 }, 2000); scrollTo(list, 500);
        for (const height of [200, 400, 100, 0]) { await stand(height); expect(list.scrollTop, `${height}`).toBe(500); }
        expect([marked(list), room()]).toEqual([null, 0]);
    });
    it('at its start it stays at its start, also where all of it fits', async () => {
        await open();
        const list = scroller({ top: 0, bottom: 800 }, 800); words(list, { top: 760, bottom: 780 });
        for (const height of [200, 400]) { await stand(height); expect([marked(list), list.scrollTop]).toEqual(['end', 0]); }
    });
    it('at its end it stays at its end, above the cards, also when they grow', async () => {
        await open();
        const list = scroller({ top: 0, bottom: 800 }, 2000); scrollTo(list, 9999);
        expect(list.scrollTop).toBe(1200);
        await stand(200); expect(list.scrollTop).toBe(1200 + 232);
        await stand(400); expect(list.scrollTop).toBe(1200 + 432);
    });
    it('as they go, what rests on the room keeps it, and gives it back as the person scrolls up', async () => {
        await open();
        const list = scroller({ top: 0, bottom: 800 }, 2000); await stand(200); scrollTo(list, 1432);
        await stand(0);
        expect([list.scrollTop, room(), marked(list)]).toEqual([1432, 232, 'end']);
        scrollTo(list, 1300); await frame();
        expect([list.scrollTop, room()]).toEqual([1300, 100]);
        scrollTo(list, 900); await frame();
        expect([list.scrollTop, room(), marked(list)]).toEqual([900, 0, null]);
    });
    it('...and another page has nothing of it', async () => {
        await open();
        const list = scroller({ top: 0, bottom: 800 }, 2000); await stand(200); scrollTo(list, 1432); await stand(0);
        list.remove(); await frame();
        expect(room()).toBe(0);
    });
    it('a list that follows its end by itself (an agent’s stream) is made shorter, not scrolled, and rests on nothing', async () => {
        await open();
        const stream = scroller({ top: 0, bottom: 800 }, 2000);
        stream.setAttribute('data-react-fancy-virtual-list', ''); stream.setAttribute('data-react-fancy-virtual-list-following', 'true'); scrollTo(stream, 9999);
        await stand(200);
        expect([marked(stream), stream.scrollTop]).toEqual(['list', 1200]);
        scrollTo(stream, 9999); // As it follows its end by itself.
        expect([stream.scrollTop, stream.clientHeight]).toEqual([1432, 568]);
        await stand(0);
        expect([marked(stream), room()]).toEqual([null, 0]);
    });
});

describe('one place gives the room', () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : [p.split(String.fromCharCode(92)).join('/')]; });
    it('the rule: a block at the end, a strip under a row, a shorter list; and a key stops above the cards', () => {
        const css = readFileSync('src/renderer/styles.css', 'utf8').replace(/\s+/g, ' ');
        expect(css).toContain('[data-toast-room] { scroll-padding-bottom: var(--toast-clear, 0px); }');
        expect(css).toMatch(/\[data-toast-room='end'\]::after, \[data-toast-room='list'\]\[data-react-fancy-virtual-list-following='false'\]::after \{ content: ''; display: block; flex: none; grid-column: 1 \/ -1; height: calc\(var\(--toast-clear, 0px\) \+ var\(--toast-over, 0px\)\); \}/);
        expect(css).toContain("[data-toast-room='row'] { padding-bottom: calc(var(--toast-own, 0px) + var(--toast-clear, 0px)) !important; }");
        expect(css).toContain("[data-toast-room='list'][data-react-fancy-virtual-list-following='true'] { height: calc(100% - var(--toast-clear, 0px)) !important; }");
    });
    it('no page adds room of its own: it would be there twice', () => {
        expect(files('src').filter((f) => readFileSync(f, 'utf8').includes('--toast-clear')).sort()).toEqual(['src/renderer/styles.css', 'src/renderer/toast-scrollers.ts']);
    });
});

/** Seen in pictures of a plan that waits (Tynn #874): a card as high as the column may be pushed "+3 more waiting for approval" out at its top. */
describe('a high card leaves room for "+N more" over it', () => {
    const lines = async (props: object): Promise<string> => { await act(async () => { root.render(<ToastColumn leaveRoom {...props}>card</ToastColumn>); }); return document.querySelector<HTMLElement>('[data-toast-column]')!.style.getPropertyValue('--toast-lines'); };
    it.each([['no such line', {}, '0px'], ['one', { counted: 1, others: 1 }, '36px'], ['one of approvals and one of notices', { counted: 2, others: 4 }, '72px']] as const)('in a page with room for whole cards: %s', async (_what, props, room) => {
        expect(await lines(props)).toBe(room);
    });
    it('CONTROL: in a small page each other card is a line, and "+N more" is among them', async () => {
        expect(await lines({ counted: 1, others: 2, room: { tight: true, open: null, onOpen: () => undefined } })).toBe('72px');
    });
});
