// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { hostsApprovalDeckItem } from '../src/core/hosts-approval.js';
import { remoteOffer } from '../src/core/protocol-version.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import type { ShellProps } from '../src/renderer/Shell.js';

/**
 * DO NOT DISTURB OF THE COMPUTER THE WINDOW SHOWS (Tynn #1768, #1715), over the real link: a window whose link drops knows nothing of
 * that computer until it is back, and one that goes from a computer to another holds the first one's list until the second's is there.
 */
const page = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('../src/renderer/Shell.js', async (real) => {
    const own = await real<typeof import('../src/renderer/Shell.js')>();
    return { ...own, Shell: (props: ShellProps) => { page.props = props; return <own.Shell {...props} />; } };
});
vi.mock('../src/renderer/bridge.js', async (real) => ({ ...(await real<object>()), pageBridge: (own: unknown) => own }));
registerAppIcons();

const FIRST = 'wss://10.0.0.1:7421/genie', SECOND = 'wss://10.0.0.2:7421/genie';
const AGENT = 'agent_atlas';
const row = { id: AGENT, name: 'atlas', provider: 'claude', workspaceId: 'ws_1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null };
const asks = (id: string): DeckItem => ({
    id, source: 'agent-question', agentId: AGENT, agentName: 'atlas', workspaceId: 'ws_1', title: `npm run ${id}`, blocking: true, priority: 'high', at: 1,
    answer: { kind: 'inline', options: [{ id: 'allow', label: 'Allow', tone: 'ok' }, { id: 'deny', label: 'Deny', tone: 'bad' }] }, forwardedFrom: null,
});
const HOSTS = hostsApprovalDeckItem({ added: ['shop.gen'], removed: [], manualBlock: '127.0.0.1 shop.gen', at: 9 });
const estate = (...deckItems: DeckItem[]) => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }], agents: [row], deckItems }) as unknown as GenieSnapshot;
const dnd = (on: boolean): FeatureData => ({ ...EMPTY_FEATURES, seq: 1, settings: { values: { do_not_disturb: on } } });
interface Frame { readonly kind: string; readonly id: number; readonly method: string }

/** What a computer answers; what it does not have yet, it answers when it is given. */
interface Computer { settings?: FeatureData; estate?: GenieSnapshot; asked: { method: string; answer: (value: unknown) => void }[] }
let computers: Record<string, Computer>;
/** The computer the window is on. */
let own: { settings: FeatureData; estate: GenieSnapshot };
let messages: Set<(link: string, text: string) => void>, closes: Set<(link: string, reason: string | null) => void>;
let links: string[];
const emit = (link: string, frame: unknown): void => { for (const l of [...messages]) l(link, JSON.stringify(frame)); };
const hear = (link: string, text: string): void => {
    const frame = JSON.parse(text) as Frame, computer = computers[link.split('#')[0]!]!;
    queueMicrotask(() => {
        if (frame.kind === 'hello') { emit(link, { kind: 'welcome', connectionId: link, host: link.includes('0.1:') ? 'studio' : 'attic', isOwner: true, workspaceId: null, readonly: false, ...remoteOffer('host') }); return; }
        if (frame.kind !== 'call') return;
        const answer = (value: unknown): void => emit(link, { kind: 'result', id: frame.id, ok: true, value });
        const now = frame.method === 'features.snapshot' ? computer.settings : frame.method === 'snapshot' ? computer.estate : frame.method === 'workspaces.listRepos' ? { ok: true, repos: [] } : frame.method === 'updates.state' ? { phase: 'idle', version: null, percent: null, error: null, checkedAt: null } : undefined;
        if (now !== undefined) answer(now); else computer.asked.push({ method: frame.method, answer });
    });
};
const given = (url: string, method: string, value: unknown) => act(async () => { for (const a of computers[url]!.asked.filter((x) => x.method === method)) a.answer(value); });
const listen = <L,>(set: Set<L>) => (l: L) => { set.add(l); return () => { set.delete(l); }; };
const desktop = (): GenieBridge => ({
    snapshot: async () => own.estate, subscribe: () => () => {}, agentDetail: () => new Promise(() => {}), subscribeAgent: () => () => {}, workspaces: { listRepos: async () => ({ ok: true, repos: [] }) }, agents: {}, files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES,
    takeOver: () => new Promise(() => {}), features: { ...NO_FEATURES, snapshot: async () => own.settings },
    deviceLink: { hosts: async () => [FIRST, SECOND], open: async (url: string) => { const channel = `${url}#${links.length}`; links.push(channel); return { ok: true, channel }; }, adopt: async () => true, forget: async () => {} },
    tynnNetwork: { onMessage: listen(messages), onClosed: listen(closes), send: hear, close: () => {}, workstations: () => new Promise(() => {}) },
}) as unknown as GenieBridge;

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const at = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
let root: Root, box: HTMLElement, watch: MutationObserver;
/** Every card that stood in the window, for a moment too. */
let ever: Set<string>;
const now = (): string[] => [...box.querySelectorAll('[data-approval-toast], [data-notice-toast]')].map((e) => e.getAttribute('data-approval-toast') ?? e.getAttribute('data-notice-toast') ?? '');
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true; page.props = null; own = { settings: dnd(false), estate: estate() }; computers = { [FIRST]: { asked: [] }, [SECOND]: { asked: [] } }; messages = new Set(); closes = new Set(); links = []; ever = new Set();
    box = document.createElement('div'); document.body.append(box); root = createRoot(box);
    watch = new MutationObserver(() => { for (const id of now()) ever.add(id); }); watch.observe(box, { childList: true, subtree: true });
    (window as { genie?: unknown }).genie = desktop();
});
afterEach(async () => { watch.disconnect(); await act(async () => { root.unmount(); }); box.remove(); delete (window as { genie?: unknown }).genie; window.localStorage.clear(); at('about:blank'); });
async function until(done: () => boolean, why: string): Promise<void> {
    for (const end = Date.now() + 8_000; !done();) {
        if (Date.now() > end) throw new Error(why);
        await act(async () => { await new Promise((r) => { setTimeout(r, 10); }); });
    }
}
const some = () => act(async () => { await new Promise((r) => { setTimeout(r, 50); }); });
const shown = () => { const p = page.props as ShellProps | null; return { dnd: p?.features?.settings.values?.do_not_disturb, items: (p?.snapshot.deckItems ?? []).map((i) => i.id) }; };
const connect = (url: string) => act(async () => { (page.props as ShellProps).remoteConnect!.onConnect({ host: url, pin: '', label: '' }); });
const badge = () => box.querySelector('[data-waiting-badge="approval"]');

