import { builtinToolDefinition, declareBuiltinTool, type BuiltinTool } from './builtin-tool.js';
import type { Caller, Registration } from './mcp-tools.js';

/** Shape only (Tynn #512, tests first): it answers nothing. */
export interface ComplianceToolDeps { readonly resolveCaller: (terminalId: string) => Caller | null; readonly compliance: unknown }
export const COMPLIANCE_TOOL: BuiltinTool = declareBuiltinTool('compliance', 'Nothing yet.', { type: 'object', properties: { action: { type: 'string', enum: [] } } }, 'Compliance');
export function complianceTools(_deps: ComplianceToolDeps): Registration[] {
    return [{ definition: builtinToolDefinition(COMPLIANCE_TOOL), handler: async () => ({ text: '{}', isError: false }) }];
}
