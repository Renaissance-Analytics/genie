// @vitest-environment happy-dom
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accountPauseOf } from '../src/core/account-pause.js';
import { processEnded, statePill } from '../src/core/agent-view.js';
import { alertAgents, alertsBetween } from '../src/core/alert-diff.js';
import { toastFor } from '../src/core/alerts.js';
import { chatContext } from '../src/core/chat-view.js';
import { statusOf } from '../src/core/dashboard-view.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { explainProviderStop, KNOWN_PROVIDER_STOPS } from '../src/core/provider-stops.js';
import { agentRowFor, type LiveSession } from '../src/core/roster.js';
import { AgentSession, type DriverEvents } from '../src/core/session.js';
import { openAgentThread, openDurableStore } from '../src/core/thread-store.js';
import { workspaceDashboard } from '../src/core/workspace-dashboard.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { AgentView } from '../src/renderer/components/AgentView.js';
import { FailureLine } from '../src/renderer/components/FailureLine.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';

/**
 * NO PERSON READS A PROVIDER'S CODE (Tynn #1804; a desktop notice said "Broken: httpConnectionFailed"). What a code means is said in one
 * list's words wherever an agent's fault is: the bar, the row, the card, the notice, the page, the phone. A code that is not in the list
 * says that the provider stopped it, and stands itself among the details only.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let box: HTMLDivElement, root: Root;
beforeEach(() => { box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });

const UNKNOWN = ['quantumFlux', 'quantum_flux_lost'];
const CODES = [...Object.keys(KNOWN_PROVIDER_STOPS), ...UNKNOWN];
const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'atlas' });
const live = (reason: string | null, next?: 'goes-on' | 'waits' | 'ended'): LiveSession => ({
    running: true, turnState: reason === null ? 'idle' : 'failed', startedAt: 1, pendingApproval: null, plan: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null,
    failure: reason === null ? null : { reason, fixes: ['Restart'] },
    ...(reason === null || next === undefined ? {} : { providerStop: { ...explainProviderStop(reason), count: 1, ...(next === 'ended' ? {} : { next }) } }),
}) as unknown as LiveSession;
/** What is on the page, without the provider's own part, which is marked as the provider's. */
const drawn = (page: ReactElement, at?: string) => {
    act(() => root.render(page));
    const shown = (at === undefined ? box : box.querySelector(at)!).cloneNode(true) as HTMLElement;
    for (const quote of shown.querySelectorAll('[data-provider-quote]')) quote.remove();
    return shown.textContent ?? '';
};
const agent = { id: record.id, name: 'atlas', provider: 'codex', fidelity: 'declared' as const, cwd: '/w' };
const detailOf = (session: LiveSession) => ({ agent, session, rows: [], turns: 1, cost: null, refusal: null }) as unknown as AgentDetail;

/** Every text about the fault of one agent, by where a person reads it. */
function texts(session: LiveSession): Record<string, string> {
    const row = agentRowFor(record, session, () => 2), status = statusOf(row);
    const context = chatContext(detailOf(session));
    const told = alertsBetween({ deckItems: [], agents: alertAgents([agentRowFor(record, live(null), () => 2)]) }, { deckItems: [], agents: alertAgents([row]) });
    const lane = workspaceDashboard({ rows: [row], workspaceId: 'w', deckItems: [], feeds: {}, now: 2 } as never).lanes[0]!;
    return {
        'the bar of the chat': context.text,
        'its hover': context.title ?? '',
        'the line in the chat': drawn(<FailureLine context={context} onFresh={() => {}} />),
        'the bar of its page': statePill(session, () => 2).word,
        'its page': drawn(<AgentView agent={{ ...agent, instructions: null }} session={session} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={1} cost={null} onNavigate={() => {}} onSelect={() => {}} />, '[data-stream-error]'),
        'why it ended': processEnded(session, [], [])?.reason ?? '',
        'the row of the Dashboard': [status.word, status.detail, row.reason].join(' | '),
        'the card of the workspace': [lane.word, lane.detail].join(' | '),
        'the desktop notice': told.map((a) => toastFor(a).body).join(' | '),
        'the phone': drawn(<MobileAgent detail={detailOf(session)} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} hostName="studio" />),
    };
}
/** A code that is also a word ("overloaded", "other") is one where it stands as a code: alone, in brackets, in quotes or after a mark. */
function saysCode(text: string, code: string): boolean {
    if (/[A-Z_]/.test(code)) return text.includes(code);
    return new RegExp(`(^|[("'·:|] ?)${code}([)"']|$| [0-9]| ·| [|])`).test(text.trim());
}