it('the window of another computer, whose link drops and comes back while Do Not Disturb is on there: nothing pops, and it is there when that goes off', async () => {
    computers[FIRST] = { settings: dnd(true), estate: estate(asks('appr_1'), HOSTS), asked: [] };
    at(`http://desk.example/?remote=${encodeURIComponent(FIRST)}#genie://dashboard`);
    await act(async () => { root.render(<App />); });
    await until(() => shown().dnd === true && badge() !== null, 'the window never showed the other computer');
    expect([...ever]).toEqual([]);
    // It drops: the window shows that it connects, and nothing of any computer. Back, it has the list before the settings.
    computers[FIRST] = { estate: computers[FIRST]!.estate!, asked: [] };
    await act(async () => { for (const l of [...closes]) l(links[0]!, 'the other computer went away'); });
    expect(box.querySelector('[data-remote-window]')).not.toBeNull();
    await until(() => links.length > 1 && badge() !== null, 'the window never came back');
    await some();
    expect([...ever]).toEqual([]);
    await given(FIRST, 'features.snapshot', dnd(true));
    await some();
    expect([...ever]).toEqual([]);
    expect(badge()).not.toBeNull();
    await act(async () => { emit(links.at(-1)!, { kind: 'event', channel: 'features', payload: { ...dnd(false), seq: 2 } }); });
    await until(() => now().length === 2, 'what waited never came');
    expect(now()[0]).toBe('appr_1');
});

it('the same window with Do Not Disturb off: what came while the link was down is said once it is known that it is off, by the system when Genie is behind', async () => {
    const outside: string[] = [];
    vi.stubGlobal('Notification', class { static permission = 'granted'; constructor(title: string, o: { body: string }) { outside.push(`${title} | ${o.body}`); } close(): void {} });
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    try {
        computers[FIRST] = { settings: dnd(false), estate: estate(), asked: [] };
        at(`http://desk.example/?remote=${encodeURIComponent(FIRST)}#genie://dashboard`);
        await act(async () => { root.render(<App />); });
        await until(() => shown().dnd === false && (page.props as ShellProps).snapshot.agents.length === 1, 'the window never showed the other computer');
        const broken = { ...row, state: 'broken', reason: 'Codex is not installed' } as AgentRow;
        computers[FIRST] = { estate: { ...estate(asks('appr_1')), agents: [broken] } as unknown as GenieSnapshot, asked: [] };
        await act(async () => { for (const l of [...closes]) l(links[0]!, 'the other computer went away'); });
        await until(() => links.length > 1 && badge() !== null, 'the window never came back');
        await some();
        expect(outside).toEqual([]);
        await given(FIRST, 'features.snapshot', dnd(false));
        await some();
        expect(outside.map((t) => /Waits for approval|Broken/.exec(t)?.[0]).sort()).toEqual(['Broken', 'Waits for approval']);
    } finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); }
});

