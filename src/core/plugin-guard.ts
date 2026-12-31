/**
 * THE DRIVER'S OWN GUARD AGAINST CLAUDE PLUGINS (Tynn #1192), and the one seam to it: what a launch gives it, and what the driver says
 * about it. Under "ask before shell commands" and "edits only" a session has the person's own plugins and no others, so the project's
 * settings can stay on. Where the guard is not in force Genie keeps such plugins away itself (main/workspace-plugins.ts).
 *
 * Genie looks before each start and each piece of work, and names in `disabled` what a launch leaves out.
 */
export interface PluginOptions {
    /** The person's own marketplaces: no other is loaded from. */
    readonly marketplaces: readonly { readonly name: string; readonly source: Readonly<Record<string, unknown>> }[];
    /** `name@marketplace`: not loaded though its marketplace is one of those. */
    readonly disabled: readonly string[];
    /** The folders of the plugins that may load, and what each is. */
    readonly allowed: readonly { readonly path: string; readonly source: string }[];
    /** Where an administrator's settings stand in the guard's place, the session goes on and the driver says so. */
    readonly continueWithoutPolicy: true;
}
/** The names the driver takes; with any other it starts nothing. */
const ID = /^[^@\s]+@[^@\s]+$/;
export const pluginOptions = (of: Omit<PluginOptions, 'continueWithoutPolicy'>): PluginOptions => ({ marketplaces: of.marketplaces, disabled: [...new Set(of.disabled)].filter((id) => ID.test(id)), allowed: of.allowed, continueWithoutPolicy: true });

/** What the driver says, with a problem or with a turn's end. Read by its `code` and `reason`, never by words. */
export interface PluginProblem {
    readonly code: string;
    readonly reason?: string;
    /** With `our_policy_not_in_force`: what is not in force. */
    readonly unprotected?: readonly string[];
    readonly plugin?: { readonly name: string; readonly path: string; readonly source: string };
}

const NOT_TAKEN = 'Claude Code did not take the limits that this agent’s tool setting puts on plugins, so the session was ended. Restart the agent to try again.';
const OWN_FOLDER = 'Genie’s own plugin folder cannot be used for this agent: it is in the workspace, or cannot be read. The agent was not started.';
const PARTS = ['marketplace_list', 'dev_mods_block', 'skill_shell_block'];
const ADMINISTRATORS = 'An administrator’s settings on this computer stand in the place of the ones Genie gives Claude Code, so this agent cannot work here under its tool setting. Ask the administrator.';
const shellWords = (which: string, so: string): string => `${which} decide about commands in the files of skills, and stand before this agent’s tool setting. So ${so}. Set the agent to “all tools”, or ask the administrator.`;
/** To the person, where the last of those is not in force and the agent's tool setting asks. */
export const SHELL_BLOCK_MISSING = shellWords('An administrator’s settings on this computer', 'the session was ended');
/** The same, from Genie's own reading of those settings (main/admin-policy.ts). `unread`: Genie cannot know that they do not. */
export const shellPolicyWords = ({ where, unread }: { readonly where: string; readonly unread: boolean }, so: 'the agent was not started' | 'the session was ended'): string =>
    shellWords(unread ? `Genie could not read an administrator’s settings on this computer (${where}), and they may` : `An administrator’s settings on this computer (${where})`, so);

/**
 * Said the same whichever of the two carries it, `code` or `reason`.
 *
 * `skill_shell_not_blocked`: under `shellLines: 'block'` the driver asks Claude Code for its settings in force before every prompt
 * (`get_settings`), and does not send the prompt unless they block a skill's shell lines. It keeps two booleans of that answer and
 * nothing else. A `code` of its own.
 */
const IN_EITHER: Readonly<Record<string, string>> = {
    skill_shell_not_blocked: SHELL_BLOCK_MISSING,
};
const inEither = (...of: unknown[]): string | null => { const known = of.find((v): v is string => typeof v === 'string' && Object.hasOwn(IN_EITHER, v)); return known === undefined ? null : IN_EITHER[known]!; };

/** Whether a start can leave it out by that name; one from a folder has none. */
export const canBeLeftOut = (source: string): boolean => ID.test(source) && !/@(?:inline|skills-dir|builtin)$/.test(source);
/** What Claude Code calls the plugins of a claude.ai account (Tynn #1541). A name only: what is one of them, its place decides. */
export const fromAccount = (source: string): boolean => source.endsWith('@synced');
const pluginFrom = ({ path, source }: NonNullable<PluginProblem['plugin']>): string => (fromAccount(source) ? `the plugins of a claude.ai account (${path})`
    : canBeLeftOut(source) ? `the marketplace “${source.slice(source.lastIndexOf('@') + 1)}” (${path})` : `the folder ${path}`);

/** `missing`: the session goes on without it, unless the agent's setting needs what is missing. `ended`: it is over; what Genie does not know is that too. */
export type GuardReport = { readonly kind: 'missing'; readonly unprotected: readonly string[] } | { readonly kind: 'ended'; readonly words: string; /** Over a plugin that was loaded: which, as the driver has it. */ readonly plugin?: PluginProblem['plugin'] | null };

