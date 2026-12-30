import type { DeckItem } from './deck.js';
import { CLAUDE_CLI_MINIMUM } from './claude-cli-version.js';
import { compareVersions } from './host-version.js';
import { cliVersion } from './startup-updates.js';
import { formatBytes } from './workspace-storage.js';

/**
 * WHAT CLAUDE CODE KEEPS BESIDE AN AGENT'S CHAT (Tynn #1526): its helpers' own chats and its long tool results. They only grow. Genie
 * removes none of them until a person sets a limit; then the oldest go first, until the agent is under it. The agent's own chat is no
 * part of this: it is never removed, shortened or written. Pure: which files, and the words. main/kept-files.ts looks and removes.
 */

/** What a limit can be, in GB, and how many days are always kept. Fixed steps: a value from outside that is none of them is refused. */
export const LIMIT_GB = [1, 2, 5, 10, 20] as const;
export const KEEP_DAYS = [7, 14, 30, 90] as const;
export interface KeepRule { readonly gb: (typeof LIMIT_GB)[number]; readonly days: (typeof KEEP_DAYS)[number] }
/** Filled in when somebody turns the limit on. */
export const FIRST_RULE: KeepRule = { gb: 2, days: 7 };
export const GB = 1024 ** 3;
export const DAY_MS = 86_400_000;

export function ruleFrom(value: unknown): KeepRule | null {
    const v = value as Partial<KeepRule> | null;
    const gb = LIMIT_GB.find((n) => n === v?.gb), days = KEEP_DAYS.find((n) => n === v?.days);
    return gb === undefined || days === undefined ? null : { gb, days };
}

/** One helper's chat with its description, or one long result. `rel` is its place in the chat's folder. */
export interface KeptFile {
    readonly rel: string;
    readonly kind: 'helper' | 'result';
    readonly bytes: number;
    /** When it was last used; `null` = that cannot be read, so it is never removed. */
    readonly usedAt: number | null;
}

/** The helper's id in the name of its chat, as Claude Code writes it; `null` for any other name. */
export const helperOf = (rel: string): string | null => /^subagents\/agent-([A-Za-z0-9_-]+)\.jsonl$/.exec(rel)?.[1] ?? null;
/** Whether this is a file the limit is about. Anything else in the folder is somebody else's and stays. */
export const kindOf = (rel: string): KeptFile['kind'] | null => (helperOf(rel) !== null ? 'helper' : /^tool-results\/[^/]+$/.test(rel) ? 'result' : null);

/** A date in the future is a wrong clock's, not a use: nothing is concluded from it. */
const usable = (file: KeptFile, now: number): file is KeptFile & { usedAt: number } => file.usedAt !== null && file.usedAt <= now;

/**
 * What goes, oldest first, until what is left is under the limit. `held`: the helpers that are cut off or still waited for. Never a file
 * of the last days, one whose age is unknown, or one of theirs, also when the agent stays over the limit for it.
 */
export function dueFiles(files: readonly KeptFile[], rule: KeepRule, now: number, held: ReadonlySet<string> = new Set(), gb = GB): KeptFile[] {
    let over = files.reduce((sum, f) => sum + f.bytes, 0) - rule.gb * gb;
    const due: KeptFile[] = [];
    if (over <= 0) return due;
    const may = files.filter((f) => usable(f, now) && now - f.usedAt! >= rule.days * DAY_MS && !held.has(helperOf(f.rel) ?? '')).sort((a, b) => a.usedAt! - b.usedAt! || (a.rel < b.rel ? -1 : 1));
    for (const file of may) {
        if (over <= 0) break;
        due.push(file);
        over -= file.bytes;
    }
    return due;
}

/** One agent on the page. */
export interface KeptAgentRow {
    readonly id: string;
    readonly name: string;
    readonly workspace: string;
    readonly bytes: number;
    readonly files: number;
    /** With a limit: what is still to go, and why it has not gone. 0 = under the limit, or nothing may go. */
    readonly waits: number;
    readonly open: boolean;
}

export interface KeptPlan {
    readonly id: string;
    readonly rule: KeepRule;
    readonly now: { readonly files: number; readonly bytes: number; readonly agents: number; readonly from: number | null; readonly to: number | null };
    /** Agents that are open: what would go when they next stop. */
    readonly later: { readonly files: number; readonly bytes: number; readonly agents: readonly string[] };
}

/**
 * WHY GENIE CANNOT TELL WHICH CHATS ARE OPEN, and so removes nothing. Claude Code says which in a file of its own (main/kept-files.ts), seen
 * with {@link CLAUDE_CLI_MINIMUM} and later. An older one can be here: Genie asks for that version only of an agent that asks about its calls.
 *  - `version`: which Claude Code this computer has could not be read; `old`: it is older than that;
 *  - `chats`: one runs that has written no such file while a folder for them is missing, or one of these files cannot be read.
 */
export type KeptUnsure = { readonly why: 'version' | 'chats' } | { readonly why: 'old'; readonly version: string };

export function unsureVersion(said: string | null): KeptUnsure | null {
    const version = cliVersion(said);
    if (version === null) return { why: 'version' };
    return compareVersions(version, CLAUDE_CLI_MINIMUM) < 0 ? { why: 'old', version } : null;
}

