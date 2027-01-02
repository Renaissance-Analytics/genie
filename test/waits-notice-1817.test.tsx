// @vitest-environment happy-dom
/** SOMEBODY WAITS TO BE LET IN ON A CLOUD WORKSTATION (Tynn #1817): its owner hears it with the window minimized too. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PairRequest } from '../src/core/pair-confirm.js';
import { PairPrompt } from '../src/renderer/components/PairPrompt.js';
import { WaitsNotices } from '../src/main/waits-notices.js';
import { WaitsNotice } from '../src/renderer/components/WaitsNotice.js';

const played = vi.hoisted(() => ({ sounds: [] as unknown[] }));
vi.mock('../src/renderer/alert-sound.js', () => ({ playAlertSound: (sound: unknown) => { if (sound !== null) played.sounds.push(sound); } }));

/** The system's notices as main puts them up, and one window of it. */
class Notice {
    static all: Notice[] = [];
    onclick: (() => void) | null = null;
    open = false;
    readonly options: { body: string };
    constructor(readonly title: string, body: string) { this.options = { body }; Notice.all.push(this); }
    on(_event: 'click', listener: () => void): void { this.onclick = listener; }
    show(): void { this.open = true; }
    close(): void { this.open = false; }
}
class Contents {
    readonly heard = new Map<string, Array<(details?: never) => void>>();
    constructor(readonly id: number) {}
    on(event: string, listener: (details: never) => void): this { this.heard.set(event, [...this.heard.get(event) ?? [], listener as never]); return this; }
    once(event: string, listener: (details: never) => void): this { return this.on(event, listener); }
    say(event: string, details?: object): void { for (const l of this.heard.get(event) ?? []) l(details as never); }
}
let pressedHere: ((id: string) => void) | null = null, page: Contents, toFront: () => Promise<void>;
let n = 0;
let kim: PairRequest, ines: PairRequest;
const ask = (label: string): PairRequest => ({ id: `pair_${++n}`, label, from: '', host: 'atlas', replaces: null, raisedAt: Date.now(), expiresAt: Date.now() + 120_000, guest: { workspace: null, readonly: false, given: true } });
const QUIET = { do_not_disturb: true };

let root: Root, at: HTMLElement, inFront: boolean, pressed: string[];
beforeEach(() => {
    kim = ask('Kim Aalto'); ines = ask('Ines Okafor'); pressed = [];
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    page = new Contents(1); toFront = async () => undefined;
    const main = new WaitsNotices<Contents>((title, body) => new Notice(title, body), (_sender, id) => pressedHere?.(id));
    (window as { genie?: unknown }).genie = { remoteWindows: {
        waitsNotice: (id: string, title: string, body: string) => main.show(page, id, title, body), waitsNoticeOff: (id: string) => main.off(page, id),
        onWaitsPressed: (listener: (id: string) => void) => { pressedHere = listener; return () => { pressedHere = null; }; }, toFront: () => toFront(),
    } };
    Notice.all = []; played.sounds = []; inFront = false;
    vi.spyOn(document, 'hasFocus').mockImplementation(() => inFront);
    at = document.createElement('div'); document.body.append(at); root = createRoot(at);
});
afterEach(async () => { await act(async () => { root.unmount(); }); at.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); delete (window as { genie?: unknown }).genie; });
const draw = async (requests: readonly PairRequest[], settings: Readonly<Record<string, boolean | string>> | null = {}, elsewhere = true, unread = false) => { await act(async () => { root.render(<WaitsNotice requests={[...requests]} elsewhere={elsewhere} settings={settings} unread={unread} onPressed={(id) => { pressed.push(id); }} />); }); };
const open = () => Notice.all.filter((n) => n.open).map((n) => n.title);

