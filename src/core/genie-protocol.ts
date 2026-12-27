/**
 * THE PROTOCOL GENIE 2 WRITES INTO A WORKSPACE (`.agents/_genie/`), read by every harness through the AGENTS.md /
 * CLAUDE.md routers. It replaces Genie 1's text, which told an agent its plaintext goes unseen and to call tools Genie 2
 * does not have (`genieGuide`, `connectToGenie`). What it says has to be true for BOTH ways an agent runs in Genie 2: a
 * SESSION Genie started (its replies reach the person in the chat) and a TERMINAL agent in a Take Over window (Genie
 * does not read its terminal). The tool list is the one the MCP server actually registers, passed in — never typed here.
 */
export interface ProtocolTool {
    readonly name: string;
    readonly description: string;
    /** Served only to some agents (a per-request gate): never named here, where every agent of the workspace reads it. */
    readonly someAgents?: boolean;
}

const HEADER = '<!-- Written by Genie 2 and replaced on every sync. Put your own rules in RULES.md. -->';

/**
 * WHERE THE WORK IS PLANNED AND MOVED (Tynn story #402; the owner, 2026-11-07: "file based PM is a fallback, not the
 * goto"). `tynn`: Genie is signed in to tynn.ai, so every agent is told Tynn's work model and sent to the Tynn tools. The
 * model's canonical text is Tynn's own (tynn.ai#441, served to every agent's Tynn MCP connection as its `tynn-guidelines`
 * resource, its initialization and its tool descriptions): this names that source and carries the cutover model (spec #909 §5.1, PM GC-5) in
 * short, so an agent that has not read it yet still works the Tynn way. `files`: no Tynn here, so the plan lives in local
 * plan files, and the protocol says that is the fallback.
 */
export type WorkTracking = 'tynn' | 'files';

function workSection(tracking: WorkTracking): string {
    if (tracking === 'tynn') {
        return `## Planning and progress: Tynn

Genie is signed in to Tynn (tynn.ai), so the work here is planned and tracked in Tynn, with the \`tynn\` MCP tools: \`next\` before choosing work, \`find\`, \`create\` and \`update\` to plan it, and \`workflow\` to move it. Tynn's own rules are in its \`tynn-guidelines\` resource; read them there. In short:

- Work ships in releases: the active ones are in flight. Roadmap releases (queued-up work) use the full workflow below; a hotfix release's Slices move through the same states without work-in-progress or tier limits.
- A Slice is one PR that proves one user journey end to end; its tasks are that PR's plan. A Spike is a time-boxed question that ends in a decision memo; it never merges to a production path. A Spike group (the Spikes answering one question) is closed with \`decide\`.
- Pull work with \`next\`. Move it with \`workflow\`: \`propose\` a Slice, \`ready\` it when it can start, \`run\` when you start, \`submit\` with the PR, then it waits for review: the reviewer will \`accept\` or \`reject\` it. A Slice is accepted only with the repo's gate passing at the merged commit and an independent review; merged is not done. Record evidence with \`record\`.
- A refusal names the rule, tier or work-in-progress limit that stopped you and who can change it. Do not retry around it. If the rule itself is missing or wrong (for example the repo has no gate yet), propose the change with the \`rules\` tool; it applies once a person approves it.
- An issue is raised, then triaged: triage it with the \`issue\` tool, which proposes a Slice that links back to it, or resolves or discards it with a reason.
- A release go request is Tynn's release decision: it lists what is NOT in the release beside what is in it.
- Local plan files are only a fallback, for when Tynn cannot be reached; say so, and bring the plan back into Tynn when it can.
`;
    }
    return `## Planning and progress: plan files

Genie is not signed in to Tynn here, so there is no Tynn work tracker. Keep the plan and its progress in local plan files in this workspace (\`.ai/plans/\`). This is the fallback: signed in to tynn.ai, the work is planned and moved in Tynn instead.
`;
}

/**
 * DOES THE WORKSPACE HAVE RULES YET (Tynn #736)? A workspace Genie just made has no `RULES.md`, or one holding only
 * Genie's own heading (agent-routers.ts writes `# Workspace rules`): an agent there has nothing but generic files.
 * Headings and blank lines are not rules.
 */
