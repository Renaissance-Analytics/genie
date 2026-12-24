import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_TOASTS, isApprovalToast, toastReducer, toastView } from '../src/core/approval-toasts.js';
import { readKeptApproves } from '../src/core/tynn-approvals.js';
import { answerDeck, type DeckAnswerAction, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { TynnApprovals } from '../src/main/tynn-approvals.js';
import { ApprovalToastStack } from '../src/renderer/components/ApprovalToasts.js';
import { markupText } from './helpers/markup-text.js';

/**
 * AN APPROVED AGENT ALWAYS STARTS, ALSO WHEN TYNN'S ANSWER IS LOST (Tynn #1196), and the card says when an agent of that name
 * is already here. The real Deck answer over the real class, and a Tynn that DECIDES as its service does: once, under the
 * digest that was read, answering a repeat as it stands, and listing only what still waits. Names are fixtures.
 */
const DAY = 24 * 3_600_000;
const APPROVE = { path: '/api/v1/me/approvals/r1/approve', body: { digest: 'digest-r1' } };
const waitingRow = (id: string, name: string) => ({
    id, kind: 'agent', project_id: 'p1', project_name: 'Shop', digest: `digest-${id}`, requested_at: '2026-12-22T10:00:00Z', expires_at: '2026-12-29T10:00:00Z',
    agent_request: { name, agent: 'planner', role: 'Reviewer', reason: 'Two Slices wait for a review.', description: 'Reviews finished Slices.', note: 'It never builds.', can: ['reading the project'], cannot: ['managing releases'] },
});

/** Tynn. `lose`: it does what it is asked and its answer never arrives; `down`: nothing arrives at all. */
class Tynn {
    status: 'pending' | 'executed' | 'rejected' | 'expired' = 'pending';
    lose: null | 'timeout' | 503 = null;
    down = false;
    listStatus = 200;
    removed = false;
    postStatus: number | null = null;
    readonly posts: Array<{ path: string; body: unknown }> = [];
    made = 0;
    constructor(readonly name = 'reviewer') {}
    async request(path: string, init: { method: string; body?: unknown }) {
        const reply = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });
        if (init.method === 'GET') {
            if (this.down) throw new Error('network down');
            return reply(this.listStatus, { approvals: this.status === 'pending' ? [waitingRow('r1', this.name)] : [] });
        }
        this.posts.push({ path, body: init.body });
        if (this.down) throw new Error('network down');
        if (this.postStatus !== null) return reply(this.postStatus, { message: 'no' });
        if (this.status === 'pending') {
            this.status = path.endsWith('/approve') ? 'executed' : 'rejected';
            if (this.status === 'executed') this.made += 1;
        }
        if (this.lose === 'timeout') throw new Error('The operation timed out');
        if (this.lose !== null) return reply(this.lose, { message: 'Bad Gateway' });
        const agent = this.status === 'executed' && !this.removed ? { id: 'ta1', name: this.name, role: 'reviewer', purpose: 'Reviews finished Slices.' } : null;
        return reply(200, { approval: { id: 'r1', status: this.status, error: null, agent } });
    }
}

