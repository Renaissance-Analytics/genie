/**
 * A STAND-IN FOR THE MODEL, so the REAL Codex CLI runs with no account and no tokens (Tynn #1153; the shape is
 * test/live/codex-resume-ttft.live.ts's): the Responses API's stream on 127.0.0.1, one short numbered reply per request.
 * Codex is pointed at it through its documented `model_providers` setting. A reply's number is never used twice, so a
 * reply seen in a ledger after a restart was made after it.
 */
import { createServer } from 'node:http';

export async function startStandinModel() {
    let served = 0;
    const server = createServer((req, res) => {
        req.resume();
        req.on('end', () => {
            if (req.method !== 'POST' || !(req.url ?? '').includes('/responses')) {
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ data: [], models: [] }));
                return;
            }
            served += 1;
            const id = `resp_${served}`;
            const event = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
            res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
            event('response.created', { response: { id } });
            event('response.output_item.done', { item: { type: 'message', role: 'assistant', id: `msg_${served}`, content: [{ type: 'output_text', text: `standin reply ${served}.` }] } });
            event('response.completed', { response: { id, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 2, output_tokens_details: null, total_tokens: 12 } } });
            res.end();
        });
    });
    await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
    const { port } = server.address();
    return {
        served: () => served,
        /** Codex's config.toml: its top-level keys, and the provider's own table. */
        settings: 'model = "stand-in"\nmodel_provider = "standin"\n',
        provider: ['[model_providers.standin]', 'name = "stand-in"', `base_url = "http://127.0.0.1:${port}/v1"`, 'wire_api = "responses"', 'requires_openai_auth = false', ''].join('\n'),
        close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(() => done()); }),
    };
}
/** The numbers of the stand-in's replies in a ledger's text. */
export const repliesIn = (text) => [...new Set([...String(text).matchAll(/standin reply (\d+)\./g)].map((m) => Number(m[1])))];
