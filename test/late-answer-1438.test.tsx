// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { App } from '../src/renderer/App.js';
import { REST_MS } from '../src/renderer/approval-hold.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type AgentDetail, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { HostButton, useHostSays } from '../src/renderer/components/HostButton.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { ShownComputerContext, useAlertFrom } from '../src/renderer/shown-computer.js';
import { useAgentFiles } from '../src/renderer/use-agent-files.js';
import { useApprovalAnswers } from '../src/renderer/use-approval-answers.js';

/**
 * A LATE ANSWER NEVER SHOWS AS ANOTHER COMPUTER'S (Tynn #1438). One window switches between this computer and another. What was
 * pressed on the first and answers after the switch changes nothing of the second: not its data, not its buttons, and a refusal
 * is said on the first's own item, once that one is shown again.
 */
registerAppIcons();
/** The computer the window shows. `null` in its place: the window's own. */
const shown = vi.hoisted(() => ({ other: null as unknown }));
vi.mock('../src/renderer/window-address.js', async (real) => ({
    ...(await real<typeof import('../src/renderer/window-address.js')>()),
    windowBridge: ({ local }: { local: unknown }) => shown.other ?? local,
}));

const AGENT = 'agent_atlas';
const row = { id: AGENT, name: 'atlas', provider: 'claude', workspaceId: 'ws_1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null } as unknown as AgentRow;
const detail = { agent: { id: AGENT, name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: null, rows: [], turns: 0, cost: null, refusal: null } as unknown as AgentDetail;
/** Two computers can hold items of one name. */
const NOTICE: DeckItem = { id: 'genie:ask:1', source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: null, title: 'Genie asks', blocking: false, priority: 'normal', at: 1, answer: { kind: 'inline', options: [{ id: 'yes', label: 'Do it', tone: 'ok' }] }, forwardedFrom: null };
const COUNCIL: DeckItem = { id: 'council_ui/1/start', source: 'agent-question', agentId: AGENT, agentName: 'atlas', workspaceId: null, title: 'npm test', blocking: true, priority: 'high', at: 1, answer: { kind: 'inline', options: [{ id: 'approve', label: 'Approve', tone: 'ok' }] }, forwardedFrom: null };

const quiet = <T extends object>(): T => new Proxy({}, {
    get: (_had, name) => typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;
const data = (version: string, seq: number): FeatureData => ({ ...EMPTY_FEATURES, version, seq });
interface Computer { readonly bridge: GenieBridge; now: FeatureData; push: (d: FeatureData) => Promise<void>; readonly asked: { readonly kind: string; readonly answer: (d: FeatureData | Error) => Promise<void> }[] }
function computer(version: string, items: DeckItem[]): Computer {
    let push: (d: FeatureData) => void = () => {};
    const it: Computer = {
        now: data(version, 1), asked: [], push: (d) => act(async () => { push(d); }),
        bridge: {
            snapshot: async (): Promise<GenieSnapshot> => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }] as never, agents: [row], deckItems: items }), subscribe: () => () => {},
            agentDetail: async () => detail, subscribeAgent: () => () => {}, workspaces: quiet(), agents: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES,
            answerApproval: () => new Promise(() => {}),
            features: {
                ...NO_FEATURES, snapshot: async () => it.now, subscribe: (l: typeof push) => { push = l; return () => {}; },
                act: (action: { kind: string }) => action.kind !== 'deck.answer' ? new Promise(() => {}) : new Promise((ok, no) => { it.asked.push({ kind: action.kind, answer: (d) => act(async () => { if (d instanceof Error) no(d); else ok(d); }) }); }),
            },
        } as unknown as GenieBridge,
    };
    return it;
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const at = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
let root: Root, page: HTMLDivElement;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; shown.other = null; page = document.createElement('div'); document.body.appendChild(page); root = createRoot(page); at('http://desk.example/#genie://dashboard'); });
afterEach(() => { act(() => root.unmount()); page.remove(); shown.other = null; at('about:blank'); });
const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const rested = async () => { await settle(); await act(async () => { await new Promise((done) => setTimeout(done, REST_MS + 200)); }); };

