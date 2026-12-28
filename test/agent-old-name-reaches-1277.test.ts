import { describe, expect, it } from 'vitest';
import { routeOfAddress, type AddressContext } from '../src/core/address.js';
import { chatRefLists, linkChatRefs } from '../src/core/chat-markup.js';
import { resolveChatAgent } from '../src/core/chat-scope.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { rosterOf } from '../src/core/cross-station.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { agentRowFor } from '../src/core/roster.js';
import { elementSourcesFor, type SourcePorts } from '../src/main/workspace-save-sources.js';

/*
 * WHAT NAMES AN AGENT BY ITS NAME STILL REACHES IT AFTER A RENAME (Tynn #1277): a link somebody kept, a word in an old chat, a flow's
 * step, a scheduled task, another computer's address book. Until another agent of its workspace has the old name.
 */
const agent = (name: string, over: Partial<AgentRecord> = {}): AgentRecord => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', name, provider: 'claude' }), ...over });
const nova = agent('nova', { formerNames: ['atlas'] }), bolt = agent('bolt'), atlas = agent('atlas');
const rows = (...agents: AgentRecord[]) => agents.map((a) => agentRowFor(a, null, () => 0));

describe('in the window', () => {
    const at = (address: string, ...agents: AgentRecord[]) => routeOfAddress(address, { workstation: 'desk', workspaces: [{ id: 'ws', name: 'Acme', path: '/w/acme' }], agents: rows(...agents), tabsOf: () => [] } as AddressContext);
    it('an address with its old name opens it, and the new agent of that name when there is one', () => {
        expect(at('genie://desk/acme/atlas', nova, bolt)).toContain(nova.id);
        expect(at('genie://desk/acme/atlas', nova, atlas)).toContain(atlas.id);
        expect(at('genie://desk/acme/comet', nova, bolt)).toBeNull();
    });
    it('a link in an old chat too', () => {
        const link = (...agents: AgentRecord[]) => linkChatRefs('Ask [agent:atlas|Atlas].', { files: false, ...chatRefLists(rows(...agents), []) });
        expect(link(nova, bolt)).toContain(nova.id);
        expect(link(nova, atlas)).toContain(atlas.id);
        expect(link(nova, agent('vega', { workspaceId: 'other' as never, formerNames: ['atlas'] })), 'two had it: nobody is guessed').not.toMatch(/agent_|genie:/);
    });
    it('a list that gained an old name is another list', () => { expect(chatRefLists(rows(nova), []).key).not.toBe(chatRefLists(rows({ ...nova, formerNames: [] }), []).key); });
    it('the chat a route names by it', () => {
        expect(resolveChatAgent('atlas', rows(nova, bolt))?.id).toBe(nova.id);
        expect(resolveChatAgent('atlas', rows(nova, atlas))?.id).toBe(atlas.id);
        expect(chatThreadFrom(null, 'atlas', rows(nova, bolt), () => 0).name).toBe('nova');
    });
});

describe('what a Save to repo writes for a clone, where nobody knows the old name', () => {
    const saved = (address: string, ...agents: AgentRecord[]) => {
        const prompt = { id: 's', kind: 'genie/agent_prompt', config: { agent: address, prompt: 'Go.' } }, log = { id: 'l', kind: 'log', config: { agent: address } };
        const document = { version: 1, graph: { nodes: [prompt, log], edges: [] } };
        const s = elementSourcesFor({
            services: { list: () => [] }, settings: { workspaceValues: () => ({}) },
            registry: { chosenDefaultAgentOf: () => null, workspaceMcpOff: () => [], listAgents: () => agents, listWorkspaces: () => [], workspaceSlugs: () => new Map([['ws', 'acme']]) },
            flows: { list: () => [{ name: 'F', workspaceId: 'ws', document }] },
            processes: { kept: () => [{ name: 'P', workspaceId: 'ws', command: '', cwd: '/w/acme', restart: 'never', schedule: { cron: '0 8 * * *', kind: 'agent-nudge', prompt: 'Go.', agent: address } }] },
        } as unknown as SourcePorts, 'ws');
        const nodes = (s.flows![0]!.document as { graph: { nodes: { config: { agent: string } }[] } }).graph.nodes;
        expect(document.graph.nodes[0], 'the kept flow is not rewritten').toBe(prompt);
        expect(prompt.config.agent).toBe(address);
        expect(nodes[1]!.config.agent, 'only a step that prompts an agent').toBe(address);
        return [nodes[0]!.config.agent, s.processes![0]!.schedule!.agent];
    };
    it.each([['atlas@acme', 'nova@acme'], ['atlas', 'nova'], ['ws:claude:atlas', 'ws:claude:nova'], ['claude:atlas', 'claude:nova'], ['bolt@acme', 'bolt@acme'], ['nobody@acme', 'nobody@acme'], ['{{who}}', '{{who}}']])('%s is saved as %s', (from, to) => {
        expect(saved(from, nova, bolt)).toEqual([to, to]);
    });
    it('an agent has that name now: it is meant', () => { expect(saved('atlas@acme', nova, atlas)).toEqual(['atlas@acme', 'atlas@acme']); });
});

it('another computer is told the old names, without one that somebody has now', () => {
    const told = (...agents: AgentRecord[]) => rosterOf(agents, new Map([['ws', 'acme']]), new Set(), () => null);
    expect(told(nova, bolt)).toEqual([{ name: 'nova', workspace: 'acme', opensFrom: [], was: ['atlas'] }, { name: 'bolt', workspace: 'acme', opensFrom: [] }]);
    expect(told(nova, atlas)[0]).not.toHaveProperty('was');
});
