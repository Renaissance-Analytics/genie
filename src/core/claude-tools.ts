/**
 * CLAUDE CODE'S BUILT-IN TOOLS, AS THE TOOL SETTING SEES THEM (Tynn #1192). Each tool Genie knows is in one of the two
 * lists. test/live/claude-tools.live.ts starts the real CLI and fails on a tool in neither: read what it does, then add it.
 */

/** They run a command, or write or plan what does: each call is asked about (session-host `claudeOptionsFor`), and main/tool-setting.ts says which the agent's setting answers. */
export const CLAUDE_COMMAND_TOOLS = ['Bash', 'PowerShell', 'Monitor', 'Skill', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'ScheduleWakeup', 'CronCreate'] as const;

/** They run no command of their own; a subagent's and a workflow's calls are asked about one by one. */
export const CLAUDE_OTHER_TOOLS: readonly string[] = [
    'Agent', 'AskUserQuestion', 'CronDelete', 'CronList', 'DeferredToolPlaceholder', 'EnterPlanMode', 'EnterWorktree',
    'ExitPlanMode', 'ExitWorktree', 'Glob', 'Grep', 'ListAgents', 'ListMcpResourcesTool', 'LSP', 'PushNotification', 'Read',
    'ReadMcpResourceTool', 'RemoteTrigger', 'ReportFindings', 'SendMessage', 'Task', 'TaskCreate', 'TaskGet', 'TaskList',
    'TaskOutput', 'TaskStop', 'TaskUpdate', 'TodoWrite', 'ToolSearch', 'WebFetch', 'WebSearch', 'Workflow',
];

/** The built-in tools Genie has not classified; an MCP server's tools are the server's, not the CLI's. */
export function unknownClaudeTools(reported: readonly string[]): string[] {
    const known = new Set<string>([...CLAUDE_COMMAND_TOOLS, ...CLAUDE_OTHER_TOOLS]);
    return [...new Set(reported)].filter((name) => !name.startsWith('mcp__') && !known.has(name));
}
