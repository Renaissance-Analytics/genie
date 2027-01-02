import { describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { agentSyncQueue, type SyncFile } from '../src/main/agent-sync-queue.js';
import { agentTynn, type Config } from './support/agent-tynn-stand-in.js';

/*
 * AN AGENT SETTING CHANGED IN GENIE ALWAYS REACHES TYNN (Tynn #1005), also when it was changed while signed out and Genie
 * was restarted in between; counts once; never undoes what somebody else changed; and says on the agent's page how it stands.
 * Tynn is the stand-in, with revisions (Tynn #1004) or from before them.
 */

const PATH = '.agents/atlas/AGENT.md';
const agent = (name = 'atlas', over: Partial<AgentRecord> = {}): AgentRecord => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', name, provider: 'claude', instructions: `.agents/${name}/AGENT.md` }), ...over });
/** What an earlier Genie registered for an agent as `agent()` makes it. */
const asRegistered = (name = 'atlas', over: Config = {}): Config => ({ provider: 'claude', instructions: `.agents/${name}/AGENT.md`, permissions: ['all'], mode: 'manual', auto_approve: false, access_scope: 'self', ...over });

function disk(text: string | null = null) {
    const d = { text, writes: 0, aside: [] as string[], broken: null as Error | null, full: false };
    const file: SyncFile = {
        read: async () => { if (d.broken) throw d.broken; return d.text; },
        write: async (t) => { if (d.full) throw new Error('ENOSPC'); d.writes++; d.text = t; },
        setAside: async () => { if (d.text !== null) d.aside.push(d.text); d.text = null; d.broken = null; },
    };
    return Object.assign(d, { file });
}

/** One Genie over a disk, a roster and a Tynn. `restart` is a new one over the same three. */
function genie(t: ReturnType<typeof agentTynn>, roster: AgentRecord[], d = disk(), purposes: Record<string, string> = {}) {
    const timers: Array<{ ms: number; fn: () => void; off: boolean }> = [];
    const applied: Array<Record<string, unknown>> = [];
    /** What the record waits for before it takes a narrower value. */
    const writing: { until: Promise<void> | null } = { until: null };
    const log: string[] = [];
    let ids = 0;
    const bound = { on: true, person: 'user-7' };
    const asleep = new Set<string>();
    const make = () => agentSyncQueue({
        file: d.file,
        agents: () => roster.filter((a) => !asleep.has(a.id)),
        registered: (id) => roster.some((a) => a.id === id),
        bindings: async (a) => (bound.on ? [{ userId: bound.person, projectId: t.project, remoteId: `remote-${a.name}` }] : []),
        purposeOf: async (a) => purposes[a.name] ?? null,
        tynn: () => t.tynn as never,
        applyNarrower: async (id, settings) => { await writing.until; applied.push(settings as Record<string, unknown>); const i = roster.findIndex((a) => a.id === id); roster[i] = { ...roster[i]!, ...settings } as AgentRecord; },
        schedule: (ms, fn) => { const timer = { ms, fn, off: false }; timers.push(timer); return () => { timer.off = true; }; },
        newId: () => `change-${String(++ids).padStart(4, '0')}`,
        log: (line) => log.push(line),
    });
    const g = {
        roster, disk: d, timers, applied, writing, log, bound, asleep, sync: make(),
        set(name: string, over: Partial<AgentRecord>) { const i = roster.findIndex((a) => a.name === name); roster[i] = { ...roster[i]!, ...over }; return g.sync.look('write'); },
        async restart() { g.sync = make(); timers.length = 0; await g.sync.look('start'); },
        async signIn() { t.state.signedIn = true; await g.sync.look('signed-in'); },
        view: (name = 'atlas') => g.sync.view(roster.find((a) => a.name === name)!.id),
        resolve: (key: string, choice: 'mine' | 'tynn', name = 'atlas') => { const a = roster.find((x) => x.name === name)!; const line = g.sync.view(a.id)?.lines?.find((l) => l.key === key); return g.sync.resolve(a, key as never, choice, line?.tynn ?? '', async (settings) => { applied.push(settings as Record<string, unknown>); const i = roster.findIndex((x) => x.id === a.id); roster[i] = { ...roster[i]!, ...settings } as AgentRecord; return { ok: true }; }); },
        /** The one wait that is still running. */
        waits: () => timers.filter((x) => !x.off),
        async fire() { const next = timers.find((x) => !x.off); if (!next) throw new Error('nothing waits'); next.off = true; next.fn(); await g.sync.settled(); },
    };
    return g;
}
const start = async (t = agentTynn(), over: Partial<AgentRecord> = {}, config: Config = {}) => {
    const remote = t.add('atlas', asRegistered('atlas', config));
    const g = genie(t, [agent('atlas', over)]);
    await g.sync.look('start');
    return { t, g, remote };
};

describe('a change reaches Tynn once', () => {
    it('changed while signed out, then a restart, then a sign-in: in Tynn once, with nothing else of Tynn’s touched', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false;
        await g.set('atlas', { model: 'opus' });
        expect(g.view()?.state).toBe('waiting');
        await g.restart();
        expect(g.view()?.state, 'still said after the restart').toBe('waiting');
        expect(t.patches()).toHaveLength(0);
        await g.signIn();
        expect(t.patches()).toHaveLength(1);
        expect(remote.config).toEqual({ ...asRegistered(), model: 'opus' });
        expect(t.revisionsOf(remote.id)).toBe(1);
        expect(g.view()?.state).toBe('synced');
        await g.sync.look('write'); await g.restart(); await g.signIn();
        expect(t.patches(), 'and never again').toHaveLength(1);
    });

    it('a change made before Genie ever heard Tynn’s side is known to be the person’s own', async () => {
        const t = agentTynn(); t.state.signedIn = false;
        const remote = t.add('atlas', asRegistered());
        const g = genie(t, [agent()]);
        await g.sync.look('start');
        await g.set('atlas', { mode: 'automated' });
        await g.restart(); await g.signIn();
        expect(remote.config?.mode).toBe('automated');
        expect(g.view()?.state).toBe('synced');
    });

    it('a crash between the setting and Genie’s own file loses nothing: the next start finds the difference', async () => {
        const { t, g, remote } = await start();
        g.roster[0] = { ...g.roster[0]!, autoApprove: true };
        await g.restart();
        expect(remote.config?.auto_approve).toBe(true);
        expect(t.revisionsOf(remote.id)).toBe(1);
    });

    it('a lost answer: the very same change is sent again, and counts once', async () => {
        const { t, g, remote } = await start();
        t.state.loseAnswer = true;
        await g.set('atlas', { model: 'opus' });
        expect(remote.config?.model, 'it had arrived').toBe('opus');
        expect(g.view()?.state).toBe('waiting');
        await g.restart();
        const [first, second] = t.patches();
        expect(second?.body).toEqual(first?.body);
        expect(first?.body.change_id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
        expect(t.revisionsOf(remote.id)).toBe(1);
        expect(g.view()?.state).toBe('synced');
    });

    it('a lost answer and a new change after it: the first is repeated as it was, then the new one goes', async () => {
        const { t, g, remote } = await start();
        t.state.loseAnswer = true;
        await g.set('atlas', { model: 'opus' });
        t.state.signedIn = false;
        await g.set('atlas', { model: 'haiku' });
        await g.signIn();
        const sent = t.patches().map((c) => [c.body.change_id, c.body.config.model]);
        expect(sent).toEqual([['change-0001', 'opus'], ['change-0001', 'opus'], ['change-0002', 'haiku']]);
        expect(remote.config?.model).toBe('haiku');
        expect(t.revisionsOf(remote.id)).toBe(2);
    });

    it('a lost answer, and somebody else changed the same setting after it had arrived: theirs stays, nothing is asked', async () => {
        const { t, g, remote } = await start();
        t.state.loseAnswer = true;
        await g.set('atlas', { model: 'opus' });
        t.elsewhere(remote, { model: 'sonnet' });
        await g.restart();
        expect(remote.config?.model).toBe('sonnet');
        expect(g.view()?.state).toBe('synced');
    });

    it('changes made while signed out become one, and one put back is not sent', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false;
        await g.set('atlas', { model: 'opus' }); await g.set('atlas', { model: 'haiku' });
        await g.set('atlas', { mode: 'automated' }); await g.set('atlas', { mode: 'manual' });
        await g.signIn();
        expect(t.revisionsOf(remote.id)).toBe(1);
        expect(remote.config).toEqual({ ...asRegistered(), model: 'haiku' });
    });

    it('a model taken off is taken off in Tynn too', async () => {
        const { g, remote } = await start(agentTynn(), { model: 'opus' }, { model: 'opus' });
        const { model: _gone, ...rest } = g.roster[0]!;
        g.roster[0] = rest as AgentRecord;
        await g.sync.look('write');
        expect(remote.config).not.toHaveProperty('model');
        expect(g.view()?.state).toBe('synced');
    });

    it('nothing is sent when Genie’s own file could not be written first', async () => {
        const { t, g } = await start();
        g.disk.full = true;
        await g.set('atlas', { model: 'opus' });
        expect(t.patches()).toHaveLength(0);
        expect(g.view()?.state).toBe('waiting');
        g.disk.full = false;
        await g.fire();
        expect(t.patches()).toHaveLength(1);
    });

    it('what is not a setting asks Tynn nothing', async () => {
        const { t, g } = await start();
        const before = t.calls.length;
        await g.set('atlas', { lastUsedAt: '2026-12-24T00:00:00Z', threadId: 't1', dailyBudgetUsd: 5 });
        expect(t.calls).toHaveLength(before);
    });
});

