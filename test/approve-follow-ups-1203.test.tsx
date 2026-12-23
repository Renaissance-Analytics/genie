import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_TOASTS, toastReducer, toastView } from '../src/core/approval-toasts.js';
import { answerDeck, type DeckAnswerAction, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { readKeptFile, TynnApprovals } from '../src/main/tynn-approvals.js';
import { ApprovalToastStack } from '../src/renderer/components/ApprovalToasts.js';
import { MobileShell } from '../src/renderer/components/MobileShell.js';

/**
 * FOUR FOLLOW-UPS TO AN APPROVE THAT IS CARRIED TO ITS END (Tynn #1203, after #1196): its notice takes no note, it is over once
 * its agent is seen running, a full list proves nothing about a request it lacks, and what is let go is in the log.
 * The real Deck answer over the real class, and a Tynn that lists the 50 oldest of what waits. Names are fixtures.
 */
const DAY = 24 * 3_600_000;
const NOT_RUNNING = 'reviewer is approved in Tynn, but it is not running here';
const requestRow = (id: string, over: Record<string, unknown> = {}) => ({
    id, kind: 'agent', project_id: 'p1', digest: `digest-${id}`, requested_at: '2026-12-22T10:00:00Z',
    agent_request: { name: 'reviewer', agent: 'planner', role: 'Reviewer', reason: 'Two Slices wait.', description: 'Reviews finished Slices.', note: '', can: ['reading the project'], cannot: ['managing releases'] },
    ...over,
});
/** Older requests, of a project that is not open here: they fill Tynn's list and show nothing. */
const older = (n: number) => Array.from({ length: n }, (_, i) => requestRow(`old${i}`, { project_id: 'p2' }));

type Started = { ok: true; held?: true } | { ok: false; reason: string };
/** One machine: its disk, its agents and Tynn outlive a run of Genie; `run()` is one genie-host over them. */
function machine() {
    const s = {
        disk: '[]', saves: 0, unreadable: null as string | null, now: Date.UTC(2026, 11, 22, 12), log: [] as string[],
        agents: [{ id: 'a-planner', ws: 'w1', name: 'planner' }], running: new Set<string>(),
        // Tynn: what waits (oldest first), how r1 stands, whether it can be reached, and another body for its list.
        rows: [requestRow('r1')] as unknown[], status: 'pending', down: false, body: undefined as unknown, posts: 0,
    };
    const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
    const request = async (path: string, init: { method: string }) => {
        if (init.method === 'POST') s.posts += 1;
        if (s.down) throw new Error('network down');
        if (init.method === 'GET') return reply(s.body === undefined ? { approvals: s.rows.slice(0, 50) } : s.body);
        if (s.status === 'pending') { s.status = path.endsWith('/approve') ? 'executed' : 'rejected'; s.rows = s.rows.filter((r) => (r as { id?: string }).id !== 'r1'); }
        return reply({ approval: { id: 'r1', status: s.status, error: null, agent: s.status === 'executed' ? { name: 'reviewer', purpose: 'Reviews finished Slices.' } : null } });
    };
    const start = vi.fn(async (id: string): Promise<Started> => { s.running.add(id); return { ok: true }; });
    const kept = () => JSON.parse(s.disk) as Array<Record<string, unknown>>;
    const run = () => {
        const approvals = new TynnApprovals({
            tynn: { signedIn: () => true, credentialId: () => 'c1', person: () => 'person-1', request },
            workspaceOf: (p) => (p === 'p1' ? 'w1' : null),
            agentNamed: (ws, name) => s.agents.find((a) => a.ws === ws && a.name === name) ?? null,
            create: async (ws, agent) => { s.agents.push({ id: `a-${agent.name}`, ws, name: agent.name }); return { ok: true, id: `a-${agent.name}` }; },
            start, running: (id) => s.running.has(id),
            kept: { load: () => { if (s.unreadable !== null) throw new Error(s.unreadable); return JSON.parse(s.disk) as unknown; }, save: async (rows) => { s.saves += 1; s.disk = JSON.stringify(rows); } },
            held: () => false, log: (line) => { s.log.push(line); }, now: () => s.now,
        });
        const ports = { deckItems: () => approvals.items(), approvals: { resolve: () => true }, tynnApprovals: approvals, deliverToAgent: async () => true } as unknown as DeckAnswerPorts;
        const press = (optionId: string) => answerDeck({ kind: 'deck.answer', item: { id: approvals.items()[0]!.id }, optionId, note: '' } as DeckAnswerAction, ports);
        return { approvals, press, tick: () => approvals.tick(), titles: () => approvals.items().map((i) => i.title) };
    };
    return Object.assign(s, { start, kept, run });
}
type Machine = ReturnType<typeof machine>;
const REFUSED: Started = { ok: false, reason: 'The agent limit is reached.' };

/** Approved in Tynn, and its agent could not be started: the notice is up. */
async function notRunning() {
    const m = machine();
    const g = m.run();
    await g.tick();
    m.start.mockResolvedValueOnce(REFUSED);
    await g.press('approve');
    expect(g.titles()).toEqual([NOT_RUNNING]);
    expect(m.kept()).toHaveLength(1);
    return { m, g };
}
/** The Approve never arrived: Tynn was away, and Genie was started again. */
async function neverArrived(then: (m: Machine) => void) {
    const m = machine();
    const g = m.run();
    await g.tick();
    m.down = true;
    await g.press('approve').catch(() => {});
    m.down = false;
    then(m);
    const next = m.run();
    await next.tick();
    return { m, next };
}

describe('(a) a notice takes no note', () => {
    const drawn = (items: ReturnType<TynnApprovals['items']>) => [
        renderToStaticMarkup(<ApprovalToastStack view={toastView(toastReducer(EMPTY_TOASTS, { kind: 'items', items, dnd: false }), items)} onAnswer={() => {}} onExpand={() => {}} />),
        renderToStaticMarkup(<MobileShell host="test" locked={false} refusal={null} items={items} answering={null} onAnswer={() => {}} onDisconnect={() => {}} />),
    ];

    it('Try again is offered with no box to type in, on the toast and on a phone; the request itself has one', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        for (const html of drawn(g.approvals.items())) expect(html).toContain('data-approval-note');
        const { g: left } = await notRunning();
        const { next: unconfirmed } = await neverArrived((x) => { x.down = true; });
        for (const items of [left.approvals.items(), unconfirmed.approvals.items()]) {
            for (const html of drawn(items)) {
                expect(html).toContain('data-approval-option="retry"');
                expect(html).not.toContain('data-approval-note');
            }
        }
    });
});

