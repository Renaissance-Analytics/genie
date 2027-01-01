// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { needsYouCount, noticeClass, type DeckItem } from '../src/core/deck.js';
import { EMPTY_NOTICES, noticeReducer, noticeView } from '../src/core/genie-notices.js';
import { hostsApprovalDeckItem } from '../src/core/hosts-approval.js';
import { waitingKind } from '../src/core/waiting.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { playAlertSound } from '../src/renderer/alert-sound.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import type { LocalProtocolState } from '../src/renderer/local-session.js';

/**
 * WHAT CAME DURING DO NOT DISTURB IS THERE WHEN IT GOES OFF (Tynn #1768; the owner, 2026-12-31: "approval requests need to appear
 * after coming out of DND just like FTQ does"), AND NOTHING POPS UP AFTER A RELOAD WHILE IT IS ON (Tynn #1715): the items can be
 * there before the settings, and what is not known yet is waited for. The real window, over a host that answers when it is told to.
 */
vi.mock('../src/renderer/alert-sound.js', async (real) => ({ ...(await real<object>()), playAlertSound: vi.fn() }));
registerAppIcons();
const AGENT = 'agent_atlas';
const row = { id: AGENT, name: 'atlas', provider: 'claude', workspaceId: 'ws_1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null } as unknown as AgentRow;
const asks = (n: number): DeckItem => ({
    id: `appr_${n}`, source: 'agent-question', agentId: AGENT, agentName: 'atlas', workspaceId: 'ws_1', title: `npm run step-${n}`, blocking: true, priority: 'high', at: n,
    answer: { kind: 'inline', options: [{ id: 'allow', label: 'Allow', tone: 'ok' }, { id: 'deny', label: 'Deny', tone: 'bad' }] }, forwardedFrom: null,
});
const HOSTS = hostsApprovalDeckItem({ added: ['shop.gen'], removed: [], manualBlock: '127.0.0.1 shop.gen', at: 9 });
const dnd = (on: boolean): FeatureData => ({ ...EMPTY_FEATURES, settings: { values: { do_not_disturb: on } } });
/** An agent of the same workspace; `broke`: why it does not run. */
const agentRow = (name: string, more: { broke?: string; done?: number } = {}): AgentRow => ({ ...row, id: `agent_${name}`, name, ...(more.broke ? { state: 'broken', reason: more.broke } : {}), ...(more.done ? { handoff: { text: 'the pictures are made', at: more.done } } : {}) }) as AgentRow;

const quiet = <T extends object>(over: object = {}): T => new Proxy(over, {
    get: (had, name) => name in had ? (had as Record<PropertyKey, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;
/** A host whose items are there at once, and whose settings are when `settings` or `refuse` says so. */
function hostWith(first: DeckItem[]) {
    let agents: readonly AgentRow[] = [row], failures: readonly { key: string }[] = [];
    const estate = (deckItems: DeckItem[]): GenieSnapshot => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }] as never, agents, deckItems });
    let push: (s: GenieSnapshot) => void = () => {}, tell: (d: FeatureData) => void = () => {};
    let yes: (d: FeatureData) => void = () => {}, no: (e: Error) => void = () => {};
    let link: LocalProtocolState = { phase: 'ready', reason: null, revision: 0 };
    const heard = new Set<() => void>();
    const actions = new Set<Parameters<NonNullable<GenieBridge['onAction']>>[0]>();
    /** The terminals that run, with what each has printed. */
    const terminals = new Map<string, string>();
    /** How the computer answers when it is asked about a terminal; absent, it says what is so. */
    let asked: (() => Promise<never>) | null = null;
    const is = (next: Partial<LocalProtocolState>) => { link = { ...link, ...next }; for (const l of [...heard]) l(); };
    const bridge = {
        localProtocol: { state: () => link, onState: (l: () => void) => { heard.add(l); return () => { heard.delete(l); }; }, retry: () => {} },
        snapshot: async () => estate(first), subscribe: (l: typeof push) => { push = l; return () => {}; },
        agentDetail: () => new Promise(() => {}), subscribeAgent: () => () => {}, workspaces: quiet(), agents: quiet(), files: NO_FILES, updates: NO_UPDATES,
        terminals: { ...NO_TERMINALS, list: async () => [...terminals].map(([id]) => ({ id, pid: 1, shell: 'bash' })), attach: async (_w: string | null, id: string) => (asked ? asked() : terminals.has(id) ? { id, pid: 1, shell: 'bash', scrollback: terminals.get(id)! } : null) },
        onAction: (l: Parameters<NonNullable<GenieBridge['onAction']>>[0]) => { actions.add(l); return () => { actions.delete(l); }; },
        accounts: async () => ({ providers: [], offers: [], signInFailures: failures }),
        features: { ...NO_FEATURES, snapshot: () => new Promise<FeatureData>((a, b) => { yes = a; no = b; }), subscribe: (l: typeof tell) => { tell = l; return () => {}; }, act: () => new Promise(() => {}) },
    } as unknown as GenieBridge;
    return {
        bridge, terminals,
        terminalAsks: (terminalId: string, agentName: string, forPerson = false) => act(async () => { for (const l of [...actions]) l({ agentId: null, kind: 'terminal-needs-you', workspaceId: 'ws_1', terminalId, agentName, forPerson }); }),
        /** What main sends the window, as it is. */
        told: (action: object) => act(async () => { for (const l of [...actions]) l({ agentId: null, kind: '', ...action }); }),
        silent: (how: () => Promise<never>) => { asked = how; },
        failed: (next: readonly { key: string }[]) => { failures = next; },
        agents: (next: readonly AgentRow[], items: DeckItem[] = []) => act(async () => { agents = next; push(estate(items)); }),
        items: (next: DeckItem[]) => act(async () => { push(estate(next)); }),
        settings: (d: FeatureData) => act(async () => { yes(d); }),
        refuse: () => act(async () => { no(new Error('the settings cannot be read')); }),
        /** The line drops with every call still open on it, and is made again. */
        drops: () => act(async () => { is({ phase: 'starting' }); no(new Error('the line closed')); }),
        back: () => act(async () => { is({ phase: 'ready', revision: link.revision + 1 }); }),
        /** The line could not be made, and the window gave up on it. */
        fails: () => act(async () => { is({ phase: 'failed', reason: 'Genie did not answer' }); no(new Error('Genie did not answer')); }),
        turned: (on: boolean, more: object = {}) => act(async () => { tell({ ...dnd(on), ...more } as FeatureData); }),
    };
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, page: HTMLDivElement;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; vi.mocked(playAlertSound).mockClear(); window.location.hash = '#genie://dashboard'; page = document.createElement('div'); document.body.append(page); root = createRoot(page); });
afterEach(() => { act(() => { root.unmount(); }); page.remove(); window.location.hash = ''; vi.restoreAllMocks(); });
const open = async (host: { bridge: GenieBridge }) => { await act(async () => { root.render(<App bridge={host.bridge} />); }); await act(async () => { await new Promise((r) => { setTimeout(r, 10); }); }); };
/** What stands in the left column: approvals drawn and behind "+N more", then Genie's own notices drawn. */
const column = () => ({
    approvals: Number(page.querySelector('[data-approval-toasts]')?.getAttribute('data-total') ?? 0),
    drawn: [...page.querySelectorAll('[data-approval-toast]')].map((e) => e.getAttribute('data-approval-toast')),
    notices: page.querySelector('[data-notice-toasts]')?.textContent?.includes('shop.gen') ?? false,
});
const NOTHING = { approvals: 0, drawn: [], notices: false };