describe('what is sent', () => {
    it('purpose, skills, MCP servers and IssueWatch go too, and Tynn’s other words about the purpose stay', async () => {
        const t = agentTynn();
        const remote = t.add('atlas', asRegistered(), { purpose: { description: 'Old words.', capabilities: ['maps'] } });
        const purposes = { atlas: 'Old words.' };
        const g = genie(t, [agent()], disk(), purposes);
        await g.sync.look('start');
        purposes.atlas = 'Keeps the maps.';
        await g.set('atlas', { skillsOff: ['zeta', 'alpha'], mcpOff: ['figma'], issueWatch: { delivery: 'next-turn', kinds: ['security.new'] } as never });
        expect(remote.config).toMatchObject({ skills_off: ['alpha', 'zeta'], mcp_off: ['figma'], issue_watch: { delivery: 'next-turn', kinds: ['security.new'] } });
        expect(remote.purpose).toEqual({ description: 'Keeps the maps.', capabilities: ['maps'] });
        expect(g.view()?.state).toBe('synced');
    });

    it('the same IssueWatch setting in another order of words is no difference', async () => {
        const t = agentTynn();
        t.add('atlas', asRegistered('atlas', { issue_watch: { kinds: ['security.new', 'issue.new'], delivery: 'push' }, skills_off: ['b', 'a'] }));
        const g = genie(t, [agent('atlas', { issueWatch: { delivery: 'push', kinds: ['issue.new', 'security.new'] } as never, skillsOff: ['a', 'b'] })]);
        await g.sync.look('start');
        expect(g.view()?.state).toBe('synced');
        expect(t.patches()).toHaveLength(0);
    });

    it('budgets, caps, local ids, threads, chosen agents and keys are never in what is sent, nor in Genie’s file', async () => {
        const { t, g } = await start();
        await g.set('atlas', {
            model: 'opus', threadId: 'thread-secret', dailyBudgetUsd: 77, appWakeCap: 9, accessAgents: ['agent_other'], manageTabs: true, drivePages: true,
            mcpOn: ['only-here'], mcpSeen: ['seen-here'], plan: [{ content: 'a plan', status: 'pending' }], threadIds: { codex: 'thread-two' },
        });
        const sent = JSON.stringify(t.patches().map((c) => c.body));
        expect(t.patches()).toHaveLength(1);
        for (const held of ['thread-secret', '77', 'appWake', 'agent_other', 'manageTabs', 'drivePages', 'only-here', 'seen-here', 'a plan', 'thread-two', g.roster[0]!.id]) expect(sent, held).not.toContain(held);
        for (const held of ['thread-secret', 'agent_other', 'only-here', 'a plan', 'rpk_']) expect(g.disk.text, held).not.toContain(held);
        expect(Object.keys(t.patches()[0]!.body.config).sort()).toEqual(['access_scope', 'auto_approve', 'instructions', 'mode', 'model', 'permissions', 'provider']);
    });

    it.each([
        ['a folder of this computer', () => ['C:', 'work', 'maps'].join('/')],
        ['a folder of this computer', () => ['', 'home', 'someone', 'maps'].join('/')],
        ['a key', () => `sk-${'a1'.repeat(12)}`],
    ])('%s in a value stops that setting only, and the mark names it, never the value', async (kind, make) => {
        const { t, g, remote } = await start();
        await g.set('atlas', { mcpOff: [make()], model: 'opus' });
        expect(remote.config?.model, 'the rest went').toBe('opus');
        expect(remote.config).not.toHaveProperty('mcp_off');
        expect(g.view()).toMatchObject({ state: 'refused', refused: [{ key: 'mcp_off', why: `it holds ${kind}` }] });
        expect(JSON.stringify(g.view())).not.toContain(make());
        const asked = t.calls.length;
        await g.set('atlas', { lastUsedAt: 'later' });
        expect(t.calls, 'and is not asked again').toHaveLength(asked);
    });

    it('a value Tynn itself refuses is named, not sent again, and goes once it is changed', async () => {
        const { t, g, remote } = await start();
        await g.set('atlas', { skillsOff: ['REFUSE-ME'] });
        expect(g.view()).toMatchObject({ state: 'refused', refused: [{ key: 'skills_off' }] });
        const sent = t.patches().length;
        await g.sync.look('write'); await g.sync.look('retry');
        expect(t.patches()).toHaveLength(sent);
        await g.set('atlas', { skillsOff: ['fine'] });
        expect(remote.config?.skills_off).toEqual(['fine']);
        expect(g.view()?.state).toBe('synced');
    });
});

