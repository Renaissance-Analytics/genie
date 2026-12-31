import type { LocalServer } from './local-models.js';
import { trueWords } from './local-words.js';

/**
 * A REQUEST OF CODEX ON ITS WAY TO A MODEL ON THIS COMPUTER (Tynn #1610). Pure: main/local-forwarder.ts carries it.
 *
 * Codex sends its instructions as several "developer" messages. Measured 2026-12-30: Ollama drops them for some models without
 * an error, LM Studio gives some only the first and fails others. ONE "system" message at the start arrived with every model
 * tried. So all of them go into one, in their order, also those that come later in the conversation. One is left where it stands,
 * as the user's: the note Codex adds when a command runs longer, and again when it ends. Moved to the start it changes the start, and
 * the server reads the whole conversation anew (measured: 165 s for 7,000 tokens, each time). LM Studio does not know
 * Codex's groups of tools either ("namespace"): there each tool stands by itself, and a call of one gets its group back.
 *
 * ALL ELSE STAYS AS IT WAS WRITTEN, to the byte: the text is cut and joined, never written anew from what was read.
 */
export interface ToolGroup { readonly namespace: string; readonly name: string }
export type Carried = { readonly ok: true; readonly body: string; readonly groups: ReadonlyMap<string, ToolGroup>; /** For the log, with no word of the request. */ readonly note?: string; readonly late?: string } | { readonly ok: false; readonly reason: string };

/** Where one part of a JSON text stands. Only used on a text that JSON.parse took. */
interface Part { readonly from: number; readonly to: number }
interface Member extends Part { readonly key: string; readonly start: number }

const space = (text: string, at: number): number => { let i = at; while (text.charCodeAt(i) <= 32) i += 1; return i; };
function stringEnd(text: string, at: number): number {
    for (let i = at + 1; ; i += 1) { const c = text[i]; if (c === '"') return i + 1; if (c === undefined) return i; if (c === BACKSLASH) i += 1; }
}
/** By the element's name and nothing else in the message. Any other goes to the start: slow, but never lost. scripts/local-note-live.ts shows whether Codex still writes it so. */
const LATE = 'Codex sent an instruction in the middle of a conversation that Genie does not know. It went to the start, so the server reads the whole conversation again.';
const NOTE = /^\s*<command_sessions>[^<]*<[/]command_sessions>\s*$/;
const BACKSLASH = String.fromCharCode(92);
function valueEnd(text: string, at: number): number {
    if (text[at] === '"') return stringEnd(text, at);
    if (text[at] !== '{' && text[at] !== '[') { let i = at; while (i < text.length && !/[,\]}\s]/.test(text[i]!)) i += 1; return i; }
    let depth = 0;
    for (let i = at; i < text.length; ) {
        const c = text[i];
        if (c === '"') { i = stringEnd(text, i); continue; }
        if (c === '{' || c === '[') depth += 1;
        else if (c === '}' || c === ']') depth -= 1;
        i += 1;
        if (depth === 0) return i;
    }
    return text.length;
}
function members(text: string, at: number): Member[] {
    const out: Member[] = [];
    for (let i = space(text, at + 1); text[i] === '"'; ) {
        const keyEnd = stringEnd(text, i), from = space(text, space(text, keyEnd) + 1), to = valueEnd(text, from);
        out.push({ key: JSON.parse(text.slice(i, keyEnd)) as string, start: i, from, to });
        i = space(text, to);
        if (text[i] === ',') i = space(text, i + 1);
    }
    return out;
}
function items(text: string, at: number): Part[] {
    const out: Part[] = [];
    for (let i = space(text, at + 1); i < text.length && text[i] !== ']'; ) {
        const to = valueEnd(text, i);
        out.push({ from: i, to });
        i = space(text, to);
        if (text[i] === ',') i = space(text, i + 1);
    }
    return out;
}

const cut = (text: string, part: Part): string => text.slice(part.from, part.to);
/** An object's text with some members written anew or left out (`null`). */
const changed = (text: string, object: Part, change: Readonly<Record<string, string | null>>): string =>
    `{${members(text, object.from).flatMap((m) => { const to = change[m.key]; return to === undefined ? [text.slice(m.start, m.to)] : to === null ? [] : [`${JSON.stringify(m.key)}:${to}`]; }).join(',')}}`;
const no = (reason: string): Carried => ({ ok: false, reason });

interface Said { readonly type?: unknown; readonly role?: unknown; readonly content?: unknown; readonly name?: unknown; readonly namespace?: unknown; readonly description?: unknown; readonly tools?: unknown }
/** The text of an instruction. `null`: there is more in it than text. */
function textOf(message: Said): string | null {
    if (typeof message.content === 'string') return message.content;
    if (!Array.isArray(message.content)) return null;
    const parts = (message.content as readonly { readonly type?: unknown; readonly text?: unknown }[]).map((p) => (p?.type === 'input_text' && typeof p.text === 'string' ? p.text : null));
    return parts.includes(null) ? null : parts.join('');
}

