import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { alertsBetween } from '../src/core/alert-diff.js';
import { EMPTY_TOASTS, isApprovalToast, toastReducer, toastView } from '../src/core/approval-toasts.js';
import { needsYouCount, type DeckItem } from '../src/core/deck.js';
import { ApprovalQueue } from '../src/main/approval-queue.js';
import { answerDeck, type DeckAnswerAction, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { startTynnApprovals, TynnApprovals, type TynnApprovalPorts } from '../src/main/tynn-approvals.js';
import { ApprovalCardView } from '../src/renderer/components/ApprovalCard.js';
import { MobileShell } from '../src/renderer/components/MobileShell.js';
import { presentationFixture } from './helpers/features-host-presentation.js';
import { CALLER_A } from './helpers/features-host-workspace-caller.js';
import { markupText } from './helpers/markup-text.js';
import { ApprovalToastStack } from '../src/renderer/components/ApprovalToasts.js';

/**
 * WHAT AN AGENT ASKED TYNN FOR IS DECIDED IN THE DECK (Tynn #1184; the owner, 2026-12-22: "approval should occur in Genie,
 * not in Tynn"). The real Deck answer (`answerDeck`) over the real class, and a Tynn that answers as its
 * `/api/v1/me/approvals` does. Names are fixtures.
 */
const row = (id = 'r1', over: Record<string, unknown> = {}) => ({
    id, kind: 'agent', project_id: 'p1', project_name: 'Shop', digest: `digest-${id}`, requested_at: '2026-12-22T10:00:00Z', expires_at: '2026-12-29T10:00:00Z',
    agent_request: { name: 'reviewer', agent: 'planner', role: 'Reviewer', reason: 'Two Slices wait for a review.', description: 'Reviews finished Slices.', note: 'It never builds.',
        can: ['reading the project', 'recording a review'], cannot: ['accepting or rejecting work', 'managing releases'] },
    ...over,
});
const made = { id: 'ta1', name: 'reviewer', role: 'reviewer', purpose: 'Reviews finished Slices.' };

function genie(over: Partial<TynnApprovalPorts> = {}) {
    const sent: Array<{ path: string; method: string; body?: unknown }> = [];
    const s = {
        rows: [row()] as unknown[], status: 200, credential: 'c1' as string | null, now: 1_000,
        answer: { status: 200, body: { approval: { id: 'r1', status: 'executed', error: null, agent: made } } } as { status: number; body: unknown } | Error,
        agents: [{ id: 'a-planner', ws: 'w1', name: 'planner' }],
    };
    const reply = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });
    const create = vi.fn(async (ws: string, agent: { name: string }) => { s.agents.push({ id: `a-${agent.name}`, ws, name: agent.name }); return { ok: true as const, id: `a-${agent.name}` }; });
    const start = vi.fn(async (_id: string): Promise<{ ok: true } | { ok: false; reason: string }> => ({ ok: true }));
    const approvals = new TynnApprovals({
        tynn: { signedIn: () => s.credential !== null, credentialId: () => s.credential, person: () => (s.credential === null ? null : 'person-1'), request: async (path, init) => {
            sent.push({ path, ...init });
            if (init.method === 'GET') return reply(s.status, { approvals: s.rows });
            if (s.answer instanceof Error) throw s.answer;
            return reply(s.answer.status, s.answer.body);
        } },
        workspaceOf: (p) => (p === 'p1' ? 'w1' : null),
        agentNamed: (ws, name) => s.agents.find((a) => a.ws === ws && a.name === name) ?? null,
        create, start, running: () => false, kept: { load: () => [], save: async () => {} }, held: () => false, log: () => {}, now: () => s.now, ...over,
    });
    const deliverToAgent = vi.fn(async (_id: string, _text: string) => true);
    const resolve = vi.fn(() => true);
    const ports = { deckItems: () => approvals.items(), approvals: { resolve }, tynnApprovals: approvals, deliverToAgent } as unknown as DeckAnswerPorts;
    const press = (optionId: string, note = '', item = approvals.items()[0]!) => answerDeck({ kind: 'deck.answer', item: { id: item.id }, optionId, note } as DeckAnswerAction, ports);
    const posts = () => sent.filter((x) => x.method === 'POST');
    return { s, sent, posts, approvals, create, start, press, ports, deliverToAgent, resolve };
}

it('the agent that asked has another name since: the card is still its own, and the one asked for is a new agent (Tynn #1277)', async () => {
    const g = genie({ agentNamed: () => null, askedBy: (_ws, name) => (name === 'planner' || name === 'reviewer' ? { id: `once-${name}` } : null) });
    await g.approvals.look();
    const item = g.approvals.items()[0]!;
    expect(item.agentId).toBe('once-planner');
    await g.press('approve');
    expect(g.create).toHaveBeenCalled();
});

