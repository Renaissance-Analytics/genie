import { describe, expect, it } from 'vitest';
import { readTynnBoard, runTynnBoardAction, type TynnBoardPorts } from '../src/main/tynn-board-client.js';
import { ADA, BOT, boardJson, card, sliceJson } from './tynn-board-fixture.js';

/**
 * THE BOARD TALKS TO TYNN'S PM DOORS (PM GC-1, Tynn #1099; workspace-ux 0.15.0): GET /board?repo=all or
 * /repos/{id}/board, a Slice's verbs at /slices/{id}/{verb}, a release's at /releases/{id}/{verb}, a task's at
 * /tasks/{id}/{verb} — through the person's pairing, for the WORKSPACE's own project. The old /stories and /versions
 * paths answer 410 now; nothing here calls them.
 */
type Call = { path: string; method: string; body: unknown };
function ports(answers: Array<{ status: number; body: unknown }> = [{ status: 200, body: {} }], opts: { signedIn?: boolean } = {}) {
    const calls: Call[] = [];
    let i = 0;
    const p: TynnBoardPorts = {
        signedIn: () => opts.signedIn !== false,
        projectFor: (ws) => (ws === 'ws1' ? 'p1' : null),
        request: async (path, init) => {
            calls.push({ path, method: init.method, body: init.body ?? null });
            const a = answers[Math.min(i++, answers.length - 1)]!;
            return { ok: a.status < 300, status: a.status, json: async () => a.body };
        },
    };
    return { p, calls };
}
const REFUSAL = { refused: true, code: 'wip_limit', message: 'genie is at its WIP limit (3 of 3).', rule: { scope: 'repo', key: 'wip.limit' }, missing: [], fix: { who: 'maintainer' } };

describe('reading the board', () => {
    it('the whole project\'s board by default; one repository\'s when the scope names it; narrowed by release and lens', async () => {
        const { p, calls } = ports([{ status: 200, body: boardJson([card('r', 'ready')]) }]);
        const r = await readTynnBoard(p, 'ws1', {});
        expect(calls.map((c) => [c.method, c.path])).toEqual([['GET', '/api/v1/projects/p1/board?repo=all']]);
        expect(r.ok && r.view.columns[0]!.cards[0]!.id).toBe('r');
        const one = ports([{ status: 200, body: boardJson([]) }]);
        await readTynnBoard(one.p, 'ws1', { repo: 'repo1', lens: 'attention', release: 'r1' });
        expect(one.calls[0]!.path).toBe('/api/v1/projects/p1/repos/repo1/board?release=r1&lens=attention');
    });

    it('a lens Tynn does not know is not sent', async () => {
        const { p, calls } = ports([{ status: 200, body: boardJson([]) }]);
        await readTynnBoard(p, 'ws1', { lens: 'everything' as never });
        expect(calls[0]!.path).toBe('/api/v1/projects/p1/board?repo=all');
    });

    it('not linked or not signed in: says so and asks Tynn nothing', async () => {
        const a = ports();
        expect(await readTynnBoard(a.p, 'ws-x', {})).toMatchObject({ ok: false, state: 'not-linked' });
        const b = ports([], { signedIn: false });
        expect(await readTynnBoard(b.p, 'ws1', {})).toMatchObject({ ok: false, state: 'signed-out' });
        expect([...a.calls, ...b.calls]).toEqual([]);
    });

    it('an answer that is not a board.v1 is an error, never an empty board (an old Tynn\'s stories board included)', async () => {
        const { p } = ports([{ status: 200, body: { level: 'stories', stories: [] } }]);
        expect(await readTynnBoard(p, 'ws1', {})).toMatchObject({ ok: false, state: 'error' });
    });

    it('a focus reads the card\'s Slice (GET /slices/{id}) beside the board; one Tynn will not show is said, the board stays', async () => {
        const { p, calls } = ports([{ status: 200, body: boardJson([card('s1', 'running')]) }, { status: 200, body: sliceJson('s1') }]);
        const r = await readTynnBoard(p, 'ws1', { focus: 'slice:s1' });
        expect(calls[1]).toMatchObject({ method: 'GET', path: '/api/v1/projects/p1/slices/s1' });
        expect(r.ok && r.detail?.title).toBe('Pull <the> board');
        const gone = ports([{ status: 200, body: boardJson([]) }, { status: 404, body: null }]);
        const g = await readTynnBoard(gone.p, 'ws1', { focus: 'slice:s1' });
        expect(g.ok && g.detail).toBeNull();
        expect(g.ok && g.detailRefused).toMatch(/did not show/);
    });
});

