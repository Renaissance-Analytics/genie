// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { switchNoteFor } from '../src/core/account-switch.js';
import { accountsView, type KnownAccountRecord, type StillOnAccount } from '../src/core/accounts-view.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { accountWords } from '../src/core/dashboard-view.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { agentRowFor, type LiveSession } from '../src/core/roster.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';

/**
 * WHAT THE PERSON READS OF AN AGENT THAT SWITCHES WITH ITS NEXT WORK (Tynn #1480): its header, its chat, its row on the Dashboard, and the
 * Accounts panel, which does not name it: nothing is under way and nothing is to be done (Tynn #1749).
 */
const NEW = 'account_new', OLD = 'account_old';
const KNOWN: KnownAccountRecord[] = [
    { id: NEW, provider: 'claude', label: 'Account 2', identity: { email: 'two@example.invalid', plan: null } },
    { id: OLD, provider: 'claude', label: 'Account 1', identity: { email: 'one@example.invalid', plan: null } },
];
const still = (count: number, more: Partial<StillOnAccount> = {}): StillOnAccount => ({ accountId: OLD, label: 'Account 1', count, ...more });

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });

function banner(...on: StillOnAccount[]): { lines: (string | null)[]; html: string; buttons: number } | null {
    const view = accountsView(KNOWN, [], { claude: NEW }, {}, { stillOn: { claude: on } })[0]!;
    act(() => root.render(<AccountsChip view={view} offer={null} now={0} onAccountsAct={() => Promise.resolve({ ok: true })} />));
    act(() => { host.querySelector('[data-account-chip="claude"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const box = document.querySelector('[data-accounts-still-on]');
    return box && { lines: [...box.querySelectorAll('p')].map((p) => p.textContent), html: box.outerHTML, buttons: box.querySelectorAll('button').length };
}

describe('the Accounts panel', () => {
    it.each([1, 9])('%s that only wait for work: no notice, and the active account is the first thing there', (count) => {
        expect(banner(still(count, { withWork: true }))).toBeNull();
        const pane = document.querySelector('[data-accounts-pane="active"]')!;
        expect(pane.querySelector('[data-notice-place]')).toBeNull();
        expect(pane.querySelector('[data-account]')!.getAttribute('data-account')).toBe(NEW);
        expect(document.querySelector('[data-account-popover="claude"]')!.textContent).not.toContain('next work');
    });

    it.each([
        ['on its way', {}, '1 agent switching to Account 2'],
        ['waiting for an answer', { after: 'answer' }, '1 agent switches to Account 2 after you answer'],
        ['waiting for a message', { after: 'message' }, '1 agent switches to Account 2 with your next message'],
        ['waiting for the account', { after: 'account' }, '1 agent switches to Account 2 once it is ready'],
        ['that stays', { stays: 'its chat was not found' }, '1 agent stays on Account 1: its chat was not found'],
    ] as [string, Partial<StillOnAccount>, string][])('one %s is still named, a warning, and nine that wait for work are not beside it', (_what, more, line) => {
        const { lines, html } = banner(still(9, { withWork: true }), still(1, more))!;
        expect([lines, html.includes('amber')]).toEqual([[line], true]);
    });

    it('one that its helpers hold (Tynn #1542) is named, with what holds it and "Move now"; a note, no warning', () => {
        const { lines, html, buttons } = banner(still(1, { agentId: 'agent_x', name: 'atlas', holds: { helpers: 3, commands: 0, until: null } }), still(9, { withWork: true }))!;
        expect([lines, buttons, html.includes('amber')]).toEqual([[], 1, false]);
        expect(document.querySelector('[data-accounts-holds="agent_x"]')?.textContent).toBe('atlas switches to Account 2 when its 3 helpers are doneMove now');
    });

});

const session = { running: true, turnState: 'idle', inTurn: false, startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, plan: null, account: { id: OLD, label: 'Account 1', movesTo: { id: NEW, label: 'Account 2', withWork: true } } } as unknown as LiveSession;
const OPS = { mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null } as unknown as AgentOpsProps;
const WORDS = 'Switching to Account 2 with its next work';

describe('the agent itself', () => {
    it('its header', () => {
        const html = renderToStaticMarkup(<AgentView agent={{ id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }} session={session} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={3} cost={null} onNavigate={() => {}} onSelect={() => {}} onStart={() => {}} onStop={() => {}} onTakeOver={() => {}} now={() => 1} workspace={{ id: 'w', name: 'W', path: '/w' }} log={[]} ops={OPS} onMoveNow={() => {}} />);
        expect(/data-agent-runs-on[^>]*>([^<]*)</.exec(html)?.[1]).toBe(WORDS);
        expect(/<span data-agent-runs-on[^>]*>/.exec(html)?.[0]).not.toContain('--warning');
    });

    it('its chat', () => {
        const thread = chatThreadFrom({ agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session, turns: 1, cost: null, refusal: null, rows: [] } as unknown as AgentDetail, 'a1', [], () => 1);
        const html = renderToStaticMarkup(<ChatFlyout thread={thread as unknown as ChatThread} onSend={() => {}} onClose={() => {}} />);
        expect(/data-chat-account[^>]*>([^<]*)</.exec(html)?.[1]?.toLowerCase()).toBe(`· ${WORDS.toLowerCase()}`);
        expect(/<span data-chat-account[^>]*>/.exec(html)?.[0]).not.toContain('--warning');
    });

    it('its row on the Dashboard, and no warning', () => {
        const row = agentRowFor({ ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'atlas' }), permissions: 'ask' }, session, () => 1);
        expect(accountWords(row.account)).toEqual({ words: WORDS, warn: false });
    });

    it('what it is told itself, if it opens a turn before it has moved', () => {
        expect(switchNoteFor({ to: 'Account 2', from: 'Account 1', movesLater: true, withWork: true, headroom: null, nowMs: 0 })).toContain('Genie moves you with the next message you are given');
    });
});
