import { describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { SyncAnswer, SyncedHere } from '../src/core/agent-sync-state.js';
import { agentSyncQueue, type SyncFile } from '../src/main/agent-sync-queue.js';
import { agentTynn, SAM, type Config, type StandInAgent, type Who } from './support/agent-tynn-stand-in.js';

/*
 * AN AGENT'S NAME AND TYNN (Tynn #1277). The same Tynn agent gets the new name, also when it was renamed here while signed out. A
 * name somebody else's agent has is refused, and nothing changes here. A name given elsewhere is taken over, between turns.
 */
const ME: Who = { person: { id: 'user-7', name: 'Me' }, via: 'web' };
const CONFIG: Config = { provider: 'claude', instructions: '.agents/atlas/AGENT.md', permissions: ['all'], mode: 'manual', auto_approve: false, access_scope: 'self' };
type Named = AgentRecord & { readonly formerNames?: readonly string[] };
const TAKEN = /already has an agent called nova/;

function genie(t: ReturnType<typeof agentTynn>, first: Named, remote: StandInAgent | null) {
    const roster: Named[] = [first], puts: SyncedHere[] = [], applied: string[] = [], disk = { text: null as string | null };
    const state = { activity: 'stopped' as 'stopped' | 'idle' | 'busy', move: null as string | null, nameHere: (_name: string): string | null => null, noPut: null as string | null };
    let ids = 0;
    const file: SyncFile = { read: async () => disk.text, write: async (text) => { disk.text = text; }, setAside: async () => { disk.text = null; } };
    // Its file moves with it, as agent-rename.ts does it.
    const fileOf = (name: string): string | null => (/^[.]agents[/][^/]+[/]AGENT[.]md$/.test(roster[0]!.instructions ?? '') ? `.agents/${name}/AGENT.md` : roster[0]!.instructions);
    const called = (name: string, instructions = roster[0]!.instructions) => { const was = roster[0]!; roster[0] = { ...was, name, instructions, formerNames: [was.name, ...(was.formerNames ?? [])].filter((n) => n !== name) } as Named; };
    const make = () => agentSyncQueue({
        file, agents: () => roster, registered: () => true, bindings: async () => (remote ? [{ userId: 'user-7', projectId: t.project, remoteId: remote.id }] : []),
        purposeOf: async () => null, tynn: () => t.tynn as never, applyNarrower: async () => {},
        arrive: {
            providerHere: () => true, activity: () => state.activity, nameHere: (_id: string, name: string) => state.nameHere(name),
            put: async (_id: string, settings: SyncedHere): Promise<SyncAnswer> => { if (state.noPut !== null) return { ok: false, reason: state.noPut }; puts.push(settings); const { name, ...rest } = settings as SyncedHere & { name?: string }; roster[0] = { ...roster[0]!, ...(rest as Partial<AgentRecord>) }; if (name) called(name); return { ok: true }; },
        } as never,
        schedule: () => () => {}, newId: () => `change-${String(++ids).padStart(4, '0')}`,
    });
    const g = {
        state, puts, applied, disk, sync: make(), name: () => roster[0]!.name, view: () => g.sync.view(first.id), look: () => g.sync.look('back'),
        async start() { g.sync = make(); await g.sync.look('start'); },
        async signIn() { t.state.signedIn = true; await g.sync.look('signed-in'); },
        async set(over: Partial<AgentRecord>) { roster[0] = { ...roster[0]!, ...over }; await g.sync.look('write'); },
        /** As the agent's page does it: `apply` is the move on this computer. */
        async rename(to: string) { const done = await g.ask(to); await g.sync.look('write'); return done; },
        /** The same, before anything is looked at again. */
        ask: (to: string) => (g.sync as unknown as { rename(a: AgentRecord, to: string, file: string | null, apply: () => Promise<SyncAnswer>): Promise<SyncAnswer & { later?: true }> })
                .rename(roster[0]!, to, fileOf(to), async () => { if (state.move !== null) return { ok: false, reason: state.move }; applied.push(to); called(to, fileOf(to)); return { ok: true }; }),
    };
    return g;
}
async function begun(over: Partial<Named> = {}, more: { revisions?: boolean } = {}) {
    const t = agentTynn();
    if (more.revisions === false) t.state.revisions = false;
    const remote = t.add('atlas', CONFIG), g = genie(t, { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude', instructions: '.agents/atlas/AGENT.md' }), ...over }, remote);
    await g.start();
    expect(g.view()?.state).toBe('synced');
    expect(t.patches(), 'its name alone sends nothing').toHaveLength(0);
    return { t, g, remote };
}

describe('renamed here, signed in', () => {
    it('Tynn is asked first, with the number it was seen at, and the same agent has the new name in both places', async () => {
        const { t, g, remote } = await begun();
        expect(await g.rename('nova')).toEqual({ ok: true });
        expect(t.patches()).toHaveLength(1);
        expect(t.patches()[0]!.body).toMatchObject({ name: 'nova', expected_revision: 0, change_id: expect.any(String) });
        expect([remote.name, g.name(), t.agents.length]).toEqual(['nova', 'nova', 1]);
        expect(g.view()).toEqual({ state: 'synced' });
        await g.start(); await g.look();
        expect(t.patches(), 'and it is not sent again').toHaveLength(1);
    });
    it('where its file is now goes in the same change as its name, and nothing else is changed', async () => {
        const { t, g, remote } = await begun();
        await g.rename('nova');
        await g.start(); await g.look();
        expect(t.patches()).toHaveLength(1);
        expect(t.patches()[0]!.body).toMatchObject({ name: 'nova', config: { ...CONFIG, instructions: '.agents/nova/AGENT.md' } });
        expect(remote.config).toEqual({ ...CONFIG, instructions: '.agents/nova/AGENT.md' });
    });
    it('refused, its file is where it was in Tynn too, and is not on its way', async () => {
        const { t, g, remote } = await begun(); t.state.beforePatch = () => { t.add('nova', CONFIG); };
        expect(await g.rename('nova')).toMatchObject({ ok: false });
        const sent = t.patches().length;
        await g.start(); await g.look();
        expect([remote.config?.instructions, g.view()?.state, t.patches().length]).toEqual(['.agents/atlas/AGENT.md', 'synced', sent]);
    });
    it('refused, nothing waits to be sent, also before the next look', async () => {
        const { t, g } = await begun(); t.state.beforePatch = () => { t.add('nova', CONFIG); };
        expect(await g.ask('nova')).toMatchObject({ ok: false });
        expect([g.view()?.state, g.name(), t.patches().length]).toEqual(['synced', 'atlas', 1]);
    });
    it('what somebody else wrote there in place of its file is not written over by a rename', async () => {
        const { t, g, remote } = await begun(); t.elsewhere(remote, { instructions: 'Answers questions about the maps.' }, {}, ME);
        await g.look();
        expect(await g.rename('nova')).toEqual({ ok: true });
        await g.start(); await g.look();
        expect([remote.name, remote.config?.instructions, g.view()?.state]).toEqual(['nova', 'Answers questions about the maps.', 'synced']);
    });
    it('...nor by one that was made while signed out', async () => {
        const { t, g, remote } = await begun(); t.elsewhere(remote, { instructions: 'Answers questions about the maps.' }, {}, ME);
        t.state.signedIn = false; expect(await g.rename('nova')).toEqual({ ok: true, later: true });
        await g.signIn(); await g.look();
        expect([remote.name, remote.config?.instructions, g.view()?.state]).toEqual(['nova', 'Answers questions about the maps.', 'synced']);
    });
    it('a name another agent has there: nothing changes here, and the reason is said', async () => {
        const { t, g, remote } = await begun(); t.add('Nova', CONFIG);
        const said = await g.rename('nova');
        expect(said).toMatchObject({ ok: false, reason: expect.stringMatching(/already has an agent called Nova/) });
        expect([g.applied, g.name(), remote.name]).toEqual([[], 'atlas', 'atlas']);
        expect(g.view()).toEqual({ state: 'synced' });
        await g.start();
        expect([g.view()?.state, remote.name]).toEqual(['synced', 'atlas']);
    });
    it('one that is archived there keeps its name, and that is said', async () => {
        const { t, g } = await begun(); t.add('nova', CONFIG, { status: 'archived' });
        expect(await g.rename('nova')).toMatchObject({ ok: false, reason: expect.stringMatching(/archived/) });
    });
    it('taken between Genie’s look and its asking: refused all the same', async () => {
        const { t, g, remote } = await begun(); t.state.beforePatch = () => { t.add('nova', CONFIG); };
        expect(await g.rename('nova')).toMatchObject({ ok: false, reason: expect.stringMatching(TAKEN) });
        expect([g.name(), remote.name, g.view()?.state]).toEqual(['atlas', 'atlas', 'synced']);
    });
    it('refused once, it can be asked for again when the name is free', async () => {
        const { t, g, remote } = await begun(); const other = t.add('nova', CONFIG);
        await g.rename('nova'); other.name = 'vega';
        expect(await g.rename('nova')).toEqual({ ok: true });
        expect(remote.name).toBe('nova');
    });
    it('somebody changed a setting meanwhile: both are kept', async () => {
        const { t, g, remote } = await begun(); t.state.beforePatch = () => { t.elsewhere(remote, { model: 'opus' }, {}, ME); };
        expect(await g.rename('nova')).toEqual({ ok: true });
        expect([remote.name, remote.config?.model]).toEqual(['nova', 'opus']);
    });
    it('somebody renamed it meanwhile: theirs stands, nothing is moved for this one, and it is said', async () => {
        const { t, g, remote } = await begun(); t.state.beforePatch = () => { t.elsewhere(remote, {}, { name: 'vega' }); };
        expect(await g.rename('nova')).toMatchObject({ ok: false, reason: expect.stringMatching(/vega/) });
        expect([remote.config?.instructions, t.patches().length], 'the place of a file that did not move is not sent').toEqual(['.agents/atlas/AGENT.md', 1]);
        expect([g.applied, remote.name]).toEqual([[], 'vega']);
        await g.look();
        expect(g.name(), 'and theirs arrives like any other').toBe('vega');
    });
    it('the files cannot be moved: Tynn gets the old name back', async () => {
        const { t, g, remote } = await begun(); g.state.move = 'a file in it is in use (EBUSY)';
        expect(await g.rename('nova')).toMatchObject({ ok: false, reason: expect.stringMatching(/in use/) });
        await g.look();
        expect([g.name(), remote.name, g.view()?.state, t.agents.length]).toEqual(['atlas', 'atlas', 'synced', 1]);
        expect([remote.config?.instructions, t.patches().length], 'its file’s old place too: one change there and one back').toEqual(['.agents/atlas/AGENT.md', 2]);
    });
    it('a person who may not change the project’s agents: nothing changes, and it is said', async () => {
        const { t, g } = await begun(); t.state.maintainer = false;
        expect(await g.rename('nova')).toMatchObject({ ok: false, reason: expect.stringMatching(/may not change/) });
        expect(g.name()).toBe('atlas');
    });
    it('taken off the project’s maintainers between Genie’s look and its asking: refused all the same, and it is said', async () => {
        const { t, g, remote } = await begun(); t.state.beforePatch = () => { t.state.maintainer = false; t.state.patchStatus = 404; };
        expect(await g.rename('nova')).toMatchObject({ ok: false, reason: expect.stringMatching(/may not change/) });
        expect([g.applied, g.name(), remote.name]).toEqual([[], 'atlas', 'atlas']);
    });
    it('a Tynn from before revisions: renamed there too, and no setting is lost', async () => {
        const { t, g, remote } = await begun({}, { revisions: false }); remote.config = { ...CONFIG, model: 'opus' };
        expect(await g.rename('nova')).toEqual({ ok: true });
        expect([remote.name, remote.config?.model, g.name()]).toEqual(['nova', 'opus', 'nova']);
        expect(t.patches().at(-1)!.body.expected_revision).toBeUndefined();
    });
    it('an agent with no place in Tynn: it is renamed here, and Tynn is told nothing', async () => {
        const t = agentTynn(), g = genie(t, agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude' }), null);
        await g.start();
        expect(await g.rename('nova')).toEqual({ ok: true });
        expect([g.name(), t.patches().length]).toEqual(['nova', 0]);
    });
});

describe('renamed here, and Tynn cannot be asked', () => {
    it('signed out: it has its new name here at once, and the same Tynn agent gets it at the sign-in, also after a restart', async () => {
        const { t, g, remote } = await begun(); t.state.signedIn = false;
        expect(await g.rename('nova')).toEqual({ ok: true, later: true });
        expect([g.name(), remote.name, g.view()?.state, g.view()?.nameWaits]).toEqual(['nova', 'atlas', 'waiting', true]);
        await g.start(); await g.signIn();
        expect([remote.name, t.agents.length, g.view()?.state, g.view()?.nameWaits]).toEqual(['nova', 1, 'synced', undefined]);
    });
    it('...and the name is taken by then: it keeps its new name here, its page says so, and another name goes', async () => {
        const { t, g, remote } = await begun(); t.state.signedIn = false; await g.rename('nova');
        const other = t.add('nova', CONFIG); await g.signIn();
        expect([g.name(), remote.name, other.name]).toEqual(['nova', 'atlas', 'nova']);
        expect(g.view()).toMatchObject({ state: 'refused', refused: [{ key: 'name', why: expect.stringMatching(/another agent.*choose another name/i) }] });
        // Nothing goes by itself any more, so nothing says that it does.
        expect(g.view()?.nameWaits).toBeUndefined();
        expect(await g.rename('vega')).toEqual({ ok: true });
        expect([g.name(), remote.name, g.view()?.state]).toEqual(['vega', 'vega', 'synced']);
    });
    it('the answer is lost: it is renamed here, the very same change goes again, and Tynn counts it once', async () => {
        const { t, g, remote } = await begun(); t.state.loseAnswer = true;
        expect(await g.rename('nova')).toEqual({ ok: true, later: true });
        await g.look();
        expect(t.patches().map((p) => p.body.change_id)).toEqual([t.patches()[0]!.body.change_id, t.patches()[0]!.body.change_id]);
        expect([remote.name, g.name(), t.revisionsOf(remote.id), g.view()?.state]).toEqual(['nova', 'nova', 1, 'synced']);
    });
    it('renamed twice before the sign-in: only the last name goes', async () => {
        const { t, g, remote } = await begun(); t.state.signedIn = false;
        await g.rename('nova'); await g.rename('vega'); await g.signIn();
        expect([remote.name, t.revisionsOf(remote.id)]).toEqual(['vega', 1]);
    });
    it('renamed, and back again: nothing is left to send', async () => {
        const { t, g } = await begun(); t.state.signedIn = false;
        await g.rename('nova'); await g.rename('atlas'); await g.signIn();
        expect([t.patches().length, g.view()?.state]).toEqual([0, 'synced']);
    });
    it('Tynn first hears of the agent after it was renamed: the name of this computer is the newer one, and goes', async () => {
        const t = agentTynn(), remote = t.add('atlas', CONFIG), g = genie(t, { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'nova', provider: 'claude', instructions: '.agents/atlas/AGENT.md' }), formerNames: ['atlas'] } as Named, remote);
        await g.start();
        expect([remote.name, g.view()?.state]).toEqual(['nova', 'synced']);
    });
});

describe('renamed elsewhere', () => {
    it.each<[string, Who]>([['by the person themselves', ME], ['by somebody else', SAM]])('%s: it has the new name here, with no question, and nothing goes back', async (_who, who) => {
        const { t, g, remote } = await begun(); t.elsewhere(remote, {}, { name: 'nova' }, who); await g.look();
        expect([g.name(), g.puts]).toEqual(['nova', [{ name: 'nova' }]]);
        await g.start();
        expect([t.patches().length, g.view()?.state]).toEqual([0, 'synced']);
    });
    it('in the middle of a turn it waits for its end', async () => {
        const { t, g, remote } = await begun(); g.state.activity = 'busy'; t.elsewhere(remote, {}, { name: 'nova' }); await g.look();
        expect([g.name(), g.view()]).toEqual(['atlas', { state: 'synced', comes: true }]);
        g.state.activity = 'idle'; g.sync.free(JSON.parse(JSON.stringify(Object.values(JSON.parse(g.disk.text!).agents)[0])).agentId); await g.sync.settled();
        expect(g.name()).toBe('nova');
    });
    it('a name an agent here has: this one keeps its own, says so, and undoes nothing in Tynn', async () => {
        const { t, g, remote } = await begun(); g.state.nameHere = (name) => `Tynn calls it ${name}, and another agent here has that name, so atlas keeps its own here.`;
        t.elsewhere(remote, {}, { name: 'nova' }); await g.look(); await g.start();
        expect([g.name(), remote.name, g.view()?.stays]).toEqual(['atlas', 'nova', ['Tynn calls it nova, and another agent here has that name, so atlas keeps its own here.']]);
        expect(t.patches()).toHaveLength(0);
        expect(await g.rename('vega'), 'the person can still choose another').toEqual({ ok: true });
        expect([remote.name, g.view()]).toEqual(['vega', { state: 'synced' }]);
    });
    it('the same, chosen while signed out: it goes at the sign-in, and nothing is asked', async () => {
        const { t, g, remote } = await begun(); g.state.nameHere = (name) => `Tynn calls it ${name}, and another agent here has that name, so atlas keeps its own here.`;
        t.elsewhere(remote, {}, { name: 'nova' }); await g.look();
        t.state.signedIn = false;
        expect(await g.rename('vega')).toEqual({ ok: true, later: true });
        await g.signIn();
        expect([g.name(), remote.name, g.view()]).toEqual(['vega', 'vega', { state: 'synced' }]);
    });
    it('Tynn’s name could not be put on it here: that is said too, and the person can still choose another', async () => {
        const { t, g, remote } = await begun(); g.state.noPut = 'Its record could not be written.';
        t.elsewhere(remote, {}, { name: 'nova' }); await g.look();
        expect([g.name(), g.view()?.stays]).toEqual(['atlas', [expect.stringMatching(/could not be written/)]]);
        expect(await g.rename('vega')).toEqual({ ok: true });
        expect([g.name(), remote.name]).toEqual(['vega', 'vega']);
    });
    it('it has a third name there since the page said so: that one is not written over', async () => {
        const { t, g, remote } = await begun(); g.state.nameHere = (name) => (name === 'nova' ? 'Tynn calls it nova, and another agent here has that name, so atlas keeps its own here.' : null);
        t.elsewhere(remote, {}, { name: 'nova' }); await g.look();
        t.elsewhere(remote, {}, { name: 'lyra' });
        expect(await g.rename('vega')).toMatchObject({ ok: false, reason: expect.stringMatching(/lyra/) });
        expect([remote.name, remote.config?.instructions, t.patches().length]).toEqual(['lyra', '.agents/atlas/AGENT.md', 0]);
        await g.look();
        expect(g.name()).toBe('lyra');
    });
    it('a Tynn that sends no names here: the refusal says its name once, and the next press is the person’s choice', async () => {
        const { t, g, remote } = await begun({}, { revisions: false });
        t.elsewhere(remote, {}, { name: 'nova' }); await g.look();
        expect(await g.rename('vega')).toMatchObject({ ok: false, reason: expect.stringMatching(/nova/) });
        expect([g.name(), remote.name]).toEqual(['atlas', 'nova']);
        expect(await g.rename('vega')).toEqual({ ok: true });
        expect([g.name(), remote.name]).toEqual(['vega', 'vega']);
    });
    it('and here too, signed out: both names are shown and the person says which', async () => {
        const { t, g, remote } = await begun(); t.state.signedIn = false; await g.rename('nova');
        t.elsewhere(remote, {}, { name: 'vega' }); await g.signIn();
        expect([g.name(), remote.name]).toEqual(['nova', 'vega']);
        expect(g.view()).toMatchObject({ state: 'clash', lines: [{ key: 'name', label: 'Name', here: 'nova', tynn: 'vega' }] });
    });
});

describe('a list from before names were in it', () => {
    /** As Genie before this wrote it. */
    const older = (text: string): string => { const list = JSON.parse(text); for (const e of Object.values(list.agents) as any[]) for (const v of [e.here, e.seen, e.tynn]) if (v) delete v.name; return JSON.stringify(list); };
    it('nothing is sent, nothing changes and nothing is asked at the first look', async () => {
        const { t, g, remote } = await begun(); g.disk.text = older(g.disk.text!); await g.start();
        expect([t.patches().length, g.puts.length, g.name(), remote.name, g.view()]).toEqual([0, 0, 'atlas', 'atlas', { state: 'synced' }]);
    });
    it('renamed on the website before: the new name arrives, and the old one is not sent over it', async () => {
        const { t, g, remote } = await begun(); g.disk.text = older(g.disk.text!); t.elsewhere(remote, {}, { name: 'nova' }); await g.start();
        expect([g.name(), remote.name, t.patches().length]).toEqual(['nova', 'nova', 0]);
    });
    it('its first look ever, renamed on the website before: the same', async () => {
        const t = agentTynn(), remote = t.add('nova', CONFIG), g = genie(t, agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude', instructions: '.agents/atlas/AGENT.md' }), remote);
        await g.start();
        expect([g.name(), remote.name, t.patches().length]).toEqual(['nova', 'nova', 0]);
    });
});
