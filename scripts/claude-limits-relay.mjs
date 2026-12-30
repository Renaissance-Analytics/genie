/**
 * THE MESSAGES API WITH LIMITS A CHECK SETS (Tynn #1542), on a test machine only. The real Claude Code of a run is pointed here, one path per
 * account (`/main`, `/aux`); what it asks goes on to the real model with the machine's own token, and the answer comes back with the
 * account's limits as `limits` says: how much of its 5 hours is used, or that it is refused. So a real limit is met without using one up.
 * The CLI holds only a stand-in for a sign-in. `requests`: when each account was asked, and how it was answered; also what was asked of
 * nobody, since it is not one of {@link ASKED}: a new thing the program asks for is seen there.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';

/** All that the program is known to ask of the model, and where that goes. Nothing of a request goes into an address. */
const ASKED = new Map([
    ['v1/messages', 'https://api.anthropic.com/v1/messages'],
    ['v1/messages?beta=true', 'https://api.anthropic.com/v1/messages?beta=true'],
    ['v1/messages/count_tokens', 'https://api.anthropic.com/v1/messages/count_tokens'],
    ['v1/messages/count_tokens?beta=true', 'https://api.anthropic.com/v1/messages/count_tokens?beta=true'],
]);

export async function limitsRelay({ tokenFile, limits }) {
    const requests = [], reset = Math.floor(Date.now() / 1000) + 4 * 3600;
    const said = (who) => {
        const { used, refused } = limits[who], status = refused ? 'rejected' : used >= 0.9 ? 'allowed_warning' : 'allowed', out = {
            status, reset, 'representative-claim': 'five_hour', 'fallback-percentage': 0.5, 'overage-status': 'rejected', 'overage-disabled-reason': 'org_level_disabled',
            '5h-status': status, '5h-reset': reset, '5h-utilization': refused ? 1 : used, '7d-status': 'allowed', '7d-reset': reset + 400_000, '7d-utilization': 0.2,
        };
        return Object.fromEntries(Object.entries(out).map(([k, v]) => [`anthropic-ratelimit-unified-${k}`, String(v)]));
    };
    const server = createServer(async (req, res) => {
        const [, who, ...rest] = req.url.split('/'), to = req.method === 'POST' && Object.hasOwn(limits, who) ? ASKED.get(rest.join('/')) : undefined, chunks = [];
        for await (const c of req) chunks.push(c);
        const note = { who, at: Date.now(), status: 0 };
        requests.push(note);
        if (to === undefined) {
            note.status = 404;
            note.why = `${req.method} ${req.url}`.slice(0, 200);
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end('{"type":"error","error":{"type":"not_found_error","message":"not here"}}');
            return;
        }
        if (limits[who].refused) {
            note.status = 429;
            res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '14400', 'x-should-retry': 'false', ...said(who) });
            res.end('{"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed the rate limit of this account. Please try again later."}}');
            return;
        }
        const headers = {};
        for (const [k, v] of Object.entries(req.headers)) if (/^(anthropic-|content-type$|accept$|user-agent$|x-app$)/.test(k)) headers[k] = v;
        try {
            const got = await fetch(to, { method: 'POST', headers: { ...headers, authorization: `Bearer ${readFileSync(tokenFile, 'utf8').trim()}`, 'accept-encoding': 'identity' }, body: Buffer.concat(chunks) });
            note.status = got.status;
            res.writeHead(got.status, { 'content-type': got.headers.get('content-type') ?? 'application/json', ...said(who) });
            if (!got.ok) { const words = await got.text(); note.why = words.slice(0, 200); res.end(words); return; }
            Readable.fromWeb(got.body).on('error', () => res.destroy()).pipe(res);
        } catch (error) {
            note.why = String(error).slice(0, 200);
            if (!res.headersSent) res.writeHead(529, { 'content-type': 'application/json' });
            res.end('{"type":"error","error":{"type":"overloaded_error","message":"the relay could not ask"}}');
        }
    });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close() };
}
