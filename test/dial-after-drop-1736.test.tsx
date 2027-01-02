// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOT_ALLOWED } from '../src/core/relay-connect.js';
import { App } from '../src/renderer/App.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * A CONNECTION THAT IS LOST AT ONCE (Tynn #1736), in the window of another machine, over Tynn and without it: the machine lets the window
 * in, and the line goes before the page has drawn that it is connected. The page knew of the connection only by what it had drawn, so
 * nobody heard of its end: it stood there and did not dial again.
 *
 * The order is that of a real window: the machine's welcome and the end of the line are two messages. The dial has said "connected"
 * by the second one, and the page has not drawn it.
 */
registerAppIcons();
// The channels of the page's own Genie go over its local protocol (bridge.ts); here the stand-in below is that bridge.
vi.mock('../src/renderer/bridge.js', async (actual) => ({ ...(await actual<typeof import('../src/renderer/bridge.js')>()), pageBridge: (own: unknown) => own }));
const quiet = <T extends object>(also: object = {}): T => new Proxy(also, {
    get: (had, name) => name in had ? (had as Record<string | symbol, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const at = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
const DESK = 'ws://studio.example:7421/genie';
const WAYS = { tynn: 'relay:ws_studio', without: DESK } as const;
type Way = keyof typeof WAYS;
interface Machine {
    /** Lets the window in, and is cut off a moment later, before the page has drawn it, where `lostAfter` says so. */
    readonly welcome: (lostAfter?: number, reason?: string | null) => void;
    readonly refuse: (reason: string) => void;
    readonly end: (reason?: string | null) => void;
}
const messages = new Set<(channel: string, text: string) => void>(), ends = new Set<(channel: string, reason: string | null) => void>();
let root: Root, page: HTMLDivElement;
/** When each dial was made; the channels that are up; those the window itself closed while they were. */
let dials: number[], up: Set<string>, cut: string[];
/** Which machine each dial was for. */
let to: string[];
/** The machine is not there: nothing answers at its address. */
let away: boolean;
/** What the machine does with the dial of this number, once the window has said hello with this. */
let answers: (n: number, m: Machine, auth: { kind: string }) => void;
/** What it answers a call with. */
let replies: Record<string, unknown>;
let last: Machine;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    g.IS_REACT_ACT_ENVIRONMENT = true; dials = []; to = []; up = new Set(); cut = []; replies = {}; away = false; messages.clear(); ends.clear(); window.localStorage.clear();
    page = document.createElement('div'); document.body.appendChild(page); root = createRoot(page);
});
afterEach(() => { act(() => root.unmount()); page.remove(); delete (window as unknown as { genie?: unknown }).genie; at('about:blank'); vi.useRealTimers(); });

const heard = <F,>(set: Set<F>) => (l: F) => { set.add(l); return () => { set.delete(l); }; };
const say = (channel: string, m: object) => { for (const l of [...messages]) l(channel, JSON.stringify(m)); };
const machine = (channel: string): Machine => {
    const end = (reason: string | null = null) => { up.delete(channel); for (const l of [...ends]) l(channel, reason); };
    return {
        end, refuse: (reason) => { say(channel, { kind: 'refused', reason }); end(reason); },
        welcome: (lostAfter, reason) => {
            up.add(channel);
            say(channel, { kind: 'welcome', connectionId: channel, host: 'studio', isOwner: true, workspaceId: null, protocol: 1, build: '2.0.0-beta.71+abc' });
            if (lostAfter !== undefined) setTimeout(() => end(reason), lostAfter);
        },
    };
};
function genie(): object {
    const open = async (url: string) => { dials.push(Date.now()); to.push(url); if (away) return { ok: false, reason: 'studio does not answer' }; return { ok: true, channel: `c${dials.length}` }; };
    return {
        // The rest of the bridge is optional to the page.
        deviceLink: { open, hosts: async () => [DESK], forget: async () => true, adopt: async () => true, leave: () => {} },
        tynnNetwork: quiet({
            open, onMessage: heard(messages), onClosed: heard(ends),
            close: (channel: string) => { if (up.delete(channel)) cut.push(channel); },
            send: (channel: string, text: string) => {
                const m = JSON.parse(text) as { kind: string; id: number; method: string; auth: { kind: string } };
                if (m.kind === 'call' && m.method in replies) { setTimeout(() => say(channel, { kind: 'result', id: m.id, ok: true, value: replies[m.method] }), 1); return; }
                if (m.kind !== 'hello') return;
                setTimeout(() => { last = machine(channel); answers(Number(channel.slice(1)), last, m.auth); }, 1);
            },
        }),
    };
}
/** In short steps: what the page does of itself is done at the end of each, as in a browser, not at the end of the whole wait. */
const after = async (ms: number, step = 100) => { for (let t = 0; t < ms; t += step) await act(async () => { await vi.advanceTimersByTimeAsync(step); }); };
const open = async (way: Way, route = 'dashboard') => {
    at(`http://desk.example/?remote=${encodeURIComponent(WAYS[way])}&name=studio#genie://${route}`);
    (window as unknown as { genie: unknown }).genie = genie();
    await act(async () => { root.render(<App bridge={quiet()} />); });
    await after(200);
};
/** What the window of another machine shows while it is not connected; `null`: it is. */
const shows = (): 'again' | 'form' | 'failed' | 'dialling' | null => {
    const relay = page.querySelector('[data-relay-connecting]')?.getAttribute('data-relay-connecting');
    if (relay) return relay === 'reconnecting' ? 'again' : relay === 'failed' ? 'failed' : 'dialling';
    return page.querySelector('[data-host-returning]') ? 'again' : page.querySelector('[data-form="connect-remote"]') ? 'form' : null;
};
const one = (selector: string) => { const e = page.querySelector<HTMLElement>(selector); if (!e) throw new Error(`${selector} is not there: ${page.textContent?.slice(0, 400)}`); return e; };
const press = (selector: string) => act(async () => { one(selector).click(); });
const gaps = () => dials.slice(1).map((t, i) => t - dials[i]!);
/** The line of the connection that is up goes, now. */
const lose = (reason: string | null = null) => act(async () => { last.end(reason); });

describe.each(['tynn', 'without'] as const)('a machine reached %s', (way) => {
    it('let in, and gone before that was drawn: it says so and dials again by itself', async () => {
        answers = (n, m) => m.welcome(n === 1 ? 5 : undefined);
        await open(way);
        expect(shows()).toBe('again');
        await after(1_000);
        expect([dials.length, shows()]).toEqual([2, null]);
        await after(120_000, 1_000);
        expect([dials.length, cut], 'one that holds is left alone').toEqual([2, []]);
    });
    it('let in and gone each time: every try waits longer, and it gives up after the same five minutes', async () => {
        answers = (_n, m) => m.welcome(5);
        await open(way);
        await after(4 * 60_000, 500);
        const waited = gaps();
        for (const i of [1, 2, 3, 4]) expect(waited[i]!, `gap ${i} of ${waited.slice(0, 8).join(', ')}`).toBeGreaterThan(waited[i - 1]!);
        expect(Math.min(...waited.slice(6)), 'after some tries: seldom').toBeGreaterThan(10_000);
        await after(2 * 60_000, 500);
        // Over Tynn each dial asks Tynn for a way in, so it stops; the other one goes on behind the form, as ever.
        expect(shows()).toBe(way === 'tynn' ? 'failed' : 'form');
    });
    it('CONTROL: one that held for a while and is lost is dialled at once, as the first time', async () => {
        answers = (_n, m) => m.welcome();
        await open(way);
        for (const n of [1, 2, 3]) {
            await after(60_000, 1_000);
            await lose();
            await after(1_000);
            expect([dials.length, shows()]).toEqual([n + 1, null]);
        }
    });
    it('Disconnect while it was made again more than once: nothing dials after it', async () => {
        answers = (n, m) => m.welcome(n < 3 ? 5 : undefined);
        await open(way);
        await after(5_000);
        expect([dials.length, shows()], 'CONTROL: connected').toEqual([3, null]);
        await press('[data-action="disconnect-host"]');
        await after(10 * 60_000, 1_000);
        expect([dials.length, [...up]]).toEqual([3, []]);
    });
    it('Upgrade: its own dial is first, and the connection it brought is left alone', async () => {
        replies = { 'updates.check': { phase: 'available', version: '2.0.0-beta.72', error: null }, 'updates.download': true, 'updates.install': { report: 'installing' } };
        let back = false;
        answers = (n, m) => { if (n === 1 || back) m.welcome(); else m.end(); };
        await open(way, 'settings/remote');
        await press('[data-action="upgrade-host"]');
        await after(500);
        await lose();
        // Long enough away that the window's own next try is many seconds off.
        await after(50_000, 500);
        back = true;
        await after(20_000, 500);
        expect(shows(), 'CONTROL: connected').toBeNull();
        const made = dials.length;
        cut = [];
        await after(10 * 60_000, 1_000);
        expect([dials.length, cut, shows()]).toEqual([made, [], null]);
    });
    it('says that the connection was lost, and not that the machine restarts, which nobody here knows', async () => {
        answers = (n, m) => { if (n === 1) m.welcome(); else m.end(); };
        await open(way);
        await after(20_000, 1_000);
        await lose();
        expect(shows()).toBe('again');
        expect(page.textContent).toContain('The connection to studio was lost. Connecting again…');
        expect(page.textContent).not.toContain('restarting');
    });
});

describe('a machine reached without Tynn, when the person brings the connection', () => {
    const typed = async (pin: string) => {
        await act(async () => { const e = one('[data-form="connect-remote"] input[name="pin"]') as HTMLInputElement; e.value = pin; });
        await act(async () => { one('[data-form="connect-remote"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    };
    /** The machine no longer knows this device, and lets it in by its PIN. */
    const asksPin = async () => {
        answers = (n, m, auth) => { if (n === 1 || auth.kind === 'pin') m.welcome(); else m.refuse('this device is not paired'); };
        await open('without');
        await lose();
        await after(5_000);
        expect(shows(), 'CONTROL: the form').toBe('form');
        await typed('482913');
        await after(500);
        expect(shows(), 'CONTROL: connected').toBeNull();
        cut = [];
        return dials.length;
    };
    it('the PIN is typed: that connection is left alone', async () => {
        const made = await asksPin();
        await after(10 * 60_000, 1_000);
        expect([dials.length, cut, shows()]).toEqual([made, [], null]);
    });
    it('the PIN is typed, then Disconnect: nothing brings the connection back', async () => {
        const made = await asksPin();
        await press('[data-action="disconnect-host"]');
        await after(10 * 60_000, 1_000);
        expect([dials.length, [...up]]).toEqual([made, []]);
    });
    it('the PIN is typed and its answer takes long: the window’s own next try does not come across it', async () => {
        answers = (n, m, auth) => { if (n === 1) m.welcome(); else if (auth.kind === 'pin') setTimeout(() => m.welcome(), 40_000); else m.refuse('this device is not paired'); };
        await open('without');
        await lose();
        await after(5_000);
        await typed('482913');
        await after(1_000);
        const made = dials.length;
        await after(50_000, 500);
        expect([dials.length, shows(), up.size]).toEqual([made, null, 1]);
    });
    // Nobody answers at its address; or something does and hangs up, as while its Genie starts or is being updated.
    it.each(['does not answer', 'answers and hangs up'] as const)('the machine %s for long, and Reconnect is pressed: that connection is left alone', async (how) => {
        let back = false;
        answers = (n, m) => { if (n === 1 || back) m.welcome(); else m.end(); };
        await open('without');
        away = how === 'does not answer';
        await lose();
        await after(6 * 60_000, 1_000);
        expect(shows(), 'CONTROL: the form').toBe('form');
        expect(one('[data-action="reconnect"]').textContent).toBe('Reconnect to studio');
        // It stays while the window tries on behind it: not there one moment and gone the next.
        for (let i = 0; i < 40; i++) { await after(500); one('[data-action="reconnect"]'); }
        away = false; back = true;
        await press('[data-action="reconnect"]');
        await after(500);
        expect(shows(), 'CONTROL: connected').toBeNull();
        const made = dials.length;
        cut = [];
        await after(10 * 60_000, 1_000);
        expect([dials.length, cut, shows()]).toEqual([made, [], null]);
    });
});

describe('Reconnect is offered only where it can help', () => {
    it('another machine was tried since and does not answer: it brings back the one it names', async () => {
        answers = (_n, m) => m.welcome();
        await open('without', 'settings/remote');
        await press('[data-action="disconnect-host"]');
        await after(500);
        away = true;
        await act(async () => { (one('[data-form="connect-remote"] input[name="host"]') as HTMLInputElement).value = 'attic.example:7421'; (one('[data-form="connect-remote"] input[name="pin"]') as HTMLInputElement).value = '482913'; });
        await act(async () => { one('[data-form="connect-remote"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        await after(1_000);
        expect([to.at(-1), shows()], 'CONTROL: the other one was dialled').toEqual(['wss://attic.example:7421/genie', 'form']);
        expect(one('[data-action="reconnect"]').textContent).toBe('Reconnect to studio');
        away = false;
        await press('[data-action="reconnect"]');
        await after(500);
        expect([to.at(-1), shows()]).toEqual([DESK, null]);
    });
    it('CONTROL: a window that was never connected has the form alone', async () => {
        answers = (_n, m) => m.end();
        await open('without');
        await after(1_000);
        expect([shows(), page.querySelector('[data-action="reconnect"]')]).toEqual(['form', null]);
    });
    it('the machine asks for a PIN now: that is what helps, and nothing else is offered', async () => {
        answers = (n, m) => { if (n === 1) m.welcome(); else if (n < 4) m.end(); else m.refuse('this device is not paired'); };
        await open('without');
        await lose();
        await after(20_000);
        expect([shows(), page.querySelector('[data-action="reconnect"]')]).toEqual(['form', null]);
        expect(page.textContent).toContain('this device is not paired');
    });
});

describe('a machine reached over Tynn', () => {
    it('A CLEAR NO STAYS A NO (Tynn #1587): Tynn took the access back in that moment: asked once for a new way in, and not again when that one goes the same way', async () => {
        answers = (_n, m) => m.welcome(5, NOT_ALLOWED);
        await open('tynn');
        await after(3 * 60_000, 500);
        expect([dials.length, shows()]).toEqual([2, 'failed']);
        expect(page.querySelector('[data-problem="connect"]')).not.toBeNull();
    });
    it('Disconnect, then Retry: a connection that is lost before it was drawn is heard of too', async () => {
        answers = (n, m) => m.welcome(n === 2 ? 5 : undefined);
        await open('tynn');
        await press('[data-action="disconnect-host"]');
        await after(1_000);
        expect([dials.length, shows()], 'CONTROL: disconnected').toEqual([1, 'failed']);
        await press('[data-action="retry-connect"]');
        await after(3_000);
        expect([dials.length, shows()]).toEqual([3, null]);
    });
    it('CONTROL, the same without the change: a machine that does not let it in is said, and not dialled again', async () => {
        answers = (_n, m) => m.end('this link is over');
        await open('tynn');
        await after(1_000);
        expect([dials.length, shows()]).toEqual([1, 'failed']);
    });
});
