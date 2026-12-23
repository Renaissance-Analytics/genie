/**
 * HOOKS RUN IN GENIE'S SESSIONS, ALSO WHERE THE PERSON'S OWN SETTINGS SWITCH THEM OFF (Tynn #1192). Since prism-acp 0.50.1 every
 * Claude launch says `disableAllHooks: false`: Genie works through hooks of its own. So for a person whose Claude Code
 * settings hold that switch, hooks that did not run now do, and Genie says so: once per person and account, until they put it away.
 *
 * A workspace that is not trusted is still launched without its own settings (`settingSources: ['user']`), so its hooks do not run;
 * the person's own do there too, and the words say no more than that.
 */

/** The accounts whose notice was put away, as JSON (`{"<account id>":true}`). Hidden: bookkeeping. */
export const HOOKS_NOTICE_SETTING = 'hooks_notice_seen';

export interface HooksNoticeView {
    /** The account whose settings hold the switch: what Got it puts away. */
    readonly id: string;
    readonly account: string;
}

function table(raw: unknown): Record<string, unknown> {
    if (typeof raw !== 'string') return {};
    try { const v: unknown = JSON.parse(raw); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}; } catch { return {}; }
}
export const hooksNoticeSeen = (raw: unknown, id: string): boolean => { const seen = table(raw); return Object.hasOwn(seen, id) && seen[id] === true; };
export const withHooksNoticeSeen = (raw: unknown, id: string): string => JSON.stringify({ ...table(raw), [id]: true });

/** Whether this settings file switches hooks off. Nothing else in it is looked at, and one that cannot be read does not. */
export function switchesHooksOff(text: unknown): boolean {
    return table(text)['disableAllHooks'] === true;
}

/** What changes, what does not, and what they can do. */
export function hooksNoticeWords(account: string): { readonly title: string; readonly lines: readonly string[] } {
    return {
        title: 'Hooks now run in Genie',
        lines: [
            `Your Claude Code settings on ${account} switch hooks off. In Genie’s sessions they now run: your own, those of the plugins you have on, and those of workspaces you trust. Genie works through hooks of its own.`,
            'A workspace you have not trusted still runs none of its own. Outside Genie, your switch works as before.',
            'To stop some: untrust the workspace in its Settings, or turn the plugin off with /plugin in Claude Code. For a hook of your own, ask an agent to take it out.',
        ],
    };
}
