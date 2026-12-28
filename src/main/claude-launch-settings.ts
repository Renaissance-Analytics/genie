/**
 * WHAT GENIE SETS WHEN IT STARTS CLAUDE CODE ITSELF (Tynn #1253): no co-author line and no "Generated with" line. Empty texts
 * take them away (`attribution`, code.claude.com/docs/en/settings-reference). Given with `--settings`, so it is for that one
 * session: it stands above the person's own files and is written to none of them. Codex has no such setting: its line follows
 * the ChatGPT workspace's own switch, so for Codex the protocol's words are what stands against it.
 *
 * Take Over's terminals carry it (take-over-launch.ts). An agent's session does not yet: prism-acp writes that launch's one `--settings` and has no
 * option for more keys (0.48.0 to 0.50.1), and refuses a second one.
 */
export const CLAUDE_LAUNCH_SETTINGS = { attribution: { commit: '', pr: '' } } as const;
