import { describe, expect, it } from 'vitest';
import { agentConfigsOf } from '../src/core/agent-config.js';
import { importedAgents } from '../src/core/agent-adoption.js';
import { newAgentRefusal } from '../src/core/agent-create.js';
import { agentRecord, asAgentId, type AgentRecord } from '../src/core/identity.js';
import { resolveAddress } from '../src/core/inbox.js';

/*
 * AN AGENT THAT WAS RENAMED (Tynn #1277), as pure rules: what its old name still reaches, which folder is its, and which entry of
 * project.json. On another computer it has its new name before git brings its files, so the two can differ for a while.
 */
const names = await import('../src/core/agent-names.js').catch(() => ({}) as any);
type Named = AgentRecord & { readonly formerNames?: readonly string[] };
let n = 0;
const agent = (name: string, over: Partial<Named> = {}): Named => ({ ...agentRecord({ id: asAgentId(`agent_${String(++n).padStart(32, '0')}`)!, workspaceId: 'ws', name, provider: 'claude', instructions: `.agents/${name}/AGENT.md` }), ...over });

describe('mail and flows that use the old name', () => {
    const nova = agent('nova', { formerNames: ['atlas'] }), bolt = agent('bolt');
    it('reach the renamed agent, with or without its workspace', () => {
        for (const text of ['atlas', 'Atlas', 'atlas@ws', 'nova', 'nova@ws']) expect(resolveAddress(text, [nova, bolt]), text).toEqual({ kind: 'one', id: nova.id });
    });
    it('...until another agent there takes that name', () => {
        const atlas = agent('atlas');
        expect(resolveAddress('atlas', [nova, atlas])).toEqual({ kind: 'one', id: atlas.id });
        expect(resolveAddress('atlas@ws', [atlas, nova])).toEqual({ kind: 'one', id: atlas.id });
    });
    it('an agent of another workspace takes nothing: as before, the short name is not guessed and the full one is exact', () => {
        const other = agent('atlas', { workspaceId: 'other' });
        expect(resolveAddress('atlas', [nova, other])).toEqual({ kind: 'ambiguous', forms: expect.arrayContaining(['nova@ws', 'atlas@other']) });
        expect(resolveAddress('atlas@ws', [nova, other])).toEqual({ kind: 'one', id: nova.id });
        expect(resolveAddress('atlas@other', [nova, other])).toEqual({ kind: 'one', id: other.id });
    });
    it('a name nobody had reaches nobody', () => { expect(resolveAddress('vega', [nova, bolt])).toEqual({ kind: 'none' }); });
});

describe('its folder and its entry in project.json', () => {
    const early = agent('nova', { formerNames: ['atlas'], instructions: '.agents/atlas/AGENT.md' });
    it('the folder is the one its record names, also under the old name', () => {
        expect([names.folderOf(early), names.folderOf(agent('bolt')), names.folderOf(agent('bolt', { instructions: null }))]).toEqual(['atlas', 'bolt', 'bolt']);
    });
    it('its entry is found under its name, and under the old one while git has not brought the new one', () => {
        const key = (agents: object) => names.configKeyOf(agentConfigsOf({ agents }), early);
        expect([key({ atlas: { purpose: 'Maps.' } }), key({ atlas: { purpose: 'Maps.' }, nova: { purpose: 'New.' } }), key({ bolt: { purpose: 'B.' } })]).toEqual(['atlas', 'nova', null]);
    });
    it('the old folder is not offered as another agent to mount', () => {
        expect(importedAgents({ files: [{ folder: 'atlas' }, { folder: 'kai' }], registered: [early] }).map((a) => a.name)).toEqual(['kai']);
    });
    it('nor is a new agent made in it', () => {
        const ask = { name: 'atlas', purpose: 'x', provider: 'claude', existing: ['nova'], sacredName: null };
        expect(newAgentRefusal(ask)).toBeNull();
        expect(newAgentRefusal({ ...ask, folders: { atlas: 'nova' } } as never)).toMatch(/\.agents\/atlas .*nova/);
    });
});

describe('what a new name may be', () => {
    const ask = (name: string, over: object = {}) => names.agentNameRefusal({ name, existing: ['bolt'], sacredName: null, ...over });
    it.each([['', /needs a name/], ['9lives', /start with a letter/], ['genie', /reserved/], ['bolt', /already has an agent named bolt/]])('%j is refused in words', (name, why) => { expect(ask(name)).toMatch(why); });
    it('a free one is not', () => { expect([ask('nova'), ask('tynn', { sacredName: 'tynn' })]).toEqual([null, null]); });
    it('the last ten names are kept, the newest first, each once, and never its own', () => {
        expect(names.formerAfter({ name: 'b', formerNames: ['a', 'c'] }, 'a')).toEqual(['b', 'c']);
        expect(names.formerAfter({ name: 'x', formerNames: Array.from({ length: 10 }, (_v, i) => `n${i}`) }, 'y')).toHaveLength(10);
    });
});

describe('project.json, with the agent’s entry under its new name', () => {
    const text = `${JSON.stringify({ name: 'ws', agents: { bolt: { purpose: 'B.' }, atlas: { purpose: 'Maps.', extra: 1 }, kai: { purpose: 'K.' } }, workspace: { defaultAgent: 'atlas', tint: 'blue' } }, null, 4)}\n`;
    it('the entry keeps its place and all that is in it, and the default agent is the same one', () => {
        const done = names.agentConfigRenamed(text, 'atlas', 'nova');
        expect(done).toMatchObject({ ok: true, changed: true });
        const next = JSON.parse(done.text);
        expect(Object.keys(next.agents)).toEqual(['bolt', 'nova', 'kai']);
        expect(next.agents.nova).toEqual({ purpose: 'Maps.', extra: 1 });
        expect(next.workspace).toEqual({ defaultAgent: 'nova', tint: 'blue' });
        expect(done.text).toContain('\n    "agents"');
    });
    it('done again it changes nothing; with no entry, neither', () => {
        const once = names.agentConfigRenamed(text, 'atlas', 'nova').text;
        expect(names.agentConfigRenamed(once, 'atlas', 'nova')).toMatchObject({ ok: true, changed: false, text: once });
        expect(names.agentConfigRenamed('{"name":"ws"}', 'atlas', 'nova')).toMatchObject({ ok: true, changed: false });
    });
    it.each([['not JSON', '{', /not valid JSON/], ['an entry of that name', JSON.stringify({ agents: { atlas: { purpose: 'a' }, nova: { purpose: 'n' } } }), /already has an entry for nova/]])('%s: refused in words', (_what, bad, why) => {
        expect(names.agentConfigRenamed(bad, 'atlas', 'nova')).toMatchObject({ ok: false, reason: expect.stringMatching(why) });
    });
});
