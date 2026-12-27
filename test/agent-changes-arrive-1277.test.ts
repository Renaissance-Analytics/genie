import { describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { SyncAnswer, SyncedHere, WaitChoice } from '../src/core/agent-sync-state.js';
import { agentSyncQueue, type SyncFile } from '../src/main/agent-sync-queue.js';
import { agentTynn, SAM, type Config, type StandInAgent, type Who } from './support/agent-tynn-stand-in.js';

/*
 * A SETTING CHANGED ELSEWHERE ARRIVES HERE (Tynn #1277): from this person's other machine, from the website, or from somebody else.
 * The person's own applies whole. Somebody else's applies too, except what lets the agent do more here: that waits for one click,
 * which agrees to what was shown and to nothing newer. A running turn is never cut, and what is changed here is never lost.
 */
const LEE: Who = { person: { id: 'user-11', name: 'Lee' }, via: 'web', at: '2026-12-25T10:00:00+00:00' };
const ME: Who = { person: { id: 'user-7', name: 'Me' }, via: 'web' };
const agent = (over: Partial<AgentRecord> = {}): AgentRecord => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude', instructions: '.agents/atlas/AGENT.md' }), ...over });
const registered = (over: Config = {}): Config => ({ provider: 'claude', instructions: '.agents/atlas/AGENT.md', permissions: ['all'], mode: 'manual', auto_approve: false, access_scope: 'self', ...over });

function genie(t: ReturnType<typeof agentTynn>, first: AgentRecord) {
    const roster = [first], puts: SyncedHere[] = [], log: string[] = [], timers: Array<{ ms: number; fn: () => void; off: boolean }> = [], disk = { text: null as string | null, full: false };
    const state = { activity: 'stopped' as 'stopped' | 'idle' | 'busy', here: ['claude', 'codex'], refuse: null as string | null };
    let ids = 0;
    const file: SyncFile = { read: async () => disk.text, write: async (text) => { if (disk.full) throw new Error('ENOSPC'); disk.text = text; }, setAside: async () => { disk.text = null; } };
    const write = (over: Partial<AgentRecord>) => {
        const next = { ...roster[0]!, ...over } as Record<string, unknown>;
        for (const [k, v] of Object.entries(next)) if (v === null && k !== 'threadId') delete next[k];
        roster[0] = next as unknown as AgentRecord;
    };
    const make = () => agentSyncQueue({
        file, agents: () => roster, registered: (id) => roster.some((a) => a.id === id),
        bindings: async (a) => [{ userId: 'user-7', projectId: t.project, remoteId: `remote-${a.name}` }],
        purposeOf: async () => null, tynn: () => t.tynn as never,
        applyNarrower: async (_id, settings) => write(settings as Partial<AgentRecord>),
        arrive: {
            providerHere: (p) => state.here.includes(p), activity: () => state.activity,
            put: async (_id, settings): Promise<SyncAnswer> => { if (state.refuse !== null) return { ok: false, reason: state.refuse }; puts.push(settings); write(settings as Partial<AgentRecord>); return { ok: true }; },
        },
        schedule: (ms, fn) => { const timer = { ms, fn, off: false }; timers.push(timer); return () => { timer.off = true; }; },
        newId: () => `change-${String(++ids).padStart(4, '0')}`, log: (line) => log.push(line),
    });
    const g = {
        state, puts, log, timers, disk, sync: make(),
        now: () => roster[0]!, view: () => g.sync.view(roster[0]!.id),
        async set(over: Partial<AgentRecord>) { write(over); await g.sync.look('write'); },
        look: () => g.sync.look('back'),
        async restart() { g.sync = make(); await g.sync.look('start'); },
        async free(activity: 'stopped' | 'idle') { state.activity = activity; g.sync.free(roster[0]!.id); await g.sync.settled(); },
        decide: (choice: WaitChoice, i = 0) => g.sync.decide(roster[0]!, choice, g.view()!.waits![i]!.token),
    };
    return g;
}
async function start(over: Partial<AgentRecord> = {}, config: Config = {}) {
    const t = agentTynn(), remote = t.add('atlas', registered(config)), g = genie(t, agent(over));
    await g.sync.look('start');
    expect(g.view()?.state).toBe('synced');
    return { t, g, remote };
}
type Set = Awaited<ReturnType<typeof start>>;
const elsewhere = async ({ t, g, remote }: { t: Set['t']; g: Set['g']; remote: StandInAgent }, config: Config, who?: Who) => { t.elsewhere(remote, config, {}, who); await g.look(); };

describe('the person’s own changes, from their other machine or the website', () => {
    it('a model, wider access, and an MCP server on again: all of it applies, and nothing goes back to Tynn', async () => {
        const s = await start({ permissions: 'edits', mcpOff: ['figma'] }, { permissions: ['edits'], mcp_off: ['figma'] });
        await elsewhere(s, { model: 'opus', permissions: ['all'], auto_approve: true, access_scope: 'all', mcp_off: null }, ME);
        expect(s.g.now()).toMatchObject({ model: 'opus', permissions: 'all', autoApprove: true, accessScope: 'all', mcpOff: [] });
        expect(s.t.patches()).toHaveLength(0);
        expect(s.g.view()).toEqual({ state: 'synced' });
    });
    it('and counts the same when Genie on another machine made it', async () => {
        const s = await start({ permissions: 'ask' }, { permissions: ['ask'] });
        await elsewhere(s, { permissions: ['all'] }, { ...ME, via: 'genie' });
        expect(s.g.now().permissions).toBe('all');
    });
    it.each<[string, Who]>([
        ['an agent of theirs made it', { ...ME, agent: 'scout' }], ['an agent asked and they approved it', { ...ME, approved: { id: 'user-7', name: 'Me' } }], ['it came through an agent’s tools', { ...ME, via: 'mcp' }], ['nobody is named', { person: null }],
    ])('%s: wider access is not theirs, and waits', async (_what, who) => {
        const s = await start({ permissions: 'edits' }, { permissions: ['edits'] });
        await elsewhere(s, { permissions: ['all'] }, who);
        expect(s.g.now().permissions).toBe('edits');
        expect(s.g.view()?.waits).toHaveLength(1);
    });
    it('a setting taken off there is taken off here', async () => {
        const s = await start({ model: 'opus', skillsOff: ['maps'] }, { model: 'opus', skills_off: ['maps'] });
        await elsewhere(s, { model: null, skills_off: null }, ME);
        expect(s.g.now().model).toBeUndefined();
        expect(s.g.now().skillsOff).toEqual([]);
        expect(s.t.patches()).toHaveLength(0);
    });
});

describe('somebody else’s changes', () => {
    it('a model, a mode, IssueWatch and an MCP server switched off apply without a word', async () => {
        const s = await start();
        await elsewhere(s, { model: 'opus', mode: 'automated', mcp_off: ['figma'], issue_watch: { delivery: 'push', kinds: ['issue.new'] } });
        expect(s.g.now()).toMatchObject({ model: 'opus', mode: 'automated', mcpOff: ['figma'], issueWatch: { delivery: 'push', kinds: ['issue.new'] } });
        expect(s.g.view()).toEqual({ state: 'synced' });
    });
    it('narrower access is in force at once, in the middle of a turn', async () => {
        const s = await start(); s.g.state.activity = 'busy';
        await elsewhere(s, { permissions: ['edits'], model: 'opus' });
        expect(s.g.now().permissions).toBe('edits');
        expect(s.g.now().model, 'the rest waits for the turn to end').toBeUndefined();
        expect(s.g.view()).toEqual({ state: 'synced', comes: true });
        await s.g.free('idle');
        expect(s.g.now().model).toBe('opus');
        expect(s.g.view()).toEqual({ state: 'synced' });
    });
    it('wider access waits, says who, when and what, and is not in force', async () => {
        const s = await start({ permissions: 'edits' }, { permissions: ['edits'] });
        await elsewhere(s, { permissions: ['all'], model: 'opus' });
        expect(s.g.now().permissions).toBe('edits');
        expect(s.g.now().model, 'what is not wider does not wait with it').toBe('opus');
        expect(s.g.view()?.waits).toEqual([{ by: 'Sam', at: '2026-12-24T09:00:00+00:00', words: 'may use every tool', token: expect.stringMatching(/^[0-9a-f]{24}$/) }]);
        expect(s.g.sync.waiting()).toEqual([{ agentId: s.g.now().id, ...s.g.view()!.waits![0] }]);
        expect(s.t.patches(), 'and Genie does not undo it for everybody').toHaveLength(0);
    });
    it('several people: one line each, the oldest first, never one mixed sentence', async () => {
        const s = await start({ permissions: 'edits', mcpOff: ['figma', 'maps'] }, { permissions: ['edits'], mcp_off: ['figma', 'maps'] });
        s.t.elsewhere(s.remote, { mcp_off: ['maps'], access_scope: 'all' }, {}, LEE);
        await elsewhere(s, { permissions: ['all'] });
        expect(s.g.view()?.waits?.map((w) => [w.by, w.words])).toEqual([['Sam', 'may use every tool'], ['Lee', 'takes messages from agents in every workspace and may use the MCP server figma']]);
        expect(await s.g.decide('allow', 1)).toEqual({ ok: true });
        expect(s.g.now()).toMatchObject({ permissions: 'edits', accessScope: 'all', mcpOff: ['maps'] });
        expect(s.g.view()?.waits?.map((w) => w.by)).toEqual(['Sam']);
    });
    it('one MCP server off and another on again: the first is off now, the second waits', async () => {
        const s = await start({ mcpOff: ['figma'] }, { mcp_off: ['figma'] });
        await elsewhere(s, { mcp_off: ['mail'] });
        expect(s.g.now().mcpOff).toEqual(['figma', 'mail']);
        expect(s.g.view()?.waits?.[0]?.words).toBe('may use the MCP server figma');
        expect(await s.g.decide('allow')).toEqual({ ok: true });
        expect(s.g.now().mcpOff).toEqual(['mail']);
        expect(s.t.patches()).toHaveLength(0);
    });
});

describe('the click', () => {
    const waiting = async () => { const s = await start({ permissions: 'edits', mcpOff: ['figma'] }, { permissions: ['edits'], mcp_off: ['figma'] }); await elsewhere(s, { permissions: ['all'] }); return s; };
    it('Allow: in force at once, also in a turn, and never asked again', async () => {
        const s = await waiting(); s.g.state.activity = 'busy';
        expect(await s.g.decide('allow')).toEqual({ ok: true });
        expect(s.g.now().permissions).toBe('all');
        expect(s.g.view()).toEqual({ state: 'synced' });
        await s.g.restart();
        expect(s.g.view()).toEqual({ state: 'synced' });
        expect(s.t.patches()).toHaveLength(0);
    });
    it('Keep mine on this computer: stays as it is here, Tynn keeps theirs, and the same change never asks again', async () => {
        const s = await waiting();
        expect(await s.g.decide('keep')).toEqual({ ok: true });
        await s.g.look(); await s.g.restart(); await s.g.set({ model: 'opus' });
        expect(s.g.now().permissions).toBe('edits');
        expect(s.g.view()).toEqual({ state: 'synced' });
        expect(s.remote.config).toMatchObject({ permissions: ['all'], model: 'opus' });
    });
    it('kept, and later widened once more: that is a new question', async () => {
        const s = await waiting();
        await s.g.decide('keep');
        await elsewhere(s, { permissions: ['ask'] }, LEE);
        expect(s.g.now().permissions).toBe('edits');
        expect(s.g.view()?.waits?.map((w) => w.by)).toEqual(['Lee']);
    });
    it.each<WaitChoice>(['allow', 'keep'])('%s on an older line agrees to nothing newer: another widening came meanwhile', async (choice) => {
        const s = await waiting(), older = s.g.view()!.waits![0]!.token;
        await elsewhere(s, { mcp_off: null });
        expect(s.g.view()!.waits![0]!.words).toBe('may use every tool and may use the MCP server figma');
        expect(await s.g.sync.decide(s.g.now(), choice, older)).toMatchObject({ ok: false, reason: expect.stringMatching(/no longer waiting as it was shown/) });
        expect(s.g.now()).toMatchObject({ permissions: 'edits', mcpOff: ['figma'] });
        expect(s.g.view()?.waits).toHaveLength(1);
    });
    it('the line was taken back in Tynn before the click: nothing happens here', async () => {
        const s = await waiting(), older = s.g.view()!.waits![0]!.token;
        await elsewhere(s, { permissions: ['edits'] });
        expect(s.g.view()?.waits).toBeUndefined();
        expect(await s.g.sync.decide(s.g.now(), 'allow', older)).toMatchObject({ ok: false });
        expect(s.g.now().permissions).toBe('edits');
    });
    it('could not be put here: said, still waiting, and it can be pressed again', async () => {
        const s = await waiting(); s.g.state.refuse = 'The agent is being updated.';
        expect(await s.g.decide('allow')).toEqual({ ok: false, reason: 'The agent is being updated.' });
        expect(s.g.view()?.waits).toHaveLength(1);
        s.g.state.refuse = null;
        expect(await s.g.decide('allow')).toEqual({ ok: true });
        expect(s.g.now().permissions).toBe('all');
    });
    it('could not be written down: refused, and nothing is let through', async () => {
        const s = await waiting(); s.g.disk.full = true;
        expect(await s.g.decide('allow')).toMatchObject({ ok: false });
        expect(s.g.now().permissions).toBe('edits');
        expect(s.g.view()?.waits).toHaveLength(1);
    });
    it('the person sets that very setting here instead: their newer choice goes to Tynn, and nothing waits', async () => {
        const s = await waiting();
        await s.g.set({ permissions: 'ask' });
        expect(s.remote.config?.permissions).toEqual(['ask']);
        expect(s.g.view()).toEqual({ state: 'synced' });
    });
});

describe('the provider', () => {
    it('waits for the agent’s next normal start, with its model, and says so', async () => {
        const s = await start({ model: 'opus' }, { model: 'opus' }); s.g.state.activity = 'idle';
        await elsewhere(s, { provider: 'codex', model: 'gpt-5' });
        expect(s.g.now()).toMatchObject({ provider: 'claude', model: 'opus' });
        expect(s.g.view()).toEqual({ state: 'synced', comes: true });
        await s.g.free('stopped');
        expect(s.g.puts).toEqual([{ provider: 'codex', model: 'gpt-5' }]);
        expect(s.g.view()).toEqual({ state: 'synced' });
    });
    it('not set up here: one sentence, nothing to click, the model stays too; taken once it is set up', async () => {
        const s = await start(); s.g.state.here = ['claude'];
        await elsewhere(s, { provider: 'codex', model: 'gpt-5' });
        expect(s.g.view()).toEqual({ state: 'synced', stays: ['Tynn says Codex. It is not set up here, so atlas stays on Claude.'] });
        expect(s.g.puts).toEqual([]);
        s.g.state.here = ['claude', 'codex'];
        await s.g.look();
        expect(s.g.now()).toMatchObject({ provider: 'codex', model: 'gpt-5' });
        expect(s.g.view()).toEqual({ state: 'synced' });
    });
    it('somebody else’s, where it would drop the limit on tools: waits for the click', async () => {
        const s = await start({ permissions: 'edits' }, { permissions: ['edits'] });
        await elsewhere(s, { provider: 'codex' });
        expect(s.g.now().provider).toBe('claude');
        expect(s.g.view()?.waits?.[0]?.words).toBe('runs on Codex, where its limit on tools does not hold');
        expect(await s.g.decide('allow')).toEqual({ ok: true });
        expect(s.g.now().provider).toBe('codex');
    });
});

describe('what Tynn does not say, or cannot', () => {
    it('a value Tynn keeps to itself is never applied, and the page says so', async () => {
        const s = await start();
        await elsewhere(s, { model: 'opus' }, { ...ME, withheld: true });
        expect(s.g.now().model).toBeUndefined();
        expect(s.g.view()?.stays).toEqual([expect.stringMatching(/^Model: Tynn keeps the new value to itself/)]);
    });
    it('a value this Genie does not know stays there', async () => {
        const s = await start();
        await elsewhere(s, { mode: 'sideways' }, ME);
        expect(s.g.now().mode).not.toBe('sideways');
        expect(s.g.view()?.stays).toEqual([expect.stringMatching(/^Mode: this Genie does not know/i)]);
    });
    it.each([404, 422, 'nonsense'] as const)('a history that cannot be read (%s): it is somebody’s, so wider waits and the rest applies', async (history) => {
        const s = await start({ permissions: 'edits' }, { permissions: ['edits'] }); s.t.state.history = history;
        await elsewhere(s, { permissions: ['all'], model: 'opus' }, ME);
        expect(s.g.now()).toMatchObject({ permissions: 'edits', model: 'opus' });
        expect(s.g.view()?.waits?.map((w) => w.by)).toEqual([null]);
    });
    it('a change of long ago is found on a later page of the history', async () => {
        const s = await start({ permissions: 'edits' }, { permissions: ['edits'] });
        s.t.elsewhere(s.remote, { permissions: ['all'] }, {}, ME);
        for (let i = 0; i < 120; i++) s.t.elsewhere(s.remote, { model: `m-${i}` });
        await s.g.look();
        expect(s.g.now()).toMatchObject({ permissions: 'all', model: 'm-119' });
    });
    it('a Tynn from before revisions: nothing arrives, nothing is asked, and changes made here still go', async () => {
        const s = await start(); s.t.state.revisions = false;
        await elsewhere(s, { model: 'opus', permissions: ['edits'] });
        expect(s.g.now().model).toBeUndefined();
        expect(s.t.calls.some((c) => c.path.includes('/revisions'))).toBe(false);
        expect(s.g.puts).toEqual([]);
        await s.g.set({ mode: 'automated' });
        expect(s.remote.config).toMatchObject({ mode: 'automated', model: 'opus' });
    });
    it('who may not change the project’s agents gets nothing, and loses nothing', async () => {
        const s = await start(); s.t.state.maintainer = false;
        await elsewhere(s, { model: 'opus' });
        expect(s.g.puts).toEqual([]);
        expect(s.g.now().model).toBeUndefined();
    });
    it('the persona file named in Tynn is never taken', async () => {
        const s = await start();
        await elsewhere(s, { instructions: 'elsewhere/AGENT.md' }, ME);
        expect(s.g.now().instructions).toBe('.agents/atlas/AGENT.md');
        expect(s.g.view(), 'and nothing is said of it').toEqual({ state: 'synced' });
        expect(s.g.puts).toEqual([]);
    });
});

describe('a change here and a change there', () => {
    it('different settings: both hold on both sides', async () => {
        const s = await start(); s.t.state.signedIn = false;
        await s.g.set({ mode: 'automated' });
        s.t.elsewhere(s.remote, { model: 'opus' });
        s.t.state.signedIn = true;
        await s.g.sync.look('signed-in');
        expect(s.g.now()).toMatchObject({ mode: 'automated', model: 'opus' });
        expect(s.remote.config).toMatchObject({ mode: 'automated', model: 'opus' });
        expect(s.g.view()).toEqual({ state: 'synced' });
    });
    it('the same setting: both are shown, as before', async () => {
        const s = await start(); s.t.state.signedIn = false;
        await s.g.set({ model: 'haiku' });
        s.t.elsewhere(s.remote, { model: 'opus' });
        s.t.state.signedIn = true;
        await s.g.sync.look('signed-in');
        expect(s.g.view()).toMatchObject({ state: 'clash', lines: [{ key: 'model', here: 'haiku', tynn: 'opus' }] });
        expect(s.g.now().model).toBe('haiku');
    });
});

describe('before a session starts', () => {
    it('asks Tynn, and the session starts on what it says', async () => {
        const s = await start(); s.t.elsewhere(s.remote, { provider: 'codex' });
        const real = Date.now; Date.now = () => real() + 60_000;
        try { await s.g.sync.beforeStart(s.g.now().id); } finally { Date.now = real; }
        expect(s.g.now().provider).toBe('codex');
    });
    it('Tynn does not answer: the start goes on after its few seconds, with what is here', async () => {
        const s = await start(); s.t.elsewhere(s.remote, { model: 'opus' }); s.t.state.slow = 100_000;
        const real = Date.now; Date.now = () => real() + 60_000;
        const before = s.g.sync.beforeStart(s.g.now().id);
        try {
            await new Promise((done) => setTimeout(done, 20));
            const wait = s.g.timers.find((x) => !x.off && x.ms <= 5_000);
            expect(wait, 'it has its own end').toBeDefined();
            wait!.fn(); await before;
        } finally { Date.now = real; }
        expect(s.g.now().model).toBeUndefined();
    });
    it('signed out, or Tynn just asked: no question', async () => {
        const s = await start(), asked = s.t.calls.length;
        await s.g.sync.beforeStart(s.g.now().id);
        s.t.state.signedIn = false;
        await s.g.sync.beforeStart(s.g.now().id);
        expect(s.t.calls).toHaveLength(asked);
    });
});
