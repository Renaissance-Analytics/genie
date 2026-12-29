// @vitest-environment happy-dom
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import type { AccountsSnapshot } from '../src/core/accounts-view.js';
import { headerActions, statePill } from '../src/core/agent-view.js';
import { chatContext, chatMessages } from '../src/core/chat-view.js';
import { statusOf, type AgentRow } from '../src/core/dashboard-view.js';
import { agentRecord, mintAgentId, type AgentId } from '../src/core/identity.js';
import type { LiveSession } from '../src/core/roster.js';
import type { DriverEvents } from '../src/core/session.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';
import type { ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { Shell, type ShellProps } from '../src/renderer/Shell.js';

/**
 * Tynn #1452: an agent whose API key Anthropic refused. There is nothing to log in to: it needs another key, and only the owner of the
 * host can put one in. Everybody else is told why it stands still. No key here is real.
 */
const WORDS = 'Anthropic refused the API key of Work key.';
const account = (method: 'key' | 'subscription'): AccountRecord => ({ id: 'account_1', provider: 'claude', legacy: false, labelEdited: true, label: 'Work key', home: '/h', configDir: '/g/a', method, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-28T00:00:00.000Z' });

describe('what the host says of it (Tynn #1452)', () => {
    let dir: string, host: SessionHost, events: DriverEvents, on: AccountRecord;
    const driverFor: DriverFor = () => (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } }; };
    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'genie-1452-refused-'));
        host = new SessionHost({ userData: dir, driverFor, processTree: { snapshot: () => [], killTree: (p) => ({ killed: p.length, refused: false }) }, activeAccount: () => on, accountKey: async () => ({ ok: true, key: () => 'made-up-key-one-1452' }) });
    });
    afterEach(async () => { host.stopAll(); await host.settled(); rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
    const started = async (method: 'key' | 'subscription'): Promise<AgentId> => {
        on = account(method); events = {};
        const agent = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'atlas' });
        host.start(agent, dir);
        await vi.waitFor(() => expect(events.onTurnEnd).toBeTypeOf('function'), { timeout: 10_000 });
        return agent.id;
    };
    const refused = async (method: 'key' | 'subscription'): Promise<AgentId> => {
        const id = await started(method);
        host.prompt(id, 'go', 'you');
        events.onTurnEnd?.({ stopReason: null, isError: true, raw: 'stop_sequence', failure: { kind: 'auth', reason: 'authentication_failed' } } as never);
        await vi.waitFor(() => expect(host.signedOutAgents('claude')).toEqual([id]));
        return id;
    };
    const notices = (id: AgentId) => host.ledgerFor(id).flatMap((r) => (r.event.kind === 'notice' ? [r.event.message] : [])).join('\n');

    it('its key was refused, not signed out: nobody is offered a login, and the agent still comes back once there is another key', async () => {
        const id = await refused('key');
        expect(host.probe(id)).toMatchObject({ signedOut: false, keyRefused: { id: 'account_1', label: 'Work key' } });
        expect(host.signedOutProviders()).toEqual([]);
        expect(host.signedOutByProvider()).toEqual({ claude: [id] });
        expect(notices(id)).toMatch(/refused the API key of Work key.*Replace key/s);
        expect(notices(id)).not.toMatch(/log in/i);
    });
    it('CONTROL: on an account with a sign-in it is signed out, as before', async () => {
        const id = await refused('subscription');
        expect(host.probe(id)).toMatchObject({ signedOut: true });
        expect(host.probe(id)?.keyRefused).toBeUndefined();
        expect(host.signedOutProviders()).toEqual(['claude']);
        expect(host.signedOutByProvider()).toEqual({ claude: [id] });
        expect(notices(id)).toMatch(/Log in/);
    });
    it('Claude Code quit at its start over the key: the card says so, and does not offer a sign-in', async () => {
        const id = await started('key');
        events.onProtocolError?.('Claude exited before permission-hook initialization completed');
        events.onStderr?.('Invalid API key · Please run /login');
        events.onExit?.(1, null);
        await vi.waitFor(() => expect(host.probe(id)?.failure?.start).toBeDefined(), { timeout: 10_000 });
        const probe = host.probe(id)!;
        expect(probe.failure!.start).toMatchObject({ cause: 'unknown', words: expect.stringContaining(WORDS) });
        expect(probe).toMatchObject({ signedOut: false, keyRefused: { id: 'account_1' } });
    });
    it('a window in another process is told of the agents to bring back also where no provider is signed out', () => {
        expect(readFileSync('src/main/session-engine-server.ts', 'utf8')).toContain('signedOutAgents: host.signedOutByProvider(),');
    });
});

const live = (over: Partial<LiveSession> = {}): LiveSession => ({ running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, plan: null, ...over }) as LiveSession;
const REFUSED = live({ signedOut: false, keyRefused: { id: 'account_1', label: 'Work key' } });

