// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountsAction } from '../src/core/account-settings.js';
import { accountsActionOf } from '../src/core/account-settings.js';
import { accountsView, type KnownAccountRecord } from '../src/core/accounts-view.js';
import { headerActions } from '../src/core/agent-view.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { headroomLine, type Headroom } from '../src/core/headroom.js';
import { agentRowFor, type LiveSession } from '../src/core/roster.js';
import { PANEL_RECHECK_MS } from '../src/core/usage-probe.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { ChatFlyout } from '../src/renderer/components/ChatFlyout.js';

/**
 * WHAT THE PERSON SEES ABOUT USAGE AND ACCOUNTS AFTER A SWITCH (Tynn #1084; the owner, beta.66.1). The active account read
 * "Usage unknown: not read yet" for good while his agent's stream said "67% of 7d window left" (that agent was still on the
 * OLD account), so it looked as if Genie ignored the reading. Now: the panel asks for readings when it opens and every
 * 5 min while open; an account being read says "Reading usage…", one that could not be read says why; every card has
 * "Check usage now"; the panel says how many agents are still on another account, with "Restart on <active> now"; and the
 * stream's limit line, the agent header, the chat and the Dashboard row name the account the agent is really on.
 */
const NOW = new Date(2026, 10, 27, 9, 30).getTime();
const HOUR = 3_600_000;
const NEW = 'account_new', OLD = 'account_old';
const KNOWN: KnownAccountRecord[] = [
    { id: NEW, provider: 'claude', label: 'wish@', identity: { email: 'wish@example.invalid', plan: 'max 20x' } },
    { id: OLD, provider: 'claude', label: 'wish+ai@', identity: { email: 'wish+ai@example.invalid', plan: 'max 20x' } },
];
const OLD_READING = { provider: 'claude', accountId: OLD, runId: 'r', room: {} as Headroom, windows: [{ window: '7d', usedPct: 32, leftPct: 68, resetsAtMs: NOW + 40 * HOUR, over: false, refreshed: false as const }] };
const viewWith = (extras: Parameters<typeof accountsView>[4] = {}) => accountsView(KNOWN, [OLD_READING], { claude: NEW }, {}, extras)[0]!;

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; vi.useRealTimers(); });
const click = (el: Element | null) => { expect(el).not.toBeNull(); act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
function openChip(view = viewWith()) {
    const acts: AccountsAction[] = [];
    act(() => root.render(<AccountsChip view={view} offer={null} now={NOW} onAccountsAct={(a) => { acts.push(a); return Promise.resolve({ ok: true }); }} />));
    click(host.querySelector('[data-account-chip="claude"]'));
    return acts;
}

describe('the Accounts panel reads usage when it opens, and while it stays open', () => {
    it('opening it asks once; every 5 min while open it asks again; closed, it asks no more', () => {
        vi.useFakeTimers();
        const acts = openChip();
        expect(acts.filter((a) => a.kind === 'read-usage')).toEqual([{ kind: 'read-usage', provider: 'claude' }]);
        act(() => { vi.advanceTimersByTime(PANEL_RECHECK_MS); });
        expect(acts.filter((a) => a.kind === 'read-usage')).toHaveLength(2);
        click(host.querySelector('[data-account-chip="claude"]'));
        act(() => { vi.advanceTimersByTime(3 * PANEL_RECHECK_MS); });
        expect(acts.filter((a) => a.kind === 'read-usage')).toHaveLength(2);
    });

    it('CONTROL: a closed chip asks nothing', () => {
        const acts: AccountsAction[] = [];
        act(() => root.render(<AccountsChip view={viewWith()} offer={null} now={NOW} onAccountsAct={(a) => { acts.push(a); }} />));
        expect(acts).toEqual([]);
    });

    it('an account being read says "Reading usage…", not "not read yet"', () => {
        openChip(viewWith({ usage: { [NEW]: { state: 'reading' } } }));
        const card = document.querySelector(`[data-account="${NEW}"]`)!;
        expect(card.textContent).toContain('Reading usage…');
        expect(card.textContent).not.toContain('not read yet');
    });

    it('an account that could not be read says why, in words (Tynn #789), the raw detail behind "details"', () => {
        openChip(viewWith({ usage: { [NEW]: { state: 'failed', code: 'no-reading', reason: 'Claude Code reported no usage for this account', at: NOW } } }));
        const note = document.querySelector(`[data-account="${NEW}"] [data-account-usage-failed]`)!;
        expect(note.querySelector('[data-usage-failure-words]')!.textContent).toBe("Claude Code answered but didn't report this account's usage.");
        expect(note.querySelector('details[data-usage-failure-details]')!.textContent).toContain('Claude Code reported no usage for this account');
    });

    it('every account card has "Check usage now", which asks for THAT account at once', () => {
        const acts = openChip();
        const buttons = [...document.querySelectorAll('[data-action="check-usage"]')];
        expect(buttons.map((b) => b.closest('[data-account]')?.getAttribute('data-account')).sort()).toEqual([NEW, OLD].sort());
        expect(buttons[0]!.textContent).toContain('Check usage now');
        click(document.querySelector(`[data-account="${NEW}"] [data-action="check-usage"]`));
        expect(acts.at(-1)).toEqual({ kind: 'read-usage', provider: 'claude', id: NEW, manual: true });
    });

    it('says how many agents are still on another account until idle, and offers Restart on the active one now', () => {
        const acts = openChip(viewWith({ stillOn: { claude: [{ accountId: OLD, label: 'wish+ai@', count: 2 }] } }));
        const banner = document.querySelector('[data-accounts-still-on]')!;
        expect(banner.textContent).toContain('2 agents still on wish+ai@ until idle');
        click(banner.querySelector('[data-action="move-now"]'));
        expect(banner.querySelector('[data-action="move-now"]')!.textContent).toContain('Restart on wish@ now');
        expect(acts.at(-1)).toEqual({ kind: 'move-now', provider: 'claude' });
    });

    it('CONTROL: with every agent on the active account there is no banner', () => {
        openChip();
        expect(document.querySelector('[data-accounts-still-on]')).toBeNull();
    });

    it('the host accepts only these fields of the new actions', () => {
        expect(accountsActionOf({ kind: 'read-usage', provider: 'claude', id: NEW, manual: true, token: 'x' })).toEqual({ kind: 'read-usage', provider: 'claude', id: NEW, manual: true });
        expect(accountsActionOf({ kind: 'read-usage', provider: 'claude' })).toEqual({ kind: 'read-usage', provider: 'claude' });
        expect(accountsActionOf({ kind: 'move-now', provider: 'claude', agentId: 'a1', extra: 1 })).toEqual({ kind: 'move-now', provider: 'claude', agentId: 'a1' });
        expect(accountsActionOf({ kind: 'read-usage' })).toBeNull();
    });
});

const room: Headroom = { plan: 'max', window: '7d', leftPct: 67, resetsAtMs: NOW + 40 * HOUR, over: false, windows: [] };
const session = (over: Partial<LiveSession> = {}): LiveSession =>
    ({ running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, plan: null, ...over }) as LiveSession;
const moving = { id: OLD, label: 'wish+ai@', movesTo: { id: NEW, label: 'wish@' } };
const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/tynn' };
const ops = { mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null } as unknown as AgentOpsProps;
const renderAgent = (s: LiveSession, onMoveNow?: () => void) => renderToStaticMarkup(<AgentView agent={agent} session={s} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={3} cost={null} onNavigate={() => {}} onSelect={() => {}} onStart={() => {}} onStop={() => {}} onTakeOver={() => {}} now={() => NOW} workspace={{ id: 'tynn', name: 'Tynn.ai', path: '/w/tynn' }} log={[]} ops={ops} {...(onMoveNow ? { onMoveNow } : {})} />);

describe('the account an agent and its readings are really on is named', () => {
    it('the stream\'s rate-limit line names the account the reading came from', () => {
        expect(headroomLine(room, 'wish+ai@')).toMatch(/67% of 7d window left on wish\+ai@ · resets /);
        // CONTROL: with no account named, the line is as before.
        expect(headroomLine(room)).toMatch(/^max · 67% of 7d window left · resets /);
    });

    it('the agent header names its account; one still on the old account says where it moves, with Restart on <new> now', () => {
        const html = renderAgent(session({ account: moving }), () => {});
        expect(html).toContain('data-agent-runs-on');
        expect(html).toMatch(/On wish\+ai@ · moves to wish@ at next idle/);
        expect(html).toMatch(/data-action="move-now"[^>]*>[\s\S]*?Restart on wish@ now/);
        expect(headerActions(session({ account: moving }), 'declared').moveNow).toBe(true);
    });

    it('CONTROL: an agent on the active account is named, with no move and no button', () => {
        const html = renderAgent(session({ account: { id: NEW, label: 'wish@' } }), () => {});
        expect(html).toMatch(/On wish@/);
        expect(html).not.toContain('moves to');
        expect(html).not.toContain('data-action="move-now"');
        expect(headerActions(session({ account: { id: NEW, label: 'wish@' } }), 'declared').moveNow).toBe(false);
    });

    it('the chat names the account, and the move with its button', () => {
        const detail = { agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', workspaceId: 'tynn' }, session: session({ account: moving }), rows: [] } as never;
        const thread = chatThreadFrom(detail, 'a1', [], () => NOW);
        expect(thread.account).toEqual({ label: 'wish+ai@', movesTo: 'wish@' });
        const html = renderToStaticMarkup(<ChatFlyout thread={thread as never} onSend={() => {}} onClose={() => {}} onMoveNow={() => {}} />);
        expect(html).toMatch(/data-chat-account[^>]*>[\s\S]*?on wish\+ai@/);
        expect(html).toMatch(/Restart on wish@ now/);
    });

    it('the Dashboard row carries the account it is on and where it moves', () => {
        const row = agentRowFor({ id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'ws' } as never, session({ account: moving }), () => NOW);
        expect(row.account).toEqual({ label: 'wish+ai@', movesTo: 'wish@' });
    });
});

/**
 * AN AGENT THAT DOES NOT MOVE BY ITSELF SAYS SO (Tynn #1084, the coordinator's review): Genie could not look for its chat, so
 * "moves at next idle" would never come true. It says it STAYS, and why; Restart on <active> now starts it fresh there only
 * after the person confirms that the chat starts new.
 */
const WHY = 'Genie could not look for its chat on this computer';
/** Static markup escapes the apostrophe ("can&#x27;t"); the words on screen are compared. */
const plain = (html: string) => html.replace(/&#x27;/g, "'");
const staying = { id: OLD, label: 'wish+ai@', stays: { id: NEW, label: 'wish@', why: WHY } };

describe('an agent that does not move by itself says it stays, and why', () => {
    it('the panel says it stays, with the reason; Restart asks first, saying the chat starts new, with what Genie recorded', () => {
        const acts = openChip(viewWith({ stillOn: { claude: [{ accountId: OLD, label: 'wish+ai@', count: 1, stays: WHY }] } }));
        const banner = document.querySelector('[data-accounts-still-on]')!;
        expect(banner.textContent).toContain(`1 agent stays on wish+ai@: ${WHY}`);
        expect(banner.textContent).not.toContain('until idle');
        click(banner.querySelector('[data-action="move-now"]'));
        expect(acts.filter((a) => a.kind === 'move-now')).toEqual([]);
        const confirm = document.querySelector('[data-move-fresh-confirm]')!;
        expect(confirm.textContent).toContain('Restart fresh on wish@? It starts a new chat with what Genie recorded of this one. The rest of this chat is not carried over.');
        click(confirm.querySelector('[data-action="move-fresh-confirm"]'));
        expect(acts.at(-1)).toEqual({ kind: 'move-now', provider: 'claude', fresh: true });
    });

    it('CONTROL: Cancel sends nothing', () => {
        const acts = openChip(viewWith({ stillOn: { claude: [{ accountId: OLD, label: 'wish+ai@', count: 1, stays: WHY }] } }));
        click(document.querySelector('[data-accounts-still-on] [data-action="move-now"]'));
        click(document.querySelector('[data-move-fresh-confirm] [data-action="move-fresh-cancel"]'));
        expect(acts.filter((a) => a.kind === 'move-now')).toEqual([]);
        expect(document.querySelector('[data-move-fresh-confirm]')).toBeNull();
    });

    it('the agent header says it stays and why, with Restart on <active> now (asked first)', () => {
        const html = plain(renderAgent(session({ account: staying }), () => {}));
        expect(html).toContain(`Stays on wish+ai@: ${WHY}`);
        expect(html).not.toContain('moves to');
        expect(html).toMatch(/data-action="move-now"[^>]*data-fresh="true"[^>]*>[\s\S]*?Restart on wish@ now/);
        expect(headerActions(session({ account: staying }), 'declared').moveNow).toBe(true);
    });

    it('the header\'s Restart asks first; only Confirm restarts it fresh', () => {
        const calls: Array<{ fresh: boolean }> = [];
        act(() => root.render(<AgentView agent={agent} session={session({ account: staying })} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={3} cost={null} onNavigate={() => {}} onSelect={() => {}} onStart={() => {}} onStop={() => {}} onTakeOver={() => {}} now={() => NOW} workspace={{ id: 'tynn', name: 'Tynn.ai', path: '/w/tynn' }} log={[]} ops={ops} onMoveNow={(_id, options) => { calls.push({ fresh: options?.fresh === true }); }} />));
        click(host.querySelector('[data-surface="agent"] [data-action="move-now"], [data-action="move-now"]'));
        expect(calls).toEqual([]);
        click(document.querySelector('[data-move-fresh-confirm] [data-action="move-fresh-confirm"]'));
        expect(calls).toEqual([{ fresh: true }]);
    });

    it('the chat and the Dashboard row say it stays', () => {
        const detail = { agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', workspaceId: 'tynn' }, session: session({ account: staying }), rows: [] } as never;
        const thread = chatThreadFrom(detail, 'a1', [], () => NOW);
        expect(thread.account).toEqual({ label: 'wish+ai@', stays: WHY });
        const html = plain(renderToStaticMarkup(<ChatFlyout thread={thread as never} onSend={() => {}} onClose={() => {}} onMoveNow={() => {}} />));
        expect(html).toContain('data-chat-account');
        expect(html).toContain(`stays on wish+ai@: ${WHY}`);
        expect(agentRowFor({ id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'ws' } as never, session({ account: staying }), () => NOW).account).toEqual({ label: 'wish+ai@', stays: WHY });
    });

    it('the host keeps only these fields of the fresh restart', () => {
        expect(accountsActionOf({ kind: 'move-now', provider: 'claude', fresh: true, junk: 1 })).toEqual({ kind: 'move-now', provider: 'claude', fresh: true });
        expect(accountsActionOf({ kind: 'move-now', provider: 'claude', fresh: 'yes' })).toEqual({ kind: 'move-now', provider: 'claude' });
    });
});
