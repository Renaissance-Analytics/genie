import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { closePagesQuestion, THIS_COMPUTER, type BrowserMachine } from '../src/core/browser-machines.js';
import { besideWindows, type Rect } from '../src/core/browser-placement.js';
import { isNewWindowKey } from '../src/core/genie-browser.js';
import type { Activation } from '../src/core/window-activation.js';
import { runBrowserLink } from '../src/main/browser-process-link.js';
import { BrowserService, type BrowserEvent } from '../src/main/browser-service.js';
import { deviceLinkProtocol } from '../src/main/device-link-protocol.js';
import { DeviceLinkService, type ConnectGrant, type DeviceLinkEvent, type DeviceSocket } from '../src/main/device-link-service.js';
import { GenieBrowserSet } from '../src/main/genie-browser-set.js';
import type { BrowserSnapshot, TabViewEvents } from '../src/main/genie-browser-window.js';
import { PopKeypair } from '../src/main/relay-member.js';
import { RemoteBrowsers } from '../src/main/remote-browsers.js';
import { mintConnectGrant } from '../src/main/tynn-network.js';
import { GenieBrowserChrome } from '../src/renderer/components/GenieBrowserChrome.js';

/*
 * SEVERAL WINDOWS OF THE GENIE BROWSER, EACH ON ITS OWN MACHINE (Tynn #1078, second half; the owner, 2026-12-23: "a
 * Workstation selector in it's header for letting me brose sites on connected workstations"). A person's window is never
 * switched to another machine by itself, an agent's site never comes to the front, and a login to another machine lasts
 * as long as something here still shows that machine.
 */

const STUDIO: BrowserMachine = { key: 'relay:ws_studio', name: 'studio', hosts: ['tracker.gen', 'payroll.gen'], notice: null };
const ATTIC: BrowserMachine = { key: 'direct:00112233aabbccdd', name: 'attic', hosts: ['tracker.gen'], notice: null };

const settled = () => new Promise((r) => setTimeout(r, 0));

interface FakeView { readonly id: string; readonly window: string; readonly machine: string; readonly loads: string[]; readonly events: TabViewEvents; destroyed: boolean; visible: boolean; typed: Promise<boolean> }

function browser(connected: readonly BrowserMachine[] = [STUDIO, ATTIC]) {
    const views: FakeView[] = [];
    const made: Array<{ key: string; activation: Activation; beside?: string; anchor?: Rect }> = [];
    const raised: Array<{ key: string; activation: Activation }> = [];
    const pushed = new Map<string, BrowserSnapshot>();
    const ended: string[] = [];
    /** The windows whose own page was given the keyboard. */
    const keyboard: string[] = [];
    const heard = new Set<string>();
    const questions: Array<{ name: string; pages: readonly string[] }> = [];
    const person = { answer: async (): Promise<boolean> => { throw new Error('nothing was to be asked'); } };
    const set: GenieBrowserSet = new GenieBrowserSet({
        enabledHosts: () => ['tracker.gen', 'docs.gen'],
        endSession: (machine) => { ended.push(machine); },
        makeWindow: (key, how) => {
            made.push({ key, ...how });
            return {
                createView: (id, events, _url, machine) => {
                    const v: FakeView = { id, window: key, machine, loads: [], events, destroyed: false, visible: false, typed: Promise.resolve(false) };
                    views.push(v);
                    return { load: (u) => { v.loads.push(u); events.loading(); }, back() {}, forward() {}, reload() {}, setBounds() {}, setVisible: (visible) => { v.visible = visible; }, typedText: () => v.typed, destroy() { v.destroyed = true; v.visible = false; } };
                },
                openExternal: () => {},
                push: (snapshot) => {
                    pushed.set(key, snapshot);
                    const q = snapshot.question;
                    if (!q || heard.has(`${key} ${q.id}`)) return;
                    heard.add(`${key} ${q.id}`);
                    questions.push({ name: q.name, pages: q.pages });
                    void person.answer().then((close) => { set.browser(key)?.answer(q.id, close); });
                },
                bringUp: (activation) => { raised.push({ key, activation }); },
                takeKeyboard: () => { keyboard.push(key); },
                close: () => { set.closed(key); },
            };
        },
    });
    set.machines(connected);
    const key = (n: number): string => made[n]!.key;
    const at = (n: number) => set.browser(key(n))!;
    const now = (n: number) => { const s = at(n).snapshot(); return { machine: s.machine, active: s.active, tabs: s.tabs.map((t) => `${t.machine} ${t.url}`) }; };
    return Object.assign(person, { set, views, made, raised, pushed, ended, keyboard, questions, key, at, now });
}