describe('a window that is loaded while Do Not Disturb is on', () => {
    it('the items before the settings: nothing pops, neither before the settings are there nor after; it is still found on the agent’s row', async () => {
        const host = hostWith([asks(1), HOSTS]);
        await open(host);
        expect(column()).toEqual(NOTHING);
        expect(page.querySelector('[data-waiting-badge="approval"]')).not.toBeNull();
        await host.settings(dnd(true));
        expect(column()).toEqual(NOTHING);
        expect(page.querySelector('[data-waiting-badge="approval"]')).not.toBeNull();
    });

    it('the settings before the items: nothing pops', async () => {
        const host = hostWith([]);
        await open(host);
        await host.settings(dnd(true));
        await host.items([asks(1), HOSTS]);
        expect(column()).toEqual(NOTHING);
    });

    it('turned off later: what came before the reload and what came since is there, less what is over', async () => {
        const host = hostWith([asks(1), asks(2), HOSTS]);
        await open(host);
        await host.settings(dnd(true));
        await host.items([asks(2), asks(3), HOSTS]);
        expect(column()).toEqual(NOTHING);
        await host.turned(false);
        expect(column()).toEqual({ approvals: 2, drawn: ['appr_2'], notices: true });
        // On again: what stands stays, what comes now waits, and is there when it goes off again.
        await host.turned(true);
        await host.items([asks(2), asks(3), asks(4), HOSTS]);
        expect(column().approvals).toBe(2);
        await host.turned(false);
        expect(column().approvals).toBe(3);
    });

    it('the line drops before the settings came: they are waited for, and asked for again', async () => {
        const host = hostWith([asks(1), HOSTS]);
        await open(host);
        await host.drops();
        expect(column()).toEqual(NOTHING);
        await host.back();
        expect(column()).toEqual(NOTHING);
        await host.settings(dnd(true));
        expect(column()).toEqual(NOTHING);
        await host.turned(false);
        expect(column()).toEqual({ approvals: 1, drawn: ['appr_1'], notices: true });
    });

    it('the window goes to another computer: nothing pops before that one’s settings are there', async () => {
        const here = hostWith([]), there = hostWith([asks(1), HOSTS]);
        await open(here);
        await here.settings(dnd(false));
        await open(there);
        expect(column()).toEqual(NOTHING);
        await there.settings(dnd(true));
        expect(column()).toEqual(NOTHING);
        await there.turned(false);
        expect(column()).toEqual({ approvals: 1, drawn: ['appr_1'], notices: true });
    });

    it('the window has no computer for a while, and is given it again: nothing pops', async () => {
        const before = hostWith([asks(1), HOSTS]), again = hostWith([asks(1), HOSTS]);
        await open(before);
        await before.settings(dnd(true));
        await act(async () => { root.render(<App />); });
        expect(column()).toEqual(NOTHING);
        await open(again);
        expect(column()).toEqual(NOTHING);
        await again.settings(dnd(true));
        expect(column()).toEqual(NOTHING);
    });

    it('the line failed and is made again with Retry: what comes before the settings waits for them', async () => {
        const host = hostWith([]);
        await open(host);
        await host.fails();
        await host.back();
        await host.items([asks(1), HOSTS]);
        expect(column()).toEqual(NOTHING);
        await host.settings(dnd(true));
        expect(column()).toEqual(NOTHING);
        await host.turned(false);
        expect(column()).toEqual({ approvals: 1, drawn: ['appr_1'], notices: true });
    });
});