describe('what the providers\' codes read as', () => {
    it.each(CODES)('%s is in no text about an agent', (code) => {
        for (const next of [undefined, 'ended', 'goes-on', 'waits'] as const) {
            const said = texts(live(code, next));
            expect(Object.entries(said).filter(([, text]) => [code, 'cyber_policy', 'stop_reason'].some((c) => saysCode(text, c))), `${next}`).toEqual([]);
        }
    });

    it('a notice, a row and a card say what it means', () => {
        const said = texts(live('httpConnectionFailed', 'ended'));
        expect(said['the desktop notice']).toBe('Broken: the connection to OpenAI failed');
        expect(said['the card of the workspace']).toBe('Broken | the connection to OpenAI failed');
        expect(said['the bar of the chat']).toBe('Broken · the connection to OpenAI failed');
        expect(said['the bar of its page']).toBe('Broken · the connection to OpenAI failed');
        expect(said['the phone']).toContain('The connection to OpenAI failed.');
    });

    it.each(UNKNOWN)('%s, which is in no list: its provider stopped it, and the code stands among the details', (code) => {
        const session = live(code, 'ended'), said = texts(session);
        expect(said['the desktop notice']).toBe('Broken: its provider stopped it');
        expect(said['the bar of the chat']).toBe('Broken · its provider stopped it');
        expect(said['the line in the chat']).toMatch(/its provider stopped it/i);
        act(() => root.render(<FailureLine context={chatContext(detailOf(session))} />));
        expect(box.querySelector('[data-provider-detail="code"]')?.textContent).toBe(code);
    });

    it('CONTROL: what is no code stays as it was said, and the measure finds a code where one is', () => {
        for (const reason of ['ACP stream closed · exit 137', 'Codex is not installed', 'ended']) {
            expect(texts(live(reason))['the desktop notice']).toBe(`Broken: ${reason}`);
            expect(texts(live(reason))['the bar of the chat']).toBe(`Broken · ${reason}`);
        }
        for (const text of ['Broken: overloaded', 'Broken · overloaded 14:31', 'busy (overloaded).', 'overloaded', 'Broken | overloaded | overloaded']) expect(saysCode(text, 'overloaded'), text).toBe(true);
        expect(saysCode('OpenAI\'s servers are overloaded', 'overloaded')).toBe(false);
        expect(saysCode('Broken: httpConnectionFailed', 'httpConnectionFailed')).toBe(true);
    });
});

describe('what Genie writes into the chat when a turn ends so', () => {
    it.each([
        ['overloaded', 'serverOverloaded'], ['overloaded', 'overloaded'], ['auth', 'authentication_failed'], ['auth', 'unauthorized'],
        ['billing', 'billing_error'], ['billing', 'quantum_flux_lost'], ['auth', 'oauth_org_not_allowed'], ['rate_limit', 'usageLimitExceeded'],
        [null, 'refusal'], [null, 'max_tokens'],
    ])('%s %s: no code in its rows', async (kind, code) => {
        const dir = mkdtempSync(join(tmpdir(), 'genie2-no-code-')), store = openDurableStore(dir), id = mintAgentId();
        let events: DriverEvents = {};
        const session = new AgentSession({
            agentId: id, cwd: dir, store, processTree: { snapshot: () => [], killTree: (p) => ({ killed: p.length, refused: false }) },
            driverFactory: (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } }; },
        });
        try {
            session.start();
            session.prompt('go', 'you');
            events.onTurnEnd?.((kind === null ? { stopReason: code, isError: false, raw: code } : { stopReason: null, isError: true, raw: 'failed', failure: { kind, reason: code } }) as never);
            const waits = session.overloadRetry;
            await session.settled();
            const told = (await openAgentThread(store, id).messages()).map((r) => r.message as { kind: string; message?: string }).filter((m) => m.kind === 'notice').map((m) => m.message ?? '');
            expect(told).toHaveLength(1);
            expect(told.filter((text) => saysCode(text, code))).toEqual([]);
            if (waits) expect(saysCode(chatContext(detailOf({ ...live(null), overloadRetry: waits } as LiveSession)).title ?? '', code)).toBe(false);
        } finally { session.stop(); rmSync(dir, { recursive: true, force: true }); }
    });

    it('a paused account says it from the same list', () => {
        for (const code of ['billing_error', 'account_on_hold', 'verification_required', 'oauth_org_not_allowed']) expect(accountPauseOf({ kind: 'billing', reason: code })!.words).toBe(KNOWN_PROVIDER_STOPS[code]!.plain);
        expect(accountPauseOf({ kind: 'billing', reason: 'quantumFlux' })!.words).toBe('the provider refused this account');
    });
});