describe('two windows, two machines', () => {
    it('a new window opens on the welcome page, on the machine of the window it was asked in, beside it', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.at(0).choose(STUDIO.key);
        t.set.newWindow({ from: t.key(0) });
        expect(t.made).toHaveLength(2);
        expect(t.made[1]).toMatchObject({ activation: 'user-gesture', beside: t.key(0) });
        expect(t.now(1)).toEqual({ machine: STUDIO.key, active: null, tabs: [] });
        expect(t.at(1).snapshot().sites).toEqual(['tracker.gen', 'payroll.gen']);
        expect(t.now(0)).toMatchObject({ tabs: [`${THIS_COMPUTER} https://docs.gen/`] });
    });

    it('asked for in Genie: on this computer, or on the machine that Genie window shows, over that window', () => {
        const t = browser();
        const anchor = { x: 1, y: 2, width: 3, height: 4 };
        t.set.open(null, 'user-gesture', undefined, anchor, true);
        t.set.open(null, 'user-gesture', ATTIC, anchor, true);
        expect(t.made.map((m) => m.anchor)).toEqual([anchor, anchor]);
        expect([t.now(0).machine, t.now(1).machine]).toEqual([THIS_COMPUTER, ATTIC.key]);
        expect(t.raised).toEqual([]);
    });

    it('each has its own tabs, its own machine and its own screen size', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.set.newWindow({ from: t.key(0) });
        t.at(1).choose(STUDIO.key);
        t.at(1).navigate('payroll');
        t.at(1).setPreset(t.at(1).snapshot().presets[1]!.id);
        expect(t.now(0)).toEqual({ machine: THIS_COMPUTER, active: 'tab-1', tabs: [`${THIS_COMPUTER} https://docs.gen/`] });
        expect(t.now(1)).toEqual({ machine: STUDIO.key, active: 'tab-2', tabs: [`${STUDIO.key} https://payroll.gen/`] });
        expect(t.at(0).snapshot().presetId).toBe('fit');
        expect(t.at(1).snapshot().presetId).not.toBe('fit');
        // Every tab of the browser has an id of its own: an agent's page names one.
        expect(new Set(t.views.map((v) => v.id)).size).toBe(t.views.length);
    });

    it('closing one closes its own tabs and no other’s', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.set.newWindow({ from: t.key(0) });
        t.at(1).open('tracker.gen');
        t.set.closed(t.key(1));
        expect(t.views.map((v) => v.destroyed)).toEqual([false, true]);
        expect(t.set.browser(t.key(1))).toBeNull();
        expect(t.now(0).tabs).toHaveLength(1);
    });

    it('the machine list, a notice, and why a site did not open are said in every window that shows that machine', () => {
        const t = browser();
        t.set.open('tracker.gen', 'user-gesture', STUDIO);
        t.set.newWindow({ from: t.key(0) });
        t.at(1).navigate('tracker.gen');
        t.set.newWindow({ from: t.key(0) });
        t.at(2).choose(THIS_COMPUTER);
        t.at(2).navigate('tracker.gen');
        for (const v of t.views) v.events.failed(-111, 'ERR_TUNNEL_CONNECTION_FAILED', 'https://tracker.gen/', true);
        t.set.siteRefused(STUDIO.key, 'tracker.gen', 'studio said no');
        expect([0, 1, 2].map((n) => t.at(n).snapshot().tabs[0]!.error)).toEqual(['studio said no', 'studio said no', expect.stringContaining('ERR_TUNNEL')]);
        t.set.machines([ATTIC]);
        expect([0, 1].map((n) => t.at(n).snapshot().notice)).toEqual([expect.stringContaining('studio is not connected'), expect.stringContaining('studio is not connected')]);
        expect(t.at(2).snapshot().notice).toBeNull();
        t.set.setNotice('the front door is down', true);
        expect(t.at(2).snapshot()).toMatchObject({ notice: 'the front door is down', noticeRestart: true });
    });
});

describe('a person’s click', () => {
    it('no window shows that machine: a new window opens on it, and the open one stays as it is', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        expect(t.set.open('payroll.gen', 'user-gesture', STUDIO)).toEqual({ ok: true });
        expect(t.made).toHaveLength(2);
        expect(t.now(0)).toEqual({ machine: THIS_COMPUTER, active: 'tab-1', tabs: [`${THIS_COMPUTER} https://docs.gen/`] });
        expect(t.now(1)).toMatchObject({ machine: STUDIO.key, tabs: [`${STUDIO.key} https://payroll.gen/`] });
    });

    it('goes to the last used window that shows that machine', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.set.newWindow({ from: t.key(0) });
        t.set.newWindow({ from: t.key(0) });
        t.at(2).choose(STUDIO.key);
        t.set.focused(t.key(0));
        t.set.focused(t.key(1));
        t.set.focused(t.key(2));
        t.set.open('tracker.gen', 'user-gesture');
        expect(t.made).toHaveLength(3);
        expect(t.raised).toEqual([{ key: t.key(1), activation: 'user-gesture' }]);
        expect([t.now(0).tabs.length, t.now(1).tabs.length, t.now(2).tabs.length]).toEqual([1, 1, 0]);
        expect(t.now(2).machine).toBe(STUDIO.key);
    });

    it('a site already open, in whichever window: its tab is shown there, and nothing is loaded again', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.at(0).open('tracker.gen');
        t.set.newWindow({ from: t.key(0) });
        t.set.focused(t.key(1));
        t.set.open('docs.gen', 'user-gesture');
        expect(t.raised).toEqual([{ key: t.key(0), activation: 'user-gesture' }]);
        expect(t.now(0).active).toBe('tab-1');
        expect(t.views).toHaveLength(2);
        expect(t.views[0]!.loads).toEqual(['https://docs.gen/']);
    });

    it('the same address on another machine is another site: that window is not the one, and its tab is not touched', () => {
        const t = browser();
        t.set.open('tracker.gen', 'user-gesture');
        t.set.open('tracker.gen', 'user-gesture', STUDIO);
        t.set.open('tracker.gen', 'user-gesture', ATTIC);
        expect([0, 1, 2].map((n) => t.now(n).tabs)).toEqual([[`${THIS_COMPUTER} https://tracker.gen/`], [`${STUDIO.key} https://tracker.gen/`], [`${ATTIC.key} https://tracker.gen/`]]);
        t.set.open('tracker.gen', 'user-gesture', STUDIO);
        expect(t.made).toHaveLength(3);
        expect(t.raised).toEqual([{ key: t.key(1), activation: 'user-gesture' }]);
    });

    it('the Browser itself, with no site: the last used window as it is, never a second one; with a machine, the one that shows it', () => {
        const t = browser();
        t.set.open(null, 'user-gesture');
        t.at(0).choose(STUDIO.key);
        t.set.open(null, 'user-gesture');
        expect(t.made).toHaveLength(1);
        expect(t.now(0).machine).toBe(STUDIO.key);
        t.set.open(null, 'user-gesture', ATTIC);
        expect([t.now(0).machine, t.now(1).machine]).toEqual([STUDIO.key, ATTIC.key]);
        t.set.open(null, 'user-gesture', STUDIO);
        expect(t.made).toHaveLength(2);
        expect(t.raised.at(-1)).toEqual({ key: t.key(0), activation: 'user-gesture' });
    });

    it('a panel’s own window is not one of the browser’s: no site is opened in it', () => {
        const t = browser();
        t.set.openSingle('p1', 'https://docs.gen/');
        t.set.open('docs.gen', 'user-gesture');
        expect(t.made.map((m) => m.key.startsWith('single:'))).toEqual([true, false]);
        expect(t.now(0).tabs).toHaveLength(1);
    });
});