describe('two people change one agent', () => {
    it('different settings: both are kept', async () => {
        const { t, g, remote } = await start();
        t.elsewhere(remote, { mode: 'automated' });
        await g.set('atlas', { model: 'opus' });
        expect(remote.config).toMatchObject({ mode: 'automated', model: 'opus' });
        expect(g.view()?.state).toBe('synced');
    });

    it('a change made elsewhere is not undone by the next one made here, whatever it is', async () => {
        const { t, g, remote } = await start();
        t.elsewhere(remote, { mode: 'automated' });
        await g.set('atlas', { model: 'opus' }); await g.set('atlas', { model: 'haiku' }); await g.restart(); await g.set('atlas', { autoApprove: true });
        expect(remote.config).toMatchObject({ mode: 'automated', model: 'haiku', auto_approve: true });
    });

    it('the same setting: Tynn’s stays, this machine keeps its own, the page shows both, and the rest of the change goes', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false;
        await g.set('atlas', { model: 'opus', mode: 'automated' });
        t.elsewhere(remote, { model: 'sonnet' });
        await g.signIn();
        expect(remote.config).toMatchObject({ model: 'sonnet', mode: 'automated' });
        expect(g.roster[0]?.model).toBe('opus');
        expect(g.view()).toMatchObject({ state: 'clash', lines: [{ key: 'model', label: 'Model', here: 'opus', tynn: 'sonnet' }] });
        await g.restart();
        expect(g.view()?.state, 'kept over a restart').toBe('clash');
        expect(remote.config?.model).toBe('sonnet');
    });

    it('changed by somebody between Genie’s reading and its sending: refused by Tynn, read again, and then a clash', async () => {
        const { t, g, remote } = await start();
        t.state.beforePatch = () => t.elsewhere(remote, { model: 'sonnet' });
        await g.set('atlas', { model: 'opus', mode: 'automated' });
        expect(remote.config).toMatchObject({ model: 'sonnet', mode: 'automated' });
        expect(g.view()).toMatchObject({ state: 'clash', lines: [{ key: 'model' }] });
    });

    it('…another setting changed in between: Genie sends its own again, and no clash is made of it', async () => {
        const { t, g, remote } = await start();
        t.state.beforePatch = () => t.elsewhere(remote, { mode: 'automated' });
        await g.set('atlas', { model: 'opus' });
        expect(remote.config).toMatchObject({ model: 'opus', mode: 'automated' });
        expect(g.view()?.state).toBe('synced');
    });

    it('both chose the same: nothing to say and nothing to send', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false;
        await g.set('atlas', { model: 'opus' });
        t.elsewhere(remote, { model: 'opus' });
        await g.signIn();
        expect(t.patches()).toHaveLength(0);
        expect(g.view()?.state).toBe('synced');
    });

    it('Use mine: one click puts this person’s in Tynn', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false; await g.set('atlas', { model: 'opus' }); t.elsewhere(remote, { model: 'sonnet' }); await g.signIn();
        expect(await g.resolve('model', 'mine')).toEqual({ ok: true });
        expect(remote.config?.model).toBe('opus');
        expect(g.view()?.state).toBe('synced');
    });

    it('Use Tynn’s: one click takes Tynn’s here, and sends nothing', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false; await g.set('atlas', { model: 'opus' }); t.elsewhere(remote, { model: 'sonnet' }); await g.signIn();
        const sent = t.patches().length;
        expect(await g.resolve('model', 'tynn')).toEqual({ ok: true });
        expect(g.roster[0]?.model).toBe('sonnet');
        await g.sync.look('write');
        expect(t.patches()).toHaveLength(sent);
        expect(g.view()?.state).toBe('synced');
    });

    it('a click agrees to the value that was shown: another one since is shown first', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false; await g.set('atlas', { accessScope: 'none' }); t.elsewhere(remote, { access_scope: 'all' }); await g.signIn();
        const id = g.roster[0]!;
        expect(await g.sync.resolve(id, 'access_scope', 'tynn', 'only this workspace', async () => { throw new Error('must not be applied'); })).toMatchObject({ ok: false });
        expect(g.view()?.state).toBe('clash');
    });

    it('a setting that could not be put here stays a clash, with the reason', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false; await g.set('atlas', { model: 'opus' }); t.elsewhere(remote, { model: 'sonnet' }); await g.signIn();
        expect(await g.sync.resolve(g.roster[0]!, 'model', 'tynn', 'sonnet', async () => ({ ok: false, reason: 'No such model.' }))).toEqual({ ok: false, reason: 'No such model.' });
        expect(g.view()?.state).toBe('clash');
    });

    it('a provider and its model are one line, so Tynn never holds one provider with the other’s model', async () => {
        const { t, g, remote } = await start(agentTynn(), { model: 'opus' }, { model: 'opus' });
        t.state.signedIn = false;
        await g.set('atlas', { provider: 'codex', model: 'gpt-5' });
        t.elsewhere(remote, { model: 'sonnet' });
        await g.signIn();
        expect(remote.config).toMatchObject({ provider: 'claude', model: 'sonnet' });
        expect(g.view()?.lines).toEqual([expect.objectContaining({ key: 'provider', here: 'Codex, gpt-5', tynn: 'Claude, sonnet' })]);
        await g.resolve('provider', 'mine');
        expect(remote.config).toMatchObject({ provider: 'codex', model: 'gpt-5' });
        expect(g.view()?.state).toBe('synced');
    });
});

