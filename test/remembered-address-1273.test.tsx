// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConnectRemote } from '../src/renderer/components/FeatureSurfaces.js';
import { deviceAuth, knownHosts, remoteUrl, type TokenStorage } from '../src/renderer/remote-session.js';

/*
 * A MACHINE REACHED OVER ws:// CAN BE REACHED AGAIN (Tynn #1273). "Connect to another machine" took ws:// or wss:// and /genie
 * off a remembered address before showing it, and an address with no scheme is dialled as wss://. So a machine that serves
 * plain ws:// (Genie's own address on a tailnet with no certificate) asked for its PIN again, and then did not connect.
 *
 * AND NEVER THE OTHER WAY ROUND: where the person asked for a secure connection (wss://, or no scheme), nothing plain is dialled.
 */
function memory(): TokenStorage & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } };
}
const PLAIN = 'ws://studio.tailnet.invalid:7421/genie';
const SECURE = 'wss://studio.tailnet.invalid:7421/genie';
const dialled = (typed: string): string => { const r = remoteUrl(typed); if (!r.ok) throw new Error(r.reason); return r.url; };

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

/** The form, over the addresses remembered: what its field shows, what it offers, and what Connect sends with nothing typed. */
function form(remembered: readonly string[]) {
    const sent: Array<{ host: string; pin: string; label: string }> = [];
    act(() => root.render(<ConnectRemote key={remembered.join()} state={null} remembered={remembered} onConnect={(i) => { sent.push(i); }} onDisconnect={() => {}} />));
    const field = document.querySelector<HTMLInputElement>('input[name="host"]')!;
    const offered = [...document.querySelectorAll('datalist option')].map((o) => o.getAttribute('value'));
    act(() => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    return { shown: field.value, offered, sent: sent[0]!.host };
}

describe('an address, connected to once', () => {
    for (const typed of [PLAIN, 'ws://studio.tailnet.invalid:7421', 'WS://Studio:7421/genie', SECURE, 'wss://studio.tailnet.invalid:7421', 'studio.tailnet.invalid:7421']) {
        it(`${typed}: shown and offered exactly as it was entered, and Connect goes to the same place with no PIN`, () => {
            const url = dialled(typed);
            const hosts = knownHosts(memory(), { hosts: () => [url], forget: () => {} });
            hosts.noteConnected(url, 'studio', 1_000, typed);
            const f = form([hosts.entered(url)]);
            expect([f.shown, f.offered, f.sent]).toEqual([typed, [typed], typed]);
            expect(dialled(f.sent)).toBe(url);
            expect(deviceAuth('', '', [url], dialled(f.sent))).toEqual({ kind: 'saved', label: '' });
        });
    }

    it('one remembered before Genie kept what was entered is shown whole, scheme and path', () => {
        const hosts = knownHosts(memory(), { hosts: () => [PLAIN, SECURE], forget: () => {} });
        hosts.noteConnected(PLAIN, 'studio', 1_000);
        expect([hosts.entered(PLAIN), hosts.entered(SECURE)]).toEqual([PLAIN, SECURE]);
        expect(form([hosts.entered(PLAIN)]).shown).toBe(PLAIN);
    });

    it('connecting again by itself (a link that dropped, a window opened on it) keeps what was entered; forgetting it does not', () => {
        const hosts = knownHosts(memory());
        hosts.noteConnected(SECURE, 'studio', 1_000, 'studio.tailnet.invalid:7421');
        hosts.noteConnected(SECURE, 'studio', 2_000);
        expect(hosts.entered(SECURE)).toBe('studio.tailnet.invalid:7421');
        expect(hosts.list()[0]).toEqual({ url: SECURE, name: 'studio', lastConnectedAt: 2_000, paired: false });
        hosts.forget(SECURE);
        expect(hosts.entered(SECURE)).toBe(SECURE);
    });

    it('the window shows them so: in the dialog, and in the window of a machine; only the form says what was entered', () => {
        const app = readFileSync('src/renderer/App.tsx', 'utf8');
        expect(app).toMatch(/setRemembered\(pairedNow\.current\.map\(\(url\) => hosts\?\.entered\(url\) \?\? url\)\)/);
        expect(app).toMatch(/remembered=\{\[remote\.boundEntered \?\? remote\.bound\]\}/);
        expect(app.match(/entered: i\.host/g)).toHaveLength(2);
        expect(app).toMatch(/noteConnected\(url\.url, next\.state\(\)\.host, Date\.now\(\), entered\)/);
    });
});

describe('no plain connection where a secure one was asked for', () => {
    it('only an address that itself begins with ws:// is dialled plain', () => {
        for (const typed of ['studio:7421', ' studio:7421 ', '//studio:7421', 'ws:studio:7421', 'ws:/studio:7421', 'ws//studio:7421', 'wss://studio:7421/genie', 'WSS://studio:7421', 'studio:7421/ws://x', '100.64.0.7:7421', 'ws.example:7421']) {
            expect(dialled(typed), typed).toMatch(/^wss:\/\//i);
        }
        // CONTROL: the check can see a plain one.
        expect(dialled('ws://studio:7421')).not.toMatch(/^wss:/i);
    });

    it('a machine remembered with ws:// is never what a bare or a wss:// address means: that asks for its PIN', () => {
        for (const typed of ['studio.tailnet.invalid:7421', SECURE]) {
            expect(dialled(typed)).toBe(SECURE);
            expect(deviceAuth('', '', [PLAIN], dialled(typed))).toBeNull();
        }
    });

    it('both remembered: each is offered as itself, and leads to itself', () => {
        const hosts = knownHosts(memory(), { hosts: () => [SECURE, PLAIN], forget: () => {} });
        hosts.noteConnected(SECURE, 'studio', 1_000, 'studio.tailnet.invalid:7421');
        hosts.noteConnected(PLAIN, 'studio', 2_000, PLAIN);
        const f = form([SECURE, PLAIN].map(hosts.entered));
        expect(f.offered).toEqual(['studio.tailnet.invalid:7421', PLAIN]);
        expect(f.offered.map((o) => dialled(o!))).toEqual([SECURE, PLAIN]);
    });

    it('what was kept beside a secure address, but leads somewhere else, is not shown for it', () => {
        const store = memory();
        const hosts = knownHosts(store);
        for (const wrong of [PLAIN, 'ws://other:1', 'http://studio', '', 7, null]) {
            store.data.set('genie.remote.hosts', JSON.stringify({ [SECURE]: { name: 'studio', at: 1, entered: wrong } }));
            expect(hosts.entered(SECURE), String(wrong)).toBe(SECURE);
        }
        hosts.noteConnected(SECURE, 'studio', 2, PLAIN);
        expect(hosts.entered(SECURE)).toBe(SECURE);
    });
});
