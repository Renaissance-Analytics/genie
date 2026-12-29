// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalFramePort } from '../src/core/local-frame.js';
import { remoteOffer } from '../src/core/protocol-version.js';
import { remoteWindowSearch } from '../src/core/remote-window.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES, type ActOutcome, type FeatureData } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { localSession } from '../src/renderer/local-session.js';
import type { ShellProps } from '../src/renderer/Shell.js';

/**
 * A HOST THAT STARTS AGAIN UNDER AN OPEN WINDOW (Tynn #1459): this machine's, over the window's own link, and another machine's, over
 * the link to it. The real window and the real links, over a host that is only frames; the second run counts from its own start.
 */
const page = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('../src/renderer/Shell.js', async (real) => ({ ...(await real<object>()), Shell: (props: unknown) => { page.props = props; return null; } }));
// The window's own machine is given as it is; its link is each test's.
vi.mock('../src/renderer/bridge.js', async (real) => ({ ...(await real<object>()), pageBridge: (own: unknown) => own }));
registerAppIcons();

const estate = { ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }], agents: [], deckItems: [] } as unknown as GenieSnapshot;
const sent = (seq: number, mark: string): FeatureData => ({ ...EMPTY_FEATURES, seq, settings: { values: { mark } } });
interface Call { readonly kind: string; readonly id: number; readonly method: string; readonly args: ReadonlyArray<{ kind?: string }> }

/** One Genie, met over frames. What it has now is `now`; an action waits until the test answers it. */
class Run {
    now: FeatureData = sent(500, 'the first run');
    acts: Array<{ on: string; id: number }> = [];
    links: string[] = [];
    constructor(readonly emit: (link: string, frame: unknown) => void) {}
    hear(link: string, text: string): void {
        const frame = JSON.parse(text) as Call;
        queueMicrotask(() => {
            if (frame.kind === 'hello') {
                this.links.push(link);
                this.emit(link, { kind: 'welcome', connectionId: link, host: 'studio', isOwner: true, workspaceId: null, readonly: false, ...remoteOffer('host') });
                return;
            }
            if (frame.kind !== 'call') return;
            const value = (v: unknown) => { this.emit(link, { kind: 'result', id: frame.id, ok: true, value: v }); };
            if (frame.method === 'features.snapshot') value(this.now);
            else if (frame.method === 'snapshot') value(estate);
            else if (frame.method === 'features.act') this.acts.push({ on: link, id: frame.id });
        });
    }
    answer = (n: number, data: FeatureData) => act(async () => { const a = this.acts[n]!; this.emit(a.on, { kind: 'result', id: a.id, ok: true, value: data }); await new Promise((r) => { setTimeout(r, 0); }); });
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const at = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
let root: Root, box: HTMLElement;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; page.props = null; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); delete (window as { genie?: unknown }).genie; at('about:blank'); });
const props = () => page.props as ShellProps | null;
const shown = () => props()?.features?.settings?.values?.mark;
/** In small steps: what is drawn is drawn at the end of each. */
async function until(done: () => boolean, why: () => string): Promise<void> {
    for (const end = Date.now() + 4_000; !done();) {
        if (Date.now() > end) throw new Error(why());
        await act(async () => { await new Promise((r) => { setTimeout(r, 10); }); });
    }
}
const came = (host: Run, n: number) => until(() => host.acts.length === n, () => `the host was asked ${host.acts.length} times, not ${n}`);
/** Until the window shows it; a link that dropped is tried again after a wait. */
const shows = (mark: string) => until(() => shown() === mark, () => `the window never showed "${mark}"; it shows "${String(shown())}"`);
const ask = () => { let told!: Promise<ActOutcome | void>; act(() => { told = Promise.resolve(props()!.onFeature!({ kind: 'knowledge.search', query: 'x' })); }); told.catch(() => {}); return { told }; };
const own = (over: object): GenieBridge => ({
    snapshot: async () => estate, subscribe: () => () => {}, agentDetail: () => new Promise(() => {}), subscribeAgent: () => () => {}, workspaces: { listRepos: () => new Promise(() => {}) }, agents: {}, files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES,
    takeOver: () => new Promise(() => {}), features: NO_FEATURES, ...over,
}) as unknown as GenieBridge;

