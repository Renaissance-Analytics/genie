// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answeringFor, approvalKey, deckApproval, withAnswer, type ApprovalAnswered, type ApprovalAnswering, type ApprovalShown } from '../src/core/approval-answering.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { memoryPair } from '../src/core/line-transport.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriverFactory } from '../src/core/session.js';
import { Registry } from '../src/main/registry.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { Store } from '../src/main/store.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type AgentDetail, type GenieBridge } from '../src/renderer/bridge.js';
import { REST_MS } from '../src/renderer/approval-hold.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { useApprovalAnswers } from '../src/renderer/use-approval-answers.js';

/**
 * AN APPROVAL ANSWERS THE REQUEST IT WAS SHOWN FOR (Tynn #1332), and the buttons stay off until the card goes. A real host
 * with a provider that asks twice, and the real window over it, whose next picture comes only when the test lets it.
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
const OPTIONS = [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }, { optionId: 'deny', name: 'Reject', kind: 'reject_once' }];
const asks = (title: string) => ({ toolCall: { title }, options: OPTIONS });
const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

let dir: string, host: SessionHost, events: DriverEvents, agent: AgentRecord;
const driverFor: DriverFor = () => {
    const factory: SessionDriverFactory = (options) => {
        events = options.events;
        return { start: () => {}, prompt: () => {}, kill: () => {}, get cliSessionId() { return null; } };
    };
    return factory;
};
/** The provider asks; what it was told is in `got` once it was told anything. */
const ask = (title: string): { got: unknown } => {
    const asked = { got: null as unknown };
    void events.onRequestPermission!(asks(title)).then((outcome) => { asked.got = outcome; });
    return asked;
};
const waiting = () => host.probe(agent.id)?.pendingApproval ?? null;
const tick = () => new Promise((done) => setTimeout(done, 0));

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie2-request-'));
    host = new SessionHost({ userData: dir, driverFor, clock: () => 1_760_000_000_000, processTree: noProcessTree });
    agent = agentRecord({ id: mintAgentId(), workspaceId: 'ws_1', provider: 'codex', name: 'atlas' });
    host.start(agent, dir);
});
afterEach(async () => { host.stopAll(); await host.settled(); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

describe('the host', () => {
    it('an answer answers its own request, and no other', async () => {
        const a = ask('npm test');
        const first = waiting()!;
        expect(host.answerApproval(agent.id, 'allow', '', first.request)).toEqual({ ok: true });
        await tick();
        expect(a.got).toEqual({ outcome: 'selected', optionId: 'allow' }); // CONTROL: the first press is an answer
        const b = ask('npm publish');
        const second = host.answerApproval(agent.id, 'allow', '', first.request);
        await tick();
        expect(b.got).toBeNull();
        expect(second.ok).toBe(false);
        expect(waiting()?.question).toBe('npm publish');
        // What it asks now, and which request that is, so the window says it on that card.
        expect(second).toEqual({ ok: false, reason: 'the agent now asks something else: “npm publish”', waiting: waiting()!.request });
    });

    it('gives each request an id of its own, also the same call asked again', async () => {
        ask('npm test');
        const first = waiting()!.request;
        expect(first).toMatch(/^[0-9a-f-]{36}$/);
        host.answerApproval(agent.id, 'deny', '', first);
        ask('npm test');
        expect(waiting()!.request).toMatch(/^[0-9a-f-]{36}$/);
        expect(waiting()!.request).not.toBe(first);
    });

    it('takes an answer that names no request, as a client from before it sends', async () => {
        const a = ask('npm test');
        expect(host.answerApproval(agent.id, 'allow')).toEqual({ ok: true });
        await tick();
        expect(a.got).toEqual({ outcome: 'selected', optionId: 'allow' });
    });

    it('is told the request by the Deck item, and over the link of a window to it', async () => {
        ask('npm test');
        const registry = new Registry(new Store(dir));
        await registry.load({ name: 'desk', healthy: true });
        const known = await registry.register({ workspaceId: 'ws_1', provider: 'codex', name: 'atlas' });
        registry.setProbe((id) => (id === known.id ? host.probe(agent.id) : null));
        const item = registry.snapshot().deckItems!.find((i) => i.id === `approval:${known.id}`)!;
        expect(item.request).toBe(waiting()!.request);

        const server = new SessionEngineServer({ token: 't', build: 't' });
        server.attach(host);
        const [hostSide, windowSide] = memoryPair();
        server.accept(hostSide);
        const client = new SessionEngineClient();
        expect(await client.connect(windowSide, 't')).toMatchObject({ ok: true });
        expect(await client.answerApproval(agent.id, 'allow', '', 'another')).toMatchObject({ ok: false, waiting: item.request });
        expect(await client.answerApproval(agent.id, 'allow', '', item.request)).toEqual({ ok: true });
        client.disconnect();
    });
});

describe('the window', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const at = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
    let root: Root, page: HTMLDivElement, picture: () => Promise<void>, sent: unknown[][], onPhone: boolean;
    const quiet = <T extends object>(): T => new Proxy({}, {
        get: (_had, name) => typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
    }) as T;
    const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await tick(); }); };
    /** A request's answers are off for its first half second on screen. */
    const rested = () => act(async () => { await new Promise((done) => setTimeout(done, REST_MS + 200)); });
    const drawn = async () => { for (let i = 0; i < 100 && !page.querySelector('[data-approval-option]'); i += 1) await settle(); };
    const button = (option: string) => page.querySelector<HTMLButtonElement>(`[data-approval] [data-approval-option="${option}"]`);

    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; window.localStorage.clear(); onPhone = false; sent = []; page = document.createElement('div'); document.body.appendChild(page); root = createRoot(page); });
    afterEach(() => { act(() => root.unmount()); page.remove(); phone.bridge = null; at('about:blank'); });

    /** The window on the agent's chat, or where `at` says. It draws what the host held when `picture()` was last called. */
    const open = async (where: 'chat' | 'notice' | 'chat and notice' | 'phone' = 'chat'): Promise<void> => {
        onPhone = where === 'phone';
        const row = { id: agent.id, name: 'atlas', provider: 'codex', workspaceId: 'ws_1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null } as AgentRow;
        const detail = (): AgentDetail => ({ agent: { id: agent.id, name: 'atlas', provider: 'codex', fidelity: 'declared', cwd: '/w' }, session: host.probe(agent.id), rows: [], turns: 0, cost: null, refusal: null }) as unknown as AgentDetail;
        const items = (): DeckItem[] => {
            const w = waiting();
            return where === 'chat' || w === null ? [] : [{ id: `approval:${agent.id}`, source: 'agent-question', agentId: agent.id, agentName: 'atlas', workspaceId: 'ws_1', title: w.question, request: w.request!, blocking: true, priority: 'normal', at: 1, answer: { kind: 'inline', options: w.options }, forwardedFrom: null }];
        };
        const estate = () => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }] as never, agents: [row], deckItems: items() });
        let shown = detail(), changed: () => void = () => {}, estateChanged: (s: ReturnType<typeof estate>) => void = () => {};
        picture = async () => { await act(async () => { shown = detail(); changed(); estateChanged(estate()); await tick(); }); await settle(); };
        const bridge = {
            snapshot: async () => estate(), subscribe: (tell: typeof estateChanged) => { estateChanged = tell; return () => {}; },
            agentDetail: async (id: string) => (id === agent.id ? shown : null),
            subscribeAgent: (id: string, tell: (next: AgentDetail) => void) => { if (id === agent.id) changed = () => tell(shown); return () => {}; },
            workspaces: quiet(), agents: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, features: { ...NO_FEATURES, act: () => new Promise(() => {}) },
            answerApproval: async (id: string, option: string, note?: string, request?: string | null) => { sent.push([option, request]); return host.answerApproval(id as never, option, note ?? '', request); },
        } as unknown as GenieBridge;
        if (onPhone) phone.bridge = bridge;
        at(onPhone ? 'http://desk.example/mobile#pin=123456' : where === 'notice' ? 'http://desk.example/#genie://dashboard' : `http://desk.example/#genie://agent/${agent.id}?tab=stream`);
        await act(async () => { root.render(onPhone ? <App /> : <App bridge={bridge} />); });
        // The chat is the agent's last opened, on the Dashboard too.
        if (where.startsWith('chat')) { await drawn(); await act(async () => { window.location.hash = '#genie://dashboard'; window.dispatchEvent(new Event('hashchange')); }); }
        // Its first read of the host, however long that takes here.
        await drawn();
        expect(page.querySelector('[data-approval-option]')).not.toBeNull();
        await rested();
    };

    for (const [how, press] of [
        ['its button', () => act(async () => { button('allow')!.click(); })],
        ['the A key', () => act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); })],
    ] as const) {
        it(`${how}: pressed twice before the next picture, it answers its own request, and the next one is asked`, async () => {
            const a = ask('npm test');
            await open();
            const before = { off: button('allow')!.disabled, cards: page.querySelectorAll('[data-approval]').length };
            await press();
            await settle();
            // CONTROL: the first press is an answer, and this says where it went when it is not.
            expect({ ...before, sent: sent.length, refusal: page.querySelector('[data-approval-refusal]')?.textContent ?? null }).toEqual({ off: false, cards: 1, sent: 1, refusal: null });
            expect(a.got).toEqual({ outcome: 'selected', optionId: 'allow' });
            const b = ask('npm publish');
            expect(page.querySelector('[data-approval-question]')?.textContent).toBe('npm test'); // CONTROL: the old card is still drawn
            await press();
            await settle();
            expect(b.got).toBeNull();
            expect(sent).toHaveLength(1);
            // The next picture has the new request. What is left of the last press does not answer it, and then it can be answered.
            await picture();
            expect(page.querySelector('[data-approval-question]')?.textContent).toBe('npm publish');
            expect(button('allow')?.disabled).toBe(true);
            await press();
            await settle();
            expect([sent.length, b.got]).toEqual([1, null]);
            await rested();
            expect(button('allow')?.disabled).toBe(false);
            await press();
            await settle();
            expect(b.got).toEqual({ outcome: 'selected', optionId: 'allow' });
        });
    }

    it('the buttons stay off and say it is going until the card goes', async () => {
        ask('npm test');
        await open();
        await act(async () => { button('allow')!.click(); });
        await settle();
        expect([sent.length, waiting(), page.querySelector('[data-approval-refusal]')]).toEqual([1, null, null]); // CONTROL: the host said yes
        expect([button('allow')?.disabled, button('deny')?.disabled]).toEqual([true, true]);
        expect(page.querySelector('[data-approval-sending]')).not.toBeNull();
        await act(async () => { button('allow')!.click(); });
        expect(sent).toHaveLength(1);
        await picture();
        expect(button('allow')).toBeNull();
    });

    it('answered with the A key, its notice is off too until it goes', async () => {
        ask('npm test');
        await open('chat and notice');
        const notice = () => page.querySelector('[data-approval-toast]');
        const off = () => notice()?.querySelector<HTMLButtonElement>('[data-approval-option="allow"]')?.disabled;
        expect(off()).toBe(false); // CONTROL
        await act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); });
        await settle();
        expect(sent).toHaveLength(1);
        expect(off()).toBe(true);
        expect(notice()!.querySelector('[data-approval-sending]')).not.toBeNull();
        await picture();
        expect(notice()).toBeNull();
    });

    it('refused in the chat, the notice of the request asked now says so', async () => {
        ask('npm test');
        await open('chat and notice');
        host.answerApproval(agent.id, 'deny', '', waiting()!.request);
        const b = ask('npm publish');
        await act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); });
        await settle();
        await picture();
        expect(b.got).toBeNull();
        expect(page.querySelector('[data-approval-toast] [data-approval-question]')?.textContent).toBe('npm publish');
        expect(page.querySelector('[data-approval-toast] [data-approval-refusal]')?.textContent).toContain('the agent now asks something else');
    });

    for (const [where, card] of [['chat', '[data-chat-approval]'], ['notice', '[data-approval-toast]']] as const) {
        it(`${where}: a note written for one request is not in the card of the next`, async () => {
            ask('npm test');
            await open(where);
            const note = () => page.querySelector<HTMLInputElement>(`${card} input[data-approval-note], ${card} [data-approval-note] input`);
            const opens = async () => { const o = page.querySelector<HTMLElement>(`${card} [data-approval-note-open]`); if (o) await act(async () => { o.click(); }); };
            await opens();
            await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(note(), 'only here'); note()!.dispatchEvent(new Event('input', { bubbles: true })); });
            expect(note()!.value).toBe('only here'); // CONTROL
            ask('npm publish');
            await picture();
            await opens();
            expect(note()!.value).toBe('');
        });
    }

    for (const [where, card] of [['chat', '[data-chat-approval]'], ['notice', '[data-approval-toast]'], ['phone', '[data-mobile-item]']] as const) {
        it(`${where}: a request that was answered elsewhere is not answered again, and the card of the one asked now says so`, async () => {
            ask('npm test');
            await open(where);
            const shown = () => page.querySelector(`${card} [data-approval-question]`)?.textContent;
            const allow = () => page.querySelector<HTMLButtonElement>(`${card} [data-approval-option="allow"]`);
            expect(shown()).toBe('npm test'); // CONTROL
            const first = waiting()!.request;
            expect(host.answerApproval(agent.id, 'deny', '', first)).toEqual({ ok: true });
            const b = ask('npm publish');
            const now = waiting()!.request;
            await act(async () => { allow()!.click(); });
            await settle();
            expect(sent).toEqual([['allow', first]]);
            expect(b.got).toBeNull();
            await picture();
            expect(shown()).toBe('npm publish');
            expect(page.querySelector(`${card} [data-approval-refusal]`)?.textContent).toBe('Not answered: the agent now asks something else: “npm publish”');
            // Said where it does not move the buttons: above them where the card lies on something, below them on the phone's page.
            const said = page.querySelector(`${card} [data-approval-refusal]`)!, actions = page.querySelector(`${card} [data-approval-actions]`)!;
            expect(Boolean(said.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(where !== 'phone');
            await rested();
            expect(allow()!.disabled).toBe(false);
            await act(async () => { allow()!.click(); });
            await settle();
            expect(sent.at(-1)).toEqual(['allow', now]);
            expect(b.got).toEqual({ outcome: 'selected', optionId: 'allow' });
        });
    }
});