describe('an agent’s site', () => {
    it('opens behind in a window that shows this computer; no window comes to the front', () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        t.set.open('payroll.gen', 'user-gesture', STUDIO);
        t.set.focused(t.key(1));
        t.set.open('tracker.gen', 'background');
        expect(t.made).toHaveLength(2);
        expect(t.now(0)).toEqual({ machine: THIS_COMPUTER, active: 'tab-1', tabs: [`${THIS_COMPUTER} https://docs.gen/`, `${THIS_COMPUTER} https://tracker.gen/`] });
        expect(t.now(1).tabs).toHaveLength(1);
        expect(t.raised.filter((r) => r.activation === 'user-gesture')).toEqual([]);
    });

    it('no window shows this computer: behind in the last used one, whose picker and page stay; never a new window', () => {
        const t = browser();
        t.set.open('payroll.gen', 'user-gesture', STUDIO);
        t.set.open('tracker.gen', 'user-gesture', ATTIC);
        t.set.focused(t.key(0));
        t.set.open('docs.gen', 'background');
        expect(t.made).toHaveLength(2);
        expect(t.now(0)).toEqual({ machine: STUDIO.key, active: 'tab-1', tabs: [`${STUDIO.key} https://payroll.gen/`, `${THIS_COMPUTER} https://docs.gen/`] });
        expect(t.now(1).tabs).toHaveLength(1);
    });

    it('that window is on the welcome page of another machine: it stays there', () => {
        const t = browser();
        t.set.open(null, 'user-gesture', STUDIO);
        t.set.open('docs.gen', 'background');
        expect(t.now(0)).toEqual({ machine: STUDIO.key, active: null, tabs: [`${THIS_COMPUTER} https://docs.gen/`] });
    });

    it('CONTROL: with no window at all, one opens on it, without the keyboard', () => {
        const t = browser();
        t.set.open('docs.gen', 'background');
        expect(t.made).toMatchObject([{ activation: 'background' }]);
        expect(t.now(0)).toMatchObject({ machine: THIS_COMPUTER, active: 'tab-1' });
    });
});

describe('a login to another machine', () => {
    const two = () => {
        const t = browser();
        t.set.open('payroll.gen', 'user-gesture', STUDIO);
        t.set.newWindow({ from: t.key(0) });
        t.at(1).navigate('tracker.gen');
        return t;
    };

    it('ends with the last window of that machine, not with the first', () => {
        const t = two();
        t.set.closed(t.key(0));
        expect(t.ended).toEqual([]);
        t.set.closed(t.key(1));
        expect(t.ended).toEqual([STUDIO.key]);
    });

    it('ends with its last tab, once no window shows that machine', () => {
        const t = two();
        t.set.closed(t.key(1));
        t.at(0).choose(THIS_COMPUTER);
        expect(t.ended).toEqual([]);
        t.at(0).close(t.at(0).snapshot().tabs[0]!.id);
        expect(t.ended).toEqual([STUDIO.key]);
    });

    it('a window still on that machine with its last tab closed keeps it, until another machine is chosen', () => {
        const t = browser();
        t.set.open('payroll.gen', 'user-gesture', STUDIO);
        t.at(0).close('tab-1');
        expect(t.ended).toEqual([]);
        t.at(0).choose(ATTIC.key);
        expect(t.ended).toEqual([STUDIO.key]);
    });

    it('a drop that reconnects keeps it, and the page as it is', () => {
        const t = two();
        t.set.machines([ATTIC]);
        t.set.machines([STUDIO, ATTIC]);
        expect(t.ended).toEqual([]);
        expect(t.views.map((v) => v.loads.length)).toEqual([1, 1]);
    });

    it('CONTROL: another machine left, this one’s pages and logins stay', async () => {
        const t = two();
        t.set.open('tracker.gen', 'user-gesture', ATTIC);
        await t.set.machineLeft(ATTIC.key, false);
        expect(new Set(t.ended)).toEqual(new Set([ATTIC.key]));
        expect(t.views.map((v) => v.destroyed)).toEqual([false, false, true]);
        expect(t.questions).toEqual([]);
    });

    it('this computer’s logins are the workspaces’ own: nothing here ends them', async () => {
        const t = browser();
        t.set.open('docs.gen', 'user-gesture');
        await t.set.machineLeft(THIS_COMPUTER, true);
        t.set.closed(t.key(0));
        expect(t.ended).toEqual([]);
    });
});