export const unsureWords = (unsure: KeptUnsure): string => `Genie removes nothing now, because ${
    unsure.why === 'version' ? 'it could not read which version of Claude Code this computer has'
    : unsure.why === 'old' ? `Claude Code ${unsure.version} does not say which chats it has open. Version ${CLAUDE_CLI_MINIMUM} and later do`
    : 'Claude Code is running and does not say which chats it has open'}.`;

/** The processes of Claude Code itself, however it was installed; the Claude desktop app is another program. `null` = none could be listed. */
export function claudeProcesses(all: readonly { readonly pid: number; readonly executable: string; readonly commandLine?: string | null }[]): ReadonlySet<number> | null {
    if (all.length === 0) return null;
    const slashes = (text: string): string => text.replace(/\\/g, '/').toLowerCase();
    return new Set(all.filter(({ executable, commandLine }) => {
        const path = slashes(executable), line = slashes(commandLine ?? '');
        if (path.includes('/anthropicclaude/') || path.includes('/windowsapps/')) return false;
        return /\/claude(\.exe)?$/.test(path) || path.includes('/claude/versions/') || (/\/(node|bun)(\.exe)?$/.test(path) && line.includes('/claude-code/'));
    }).map((p) => p.pid));
}

export interface KeptView {
    /** When it was measured; `null` = not yet. */
    readonly at: number | null;
    readonly measuring: boolean;
    readonly helpers: number;
    readonly results: number;
    readonly files: number;
    /** Largest first. */
    readonly agents: readonly KeptAgentRow[];
    /** `null` = keep everything, as delivered. */
    readonly rule: KeepRule | null;
    /** An organisation's own setting says how long chats are kept (`says`), or its file cannot be read (`unread`): Genie removes nothing. */
    readonly organisation: 'says' | 'unread' | null;
    /** Which chats are open cannot be told: nothing is removed, and no limit can be set. */
    readonly unsure: KeptUnsure | null;
    readonly plan: KeptPlan | null;
    readonly removing: boolean;
    readonly last: { readonly at: number; readonly files: number; readonly bytes: number; readonly agents: number } | null;
    /** What could not be done, in words. */
    readonly problem: string | null;
}

const files = (n: number): string => `${n.toLocaleString('en-US')} ${n === 1 ? 'file' : 'files'}`;
const agents = (n: number): string => `${n} ${n === 1 ? 'agent' : 'agents'}`;
const names = (all: readonly string[]): string => (all.length <= 2 ? all.join(' and ') : `${all[0]}, ${all[1]} and ${all.length - 2} more`);

/** "214 files, 1.5 GB, of 1 agent", the same words before and after. */
export const amountWords = (a: { readonly files: number; readonly bytes: number; readonly agents: number }): string => (a.files === 0 ? 'Nothing' : `${files(a.files)}, ${formatBytes(a.bytes)}, of ${agents(a.agents)}`);
export const laterWords = (later: KeptPlan['later']): string | null => (later.files === 0 ? null : `${formatBytes(later.bytes)} of ${names(later.agents)}, when ${later.agents.length === 1 ? 'it next stops' : 'they next stop'}`);
export const setWords = (plan: KeptPlan): string => (plan.now.files === 0 ? 'Set the limit' : `Set the limit and remove ${formatBytes(plan.now.bytes)}`);

export const KEPT_DISK_DECK_ID = 'genie:disk-nearly-full';
export const KEPT_DISK_OPEN_OPTION = 'open-storage';
export const STORAGE_ROUTE = 'genie://settings/storage';

/** THE ONE NOTICE about all of this: it opens the page, or is put away for a day. */
export const diskDeckItem = (at: { readonly free: number; readonly kept: number; readonly machine: string; readonly at: number }): DeckItem => ({
    id: KEPT_DISK_DECK_ID, source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: null,
    title: `The disk of ${at.machine} is nearly full`, blocking: false, priority: 'normal', at: at.at,
    answer: { kind: 'inline', options: [{ id: KEPT_DISK_OPEN_OPTION, label: 'Open Storage', tone: 'ok' }, { id: 'later', label: 'Not now', tone: 'neutral' }] },
    forwardedFrom: null,
    why: `${formatBytes(at.free)} is free. Your agents' helpers and long results take ${formatBytes(at.kept)}.`,
});

/** The disk of the chats is nearly full below this. */
export const NEARLY_FULL_BYTES = 5 * GB;
/**
 * Whether the one notice is due. Put away with Not now it comes back after a day at the earliest, while the disk is still nearly full; and
 * never when there is nothing the page could do about it: nothing is kept, or the limit is on and nothing is left to remove.
 */
export function noticeDue(at: { readonly free: number | null; readonly kept: number; readonly rule: KeepRule | null; readonly left: number; readonly putAwayAt: number | null; readonly now: number }): boolean {
    if (at.free === null || at.free >= NEARLY_FULL_BYTES || at.kept === 0) return false;
    if (at.rule !== null && at.left === 0) return false;
    return at.putAwayAt === null || at.now - at.putAwayAt >= DAY_MS || at.putAwayAt > at.now;
}
