/** What the chat says about a Claude plugin that comes from the workspace (Tynn #1192; main/workspace-plugins.ts). */
/** Where in the project it comes from. */
export type PluginWay = 'skills' | 'marketplace' | 'switched-on' | 'unread';
export type PluginSeen = { readonly kind: 'found'; readonly name: string; readonly where: string; /** The person's own, and it leads into the workspace. */ readonly yours?: true; /** Every way a project brings one, not only the one named. */ readonly by?: readonly PluginWay[] } | { readonly kind: 'unread'; readonly where: string };

const seenWords = (seen: PluginSeen): string => (seen.kind === 'found'
    ? `This project brings a Claude plugin of its own, “${seen.name}” (${seen.where}). This agent’s tool setting does not allow it.`
    : `Genie could not read ${seen.where}, so it cannot tell whether this project brings a Claude plugin that this agent’s tool setting does not allow.`);

/** At the start of a session without the project's Claude settings. */
export const withoutProjectWords = (seen: PluginSeen): string =>
    `${seenWords(seen)} So this agent works without this project’s Claude settings: its CLAUDE.md, skills, hooks, plugins and MCP servers are not loaded. To use them, set the agent to “all tools”, or ${seen.kind === 'found' ? 'remove the plugin' : 'make that readable'} and restart the agent.`;

/** At a Take Over: the provider's own CLI, in a terminal. */
export const takeOverWords = (seen: PluginSeen): string =>
    `${seenWords(seen)} So Take Over opened Claude Code with your own settings only: this project’s CLAUDE.md, skills, hooks and plugins are not loaded there.`;

/** On a session that has them. */
export const startsWithoutWords = (seen: PluginSeen): string =>
    `${seenWords(seen)} Genie starts this agent again, on the same conversation and without this project’s Claude settings, as soon as it is idle. Until then new messages wait.`;

/** For a module of the conversation's own, or a plugin of the person's. */
const keptWords = (seen: PluginSeen): string => (seen.kind === 'unread' ? `Genie could not read ${seen.where}, so it cannot tell whether there is a Claude plugin that this agent’s tool setting does not allow.`
    : seen.yours ? `Your Claude plugin “${seen.name}” (${seen.where}) leads into this workspace. This agent’s tool setting does not allow that.`
        : `This conversation has a Claude module of its own, in ${seen.where}. This agent’s tool setting does not allow it.`);
const wayOut = (seen: PluginSeen): string => (seen.kind === 'unread' ? 'Make that readable' : seen.yours ? 'Switch that plugin off' : 'Remove that folder, start a new conversation');

/** At a start: nothing is started. */
export const notStartedWords = (seen: PluginSeen): string => `${keptWords(seen)} So the conversation is not started. ${wayOut(seen)}, or set the agent to “all tools”.`;
/** On a session that runs. */
export const heldWords = (seen: PluginSeen): string => `${keptWords(seen)} So new messages wait. ${wayOut(seen)}, or set the agent to “all tools”.`;

/** At a start with only the person's own plugins. */
export const pluginsLeftOutWords = (names: readonly string[]): string =>
    `Left out of this session under the agent’s tool setting: ${names.map((n) => `“${n}”`).join(', ')}. Genie could not tell from your own Claude settings where ${names.length === 1 ? 'that plugin comes' : 'those plugins come'} from, or it leads into this workspace.`;
/** The same, for what the project brings; its other settings are loaded. */
export const projectLeftOutWords = (names: readonly string[]): string =>
    `Not loaded under this agent’s tool setting, because this project brings ${names.length === 1 ? 'it' : 'them'}: ${names.map((n) => `“${n}”`).join(', ')}. The rest of this project’s Claude settings is loaded.`;
/** One of those that came after the start. */
export const addedWords = (name: string, where: string): string =>
    `The Claude plugin “${name}” was switched on after this agent started (${where}). Genie starts this agent again, on the same conversation and without that plugin, as soon as it is idle. Until then new messages wait.`;