describe('leaving a machine closes its pages', () => {
    /** Two of studio's payroll in the first window; its tracker and a page of this computer in the second; attic's in a third. */
    const three = () => {
        const t = browser();
        t.set.open('payroll.gen', 'user-gesture', STUDIO);
        t.at(0).open('payroll.gen');
        t.set.newWindow({ from: t.key(0) });
        t.at(1).navigate('tracker.gen');
        t.set.open('docs.gen', 'background');
        t.set.open('tracker.gen', 'user-gesture', ATTIC);
        t.views[0]!.events.title('Payroll');
        t.views[2]!.events.title('Tracker');
        return t;
    };
    const open = (t: ReturnType<typeof browser>) => t.views.filter((v) => !v.destroyed).map((v) => `${v.machine} ${v.loads[0]}`);
    const OTHERS = [`${THIS_COMPUTER} https://docs.gen/`, `${ATTIC.key} https://tracker.gen/`];

    it('the person disconnected, nothing typed is unsaved: every page of it closes in every window, its logins end, nothing is asked', async () => {
        const t = three();
        await t.set.machineLeft(STUDIO.key, false);
        expect(open(t)).toEqual(OTHERS);
        expect(t.questions).toEqual([]);
        expect(new Set(t.ended)).toEqual(new Set([STUDIO.key]));
        // Nothing of it is loaded again.
        expect(t.views.map((v) => v.loads.length)).toEqual([1, 1, 1, 1, 1]);
    });

    it('unsaved text in two windows: one question, naming those pages; the others close; “Keep them open” keeps what was typed, not the login', async () => {
        const t = three();
        t.views[0]!.typed = Promise.resolve(true);
        t.views[2]!.typed = Promise.resolve(true);
        t.answer = async () => false;
        const raised = t.raised.length;
        await t.set.machineLeft(STUDIO.key, false);
        expect(t.questions).toEqual([{ name: 'studio', pages: ['Tracker', 'Payroll'] }]);
        // The last used window with one of them is in front, on that page, so the person sees what is asked about.
        expect(t.raised.slice(raised)).toEqual([{ key: t.key(1), activation: 'user-gesture' }]);
        expect(t.now(1).active).toBe('tab-3');
        expect(t.views.map((v) => v.destroyed)).toEqual([false, true, false, false, false]);
        expect(t.ended).toEqual([STUDIO.key]);
    });

    it('“Close them”: they close too', async () => {
        const t = three();
        t.views[2]!.typed = Promise.resolve(true);
        t.answer = async () => { expect(t.views[2]!.destroyed).toBe(false); return true; };
        await t.set.machineLeft(STUDIO.key, false);
        expect(t.questions).toEqual([{ name: 'studio', pages: ['Tracker'] }]);
        expect(open(t)).toEqual(OTHERS);
        expect(t.ended.at(-1)).toBe(STUDIO.key);
    });

    it('a page that does not say whether something is typed counts as one with text', async () => {
        const t = three();
        t.views[0]!.typed = Promise.reject(new Error('gone'));
        t.answer = async () => false;
        await t.set.machineLeft(STUDIO.key, false);
        expect(t.questions).toEqual([{ name: 'studio', pages: ['Payroll'] }]);
    });

    it('disconnected and then forgotten while the question is up: it is asked once', async () => {
        const t = three();
        t.views[0]!.typed = Promise.resolve(true);
        let reply: (close: boolean) => void = () => {};
        t.answer = () => new Promise((done) => { reply = done; });
        const first = t.set.machineLeft(STUDIO.key, false);
        await settled();
        const second = t.set.machineLeft(STUDIO.key, false);
        await settled();
        expect(t.questions).toHaveLength(1);
        // “Keep”: a second question, waiting behind the first, would come up now. Counted before the second leave is waited for.
        reply(false);
        await first;
        await settled();
        expect(t.questions).toHaveLength(1);
        await second;
        expect(t.views[0]!.destroyed).toBe(false);
    });

    it('removed there: every page closes without a question, typed text or not, and at once', () => {
        const t = three();
        t.views[0]!.typed = Promise.resolve(true);
        void t.set.machineLeft(STUDIO.key, true);
        expect(open(t)).toEqual(OTHERS);
        expect(t.ended.at(-1)).toBe(STUDIO.key);
        expect(t.questions).toEqual([]);
    });

    it('removed there while the question is up: they close, and the answer changes nothing', async () => {
        const t = three();
        t.views[0]!.typed = Promise.resolve(true);
        let reply: (close: boolean) => void = () => {};
        t.answer = () => new Promise((done) => { reply = done; });
        const asked = t.set.machineLeft(STUDIO.key, false);
        await settled();
        expect(t.questions).toHaveLength(1);
        void t.set.machineLeft(STUDIO.key, true);
        expect(open(t)).toEqual(OTHERS);
        // Nothing is left to ask about.
        expect(t.at(0).snapshot().question).toBeNull();
        reply(false);
        await asked;
        expect(open(t)).toEqual(OTHERS);
    });

    /** The question is up in the first window, about Payroll there; the answers are given by hand. */
    const asking = async () => {
        const t = three();
        t.views[0]!.typed = Promise.resolve(true);
        t.answer = () => new Promise(() => {});
        const left = t.set.machineLeft(STUDIO.key, false);
        await settled();
        const n = t.made.findIndex((m) => m.key === t.views[0]!.window);
        return { t, left, n, page: t.views[0]!, question: () => t.at(n).snapshot().question ?? null };
    };

    it('drawn by its window: the pages over it are hidden, not closed or loaded again, and its own page has the keyboard', async () => {
        const { t, left, n, page, question } = await asking();
        expect(question()).toEqual({ id: expect.any(Number), name: 'studio', pages: ['Payroll'] });
        expect(t.views.filter((v) => v.window === t.key(n) && v.visible)).toEqual([]);
        expect(t.keyboard).toEqual([t.key(n)]);
        const loads = page.loads.length;
        t.at(n).answer(question()!.id, false);
        await left;
        expect(question()).toBeNull();
        expect([page.visible, page.destroyed, page.loads.length]).toEqual([true, false, loads]);
    });

    it('nothing uncovers a page while it is up: a resize, another tab in front, an agent’s site', async () => {
        const { t, n, page } = await asking();
        t.at(n).setPageBounds({ x: 0, y: 100, width: 700, height: 400 });
        t.at(n).showSite('docs.gen', 'user-gesture', THIS_COMPUTER);
        t.at(n).showSite('tracker.gen', 'background', THIS_COMPUTER);
        t.at(n).activate(page.id);
        expect(t.views.filter((v) => v.window === t.key(n) && v.visible)).toEqual([]);
    });

    it('an answer to a question that is over changes nothing', async () => {
        const { t, left, n, page, question } = await asking();
        const { id } = question()!;
        t.at(n).answer(id + 1, true);
        expect(question()).not.toBeNull();
        t.at(n).answer(id, false);
        t.at(n).answer(id, true);
        await left;
        expect(page.destroyed).toBe(false);
    });

    it('two machines left at once, both with text in one window: one question after the other', async () => {
        const t = browser();
        t.set.open('https://payroll.gen/', 'user-gesture', STUDIO);
        t.at(0).choose(ATTIC.key);
        t.at(0).showSite('https://tracker.gen/', 'user-gesture', ATTIC.key);
        for (const v of t.views) v.typed = Promise.resolve(true);
        t.answer = () => new Promise(() => {});
        const left = [t.set.machineLeft(STUDIO.key, false), t.set.machineLeft(ATTIC.key, false)];
        await settled();
        const first = t.at(0).snapshot().question!;
        expect(first.name).toBe('studio');
        t.at(0).answer(first.id, false);
        const second = t.at(0).snapshot().question!;
        expect(second.name).toBe('attic');
        expect(t.views.some((v) => v.visible)).toBe(false);
        t.at(0).answer(second.id, true);
        await Promise.all(left);
        expect(t.views.map((v) => v.destroyed)).toEqual([false, true]);
    });

    it('connected to it again while the question is up: nothing is asked any more, the page and its text stay, and leaving it again asks again', async () => {
        const { t, left, page, n, question } = await asking();
        t.set.machines([ATTIC]);
        // CONTROL: gone, as it is after a disconnect, the question stands.
        expect(question()).not.toBeNull();
        t.set.machines([STUDIO, ATTIC]);
        expect(question()).toBeNull();
        await left;
        t.at(n).activate(page.id);
        expect([page.destroyed, page.visible, page.loads.length]).toEqual([false, true, 1]);
        t.set.machines([ATTIC]);
        void t.set.machineLeft(STUDIO.key, false);
        await settled();
        expect(question()).toMatchObject({ name: 'studio', pages: ['Payroll'] });
        expect(t.questions).toHaveLength(2);
    });

    it('connected again before its pages said whether text is typed: nothing is asked, and the page with text stays', async () => {
        const t = three();
        let say: (typed: boolean) => void = () => {};
        t.views[0]!.typed = new Promise((done) => { say = done; });
        const left = t.set.machineLeft(STUDIO.key, false);
        t.set.machines([ATTIC]);
        t.set.machines([STUDIO, ATTIC]);
        say(true);
        await left;
        expect(t.questions).toEqual([]);
        expect(t.views[0]!.destroyed).toBe(false);
    });

    it('connected again and left again before its pages said: asked, once', async () => {
        const t = three();
        let say: (typed: boolean) => void = () => {};
        t.views[0]!.typed = new Promise((done) => { say = done; });
        t.answer = async () => false;
        const left = t.set.machineLeft(STUDIO.key, false);
        t.set.machines([ATTIC]);
        t.set.machines([STUDIO, ATTIC]);
        t.set.machines([ATTIC]);
        const again = t.set.machineLeft(STUDIO.key, false);
        say(true);
        await Promise.all([left, again]);
        expect(t.questions).toEqual([{ name: 'studio', pages: ['Payroll'] }]);
    });

    it('forgotten while a window is still connected to it, and another machine’s news comes: it did not come back, so the question stands', async () => {
        const { t, question } = await asking();
        t.set.machines([STUDIO, { ...ATTIC, hosts: [] }]);
        expect(question()).not.toBeNull();
    });

    it('the person closes the window it is in: that is not a yes, so the other window’s page stays', async () => {
        const t = three();
        t.views[0]!.typed = Promise.resolve(true);
        t.views[2]!.typed = Promise.resolve(true);
        t.answer = () => new Promise(() => {});
        const left = t.set.machineLeft(STUDIO.key, false);
        await settled();
        t.set.closed(t.key(1));
        await left;
        expect([t.views[0]!.destroyed, t.views[2]!.destroyed]).toEqual([false, true]);
    });

    it('the question’s words: one page, several, and many', () => {
        expect(closePagesQuestion('studio', ['Payroll'])).toEqual({
            message: 'Close this page of studio?', detail: 'You are disconnected from studio. What you typed in this page is not saved:\n\nPayroll', buttons: ['Close it', 'Keep it open'],
        });
        const many = closePagesQuestion('studio', Array.from({ length: 12 }, (_, i) => `Page ${i + 1}`));
        expect(many).toMatchObject({ message: 'Close these 12 pages of studio?', buttons: ['Close them', 'Keep them open'] });
        expect(many.detail).toContain('Page 8\nand 4 more');
        expect(many.detail).not.toContain('Page 9');
    });
});