describe('access: Tynn’s value wins', () => {
    it('a narrower one applies here at once, and the page says so', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false;
        await g.set('atlas', { permissions: 'ask' });
        t.elsewhere(remote, { permissions: ['edits'] });
        await g.signIn();
        expect(g.applied).toEqual([{ permissions: 'edits' }]);
        expect(remote.config?.permissions).toEqual(['edits']);
        expect(g.view()).toMatchObject({ state: 'clash', lines: [{ key: 'permissions', applied: true }] });
        await g.sync.look('write');
        expect(remote.config?.permissions, 'nothing goes back').toEqual(['edits']);
        await g.resolve('permissions', 'tynn');
        expect(g.view()?.state).toBe('synced');
    });

    it('the page says it is in use once it is written down here, and not while that goes on', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false;
        await g.set('atlas', { permissions: 'ask' });
        t.elsewhere(remote, { permissions: ['edits'] });
        let written = () => {};
        g.writing.until = new Promise((done) => { written = done; });
        const settled = g.signIn();
        await vi.waitFor(() => { expect(g.view()?.state).toBe('clash'); });
        expect(g.roster[0]?.permissions).toBe('ask');
        expect(g.view()?.lines?.[0]).not.toHaveProperty('applied');
        written(); await settled;
        expect([g.roster[0]?.permissions, g.view()?.lines?.[0]?.applied]).toEqual(['edits', true]);
    });

    it('…and one click puts this person’s back, here and in Tynn', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false; await g.set('atlas', { permissions: 'ask' }); t.elsewhere(remote, { permissions: ['edits'] }); await g.signIn();
        await g.resolve('permissions', 'mine');
        expect(g.roster[0]?.permissions).toBe('ask');
        expect(remote.config?.permissions).toEqual(['ask']);
    });

    it('a wider one is not applied: it waits for the one click', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false;
        await g.set('atlas', { accessScope: 'none' });
        t.elsewhere(remote, { access_scope: 'all' });
        await g.signIn();
        expect(g.applied).toEqual([]);
        expect(g.roster[0]?.accessScope).toBe('none');
        expect(remote.config?.access_scope).toBe('all');
        expect(g.view()).toMatchObject({ state: 'clash', lines: [{ key: 'access_scope' }] });
        await g.resolve('access_scope', 'tynn');
        expect(g.roster[0]?.accessScope).toBe('all');
        expect(g.view()?.state).toBe('synced');
    });

    it('what this machine kept its own of when it mounted the agent (#1274) is neither sent nor asked about again, until it is set here', async () => {
        const { t, g, remote } = await start(agentTynn(), { autoApprove: false, sharedKept: ['autoApprove'] }, { auto_approve: true });
        expect(g.view()?.state).toBe('synced');
        await g.set('atlas', { model: 'opus' });
        expect(remote.config).toMatchObject({ model: 'opus', auto_approve: true });
        const { sharedKept: _set, ...now } = g.roster[0]!;
        g.roster[0] = { ...now, autoApprove: false, accessScope: 'none' } as AgentRecord;
        await g.sync.look('write');
        expect(remote.config, 'set here now, so it is this person’s').toMatchObject({ auto_approve: false, access_scope: 'none' });
        expect(t.patches()).toHaveLength(2);
    });
});

