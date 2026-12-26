// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type AgentDetail, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { REST_MS } from '../src/renderer/approval-hold.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * THE CARD GOES AWAY ON THE PRESS, IN THE WHOLE APP (Tynn #1255; the owner, 2026-12-23: the cards did not go away after Approve).
 * The real App, as the desktop window and as the phone's page, over a host that says nothing until it is told to: the button on
 * the screen is pressed, and what is on the screen then is looked at. answered-cards-leave-1255 holds the rules themselves.
 */
registerAppIcons();
const phone = vi.hoisted(() => ({ bridge: null as unknown }));
vi.mock('../src/renderer/remote-bridge.js', async (real) => ({
    ...(await real<typeof import('../src/renderer/remote-bridge.js')>()),
    connectRemote: () => ({
        bridge: phone.bridge, ready: Promise.resolve({ ok: true }), onState: () => () => {}, takeBaton: async () => ({ ok: true }), close: () => {},
        state: () => ({ connected: true, host: 'desk.example', isOwner: true, locked: false, readonly: false, viewOnly: false, token: null, pairing: null, lastRefusal: null }),
    }),
}));

const AGENT = 'agent_atlas';
/** An agent's own request goes back through its provider; a council's (any of Genie's own) through the host's Deck. */
const PROVIDER = `approval:${AGENT}`, COUNCIL = 'council_ui/1/start';
const waits = (id: string): DeckItem => ({
    id, source: 'agent-question', agentId: AGENT, agentName: 'atlas', workspaceId: null, title: 'npm test', blocking: true, priority: 'high', at: 1,
    answer: { kind: 'inline', options: [{ id: 'approve', label: 'Approve', tone: 'ok' }, { id: 'reject', label: 'Reject', tone: 'bad' }] }, forwardedFrom: null,
});
const row = { id: AGENT, name: 'atlas', provider: 'claude', workspaceId: 'ws_1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null } as AgentRow;
const detail = { agent: { id: AGENT, name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: null, rows: [], turns: 0, cost: null, refusal: null } as unknown as AgentDetail;

/** What this test asks nothing of: a listener that hears nothing, a call nobody answers. */
const quiet = <T extends object>(over: object = {}): T => new Proxy(over, {
    get: (had, name) => name in had ? (had as Record<PropertyKey, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;
interface Told { readonly by: 'provider' | 'deck'; readonly option: string; readonly answer: (refusal: string | null) => Promise<void> }
let told: Told[];
let deck: (items: DeckItem[]) => Promise<void>;
function hostWith(items: DeckItem[]): GenieBridge {
    const estate = (deckItems: DeckItem[]): GenieSnapshot => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }] as never, agents: [row], deckItems });
    let push: (s: GenieSnapshot) => void = () => {};
    deck = (next) => act(async () => { push(estate(next)); });
    const asked = <T,>(by: Told['by'], option: string, taken: T, refused: (why: string) => T | Error) => new Promise<T>((ok, no) => {
        told.push({ by, option, answer: (why) => act(async () => { const end = why === null ? taken : refused(why); if (end instanceof Error) no(end); else ok(end); }) });
    });
    return {
        snapshot: async () => estate(items), subscribe: (listener: typeof push) => { push = listener; return () => {}; },
        agentDetail: async () => detail, subscribeAgent: () => () => {}, workspaces: quiet(), agents: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES,
        answerApproval: (_agent: string, option: string) => asked<{ ok: true } | { ok: false; reason: string }>('provider', option, { ok: true }, (reason) => ({ ok: false, reason })),
        features: { ...NO_FEATURES, act: (action: { kind: string; optionId?: string }) => (action.kind === 'deck.answer' ? asked<unknown>('deck', action.optionId!, EMPTY_FEATURES, (why) => new Error(why)) : new Promise(() => {})) },
    } as unknown as GenieBridge;
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const at = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
let root: Root, page: HTMLDivElement;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; told = []; page = document.createElement('div'); document.body.appendChild(page); root = createRoot(page); });
afterEach(() => { act(() => root.unmount()); page.remove(); phone.bridge = null; at('about:blank'); });
const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
/** Drawn, and past the half second in which a card takes no answer (Tynn #1332). */
const rested = async () => { await settle(); await act(async () => { await new Promise((done) => setTimeout(done, REST_MS + 200)); }); };

const WINDOWS = [
    ['the desktop window', '[data-approval-toast]', async (host: GenieBridge) => { at('http://desk.example/#genie://dashboard'); await act(async () => { root.render(<App bridge={host} />); }); }],
    ['the phone', '[data-mobile-item]', async (host: GenieBridge) => { phone.bridge = host; at('http://desk.example/mobile#pin=123456'); await act(async () => { root.render(<App />); }); }],
    ['the phone, on the agent’s page', '[data-mobile-waiting] [data-mobile-item]', async (host: GenieBridge) => {
        phone.bridge = host; at('http://desk.example/mobile#pin=123456'); await act(async () => { root.render(<App />); });
        await act(async () => { window.location.hash = `#agent=${AGENT}`; window.dispatchEvent(new Event('hashchange')); });
    }],
] as const;

for (const [where, card, open] of WINDOWS) {
    describe(where, () => {
        const cards = () => page.querySelectorAll(card).length;
        const buttons = () => page.querySelectorAll('[data-approval-option]').length;
        const press = (option: string) => act(async () => { page.querySelector<HTMLElement>(`${card} [data-approval-option="${option}"]`)!.click(); });

        for (const [asks, id, by] of [['an agent’s own request', PROVIDER, 'provider'], ['a council’s', COUNCIL, 'deck']] as const) {
            it(`${asks}: Approve takes the card away before the host has said anything, and it stays away once it was taken`, async () => {
                await open(hostWith([waits(id)]));
                await rested();
                expect(cards()).toBe(1); // CONTROL
                await press('approve');
                expect(told.map((t) => [t.by, t.option])).toEqual([[by, 'approve']]);
                expect([cards(), buttons()]).toEqual([0, 0]);
                await told[0]!.answer(null);
                expect([cards(), buttons()]).toEqual([0, 0]);
                await deck([]);
                expect([cards(), buttons()]).toEqual([0, 0]);
            });

            it(`${asks}: refused by the host, the card is back and says why`, async () => {
                await open(hostWith([waits(id)]));
                await rested();
                await press('reject');
                expect(cards()).toBe(0);
                await told[0]!.answer('The disk is full.');
                await settle();
                expect(cards()).toBe(1);
                expect(page.querySelector(`${card} [data-approval-refusal]`)?.textContent).toContain('The disk is full.');
                await rested();
                await press('approve');
                expect([cards(), told.length]).toEqual([0, 2]);
            });
        }
    });
}