/** genie-host's part: which end of a connection is the person's, and which is only a drop. */
function host() {
    const toBrowser: BrowserEvent[] = [];
    const service = new BrowserService({ remoteDoor: (key) => link.doorTo(key) });
    service.onEvent((e) => { toBrowser.push(e); });
    let protocol: ReturnType<typeof deviceLinkProtocol> | null = null;
    const sockets: Array<{ hear: (m: object) => void; drop: () => void }> = [];
    const members: Array<{ hear: (m: object) => void; drop: () => void }> = [];
    let grant: ConnectGrant = { ok: true, token: 'g', relayEndpoint: 'wss://relay.example.test', hostPublicKey: 'K' };
    let port = 47000;
    const link: DeviceLinkService = new DeviceLinkService({
        tokens: { tokenFor: async () => ({ kind: 'value', value: 't' }), remember: async () => ({ ok: true }), forget: async () => ({ ok: true }), hosts: async () => [] } as never,
        socket: () => {
            const s: DeviceSocket = { readyState: 1, onopen: null, onmessage: null, onclose: null, onerror: null, send: () => {}, close: () => {} };
            sockets.push({ hear: (m) => s.onmessage?.({ data: JSON.stringify(m) }), drop: () => s.onclose?.({ code: 1006 }) });
            setTimeout(() => s.onopen?.({}), 0);
            return s;
        },
        log: () => {},
        send: (_owner: string, event: DeviceLinkEvent) => { protocol!.events(event); },
        browsers: new RemoteBrowsers(async () => ({ port: ++port, close: () => {} })),
        onMachines: () => { service.machines(link.machines()); },
        relay: {
            signedIn: () => true, keypair: () => PopKeypair.generate(), mint: async () => grant,
            open: async () => {
                const messages = new Set<(t: string) => void>(), closes = new Set<() => void>();
                const end = () => { for (const l of [...closes]) l(); };
                members.push({ hear: (m) => { for (const l of messages) l(JSON.stringify(m)); }, drop: end });
                return { ok: true, transport: { send: () => {}, onMessage: (l: (t: string) => void) => { messages.add(l); return () => {}; }, onClose: (l: () => void) => { closes.add(l); return () => {}; }, close: end, closedBecause: () => null, openSite: async () => ({ ok: false, reason: 'no' }) } };
            },
        },
    } as never);
    protocol = deviceLinkProtocol({
        link, openBrowser: async (args) => service.call('open', args, 'genie-host'), remoteVia: () => {}, remoteRefused: () => {},
        remoteLeft: (key, removed) => { void service.call('remoteLeft', [key, removed], 'genie-host'); },
    });
    const call = (owner: string, method: string, ...args: unknown[]) => protocol!.call(owner, method, args);
    const welcome = { kind: 'welcome', connectionId: 'c', host: 'studio', isOwner: true, capabilities: ['direct-sites@1'] };
    const byAddress = async (owner: string, url: string) => {
        const { channel } = await call(owner, 'open', url) as { channel: string };
        const s = sockets.at(-1)!;
        await call(owner, 'send', channel, JSON.stringify({ kind: 'hello', auth: { kind: 'pin', code: '1' } }));
        return { ...s, channel, welcome: () => s.hear(welcome) };
    };
    const byTynn = async (owner: string, id: string) => {
        const { channel } = await call(owner, 'openRelay', id) as { channel: string };
        const m = members.at(-1)!;
        return { ...m, channel, welcome: () => m.hear(welcome) };
    };
    const left = () => toBrowser.filter((e) => e.kind === 'remoteLeft').length;
    return { service, link, toBrowser, call, byAddress, byTynn, left, refuse: (g: typeof grant) => { grant = g; }, key: () => link.machines()[0]!.key };
}
/** What this Genie makes of Tynn's answer to an ask for a way in. */
const tynnAnswers = (status: number, body: object) => mintConnectGrant(async () => ({ ok: false, status, json: async () => body }), 'ws_studio', PopKeypair.generate().publicJwk);
const URL_A = 'ws://studio.example.test:7421/genie';
const URL_B = 'ws://attic.example.test:7421/genie';