type StartAnswer = { ok: true; held?: true } | { ok: false; reason: string };
interface MachineState {
    tynn: Tynn; disk: string | null; agents: Array<{ id: string; ws: string; name: string }>; writes: string[];
    credential: string | null; person: string | null; now: number; held: boolean; open: boolean; diskFull: boolean;
}
/** One machine: its disk and its agents outlive a run of Genie; `run()` is one genie-host over them. */
function machine() {
    const s: MachineState = {
        tynn: new Tynn(), disk: null, agents: [{ id: 'a-planner', ws: 'w1', name: 'planner' }], writes: [],
        credential: 'c1', person: 'person-1', now: Date.UTC(2026, 11, 22, 12), held: false, open: true, diskFull: false,
    };
    const create = vi.fn(async (ws: string, agent: { name: string; purpose: string }) => { s.agents.push({ id: `a-${agent.name}`, ws, name: agent.name }); return { ok: true as const, id: `a-${agent.name}` }; });
    const start = vi.fn(async (_id: string): Promise<StartAnswer> => ({ ok: true }));
    const kept = () => JSON.parse(s.disk ?? '[]') as Array<Record<string, unknown>>;
    const run = () => {
        const approvals = new TynnApprovals({
            tynn: { signedIn: () => s.credential !== null, credentialId: () => s.credential, person: () => s.person, request: (path, init) => s.tynn.request(path, init) },
            workspaceOf: (p) => (p === 'p1' && s.open ? 'w1' : null),
            agentNamed: (ws, name) => s.agents.find((a) => a.ws === ws && a.name === name) ?? null,
            create, start, running: () => false,
            kept: { load: () => JSON.parse(s.disk ?? '[]') as unknown, save: async (rows) => { if (s.diskFull) throw new Error('no space left'); s.disk = JSON.stringify(rows); s.writes.push(s.disk); } },
            held: () => s.held, log: () => {}, now: () => s.now,
        });
        const ports = { deckItems: () => approvals.items(), approvals: { resolve: () => true }, tynnApprovals: approvals, deliverToAgent: async () => true } as unknown as DeckAnswerPorts;
        const press = (optionId: string, item = approvals.items()[0]!) => answerDeck({ kind: 'deck.answer', item: { id: item.id }, optionId, note: '' } as DeckAnswerAction, ports);
        return { press, onChange: (l: () => void) => approvals.onChange(l), tick: () => approvals.tick(), items: () => approvals.items(), options: () => approvals.items().map((i) => (i.answer.kind === 'inline' ? i.answer.options.map((o) => o.label) : [])) };
    };
    return Object.assign(s, { create, start, kept, run });
}

describe('an Approve whose answer was lost still ends with its agent started', () => {
    it.each([['a timeout', 'timeout' as const], ['a 503', 503 as const]])('%s: the next list says it is decided, Tynn is asked again, and it starts once', async (_what, lose) => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.tynn.lose = lose;
        await expect(g.press('approve')).rejects.toThrow(/may not have arrived|did not take your answer/);
        expect(m.tynn.status).toBe('executed');
        expect(m.start).not.toHaveBeenCalled();
        m.tynn.lose = null;
        await g.tick();
        expect(m.tynn.posts).toEqual([APPROVE, APPROVE]);
        expect(m.create).toHaveBeenCalledExactlyOnceWith('w1', { name: 'reviewer', purpose: 'Reviews finished Slices.' });
        expect(m.start).toHaveBeenCalledExactlyOnceWith('a-reviewer');
        expect(g.items()).toEqual([]);
        // Over: nothing is asked or started again, now or after a restart.
        await g.tick();
        const next = m.run();
        await next.tick();
        expect(m.tynn.posts).toHaveLength(2);
        expect(m.start).toHaveBeenCalledOnce();
        expect(m.tynn.made).toBe(1);
        expect(m.kept()).toEqual([]);
    });

    it('Genie quits before the answer: the next start of Genie finishes it', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.tynn.lose = 'timeout';
        await g.press('approve').catch(() => {});
        m.tynn.lose = null;
        const next = m.run();
        await next.tick();
        expect(m.create).toHaveBeenCalledOnce();
        expect(m.start).toHaveBeenCalledExactlyOnceWith('a-reviewer');
        expect(next.items()).toEqual([]);
    });

    it('Genie quits after Tynn answered, before the start: the agent it had made is started, not made again', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        // The quit: the start never returns.
        m.start.mockImplementationOnce(() => new Promise<StartAnswer>(() => {}));
        void g.press('approve');
        await vi.waitFor(() => expect(m.start).toHaveBeenCalledOnce());
        const next = m.run();
        await next.tick();
        expect(m.create).toHaveBeenCalledOnce();
        expect(m.start).toHaveBeenCalledTimes(2);
        expect(m.agents.filter((a) => a.name === 'reviewer')).toHaveLength(1);
        expect(m.kept()).toEqual([]);
    });

    it('THE ITEM IS GONE WHEN TYNN HAS THE ANSWER, and is said to be, while its agent is still starting (Tynn #1255)', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        const heard: number[] = [];
        g.onChange(() => heard.push(g.items().length));
        m.start.mockImplementationOnce(() => new Promise<StartAnswer>(() => {}));
        void g.press('approve');
        await vi.waitFor(() => expect(m.start).toHaveBeenCalledOnce());
        expect(heard).toEqual([0]);
    });

    it('it is on disk before it is sent; and what cannot be written is not sent', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        const request = m.tynn.request.bind(m.tynn);
        let atSend: string | null = null;
        m.tynn.request = async (path, init) => { if (init.method === 'POST') atSend = m.disk; return request(path, init); };
        m.diskFull = true;
        await expect(g.press('approve')).rejects.toThrow('could not write your answer down, so nothing was sent');
        expect(m.tynn.posts).toEqual([]);
        expect(g.items()[0]!.why).toContain('no space left');
        m.diskFull = false;
        await g.press('approve');
        expect(atSend).toContain('"id":"r1"');
        expect(m.start).toHaveBeenCalledOnce();
    });

    it('a CLI being checked holds the start: the Approve stays until the agent runs, and nothing is said to be wrong', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.start.mockResolvedValueOnce({ ok: true, held: true });
        await g.press('approve');
        expect(g.items()).toEqual([]);
        expect(m.kept()).toHaveLength(1);
        await m.run().tick();
        expect(m.create).toHaveBeenCalledOnce();
        expect(m.start).toHaveBeenCalledTimes(2);
        expect(m.kept()).toEqual([]);
    });

    it('a list read while the answer is on its way does not ask or start it a second time', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        let go = (): void => {};
        m.start.mockImplementationOnce(() => new Promise<StartAnswer>((done) => { go = () => done({ ok: true }); }));
        const pressed = g.press('approve');
        await vi.waitFor(() => expect(m.start).toHaveBeenCalledOnce());
        await g.tick();
        expect(m.tynn.posts).toHaveLength(1);
        go();
        await pressed;
        expect(m.start).toHaveBeenCalledOnce();
    });

    it('in safe mode nothing starts by itself; it starts when that ends', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.tynn.lose = 503;
        await g.press('approve').catch(() => {});
        m.tynn.lose = null;
        m.held = true;
        const next = m.run();
        await next.tick();
        expect(m.tynn.posts).toHaveLength(1);
        expect(m.start).not.toHaveBeenCalled();
        m.held = false;
        await next.tick();
        expect(m.start).toHaveBeenCalledOnce();
    });
});