describe('a setting whose narrower value from Tynn is in use, and the person sets it again', () => {
    /** Each access setting with Tynn's narrower value in use here, and the person's next choice. */
    const cases = [
        ['access_scope', 'accessScope', 'none', 'specific', async () => {
            const s = await start(agentTynn(), { accessScope: 'all' }, { access_scope: 'all' });
            s.t.state.signedIn = false; await s.g.set('atlas', { accessScope: 'self' }); s.t.elsewhere(s.remote, { access_scope: 'none' }); await s.g.signIn();
            return s;
        }],
        ['permissions', 'permissions', 'edits', 'all', async () => {
            const s = await start();
            s.t.state.signedIn = false; await s.g.set('atlas', { permissions: 'ask' }); s.t.elsewhere(s.remote, { permissions: ['edits'] }); await s.g.signIn();
            return s;
        }],
        // Yes or no: two people differ only where Tynn had none yet and this machine's did not arrive.
        ['auto_approve', 'autoApprove', false, true, async () => {
            const t = agentTynn(), { auto_approve: _none, ...rest } = asRegistered();
            const remote = t.add('atlas', rest), g = genie(t, [agent('atlas', { autoApprove: true })]);
            t.state.patchStatus = 500; await g.sync.look('start');
            t.state.patchStatus = null; t.elsewhere(remote, { auto_approve: false }); await g.signIn();
            return { t, g, remote };
        }],
    ] as const;
    const inTynn = (key: string, v: unknown) => (key === 'permissions' ? [v] : v);
    const row = (g: ReturnType<typeof genie>) => g.roster[0] as unknown as Record<string, unknown>;

    describe.each(cases)('%s', (key, field, theirs, again, make) => {
        const begin = async () => {
            const s = await make();
            expect(s.g.view(), 'its narrower value is in use').toMatchObject({ state: 'clash', lines: [{ key, applied: true }] });
            expect(row(s.g)[field]).toBe(theirs);
            return { ...s, sent: s.t.patches().length };
        };

        it('on its settings page: that is the newer choice, so the line goes and it is sent', async () => {
            const { g, remote, t, sent } = await begin();
            await g.set('atlas', { [field]: again } as Partial<AgentRecord>);
            expect(remote.config?.[key]).toEqual(inTynn(key, again));
            expect(row(g)[field]).toBe(again);
            expect(g.view()).toEqual({ state: 'synced' });
            expect(t.patches()).toHaveLength(sent + 1);
        });

        it('while signed out: no line says another value is in use, and it goes at the sign-in, also after a restart', async () => {
            const { g, remote, t } = await begin();
            t.state.signedIn = false;
            await g.set('atlas', { [field]: again } as Partial<AgentRecord>);
            expect(g.view()).toEqual({ state: 'waiting' });
            await g.restart(); await g.signIn();
            expect(remote.config?.[key]).toEqual(inTynn(key, again));
            expect(g.view()).toEqual({ state: 'synced' });
        });

        it('“Use Tynn’s” before Genie saw that change: Tynn’s value is on the record, and nothing is sent', async () => {
            const { g, remote, t, sent } = await begin();
            g.roster[0] = { ...g.roster[0]!, [field]: again } as AgentRecord;
            expect(await g.resolve(key, 'tynn')).toEqual({ ok: true });
            expect(row(g)[field]).toBe(theirs);
            await g.sync.look('write'); await g.restart();
            expect(remote.config?.[key]).toEqual(inTynn(key, theirs));
            expect(row(g)[field]).toBe(theirs);
            expect(t.patches()).toHaveLength(sent);
            expect(g.view()).toEqual({ state: 'synced' });
        });

        it('“Use Tynn’s” that cannot be put here: it is refused, and the wider value is not sent instead', async () => {
            const { g, remote, t, sent } = await begin();
            const line = g.view()!.lines![0]!;
            g.roster[0] = { ...g.roster[0]!, [field]: again } as AgentRecord;
            expect(await g.sync.resolve(g.roster[0]!, key, 'tynn', line.tynn, async () => ({ ok: false, reason: 'Not now.' }))).toEqual({ ok: false, reason: 'Not now.' });
            await g.sync.look('write'); await g.restart();
            expect(t.patches()).toHaveLength(sent);
            expect(remote.config?.[key]).toEqual(inTynn(key, theirs));
            expect(g.view()?.state).toBe('clash');
            expect(g.view()?.lines?.[0], 'what is in use is this machine’s now').not.toHaveProperty('applied');
        });

        it('“Use mine” before Genie saw that change: the newest choice stays and goes', async () => {
            const { g, remote } = await begin();
            g.roster[0] = { ...g.roster[0]!, [field]: again } as AgentRecord;
            expect(await g.resolve(key, 'mine')).toEqual({ ok: true });
            expect(row(g)[field]).toBe(again);
            expect(remote.config?.[key]).toEqual(inTynn(key, again));
            expect(g.view()).toEqual({ state: 'synced' });
        });
    });

    it('and Tynn moved again meanwhile: both are shown, and neither is changed', async () => {
        const { t, g, remote } = await cases[0][4]();
        t.state.signedIn = false; await g.set('atlas', { accessScope: 'specific' }); t.elsewhere(remote, { access_scope: 'all' }); await g.signIn();
        expect(g.view()).toEqual({ state: 'clash', lines: [{ key: 'access_scope', label: 'Takes messages from', here: 'chosen agents', tynn: 'every workspace' }] });
        expect([g.roster[0]?.accessScope, remote.config?.access_scope]).toEqual(['specific', 'all']);
    });

    it('a change made here while Tynn is being asked is the one that counts: the line names it', async () => {
        const { t, g, remote } = await start(agentTynn(), { accessScope: 'all' }, { access_scope: 'all' });
        t.state.signedIn = false; await g.set('atlas', { accessScope: 'self' }); t.elsewhere(remote, { access_scope: 'none' });
        const ask = t.tynn.request;
        t.tynn.request = async (path, init) => { const answer = await ask(path, init); if (init.method === 'GET') g.roster[0] = { ...g.roster[0]!, accessScope: 'specific' }; return answer; };
        await g.signIn();
        expect(g.view()?.lines).toEqual([expect.objectContaining({ key: 'access_scope', here: 'chosen agents', tynn: 'nobody' })]);
    });
});

describe('an ordinary difference, and the person sets it again', () => {
    const begin = async () => {
        const s = await start();
        s.t.state.signedIn = false; await s.g.set('atlas', { model: 'opus' }); s.t.elsewhere(s.remote, { model: 'sonnet' }); await s.g.signIn();
        return { ...s, sent: s.t.patches().length };
    };
    it('to another value: the line names it; “Use mine” before Genie saw it sends the newest', async () => {
        const { g, remote } = await begin();
        await g.set('atlas', { model: 'haiku' });
        expect(g.view()?.lines).toEqual([expect.objectContaining({ here: 'haiku', tynn: 'sonnet' })]);
        g.roster[0] = { ...g.roster[0]!, model: 'fable' };
        expect(await g.resolve('model', 'mine')).toEqual({ ok: true });
        expect([g.roster[0]?.model, remote.config?.model]).toEqual(['fable', 'fable']);
        expect(g.view()).toEqual({ state: 'synced' });
    });
    it('“Use Tynn’s” before Genie saw it: Tynn’s is on the record, and nothing is sent', async () => {
        const { t, g, sent } = await begin();
        g.roster[0] = { ...g.roster[0]!, model: 'haiku' };
        expect(await g.resolve('model', 'tynn')).toEqual({ ok: true });
        await g.sync.look('write'); await g.restart();
        expect(g.roster[0]?.model).toBe('sonnet');
        expect(t.patches()).toHaveLength(sent);
        expect(g.view()).toEqual({ state: 'synced' });
    });
    it('set back right after “Use Tynn’s”, before Genie looked: that is the newest choice, and it goes', async () => {
        const { g, remote } = await begin();
        const set = (model: string) => { g.roster[0] = { ...g.roster[0]!, model }; };
        expect(await g.sync.resolve(g.roster[0]!, 'model', 'tynn', 'sonnet', async () => { set('sonnet'); set('opus'); return { ok: true }; })).toEqual({ ok: true });
        expect([g.roster[0]?.model, remote.config?.model]).toEqual(['opus', 'opus']);
        expect(g.view()).toEqual({ state: 'synced' });
    });
    it('another setting changed in that same moment still goes', async () => {
        const { g, remote } = await begin();
        g.roster[0] = { ...g.roster[0]!, mode: 'automated' };
        expect(await g.resolve('model', 'tynn')).toEqual({ ok: true });
        expect(remote.config).toMatchObject({ model: 'sonnet', mode: 'automated' });
    });
    it('to Tynn’s own value: there is nothing left to choose', async () => {
        const { t, g, sent } = await begin();
        await g.set('atlas', { model: 'sonnet' });
        expect(g.view()).toEqual({ state: 'synced' });
        expect(t.patches()).toHaveLength(sent);
    });
    it('a provider set to Tynn’s, its model not: still one line for the two', async () => {
        const { t, g, remote } = await start(agentTynn(), { model: 'opus' }, { model: 'opus' });
        t.state.signedIn = false; await g.set('atlas', { provider: 'codex', model: 'gpt-5' }); t.elsewhere(remote, { model: 'sonnet' }); await g.signIn();
        await g.set('atlas', { provider: 'claude', model: 'opus' });
        expect(g.view()?.lines).toEqual([expect.objectContaining({ key: 'provider', here: 'Claude, opus', tynn: 'Claude, sonnet' })]);
        await g.set('atlas', { model: 'sonnet' });
        expect(g.view()).toEqual({ state: 'synced' });
    });
});