describe('(b) an approved agent seen running is the end of its Approve', () => {
    it('started by hand: the notice and the kept Approve go, and the next Genie does not start it again', async () => {
        const { m, g } = await notRunning();
        m.running.add('a-reviewer');
        // Another agent's session changed: nothing to look at.
        await g.approvals.seen('planner');
        expect(g.titles()).toEqual([NOT_RUNNING]);
        await g.approvals.seen('reviewer');
        expect(g.titles()).toEqual([]);
        expect(m.kept()).toEqual([]);
        // The person stops it; Genie starts again.
        m.running.clear();
        await m.run().tick();
        expect(m.start).toHaveBeenCalledOnce();
        expect(m.posts).toBe(1);
    });

    it('after a restart too, while Tynn cannot be reached', async () => {
        const { m } = await notRunning();
        m.down = true;
        const next = m.run();
        await next.tick();
        expect(next.titles()).toHaveLength(1);
        m.running.add('a-reviewer');
        await next.tick();
        expect(next.titles()).toEqual([]);
        expect(m.kept()).toEqual([]);
        m.running.clear();
        m.down = false;
        await next.tick();
        expect(m.start).toHaveBeenCalledOnce();
    });

    it('a start that was only held is over once it runs', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.start.mockResolvedValueOnce({ ok: true, held: true });
        await g.press('approve');
        expect(m.kept()).toHaveLength(1);
        m.running.add('a-reviewer');
        await g.approvals.seen();
        expect(m.kept()).toEqual([]);
        m.running.clear();
        await m.run().tick();
        expect(m.start).toHaveBeenCalledOnce();
    });

    it('an agent that never ran keeps both, whatever else runs, and the next Genie starts it', async () => {
        const { m, g } = await notRunning();
        m.agents.push({ id: 'a-far', ws: 'w2', name: 'reviewer' });
        for (const id of ['a-planner', 'a-far']) m.running.add(id);
        await g.approvals.seen();
        await g.tick();
        expect(g.titles()).toEqual([NOT_RUNNING]);
        expect(m.kept()).toHaveLength(1);
        await m.run().tick();
        expect(m.start).toHaveBeenCalledTimes(2);
        expect(m.kept()).toEqual([]);
    });

    it('an Approve Tynn has not confirmed stays, though an agent of that name runs here', async () => {
        const { m, next } = await neverArrived((x) => { x.down = true; x.agents.push({ id: 'a-old', ws: 'w1', name: 'reviewer' }); x.running.add('a-old'); });
        await next.approvals.seen();
        expect(m.kept()).toHaveLength(1);
        expect(next.titles()).toEqual(['Genie cannot confirm yet that reviewer was approved']);
    });

    it('a start still on its way is not taken for one that runs', async () => {
        const { m, g } = await notRunning();
        let end = (_: Started): void => {};
        m.start.mockImplementationOnce((id) => { m.running.add(id); return new Promise<Started>((done) => { end = done; }); });
        const again = g.press('retry');
        await vi.waitFor(() => expect(m.start).toHaveBeenCalledTimes(2));
        await g.approvals.seen();
        m.running.clear();
        end(REFUSED);
        await again;
        expect(g.titles()).toEqual([NOT_RUNNING]);
        expect(m.kept()).toHaveLength(1);
    });

    it('genie-host looks whenever a session changes', () => {
        const host = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
        expect(host).toContain('host.subscribe((id) => { void tynnApprovals.seen(hostRegistry.find(id)?.name); });');
        expect(host).toContain('running: (agentId) => host.probe(agentId as AgentId)?.running === true,');
    });
});