it('from a computer with Do Not Disturb to one without: what waits on the first is not in the second’s window, not for a moment', async () => {
    computers[FIRST] = { settings: dnd(true), estate: estate(asks('appr_first'), HOSTS), asked: [] };
    // The second says at once that it may be disturbed, and its list takes longer.
    computers[SECOND] = { settings: dnd(false), asked: [] };
    at('http://desk.example/#genie://dashboard');
    await act(async () => { root.render(<App />); });
    await until(() => shown().dnd === false, 'the window never showed its own computer');
    await connect(FIRST);
    await until(() => shown().dnd === true && badge() !== null, 'the window never showed the first');
    await connect(SECOND);
    await until(() => shown().dnd === false && computers[SECOND]!.asked.some((a) => a.method === 'snapshot'), 'the second was not asked');
    await some();
    expect([...ever]).toEqual([]);
    await given(SECOND, 'snapshot', estate(asks('appr_second')));
    await until(() => now().length > 0, 'what waits on the second never came');
    expect([...ever]).toEqual(['appr_second']);
});

it('from this computer with Do Not Disturb to one without: what waits here is not in that one’s window, not for a moment', async () => {
    own = { settings: dnd(true), estate: estate(asks('appr_own'), HOSTS) };
    computers[SECOND] = { settings: dnd(false), asked: [] };
    at('http://desk.example/#genie://dashboard');
    await act(async () => { root.render(<App />); });
    await until(() => shown().dnd === true && badge() !== null, 'the window never showed its own computer');
    await connect(SECOND);
    await until(() => shown().dnd === false && computers[SECOND]!.asked.some((a) => a.method === 'snapshot'), 'the second was not asked');
    await some();
    expect([...ever]).toEqual([]);
    await given(SECOND, 'snapshot', estate(asks('appr_second')));
    await until(() => now().length > 0, 'what waits on the second never came');
    expect([...ever]).toEqual(['appr_second']);
});

it('a computer whose list is the same as the first one’s: what waits there is in its window', async () => {
    own = { settings: dnd(true), estate: estate(asks('appr_1')) };
    computers[SECOND] = { settings: dnd(false), estate: estate(asks('appr_1')), asked: [] };
    at('http://desk.example/#genie://dashboard');
    await act(async () => { root.render(<App />); });
    await until(() => shown().dnd === true && badge() !== null, 'the window never showed its own computer');
    expect([...ever]).toEqual([]);
    await connect(SECOND);
    await until(() => shown().dnd === false, 'the window never showed the second');
    await until(() => now().length > 0, 'what waits on the second never came');
    expect(now()).toEqual(['appr_1']);
});

it('a computer where an agent broke long ago and one waits: going there says none of it as new; what comes there then is', async () => {
    own = { settings: dnd(false), estate: estate() };
    const there = (...items: DeckItem[]) => ({ ...estate(...items), agents: [{ ...row, state: 'broken', reason: 'Codex is not installed' }] }) as unknown as GenieSnapshot;
    const question = (id: string): DeckItem => ({ ...asks(id), title: `Which ${id}?`, answer: { kind: 'form', fields: 1 } });
    computers[SECOND] = { settings: dnd(false), estate: there(question('q_1')), asked: [] };
    at('http://desk.example/#genie://dashboard');
    await act(async () => { root.render(<App />); });
    await until(() => shown().dnd === false, 'the window never showed its own computer');
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    try {
        await connect(SECOND);
        await until(() => shown().items.includes('q_1'), 'the window never showed the second');
        await some();
        const small = () => [...box.querySelectorAll('[data-alert-toast]')].map((e) => e.textContent ?? '');
        expect(small()).toEqual([]);
        await act(async () => { emit(links.at(-1)!, { kind: 'event', channel: 'snapshot', payload: there(question('q_1'), question('q_2')) }); });
        await until(() => small().length > 0, 'what came there is not said');
        expect(small().join()).toContain('Which q_2?');
    } finally { vi.restoreAllMocks(); }
});