describe('cleared in Tynn, changed here', () => {
    it('what an agent is for cannot be empty here: the line says so, Tynn’s cannot be chosen, and mine can', async () => {
        const purposes = { atlas: 'Keeps the maps.' };
        const t = agentTynn(), remote = t.add('atlas', asRegistered(), { purpose: { description: 'Keeps the maps.' } });
        const g = genie(t, [agent()], disk(), purposes);
        await g.sync.look('start');
        t.state.signedIn = false; purposes.atlas = 'Draws the maps.'; t.elsewhere(remote, {}, { purpose: null });
        await g.restart(); await g.signIn();
        expect(g.view()?.lines).toEqual([{ key: 'purpose', label: 'Purpose', here: 'Draws the maps.', tynn: 'not set', tynnEmpty: true }]);
        expect(await g.resolve('purpose', 'tynn')).toEqual({ ok: false, reason: 'It cannot be empty here.' });
        expect(g.applied).toEqual([]);
        expect(await g.resolve('purpose', 'mine')).toEqual({ ok: true });
        expect(remote.purpose).toEqual({ description: 'Draws the maps.' });
        expect(g.view()).toEqual({ state: 'synced' });
    });
    it.each<[string, Partial<AgentRecord>, Partial<AgentRecord>, Config, Config, Record<string, unknown>]>([
        ['issue_watch', { issueWatch: { delivery: 'push', kinds: ['prs'] } } as never, { issueWatch: { delivery: 'off', kinds: [] } } as never, { issue_watch: { delivery: 'push', kinds: ['prs'] } }, { issue_watch: null }, { issueWatch: null }],
        ['skills_off', { skillsOff: ['draw'] }, { skillsOff: ['maps'] }, { skills_off: ['draw'] }, { skills_off: null }, { skillsOff: [] }],
        ['mcp_off', { mcpOff: ['draw'] }, { mcpOff: ['maps'] }, { mcp_off: ['draw'] }, { mcp_off: null }, { mcpOff: [] }],
        ['model', { model: 'opus' }, { model: 'haiku' }, { model: 'opus' }, { model: null }, { model: null }],
    ])('%s can be empty here: “Use Tynn’s” clears it', async (key, had, changed, held, cleared, put) => {
        const { t, g, remote } = await start(agentTynn(), had, held);
        t.state.signedIn = false; await g.set('atlas', changed); t.elsewhere(remote, cleared); await g.signIn();
        expect(g.view()?.lines?.map((l) => [l.key, 'tynnEmpty' in l])).toEqual([[key, false]]);
        expect(await g.resolve(key, 'tynn')).toEqual({ ok: true });
        expect(g.applied).toEqual([put]);
        expect(g.view()).toEqual({ state: 'synced' });
    });
});

describe('the first run after the upgrade', () => {
    it('where both have a value and they differ: nothing is sent, nothing changes on either side, one line per setting', async () => {
        const t = agentTynn();
        const remote = t.add('atlas', asRegistered('atlas', { model: 'sonnet', permissions: ['edits'], access_scope: 'none', auto_approve: true, mode: 'automated' }));
        const before = JSON.stringify(remote.config);
        const mine = agent('atlas', { model: 'opus' });
        const g = genie(t, [mine]);
        await g.sync.look('start'); await g.sync.look('write'); await g.restart(); await g.signIn();
        expect(JSON.stringify(remote.config)).toBe(before);
        expect(g.roster[0]).toEqual(mine);
        expect(g.applied, 'not even a narrower one').toEqual([]);
        expect(t.patches()).toHaveLength(0);
        expect(g.view()?.lines?.map((l) => l.key).sort()).toEqual(['access_scope', 'auto_approve', 'mode', 'model', 'permissions']);
    });

    it('a setting Tynn never held is sent, beside a clash', async () => {
        const t = agentTynn();
        const remote = t.add('atlas', { provider: 'claude', instructions: PATH, permissions: ['all'], mode: 'manual', model: 'sonnet' });
        const g = genie(t, [agent('atlas', { model: 'opus', accessScope: 'none', skillsOff: ['maps'] })], disk(), { atlas: 'Keeps the maps.' });
        await g.sync.look('start');
        expect(remote.config).toMatchObject({ model: 'sonnet', access_scope: 'none', auto_approve: false, skills_off: ['maps'] });
        expect(remote.purpose).toEqual({ description: 'Keeps the maps.' });
        expect(g.view()?.lines?.map((l) => l.key)).toEqual(['model']);
    });

    it('a setting only Tynn has makes no line, and is not taken off there', async () => {
        const { t, g, remote } = await start(agentTynn(), {}, { skills_off: ['maps'] });
        expect(g.view()?.state).toBe('synced');
        await g.set('atlas', { model: 'opus' });
        expect(remote.config).toMatchObject({ skills_off: ['maps'], model: 'opus' });
        expect(t.patches()).toHaveLength(1);
    });

    it('the tool setting of an agent that is not Claude’s makes no line', async () => {
        const { g } = await start(agentTynn(), { provider: 'codex' }, { provider: 'codex', permissions: ['ask'] });
        expect(g.view()?.state).toBe('synced');
    });
});

