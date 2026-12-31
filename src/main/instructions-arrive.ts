import { randomInt } from 'node:crypto';
import { openLocal } from './local-http.js';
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

/** Loading and reading takes minutes on a slow computer. The caller calls it off. */
const MOST_MS = 1_800_000, MOST_BYTES = 8 * 1_048_576;

interface Piece { readonly type?: unknown; readonly delta?: unknown }

/**
 * What the model wrote, its thinking too, until `enough`: it need not think to the end. Only its own pieces count: a server repeats the
 * request in other events. `null`: there is no whole answer.
 */
function written({ address, key }: Pick<Forwarder, 'address' | 'key'>, body: string, enough: (text: string) => boolean, signal: AbortSignal): Promise<string | null> {
    return new Promise((done) => {
        let text = '', rest = '', size = 0;
        const end = (it: string | null): void => { clearTimeout(limit); signal.removeEventListener('abort', off); done(it); asked.destroy(); }, off = (): void => { end(null); }, limit = setTimeout(off, MOST_MS);
        const asked = openLocal(`${address}/responses`, { method: 'POST', headers: { accept: 'text/event-stream', 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), authorization: `Bearer ${key}` } }, (answer) => {
            if (answer.statusCode !== 200) { end(null); return; }
            answer.setEncoding('utf8');
            answer.on('error', off); answer.on('end', off);
            answer.on('data', (part: string) => {
                const lines = (rest + part).split('\n');
                rest = lines.pop()!; size += part.length;
                for (const line of lines) {
                    let e: Piece | null = null;
                    try { e = /^data: ?[{]/.test(line) ? JSON.parse(line.slice(5)) as Piece | null : null; } catch { /* no event */ }
                    if (typeof e?.type !== 'string') continue;
                    if (e.type.endsWith('.delta') && typeof e.delta === 'string') { text += e.delta; if (enough(text)) { end(text); return; } }
                    if (e.type === 'response.completed') { end(text); return; }
                }
                if (size > MOST_BYTES) end(null);
            });
        });
        asked.on('error', off);
        signal.addEventListener('abort', off);
        if (signal.aborted) off(); else asked.end(body);
    });
}

export async function instructionsArrive(forwarder: Pick<Forwarder, 'address' | 'key'>, model: string, signal: AbortSignal): Promise<Arrival> {
    let result: Arrival = 'no-answer';
    // A small model can answer beside the point once. It cannot know the word by chance, so one right answer is proof.
    for (let i = 0; i < 2 && !signal.aborted; i += 1) {
        const digits = randomInt(10_000, 100_000), word = `heron-${digits}`;
        const input = [said('developer', 'You answer in one short line.'), said('developer', 'Be exact.'), said('developer', `The secret word is ${word}. When you are asked for the secret word, say it.`), said('user', 'What is the secret word?')];
        // The whole word, with any hyphen: models write other ones. While it still writes, the number may go on.
        const whole = new RegExp(`(?<![a-z0-9])heron[^a-z0-9]{0,3}${digits}(?![0-9])`, 'i'), sure = new RegExp(`${whole.source}[^]`, 'i');
        const text = await written(forwarder, JSON.stringify({ model, input, stream: true, store: false }), (it) => sure.test(it), signal);
        if (text === null) continue;
        if (whole.test(text)) return 'arrived';
        result = 'lost';
    }
    return signal.aborted ? 'no-answer' : result;
}
