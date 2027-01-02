import { describe, expect, it } from 'vitest';
import { agentArchive, type AgentArchivePorts } from '../src/main/agent-archive.js';

/**
 * WHAT IS OWED TO TYNN AFTER A DELETE (Tynn #1275), the rules that no click shows by itself: over a list in memory and a Tynn
 * that answers one agent. The whole way, with the real registry, vault and files, is agent-delete-1275.test.ts.
 */
interface Sent { readonly status: string; readonly expected_revision: number; readonly change_id: string }
function setUp() {
    const s = {
        text: null as string | null, user: 'user-7' as string | null, account: 200, agents: 200, revision: 4, remote: 'active', registered: false, taken: false,
        /** Run when the archive is asked for, before its answer. */ atArchive: (): void => {}, sent: [] as Sent[], asked: 0, ids: 0,
        /** The disk takes no write. */ full: false, timers: new Set<() => void>(),
    };
    const answer = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });
    const tynn = {
        status: () => ({ signedIn: s.user !== null }), userId: () => s.user,
        request: async (path: string, init: { method: string; body?: unknown }) => {
            s.asked++;
            if (path === '/api/v1/me') return answer(s.account, s.account === 200 ? { id: s.user } : {});
            if (s.agents !== 200) return answer(s.agents, {});
            if (init.method === 'GET') return answer(200, { project_id: 'project-42', agents: [{ id: 'remote-1', name: 'atlas', external_id: 'agent_a', status: s.remote, config: null, revision: s.revision, tokens: [] }] });
            s.sent.push(init.body as Sent);
            s.atArchive();
            s.remote = 'archived';
            return answer(200, { agent: {} });
        },
    };
    const open = () => agentArchive({
        file: { read: async () => s.text, write: async (text: string) => { if (s.full) throw new Error('ENOSPC'); s.text = text; }, setAside: async () => { s.text = null; } } as unknown as AgentArchivePorts['file'],
        tynn: () => tynn as never,
        placeOf: async () => ({ userId: 'user-7', projectId: 'project-42', remoteId: 'remote-1' }), placeTaken: async () => s.taken, projectOf: async () => 'project-42',
        registered: () => s.registered, putBack: async () => null, restored: async () => {}, schedule: (_ms, run) => { s.timers.add(run); return () => { s.timers.delete(run); }; }, now: () => 1_000, newId: () => `id-${++s.ids}`, onChange: () => {},
    });
    const waiting = (): Array<{ state: string; sending?: { changeId: string; revision: number } }> => (JSON.parse(s.text ?? '{"agents":[]}') as { agents: never[] }).agents;
    const atlas = { id: 'agent_a', workspaceId: 'ws', name: 'atlas', provider: 'claude' };
    return { s, open, waiting, atlas };
}
const lost = (): never => { throw new Error('the connection closed'); };

describe('what is owed to Tynn after a Delete', () => {
    it('the change is on disk, with its name and revision, before Tynn is asked', async () => {
        const { s, open, waiting, atlas } = setUp(), archive = open();
        let then: unknown = null;
        s.atArchive = () => { then = waiting(); };
        (await archive.begin(atlas)).done(); await archive.settle();
        expect(s.sent).toEqual([{ status: 'archived', expected_revision: 4, change_id: expect.any(String) as string }]);
        expect(then).toMatchObject([{ state: 'sending', sending: { changeId: s.sent[0]!.change_id, revision: 4 } }]);
        expect(waiting()).toEqual([]);
    });
    it('an answer that never came: the same name and revision again, after a restart too, whatever Tynn counts by then', async () => {
        const { s, open, waiting, atlas } = setUp(), archive = open();
        s.atArchive = lost;
        (await archive.begin(atlas)).done(); await archive.settle();
        expect(waiting()).toMatchObject([{ state: 'no-answer' }]);
        const before = [...s.sent];
        s.atArchive = () => {}; s.revision = 9;
        await open().settle();
        expect(s.sent, 'asked once more').toHaveLength(before.length + 1);
        for (const again of s.sent) expect(again).toEqual(before[0]);
        expect(waiting()).toEqual([]);
    });
    it.each(['registered', 'taken'] as const)('used on this computer again (%s): it is owed no more, and Tynn is not asked', async (how) => {
        const { s, open, waiting, atlas } = setUp(), archive = open();
        s.user = null;
        (await archive.begin(atlas)).done(); await archive.settle();
        expect(waiting()).toMatchObject([{ state: 'signed-out' }]);
        s.user = 'user-7'; s[how] = true; s.asked = 0;
        await archive.settle();
        expect(waiting()).toEqual([]);
        expect(s.asked).toBe(0);
    });
    it('a new agent of that name: owed no more at once, before anything is looked at', async () => {
        const { s, open, waiting, atlas } = setUp(), archive = open();
        s.user = null;
        (await archive.begin(atlas)).done(); await archive.settle();
        await archive.usedAgain('ws', 'Atlas');
        expect(waiting()).toEqual([]);
        expect(s.sent).toEqual([]);
    });
    it('a new agent of that name by somebody who may not decide about it: refused, and it is owed as before (Tynn #1832)', async () => {
        const { s, open, waiting, atlas } = setUp(), archive = open();
        s.user = null;
        (await archive.begin(atlas)).done(); await archive.settle();
        expect(await archive.usedAgain('ws', 'Atlas', true)).toBe('An agent named Atlas is being archived. The owner of this computer decides about that first.');
        expect(waiting()).toMatchObject([{ state: 'signed-out' }]);
        expect(await archive.usedAgain('ws', 'bolt', true), 'another name').toBeNull();
        expect(await archive.usedAgain('other', 'atlas', true), 'another workspace').toBeNull();
        expect(await archive.usedAgain('ws', 'Atlas')).toBeNull();
        expect(waiting()).toEqual([]);
    });
    it('a delete that did not happen: nothing is owed', async () => {
        const { open, waiting, atlas } = setUp(), archive = open();
        const begun = await archive.begin(atlas);
        expect(waiting()).toHaveLength(1);
        await begun.undo();
        expect(waiting()).toEqual([]);
    });
    it('a delete that did not happen, and that cannot be written off either: looked at again by itself, and never sent', async () => {
        const { s, open, waiting, atlas } = setUp(), archive = open();
        const begun = await archive.begin(atlas);
        s.registered = true; s.full = true;
        await expect(begun.undo()).rejects.toThrow('ENOSPC');
        await new Promise((turn) => { setImmediate(turn); });
        expect(waiting()).toHaveLength(1);
        expect(s.timers.size).toBe(1);
        s.full = false;
        for (const run of s.timers) run();
        await new Promise((turn) => { setImmediate(turn); });
        expect(waiting()).toEqual([]);
        expect(s.sent).toEqual([]);
    });
    it('a refusal while the account itself is refused is an ended sign-in: it waits. While the account stands, this person may not', async () => {
        const { s, open, waiting, atlas } = setUp(), archive = open();
        s.user = null;
        (await archive.begin(atlas)).done(); await archive.settle();
        s.user = 'user-7'; s.agents = 404; s.account = 404;
        await archive.settle();
        expect(waiting()).toMatchObject([{ state: 'no-answer' }]);
        s.account = 200;
        await archive.settle();
        expect(waiting()).toMatchObject([{ state: 'not-allowed' }]);
        expect(s.sent).toEqual([]);
    });
});