describe('an answer on its way', () => {
    it('ends when the host says nothing for a minute, and with the yes of a host that gives requests no id', async () => {
        vi.useFakeTimers();
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        const root = createRoot(document.createElement('div'));
        try {
            let api!: ReturnType<typeof useApprovalAnswers>, say: (r: ApprovalAnswered) => void = () => {};
            const Probe = () => { api = useApprovalAnswers(() => new Promise((ok) => { say = ok; })); return null; };
            act(() => root.render(<Probe />));
            const off = (approval: ApprovalShown | null) => answeringFor(api.answering, 'a1', approval);
            const named = { question: 'npm test', request: 'req_a' };
            act(() => { void api.answer('a1', 'allow', '', named); });
            await act(async () => { await vi.advanceTimersByTimeAsync(59_000); });
            expect(off(named)).toBe('allow');
            await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
            expect(off(named)).toBeNull();
            // Said late, it is an answer all the same.
            await act(async () => { say({ ok: true }); });
            expect(off(named)).toBe('allow');
            act(() => { void api.answer('a1', 'allow', '', { question: 'npm test' }); });
            expect(off({ question: 'npm test' })).toBe('allow');
            await act(async () => { say({ ok: true }); });
            expect(off({ question: 'npm test' })).toBeNull();
        } finally { act(() => root.unmount()); vi.useRealTimers(); }
    });

    const A = { question: 'npm test', request: 'req_a' }, B = { question: 'npm test', request: 'req_b' };
    const flight = (approval: typeof A | null): ApprovalAnswering => ({ agentId: 'a1', key: approvalKey(approval), optionId: 'allow' });

    it('is for its own request, however alike the next one is, and for no other row of that agent', () => {
        const now = withAnswer([], flight(A));
        expect(answeringFor(now, 'a1', A)).toBe('allow');
        expect(answeringFor(now, 'a1', B)).toBeNull();
        expect(answeringFor(now, 'a1', deckApproval({ title: 'npm test', request: 'req_a' }))).toBe('allow');
        expect(answeringFor(now, 'a1', deckApproval({ title: 'Which one?' }))).toBeNull();
        // The answer to the next one does not make the last one live again.
        expect(answeringFor(withAnswer(now, flight(B)), 'a1', A)).toBe('allow');
    });

    it('CONTROL: from a host that gives requests no id, the agent says which', () => {
        expect(answeringFor(withAnswer([], flight(null)), 'a1', deckApproval({ title: 'npm test' }))).toBe('allow');
    });
});