describe('when a machine is left, as genie-host says it', () => {
    it('the person disconnects from it, by its address or through Tynn: said once, by its key', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const a = await h.byAddress('w1', URL_A);
        a.welcome();
        const key = h.key();
        await h.call('w1', 'close', a.channel);
        expect(h.left()).toBe(0);
        await h.call('w1', 'leave', URL_A);
        expect(h.toBrowser.at(-1)).toEqual({ kind: 'remoteLeft', key, removed: false });
        const b = await h.byTynn('w1', 'ws_studio');
        b.welcome();
        await h.call('w1', 'close', b.channel);
        await h.call('w1', 'leave', 'relay:ws_studio');
        expect(h.toBrowser.at(-1)).toEqual({ kind: 'remoteLeft', key: STUDIO.key, removed: false });
        expect(h.left()).toBe(2);
    });

    it('a connection that drops, or a window that closes, is not leaving', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const a = await h.byAddress('w1', URL_A);
        a.welcome();
        a.drop();
        const b = await h.byTynn('w1', 'ws_studio');
        b.welcome();
        b.drop();
        const c = await h.byAddress('w1', URL_A);
        c.welcome();
        h.link.dropOwner('w1');
        expect(h.left()).toBe(0);
    });

    it('another window is still connected to it: disconnecting this one leaves nothing', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const [a, b] = [await h.byAddress('w1', URL_A), await h.byAddress('w2', URL_A)];
        a.welcome();
        b.welcome();
        await h.call('w1', 'close', a.channel);
        await h.call('w1', 'leave', URL_A);
        expect(h.left()).toBe(0);
        await h.call('w2', 'close', b.channel);
        await h.call('w2', 'leave', URL_A);
        expect(h.left()).toBe(1);
    });

    it('the person forgets it: said, connected or not', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const a = await h.byAddress('w1', URL_A);
        a.welcome();
        const key = h.key();
        await h.link.call('this genie', 'forget', [URL_A]);
        expect(h.toBrowser.at(-1)).toEqual({ kind: 'remoteLeft', key, removed: false });
        await h.link.call('this genie', 'forget', [URL_B]);
        expect(h.left()).toBe(2);
    });

    it('this device was removed there: while connected, or found out at the next connection; a wrong PIN is not that', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        const a = await h.byAddress('w1', URL_A);
        a.welcome();
        const key = h.key();
        a.hear({ kind: 'refused', reason: 'this device is not paired with studio any more' });
        expect(h.toBrowser.at(-1)).toEqual({ kind: 'remoteLeft', key, removed: true });
        const b = await h.byAddress('w1', URL_A);
        b.hear({ kind: 'refused', reason: 'this device is not paired with studio' });
        expect(h.left()).toBe(2);
        const c = await h.byAddress('w1', URL_A);
        c.hear({ kind: 'refused', reason: 'that PIN is not right' });
        expect(h.left()).toBe(2);
    });

    it('Tynn’s one answer for “signed out” and “not yours any more” ends nothing: it is a drop', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        for (const status of [401, 404, 419]) {
            h.refuse(await tynnAnswers(status, {}));
            expect(await h.call('w1', 'openRelay', 'ws_studio')).toMatchObject({ ok: false, stage: 'tynn' });
        }
        h.refuse({ ok: false, reason: 'Tynn could not be reached' });
        await h.call('w1', 'openRelay', 'ws_studio');
        expect(h.left()).toBe(0);
    });

    it('Tynn’s own word that this person’s access there reaches nothing any more is a removal; another 403 is not', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        h.refuse(await tynnAnswers(403, { message: 'no' }));
        await h.call('w1', 'openRelay', 'ws_studio');
        expect(h.left()).toBe(0);
        h.refuse(await tynnAnswers(403, { error: 'workspace_out_of_scope', message: 'Your access to this workstation no longer includes any of its workspaces.' }));
        await h.call('w1', 'openRelay', 'ws_studio');
        expect(h.toBrowser.at(-1)).toEqual({ kind: 'remoteLeft', key: STUDIO.key, removed: true });
    });

    it('the browser’s process hands it on, and a new window asked for in Genie', async () => {
        const got: unknown[] = [];
        let hear: (e: BrowserEvent) => void = () => {};
        const link = runBrowserLink({
            connect: async () => ({ browserCall: async () => ({ facts: { frontDoorPort: 1, caPem: null, hosts: [], workspaceOf: {} }, doorUp: true }), onBrowserEvent: (l) => { hear = l; return () => {}; }, close: () => {} }),
            sleep: async () => {}, facts: () => {}, door: () => {}, quit: () => {}, log: () => {},
            open: (...args) => { got.push(args); }, remoteLeft: (key, removed) => { got.push([key, removed]); },
        });
        await link.linked;
        hear({ kind: 'remoteLeft', key: STUDIO.key, removed: true });
        hear({ kind: 'open', url: null, activation: 'user-gesture', newWindow: true });
        link.stop();
        expect(got).toEqual([[STUDIO.key, true], [null, 'user-gesture', undefined, undefined, true]]);
    });

    it('Genie’s ask for a new window reaches the browser, from this computer’s windows and from one on another machine', async () => {
        const h = host();
        await h.service.call('register', [], 'browser');
        await h.service.call('open', [null, 'user-gesture', null, null, true], 'w1');
        expect(h.toBrowser.at(-1)).toMatchObject({ kind: 'open', newWindow: true });
        await h.service.call('open', [null, 'user-gesture'], 'w1');
        expect(h.toBrowser.at(-1)).not.toHaveProperty('newWindow');
        const b = await h.byTynn('w1', 'ws_studio');
        b.welcome();
        await h.call('w1', 'openBrowser', b.channel, null, ['tracker.gen'], { machine: 'studio', newWindow: true });
        expect(h.toBrowser.at(-1)).toMatchObject({ kind: 'open', newWindow: true, remote: { key: STUDIO.key } });
    });
});

