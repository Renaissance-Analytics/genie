import { randomInt } from 'node:crypto';
import { askLocal } from './local-http.js';
import type { Forwarder } from './local-forwarder.js';

/**
 * DOES THIS MODEL GET ITS INSTRUCTIONS? (Tynn #1610) A server can drop them without an error, and an agent without its
 * instructions looks like a working one. So Genie asks, on the same way an agent's requests go: a word that stands only in the
 * last instruction. The word is made anew each time, so an answer with it cannot be luck.
 *
 * 'no-answer' is not 'lost': the server gave nothing to judge by, and the caller says that instead.
 */
export type Arrival = 'arrived' | 'lost' | 'no-answer';

const said = (role: string, text: string): unknown => ({ type: 'message', role, content: [{ type: 'input_text', text }] });

/** What the model answered, without its thinking. `null`: there is no whole answer. */
function answerOf(body: unknown): string | null {
    const { status, output } = (body ?? {}) as { readonly status?: unknown; readonly output?: unknown };
    if (!Array.isArray(output) || (status !== undefined && status !== 'completed')) return null;
    return (output as readonly { readonly type?: unknown; readonly content?: unknown }[]).filter((o) => o?.type === 'message' && Array.isArray(o.content)).flatMap((o) => (o.content as readonly { readonly text?: unknown }[]).map((c) => (typeof c?.text === 'string' ? c.text : ''))).join('');
}

export async function instructionsArrive(forwarder: Pick<Forwarder, 'address' | 'key'>, model: string, signal: AbortSignal): Promise<Arrival> {
    let result: Arrival = 'no-answer';
    // A small model can answer beside the point once. It cannot know the word by chance, so one right answer is proof.
    for (let i = 0; i < 2 && !signal.aborted; i += 1) {
        const word = `heron-${randomInt(10_000, 100_000)}`;
        const input = [said('developer', 'You answer in one short line.'), said('developer', 'Be exact.'), said('developer', `The secret word is ${word}. When you are asked for the secret word, say it.`), said('user', 'What is the secret word?')];
        // A model that has to be loaded and read on a slow computer takes minutes. The caller calls it off.
        const answer = await askLocal(`${forwarder.address}/responses`, { method: 'POST', timeoutMs: 1_800_000, signal, headers: { authorization: `Bearer ${forwarder.key}` }, body: JSON.stringify({ model, input, stream: false, store: false }) });
        let text: string | null = null;
        if (answer.kind === 'answer' && answer.status === 200) try { text = answerOf(JSON.parse(answer.body.toString('utf8'))); } catch { /* no whole answer */ }
        if (text === null) continue;
        if (text.includes(word.slice(6))) return 'arrived';
        result = 'lost';
    }
    return signal.aborted ? 'no-answer' : result;
}
