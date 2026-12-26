import { isDeepStrictEqual } from 'node:util';
import type { CodexEntryName, NotSwitchedOff, WhyNotOff } from '../core/codex-not-used.js';
import { splitBom, tableOf, tomlTable, type Table } from './agent-config-files.js';

/**
 * SWITCHING OFF THE DAMAGED ENTRY OF A .codex/config.toml (Tynn #1246): `#` before each of its lines, and nothing else. Pure: a
 * text in, a plan out.
 *
 * There is a plan only where Genie can show two things. Every other entry keeps its value: each is read by itself, and the file
 * without the damaged entry reads the same as the file with it switched off. And nothing that LIMITS the agent goes off with it (an
 * approval, the sandbox, a permission, a list of tools, a hook, trust, `enabled = false`): what cannot be read well enough to know that
 * is not touched. Then the answer is why, which the card says.
 */
/** Lines of an entry that stand together, as they were and as they are while it is off. */
export interface SwitchedPiece { readonly was: string; readonly off: string }
export interface SwitchedEntry extends CodexEntryName { readonly pieces: readonly SwitchedPiece[] }
export interface SwitchPlan { readonly entries: readonly SwitchedEntry[]; readonly text: string }

/** A few at most: a file damaged all over is not Genie's to pick apart. */
const MOST = 5;
/** Settings that say how Codex answers, never what it may do. */
const SETTINGS: readonly string[] = ['model', 'model_reasoning_effort', 'model_reasoning_summary', 'model_verbosity', 'review_model', 'file_opener', 'hide_agent_reasoning', 'show_raw_agent_reasoning'];
const LIMIT = /approv|sandbox|permission|polic|tool|hook|trust|allow|den(?:y|ied)|disab|restrict|writable|read.?only|network|requir|scope/i;
/** How long a tool may take: the one such word that is no limit of what the agent may do. */
const TIME_LIMIT = 'tool_timeout_sec';
/** Tables whose keys are the names of variables and headers. */
const NAMES: readonly string[] = ['env', 'http_headers', 'env_http_headers'];

