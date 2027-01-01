// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';

/**
 * NO KEY MEANT FOR SOMETHING ELSE ANSWERS THE QUESTION WITH A LIMIT (Tynn #1360): it comes by itself, and some desktops give it the
 * keyboard. Enter, space and letters are the page's own (nothing in it has a button's focus); the rest is main's.
 */
type Heard = Map<string, (...args: never[]) => void>;
const made = vi.hoisted(() => ({ windows: [] as { options: Record<string, unknown>; url: string; did: string[]; on: Map<string, (...a: never[]) => void>; page: Map<string, (...a: never[]) => void> }[] }));
vi.mock('electron', () => ({
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }), getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }) },
    BrowserWindow: class {
        readonly me: (typeof made.windows)[number];
        gone = false;
        readonly webContents;
        constructor(options: Record<string, unknown>) {
            const on: Heard = new Map(), page: Heard = new Map(), me = { options, url: '', did: [] as string[], on, page };
            this.me = me; made.windows.push(me);
            const hear = (map: Heard) => (e: string, l: (...a: never[]) => void) => { map.set(e, l); };
            this.webContents = { on: hear(page), once: hear(page), setWindowOpenHandler: () => {}, loadURL: (url: string) => { me.url = url; return Promise.resolve(); } };
        }
        once(e: string, l: (...a: never[]) => void) { this.me.on.set(e, l); }
        setMenu(menu: null) { if (menu === null) this.me.did.push('no menu'); }
        isDestroyed() { return this.gone; }
        showInactive() { this.me.did.push('shown without the keyboard'); }
        destroy() { this.gone = true; this.me.did.push('gone'); this.me.on.get('closed')?.(); }
    },
}));
const { askInWindow, closeQuestionPage } = await import('../src/main/close-question-window.js');

const WORDS = { title: 'Unsaved changes', message: '.env is not saved.', detail: 'No answer from the window with .env.', closesIn: 8, buttons: ['Save', 'Close without saving'], cancelId: 2 };
const page = () => new DOMParser().parseFromString(closeQuestionPage(WORDS), 'text/html');
beforeEach(() => { made.windows.length = 0; });

describe('its page', () => {
    it('the keyboard is on the panel, which reads the question; the first thing Tab comes to is Save', () => {
        const doc = page(), focus = [...doc.querySelectorAll('[autofocus]')];
        expect(focus.map((e) => [e.tagName, e.getAttribute('role'), e.getAttribute('tabindex')])).toEqual([['MAIN', 'alertdialog', '-1']]);
        expect(['aria-labelledby', 'aria-describedby'].map((a) => doc.getElementById(focus[0]!.getAttribute(a)!)!.textContent)).toEqual([WORDS.message, `${WORDS.detail} Without an answer Genie closes in 8 s.`]);
        expect([...doc.querySelectorAll('a, button, input, [tabindex]:not(main)')].map((e) => e.textContent)).toEqual(WORDS.buttons);
        // Enter outside a form presses nothing of it.
        expect(focus[0]!.closest('form')).toBeNull();
    });

    it('its seconds run down, one at a time, without a script; a screen reader hears how many there were', () => {
        const doc = page(), shown = doc.querySelector('.left')!, css = doc.querySelector('style')!.textContent;
        expect([shown.textContent, shown.getAttribute('aria-hidden'), doc.querySelector('.heard')!.textContent]).toEqual(['', 'true', '8']);
        expect(css).toContain('animation:left 8s steps(8,end) forwards');
        expect(css).toContain('@keyframes left{from{--left:8}to{--left:0}}');
        const still = closeQuestionPage({ ...WORDS, closesIn: undefined });
        expect(still).not.toContain('Genie closes in');
    });

    it('a file’s name is only ever text, and the page runs nothing', () => {
        const doc = new DOMParser().parseFromString(closeQuestionPage({ ...WORDS, message: '<img src=x onerror=1>"&.env' }), 'text/html');
        expect(doc.getElementById('message')!.textContent).toBe('<img src=x onerror=1>"&.env');
        expect(doc.querySelectorAll('img, script')).toHaveLength(0);
    });
});

describe('the answer', () => {
    const ask = (over: BrowserWindow | null = null) => {
        const gone = new AbortController();
        let said: number | null = null;
        void askInWindow('/genie/main', over, { ...WORDS, signal: gone.signal }).then((r) => { said = r.response; });
        const w = made.windows[0]!;
        const key = (k: string) => w.page.get('before-input-event')!({} as never, { type: 'keyDown', key: k } as never);
        const goes = (url: string) => { let stopped = false; w.page.get('will-navigate')!({ preventDefault: () => { stopped = true; } } as never, url as never); return stopped; };
        return { w, gone, key, goes, said: async () => { await Promise.resolve(); await Promise.resolve(); return said; } };
    };

    it('no key gives one before Tab, Esc neither; after Tab Esc puts the question away', async () => {
        const q = ask();
        for (const k of ['Enter', ' ', 'a', 'Escape']) q.key(k);
        expect(await q.said()).toBeNull();
        q.key('Tab'); expect(await q.said()).toBeNull();
        q.key('Escape'); expect(await q.said()).toBe(2);
        expect(q.w.did.at(-1)).toBe('gone');
    });

    it.each([['genie-close:0?', 0], ['genie-close:1', 1]])('the button that goes to %s is button %i', async (url, button) => {
        const q = ask(); expect(q.goes(url)).toBe(true);
        expect(await q.said()).toBe(button);
        expect(q.w.did.at(-1)).toBe('gone');
    });

    it('it goes nowhere else, and that is no answer', async () => {
        const q = ask();
        expect(['https://example.com/', 'genie-close:7', 'genie-close:'].map(q.goes)).toEqual([true, true, true]);
        expect(await q.said()).toBeNull();
    });

    it('its X, and a question that is not wanted any more', async () => {
        const x = ask(); x.w.on.get('closed')!(); expect(await x.said()).toBe(2);
        made.windows.length = 0;
        const late = ask(); late.gone.abort(); expect(await late.said()).toBe(2);
        expect(late.w.did.at(-1)).toBe('gone');
    });

    it('it is in front of everything, over the middle of the window it is about, and is shown without the keyboard', () => {
        const over = { getBounds: () => ({ x: 1500, y: 100, width: 400, height: 600 }) } as BrowserWindow;
        const q = ask(over);
        expect(q.w.options).toMatchObject({ alwaysOnTop: true, parent: over, show: false, x: 1440, y: 290 });
        q.w.on.get('ready-to-show')!();
        expect(q.w.did).toEqual(['no menu', 'shown without the keyboard']);
    });
});