describe('the window, switched while the first computer has not answered', () => {
    let a: Computer, b: Computer;
    const open = async (items: DeckItem[]) => { a = computer('1.1.1', items); b = computer('2.2.2', items); await draw(null); };
    const draw = async (other: Computer | null) => { shown.other = other?.bridge ?? null; await act(async () => { root.render(<App bridge={a.bridge} />); }); await settle(); };
    const says = (words: string) => page.textContent!.includes(words);
    const button = (option: string) => page.querySelector<HTMLButtonElement>(`[data-notice-toast] [data-approval-option="${option}"], [data-approval-toast] [data-approval-option="${option}"]`);
    const press = (option: string) => act(async () => { button(option)!.click(); });

    it('CONTROL: an answer of the computer shown is what the window shows', async () => {
        await open([NOTICE]);
        expect(says('1.1.1')).toBe(true);
        await press('yes');
        await a.asked[0]!.answer(data('1.1.7', 5));
        expect(says('1.1.7')).toBe(true);
    });

    it('the second one’s data stays as it is, and what it pushes next is still taken', async () => {
        await open([NOTICE]);
        await press('yes');
        await draw(b);
        expect(says('2.2.2')).toBe(true);
        await a.asked[0]!.answer(data('1.1.7', 99));
        expect([says('2.2.2'), says('1.1.7')]).toEqual([true, false]);
        await b.push(data('2.2.3', 2));
        expect(says('2.2.3')).toBe(true);
    });

    it('back on the first one: its current data, whatever comes late', async () => {
        await open([NOTICE]);
        await press('yes');
        await draw(b);
        a.now = data('1.1.9', 9);
        await draw(null);
        expect(says('1.1.9')).toBe(true);
        await a.asked[0]!.answer(data('1.1.7', 5));
        expect([says('1.1.9'), says('1.1.7')]).toEqual([true, false]);
    });

    it('a notice of the same name there is not at work, and does not say why the first one refused; the first one does', async () => {
        await open([NOTICE]);
        await press('yes');
        await draw(b);
        expect(button('yes')!.disabled).toBe(false);
        await a.asked[0]!.answer(new Error('The disk is full.'));
        expect(says('The disk is full.')).toBe(false);
        await draw(null);
        expect(says('The disk is full.')).toBe(true);
        expect(button('yes')!.disabled).toBe(false);
    });

    it('an approval answered on the first is still asked on the second, and its refusal is the first one’s', async () => {
        await open([COUNCIL]);
        await rested();
        await press('approve');
        expect(button('approve')).toBeNull();
        await draw(b);
        expect(button('approve')).not.toBeNull();
        await a.asked[0]!.answer(new Error('The disk is full.'));
        expect(says('The disk is full.')).toBe(false);
        await draw(null);
        expect(button('approve')).not.toBeNull();
        expect(says('The disk is full.')).toBe(true);
    });
});

