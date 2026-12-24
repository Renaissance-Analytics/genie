import type { BuiltinFlow } from '../../src/core/builtin-flows.js';

/*
 * REVIEWS FOR A TEST. Genie brings none yet, and there is no other way in than its own list, so a test file mocks that list
 * (vi.mock of core/builtin-flows.js) with these. This file names no value of Genie's: the mock's factory reads it.
 */
const at = { x: 0, y: 0 };
const ask = (id: string, agent: string, prompt: string) => ({ id, kind: 'genie/agent_prompt', position: at, config: { agent, prompt, waitForReply: true } });
const parsed = (step: string) => (outputs: Readonly<Record<string, unknown>>): unknown => JSON.parse((outputs[step] as { reply: string }).reply);

export const GAP = 'builtin:gap-review', TWO = 'builtin:two-steps';
export const reviewFlows = (agent: string): readonly BuiltinFlow[] => [
    {
        id: GAP, title: 'Gap review', says: 'What the repo shows of each control, and what it does not.',
        document: { version: 1, graph: { nodes: [{ id: 't', kind: 'manual_trigger', position: at }, ask('ask', agent, 'Look at the controls.')], edges: [{ id: 'e', source: 't', target: 'ask' }] } },
        report: parsed('ask'),
    },
    {
        id: TWO, title: 'Two steps', says: 'First what there is, then what is missing.',
        document: { version: 1, graph: { nodes: [{ id: 't', kind: 'manual_trigger', position: at }, ask('one', agent, 'Step one.'), ask('two', agent, 'Step two.')], edges: [{ id: 'e1', source: 't', target: 'one' }, { id: 'e2', source: 'one', target: 'two' }] } },
        report: parsed('two'),
    },
];
