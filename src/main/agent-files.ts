/** What an agent has in its workspace besides its record: its folder, and the handoff it left. Workspace-relative. */
export const agentFiles = (name: string): readonly string[] => [`.agents/${name}`, `.ai/handoff/${name}.md`];
/** Files moved to the workspace's .trash (agent-trash.ts), and the way back while nothing else has happened. */
export type Trashed = { readonly ok: true; undo(): Promise<void> } | { readonly ok: false; readonly reason: string };