describe('what cannot be confirmed is said in the Deck, with Try again', () => {
    /** Approved in Tynn, its answer lost, Genie started again. */
    async function lost(setUp: (m: ReturnType<typeof machine>) => void) {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.tynn.lose = 'timeout';
        await g.press('approve').catch(() => {});
        m.tynn.lose = null;
        setUp(m);
        const next = m.run();
        await next.tick();
        return { m, next };
    }

    it.each([
        ['Tynn cannot be reached', (m: ReturnType<typeof machine>) => { m.tynn.down = true; }, 'network down'],
        ['Tynn answers its list with an error', (m: ReturnType<typeof machine>) => { m.tynn.listStatus = 502; }, 'Tynn answered 502.'],
        ['Tynn answers the repeat with an error', (m: ReturnType<typeof machine>) => { m.tynn.postStatus = 500; }, 'Tynn answered 500.'],
    ])('%s: one notice, the same while it goes on; it starts by itself once Tynn answers', async (_what, setUp, words) => {
        const { m, next } = await lost(setUp);
        const [item] = next.items();
        expect(item).toMatchObject({ title: 'Genie cannot confirm yet that reviewer was approved', workspaceId: 'w1' });
        expect(item!.why).toContain(words);
        expect(item!.why).toContain('It starts by itself once Tynn confirms it');
        expect(isApprovalToast(item!)).toBe(true);
        expect(next.options()).toEqual([['Try again', 'Dismiss']]);
        await next.tick();
        expect(next.items().map((i) => i.id)).toEqual([item!.id]);
        Object.assign(m.tynn, { down: false, listStatus: 200, postStatus: null });
        await next.tick();
        expect(m.start).toHaveBeenCalledOnce();
        expect(next.items()).toEqual([]);
    });

    it('Try again asks at once; still no answer says so again, with live buttons', async () => {
        const { m, next } = await lost((x) => { x.tynn.postStatus = 500; });
        const first = next.items()[0]!.id;
        await next.press('retry');
        expect(next.items()).toHaveLength(1);
        expect(next.items()[0]!.id).not.toBe(first);
        m.tynn.postStatus = null;
        await next.press('retry');
        expect(m.start).toHaveBeenCalledOnce();
        expect(next.items()).toEqual([]);
    });

    it('a request Tynn no longer gives this person is not asked again every half minute; Try again does', async () => {
        const { m, next } = await lost((x) => { x.tynn.postStatus = 404; });
        expect(next.items()[0]!.why).toBe('Tynn does not say what became of it: the request is no longer yours to answer.');
        const asked = m.tynn.posts.length;
        await next.tick();
        await next.tick();
        expect(m.tynn.posts).toHaveLength(asked);
        await next.press('retry');
        expect(m.tynn.posts).toHaveLength(asked + 1);
    });

    it('Dismiss puts it away for good, also after a restart', async () => {
        const { m, next } = await lost((x) => { x.tynn.postStatus = 500; });
        await next.press('dismiss');
        m.tynn.postStatus = null;
        await next.tick();
        await m.run().tick();
        expect(m.start).not.toHaveBeenCalled();
        expect(m.kept()).toEqual([]);
    });

    it('paired but not connected to Tynn: said after a minute, not while Genie is only starting', async () => {
        const { m, next } = await lost((x) => { x.credential = null; });
        expect(next.items()).toEqual([]);
        m.now += 59_000;
        await next.tick();
        expect(next.items()).toEqual([]);
        m.now += 1_000;
        await next.tick();
        expect(next.items()[0]!.why).toContain('Genie is not connected to Tynn right now.');
        m.credential = 'c1';
        await next.tick();
        expect(m.start).toHaveBeenCalledOnce();
        expect(next.items()).toEqual([]);
    });

    it('an agent that could not start is said again after a restart that cannot start it either, and Try again starts it once', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.start.mockResolvedValue({ ok: false, reason: 'The agent limit is reached.' });
        await g.press('approve');
        const next = m.run();
        await next.tick();
        await next.tick();
        expect(next.items().map((i) => [i.title, i.why])).toEqual([['reviewer is approved in Tynn, but it is not running here', 'The agent limit is reached.']]);
        expect(m.start).toHaveBeenCalledTimes(2);
        let go = (): void => {};
        m.start.mockImplementationOnce(() => new Promise<StartAnswer>((done) => { go = () => done({ ok: true }); }));
        const again = next.press('retry');
        await vi.waitFor(() => expect(m.start).toHaveBeenCalledTimes(3));
        await next.tick();
        expect(m.start).toHaveBeenCalledTimes(3);
        go();
        await again;
        expect(m.create).toHaveBeenCalledOnce();
        expect(m.kept()).toEqual([]);
    });
});