describe('where a new window stands', () => {
    const screen = { x: 0, y: 0, width: 1920, height: 1040 };
    it('a little down and to the right of every browser window it would cover, inside the screen', () => {
        const first = { x: 100, y: 80, width: 1200, height: 820 };
        const second = besideWindows(first, [first], screen);
        expect(second).toEqual({ ...first, x: 132, y: 112 });
        expect(besideWindows(first, [first, second], screen)).toEqual({ ...first, x: 164, y: 144 });
        // CONTROL: nothing there, nothing moved.
        expect(besideWindows(first, [], screen)).toEqual(first);
    });

    it('no room down there: from the top left of the screen, still over none', () => {
        const low = { x: 700, y: 210, width: 1200, height: 820 };
        const next = besideWindows(low, [low], screen);
        expect(next).toEqual({ ...low, x: 0, y: 0 });
        expect(besideWindows(low, [low, next], screen)).toEqual({ ...low, x: 32, y: 32 });
    });

    it('a window as large as the screen has no other place', () => {
        const all = { ...screen };
        expect(besideWindows(all, [all], screen)).toEqual(all);
    });
});

describe('the button and the key', () => {
    const none = () => {};
    const html = () => renderToStaticMarkup(
        <GenieBrowserChrome snapshot={browserSnapshot()} refusal={null} onNavigate={none} onOpen={none} onActivate={none} onClose={none} onNewTab={none} onNewWindow={none} onBack={none} onForward={none} onReload={none} onPreset={none} onMachine={none} onSitesMenu={async () => null} />,
    );
    const browserSnapshot = (): BrowserSnapshot => { const t = browser(); t.set.open('docs.gen', 'user-gesture'); return t.at(0).snapshot(); };

    it('New window is a button in the browser’s header, in words', () => {
        const page = html();
        const title = page.slice(page.indexOf('data-browser-titlebar'), page.indexOf('data-browser-tabs'));
        expect(title).toMatch(/<button[^>]*data-browser-new-window=""/);
        expect(title).toContain('New window');
    });

    it('Ctrl+N, Cmd+N on a Mac; not with another key held, not on its release', () => {
        const key = (over: object) => ({ type: 'keyDown', key: 'n', control: false, meta: false, shift: false, alt: false, isAutoRepeat: false, ...over });
        expect(isNewWindowKey(key({ control: true }), 'linux')).toBe(true);
        expect(isNewWindowKey(key({ control: true, key: 'N' }), 'win32')).toBe(true);
        expect(isNewWindowKey(key({ meta: true }), 'darwin')).toBe(true);
        for (const [over, platform] of [[{ control: true }, 'darwin'], [{ meta: true }, 'linux'], [{ control: true, shift: true }, 'linux'], [{ control: true, alt: true }, 'win32'], [{ control: true, type: 'keyUp' }, 'linux'], [{ control: true, isAutoRepeat: true }, 'linux'], [{ control: true, key: 'm' }, 'linux'], [{}, 'linux']] as const) {
            expect(isNewWindowKey(key(over), platform), JSON.stringify([over, platform])).toBe(false);
        }
    });
});