export function carryRequest(body: string, server: LocalServer, system: NodeJS.Platform): Carried {
    let read: Record<string, unknown>;
    try { read = JSON.parse(body) as Record<string, unknown>; } catch { return no('The request could not be read.'); }
    if (typeof read !== 'object' || read === null || Array.isArray(read) || !Array.isArray(read['input'])) return no('The request has no conversation in it.');
    const all = members(body, space(body, 0)), one = (key: string): Member | undefined => all.find((m) => m.key === key);
    if (new Set(all.map((m) => m.key)).size !== all.length) return no('The request says something twice.');

    const edits: Array<Part & { readonly text: string }> = [], groups = new Map<string, ToolGroup>(), instructions: string[] = [], aboutGroups: string[] = [];
    const own = one('instructions');
    if (own && typeof read['instructions'] === 'string' && read['instructions'] !== '') { instructions.push(read['instructions']); edits.push({ from: own.from, to: own.to, text: '""' }); }

    const apart = server === 'lmstudio', tools = one('tools');
    if (apart && tools && Array.isArray(read['tools'])) {
        const list = read['tools'] as readonly Said[], names = new Set(list.filter((t) => t?.type !== 'namespace').map((t) => t?.name));
        const written = items(body, tools.from).flatMap((part, i) => {
            const group = list[i]!;
            if (group?.type !== 'namespace') return [cut(body, part)];
            if (typeof group.description === 'string' && group.description !== '') aboutGroups.push(`${String(group.name)}: ${group.description}`);
            const inside = members(body, part.from).find((m) => m.key === 'tools');
            return !inside || !Array.isArray(group.tools) ? [] : items(body, inside.from).map((tool, k) => {
                const name = String((group.tools as readonly Said[])[k]?.name), flat = `${String(group.name)}__${name}`;
                if (names.has(flat)) names.add(null);
                names.add(flat);
                groups.set(flat, { namespace: String(group.name), name });
                return changed(body, tool, { name: JSON.stringify(flat) });
            });
        });
        if (names.has(null)) return no('Two tools would have the same name on this server.');
        // Also a group with no tool in it: this server does not know the word.
        if (list.some((t) => t?.type === 'namespace')) edits.push({ from: tools.from, to: tools.to, text: `[${written.join(',')}]` });
    }

    const input = one('input')!, conversation = read['input'] as readonly Said[];
    let moved = false, unread = false, talk = false, late = false;
    const kept = items(body, input.from).flatMap((part, i) => {
        const item = conversation[i]!;
        // By the role alone: a message may leave out that it is one.
        if (item?.role === 'developer' || item?.role === 'system') { const text = textOf(item); moved = true; if (text !== null && NOTE.test(text)) return [JSON.stringify({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] })]; if (text === null) unread = true; else instructions.push(text); late ||= talk; return []; }
        talk = true;
        if (apart && item?.type === 'function_call' && typeof item.namespace === 'string') { moved = true; return [changed(body, part, { name: JSON.stringify(`${item.namespace}__${String(item.name)}`), namespace: null })]; }
        return [cut(body, part)];
    });
    if (unread) return no('An instruction in the request holds more than text.');
    const given = (Array.isArray(read['tools']) ? read['tools'] as readonly Said[] : []).flatMap((t) => [t, ...(Array.isArray(t?.tools) ? t.tools as readonly Said[] : [])]).map((t) => String(t?.name));
    const { text: first, note } = trueWords([...instructions, ...aboutGroups].filter((t) => t !== '').join('\n\n'), new Set(given), system);
    if (moved || first !== '') edits.push({ from: input.from, to: input.to, text: `[${[...(first === '' ? [] : [JSON.stringify({ type: 'message', role: 'system', content: [{ type: 'input_text', text: first }] })]), ...kept].join(',')}]` });

    let out = body;
    for (const e of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to);
    return { ok: true, body: out, groups, ...(note === undefined ? {} : { note }), ...(late ? { late: LATE } : {}) };
}

/** One line of a streamed answer: a call of a tool that was taken out of its group gets the group back. */
export function giveBack(line: string, groups: ReadonlyMap<string, ToolGroup>): string {
    if (groups.size === 0 || !/^data: ?[{]/.test(line) || !line.includes('"function_call"')) return line;
    const start = line.indexOf('{');
    try { JSON.parse(line.slice(start)); } catch { return line; }
    const edits: Array<Part & { readonly text: string }> = [];
    // Only where a call stands in Codex's protocol: "item" of an event, and "response.output" at the end. Going into everything
    // would read what is nested over and over, and this runs in Genie's own process.
    const inside = (at: Part | undefined, key: string): Member | undefined => (at && line[at.from] === '{' ? members(line, at.from).find((m) => m.key === key) : undefined);
    const event: Part = { from: start, to: line.length }, item = inside(event, 'item'), output = inside(inside(event, 'response'), 'output');
    for (const call of [...(item ? [item] : []), ...(output && line[output.from] === '[' ? items(line, output.from) : [])]) {
        const name = inside(call, 'name'), type = inside(call, 'type');
        if (!name || !type || cut(line, type) !== '"function_call"') continue;
        const group = groups.get(JSON.parse(cut(line, name)) as string);
        if (group) edits.push({ from: name.from, to: name.to, text: `${JSON.stringify(group.name)},"namespace":${JSON.stringify(group.namespace)}` });
    }
    let out = line;
    for (const e of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to);
    return out;
}
