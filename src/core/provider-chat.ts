import { breather } from './breath.js';
import { utf8Bytes } from './tool-row-bound.js';
import type { StreamEvent } from './stream-event.js';
import type { ReadPrompt } from './unread-prompts.js';
import { linesFromEndOf } from './thread-store.js';

/**
 * WHAT WAS SAID, FROM THE PROVIDER'S OWN CONVERSATION FILE (Tynn #1251, part 2): Claude Code's `projects/<folder>/<id>.jsonl` and Codex's
 * `sessions/<day>/…<id>.jsonl`. Only read, never written. Read from its END, a chunk at a time, back to `since`: such a file is hundreds
 * of megabytes, nearly all of it tool output and the provider's own bookkeeping, and only a line that can be a message is parsed.
 *
 * Messages and compactions only. A step, a thought and a usage reading are in the provider's file in its own terms, and are not made up here.
 */
export type ProviderWithChats = 'claude' | 'codex';
export const hasChatFile = (provider: string): provider is ProviderWithChats => provider === 'claude' || provider === 'codex';

/** One thing that was said: `prompt` = it was handed to the agent and began (or joined) a turn. */
export interface Said {
    readonly at: number;
    readonly prompt: boolean;
    readonly event: Extract<StreamEvent, { kind: 'message' | 'divider' }>;
}

/** The most one look brings back; past either, the newest are kept. */
export const SAID_ROWS = 20_000;
export const SAID_BYTES = 32 * 1024 * 1024;

