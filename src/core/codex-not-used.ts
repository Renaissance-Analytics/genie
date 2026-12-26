/**
 * WHAT A CODEX AGENT DOES NOT USE OF CODEX'S OWN FILES (Tynn #1246), so that it can start:
 *
 * - LEFT OUT: an MCP entry with no address and no command. Codex does not start with one, so Genie starts it without. Nothing is written.
 * - SWITCHED OFF: an entry of the workspace's .codex/config.toml that is not valid TOML. Genie put `#` before its lines, after the
 *   person's yes, and can put them back.
 *
 * Each is said in the agent's chat when it happens, and stands in its settings, MCP servers, for as long as it is so.
 */
export interface McpLeftOut {
    readonly name: string;
    /** The file it is in; of several, the one Codex reads last. */
    readonly file: string;
    /** This entry as it was: another one is said again. */
    readonly mark: string;
}

/** One entry of a file: an MCP server, or a setting of Codex's own (`model`). */
export interface CodexEntryName { readonly name: string; readonly setting: boolean }

export type CodexNotUsed =
    | { readonly kind: 'left-out'; readonly name: string; readonly file: string }
    | { readonly kind: 'switched-off'; readonly id: string; readonly name: string; readonly setting: boolean; readonly file: string };

/** One that was switched off: `id` is what putting it back asks for. */
export interface CodexSwitchedOff extends CodexEntryName { readonly id: string; readonly file: string }

/** What a yes agrees to: these entries of this file as it is now. */
export interface CodexSwitchOffPlan { readonly file: string; readonly entries: readonly CodexEntryName[]; readonly agreed: string }

/** `done`: Codex can read the file (`off` = what was switched off for it; none when nothing had to be). */
export type CodexSwitchOff =
    | { readonly ok: true; readonly done: true; readonly off: readonly CodexSwitchedOff[] }
    | { readonly ok: true; readonly done: false; readonly plan: CodexSwitchOffPlan }
    | { readonly ok: false; readonly reason: string };

export type CodexPutBack = { readonly ok: true; readonly words: string } | { readonly ok: false; readonly reason: string };

export const PUT_IT_BACK = 'Put it back';

/**
 * Why Genie does not offer to switch a damaged entry off: it limits the agent; it is off already; another file has one of its name;
 * what would go off is not known for sure; another file cannot be read either; the file is not this workspace's; Genie's own list
 * cannot be read.
 */
export type WhyNotOff = 'limit' | 'off' | 'elsewhere' | 'lines' | 'unsure' | 'other-file' | 'list';
/** `entry` null: which one it is cannot be told, or is not what stands in the way. */
export interface NotSwitchedOff { readonly why: WhyNotOff; readonly entry: CodexEntryName | null }
/** Whether the card has the button; `why` null beside `may` false: nothing is damaged (any more). */
export interface CodexSwitchOffered { readonly may: boolean; readonly why: string | null }

/** `the server "keep"`, `the setting "model"`. */
export const entryNamed = ({ name, setting }: CodexEntryName): string => `the ${setting ? 'setting' : 'server'} "${name}"`;
export const inWords = (list: readonly string[]): string => (list.length < 2 ? list[0] ?? '' : `${list.slice(0, -1).join(', ')} and ${list.at(-1)!}`);
const upper = (text: string): string => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;

/** Said in the chat when an entry is first left out, and again when it is another one. `null`: nothing to say. */
export function leftOutWords(entries: readonly Pick<McpLeftOut, 'name' | 'file'>[]): string | null {
    if (entries.length === 0) return null;
    return `Genie started this agent without ${inWords(entries.map(({ name, file }) => `${entryNamed({ name, setting: false })} in ${file}`))}, because ${entries.length === 1 ? 'it has' : 'they have'} no address and no command.`;
}

/** Those of `now` that `before` does not have, or has another way. */
export const newlyLeftOut = (before: readonly McpLeftOut[], now: readonly McpLeftOut[]): readonly McpLeftOut[] =>
    now.filter((one) => !before.some((was) => was.name === one.name && was.file === one.file && was.mark === one.mark));

/** The plan in words, with the button that agrees to it. */
export function switchOffAsk(plan: CodexSwitchOffPlan): { readonly words: string; readonly yes: string } {
    const one = plan.entries.length === 1;
    return {
        words: `Genie will put # before the lines of ${inWords(plan.entries.map(entryNamed))} in ${plan.file}, so that Codex starts without ${one ? 'it' : 'them'}. Nothing else in it changes, and you can put ${one ? 'it' : 'them'} back.`,
        yes: one ? 'Switch it off' : 'Switch them off',
    };
}

/** The same as a sentence, on the card where the button would be. */
export function notSwitchedOffWords({ why, entry }: NotSwitchedOff): string {
    if (why === 'other-file') return 'Genie leaves this file as it is: it never changes your own Codex settings, nor a file outside this workspace.';
    const because: Readonly<Record<Exclude<WhyNotOff, 'other-file'>, string>> = {
        limit: entry !== null && !entry.setting ? 'it also limits what this agent may do' : 'it limits what this agent may do',
        off: 'it is switched off in that file already',
        elsewhere: 'another of Codex’s files has a server of the same name, and that one would come in its place',
        lines: 'it cannot tell for sure which lines are its own and what they do',
        unsure: 'another of Codex’s files cannot be read either',
        list: 'it could not read its list of what it switched off before',
    };
    return `Genie does not switch ${entry === null ? 'this entry off' : `off ${entryNamed(entry)}`}: ${because[why]}.`;
}

/** What was done, on the card. */
export const switchedOffWords = (off: readonly CodexEntryName[]): string => (off.length === 0 ? 'Codex can read the file again.' : `${upper(inWords(off.map(entryNamed)))} ${off.length === 1 ? 'is' : 'are'} switched off.`);
/** The same in the agent's chat, one line for each, with its button. */
export const switchedOffNotice = (entry: CodexEntryName, file: string): string => `Genie switched off ${entryNamed(entry)} in ${file}, because it was not valid TOML. Codex starts without it.`;
export const putBackWords = (entry: CodexEntryName, file: string): string => `${upper(entryNamed(entry))} is back in ${file} as it was. Codex reads it at the next start.`;

/** Why, on its row in the settings. */
export const notUsedWhy = (row: CodexNotUsed): string => (row.kind === 'left-out' ? 'Left out: it has no address and no command.' : `Switched off by Genie${row.setting ? ' (a setting of Codex)' : ''}: it was not valid TOML.`);

/** Those that can be put back, their ids with a space between. */
export const switchedOffIds = (rows: readonly CodexNotUsed[] | undefined): string => (rows ?? []).flatMap((row) => (row.kind === 'switched-off' ? [row.id] : [])).join(' ');