export const GUARD_MISSING = 'Claude Code follows an administrator’s settings on this computer, and those stand before the limits Genie gives it on plugins. So Genie looks for such plugins itself: while this project brings one, the agent works without this project’s Claude settings.';
export const overrideWords = (where: string): string =>
    `An administrator’s settings on this computer (${where}) let Claude plugins come before an agent’s tool setting, or Genie could not read them. So while this project brings a plugin, the agent works without this project’s Claude settings.`;
export const ownInsideWords = (where: string): string =>
    `Genie’s own plugin folder ${where} is in this workspace, or cannot be followed. Under this agent’s tool setting the agent is not started. Set the agent to “all tools”, or have it work in another folder.`;
/** The driver ended the session over one that Claude Code had fetched since the start (Tynn #1541). */
export const SYNCED_AGAIN = 'Claude Code fetched newer plugins from your claude.ai account, so Genie started this agent again on the same conversation, with them.';
/** Once more before it had answered: without that one. */
export const syncedWithoutWords = (name: string): string =>
    `Claude Code fetched newer plugins from your claude.ai account again before this agent had answered, so Genie started it on the same conversation without “${name}”. Its next start after an answer has it again.`;
/** Under "all tools", where a settings file could not be read: the session has Genie answer instead. */
export const fileNotReadWords = (where: string): string =>
    `Genie could not read the settings file ${where}. The agent works, and Genie answers its questions itself under “all tools”. Correct or remove that file, then restart the agent.`;
/** A session that was started under "all tools". */
export const CHANGE_WAITS = 'The stricter tool setting needs a new start. Genie starts this agent again, on the same conversation, as soon as it is idle. Until then new messages wait.';

/** A session that asked nothing is ended at once by a stricter setting. What the chat then says: why, what became of its work, and what Genie did. */
export const CUT_BY_SETTING = 'The stricter tool setting needed a new start.';
export const CUT_BY_UNTRUST = 'This workspace is no longer trusted, so this agent needed a new start.';
/** Nothing the driver follows is left; the second where it says that a program it does not follow may be, which is each time but for a session that never started. */
export const WORK_STOPPED = 'The agent and the commands it had started were stopped.';
export const OUTSIDE_MAY_RUN = 'A program it had started through a system service, or had cut loose on purpose, can still be running.';
/** Where one it follows is left, or that is not known. */
export const MAY_STILL_RUN = 'A command it had already started may still be running.';
/** Said as it starts: whether Claude Code comes up is told by the agent's own state. */
export const STARTING_AGAIN = 'Genie is starting this agent again, on the same conversation.';
/** Instead of that. */
export const NOT_ENDED = 'Genie stopped this agent, but could not make sure that Claude Code has ended, so it did not start the agent again. Messages that wait are kept. Restart the agent to go on.';
export const notStartedAgain = (reason: string): string => `Genie could not start this agent again: ${reason} Messages that wait are kept.`;
/** One that waits: `reason` says for what. */
export const startsLater = (reason: string): string => `Genie starts this agent again by itself, with the messages that wait: ${reason}`;
/** On a session that asks nothing, where the settings do not allow one. */
export const bypassOffWords = (where: string): string =>
    `Claude Code’s settings (${where}) do not let an agent work without questions, or Genie could not read them. Genie starts this agent again, on the same conversation, as soon as it is idle, and answers the questions itself under “all tools”. Until then new messages wait.`;

export const RELOAD_NOT_SENT = '/reload-plugins was not sent, because it would load that.';
/** A look at the plugins and settings that came to nothing. */
export const LOOK_FAILED = 'Genie could not read which plugins and settings apply to this agent, so new messages wait. It looks again at your next message.';
/** Whether a message is that command. */
export const reloadsPlugins = (text: string): boolean => /^\s*\/reload-plugins(?=\s|$)/i.test(text);