describe('the request in the Deck', () => {
    it('is an approval toast, in the count, with an alert, on the row of the agent that asked', async () => {
        const g = genie();
        expect(g.approvals.items()).toEqual([]);
        await g.approvals.tick();
        const [item] = g.approvals.items();
        expect(item).toMatchObject({ title: 'planner asks for a new agent: reviewer (Reviewer)', agentId: 'a-planner', agentName: 'planner', workspaceId: 'w1' });
        expect(isApprovalToast(item!)).toBe(true);
        expect(needsYouCount([item!])).toBe(1);
        expect(alertsBetween({ deckItems: [], agents: [] }, { deckItems: [item!], agents: [] }).map((a) => a.kind)).toEqual(['approval']);
    });

    it('says who asks, why, and what the role may and may not do, with Approve and Decline', async () => {
        const g = genie();
        await g.approvals.tick();
        const items = g.approvals.items();
        const html = renderToStaticMarkup(<ApprovalToastStack view={toastView(toastReducer(EMPTY_TOASTS, { kind: 'items', items, dnd: false }), items)} onAnswer={() => {}} onExpand={() => {}} />);
        // Long, so it is folded (Tynn #1255): what is asked and what the role may do are there, and that there is more is said.
        for (const words of ['planner asks for a new agent: reviewer (Reviewer)', 'Reviews finished Slices.', 'May: reading the project, recording a review', 'Show all (']) expect(markupText(html)).toContain(words);
        // Show all: every word, on the card.
        const [item] = items;
        const text = markupText(renderToStaticMarkup(<ApprovalCardView compact whole onWhole={() => {}} approval={{ question: item!.title, options: [], why: null }} lines={item!.lines} answering={null} onAnswer={() => {}} note="" onNote={() => {}} />));
        for (const words of ['planner asks for a new agent: reviewer (Reviewer)', 'Reviews finished Slices.', 'May: reading the project, recording a review', 'May not: accepting or rejecting work, managing releases',
            'It never builds.', 'planner says: Two Slices wait for a review.', 'Genie starts it with its own key']) expect(text).toContain(words);
        expect(html).toContain('data-approval-option="approve"');
        expect(html).toContain('data-approval-option="decline"');
    });

    it('says the same on a phone', async () => {
        const g = genie();
        await g.approvals.tick();
        const html = renderToStaticMarkup(<MobileShell host="test" locked={false} refusal={null} items={g.approvals.items()} answering={null} onAnswer={() => {}} onDisconnect={() => {}} />);
        const text = markupText(html);
        for (const words of ['planner asks for a new agent: reviewer (Reviewer)', 'Reviews finished Slices.', 'May: reading the project, recording a review', 'Show all (']) expect(text).toContain(words);
        expect(html).toContain('data-approval-option="approve"');
    });

    it('shows only requests for a new agent, of projects open here, that are whole', async () => {
        const g = genie();
        g.s.rows = [row('r1', { kind: 'ruleset' }), row('r2', { project_id: 'elsewhere' }), row('r3', { digest: null }), null, 'x', row('r5')];
        await g.approvals.tick();
        expect(g.approvals.items().map((i) => i.id)).toEqual(['tynnreq_r5']);
    });

    it('leaves by itself when Tynn no longer lists it, and nothing is sent; an outage takes nothing away', async () => {
        const g = genie();
        await g.approvals.tick();
        const changed = vi.fn();
        g.approvals.onChange(changed);
        g.s.status = 503;
        await g.approvals.tick();
        expect(g.approvals.items()).toHaveLength(1);
        expect(changed).not.toHaveBeenCalled();
        g.s.status = 200; g.s.rows = [];
        await g.approvals.tick();
        expect(g.approvals.items()).toEqual([]);
        expect(changed).toHaveBeenCalledOnce();
        expect(g.posts()).toEqual([]);
    });

    it('a refused sign-in is not asked every half minute; a new sign-in asks at once, a sign-out shows nothing', async () => {
        const g = genie();
        await g.approvals.tick();
        g.s.status = 404;
        await g.approvals.tick();
        expect(g.approvals.items()).toEqual([]);
        await g.approvals.tick();
        expect(g.sent).toHaveLength(2);
        g.s.status = 200; g.s.credential = 'c2';
        await g.approvals.tick();
        expect(g.approvals.items()).toHaveLength(1);
        g.s.credential = null;
        await g.approvals.tick();
        expect(g.approvals.items()).toEqual([]);
    });
});