/** The small notices that stand, and how often something was heard. */
const small = () => [...page.querySelectorAll('[data-alert-toast]')].map((e) => e.textContent ?? '');
const heard = () => vi.mocked(playAlertSound).mock.calls.filter(([sound]) => sound !== null).length;

describe('a small notice pops up no more than a card does', () => {
    const question: DeckItem = { ...asks(7), id: 'q_7', title: 'Which pictures?', answer: { kind: 'form', fields: 1 } };
    beforeEach(() => { vi.spyOn(document, 'hasFocus').mockReturnValue(true); });

    it('on: an agent asks, and nothing of it pops; it is on the agent’s row. CONTROL: off, it is said', async () => {
        const host = hostWith([]);
        await open(host);
        await host.settings(dnd(true));
        await host.items([question, asks(1)]);
        expect(small()).toEqual([]);
        expect(page.querySelectorAll('[data-waiting-badge]').length).toBeGreaterThan(0);
        await host.turned(false);
        await host.items([question, asks(1), { ...question, id: 'q_8', title: 'Which words?' }]);
        expect(small().join()).toContain('Which words?');
    });

    it('a terminal that needs the person waits too, and is said when Do Not Disturb goes off if it still does', async () => {
        const host = hostWith([]);
        await open(host);
        await host.settings(dnd(true));
        const ASKS = 'Publishing…' + String.fromCharCode(10) + 'Enter one-time password: ';
        for (const [id, name, forPerson] of [['t_waits', 'atlas', false], ['t_answered', 'birch', false], ['t_closed', 'cedar', true], ['t_login', 'elm', true]] as const) {
            host.terminals.set(id, ASKS);
            await host.terminalAsks(id, name, forPerson);
        }
        expect(small()).toEqual([]);
        // One was answered and goes on, one is closed, and one that was opened for the person prints nothing that asks.
        host.terminals.set('t_answered', ASKS + '123456' + String.fromCharCode(10) + 'x'.repeat(500)); host.terminals.delete('t_closed'); host.terminals.set('t_login', 'Open this page to sign in.');
        await host.turned(false);
        await act(async () => { await new Promise((r) => { setTimeout(r, 10); }); });
        expect(small().map((t) => /([a-z]+) needs you in a terminal/.exec(t)?.[1]).sort()).toEqual(['atlas', 'elm']);
        // CONTROL: off, it is said at once.
        await host.terminalAsks('t_waits', 'fir');
        expect(small().join()).toContain('fir needs you in a terminal');
    });

    it('not while the settings are waited for, seen or heard; they say that it is off, and it is said and heard then', async () => {
        const host = hostWith([]);
        await open(host);
        await host.items([question, asks(1)]);
        // One is settled before it is known, and there is nothing to say of it.
        await host.items([question]);
        expect(small()).toEqual([]);
        expect(heard()).toBe(0);
        await host.settings(dnd(false));
        expect(small()).toHaveLength(1);
        expect(small()[0]).toContain('Which pictures?');
        expect(heard()).toBe(1);
    });

    it('not while the settings are waited for; they say that it is on, and it is neither said nor heard', async () => {
        const host = hostWith([]);
        await open(host);
        await host.items([question]);
        await host.settings(dnd(true));
        expect(small()).toEqual([]);
        expect(heard()).toBe(0);
    });

    it('a terminal the computer does not answer about is said: it is not hidden on a guess', async () => {
        const host = hostWith([]);
        await open(host);
        await host.settings(dnd(true));
        await host.terminalAsks('t_1', 'atlas');
        host.silent(async () => { throw new Error('the line closed'); });
        await host.turned(false);
        await act(async () => { await new Promise((r) => { setTimeout(r, 10); }); });
        expect(small().join()).toContain('atlas needs you in a terminal');
    });

    it('nor is one it never answers about', async () => {
        const host = hostWith([]);
        await open(host);
        await host.settings(dnd(true));
        await host.terminalAsks('t_1', 'atlas');
        host.silent(() => new Promise(() => {}));
        await host.turned(false);
        await vi.waitFor(async () => { await act(async () => { await new Promise((r) => { setTimeout(r, 50); }); }); expect(small().join()).toContain('atlas needs you in a terminal'); }, 8_000);
    }, 12_000);
});