type Fields = Record<string, unknown>;
const fields = (v: unknown): Fields => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Fields) : {});
const list = (v: unknown): Fields[] => (Array.isArray(v) ? v.map(fields) : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** What Genie puts between its own words and the person's (core/session.ts `#send`). */
const BREAK = '\n\n---\n\n';
/** How each thing Genie puts ABOVE a person's words begins. */
const ABOVE = [
    /^Account switched to .+: /, /^The active account is .+ now, but you are still running on /, /^\[Genie\] Your previous turn was stopped by the provider \(/, /^You have \d+% until you hit your rate limit[.,]/,
    /^Conversation so far, from .+:/, /^This workspace was redocked from hibernation at /,
];
/** How each message Genie sends by itself begins: it is Genie's, never the person's. */
const GENIES = [
    'Genie is about to ', 'Genie shut down while ', 'Genie stopped you ', 'This workstation stopped suddenly while ', 'Genie moved you from ', 'Genie restarted you ', 'You were restarted (Restart in Genie)', 'You were signed out of your provider',
    'Claude Design login was run on this machine.', 'The provider\'s rate limit has reset.', 'The provider was overloaded and ', 'Your turn has been silent for ', '<!-- Written by Genie 2 ',
];
const KEEP_GOING = /^Your plan has \d+ of \d+ steps left, and you are in automated mode/;
/** Mail Genie handed over: its own card is in the chat already. */
const MAIL = /^(?:AgentInbox delivery: \d+ message|You have \d+ unread AgentInbox message)/;

/** The person's words, without what Genie put above them. */
function withoutAbove(said: string): string {
    let rest = said;
    while (ABOVE.some((begins) => begins.test(rest))) {
        // What was carried from another chat may hold the same break in it: the words follow the last one.
        const at = rest.startsWith('Conversation so far, from ') ? rest.lastIndexOf(BREAK) : rest.indexOf(BREAK);
        if (at === -1) return rest;
        rest = rest.slice(at + BREAK.length);
    }
    return rest;
}

/** A prompt as the chat shows it; `null` = nothing to show. */
function promptOf(blocks: readonly string[], images: number): Said['event'] | null {
    // Genie's words come in a block of their own when something is attached.
    const words = withoutAbove(blocks.join('')).trim();
    const attached = images > 0 ? { attachments: Array.from({ length: images }, () => 'image') } : {};
    if ((words === '' && images === 0) || MAIL.test(words)) return null;
    return KEEP_GOING.test(words) || GENIES.some((begins) => words.startsWith(begins))
        ? { kind: 'message', speaker: 'peer', peerName: 'genie', text: words, ...attached }
        : { kind: 'message', speaker: 'you', peerName: null, text: words, ...attached };
}
const reply = (words: string): Said['event'] | null => (words.trim() === '' ? null : { kind: 'message', speaker: 'agent', peerName: null, text: words });

/** What Claude Code writes itself where a person's words go. */
const CLAUDES = ['<command-name>', '<local-command-', '<task-notification>', '<system-reminder>', '[Request interrupted'];

/** What one line says; `given`: a prompt as the agent got it, also one the chat does not show. */
type Line = { prompt: boolean; event: Said['event'] | null; given?: ReadPrompt };
const prompted = (words: readonly string[], images: number): Line => ({ prompt: true, event: promptOf(words, images), given: { words: withoutAbove(words.join('')), images } });

function claudeSaid(line: Fields): Line | null {
    if (line['isSidechain'] === true) return null;
    if (line['type'] === 'system') {
        if (line['subtype'] !== 'compact_boundary') return null;
        const sizes = fields(line['compactMetadata']);
        return { prompt: false, event: { kind: 'divider', variant: 'compaction', before: count(sizes['preTokens']), after: count(sizes['postTokens']) } };
    }
    if (line['type'] === 'assistant') {
        // What Claude Code says in the model's place (an error, `No response requested.`) is not a reply.
        const message = fields(line['message']);
        if (line['isApiErrorMessage'] === true || message['model'] === '<synthetic>') return null;
        return { prompt: false, event: reply(list(message['content']).map((b) => (b['type'] === 'text' ? text(b['text']) : '')).join('')) };
    }
    // Words sent into a running turn are kept as an attachment of it.
    const steered = line['type'] === 'attachment' ? fields(line['attachment']) : null;
    if (steered !== null && (steered['type'] !== 'queued_command' || steered['commandMode'] !== 'prompt')) return null;
    if (steered === null && line['type'] !== 'user') return null;
    // Another program's words (a task that ended, a scheduled job), a summary and Claude Code's own notes are nobody's here.
    const from = steered ?? line;
    if (line['isMeta'] === true || line['isCompactSummary'] === true || from['isMeta'] === true || from['origin'] !== undefined && from['origin'] !== null || line['promptSource'] === 'system') return null;
    const content = steered !== null ? steered['prompt'] : fields(line['message'])['content'];
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : list(content);
    if (blocks.some((b) => b['type'] === 'tool_result')) return null;
    const words = blocks.flatMap((b) => (b['type'] === 'text' ? [text(b['text'])] : []));
    if (CLAUDES.some((begins) => words.join('').startsWith(begins))) return null;
    return prompted(words, blocks.filter((b) => b['type'] === 'image').length);
}

/** What Codex writes itself where a person's words go, in files from before it named each part's kind. */
const CODEXS = ['<environment_context>', '<user_instructions>', '# AGENTS.md instructions', '<turn_aborted>', '<skill>', '<subagent_notification>'];

function codexSaid(line: Fields): Line | null {
    if (line['type'] === 'compacted') return { prompt: false, event: { kind: 'divider', variant: 'compaction', before: null, after: null } };
    const item = fields(line['payload']);
    if (line['type'] !== 'response_item' || item['type'] !== 'message') return null;
    const parts = list(item['content']), words = parts.map((p) => text(p['text']));
    if (item['role'] === 'assistant') return { prompt: false, event: reply(words.join('')) };
    if (item['role'] !== 'user') return null;
    const kinds = fields(item['internal_chat_message_metadata_passthrough'])['content_item_kinds'];
    if (Array.isArray(kinds) ? !kinds.some((k) => typeof k === 'string' && k.startsWith('user.')) : CODEXS.some((begins) => words.join('').startsWith(begins))) return null;
    return prompted(words, parts.filter((p) => p['type'] === 'input_image').length);
}

/** The bytes a line has that can be a message; every other line is passed over unread. */
const MAY_SAY: Readonly<Record<ProviderWithChats, readonly string[]>> = {
    claude: ['"type":"user"', '"type":"assistant"', '"compact_boundary"', '"queued_command"'],
    codex: ['"type":"message"', '"type":"compacted"'],
};
const RESULT = '"type":"tool_result"', TEXT = '"type":"text"', ASSISTANT = '"type":"assistant"';

function lineOf(provider: ProviderWithChats, line: Buffer): (Line & { readonly at: number }) | null {
    if (!MAY_SAY[provider].some((bytes) => line.includes(bytes))) return null;
    // Tool results and tool calls are most of what is left, and the largest.
    if (provider === 'claude' && (line.includes(RESULT) || (line.includes(ASSISTANT) && !line.includes(TEXT)))) return null;
    let entry: Fields;
    try { entry = fields(JSON.parse(line.toString('utf8'))); } catch { return null; }
    const at = Date.parse(text(entry['timestamp']));
    if (!Number.isFinite(at)) return null;
    const said = provider === 'claude' ? claudeSaid(entry) : codexSaid(entry);
    return said === null ? null : { at, ...said };
}

/** What one line of the file says; `null` = nothing the chat shows. */
export function saidIn(provider: ProviderWithChats, line: Buffer): Said | null {
    const said = lineOf(provider, line);
    return said === null || said.event === null ? null : { at: said.at, prompt: said.prompt, event: said.event };
}

/** Everything said in the file after `since` (`null` = all of it), oldest first. `cut`: older ones were left out for the bound. */
export async function readSaid(provider: ProviderWithChats, path: string, since: number | null): Promise<{ readonly said: readonly Said[]; readonly cut: boolean }> {
    const newestFirst: Said[] = [];
    const breath = breather();
    let bytes = 0;
    for await (const lines of linesFromEndOf(path)) {
        for (const line of lines) {
            const pause = breath();
            if (pause !== null) await pause;
            const one = saidIn(provider, line);
            if (one === null) continue;
            if (since !== null && one.at <= since) return { said: newestFirst.reverse(), cut: false };
            bytes += one.event.kind === 'message' ? utf8Bytes(one.event.text) : 0;
            if (newestFirst.length >= SAID_ROWS || bytes > SAID_BYTES) return { said: newestFirst.reverse(), cut: true };
            newestFirst.push(one);
        }
    }
    return { said: newestFirst.reverse(), cut: false };
}

/** Lines of the file may stand a little out of the order of their times. */
const OUT_OF_ORDER_MS = 60_000;

/** The prompts the agent read from `since` to `until`, in any order: the file read from its end, and no further back than it must. */
export async function readPrompts(provider: ProviderWithChats, path: string, since: number, until: number): Promise<ReadPrompt[]> {
    const read: ReadPrompt[] = [];
    const breath = breather();
    for await (const lines of linesFromEndOf(path)) {
        for (const line of lines) {
            const pause = breath();
            if (pause !== null) await pause;
            const one = lineOf(provider, line);
            if (one === null) continue;
            if (one.at < since - OUT_OF_ORDER_MS) return read;
            if (one.given !== undefined && one.at >= since && one.at <= until) read.push(one.given);
        }
    }
    return read;
}