describe('one click', () => {
    it('Approve decides it in Tynn, then makes the agent with Tynn\'s words and starts it', async () => {
        const g = genie();
        await g.approvals.tick();
        await g.press('approve');
        expect(g.posts()).toEqual([{ path: '/api/v1/me/approvals/r1/approve', method: 'POST', body: { digest: 'digest-r1' } }]);
        expect(g.create).toHaveBeenCalledExactlyOnceWith('w1', { name: 'reviewer', purpose: 'Reviews finished Slices.' });
        expect(g.start).toHaveBeenCalledExactlyOnceWith('a-reviewer');
        // A list Tynn answered a moment earlier does not bring it back.
        await g.approvals.tick();
        expect(g.approvals.items()).toEqual([]);
        expect(g.resolve).not.toHaveBeenCalled();
    });

    it('an agent of that name that is already here is started, not made again', async () => {
        const g = genie();
        g.s.agents.push({ id: 'a-old', ws: 'w1', name: 'reviewer' });
        await g.approvals.tick();
        await g.press('approve');
        expect(g.create).not.toHaveBeenCalled();
        expect(g.start).toHaveBeenCalledExactlyOnceWith('a-old');
    });

    it('Decline declines it in Tynn, with the note as the reason, told to the agent that asked; nothing is made', async () => {
        const g = genie();
        g.s.answer = { status: 200, body: { approval: { id: 'r1', status: 'rejected', error: null, agent: null } } };
        await g.approvals.tick();
        await g.press('decline', 'Not this month.');
        expect(g.posts()).toEqual([{ path: '/api/v1/me/approvals/r1/reject', method: 'POST', body: { digest: 'digest-r1', reason: 'Not this month.' } }]);
        expect(g.deliverToAgent).toHaveBeenCalledExactlyOnceWith('a-planner', 'You rejected “planner asks for a new agent: reviewer (Reviewer)”: Not this month.');
        expect(g.create).not.toHaveBeenCalled();
        expect(g.start).not.toHaveBeenCalled();
        expect(g.approvals.items()).toEqual([]);
    });

    it('a second press while the first is on its way sends nothing', async () => {
        const g = genie();
        await g.approvals.tick();
        const item = g.approvals.items()[0]!;
        const both = await Promise.allSettled([g.press('approve', '', item), g.press('decline', '', item)]);
        expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
        expect(g.posts()).toHaveLength(1);
    });

    it('Tynn out of reach: it stays, says why, and its buttons work again', async () => {
        const g = genie();
        g.s.answer = new Error('network down');
        await g.approvals.tick();
        const before = g.approvals.items();
        let toasts = toastReducer(EMPTY_TOASTS, { kind: 'items', items: before, dnd: false });
        await expect(g.press('approve')).rejects.toThrow('could not reach Tynn');
        const [item] = g.approvals.items();
        expect(item!.why).toContain('network down');
        expect(alertsBetween({ deckItems: before, agents: [] }, { deckItems: [item!], agents: [] })).toEqual([]);
        toasts = toastReducer(toasts, { kind: 'items', items: [item!], dnd: false });
        expect(toastView(toasts, [item!])).toMatchObject({ total: 1, shown: [item] });
        g.s.answer = { status: 200, body: { approval: { id: 'r1', status: 'executed', agent: made } } };
        await g.press('approve');
        expect(g.start).toHaveBeenCalledOnce();
    });

    it.each([
        ['approve', { status: 'rejected' }, 'already declined on tynn.ai'],
        ['approve', { status: 'failed', error: 'An agent of this project is already called reviewer.' }, 'already called reviewer'],
        ['decline', { status: 'executed', agent: made }, 'already approved on tynn.ai'],
    ])('%s of one decided or refused meanwhile says so and starts nothing', async (option, approval, words) => {
        const g = genie();
        g.s.answer = { status: 200, body: { approval } };
        await g.approvals.tick();
        await g.press(option);
        expect(g.start).not.toHaveBeenCalled();
        expect(g.approvals.items().map((i) => i.why).join()).toContain(words);
        await g.press('dismiss');
        expect(g.approvals.items()).toEqual([]);
        expect(g.posts()).toHaveLength(1);
    });

    it('approved but not started: said until the person tries again, which asks Tynn nothing', async () => {
        const g = genie();
        g.start.mockResolvedValueOnce({ ok: false, reason: 'The agent limit is reached.' });
        await g.approvals.tick();
        await g.press('approve');
        const [left] = g.approvals.items();
        expect(left).toMatchObject({ title: 'reviewer is approved in Tynn, but it is not running here', why: 'The agent limit is reached.' });
        expect(isApprovalToast(left!)).toBe(true);
        await g.press('retry');
        expect(g.start).toHaveBeenCalledTimes(2);
        expect(g.approvals.items()).toEqual([]);
        expect(g.posts()).toHaveLength(1);
    });
});