/** The door of this machine's host: its frames, and the drop of its link. */
function door() {
    const heard = new Set<Parameters<LocalFramePort['onFrame']>[0]>(), open = new Set<string>();
    const host = new Run((link, frame) => { for (const l of [...heard]) l('frame', link, JSON.stringify(frame)); });
    const port: LocalFramePort = {
        onFrame: (l) => { heard.add(l); return () => { heard.delete(l); }; },
        send: (action, link, text) => { if (action === 'open') open.add(link); else if (action === 'close') open.delete(link); else host.hear(link, text); },
    };
    return { host, port, drop: () => { for (const link of [...open]) { open.delete(link); for (const l of [...heard]) l('closed', link, 'the host ended'); } } };
}

describe('this machine’s Genie ends and starts again', () => {
    async function here() {
        const d = door(), session = localSession(d.port);
        await act(async () => { root.render(<App bridge={own({ features: { ...NO_FEATURES, ...session.features }, localProtocol: session.control })} />); });
        await shows('the first run');
        return { ...d, session };
    }

    it('what the second run has is shown; an action the first one never answered was refused, and its answer is not heard any more', async () => {
        const { host, drop, session } = await here();
        const { told } = ask();
        await came(host, 1);
        host.now = sent(1, 'the second run');
        await act(async () => { drop(); });
        expect(await told).toEqual({ ok: false, reason: expect.stringContaining('closed') });
        await shows('the second run');
        expect(session.control.state().revision).toBe(1);
        await host.answer(0, sent(501, 'late, of the first run'));
        expect(shown()).toBe('the second run');
    });

    it('an action asked for while there was no link is answered by the second run, and shown as the newest', async () => {
        const { host, drop } = await here();
        host.now = sent(1, 'the second run');
        await act(async () => { drop(); });
        const { told } = ask();
        await shows('the second run');
        await came(host, 1);
        await host.answer(0, sent(2, 'its answer'));
        expect(await told).toEqual({ ok: true });
        expect(shown()).toBe('its answer');
    });

    it('the count goes up with a new link and with nothing else', async () => {
        const { host, drop, session } = await here();
        const counts: number[] = [];
        const off = session.control.onState(() => { counts.push(session.control.state().revision); });
        // News, an answer, a refusal, and Retry while nothing is wrong.
        await act(async () => { for (const link of host.links) { host.emit(link, { kind: 'event', channel: 'local-features', payload: {} }); host.emit(link, { kind: 'refused', reason: 'not now' }); } });
        const { told } = ask();
        await came(host, 1);
        await host.answer(0, sent(502, 'an answer'));
        await told;
        session.control.retry();
        expect(session.control.state()).toMatchObject({ phase: 'ready', revision: 0 });
        host.now = sent(1, 'the second run');
        await act(async () => { drop(); });
        // The link went: said, and not counted.
        expect(counts.every((c) => c === 0)).toBe(true);
        await shows('the second run');
        expect(session.control.state().revision).toBe(1);
        off();
    });
});

describe('the Genie of another machine, shown in this window, ends and starts again', () => {
    const STUDIO = 'wss://studio.example:7421/genie';
    it('its window dials it again, and what the second run has is shown; an action from before was refused, its answer not heard', async () => {
        const messages = new Set<(link: string, text: string) => void>(), closes = new Set<(link: string, reason: string | null) => void>();
        const host = new Run((link, frame) => { for (const l of [...messages]) l(link, JSON.stringify(frame)); });
        let dials = 0;
        const listen = <L,>(set: Set<L>) => (l: L) => { set.add(l); return () => { set.delete(l); }; };
        (window as { genie?: unknown }).genie = own({
            deviceLink: { hosts: async () => [STUDIO], open: async () => ({ ok: true, channel: `link-${++dials}` }), adopt: async () => true, forget: async () => {} },
            tynnNetwork: { onMessage: listen(messages), onClosed: listen(closes), send: (link: string, text: string) => { host.hear(link, text); }, close: () => {}, workstations: () => new Promise(() => {}) },
        });
        at(`http://desk.example/${remoteWindowSearch(STUDIO)}#genie://dashboard`);
        await act(async () => { root.render(<App />); });
        await shows('the first run');
        const { told } = ask();
        await came(host, 1);
        host.now = sent(1, 'the second run');
        await act(async () => { for (const l of [...closes]) l('link-1', 'the host ended'); });
        expect(await told).toEqual({ ok: false, reason: expect.stringContaining('closed') });
        await shows('the second run');
        expect(host.links).toEqual(['link-1', 'link-2']);
        await host.answer(0, sent(501, 'late, of the first run'));
        expect(shown()).toBe('the second run');
        // CONTROL: the second run's own are taken by their number.
        ask();
        await came(host, 2);
        await host.answer(1, sent(2, 'its answer'));
        expect(shown()).toBe('its answer');
    });
});