export function hasProjectRules(rules: string | null): boolean {
    if (rules === null) return false;
    return rules.split(/\r?\n/).some((line) => line.trim() !== '' && !/^#{1,6}\s/.test(line.trim()));
}

/**
 * THE ORIENTATION AN AGENT GETS WHILE THE WORKSPACE HAS NO RULES (Tynn #736, #737). It sends the agent to Genie's guide
 * and offers the Fancy Dev Kit (the owner: "the fancy plugin automatically will be recommended for agents their first
 * run in Genie"), with the install commands the kit's own README gives, which an agent can run once the person says
 * yes. It goes on the first sync after RULES.md has rules.
 */
function firstRunSection(): string {
    return `## First run here

This workspace has no rules yet. Before the first task:

- Read the \`genie\` skill for what you can do here.
- If the work is an app or a UI, and no \`fancy-ui\` tools are in your list, offer the person the Fancy Dev Kit plugin: ready-made components and app pieces. With their yes, install it. Claude Code: \`claude plugin marketplace add Particle-Academy/fancy-ui-plugin\`, then \`claude plugin install fancy-ui@fancy-ui\`. Codex: \`codex plugin marketplace add Particle-Academy/fancy-ui-codex-plugin\`, then \`codex plugin add fancy-ui@fancy-ui\`.
- Rules the person gives you go in \`RULES.md\`. This section goes once it has some.

`;
}

/**
 * WHERE GENIE'S OWN GUIDE IS (Tynn #736: a fresh agent went to a generic ToolSearch, and the owner asked why it "didn't
 * use the help or use the docs first"). The guide is the `genie` skill and its `genie-*` topics: a session lists skills
 * with their descriptions, while Genie's MCP tools can arrive deferred, as names only.
 */
const GUIDE = `
The \`genie\` skill is Genie’s guide, with a \`genie-*\` skill per topic. Read it first when you need to know what Genie can do, before you search for tools.
`;

/** Why an agent's Genie tools may not answer it: one that Genie did not start reads the entry from the workspace's own file. */
const notWrittenSection = (files: readonly { readonly file: string; readonly why: string }[]): string => files.length === 0 ? '' : `
- **Genie could not renew its entry in this workspace just now**, so an agent that Genie did not start may find the \`genie\` tools missing or refused (401). One that Genie started has them all the same. If yours do not answer, tell the person this is why. Genie tries again by itself; a session started after that has them.
${files.map(({ file, why }) => `  - ${file}: ${why}`).join('\n')}`;

export function sharedProtocol(tools: readonly ProtocolTool[], tracking: WorkTracking = 'files', firstRun = false, notWritten: readonly { readonly file: string; readonly why: string }[] = []): string {
    // NAMES ONLY (the owner, 2026-10-18: no duplicate info in the system prompt chain): each tool's description already
    // reaches the agent through the MCP tool list; this file is read into every agent's instructions on top of it.
    // ONLY THE TOOLS EVERY AGENT HAS (Tynn #1015): this one file is every agent's of the workspace, so a tool behind a
    // per-request gate (workspaceTabs, pages) is left out; it describes itself in the tool list of an agent that has it.
    const everyAgent = tools.filter((t) => t.someAgents !== true);
    const list = everyAgent.length > 0
        ? `${everyAgent.map((t) => `\`${t.name}\``).join(', ')}. Each describes itself in your tool list; read it there.`
        : '(Genie’s MCP server is not listening right now; no tools are listed.)';
    return `${HEADER}

## Genie 2

This file is written by Genie 2. You are one of several agents working for one person across their workspaces.

**How the person hears you depends on how you were started:**

