// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOT_ALLOWED } from '../src/core/relay-connect.js';
import { App } from '../src/renderer/App.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * A CONNECTION THAT IS LOST AT ONCE (Tynn #1736), in the window of a Tynn workstation: the machine lets the window in, and the line goes
 * before the page has drawn that it is connected. The page knew of the connection only by what it had drawn, so nobody heard of its end:
 * it stood at "Open studio's Genie" and did not dial again.
 */
registerAppIcons();
// The channels of the page's own Genie go over its local protocol (bridge.ts); here the stand-in below is that bridge.
vi.mock('../src/renderer/bridge.js', async (actual) => ({ ...(await actual<typeof import('../src/renderer/bridge.js')>()), pageBridge: (own: unknown) => own }));
const quiet = <T extends object>(also: object = {}): T => new Proxy(also, {
    get: (had, name) => name in had ? (had as Record<string | symbol, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const at = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
const messages = new Set<(channel: string, text: string) => void>(), ends = new Set<(channel: string, reason: string | null) => void>();
let root: Root, page: HTMLDivElement, dials = 0;
/** What the machine does with the dial of this number, once the window has said hello. */
let answers: (n: number, m: { welcome: () => void; end: (reason?: string | null) => void }) => void;
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true; dials = 0; messages.clear(); ends.clear();
    at('http://desk.example/?remote=relay%3Aws_studio&name=studio#genie://dashboard');
    const heard = <F,>(set: Set<F>) => (l: F) => { set.add(l); return () => { set.delete(l); }; };
    (window as unknown as { genie: unknown }).genie = {
        // The rest of the bridge is optional to the page.
        tynnNetwork: quiet({
            open: async () => ({ ok: true, channel: `c${++dials}` }), onMessage: heard(messages), onClosed: heard(ends), close: () => {},
            send: (channel: string, text: string) => {
                if ((JSON.parse(text) as { kind: string }).kind !== 'hello') return;
                const n = Number(channel.slice(1));
                setTimeout(() => act(() => answers(n, {
                    welcome: () => { for (const l of [...messages]) l(channel, JSON.stringify({ kind: 'welcome', connectionId: channel, host: 'studio', isOwner: false, workspaceId: null, protocol: 1, build: '2.0.0-beta.71+abc' })); },
                    end: (reason = null) => { for (const l of [...ends]) l(channel, reason); },
                })), 0);
            },
        }),
    };
    page = document.createElement('div'); document.body.appendChild(page); root = createRoot(page);
});
afterEach(() => { act(() => root.unmount()); page.remove(); delete (window as unknown as { genie?: unknown }).genie; at('about:blank'); });
/** In short steps: what the page does of itself is done at the end of each, as in a browser, not at the end of the whole wait. */
const after = async (ms: number) => { for (let t = 0; t < ms; t += 25) await act(async () => { await new Promise((r) => setTimeout(r, 25)); }); };
const open = async () => { await act(async () => { root.render(<App bridge={quiet()} />); }); await after(100); };
const waits = () => page.querySelector('[data-relay-connecting]')?.getAttribute('data-relay-connecting') ?? null;

it('let in, and gone in the same moment: it says so and dials again by itself', async () => {
    answers = (n, m) => { m.welcome(); if (n === 1) m.end(); };
    await open();
    expect(waits()).toBe('reconnecting');
    await after(1_000);
    expect([dials, waits()]).toEqual([2, null]);
});
it('the same on the dial after a drop: dialled once more, slower', async () => {
    let end = () => {};
    answers = (n, m) => { m.welcome(); if (n === 1) end = m.end; if (n === 2) m.end(); };
    await open();
    expect([dials, waits()], 'CONTROL: connected').toEqual([1, null]);
    act(() => end());
    await after(3_000);
    expect([dials, waits()]).toEqual([3, null]);
});
it('A CLEAR NO STAYS A NO (Tynn #1587): Tynn took the access back in that moment: asked once for a new way in, and not again when that one goes the same way', async () => {
    answers = (_n, m) => { m.welcome(); m.end(NOT_ALLOWED); };
    await open();
    await after(3_000);
    expect([dials, waits()]).toEqual([2, 'failed']);
    expect(page.querySelector('[data-problem="connect"]')).not.toBeNull();
});
it('CONTROL: a machine that does not let it in is said, and not dialled again', async () => {
    answers = (_n, m) => m.end('this link is over');
    await open();
    await after(1_000);
    expect([dials, waits()]).toEqual([1, 'failed']);
});
