import type { BuiltinFlow } from '../core/builtin-flows.js';
import type { FlowPorts } from './flow-executors.js';

/** RUNNING THE FLOWS GENIE BRINGS (Tynn #513): the shape only. */
export function builtinFlowProblem(_flow: BuiltinFlow): string | null { return null; }
export function builtinPorts(prompt: FlowPorts['promptAgent'], _agentId: string): FlowPorts {
    return { promptAgent: prompt, runCommand: async () => ({ exitCode: 0, output: '' }), addKnowledge: async () => ({ id: '' }) };
}