describe('a Tynn from before revisions', () => {
    it('gets the seven settings, unnumbered, as now; the newer ones wait and nothing is lost', async () => {
        const t = agentTynn(); t.state.revisions = false;
        const { g, remote } = await start(t);
        await g.set('atlas', { model: 'opus', skillsOff: ['maps'] });
        const body = t.patches()[0]!.body;
        expect(body).toEqual({ config: { ...asRegistered(), model: 'opus' } });
        expect(remote.config).toEqual({ ...asRegistered(), model: 'opus' });
        expect(g.view()?.state).toBe('waiting');
        const asked = t.calls.length;
        await g.set('atlas', { lastUsedAt: 'later' });
        expect(t.calls, 'the ones that wait for a newer Tynn ask nothing at each write').toHaveLength(asked);
        await g.restart();
        expect(t.patches()).toHaveLength(1);
        t.state.revisions = true;
        await g.restart();
        expect(remote.config).toEqual({ ...asRegistered(), model: 'opus', skills_off: ['maps'] });
        expect(g.view()?.state).toBe('synced');
    });

    it('somebody else’s change is not undone there either, and the same setting is still a clash', async () => {
        const t = agentTynn(); t.state.revisions = false;
        const { g, remote } = await start(t);
        t.elsewhere(remote, { mode: 'automated', model: 'sonnet' });
        await g.set('atlas', { model: 'opus', autoApprove: true });
        expect(remote.config).toMatchObject({ mode: 'automated', model: 'sonnet', auto_approve: true });
        expect(g.view()).toMatchObject({ state: 'clash', lines: [{ key: 'model' }] });
    });

    it('Tynn becomes the older one between Genie’s reading and its sending: no setting is wiped', async () => {
        const { t, g, remote } = await start(agentTynn(), {}, { model: 'sonnet' });
        await g.resolve('model', 'tynn');
        t.state.beforePatch = () => { t.state.revisions = false; };
        await g.set('atlas', { mode: 'automated' });
        expect(remote.config).toEqual({ ...asRegistered(), model: 'sonnet', mode: 'automated' });
    });

    it('…and with a newer setting among them it refuses the change, and all of it still arrives later', async () => {
        const { t, g, remote } = await start();
        t.state.beforePatch = () => { t.state.revisions = false; };
        await g.set('atlas', { mode: 'automated', skillsOff: ['maps'] });
        await g.restart();
        expect(remote.config).toMatchObject({ mode: 'automated' });
        t.state.revisions = true; await g.restart();
        expect(remote.config).toMatchObject({ mode: 'automated', skills_off: ['maps'] });
        expect(g.view()?.state).toBe('synced');
    });

    it('a change sent to a numbered Tynn whose answer was lost, and Tynn is the older one now: sent once more by its values', async () => {
        const { t, g, remote } = await start();
        t.state.down = true; await g.set('atlas', { model: 'opus' }); t.state.down = false; t.state.revisions = false;
        await g.restart();
        expect(remote.config?.model).toBe('opus');
        expect(g.view()?.state).toBe('synced');
    });
});

describe('when it does not go', () => {
    it('no answer: tried again after 30 s, 2, 10 and 30 minutes, and then every 30, until it goes', async () => {
        const { t, g, remote } = await start();
        t.state.down = true;
        await g.set('atlas', { model: 'opus' });
        const waited: number[] = [];
        for (let i = 0; i < 6; i++) { expect(g.waits(), 'one wait at a time').toHaveLength(1); waited.push(g.waits()[0]!.ms); await g.fire(); }
        expect(waited).toEqual([30_000, 120_000, 600_000, 1_800_000, 1_800_000, 1_800_000]);
        t.state.down = false; await g.fire();
        expect(remote.config?.model).toBe('opus');
        expect(g.waits()).toHaveLength(0);
    });

    it.each([429, 500, 503, 408])('%i is no refusal: the change waits and goes later', async (status) => {
        const { t, g, remote } = await start();
        t.state.patchStatus = status;
        await g.set('atlas', { model: 'opus' });
        expect(g.view()?.state).toBe('waiting');
        t.state.patchStatus = null; await g.fire();
        expect(remote.config?.model).toBe('opus');
    });

    it('signed out: nothing is tried, and no clock runs', async () => {
        const { t, g } = await start();
        t.state.signedIn = false; const asked = t.calls.length;
        await g.set('atlas', { model: 'opus' });
        expect(t.calls).toHaveLength(asked);
        expect(g.waits()).toHaveLength(0);
    });

    it('a person who may not change the project reads that it stays here; it is not tried by the clock, and goes once they may', async () => {
        const { t, g, remote } = await start();
        t.state.maintainer = false;
        await g.set('atlas', { model: 'opus' });
        expect(g.view()?.state).toBe('not-allowed');
        expect(g.waits()).toHaveLength(0);
        t.state.maintainer = true; await g.signIn();
        expect(remote.config?.model).toBe('opus');
        expect(g.view()?.state).toBe('synced');
    });

    it.each([404, 503, null])('refused with an account route that does not stand by it (%s): Tynn did not answer, and it is tried again (Tynn #1275)', async (me) => {
        const { t, g, remote } = await start();
        t.state.maintainer = false; t.state.me = me;
        await g.set('atlas', { model: 'opus' });
        expect(g.view()?.state).toBe('waiting');
        expect(g.waits()).toHaveLength(1);
        t.state.maintainer = true; t.state.me = 200; await g.fire();
        expect(remote.config?.model).toBe('opus');
    });

    it('archived in Tynn: said, the change is kept, nothing is retried; it goes once the agent is back', async () => {
        const { t, g, remote } = await start();
        t.elsewhere(remote, {}, { status: 'archived' });
        await g.set('atlas', { model: 'opus' });
        expect(g.view()?.state).toBe('archived');
        expect(t.patches()).toHaveLength(0);
        expect(g.waits()).toHaveLength(0);
        t.elsewhere(remote, {}, { status: 'active' });
        await g.restart();
        expect(remote.config?.model).toBe('opus');
        expect(g.view()?.state).toBe('synced');
    });

    it('archived between the reading and the sending: said the same way', async () => {
        const { t, g, remote } = await start();
        t.state.beforePatch = () => t.elsewhere(remote, {}, { status: 'archived' });
        await g.set('atlas', { model: 'opus' });
        expect(g.view()?.state).toBe('archived');
        expect(g.waits()).toHaveLength(0);
    });

    it('purged: it ends with words, never tried again by the clock or by what else happens here', async () => {
        const { t, g } = await start();
        t.state.signedIn = false; await g.set('atlas', { model: 'opus' });
        t.agents.length = 0;
        await g.signIn();
        expect(g.view()?.state).toBe('gone');
        const asked = t.calls.length;
        await g.set('atlas', { lastUsedAt: 'later' }); await g.sync.look('write');
        expect(t.calls).toHaveLength(asked);
        expect(g.waits()).toHaveLength(0);
        expect(t.patches()).toHaveLength(0);
    });

    it('purged between the reading and the sending: the same end', async () => {
        const { t, g } = await start();
        t.state.beforePatch = () => { t.agents.length = 0; };
        await g.set('atlas', { model: 'opus' });
        expect(g.view()?.state).toBe('gone');
        expect(g.waits()).toHaveLength(0);
    });

    it('a change waits for the account it was made under; another person’s sign-in does not send it', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false; await g.set('atlas', { model: 'opus' });
        t.state.userId = t.state.saved = 'user-8'; await g.signIn();
        expect(remote.config).not.toHaveProperty('model');
        expect(g.view()?.state).toBe('other-account');
        t.state.userId = t.state.saved = 'user-7'; await g.signIn();
        expect(remote.config?.model).toBe('opus');
    });

    it('what another person changed here under their own account is not sent as the first one’s', async () => {
        const { t, g, remote } = await start();
        t.state.userId = t.state.saved = 'user-8';
        await g.set('atlas', { model: 'opus' });
        t.state.userId = t.state.saved = 'user-7'; await g.signIn();
        expect(remote.config).not.toHaveProperty('model');
        expect(t.patches()).toHaveLength(0);
    });

    it('an agent never started has no mark, and nothing is asked for it', async () => {
        const t = agentTynn(); const g = genie(t, [agent()]); g.bound.on = false;
        await g.sync.look('start'); await g.set('atlas', { model: 'opus' });
        expect(g.view()).toBeNull();
        expect(t.calls).toHaveLength(0);
    });

    it('an agent asleep in a hibernated workspace keeps its waiting change, and it goes when the workspace is open again', async () => {
        const { t, g, remote } = await start();
        t.state.signedIn = false; await g.set('atlas', { model: 'opus', autoApprove: true });
        g.asleep.add(g.roster[0]!.id);
        await g.sync.look('write'); await g.restart();
        expect(g.disk.text, 'still in Genie’s list while it sleeps').toContain('remote-atlas');
        g.asleep.clear();
        await g.signIn();
        expect(remote.config?.model).toBe('opus');
        // Tynn held another value of this one: a change Genie had forgotten would come back as a difference, not be sent.
        expect(remote.config?.auto_approve).toBe(true);
        expect(g.view()?.state).toBe('synced');
        expect(t.revisionsOf(remote.id)).toBe(1);
    });

    it('an agent taken off this machine is forgotten here', async () => {
        const { g } = await start();
        g.roster.length = 0; await g.sync.look('write');
        expect(g.disk.text).not.toContain('remote-atlas');
    });
});

