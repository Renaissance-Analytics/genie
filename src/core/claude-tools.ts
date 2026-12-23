export const CLAUDE_COMMAND_TOOLS: readonly string[] = ['Bash', 'PowerShell'];
export const CLAUDE_OTHER_TOOLS: readonly string[] = ['Bash'];
export function unknownClaudeTools(_reported: readonly string[]): string[] { return []; }