describe('in words (Tynn #1452)', () => {
    it('the agent’s page, its chat and the Dashboard each say what is wrong', () => {
        expect(statePill(REFUSED, () => 2)).toMatchObject({ word: 'API key refused', title: WORDS, tone: 'warn' });
        expect(chatContext({ agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' }, session: REFUSED, rows: [] })).toMatchObject({ text: WORDS, tone: 'warn' });
        const row = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', state: 'idle', keyRefused: { id: 'account_1', label: 'Work key' } } as unknown as AgentRow;
        expect(statusOf(row)).toMatchObject({ word: 'Key refused', detail: WORDS, tone: 'warn' });
    });
    it('a question that waits for the person comes first, as before', () => {
        const row = { id: 'a1', fidelity: 'declared', state: 'waiting', ask: 'Which one?', keyRefused: { id: 'account_1', label: 'Work key' } } as unknown as AgentRow;
        expect(statusOf(row)).toMatchObject({ word: 'Waiting on you' });
    });
    it('Replace key is offered, and no login', () => {
        expect(headerActions(REFUSED, 'declared')).toMatchObject({ replaceKey: true, login: false });
        // CONTROL: signed out offers the login, and no key.
        expect(headerActions(live({ signedOut: true }), 'declared')).toMatchObject({ replaceKey: false, login: true });
    });
});

describe('Replace key, from the agent to the account (Tynn #1452)', () => {
    let root: Root, box: HTMLDivElement;
    beforeEach(() => { registerAppIcons(); (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.body.appendChild(document.createElement('div')); root = createRoot(box); });
    afterEach(() => { act(() => root.unmount()); box.remove(); });
    const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/orbit', workspaceId: 'orbit' };
    const detail: NonNullable<ShellProps['agentDetail']> = { agent, session: REFUSED, rows: [], turns: 0, cost: null, refusal: null };
    const thread: ChatThread = { agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: chatContext(detail), messages: chatMessages(detail) };
    const snapshot = { ...EMPTY_SNAPSHOT, agents: [{ ...agent, state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null }], workstation: { name: 'studio', healthy: true }, workspaces: [{ id: 'orbit', name: 'Orbit', path: '/w/orbit', agentsKnown: true }] } as unknown as GenieSnapshot;
    const view = { id: 'account_1', provider: 'claude', label: 'Work key', email: null, plan: null, active: true, read: false, windows: [], ownDirectory: true, method: 'key', perUse: 'known', key: { state: 'refused', reason: 'Anthropic refused this key.' } };
    /** `keys`: what the owner of the host is told, and nobody else (accounts-protocol.ts). */
    const accounts = (keys: boolean) => ({ providers: [{ provider: 'claude', accounts: [view] }], offers: [], ...(keys ? { keys: true } : {}) }) as unknown as AccountsSnapshot;
    const draw = (route: string, keys: boolean) => {
        const onNavigate = vi.fn(), props = { route, snapshot, features: EMPTY_FEATURES, servable: ['dashboard', 'agent', 'workspace', 'settings'], agentDetail: route.includes('agent') ? detail : null, agentResolved: true, selectedRowId: null, chatThread: thread, chatSession: REFUSED, pinned: null, answeringApproval: null, files: NO_FILES,
            accounts: accounts(keys), onAccountsAct: async () => ({ ok: true }), onKeepAccountKey: async () => ({ ok: true, id: 'account_1' }), onProviderLogin: () => {},
            onNavigate, onOpenAgent: () => {}, onAddAgent: () => {}, onAddWorkspace: () => {}, onOpenPalette: () => {}, onSelectRow: () => {}, onSend: () => Promise.resolve({ kind: 'sent' }), onCloseChat: () => {}, onFeature: () => {} } as unknown as ShellProps;
        act(() => root.render(<Shell {...props} />));
        return onNavigate;
    };
    const AGENT = 'genie://agent/a1?tab=stream', PLACE = 'genie://settings/providers';
    const buttons = () => [...box.querySelectorAll<HTMLButtonElement>('[data-action="replace-key"]')];
    const click = async (el: HTMLElement | undefined) => { expect(el, 'the button').toBeTruthy(); await act(async () => { el!.click(); }); };
    const field = () => box.querySelector<HTMLInputElement>('[data-settings-account="account_1"] input[data-account-key]');

    it('the owner: on the page and in the chat, each opens Settings, Providers, with that account’s form open', async () => {
        for (const which of [0, 1]) {
            const onNavigate = draw(AGENT, true);
            expect(buttons().map((b) => b.textContent)).toEqual(['Replace key', 'Replace key']);
            expect(box.querySelector('[data-action="provider-login"]')).toBeNull();
            await click(buttons()[which]);
            expect(onNavigate).toHaveBeenCalledWith(PLACE);
            draw(PLACE, true);
            expect(field()?.type).toBe('password');
            // Put away, it does not open again by itself.
            await click(box.querySelector<HTMLElement>('[data-action="account-replace-key-cancel"]') ?? undefined);
            expect(field()).toBeNull();
            draw(AGENT, true); draw(PLACE, true);
            expect(field()).toBeNull();
        }
    });
    it('a guest is told why, and offered nothing that would be refused', () => {
        draw(AGENT, false);
        expect(box.textContent).toContain('API key refused');
        expect(box.textContent).toContain(WORDS);
        expect(buttons()).toEqual([]);
        expect(box.querySelector('[data-action="provider-login"]')).toBeNull();
    });
    it('a guest’s Settings: what is wrong with the key is there, Replace key is not, in the row or its menu', async () => {
        const drawn = (keys: boolean) => act(() => root.render(<AccountsSettings snapshot={accounts(keys)} offerWindows="5h" onSetOfferWindows={() => {}} onAct={async () => ({ ok: true })} onKeepKey={async () => ({ ok: true, id: 'account_1' })} />));
        const ask = () => box.querySelector('[data-action="account-ask-key"]'), item = () => document.querySelector('[data-row-item="replace-key"]');
        drawn(false);
        expect(box.querySelector('[data-account-key-problem="refused"]')?.textContent).toContain('Anthropic refused this key.');
        expect(ask()).toBeNull();
        await click(box.querySelector<HTMLElement>('[data-row-menu]') ?? undefined);
        // CONTROL: the menu is open.
        expect(document.querySelector('[data-row-item="rename"]')).toBeTruthy();
        expect(item()).toBeNull();
        drawn(true);
        expect([Boolean(ask()), Boolean(item())]).toEqual([true, true]);
    });
});