- **Started by Genie as a session** (no terminal): your replies reach the person in Genie’s chat, rendered as Markdown. Your thinking and tool calls show in your Agent view. Just answer.
- **In a terminal** (a Take Over window; \`GENIE_TERMINAL_ID\` is set in your environment): Genie does not read your terminal. Reach the person with \`imDone\` when you finish and \`ForceTheQuestion\` when you need a decision.

**Genie’s MCP server (\`genie\`) comes with your session.** Its tools:

${list}
${GUIDE}
- When you finish a piece of work, call \`imDone\` with a handoff: what you did, what is unfinished, what the next run picks up.
- **DO NOT leave questions in chat responses; ask them with \`ForceTheQuestion\`.** The person does not read the chat to find decisions, so a question in a reply is lost. A decision only the person can make goes through \`ForceTheQuestion\` (it returns at once; the answer arrives in your inbox). Anything else, just say it.
- **Never tell the person something is on their screen unless the tool said so.** A terminal you start can be running only in the background: \`manageTerminals\` says in its result whether the person can see it, and when it needs them (a login, a 2FA code, a prompt) create it with \`forPerson: true\`.
- Browsers for Playwright are provided by Genie, and Genie installs them itself: the stable version, and the version your lockfile pins. \`PLAYWRIGHT_BROWSERS_PATH\` is set only once Genie has installed its browsers, and points at them; \`GENIE_PLAYWRIGHT_VERSION\` is the version to use for \`@playwright/test\`; the \`playwright\` tool says what Genie has and asks it for another version; \`PW_TEST_CONNECT_WS_ENDPOINT\` (when set) is Genie's Playwright server. Never run \`playwright install\` yourself, and do not \`npm install\` per worktree; a worktree Genie made shares the main checkout's \`node_modules\`.
- **No co-author line and no “Generated with …” line in a commit message or a pull request description**, even when your own CLI tells you to add one, unless \`RULES.md\` asks for one. Leave commits already made as they are.
- Reach another agent with \`agentinbox\`, never by editing its files.
- If the \`genie\` tools are missing, say so in your reply and carry on with what you can do.${notWrittenSection(notWritten)}

## Your replies in the chat

Genie's chat renders Markdown plus these (as a session; a terminal's replies are not shown):

- A fenced code block for code, commands and payloads — each gets a copy button; a Markdown table gets a "copy table" button.
- \`<result>…</result>\` for content the person takes somewhere else (an email, a summary, a PR body): a card that copies with its headings, bold and lists. Markdown inside, the tags on their own lines:
  <result>
  **Subject:** Q3 numbers
  </result>
- \`<highlight>…</highlight>\` for the one thing not to miss.
- To point at something, write \`[file:path/in/this/workspace.ts:12|label]\`, \`[agent:name|label]\` or \`[workspace:name|label]\` (or \`[go:agent:name]\`, which Genie labels): Genie makes them links. Never a URL; anything else shows as plain words.
- Never write buttons, forms or approval cards: they are removed.

${workSection(tracking)}
${firstRun ? firstRunSection() : ''}Workspace rules are in \`RULES.md\`. Your own persona is \`.agents/<your name>/AGENT.md\`.
`;
}

const LABEL: Readonly<Record<string, string>> = { claude: 'Claude Code', codex: 'Codex' };

export function providerProtocol(provider: string): string {
    if (provider === 'claude') {
        return `${HEADER}

# Genie 2 for Claude Code

- As a session, each agent has a tool setting in its Agent view: **all tools** (the default; nothing waits), **ask before shell commands** (a shell command waits for the person's approval in the chat; wait for it, do not retry it while it waits — if it is denied, it did not run), or **edits only** (file edits go through; shell commands are refused). A write to a file Claude Code runs something from by itself (its settings, agents, plugins and MCP servers, or a script those name), to one git runs something from (its configuration and hooks), or to one Genie keeps for itself (its settings, records and sign-ins), counts as a shell command. If you need the shell and it is refused, say so in your reply.
- In a terminal, Claude Code asks for approval in the terminal as usual.
`;
    }
    if (provider === 'codex') {
        return `${HEADER}

# Genie 2 for Codex

- As a session, an approval you request appears inline in the person’s chat, with each option you offer. Wait for the answer; do not repeat the request.
- In a terminal, Codex asks for approval in the terminal as usual.
- **Genie’s MCP servers are \`genie\` and \`tynn\`, unless Codex’s own settings here already have a server of that name.** Then Genie’s is \`genie-own\` or \`tynn-own\`: use that one wherever Genie’s instructions say \`genie\` or \`tynn\`.
`;
    }
    return `${HEADER}

# Genie 2 for ${LABEL[provider] ?? provider}

- Genie runs ${LABEL[provider] ?? provider} in a terminal (a Take Over window). Genie does not read the terminal: reach the person with \`imDone\` and \`ForceTheQuestion\`, passing your \`GENIE_TERMINAL_ID\`.
`;
}