describe('a request that ran out of time waits for nothing', () => {
    const over: DeckItem = { ...asks(1), id: 'apprx_1', title: 'npm run step-1: expired, no answer in 30 min', blocking: false, answer: { kind: 'inline', options: [{ id: 'dismiss', label: 'Dismiss', tone: 'ok' }] } };

    it('it ran out during Do Not Disturb: it is no card when that goes off, and counts for none; it is on the agent’s row', async () => {
        const host = hostWith([]);
        await open(host);
        await host.settings(dnd(true));
        await host.items([asks(1), asks(2)]);
        await host.items([over, asks(2)]);
        await host.turned(false);
        expect(column()).toEqual({ approvals: 1, drawn: ['appr_2'], notices: false });
        await host.items([over]);
        expect(column()).toEqual(NOTHING);
        // Nor is it one on its row: nothing waits for an answer.
        expect([...page.querySelectorAll('[data-waiting-badge]')].map((e) => e.getAttribute('data-waiting-badge'))).toEqual(['stale']);
    });

    it('its agent has no row: it is there to be read and dismissed, for as long as the person takes, and needs nobody', () => {
        const nobody = new Set<string>();
        const state = noticeReducer(EMPTY_NOTICES, { kind: 'items', items: [over], onBoard: nobody, dnd: false });
        const view = noticeView(state, [over], nobody);
        expect([view.shown.map((i) => i.id), view.timed]).toEqual([['apprx_1'], []]);
        expect([noticeClass(over), needsYouCount([over]), waitingKind(over)]).toEqual(['info', 0, 'stale']);
        // CONTROL: one that waits.
        expect([noticeClass(asks(1)), needsYouCount([asks(1)]), waitingKind(asks(1))]).toEqual(['action', 1, 'approval']);
    });
});

describe('an approval is never lost to a guess', () => {
    it('Do Not Disturb is off: it is there as soon as the settings are', async () => {
        const host = hostWith([asks(1), HOSTS]);
        await open(host);
        await host.settings(dnd(false));
        expect(column()).toEqual({ approvals: 1, drawn: ['appr_1'], notices: true });
    });

    it('the settings cannot be read: it is there', async () => {
        const host = hostWith([asks(1), HOSTS]);
        await open(host);
        await host.refuse();
        expect(column()).toEqual({ approvals: 1, drawn: ['appr_1'], notices: true });
    });
});