describe('nothing starts that the person did not approve', () => {
    it('an Approve that never arrived decides nothing by itself: it waits for the person, before and after a restart', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.tynn.down = true;
        await g.press('approve').catch(() => {});
        m.tynn.down = false;
        await g.tick();
        const next = m.run();
        await next.tick();
        await next.tick();
        expect(m.tynn.posts).toHaveLength(1);
        expect(m.tynn.status).toBe('pending');
        expect(next.items().map((i) => [i.id, i.why])).toEqual([['tynnreq_r1', 'Your approval did not reach Tynn. Answer again.']]);
        await next.press('approve');
        expect(m.start).toHaveBeenCalledOnce();
    });

    it('a lost Decline starts nothing, and is not kept', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.tynn.lose = 'timeout';
        await g.press('decline').catch(() => {});
        m.tynn.lose = null;
        await g.tick();
        await m.run().tick();
        expect(m.tynn.posts).toHaveLength(1);
        expect(m.start).not.toHaveBeenCalled();
        expect(m.writes).toEqual([]);
    });

    it('a Decline after a lost Approve is the last word: nothing starts, also when it is lost too', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.tynn.lose = 'timeout';
        await g.press('approve').catch(() => {});
        await g.press('decline').catch(() => {});
        m.tynn.lose = null;
        await g.tick();
        await m.run().tick();
        expect(m.tynn.status).toBe('executed');
        expect(m.create).not.toHaveBeenCalled();
        expect(m.start).not.toHaveBeenCalled();
        expect(m.kept()).toEqual([]);
    });

    it.each([
        ['declined on tynn.ai meanwhile', { status: 'rejected' as const }, 'reviewer was not created', 'already declined on tynn.ai'],
        ['expired meanwhile', { status: 'expired' as const }, 'reviewer was not created', 'expired'],
        ['removed in Tynn since', { status: 'executed' as const, removed: true }, 'reviewer was not started', 'removed in Tynn since'],
    ])('%s: it says so, and is over', async (_what, state, title, why) => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.tynn.down = true;
        await g.press('approve').catch(() => {});
        Object.assign(m.tynn, { down: false }, state);
        await g.tick();
        expect(m.create).not.toHaveBeenCalled();
        expect(m.start).not.toHaveBeenCalled();
        expect(g.items()).toHaveLength(1);
        expect(g.items()[0]!.title).toBe(title);
        expect(g.items()[0]!.why).toContain(why);
        expect(m.kept()).toEqual([]);
    });

    it('it is asked again only as the person who approved it, and only while its project is open here', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.tynn.lose = 503;
        await g.press('approve').catch(() => {});
        m.tynn.lose = null;
        m.credential = 'c2';
        m.person = 'person-2';
        const next = m.run();
        await next.tick();
        expect([m.tynn.posts.length, next.items()]).toEqual([1, []]);
        m.person = 'person-1';
        m.open = false;
        await next.tick();
        expect([m.tynn.posts.length, next.items()]).toEqual([1, []]);
        m.open = true;
        await next.tick();
        expect(m.start).toHaveBeenCalledOnce();
    });
});