describe('acting', () => {
    it('a Slice verb POSTs to /slices/{id}/{verb}; one with no reason to give sends no body', async () => {
        const { p, calls } = ports();
        expect(await runTynnBoardAction(p, 'ws1', { action: 'slice.run', ids: { sliceId: 's1' } })).toEqual({ ok: true });
        expect(calls).toEqual([{ method: 'POST', path: '/api/v1/projects/p1/slices/s1/run', body: null }]);
    });

    it('a verb Tynn wants a reason for sends it; without one it is refused here and nothing is sent', async () => {
        const { p, calls } = ports();
        await runTynnBoardAction(p, 'ws1', { action: 'slice.block', ids: { sliceId: 's1' }, body: { reason: 'Waiting on the API' } });
        expect(calls).toEqual([{ method: 'POST', path: '/api/v1/projects/p1/slices/s1/block', body: { reason: 'Waiting on the API' } }]);
        const none = ports();
        expect(await runTynnBoardAction(none.p, 'ws1', { action: 'slice.cancel', ids: { sliceId: 's1' } })).toMatchObject({ ok: false, state: 'error', reason: expect.stringMatching(/reason/i) });
        expect(none.calls).toEqual([]);
    });

    it('New proposes a Slice: POST /slices with its title, description and release', async () => {
        const { p, calls } = ports([{ status: 201, body: sliceJson('s9') }]);
        await runTynnBoardAction(p, 'ws1', { action: 'slice.propose', ids: {}, body: { title: 'Pull next', description: 'Run the oldest', release_id: 'r1' } });
        expect(calls).toEqual([{ method: 'POST', path: '/api/v1/projects/p1/slices', body: { title: 'Pull next', description: 'Run the oldest', release_id: 'r1' } }]);
        const none = ports();
        expect((await runTynnBoardAction(none.p, 'ws1', { action: 'slice.propose', ids: {}, body: { title: ' ' } })).ok).toBe(false);
        expect(none.calls).toEqual([]);
    });

    it('claim and unclaim POST with no body; assign sends the claimant; the claimant list is read', async () => {
        const { p, calls } = ports([{ status: 200, body: {} }, { status: 200, body: {} }, { status: 200, body: {} }, { status: 200, body: { claimants: [ADA, BOT] } }]);
        await runTynnBoardAction(p, 'ws1', { action: 'slice.claim', ids: { sliceId: 's1' } });
        await runTynnBoardAction(p, 'ws1', { action: 'slice.unclaim', ids: { sliceId: 's1' } });
        await runTynnBoardAction(p, 'ws1', { action: 'slice.assign', ids: { sliceId: 's1' }, body: { type: 'agent', id: 'a1' } });
        const list = await runTynnBoardAction(p, 'ws1', { action: 'board.claimants', ids: {} });
        expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
            ['POST', '/api/v1/projects/p1/slices/s1/claim', null],
            ['POST', '/api/v1/projects/p1/slices/s1/unclaim', null],
            ['POST', '/api/v1/projects/p1/slices/s1/assign', { assignee_type: 'agent', assignee_id: 'a1' }],
            ['GET', '/api/v1/projects/p1/claimants', null],
        ]);
        expect(list).toEqual({ ok: true, claimants: [ADA, BOT] });
    });

    it('a release\'s and a task\'s verbs reach their own doors', async () => {
        const { p, calls } = ports();
        await runTynnBoardAction(p, 'ws1', { action: 'release.edit', ids: { releaseId: 'r1' }, body: { title: 'Now' } });
        await runTynnBoardAction(p, 'ws1', { action: 'task.done', ids: { taskId: 't1' } });
        expect(calls.map((c) => c.path)).toEqual(['/api/v1/projects/p1/releases/r1', '/api/v1/projects/p1/tasks/t1/done']);
    });

    it('a refused verb (422 slice.refusal) comes back in Tynn\'s words', async () => {
        const { p } = ports([{ status: 422, body: REFUSAL }]);
        expect(await runTynnBoardAction(p, 'ws1', { action: 'slice.run', ids: { sliceId: 's1' } })).toEqual({
            ok: false, state: 'transition-refused', reason: 'genie is at its WIP limit (3 of 3).',
            code: 'wip_limit', rule: { scope: 'repo', key: 'wip.limit' }, missing: [], fix: { who: 'maintainer' },
        });
    });

    it('an action the board does not offer — an old story/version one, a contract gap, a drop — is refused here and never sent', async () => {
        const { p, calls } = ports();
        for (const action of ['story.start', 'version.release', 'release.detail', 'board.pull']) {
            expect(await runTynnBoardAction(p, 'ws1', { action, ids: { sliceId: 's1' }, body: { status: 'done', order: 0 } }), action).toMatchObject({ ok: false, state: 'error' });
        }
        expect(await runTynnBoardAction(p, 'ws1', { action: 'slice.detail', ids: { sliceId: 's1' } })).toMatchObject({ ok: false });
        expect(calls).toEqual([]);
    });
});