describe('(c) Tynn lists at most 50: a request a full list lacks is not known to be decided', () => {
    it('it is not sent again by itself, which would decide it; it is said, and comes back once it is listed', async () => {
        const { m, next } = await neverArrived((x) => { x.rows = [...older(50), requestRow('r1')]; });
        expect(m.posts).toBe(1);
        expect(m.status).toBe('pending');
        expect(next.titles()).toEqual(['Genie cannot confirm yet that reviewer was approved']);
        expect(next.approvals.items()[0]!.why).toContain('does not show every waiting request');
        m.rows = m.rows.slice(10);
        await next.tick();
        expect(next.approvals.items().map((i) => [i.id, i.why])).toEqual([['tynnreq_r1', 'Your approval did not reach Tynn. Answer again.']]);
        expect(m.posts).toBe(1);
    });

    it('one short of full, what it lacks is decided: it is asked about and started', async () => {
        const { m } = await neverArrived((x) => { x.status = 'executed'; x.rows = older(49); });
        expect(m.posts).toBe(2);
        expect(m.start).toHaveBeenCalledOnce();
    });

    it('a request on the Deck stays when a full list lacks it, and leaves when a list that is not full does', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        m.rows = older(50);
        await g.tick();
        expect(g.titles()).toHaveLength(1);
        m.rows = older(49);
        await g.tick();
        expect(g.titles()).toEqual([]);
    });

    it('what Tynn already said is approved is started, however full the list', async () => {
        const { m } = await notRunning();
        m.rows = older(50);
        const next = m.run();
        await next.tick();
        expect(m.start).toHaveBeenCalledTimes(2);
        expect(next.titles()).toEqual([]);
        expect(m.kept()).toEqual([]);
    });

    it('rows Genie cannot read count too, one with a piece missing is still listed, and no list at all proves nothing', async () => {
        for (const set of [(x: Machine) => { x.rows = Array.from({ length: 50 }, () => ({ id: 'x', kind: 'ruleset' })); }, (x: Machine) => { x.rows = [requestRow('r1', { digest: null })]; }, (x: Machine) => { x.body = { message: 'ok' }; }]) {
            const { m } = await neverArrived(set);
            expect(m.posts).toBe(1);
            expect(m.status).toBe('pending');
        }
    });

    it('the activity log is told so: only what was answered here, or is Genie\'s own notice, is known to have left', async () => {
        const m = machine();
        const g = m.run();
        await g.tick();
        expect(g.approvals.isRead('tynnreq_other')).toBe(true);
        m.rows = [requestRow('r1'), ...older(60)];
        await g.press('approve');
        await g.tick();
        expect(['tynnreq_r1', 'tynnreq_left_reviewer_1_1', 'tynnreq_other'].map((id) => g.approvals.isRead(id))).toEqual([true, true, false]);
        const host = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
        expect(host).toContain('tynnApprovals.isRead(id)');
    });
});

