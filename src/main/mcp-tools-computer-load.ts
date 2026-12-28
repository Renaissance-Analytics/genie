import type { LoadAnswer, LoadOwner, LoadStep } from '../core/computer-load.js';
import { builtinToolDefinition, declareBuiltinTool, type BuiltinTool } from './builtin-tool.js';
import { MIRRORED_TERMINAL_ID, type Caller, type Registration } from './mcp-tools.js';

export interface ComputerLoadPort {
    now(): LoadAnswer | null;
    history(): { readonly steps: readonly LoadStep[]; readonly names: ReadonlyMap<string, LoadOwner> };
}
export interface ComputerLoadToolDeps {
    readonly resolveCaller: (terminalId: string) => Caller | null;
    readonly load: ComputerLoadPort;
}

export function computerLoadTools(_deps: ComputerLoadToolDeps): Registration[] {
    return [{ definition: builtinToolDefinition(COMPUTER_LOAD_TOOL), handler: () => Promise.resolve({ text: '{}', isError: false }) }];
}

export const COMPUTER_LOAD_TOOL: BuiltinTool = declareBuiltinTool('computerLoad', 'Not yet.', { type: 'object', properties: { terminalId: MIRRORED_TERMINAL_ID } }, 'ComputerLoad');