describe('the notice', () => {
    it('says who waits and where, once, with its sound', async () => {
        await draw([kim]);
        expect(Notice.all.map((n) => [n.title, n.options.body])).toEqual([['Kim Aalto wants to connect to atlas', 'Allow or Deny in Genie within 2 minutes.']]);
        await draw([kim]);
        expect(Notice.all).toHaveLength(1);
        expect(played.sounds).toHaveLength(1);
        await draw([kim, ines]);
        expect(open()).toEqual(['Kim Aalto wants to connect to atlas', 'Ines Okafor wants to connect to atlas']);
        expect(played.sounds).toHaveLength(2);
    });

    it('goes when that one no longer waits, and the other stays', async () => {
        await draw([kim, ines]);
        await draw([ines]);
        expect(open()).toEqual(['Ines Okafor wants to connect to atlas']);
        await draw([]);
        expect(open()).toEqual([]);
    });

    it('a lost connection takes it off, and the same request is not said again after it', async () => {
        await draw([kim]);
        await draw([kim], {}, false);
        expect(open()).toEqual([]);
        await draw([kim]);
        expect(Notice.all).toHaveLength(1);
        expect(played.sounds).toHaveLength(1);
        // As in a window of its own: the whole page is gone until the connection is back.
        await act(async () => { root.render(null); });
        await draw([]);
        await draw([kim, ines]);
        expect(Notice.all.map((x) => x.title)).toEqual(['Kim Aalto wants to connect to atlas', 'Ines Okafor wants to connect to atlas']);
        expect(played.sounds).toHaveLength(2);
    });

    it.each([['closed, or ended by Genie', 'destroyed', undefined], ['loaded anew', 'did-start-navigation', { isMainFrame: true, isSameDocument: false }], ['crashed', 'render-process-gone', undefined]])('goes with its window: %s', async (_how, event, details) => {
        await draw([kim, ines]);
        expect(open()).toHaveLength(2);
        page.say(event, details);
        expect(open()).toEqual([]);
    });

    it('CONTROL: another address in the same page, or a frame in it, takes nothing off', async () => {
        await draw([kim]);
        page.say('did-start-navigation', { isMainFrame: true, isSameDocument: true });
        page.say('did-start-navigation', { isMainFrame: false, isSameDocument: false });
        expect(open()).toHaveLength(1);
    });

    it('another window’s stay', () => {
        const main = new WaitsNotices<Contents>((title, body) => new Notice(title, body), () => {}), other = new Contents(2);
        main.show(page, 'pair_1', 'a', 'b'); main.show(other, 'pair_1', 'c', 'd');
        page.say('destroyed');
        main.off(page, 'pair_1');
        expect(open()).toEqual(['c']);
        for (const bad of [[1, 'x', 'y'], ['p', null, 'y'], ['p', 'x', {}]]) main.show(other, bad[0], bad[1], bad[2]);
        expect(Notice.all).toHaveLength(2);
    });

    it('a device of the person is said as that', async () => {
        const { guest: _guest, ...device } = kim;
        await draw([{ ...device, own: true }]);
        expect(open()).toEqual(['A device of yours wants to connect to atlas']);
    });

    it('goes with its page', async () => {
        await draw([kim]);
        await act(async () => { root.render(null); });
        expect(open()).toEqual([]);
    });

    it('pressed, this window comes up', async () => {
        const up = vi.fn(async () => undefined);
        toFront = up;
        await draw([kim]);
        await act(async () => { Notice.all[0]!.onclick!(); });
        expect(up).toHaveBeenCalledOnce();
    });

    it('pressed, it names the one it was for, before the window comes up', async () => {
        const order: string[] = [];
        toFront = async () => { order.push(`front, after ${pressed.join()}`); };
        await draw([kim, ines]);
        await act(async () => { Notice.all[1]!.onclick!(); });
        expect(order).toEqual([`front, after ${ines.id}`]);
    });

    it('it says the time that is left, not the whole of it', async () => {
        await draw([{ ...kim, raisedAt: Date.now() - 90_000, expiresAt: Date.now() + 30_000 }]);
        expect(Notice.all.map((x) => x.options.body)).toEqual(['Allow or Deny in Genie. Less than a minute is left.']);
    });

    it('with the window in front there is its sound, and the card is enough', async () => {
        inFront = true;
        await draw([kim]);
        expect(Notice.all).toEqual([]);
        expect(played.sounds).toHaveLength(1);
    });

    it('a sound that is switched off is not played, and the notice comes all the same', async () => {
        await draw([kim], { notification_sounds: false });
        expect(played.sounds).toEqual([]);
        expect(open()).toHaveLength(1);
    });
});

describe('Do not disturb', () => {
    it('nothing is said; when it ends, whoever still waits is', async () => {
        await draw([kim, ines], QUIET);
        expect(Notice.all).toEqual([]);
        expect(played.sounds).toEqual([]);
        await draw([kim], QUIET);
        await draw([kim], { do_not_disturb: false });
        expect(Notice.all.map((n) => [n.title, n.options.body])).toEqual([['Kim Aalto wants to connect to atlas', 'Allow or Deny in Genie within 2 minutes.']]);
        expect(played.sounds).toHaveLength(1);
    });

    it('not known yet whether it is on: nothing is said before it is', async () => {
        await draw([kim], null, true, true);
        expect(Notice.all).toEqual([]);
        await draw([kim], {});
        expect(Notice.all.map((n) => n.options.body)).toEqual(['Allow or Deny in Genie within 2 minutes.']);
    });

    it('it cannot be read at all: that holds nothing back', async () => {
        await draw([kim], null);
        expect(open()).toHaveLength(1);
        expect(played.sounds).toHaveLength(1);
    });
});