describe('the source', () => {
    it('every caller names the request it shows', () => {
        const calls: string[] = [];
        for (const name of readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /[.]tsx?$/.test(f))) {
            const file = `src/${name.replaceAll(String.fromCharCode(92), '/')}`, text = readFileSync(file, 'utf8');
            for (const m of text.matchAll(/[.]answerApproval[(]/g)) {
                let depth = 1, end = m.index! + m[0].length;
                while (depth > 0) { const c = text[end++]; if (c === '(') depth += 1; else if (c === ')') depth -= 1; }
                calls.push(`${file}: ${text.slice(m.index! + m[0].length, end - 1)}`);
            }
        }
        // The session answers what it holds itself; the wire's two ends hand on what they were given.
        const own = ['src/core/session.ts: outcome.optionId', 'src/main/session-host.ts: optionId, note'];
        const named = /(request|args[[]3\] : null|by[(]3[)])( [?][?] null| : null)?$/;
        expect(calls.filter((c) => !own.includes(c) && !named.test(c))).toEqual([]);
        // The list is read, not empty: App (phone and desktop), the assistant's window, its tool and its host, the hosts' doors.
        expect([...new Set(calls.map((c) => c.split(':')[0]))].sort()).toEqual([
            'src/core/session.ts', 'src/main/doctor-run.ts', 'src/main/doctor.ts', 'src/main/host-alone-api.ts', 'src/main/host-api.ts', 'src/main/session-engine-server.ts',
            'src/main/session-host.ts', 'src/renderer/App.tsx', 'src/renderer/doctor-main.tsx', 'src/renderer/local-session.ts',
        ]);
    });
});
