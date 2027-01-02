import { PREPARATION_FAILED } from '../core/claude-start-failure.js';
import { guardErrorWords } from '../core/plugin-guard.js';
import { supervisorFailureWords } from '../core/supervisor-failure.js';

const MESSAGES = {
    offline: 'Tynn could not be reached. Check your connection, then restart this agent. No shared workspace credential was used.',
    inactive: 'This agent’s Tynn key on this computer no longer works. Press “Make a new key” on the agent’s page. No shared workspace credential was used.',
    conflict: 'This agent has no place of its own in Tynn here. Its chat says why and what to do. No shared workspace credential was used.',
    pending: 'An earlier request for a Tynn key is unconfirmed. Press the button for a new key on the agent’s page. No shared workspace credential was used.',
    storage: 'The private Tynn agent credential could not be read or saved. Unlock or start the keyring and check private storage, then restart. No shared workspace credential was used.',
    refused: 'Sign in to Tynn in Settings → Accounts and check this project’s agent access, then restart the agent. No shared workspace credential was used.',
    workspace: 'This agent’s workspace or Tynn project link is unavailable or changed. Check the workspace, then restart. No shared workspace credential was used.',
    cancelled: 'Tynn agent credential preparation was cancelled.',
    // THE WORKSPACE VERDICT AT LAUNCH (Tynn #364). Not Tynn's: the start reads the verdict again just before it spawns, and Codex is not started in a workspace not trusted.
    trustMoved: 'This workspace’s trust changed while the agent was starting, so nothing was started. Start it again.',
    codexUntrusted: 'Codex agents start only in a trusted workspace: Codex reads the folder’s own .codex settings (MCP servers, hooks) and Genie cannot switch them off. Trust this workspace on its page, then start the agent.',
    // A Codex account whose folder changed while its start was prepared (Tynn #1190): asked again just before the spawn.
    accountFolder: 'The folder of the Codex account in use no longer leads to the chats on this computer, so nothing was started. Start this agent again.',
    // Tynn #1192; the chat's own line names the folder.
    keptPlugin: 'The agent was not started, because its tool setting does not allow a Claude plugin that is there. The line above says which, and what you can do.',
    shellPolicy: 'An administrator’s settings on this computer do not let Genie keep this agent’s tool setting, so the agent was not started. The line above names the place.',
    ownPlugin: 'Genie’s own plugin folder is in this workspace, or cannot be followed, so the agent was not started under its tool setting. The line above says which.',
} as const;

/** Only these fixed, main-process failure codes may cross the preparation boundary. */
export class McpPreparationError extends Error {
    constructor(readonly code: keyof typeof MESSAGES) { super(MESSAGES[code]); }
}

/**
 * WHY GENIE DOES NOT START THIS AGENT, in Genie's own words (Tynn #1452): an account whose key cannot be read, or settings that would change who
 * pays (Tynn #752). They reach the agent's card as they are, so what stands in one is written by Genie: never a provider's error, never a value.
 */
export class StartRefusal extends Error {}

/** The words for the person, or null: Genie does not know why, and the log is told what it can be (core/start-failure-line.ts). */
export function knownPreparationWords(error: unknown): string | null {
    if (error instanceof StartRefusal) return error.message;
    // The supervisor could not run (Tynn #575): that, naming the file. Its words are fixed, so nothing from the error crosses.
    const supervisor = supervisorFailureWords(error);
    if (supervisor !== null) return `${supervisor}.`;
    // The driver's guard against plugins refused the start (Tynn #1192): by its code alone, in Genie's own words.
    const guard = guardErrorWords(error);
    if (guard !== null) return guard;
    return error instanceof McpPreparationError && Object.hasOwn(MESSAGES, error.code) ? MESSAGES[error.code] : null;
}

export const mcpPreparationMessage = (error: unknown): string => knownPreparationWords(error) ?? PREPARATION_FAILED;
