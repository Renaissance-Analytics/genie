import { secretIn } from './secret-scan.js';
import type { ToolKind } from './stream-event.js';

/**
 * WHAT A HELPER DID LAST, AND WHAT IT REPORTED, IN PLAIN WORDS (Tynn #1426). A helper's own steps are commands, paths and
 * tool names; the person asked what it is doing. So a step is said by its KIND, in fixed words. Only a command may be said in
 * the agent's own words, and only when they are plainly words: anything that could be a path, an address, a file's name or a
 * key is "Ran a command".
 */
export const RAN_A_COMMAND = 'Ran a command';

const BY_NAME: Readonly<Record<string, string>> = {
    Read: 'Read a file', NotebookRead: 'Read a file',
    Edit: 'Changed a file', MultiEdit: 'Changed a file', Write: 'Changed a file', NotebookEdit: 'Changed a file',
    Grep: 'Searched the project', Glob: 'Searched the project', LS: 'Searched the project',
    WebFetch: 'Read a web page', WebSearch: 'Searched the web',
    TodoWrite: 'Updated its list of steps', TaskCreate: 'Updated its list of steps', TaskUpdate: 'Updated its list of steps',
    Agent: 'Started a helper', Task: 'Started a helper', SendMessage: 'Sent a message',
};
const BY_KIND: Readonly<Record<ToolKind, string | null>> = {
    read: 'Read a file', edit: 'Changed a file', search: 'Searched the project', fetch: 'Read a web page', execute: RAN_A_COMMAND, think: null, other: null,
};

/** What one call did. `name` is the provider's own; `input` may not have come yet. */
export function lastDid(name: string | null, kind: ToolKind | null, input: unknown): string {
    if (name !== null && name.startsWith('mcp__')) {
        if (/playwright|browser|chrome/i.test(name)) return /navigate/i.test(name) ? 'Opened a page in the browser' : 'Worked in the browser';
        return /^mcp__(?:\w*_)?tynn__/i.test(name) ? 'Worked in Tynn' : 'Used a tool';
    }
    if (name === 'Bash' || name === 'PowerShell' || (kind === 'execute' && (name === null || BY_NAME[name] === undefined))) {
        const said = typeof input === 'object' && input !== null ? (input as Record<string, unknown>)['description'] : undefined;
        return typeof said === 'string' && plainWords(said) ? said.trim() : RAN_A_COMMAND;
    }
    return (name !== null ? BY_NAME[name] : undefined) ?? (kind !== null ? BY_KIND[kind] : null) ?? 'Used a tool';
}

const LONGEST_WORD = 24;
/** Words and simple punctuation, nothing else: no slash, backslash, underscore, `=`, `$`, `@`, quote of code. */
const ONLY_WORDS = /^[\p{L}\p{N} ,.;:!?()'’–+-]{3,80}$/u;
/** `a.b` and `host:80`, an option, a file known by its bare name, a long number, letters and digits mixed as a key mixes them. */
const NOT_WORDS = [/\S[.:]\S/, /(?:^|\s)-/, /\b(?:Dockerfile|Makefile|README|LICENSE|CHANGELOG|localhost)\b/i, /\d{6,}/, /(?=[a-z\d-]*\d)(?=[a-z\d-]*[a-z])[a-z\d-]{8,}/i];
/** A sentence about a secret may hold it. */
const OF_A_SECRET = /pass(?:word|phrase|wd|code)|secret|token|credential|\bkeys?\b|\bpin\b/i;

/** Whether a command's own description is safe to say as it is. In doubt it is not. */
export function plainWords(text: string): boolean {
    const t = text.trim();
    return ONLY_WORDS.test(t) && !NOT_WORDS.some((shape) => shape.test(t)) && !OF_A_SECRET.test(t)
        && t.split(/\s+/).every((word) => word.length <= LONGEST_WORD) && secretIn(t) === null;
}

/** Cut at a word, with a mark that there is more. */
export function cutWords(text: string, max: number): string {
    if (text.length <= max) return text;
    const cut = text.slice(0, max - 1);
    const space = cut.lastIndexOf(' ');
    return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Longest start of a report a chat row holds; the whole of it is in the Agent view. */
export const REPORT_START = 280;

/** Of that start, what one line of the list holds. */
export const LINE_REPORT = 140;

/** The start of a helper's report, without its Markdown. Empty when there is none, or when it looks like it holds a key. */
export function reportStart(report: string | null): string {
    if (report === null || secretIn(report) !== null) return '';
    const text = report
        .replace(/```[\s\S]*?(?:```|$)/g, ' ')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/^\s*(?:#{1,6}|[-*+]|\d+\.|>)\s+/gm, '')
        .replace(/\*\*|__|`/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    return cutWords(text, REPORT_START);
}
