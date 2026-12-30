// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { ELEVATION_WAITING_DECK_ID } from '../src/core/elevation-waiting';
import { remoteOffer } from '../src/core/protocol-version.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import type { ShellProps } from '../src/renderer/Shell.js';

/**
 * TWO COMPUTERS OF ONE NAME ARE TWO (Tynn #1438). One window connects to the one and then to the other, over the real link; both say
 * they are "studio". What was pressed on the first is told by its address, so nothing of it is the second one's.
 */
const page = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('../src/renderer/Shell.js', async (real) => ({ ...(await real<object>()), Shell: (props: unknown) => { page.props = props; return null; } }));
vi.mock('../src/renderer/bridge.js', async (real) => ({ ...(await real<object>()), pageBridge: (own: unknown) => own }));
registerAppIcons();

const FIRST = 'wss://10.0.0.1:7421/genie', SECOND = 'wss://10.0.0.2:7421/genie';
const NOTICE: DeckItem = { id: ELEVATION_WAITING_DECK_ID, source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: null, title: 'Genie asks', blocking: false, priority: 'normal', at: 1, answer: { kind: 'inline', options: [{ id: 'yes', label: 'Do it', tone: 'ok' }] }, forwardedFrom: null };
const estate = { ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }], agents: [], deckItems: [NOTICE] } as unknown as GenieSnapshot;
const sent = (mark: string): FeatureData => ({ ...EMPTY_FEATURES, seq: 1, settings: { values: { mark } } });
interface Frame { readonly kind: string; readonly id: number; readonly method: string }

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const at = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
let root: Root, box: HTMLElement;
/** What was asked for and is not answered yet, by the link it came on. */
let asked: { link: string; id: number }[];
let messages: Set<(link: string, text: string) => void>;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; page.props = null; asked = []; messages = new Set(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); at('http://desk.example/#genie://dashboard'); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); delete (window as { genie?: unknown }).genie; window.localStorage.clear(); at('about:blank'); });

const emit = (link: string, frame: unknown): void => { for (const l of [...messages]) l(link, JSON.stringify(frame)); };
const hear = (link: string, text: string): void => {
    const frame = JSON.parse(text) as Frame;
    queueMicrotask(() => {
        if (frame.kind === 'hello') { emit(link, { kind: 'welcome', connectionId: link, host: 'studio', isOwner: true, workspaceId: null, readonly: false, ...remoteOffer('host') }); return; }
        if (frame.kind !== 'call') return;
        const value = (v: unknown): void => emit(link, { kind: 'result', id: frame.id, ok: true, value: v });
        if (frame.method === 'features.snapshot') value(sent(link.split('#')[0]!));
        else if (frame.method === 'snapshot') value(estate);
        else if (frame.method === 'workspaces.listRepos') value({ ok: true, repos: [] });
        else if (frame.method === 'features.act') asked.push({ link, id: frame.id });
    });
};
const listen = <L,>(set: Set<L>) => (l: L) => { set.add(l); return () => { set.delete(l); }; };
function desktop(): GenieBridge {
    let dials = 0;
    return {
        snapshot: async () => ({ ...estate, deckItems: [] }), subscribe: () => () => {}, agentDetail: () => new Promise(() => {}), subscribeAgent: () => () => {}, workspaces: { listRepos: async () => ({ ok: true, repos: [] }) }, agents: {}, files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES,
        takeOver: () => new Promise(() => {}), features: { ...NO_FEATURES, snapshot: async () => sent('own') },
        deviceLink: { hosts: async () => [FIRST, SECOND], open: async (url: string) => ({ ok: true, channel: `${url}#${++dials}` }), adopt: async () => true, forget: async () => {} },
        tynnNetwork: { onMessage: listen(messages), onClosed: listen(new Set()), send: hear, close: () => {}, workstations: () => new Promise(() => {}) },
    } as unknown as GenieBridge;
}
const props = () => page.props as ShellProps | null;
async function until(done: () => boolean, why: () => string): Promise<void> {
    for (const end = Date.now() + 4_000; !done();) {
        if (Date.now() > end) throw new Error(why());
        await act(async () => { await new Promise((r) => { setTimeout(r, 10); }); });
    }
}
const mark = () => props()?.features?.settings.values?.mark;
const connect = async (url: string) => {
    await act(async () => { props()!.remoteConnect!.onConnect({ host: url, pin: '', label: '' }); });
    await until(() => mark() === url && (props()!.snapshot.deckItems ?? []).length === 1, () => `the window shows "${String(mark())}", not ${url}`);
};
const refused = () => props()!.deckFormRefusal ?? null;
/** Pressed as the button does it: at work for as long as what it was given is not over. */
const pressed = async () => {
    const press = { atWork: true };
    let answer: unknown;
    await act(async () => { answer = props()!.onAnswerDeckItem(NOTICE, 'yes'); });
    expect(answer).toBeInstanceOf(Promise);
    void (answer as Promise<unknown>).finally(() => { press.atWork = false; });
    return press;
};

it('what was pressed on the first is not at work on the second, nor is its refusal; it is there again on the first', async () => {
    (window as { genie?: unknown }).genie = desktop();
    await act(async () => { root.render(<App />); });
    await until(() => mark() === 'own', () => 'the window never showed its own computer');
    await connect(FIRST);
    expect(props()!.remoteConnect!.state?.host).toBe('studio');
    const first = await pressed();
    await until(() => asked.length === 1, () => 'the first was not asked');
    // CONTROL: here it is at work.
    expect([first.atWork, refused()]).toEqual([true, null]);
    // Switched: the link to the first is closed, and that refuses what it had not answered.
    await connect(SECOND);
    expect(props()!.remoteConnect!.state?.host).toBe('studio');
    expect([first.atWork, refused()]).toEqual([false, null]);
    const second = await pressed();
    await until(() => asked.length === 2, () => 'the second was not asked');
    expect(second.atWork).toBe(true);
    await act(async () => { emit(asked[1]!.link, { kind: 'result', id: asked[1]!.id, ok: false, reason: 'The disk is full.' }); await new Promise((r) => { setTimeout(r, 0); }); });
    expect([second.atWork, refused()]).toEqual([false, { itemId: NOTICE.id, reason: 'The disk is full.' }]);
    await connect(FIRST);
    expect([first.atWork, refused()]).toEqual([false, { itemId: NOTICE.id, reason: expect.stringContaining('closed') }]);
});