describe('many agents', () => {
    const names = Array.from({ length: 35 }, (_, i) => `agent-${String(i).padStart(2, '0')}`);
    const crowd = async () => {
        const t = agentTynn();
        for (const n of names) t.add(n, asRegistered(n));
        const g = genie(t, names.map((n) => agent(n)));
        await g.sync.look('start');
        t.state.signedIn = false;
        g.roster.forEach((a, i) => { g.roster[i] = { ...a, model: 'opus' }; });
        await g.sync.look('write');
        return { t, g };
    };

    it('35 with a waiting change: one at a time, a few in a go, Tynn’s list read once for all of them, and all arrive', async () => {
        const { t, g } = await crowd();
        const read = () => t.calls.filter((c) => c.method === 'GET').length;
        const before = read();
        await g.signIn();
        expect(t.state.mostOpen).toBe(1);
        expect(t.patches().length).toBe(10);
        expect(read() - before).toBe(1);
        let goes = 1;
        while (g.waits().length > 0) { expect(g.waits()[0]!.ms).toBeGreaterThanOrEqual(10_000); await g.fire(); goes++; expect(goes).toBeLessThan(6); }
        expect(goes).toBe(4);
        expect(t.agents.every((a) => a.config?.model === 'opus')).toBe(true);
        expect(t.patches()).toHaveLength(35);
        expect(t.state.mostOpen).toBe(1);
    });

    it('no answer: the first failure ends the go, instead of 35 waits one after another', async () => {
        const { t, g } = await crowd();
        t.state.down = true; const asked = t.calls.length;
        await g.signIn();
        expect(t.calls.length - asked).toBe(1);
        expect(g.waits()).toHaveLength(1);
    });

    it('one that Tynn refuses does not hold the others', async () => {
        const { t, g } = await crowd();
        g.roster[0] = { ...g.roster[0]!, skillsOff: ['REFUSE-ME'] };
        t.agents.splice(1, 1);
        await g.signIn();
        while (g.waits().length > 0) await g.fire();
        expect(t.agents.filter((a) => a.config?.model === 'opus').length).toBeGreaterThanOrEqual(33);
        expect(g.view(names[1]!)?.state).toBe('gone');
        expect(g.view(names[2]!)?.state).toBe('synced');
    });
});

describe('Genie’s own file', () => {
    it.each([
        ['could not be read', Object.assign(new Error('EACCES'), { code: 'EACCES' }), null],
        ['is no list', null, '{ broken'],
        ['is a later Genie’s', null, JSON.stringify({ version: 2, agents: {} })],
    ])('one that %s is never written over, nothing is sent, and the page says so', async (_what, broken, text) => {
        const t = agentTynn(); t.add('atlas', asRegistered());
        const d = disk(text); d.broken = broken;
        const g = genie(t, [agent()], d);
        await g.sync.look('start'); await g.set('atlas', { model: 'opus' });
        expect(d.writes).toBe(0);
        expect(d.text).toBe(text);
        expect(t.patches()).toHaveLength(0);
        expect(g.view()?.state).toBe('unreadable');
    });

    it('readable again: Genie goes on by itself', async () => {
        const { t, g, remote } = await start();
        await g.restart(); g.disk.broken = new Error('EBUSY'); await g.restart();
        await g.set('atlas', { model: 'opus' });
        expect(g.view()?.state).toBe('unreadable');
        g.disk.broken = null; await g.sync.look('write');
        expect(remote.config?.model).toBe('opus');
        expect(t.patches()).toHaveLength(1);
    });

    it('Start a new list: the old file is put aside, and what differs is shown, not guessed', async () => {
        const t = agentTynn(); const remote = t.add('atlas', asRegistered('atlas', { model: 'sonnet' }));
        const g = genie(t, [agent('atlas', { model: 'opus' })], disk('{ broken'));
        await g.sync.look('start');
        expect(await g.sync.startAnew()).toEqual({ ok: true });
        expect(g.disk.aside).toEqual(['{ broken']);
        expect(remote.config?.model).toBe('sonnet');
        expect(g.view()).toMatchObject({ state: 'clash', lines: [{ key: 'model' }] });
    });

    it('a readable file is never put aside', async () => {
        const { g } = await start();
        expect(await g.sync.startAnew()).toMatchObject({ ok: false });
        expect(g.disk.aside).toEqual([]);
    });
});