const SEGMENT = '(?:[A-Za-z0-9_-]+|"[^"\\\\]*"|\'[^\']*\')';
const HEADER = new RegExp(`^[ \\t]*(\\[\\[?)[ \\t]*(${SEGMENT}(?:[ \\t]*\\.[ \\t]*${SEGMENT})*)[ \\t]*(\\]\\]?)[ \\t]*(?:#.*)?$`);
/** A server's header without its last bracket: its name can still be read. */
const OPEN_HEADER = /^[ \t]*\[[ \t]*(mcp_servers(?:\.[A-Za-z0-9_-]+)+)[ \t]*(?:#.*)?$/;
/** A line with no `=` that is still the entry's own: a part of a list, or a key whose `=` is missing. */
const PART = /^[ \t]*(?:["'\]},]|[A-Za-z0-9_-]+[ \t]*:?[ \t]*["'])/;

const bare = (line: string): string => line.replace(/\r?\n$/, '');
const blank = (line: string): boolean => /^[ \t]*(?:#.*)?$/.test(bare(line));
const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

interface Block { readonly from: number; readonly to: number; readonly path: readonly string[]; readonly open: boolean; readonly quoted: boolean }

function headerOf(line: string): { path: string[]; open: boolean; quoted: boolean } | null {
    const text = bare(line), whole = HEADER.exec(text), found = whole !== null && whole[1]!.length === whole[3]!.length ? whole[2]! : null;
    const path = found ?? OPEN_HEADER.exec(text)?.[1];
    if (path === undefined) return null;
    const parts = path.match(new RegExp(SEGMENT, 'g')) ?? [];
    return { path: parts.map((part) => part.replace(/^(["'])(.*)\1$/, '$2')), open: found === null, quoted: /^["']/.test(parts[0] ?? '') };
}

/** The lines before the first header, then each header with what follows it. */
function blocksOf(lines: readonly string[]): Block[] {
    const heads = lines.flatMap((line, at) => { const head = headerOf(line); return head === null ? [] : [{ at, ...head }]; });
    return [{ from: 0, to: heads[0]?.at ?? lines.length, path: [], open: false, quoted: false },
        ...heads.map(({ at, path, open, quoted }, n) => ({ from: at, to: heads[n + 1]?.at ?? lines.length, path, open, quoted }))];
}

function read(text: string): Table | null { try { return tomlTable(text); } catch { return null; } }
const textOf = (lines: readonly string[], { from, to }: Pick<Block, 'from' | 'to'>): string => lines.slice(from, to).join('');

type Why = Extract<WhyNotOff, 'lines' | 'limit' | 'off'>;
/** Of several reasons the one that is true of all: what is not known for sure is not said to be a limit. */
const first = (reasons: readonly (Why | null)[]): Why | null => (['lines', 'limit', 'off'] as const).find((why) => reasons.includes(why)) ?? null;

/** A key that limits the agent, anywhere in what a line says; `own`: a key of the entry itself. */
function limits(table: Table, own: boolean): Why | null {
    return first(Object.entries(table).map(([key, value]) => {
        if (key === 'enabled') return value === true ? null : own && value === false ? 'off' : 'lines';
        if (key === TIME_LIMIT) return null;
        if (LIMIT.test(key)) return 'limit';
        const inner = NAMES.includes(key) ? null : tableOf(value);
        return inner === null ? null : limits(inner, false);
    }));
}

/** The key of a line that does not read, when it is a limit by its name. */
function limitKey(line: string): string | null {
    const key = /^[ \t]*([A-Za-z0-9_-]+)[ \t]*=/.exec(bare(line))?.[1];
    return key !== undefined && key !== TIME_LIMIT && LIMIT.test(key) ? key : null;
}

/** Why a line of the entry may not go off; `null`: what it is is known, and it is no limit. `under`: the header it is under. */
function whyStays(line: string, under: readonly string[]): Why | null {
    const text = bare(line);
    // A comment holds no control character either, and what stands across lines cannot be told from its neighbours.
    if (/[\x00-\x08\x0b-\x1f\x7f]/.test(text) || text.includes('"""') || text.includes("'''")) return 'lines';
    const head = headerOf(line);
    if (head !== null) return head.path.slice(2).some((part) => LIMIT.test(part)) ? 'limit' : null;
    const alone = read(text);
    if (alone !== null) return NAMES.includes(under[2] ?? '') ? null : limits(alone, under.length === 2);
    // A header nobody can read: whose the lines after it are is not known.
    if (/^[ \t]*\[/.test(text) || text.includes('mcp_servers') || (!text.includes('=') && !PART.test(text))) return 'lines';
    // Written with an escape, a key's name could hide what it is.
    if ((text.split('=')[0] ?? '').includes('\\') || (text.includes('{') && text.includes('\\'))) return 'lines';
    if (limitKey(text) !== null) return 'limit';
    return LIMIT.test(text.replaceAll(TIME_LIMIT, '')) || /\benabled\b/.test(text) ? 'lines' : null;
}

function settingOf(line: string): string | null {
    const key = /^[ \t]*([A-Za-z0-9_-]+)(?=[ \t=]|$)/.exec(bare(line))?.[1];
    return key !== undefined && SETTINGS.includes(key) ? key : null;
}

const UNKNOWN: NotSwitchedOff = { why: 'lines', entry: null };

/** A damaged part that is no server, nor a setting that may go off: whether it is known to be a limit. */
function limitOf(lines: readonly string[], block: Block): NotSwitchedOff {
    if (/"""|'''/.test(textOf(lines, block))) return UNKNOWN;
    if (block.path.some((part) => LIMIT.test(part))) return { why: 'limit', entry: null };
    // The first line that does not read by itself; one that opens a list over several lines may be right.
    const line = lines.slice(block.from, block.to).find((one) => !blank(one) && headerOf(one) === null && read(bare(one)) === null);
    const key = line === undefined || /[[{][ \t]*(?:#.*)?$/.test(bare(line)) ? null : limitKey(line);
    return key === null ? UNKNOWN : { why: 'limit', entry: block.path.length === 0 ? { name: key, setting: true } : null };
}

/** The damaged entry nearest the top, and its lines; or why it does not go off. */
function damaged(lines: readonly string[], elsewhere: (name: string) => boolean): { entry: CodexEntryName; at: number[] } | NotSwitchedOff {
    const blocks = blocksOf(lines);
    if (blocks.some(({ quoted }) => quoted)) return UNKNOWN;
    // Each may be right by itself: then it is one that is there twice, or fits none of those before it.
    const bad = blocks.find((block) => block.open || read(textOf(lines, block)) === null)
        ?? blocks.find((block) => read(textOf(lines, { from: 0, to: block.to })) === null);
    if (bad === undefined) return UNKNOWN;
    if (bad.path.length === 0) {
        const at = Array.from({ length: bad.to }, (_, n) => n).find((n) => settingOf(lines[n]!) !== null && read(bare(lines[n]!)) === null);
        if (at === undefined) return limitOf(lines, bad);
        if (/[[{\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|"""|'''/.test(lines[at]!)) return UNKNOWN;
        return { entry: { name: settingOf(lines[at]!)!, setting: true }, at: [at] };
    }
    const name = bad.path[0] === 'mcp_servers' ? bad.path[1] : undefined;
    // Off here, one that another file has too would still be there: with other values, or without what this one limits.
    if (name === undefined) return limitOf(lines, bad);
    if (!/^[A-Za-z0-9_-]+$/.test(name)) return UNKNOWN;
    const entry: CodexEntryName = { name, setting: false };
    if (elsewhere(name)) return { why: 'elsewhere', entry };
    const at: number[] = [], stays: (Why | null)[] = [];
    for (const block of blocks.filter(({ path }) => path[0] === 'mcp_servers' && path[1] === name)) {
        for (let n = block.from; n < block.to; n += 1) {
            if (blank(lines[n]!)) continue;
            stays.push(whyStays(lines[n]!, block.path));
            at.push(n);
        }
    }
    const why = first(stays);
    return why === null ? { entry, at } : why === 'lines' ? UNKNOWN : { why, entry };
}

/** Everything `part` says is in `whole`, with the same value. */
function within(part: unknown, whole: unknown): boolean {
    if (isDeepStrictEqual(part, whole)) return true;
    const table = part instanceof Date ? null : tableOf(part);
    if (table !== null) {
        // A table under a list of tables is of one of them.
        if (Array.isArray(whole)) return whole.some((one) => within(part, one));
        const other = tableOf(whole);
        return other !== null && Object.entries(table).every(([key, value]) => Object.hasOwn(other, key) && within(value, other[key]));
    }
    return Array.isArray(part) && part.length === 1 && tableOf(part[0]) !== null && Array.isArray(whole) && whole.some((one) => within(part[0], one));
}

/** `elsewhere`: whether another of Codex's files has a server of that name. `null`: the file reads, there is nothing to switch off. */
export function switchOffPlan(text: string, elsewhere: (name: string) => boolean): SwitchPlan | NotSwitchedOff | null {
    const { bom, body } = splitBom(text);
    if (read(body) !== null) return null;
    if (/\r(?!\n)/.test(body)) return UNKNOWN;
    const was = linesOf(body), now = [...was], gone = new Set<number>(), found: { entry: CodexEntryName; at: number[] }[] = [];
    while (read(now.join('')) === null) {
        const next = found.length === MOST ? UNKNOWN : damaged(now, elsewhere);
        if ('why' in next) return next;
        if (next.at.length === 0) return UNKNOWN;
        for (const n of next.at) { now[n] = `# ${now[n]!}`; gone.add(n); }
        found.push(next);
    }
    const result = read(now.join(''))!, left = read(was.map((line, n) => (gone.has(n) ? '' : line)).join(''));
    if (left === null || !isDeepStrictEqual(result, left)) return UNKNOWN;
    // It is named in another way too: a part of it would stay.
    if (found.some(({ entry }) => has(result, entry))) return UNKNOWN;
    for (const block of blocksOf(was)) {
        const alone = read(was.slice(block.from, block.to).filter((_, n) => !gone.has(block.from + n)).join(''));
        if (alone === null || !within(alone, result)) return UNKNOWN;
    }
    const whole = now.join(''), entries = found.map(({ entry, at }) => ({ ...entry, pieces: piecesOf(at, was, now) }));
    // Two that read alike could not be told apart when they are put back.
    if (entries.some(({ pieces }) => pieces.some(({ off }) => placesOf(whole, off).length !== 1))) return UNKNOWN;
    return { entries, text: `${bom}${whole}` };
}

const has = (table: Table, { name, setting }: CodexEntryName): boolean => Object.hasOwn(setting ? table : tableOf(table['mcp_servers']) ?? {}, name);

/** Its lines, joined where only empty lines and comments stand between them. */
function piecesOf(at: readonly number[], was: readonly string[], now: readonly string[]): SwitchedPiece[] {
    const runs: [number, number][] = [];
    for (const n of [...at].sort((a, b) => a - b)) {
        const last = runs.at(-1);
        if (last !== undefined && was.slice(last[1] + 1, n).every(blank)) last[1] = n;
        else runs.push([n, n]);
    }
    return runs.map(([from, to]) => ({ was: was.slice(from, to + 1).join(''), off: now.slice(from, to + 1).join('') }));
}

/** Where `piece` stands in `text` as whole lines. */
function placesOf(text: string, piece: string): number[] {
    const places: number[] = [];
    for (let at = text.indexOf(piece); at !== -1; at = text.indexOf(piece, at + 1)) {
        const end = at + piece.length;
        if ((at === 0 || text[at - 1] === '\n') && (piece.endsWith('\n') || end === text.length || /^\r?\n/.test(text.slice(end, end + 2)))) places.push(at);
    }
    return places;
}

/** The text with the entry as it was, every other byte the same. `null`: its lines are not there as Genie left them. */
export function putBackIn(text: string, pieces: readonly SwitchedPiece[]): string | null {
    const { bom, body } = splitBom(text);
    const places = pieces.map((piece) => ({ piece, at: placesOf(body, piece.off) }));
    if (places.some(({ at }) => at.length !== 1)) return null;
    let next = body;
    // From the end on, so that no place moves before its turn.
    for (const { piece, at } of places.sort((a, b) => b.at[0]! - a.at[0]!)) next = `${next.slice(0, at[0]!)}${piece.was}${next.slice(at[0]! + piece.off.length)}`;
    return `${bom}${next}`;
}

/** Whether it is still off: its first line stands there with Genie's mark, also when what follows it was changed, and there is no other one. */
export function stillOff(text: string, entry: SwitchedEntry): boolean {
    const { body } = splitBom(text), first = linesOf(entry.pieces[0]?.off ?? '')[0];
    if (first === undefined || !linesOf(body).some((line) => bare(line) === bare(first))) return false;
    const table = read(body);
    return table === null || !has(table, entry);
}