describe('the wiring (source)', () => {
    const src = (file: string) => readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.replace(/^\s*(\/\/|\*|\/\*).*$/, '')).join('\n');
    const win = src('src/main/genie-browser-electron.ts');

    it('the last used window is the one that last had the keyboard; the key is heard in the header and in every page', () => {
        expect(win).toMatch(/window\.on\('focus', \(\) => set\.focused\(key\)\)/);
        expect(win.match(/hearNewWindowKey\((?:window\.webContents, key|wc, windowKey)\)/g)).toEqual(['hearNewWindowKey(wc, windowKey)', 'hearNewWindowKey(window.webContents, key)']);
        expect(win).toMatch(/'browser-window:new-window', \(event\) => brain\(event\) && openAnother\(keyOf\(event\)\)/);
    });

    it('a session that ends loses its cookies, its storage, its cache and its open connections', () => {
        const end = /const endSession = [\s\S]*?\n {4}\};/.exec(win)?.[0] ?? '';
        for (const what of ['clearStorageData()', 'clearCache()', 'clearAuthCache()', 'closeAllConnections()']) expect(end).toContain(what);
        expect(end).toMatch(/remoteSessions\.get\(key\)/);
    });

    it('Genie: Disconnect says the machine is left; New browser window is in the command window', () => {
        const app = src('src/renderer/App.tsx');
        expect(app).toMatch(/disconnect: \(\) => \{ const left = last\.current\?\.url \?\? bound;[^\n]*standBy\(false\);[^\n]*link\?\.leave\?\.\(left\)/);
        // What takes the place of the connection that was there closes it.
        expect(app).toMatch(/const standBy = [^\n]*\n\s*const before = standing\.current,[^\n]*\n\s*standing\.current = mine;\s*before\?\.close\(\);/);
        expect(app).toMatch(/\{ id: 'new-browser-window', label: 'New browser window', run: \(\) => \{ void resolvedBridge\.browserWindow\?\.open\(undefined, undefined, true\); \} \}/);
        expect(src('src/main/main.ts')).toMatch(/openLocalBrowser\(at, 'user-gesture', anchor, newWindow === true\)/);
    });
});
