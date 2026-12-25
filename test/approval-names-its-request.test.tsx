// @vitest-environment happy-dom
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriverFactory } from '../src/core/session.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type AgentDetail, type GenieBridge } from '../src/renderer/bridge.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * AN APPROVAL ANSWERS THE REQUEST IT WAS SHOWN FOR (Tynn #1332), and the buttons stay off until the card goes. A real host
 * with a provider that asks twice, and the real window over it, whose next picture comes only when the test lets it.
 */
registerAppIcons();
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
    });
});

describe('the window', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const at = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
    let root: Root, page: HTMLDivElement, picture: () => Promise<void>, sent: unknown[][];
    const quiet = <T extends object>(): T => new Proxy({}, {
        get: (_had, name) => typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
    }) as T;
    const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await tick(); }); };
    const button = (option: string) => page.querySelector<HTMLButtonElement>(`[data-approval] [data-approval-option="${option}"]`);

    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; sent = []; page = document.createElement('div'); document.body.appendChild(page); root = createRoot(page); });
    afterEach(() => { act(() => root.unmount()); page.remove(); at('about:blank'); });

    /** The window on the agent's chat. It draws what the host held when `picture()` was last called. */
    const open = async (): Promise<void> => {
        const row = { id: agent.id, name: 'atlas', provider: 'codex', workspaceId: 'ws_1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null } as AgentRow;
        const detail = (): AgentDetail => ({ agent: { id: agent.id, name: 'atlas', provider: 'codex', fidelity: 'declared', cwd: '/w' }, session: host.probe(agent.id), rows: [], turns: 0, cost: null, refusal: null }) as unknown as AgentDetail;
        let shown = detail(), changed: () => void = () => {};
        picture = async () => { await act(async () => { shown = detail(); changed(); await tick(); }); await settle(); };
        const bridge = {
            snapshot: async () => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }] as never, agents: [row] }), subscribe: () => () => {},
            agentDetail: async () => shown, subscribeAgent: (_id: string, tell: (next: AgentDetail) => void) => { changed = () => tell(shown); return () => {}; },
            workspaces: quiet(), agents: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, features: { ...NO_FEATURES, act: () => new Promise(() => {}) },
            answerApproval: async (id: string, option: string, note?: string, request?: string | null) => { sent.push([option, request]); return host.answerApproval(id as never, option, note ?? '', request); },
        } as unknown as GenieBridge;
        at(`http://desk.example/#genie://dashboard?chat=${agent.id}`);
        await act(async () => { root.render(<App bridge={bridge} />); });
        await settle();
    };

    for (const [how, press] of [
        ['its button', () => act(async () => { button('allow')?.click(); })],
        ['the A key', () => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); })],
    ] as const) {
        it(`${how}: pressed twice before the next picture, it answers its own request, and the next one is asked`, async () => {
            const a = ask('npm test');
            await open();
            await press();
            await settle();
            expect(a.got).toEqual({ outcome: 'selected', optionId: 'allow' }); // CONTROL: the first press is an answer
            const b = ask('npm publish');
            expect(page.querySelector('[data-approval-question]')?.textContent).toBe('npm test'); // CONTROL: the old card is still drawn
            await press();
            await settle();
            expect(b.got).toBeNull();
            // The next picture has the new request, and it can be answered.
            await picture();
            expect(page.querySelector('[data-approval-question]')?.textContent).toBe('npm publish');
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
        expect([button('allow')?.disabled, button('deny')?.disabled]).toEqual([true, true]);
        expect(page.querySelector('[data-approval-sending]')).not.toBeNull();
        await act(async () => { button('allow')!.click(); });
        expect(sent).toHaveLength(1);
        await picture();
        expect(button('allow')).toBeNull();
    });
});