export function guardReportOf(problem: PluginProblem | undefined, goesOn: boolean): GuardReport | null {
    if (problem === undefined || problem === null) return null;
    const { code, reason, unprotected, plugin } = problem, known = inEither(code, reason);
    if (known !== null) return { kind: 'ended', words: known };
    if (code === 'plugin_not_allowed') {
        const which = plugin ? `the plugin “${plugin.name}”, which comes from ${pluginFrom(plugin)}` : 'a plugin', out = plugin !== undefined && (canBeLeftOut(plugin.source) || fromAccount(plugin.source));
        return { kind: 'ended', words: `Claude Code loaded ${which}. This agent’s tool setting does not let it in, so the session was ended. The plugin’s own code may have run when it was loaded.${out ? '' : ' Remove it, or set the agent to “all tools”.'}`, plugin: plugin ?? null };
    }
    // The second, where the session does not go on: a restart would end the same way.
    if (code === 'plugin_guard_not_effective' && (reason === 'policy_displaced' || (reason === 'our_policy_not_in_force' && !goesOn))) return { kind: 'ended', words: ADMINISTRATORS };
    if (code === 'plugin_guard_not_effective' && reason === 'our_policy_not_in_force' && goesOn && Array.isArray(unprotected) && unprotected.length > 0 && unprotected.every((u) => PARTS.includes(u))) return { kind: 'missing', unprotected };
    return { kind: 'ended', words: NOT_TAKEN };
}

const START_WORDS: Readonly<Record<string, string>> = {
    host_plugin_dir_in_workspace: OWN_FOLDER, host_plugin_dir_unusable: OWN_FOLDER,
    dev_mods_present_on_resume: 'This conversation has a Claude module of its own, which this agent’s tool setting does not let in, so it was not started. Start a new conversation, or set the agent to “all tools”.',
};
/** Why the driver refused a start; `null` for an error that is not about plugins. */
export function guardErrorWords(error: unknown): string | null {
    if (typeof error !== 'object' || error === null) return null;
    const { name, code, problem } = error as { name?: unknown; code?: unknown; problem?: PluginProblem };
    if (name !== 'PluginGuardError') return null;
    if (typeof code === 'string' && Object.hasOwn(START_WORDS, code)) return START_WORDS[code]!;
    const report = guardReportOf(problem ?? { code: String(code) }, false);
    return report?.kind === 'ended' ? report.words : NOT_TAKEN;
}

/** Why Claude Code did not start, as the driver says it: with the problem and with the turn's end, so it can arrive twice. */
export interface DriverStartFailure {
    readonly code: 'spawn_failed' | 'initialize_timeout' | 'unsupported_version' | 'initialize_failed';
    readonly noToolRan: true;
    readonly requiredVersion?: string;
    /** `null`: it reported nothing that looks like a version. */
    readonly reportedVersion?: string | null;
}
const version = (of: unknown): string | null => (typeof of === 'string' && of.length <= 40 && /^[0-9]+([.][0-9]+){1,3}(-[A-Za-z0-9_.]+)?$/.test(of) ? of : null);
function versionWords({ requiredVersion, reportedVersion }: DriverStartFailure): string {
    const needs = version(requiredVersion), found = version(reportedVersion);
    return `Genie needs ${needs === null ? 'a newer version' : `version ${needs} or later`} of Claude Code${found !== null ? ` and found ${found}` : reportedVersion === null ? ', and it did not say which version it is' : ''}, so the agent did not start.`;
}
/** The driver's own words for a process that ended before it answered; the cause is in what that process wrote (core/claude-start-failure.ts). */
export const QUIT_BEFORE_ANSWER = /^Claude exited before (?:permission-hook|restricted) initialization completed$/;
/**
 * `null` where the driver says nothing of the kind, and where Genie finds out more by itself: a program that could not be started, and
 * one that quit (`problem`, the driver's words). A code Genie does not know is an answer it does not know.
 */
export function startFailureWords(failure: DriverStartFailure | undefined, problem = ''): string | null {
    if (failure === undefined || failure === null || failure.code === 'spawn_failed' || QUIT_BEFORE_ANSWER.test(problem)) return null;
    if (failure.code === 'initialize_timeout') return 'Claude Code did not finish starting in time, so the agent did not start. Nothing was sent to the agent. One possible cause is that an organisation’s settings are slow to arrive. Restart the agent to try again.';
    if (failure.code === 'unsupported_version') return versionWords(failure);
    return 'Claude Code answered its start with an error, or with something Genie does not know, so the agent did not start. Restart the agent to try again.';
}

/** To the agent, when the message its run was ended over is in its conversation already, and so is not sent a second time. */
export const ANSWER_NOW = 'Genie started your session again while the last message in this conversation was still unanswered. Answer it now.';
/** To the agent, where it had begun on the message, so that is not given to it again. */
export const SYNCED_CUT = 'Genie started your session again because Claude Code had fetched newer plugins from the person’s claude.ai account. Your turn was cut mid-way. Check the state of anything you were changing, then carry on from where you left off.';
/** After a session the guard ended, or that did not start. The first only where the driver says that no tool ran. */
export const NO_TOOL_RAN = 'The agent ran no tool for your last message. It is kept, and goes to the agent when you restart it, so you do not need to send it again.';
export const TOOL_MAY_HAVE_RUN = 'The agent may have run a tool for your last message before the session ended. Look at what it did before you send it again.';

export interface DroppedMarketplace { readonly name: string; readonly reason: string }
const DROPPED: Readonly<Record<string, string>> = { in_workspace: 'it leads into this workspace', not_resolved: 'its place could not be found', unsupported_source: 'Claude Code cannot be limited to that kind of source' };
export const droppedWords = (dropped: readonly DroppedMarketplace[]): string =>
    `Your Claude plugins from ${dropped.length === 1 ? 'this marketplace are' : 'these marketplaces are'} not loaded under this agent’s tool setting: ${dropped.map(({ name, reason }) => `“${name}” (${Object.hasOwn(DROPPED, reason) ? DROPPED[reason] : 'Claude Code left it out'})`).join(', ')}.`;
