// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { TRUST_DECK_ID } from '../src/core/gen-ca.js';
import { WHATS_NEW_ROUTE } from '../src/core/whats-new.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import type { LocalProtocolState } from '../src/renderer/local-session.js';
import type { ShellProps } from '../src/renderer/Shell.js';

/**
 * AN ANSWER THAT COMES LATE PUTS NOTHING OLDER BACK (Tynn #1459). The host numbers what it sends. A window kept the newest of the
 * pushes, but took the answer to most of its own actions as it came: a question answered, a notice, a message, a repair. The real
 * window here, over a host that answers when it is told to; what it would draw is read where it is handed to the page.
 */
const page = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('../src/renderer/Shell.js', async (real) => ({ ...(await real<object>()), Shell: (props: unknown) => { page.props = props; return null; } }));
registerAppIcons();
const AGENT = 'agent_atlas';
const row = { id: AGENT, name: 'atlas', provider: 'claude', workspaceId: 'ws_1', fidelity: 'observed', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null } as unknown as AgentRow;
const item = (id: string, source: DeckItem['source']): DeckItem => ({ id, source, agentId: AGENT, agentName: 'atlas', workspaceId: null, title: 'Ship it?', blocking: true, priority: 'high', at: 1,
    answer: { kind: 'inline', options: [{ id: 'yes', label: 'Yes', tone: 'ok' }, { id: 'trust', label: 'Trust', tone: 'ok' }] }, forwardedFrom: null });