describe('what is kept on disk', () => {
    it('is the request and who approved it, and nothing else: no key, no sign-in, none of the agent\'s instructions', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        await g.press('approve');
        expect(m.writes).toHaveLength(2);
        expect(JSON.parse(m.writes[0]!)).toEqual([{ id: 'r1', digest: 'digest-r1', projectId: 'p1', name: 'reviewer', person: 'person-1', at: m.now }]);
        expect(m.writes[1]).toBe('[]');
    });

    it('is read strictly: a broken row is dropped, a row\'s other words are not carried on, and one a month old is let go', async () => {
        const m = machine();
        const row = { id: 'r1', digest: 'digest-r1', projectId: 'p1', name: 'reviewer', person: 'person-1', at: m.now };
        expect(readKeptApproves([row, { ...row, digest: '' }, { ...row, at: 'now' }, null, 7, { ...row, id: 'r2', token: 'x' }])).toEqual([row, { ...row, id: 'r2' }]);
        expect(readKeptApproves({ rows: [row] })).toEqual([]);
        m.tynn.status = 'executed';
        m.disk = JSON.stringify([{ ...row, at: m.now - 31 * DAY }]);
        await m.run().tick();
        expect(m.tynn.posts).toEqual([]);
        // Control: a day old, it is finished.
        m.disk = JSON.stringify([{ ...row, at: m.now - DAY }]);
        await m.run().tick();
        expect(m.start).toHaveBeenCalledOnce();
    });

    it('genie-host writes it privately, holds it in safe mode, and says when a start is only held', () => {
        const host = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
        const wired = host.slice(host.indexOf('new TynnApprovals({'), host.indexOf('const featureDeckItems'));
        expect(wired).toContain('writeJsonAtomic(tynnApprovesFile, rows, PRIVATE_FILE)');
        expect(wired).toContain('held: safeNow,');
        expect(wired).toContain('if (started?.held) return { ok: true, held: true };');
        expect(wired).toContain('person: () => tynnAccountNow?.savedUserId() ?? null');
    });
});

describe('an agent of that name is already here', () => {
    const drawn = (items: ReturnType<TynnApprovals['items']>) => markupText(renderToStaticMarkup(<ApprovalToastStack view={toastView(toastReducer(EMPTY_TOASTS, { kind: 'items', items, dnd: false }), items)} onAnswer={() => {}} onExpand={() => {}} />));
    const HERE = 'An agent named reviewer is already here. Approving uses that one, with the instructions it has now. No new agent is made.';

    it('the card says so first, before Approve, and no longer says that approving creates it', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        // Control: none is here, and the card says what it always did.
        expect(drawn(g.items())).toContain('Approving creates it, and Genie starts it with its own key');
        expect(drawn(g.items())).not.toContain('already here');
        m.agents.push({ id: 'a-old', ws: 'w1', name: 'reviewer' });
        expect(g.items()[0]!.lines![0]!.text).toBe(HERE);
        const said = drawn(g.items());
        expect(said).toContain(HERE);
        expect(said).not.toContain('Approving creates it');
        expect(said.indexOf(HERE)).toBeLessThan(said.indexOf('Reviews finished Slices.'));
        await g.press('approve');
        expect(m.create).not.toHaveBeenCalled();
        expect(m.start).toHaveBeenCalledExactlyOnceWith('a-old');
    });

    it('one of that name in another workspace is not here', async () => {
        const m = machine();
        m.agents.push({ id: 'a-far', ws: 'w2', name: 'reviewer' });
        const g = m.run();
        await g.tick();
        expect(drawn(g.items())).not.toContain('already here');
    });
});