describe('no agent decides one', () => {
    it('it is no request of the approval queue: nothing that answers the queue by itself can reach it', async () => {
        const g = genie();
        await g.approvals.tick();
        const id = g.approvals.items()[0]!.id;
        // A host where every agent is autonomous and every switch is on, that then quits: the queue's own ways to end an ask.
        const queue = new ApprovalQueue({ autoApproved: () => true, granted: () => true, now: () => 1e15 });
        expect(queue.resolve(id, 'allow')).toBe(false);
        queue.sweep();
        queue.cancelAll('Genie is shutting down');
        expect(g.posts()).toEqual([]);
    });

    it('reading, waiting and stopping decide nothing, however long it waits', async () => {
        vi.useFakeTimers();
        try {
            const g = genie();
            const clock = startTynnApprovals(g.approvals, () => () => {});
            for (let i = 0; i < 200; i += 1) { g.s.now += 30_000; await vi.advanceTimersByTimeAsync(30_000); }
            expect(g.sent.length).toBeGreaterThan(100);
            clock.stop();
            expect(g.posts()).toEqual([]);
            expect(g.approvals.items()).toHaveLength(1);
        } finally { vi.useRealTimers(); }
    });

    it('a caller without the port, an unknown option and a forged item are refused, and nothing is sent', async () => {
        const g = genie();
        await g.approvals.tick();
        const item = g.approvals.items()[0]!;
        const act = (over: Partial<DeckAnswerPorts>, i: Partial<DeckItem>, optionId: string) => answerDeck({ kind: 'deck.answer', item: i, optionId } as DeckAnswerAction, { ...g.ports, ...over });
        await expect(act({ tynnApprovals: undefined }, item, 'approve')).rejects.toThrow('only someone with full control');
        await expect(act({}, item, 'allow')).rejects.toThrow('not one of this item');
        await expect(act({}, { ...item, id: 'tynnreq_other' }, 'approve')).rejects.toThrow('no longer waiting');
        await expect(g.approvals.answer(item.id, 'allow', '')).rejects.toThrow('not an answer');
        expect(g.posts()).toEqual([]);
    });

    it.each([['the owner’s phone', { profile: 'mobile' }], ['a guest with full control', { isOwner: false }]] as const)('the features door gives it to who has full control only: a one-workspace link, View and a read-only link are refused, %s decides', async (_who, over) => {
        const f = await presentationFixture();
        try {
            const g = genie();
            await g.approvals.tick();
            const item = g.approvals.items()[0]!;
            Object.assign(f.service.ports, { deck: { ...f.service.ports.deck!, deckItems: () => g.approvals.items(), tynnApprovals: g.approvals } });
            const act = (over: object) => f.act({ kind: 'deck.answer', item, optionId: 'approve' }, { ...CALLER_A, ...over });
            await expect(act({ isOwner: false, workspaceId: 'shared', origin: 'relay', connectionId: 'g1' })).rejects.toThrow('only someone with full control');
            await expect(act({ readonly: true, connectionId: 'g2' })).rejects.toThrow('only someone with full control');
            await expect(act({ isOwner: false, readonly: true, origin: 'relay', connectionId: 'g3' })).rejects.toThrow('only someone with full control');
            await expect(act({ isOwner: false, viewOnly: true, origin: 'relay', connectionId: 'g4' })).rejects.toThrow('only someone with full control');
            expect(g.posts()).toEqual([]);
            await act({ origin: 'relay', connectionId: 'phone', ...over });
            expect(g.posts()).toHaveLength(1);
        } finally { await f.close(); }
    });

    it('only the Deck\'s answer calls it: no tool, flow, app or timer in the source does', () => {
        const root = join(__dirname, '..', 'src');
        const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => f.replaceAll('\\', '/'));
        const holding = (re: RegExp) => files.filter((f) => re.test(readFileSync(join(root, f), 'utf8'))).sort();
        expect(holding(/tynnApprovals\??\.answer\(/)).toEqual(['main/deck-answer.ts']);
        expect(holding(/\btynnApprovals\b/)).toEqual(['main/deck-answer.ts', 'main/features-host.ts', 'main/genie-host.ts']);
        expect(holding(/me\/approvals/)).toEqual(['core/tynn-approvals.ts', 'main/tynn-approvals.ts']);
        // And who runs a Deck answer: the windows' features and the phone's, never the MCP server.
        expect(holding(/\banswerDeck\(/)).toEqual(['main/deck-answer.ts', 'main/feature-deck.ts', 'main/host-alone-api.ts']);
    });
});