const quiet = <T extends object>(over: object = {}): T => new Proxy(over, {
    get: (had, name) => name in had ? (had as Record<PropertyKey, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;
/** What a host sends: its number, and a word to know it by. */
const sent = (seq: number | undefined, mark: string): FeatureData => ({ ...EMPTY_FEATURES, ...(seq === undefined ? {} : { seq }), settings: { values: { mark } } });

class Host {
    asked: Array<{ action: FeatureAction; yes: (d: FeatureData) => void; no: (e: Error) => void }> = [];
    #push: (d: FeatureData) => void = () => {};
    #go: (route: string) => void = () => {};
    #state: LocalProtocolState = { phase: 'ready', reason: null, revision: 0 };
    #heard = new Set<() => void>();
    /** What it answers when it is asked for everything; `null` = not yet. */
    now: FeatureData | null = null;
    bridge = {
        snapshot: async (): Promise<GenieSnapshot> => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }] as never, agents: [row], deckItems: [] }), subscribe: () => () => {},
        agentDetail: () => new Promise(() => {}), subscribeAgent: () => () => {}, workspaces: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, takeOver: () => new Promise(() => {}),
        agents: quiet({ restart: async () => ({ ok: true }) }),
        onNavigate: (go: (route: string) => void) => { this.#go = go; return () => {}; },
        localProtocol: { state: () => this.#state, onState: (l: () => void) => { this.#heard.add(l); return () => { this.#heard.delete(l); }; }, retry: () => {} },
        features: { ...NO_FEATURES, snapshot: () => (this.now === null ? new Promise(() => {}) : Promise.resolve(this.now)), subscribe: (heard: (d: FeatureData) => void) => { this.#push = heard; return () => {}; },
            act: (action: FeatureAction) => new Promise<FeatureData>((yes, no) => { this.asked.push({ action, yes, no }); }) },
    } as unknown as GenieBridge;
    push = (d: FeatureData) => act(async () => { this.#push(d); });
    go = (route: string) => { this.#go(route); };
    /** The link dropped and is there again, as after the host itself started anew. */
    again = () => act(async () => { this.#state = { ...this.#state, revision: this.#state.revision + 1 }; for (const l of [...this.#heard]) l(); });
    answer = (d: FeatureData, n = this.asked.length - 1) => act(async () => { this.asked[n]!.yes(d); await new Promise((r) => { setTimeout(r, 0); }); });
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, box: HTMLElement;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; page.props = null; window.location.hash = '#genie://dashboard'; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); window.location.hash = ''; });
const props = () => page.props as ShellProps;
const shown = () => props().features?.settings?.values?.mark;
const draw = async (host: Host) => { await act(async () => { root.render(<App bridge={host.bridge} />); }); await act(async () => { await new Promise((r) => { setTimeout(r, 20); }); }); };

/** Every way this window asks the host for something and takes the answer; `done` = what the place that asked is told after it. */
const PLACES: Array<[string, (host: Host) => unknown, FeatureAction['kind'], unknown]> = [
    ['a question answered', () => props().onAnswerDeckItem(item('q_1', 'agent-question'), 'yes'), 'deck.answer', undefined],
    ['a notice of Genie’s own answered', () => props().onAnswerDeckItem(item(TRUST_DECK_ID, 'genie'), 'trust'), 'deck.answer', undefined],
    ['a form answered', () => props().onAnswerDeckForm!(item('q_2', 'agent-question'), [['Yes']], ['']), 'deck.answerForm', undefined],
    ['a compliance answer', () => props().onAnswerCompliance!(item('compliance_1', 'genie'), 'yes'), 'deck.answer', { state: 'done' }],
    ['an agent’s start repaired', () => props().onFixStart!(AGENT, 'install-codex'), 'toolchain.install', { ok: true }],
    ['an agent asked to pause', () => props().onPauseAgent!(AGENT, 'src/a.ts'), 'inbox.send', undefined],
    ['a message to an agent in its own window', () => props().onSend(AGENT, 'hello'), 'inbox.send', { kind: 'sent' }],
    ['What’s new opened', (host) => { host.go(WHATS_NEW_ROUTE); }, 'whatsNew.show', undefined],
    ['what a page asks for', () => props().onFeature!({ kind: 'knowledge.search', query: 'x' }), 'knowledge.search', { ok: true }],
    ['what a page asks for and reads', () => props().featureAsk!({ kind: 'inbox.send', to: 'a', text: 'b' }).then(() => 'read'), 'inbox.send', 'read'],
];

describe.each(PLACES)('%s', (name, ask, kind, done) => {
    /** Asked for; what the place is told after it comes wrapped, or it would be waited for here. */
    async function asked(host: Host): Promise<{ told: unknown }> {
        let told: unknown;
        host.asked = [];
        await act(async () => { told = ask(host); });
        expect(host.asked.map((a) => a.action.kind)).toEqual([kind]);
        return { told };
    }
    const outcome = async (of: { told: unknown }) => { let what: unknown; await act(async () => { what = await of.told; }); return what; };

    it('its answer is older than what the window has: nothing older is shown, and it was done all the same', async () => {
        const host = new Host();
        await draw(host);
        await host.push(sent(4, 'before'));
        const its = await asked(host);
        await host.push(sent(9, 'newer'));
        await host.answer(sent(5, 'late'));
        expect(shown()).toBe('newer');
        expect(await outcome(its)).toEqual(done);
        expect(props().deckFormRefusal ?? null).toBeNull();
        // The button is at work for as long as its answer is waited for: it was given that wait, and the wait is over. An agent's question
        // is not: it leaves on the press (Tynn #1255).
        if (kind.startsWith('deck.')) expect(its.told instanceof Promise).toBe(name !== 'a question answered');
    });

    it('CONTROL: the newest is shown at once, and so is one of a host that does not number them', async () => {
        const host = new Host();
        await draw(host);
        await host.push(sent(4, 'before'));
        const its = await asked(host);
        await host.answer(sent(5, 'the answer'));
        expect(shown()).toBe('the answer');
        expect(await outcome(its)).toEqual(done);
        await asked(host);
        await host.answer(sent(undefined, 'without a number'));
        expect(shown()).toBe('without a number');
    });

    it('its answer comes from the host the window has left: it is not shown as the new one’s, which counts from its own start', async () => {
        const first = new Host(), second = new Host();
        await draw(first);
        await first.push(sent(90, 'the first host'));
        const its = await asked(first);
        await draw(second);
        await second.push(sent(1, 'the second host'));
        await first.answer(sent(91, 'late, of the first'));
        expect(shown()).toBe('the second host');
        expect(await outcome(its)).toEqual(done);
        await asked(second);
        await second.answer(sent(2, 'the second’s answer'));
        expect(shown()).toBe('the second’s answer');
    });
});

describe('the same host, started again while the window is open', () => {
    it('counts from its own start: what it sends is shown, and its answers after that by their number', async () => {
        const host = new Host();
        await draw(host);
        await host.push(sent(500, 'before it ended'));
        await host.again();
        // What the window had stays until the host says something.
        expect(shown()).toBe('before it ended');
        await host.push(sent(1, 'after'));
        expect(shown()).toBe('after');
        await act(async () => { void props().onFeature!({ kind: 'knowledge.search', query: 'x' }); });
        await host.push(sent(3, 'newer'));
        await host.answer(sent(2, 'late'));
        expect(shown()).toBe('newer');
    });

    it('what it sent before the window knew of the new link is asked for again, and taken by its number', async () => {
        const host = new Host();
        await draw(host);
        await host.push(sent(500, 'before it ended'));
        // Its only push, too early: the window still counts as before.
        await host.push(sent(1, 'its only push'));
        expect(shown()).toBe('before it ended');
        host.now = sent(2, 'what it has now');
        await host.again();
        expect(shown()).toBe('what it has now');
        await host.push(sent(1, 'its only push'));
        expect(shown()).toBe('what it has now');
    });

    it('CONTROL: a link that did not drop, and one push older than the last: it is not shown', async () => {
        const host = new Host();
        await draw(host);
        await host.push(sent(500, 'newer'));
        await host.push(sent(499, 'older'));
        expect(shown()).toBe('newer');
    });
});

it('the window has no other way to take what a host sent: only use-features.ts sets it', () => {
    const app = readFileSync('src/renderer/App.tsx', 'utf8');
    expect(app).toContain('useFeatures(');
    expect(app).not.toMatch(/setFeatures|newestSnapshot|withAnswer\(/);
});