describe('CONTROL', () => {
    it('on this machine the notice is the app\'s own, and a device that is being paired is no person who waits', async () => {
        await draw([kim], {}, false);
        const { guest: _guest, ...device } = kim;
        await draw([device]);
        expect(Notice.all).toEqual([]);
        expect(played.sounds).toEqual([]);
    });

    it('the press reaches the window it was made for', () => {
        const main = readFileSync('src/main/main.ts', 'utf8'), preload = readFileSync('src/main/preload.ts', 'utf8');
        expect(preload).toContain("toFront: () => ipcRenderer.invoke('genie:remote-window-front')");
        // The app's own notice of this computer does the same: its card first, then the window.
        expect(main).toMatch(/pressedAsk = request\.id;\s+if \(window && !window\.isDestroyed\(\)\) window\.webContents\.send\('genie:ask-pressed'\);\s+revealMainWindow/);
        expect(main).toMatch(/handle\('genie:remote-window-front', \(event\) => \{\s+const win = BrowserWindow\.fromWebContents\(event\.sender\);/);
    });
});

describe('the card of the one that was pressed', () => {
    const card = async (requests: readonly PairRequest[], first: { id: string } | null = null) => { await act(async () => { root.render(<PairPrompt requests={requests} first={first} elsewhere onAnswer={async () => ({ ok: true })} />); }); };
    const title = () => at.querySelector('h2')?.textContent ?? null, button = (what: string) => at.querySelector<HTMLButtonElement>(`[data-action="${what}"]`);
    it('comes first, whoever waits longer', async () => {
        await card([kim, ines]);
        expect(title()).toBe('Let Kim Aalto in?');
        await card([kim, ines], { id: ines.id });
        expect(title()).toBe('Let Ines Okafor in?');
        expect(at.textContent).toContain('1 more waiting');
        await card([kim, ines], { id: kim.id });
        expect(title()).toBe('Let Kim Aalto in?');
    });
    it('is over: that is said, and the next name comes only after it', async () => {
        const first = { id: ines.id };
        await card([kim, ines], first);
        await card([kim], first);
        expect(title()).toBeNull();
        expect(button('allow-pair')).toBeNull();
        expect(at.textContent).toContain('Ines Okafor left before you answered.');
        expect(at.textContent).toContain('1 more waiting');
        await act(async () => { button('dismiss-pair-outcome')!.click(); });
        expect(title()).toBe('Let Kim Aalto in?');
    });
    it('was over before it was pressed: no other name takes its place', async () => {
        await card([kim], { id: ines.id });
        expect(title()).toBeNull();
        expect(at.textContent).toContain('Whoever that was no longer waits.');
    });
    it('by itself after a moment, and a press of long ago holds nobody up', async () => {
        vi.useFakeTimers();
        try {
            const first = { id: ines.id };
            await card([kim], first);
            await act(async () => { vi.advanceTimersByTime(8_000); });
            expect(title()).toBe('Let Kim Aalto in?');
            const again = { id: ines.id };
            await card([], again);
            await act(async () => { vi.advanceTimersByTime(30_000); });
            await card([kim], again);
            expect(title()).toBe('Let Kim Aalto in?');
        } finally { vi.useRealTimers(); }
    });
    it.each([['8 s later, at once', 8_000, 0], ['3 s later, when those 8 s are over', 3_000, 5_000]])('was there and is over, nobody else waits: who asks %s is shown', async (_n, later, still) => {
        vi.useFakeTimers();
        try {
            const first = { id: ines.id };
            await card([ines], first);
            await act(async () => { button('allow-pair')!.click(); });
            await card([], first);
            expect(at.textContent).toContain('Ines Okafor is connected.');
            await act(async () => { vi.advanceTimersByTime(later); });
            await card([kim], first);
            if (still > 0) { expect(title()).toBeNull(); await act(async () => { vi.advanceTimersByTime(still); }); }
            expect(title()).toBe('Let Kim Aalto in?');
        } finally { vi.useRealTimers(); }
    });
});