describe('what is said of a press', () => {
    const draw = (node: ReactNode) => act(async () => { root.render(node); });

    it('a button at work, or refused, on one computer is a free one on the other', async () => {
        let end: (r: { ok: false; reason: string }) => void = () => {};
        const One = ({ on }: { on: string }) => <ShownComputerContext.Provider value={on}><HostButton action="mcp.retry" run={() => new Promise((ok) => { end = ok; })}>Retry</HostButton></ShownComputerContext.Provider>;
        const it_ = () => document.querySelector<HTMLButtonElement>('[data-host-action="mcp.retry"]')!;
        await draw(<One on="desk" />);
        await act(async () => { it_().click(); });
        expect(it_().disabled).toBe(true);
        await draw(<One on="studio" />);
        expect(it_().disabled).toBe(false);
        await act(async () => { end({ ok: false, reason: 'The disk is full.' }); });
        expect(document.querySelector('[data-action-refused]')).toBeNull();
        await draw(<One on="desk" />);
        expect(document.querySelector('[data-action-refused]')?.textContent).toContain('The disk is full.');
    });

    it('another computer’s agents do not end a press: an agent that is not there was not deleted', async () => {
        const here = [{ id: 'a1' }], there = [{ id: 'z9' }];
        const One = ({ on, rows }: { on: string; rows: typeof here }) => { useHostSays({ rows }, undefined, on); return <ShownComputerContext.Provider value={on}><HostButton action="agent.delete" of="a1" run={() => new Promise(() => {})}>Delete</HostButton></ShownComputerContext.Provider>; };
        const busy = () => document.querySelector<HTMLButtonElement>('[data-host-action="agent.delete"]')!.disabled;
        await draw(<One on="desk" rows={here} />);
        await act(async () => { document.querySelector<HTMLButtonElement>('[data-host-action="agent.delete"]')!.click(); });
        await draw(<One on="studio" rows={there} />);
        // Back, and the list still the other's until this one's is read.
        await draw(<One on="desk" rows={there} />);
        expect(busy()).toBe(true);
        await draw(<One on="desk" rows={[]} />);
        expect(busy()).toBe(false);
    });

    it('an agent’s approval: neither its answer under way nor its refusal is the other computer’s', async () => {
        let api!: ReturnType<typeof useApprovalAnswers>, say: (r: { ok: false; reason: string }) => void = () => {};
        const Probe = ({ on }: { on: string }) => { api = useApprovalAnswers(() => new Promise((ok) => { say = ok; }), on); return null; };
        await draw(<Probe on="desk" />);
        await act(async () => { void api.answer(AGENT, 'approve', '', null); });
        expect(api.answering).toHaveLength(1);
        await draw(<Probe on="studio" />);
        expect(api.answering).toHaveLength(0);
        await act(async () => { say({ ok: false, reason: 'The disk is full.' }); });
        expect(api.refusal).toBeNull();
        await draw(<Probe on="desk" />);
        expect([api.answering.length, api.refusal?.reason]).toEqual([0, 'The disk is full.']);
    });

    it('a sync of agent files: its files and why it failed are the first one’s', async () => {
        const report = { workspacePath: '/w', source: 'you', at: 1, changed: [], failed: [] };
        const features = { ...EMPTY_FEATURES, integrations: { agentFiles: [report] } } as unknown as FeatureData;
        let end: (d: FeatureData | Error) => void = () => {};
        const host = { act: () => new Promise<FeatureData>((ok, no) => { end = (d) => { if (d instanceof Error) no(d); else ok(d); }; }) }, other = { act: host.act };
        let card!: NonNullable<ReturnType<typeof useAgentFiles>>;
        const Probe = ({ on }: { on: string }) => { const [kept, keep] = useState(features); card = useAgentFiles(on === 'desk' ? host : other, kept, keep, { id: 'ws_1', path: '/w' }, on)!; return null; };
        await draw(<Probe on="desk" />);
        await act(async () => { card.onSync(); });
        expect(card.syncing).toBe(true);
        await draw(<Probe on="studio" />);
        expect(card.syncing).toBe(false);
        await act(async () => { end({ ...features, integrations: { ...features.integrations, lastSync: { workspaceId: 'ws_1', results: [{ id: 'x', label: 'x', ok: true }] } } } as unknown as FeatureData); });
        expect(card.results).toBeNull();
        await draw(<Probe on="desk" />);
        await act(async () => { card.onSync(); });
        await draw(<Probe on="studio" />);
        await act(async () => { end(new Error('The disk is full.')); });
        expect(card.problem).toBeNull();
        await draw(<Probe on="desk" />);
        expect(card.problem).toBe('The disk is full.');
    });

    it('a toast that comes after the switch names the computer, and offers nothing that would be done on this one', async () => {
        const said: object[] = [], first: ((t: { title: string; body: string; action?: { label: string; run: () => void } }) => void)[] = [];
        const show = (t: object) => { said.push(t); };
        const Probe = ({ on }: { on: string }) => { first.push(useAlertFrom(show, on)); return null; };
        const toast = { title: 'The agent was not told', body: 'The disk is full.', action: { label: 'Retry', run: () => {} } };
        await draw(<Probe on="" />);
        first[0]!(toast);
        await draw(<Probe on="studio" />);
        first[0]!(toast);
        first.at(-1)!(toast);
        await draw(<Probe on="" />);
        first[1]!(toast);
        expect(said).toEqual([toast, { title: 'This computer: The agent was not told', body: 'The disk is full.' }, toast, { title: 'studio: The agent was not told', body: 'The disk is full.' }]);
    });
});

describe('one way to keep an answer', () => {
    it('the window has no setter of its data: only what useFeatures hands out, which takes the shown computer’s answers', () => {
        const app = readFileSync('src/renderer/App.tsx', 'utf8');
        expect(app).toMatch(/const \[features, keepFeatures\] = useFeatures\(resolvedBridge\);/);
        expect(app).not.toMatch(/\bsetFeatures\b/);
        const own = app.slice(app.indexOf('function useFeatures('), app.indexOf('function useChatDrafts('));
        expect(own).toContain('return [data, keep];');
        expect(app.replace(own, '')).not.toMatch(/newestSnapshot\(/);
    });
});