describe('(d) what is let go is in the log', () => {
    const row = (m: Machine, over: object = {}) => ({ id: 'r1', digest: 'digest-r1', projectId: 'p1', name: 'reviewer', person: 'person-1', at: m.now, ...over });

    it('an Approve let go after 30 days, by name and request, and once', async () => {
        const m = machine();
        m.disk = JSON.stringify([row(m, { at: m.now - 31 * DAY }), row(m, { id: 'r2', name: 'writer', at: m.now - DAY })]);
        m.run();
        expect(m.log).toHaveLength(1);
        expect(m.log[0]).toMatch(/reviewer.*r1.*30 days/);
        await vi.waitFor(() => expect(m.kept().map((k) => k.id)).toEqual(['r2']));
        m.run();
        expect(m.log).toHaveLength(1);
    });

    it('a file that cannot be read, is no list, or has a broken row; it is left as it is, and Genie goes on', async () => {
        const m = machine();
        m.unreadable = 'Unexpected end of JSON input';
        const g = m.run();
        expect(m.log.join()).toMatch(/could not be read.*Unexpected end of JSON input/);
        await g.tick();
        expect(g.titles()).toHaveLength(1);
        m.unreadable = null;
        m.log.length = 0;
        m.disk = '{"rows":[]}';
        m.run();
        expect(m.log.join()).toMatch(/could not be read.*not a list/);
        m.log.length = 0;
        m.disk = JSON.stringify([row(m), row(m, { digest: '' }), null]);
        m.run();
        expect(m.log.join()).toMatch(/2 .*piece missing/);
        expect(m.saves).toBe(0);
        // Control: a whole file says nothing.
        m.log.length = 0;
        m.disk = JSON.stringify([row(m)]);
        m.run();
        expect(m.log).toEqual([]);
    });

    it('no file is nothing kept; a broken one is not', () => {
        const dir = mkdtempSync(join(tmpdir(), 'approves-'));
        try {
            const file = join(dir, 'tynn-approves.json');
            expect(readKeptFile(file)).toEqual([]);
            writeFileSync(file, '[{"id":"r1"}]');
            expect(readKeptFile(file)).toEqual([{ id: 'r1' }]);
            writeFileSync(file, '[{"id":');
            expect(() => readKeptFile(file)).toThrow();
            expect(readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8')).toContain('load: () => readKeptFile(tynnApprovesFile)');
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});