describe('what still needs the person comes up once when Do Not Disturb ends', () => {
    let front: boolean, outside: string[];
    beforeEach(() => {
        front = true; outside = [];
        vi.spyOn(document, 'hasFocus').mockImplementation(() => front);
        vi.stubGlobal('Notification', class { static permission = 'granted'; constructor(title: string, o: { body: string }) { outside.push(`${title} | ${o.body}`); } close(): void {} });
    });
    afterEach(() => { vi.unstubAllGlobals(); });
    const CEDAR = agentRow('cedar', { broke: 'its folder is gone' });
    /** A host with Do Not Disturb on, where `cedar` was broken before. */
    const during = async () => {
        const host = hostWith([]);
        await open(host);
        await host.settings(dnd(false));
        await host.agents([agentRow('atlas'), agentRow('birch'), agentRow('elm'), CEDAR]);
        for (const x of page.querySelectorAll<HTMLButtonElement>('[data-alert-toast-dismiss]')) await act(async () => { x.click(); });
        vi.mocked(playAlertSound).mockClear();
        await host.turned(true);
        return host;
    };

    it('an agent that broke: silent while it is on, then its notice, which stays; one that finished stays quiet', async () => {
        const host = await during();
        await host.agents([agentRow('atlas', { broke: 'Codex is not installed' }), agentRow('birch', { done: 5 }), agentRow('elm'), CEDAR]);
        expect([small(), outside, heard()]).toEqual([[], [], 0]);
        const timers = vi.spyOn(globalThis, 'setTimeout');
        await host.turned(false);
        // Nobody may be there yet when it ends by its schedule: it is not taken away after a while.
        expect(timers.mock.calls.filter(([, ms]) => ms === 8_000 || ms === 60_000)).toEqual([]);
        expect(small()).toHaveLength(1);
        expect(small()[0]).toContain('atlas@orbit-api');
        expect(small()[0]).toContain('Codex is not installed');
        // Once: on and off again says nothing new, and it goes when the agent runs again.
        await host.turned(true); await host.turned(false);
        expect(small()).toHaveLength(1);
        await host.agents([agentRow('atlas'), agentRow('birch', { done: 5 }), agentRow('elm'), CEDAR]);
        expect(small()).toEqual([]);
    });

    it('several that broke are one line, without the one that runs again, and it goes when none is broken', async () => {
        const host = await during();
        const broke = (...names: string[]) => [...['atlas', 'birch', 'elm'].map((n) => agentRow(n, names.includes(n) ? { broke: 'the connection closed' } : {})), CEDAR];
        await host.agents(broke('atlas')); await host.agents(broke('atlas', 'birch', 'elm')); await host.agents(broke('atlas', 'elm'));
        await host.turned(false);
        expect(small()).toHaveLength(1);
        expect(small()[0]).toContain('2 agents broke');
        expect(small()[0]).toContain('atlas@orbit-api, elm@orbit-api');
        expect(small()[0]).not.toContain('birch');
        await host.agents(broke('elm'));
        expect(small()).toHaveLength(1);
        await host.agents(broke());
        expect(small()).toEqual([]);
    });

    it('a rate limit and an account: nothing pops, in the window or from the system. CONTROL: off, the system says it', async () => {
        const host = await during();
        front = false;
        const limit = { kind: 'limit-alert', title: 'Claude: 5 hours 80% used', body: 'Resets at 15:00.' };
        await host.told(limit);
        await host.told({ kind: 'account-notice', title: 'Accounts', body: 'Account 2 is signed in.' });
        expect([small(), outside]).toEqual([[], []]);
        await host.turned(false);
        // The limit has its card, and a sign-in that worked asks for nothing.
        expect([small(), outside]).toEqual([[], []]);
        await host.told(limit);
        expect(outside.join()).toContain('80% used');
    });

    it('a sign-in that failed is said at the end while it still has; a switch that did not happen, unless it did after all', async () => {
        const host = await during();
        const notice = (about: string, body: string) => ({ kind: 'account-notice', title: 'Accounts', body, about, retry: { kind: 'sign-in', id: about } });
        host.failed([{ key: 'b' }]);
        await host.told(notice('a', 'Account 1 could not be signed in.'));
        await host.told(notice('b', 'Account 2 could not be signed in.'));
        await host.told({ kind: 'accounts-changed' });
        const outcome = (provider: string, kind: string) => ({ kind: 'account-switch', outcome: { kind, provider, accountId: 'x', label: `the ${provider} one`, fromAccountId: 'y', fromLabel: 'z' } });
        await host.told(outcome('claude', 'unchanged')); await host.told(outcome('codex', 'unchanged')); await host.told(outcome('codex', 'switched'));
        expect([small(), outside]).toEqual([[], []]);
        await host.turned(false);
        await act(async () => { await new Promise((r) => { setTimeout(r, 10); }); });
        expect(small().map((t) => /Account [0-9]|the [a-z]+ one/.exec(t)?.[0]).sort()).toEqual(['Account 2', 'the claude one']);
    });

    it('a tool that is not safe is said at the end, if it still is not', async () => {
        const host = await during();
        const tool = (name: string, tone: string) => ({ tool: name, installed: '1.0', latest: '1.1', tone, source: null, advisory: `${name} 1.0 is not safe` });
        const tools = (...of: object[]) => ({ toolchain: { tools: of, checkedAt: 1 } });
        await host.turned(true, tools(tool('node', 'security-update'), tool('git', 'security-update')));
        expect([small(), heard()]).toEqual([[], 0]);
        await host.turned(true, tools(tool('node', 'security-update'), tool('git', 'ok')));
        await host.turned(false, tools(tool('node', 'security-update'), tool('git', 'ok')));
        expect(small()).toHaveLength(1);
        expect(small()[0]).toContain('node 1.0 is not safe');
    });

    it('the window is not in front: the system says it once, for all of it, and the window has each', async () => {
        const host = await during();
        front = false;
        await host.agents([agentRow('atlas', { broke: 'Codex is not installed' }), agentRow('birch'), agentRow('elm'), CEDAR], [asks(1), asks(2), HOSTS]);
        expect(outside).toEqual([]);
        await host.turned(false);
        expect(outside).toHaveLength(1);
        expect(outside[0]).toContain('4 things need you');
        expect(column().approvals).toBe(2);
        expect(small()).toHaveLength(1);
        // Nothing came since: nothing is said again.
        await host.turned(true); await host.turned(false);
        expect(outside).toHaveLength(1);
    });

    it('the system counts what has a card: no mail and no to-do, which are on their rows; and names an agent once', async () => {
        const host = await during();
        front = false;
        const mail: DeckItem = { ...asks(3), id: 'dm_3', source: 'unread-dm', title: 'atlas: ping', blocking: false, priority: 'low' };
        const todo: DeckItem = { ...asks(4), id: 'todo_4', source: 'user-list', title: 'Look at the pictures', blocking: false, priority: 'normal' };
        // Of an agent with a row, and of one without.
        const strangers = [mail, todo].map((i): DeckItem => ({ ...i, id: `${i.id}_b`, agentId: 'agent_gone', agentName: 'gone' }));
        // Forwarded from another computer, it is answered there: no card here.
        const elsewhere: DeckItem = { ...asks(6), forwardedFrom: 'studio' };
        await host.items([mail, todo, elsewhere, ...strangers]);
        await host.turned(false);
        expect(outside).toEqual([]);
        await host.turned(true);
        await host.items([mail, todo, ...strangers, asks(1), asks(2), { ...asks(5), agentId: 'agent_birch', agentName: 'birch', title: 'birch: npm run step-5' }]);
        await host.turned(false);
        expect(outside).toEqual(['3 things need you | atlas: npm run step-1, npm run step-2\nbirch: npm run step-5']);
    });

    it('on again while a terminal is asked about: the cards of that moment are said at the next end, once', async () => {
        const host = await during();
        front = false;
        let answer = (): void => {};
        host.silent(() => new Promise((_done, no) => { answer = () => { no(new Error('the line closed')); }; }));
        await host.terminalAsks('t_1', 'elm');
        await host.items([asks(1)]);
        await host.turned(false);
        await host.turned(true);
        await act(async () => { answer(); });
        expect(outside).toEqual([]);
        await host.turned(false);
        await act(async () => { answer(); });
        expect(outside).toHaveLength(1);
        expect(outside[0]).toContain('2 things need you');
        expect(outside[0]).toContain('npm run step-1');
    });

    it('Genie’s alerts stay in view while the list of cards is opened over them', async () => {
        const host = await during();
        await host.agents([agentRow('atlas', { broke: 'Codex is not installed' }), agentRow('birch'), agentRow('elm'), CEDAR], [asks(1), asks(2)]);
        await host.turned(false);
        // The newest holds on to the top of what is seen of the column, whatever that is scrolled to, and the column is higher by as much, so that
        // it covers no card (Tynn #1744). What the page measures is in one-open-card-1744.
        const column = page.querySelector<HTMLElement>('[data-toast-column]')!, alert = page.querySelector<HTMLElement>('[data-alert-toasts] [data-toast-fold]')!;
        expect([alert.hasAttribute('data-toast-holds'), column.hasAttribute('data-toast-half')]).toEqual([true, true]);
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) { return { top: 0, bottom: 0, height: this === column.parentElement ? 900 : this.hasAttribute('data-toast-holds') ? 64 : 0 } as DOMRect; });
        await host.items([asks(1), asks(2), asks(3)]);
        expect([column.hasAttribute('data-alert-held'), column.style.getPropertyValue('--toast-alert')]).toEqual([true, '72px']);
    });

    it('beside another window of the same computer it asks whose notice the system shows, and keeps quiet when it is the other’s', async () => {
        const asked: [string, boolean][] = [];
        for (const yes of [true, false]) {
            outside = []; front = true;
            const host = await during();
            Object.assign(host.bridge, { oneNotice: async (at: string, inFront: boolean) => { asked.push([at, inFront]); return yes; } });
            front = false;
            await host.items([asks(1)]);
            await host.turned(false);
            expect(outside).toHaveLength(yes ? 1 : 0);
            expect(column().approvals).toBe(1);
            act(() => { root.unmount(); }); root = createRoot(page);
        }
        // In front it says so too: then no other window has the system say it.
        front = true; outside = [];
        const host = await during();
        Object.assign(host.bridge, { oneNotice: async (at: string, inFront: boolean) => { asked.push([at, inFront]); return true; } });
        await host.items([asks(1)]);
        await host.turned(false);
        expect(asked).toEqual([['', false], ['', false], ['', true]]);
        expect(outside).toEqual([]);
    });

    it('it asks at the end itself, with the time it has shown that computer, and with nothing to say too: another one is not to say then what is old', async () => {
        const began = Date.now(), host = await during(), shown = Date.now();
        const asked: number[] = [];
        Object.assign(host.bridge, { oneNotice: async (_at: string, _inFront: boolean, since: number) => { asked.push(since); return true; } });
        front = false;
        await host.turned(false);
        expect(asked).toHaveLength(1);
        expect(asked[0]).toBeGreaterThanOrEqual(began);
        expect(asked[0]).toBeLessThanOrEqual(shown);
        expect(outside).toEqual([]);
        // A terminal still has to be asked about: this one has said already that it is here.
        await host.turned(true);
        let answer = (): void => {};
        host.silent(() => new Promise((_done, no) => { answer = () => { no(new Error('the line closed')); }; }));
        await host.terminalAsks('t_1', 'elm');
        await host.turned(false);
        expect(asked).toEqual([asked[0], asked[0]]);
        expect(outside).toEqual([]);
        await act(async () => { answer(); });
        expect(outside).toHaveLength(1);
    });

    it('it says nothing when the window is in front, when nothing came, or for a question, whose window comes to the front by itself', async () => {
        const host = await during();
        await host.items([asks(1)]);
        await host.turned(false);
        expect(outside).toEqual([]);
        front = false;
        await host.turned(true);
        const question: DeckItem = { ...asks(7), id: 'q_7', title: 'Which pictures?', answer: { kind: 'form', fields: 1 } };
        // The second one's agent has no row here: it is a question all the same.
        await host.items([asks(1), question, { ...question, id: 'q_8', agentId: 'agent_gone', agentName: 'gone' }]);
        await host.turned(false);
        expect(outside).toEqual([]);
    });

    it('what came before the page was loaded again is counted too', async () => {
        const host = hostWith([asks(1), asks(2)]);
        front = false;
        await open(host);
        await host.settings(dnd(true));
        await host.turned(false);
        expect(outside).toHaveLength(1);
        expect(outside[0]).toContain('2 things need you');
    });
});
