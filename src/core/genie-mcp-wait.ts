/**
 * AN AGENT NEVER STARTS WITHOUT GENIE'S OWN MCP (Tynn #1230; the owner: "genie mcp is not optional in the agent config").
 * What genie-host says while its MCP server does not serve yet: the words beside an agent whose start waits for it, and,
 * once it has failed often enough to be worth saying, the one reason. Genie keeps trying; Try again only does it now.
 */
export interface McpProblem {
    /** One sentence: what stopped it. */
    readonly words: string;
    /** A try is running now. */
    readonly trying: boolean;
}

export interface GenieMcpWait {
    /** Beside each agent that waits. */
    readonly words: string;
    /** `null` while it is only starting, or trying again after a first failure. */
    readonly problem: McpProblem | null;
}

export const MCP_STARTING = 'Genie is starting its own tools for agents; this agent starts by itself when that is done.';

/** The words for an agent that waits, with the reason once there is one. */
export function mcpWaitOf(problem: McpProblem | null): GenieMcpWait {
    return { words: problem === null ? MCP_STARTING : `${problem.words} Genie keeps trying; this agent starts by itself once it works.`, problem };
}
