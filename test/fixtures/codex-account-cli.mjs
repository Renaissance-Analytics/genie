/**
 * A STAND-IN CODEX for one account's folder (Tynn #1190): `app-server` over stdio and `logout`. What it knows is in files of its own in
 * the CODEX_HOME it was started with, so a run in the wrong folder answers for the wrong account. It reaches no network.
 *   standin-account.json  who is signed in (none = signed out)
 *   standin-limits.json   the answer to account/rateLimits/read
 *   standin-login.json    { url?, end?: 'success' | 'refused', together?: true }
 *   standin-refused.json  the saved sign-in is refused, as Codex 0.180.0 says it: 'at-once' (the first question in a process is an error, the
 *                         next ones say nobody), or 'at-limits' (only once the limits were asked)
 *   standin-offline.json  there = every question about the account is an error, as Codex 0.180.0 answers with no network
 *   standin-silent.json   there = it is asked and answers nothing
 *   standin-saves.json    there = once its input closes it still saves something, for half a second, and ends by itself
 *   standin-asked.log     what it was asked, one a line
 */
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const home = process.env.CODEX_HOME;
if (!home) { console.error('no CODEX_HOME'); process.exit(3); }
const at = (name) => join(home, `standin-${name}`);
const json = (name) => (existsSync(at(name)) ? JSON.parse(readFileSync(at(name), 'utf8')) : null);
const asked = (line) => appendFileSync(at('asked.log'), `${line}\n`);

if (process.argv.includes('logout')) {
    asked('logout');
    if (json('login.json')?.logoutFails) process.exit(1);
    rmSync(at('account.json'), { force: true });
    process.exit(0);
}
asked(`app-server in ${process.cwd()}`);
const refused = json('refused.json');
let gone = false;
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const end = (loginId, how) => {
    if (how === 'success') writeFileSync(at('account.json'), JSON.stringify({ type: 'chatgpt', email: 'second@example.invalid', planType: 'plus' }));
    send({ method: 'account/login/completed', params: { loginId, success: how === 'success', error: how === 'success' ? null : 'The sign-in was refused.' } });
};
createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params } = JSON.parse(line);
    asked(method);
    if (json('silent.json')) return;
    const wrong = (message) => send({ id, error: { code: -32603, message } });
    if (method === 'initialize') send({ id, result: {} });
    else if (json('offline.json') && /^account[/](read|rateLimits)/.test(method)) wrong(method === 'account/read' ? 'workspace routing discovery failed' : 'failed to fetch codex rate limits: error sending request for url (https://chatgpt.com/backend-api/wham/usage)');
    else if (refused && method === 'account/rateLimits/read') { gone = true; wrong('failed to fetch codex rate limits: 401 Unauthorized'); }
    else if (refused && method === 'account/read' && (gone || refused === 'at-once')) { if (gone) send({ id, result: { account: null, requiresOpenaiAuth: true } }); else { gone = true; wrong('Your access token could not be refreshed. Please log out and sign in again.'); } }
    else if (method === 'account/read') { if (params.refreshToken !== false) asked('REFRESH'); send({ id, result: { account: json('account.json'), requiresOpenaiAuth: true } }); }
    else if (method === 'account/rateLimits/read') { const limits = json('limits.json'); send(limits ? { id, result: limits } : { id, error: { code: -32000, message: 'no limits here' } }); }
    else if (method === 'account/login/start') {
        const how = json('login.json') ?? {}, loginId = 'login-1';
        // One that ends before its start is even answered must not be missed.
        if (how.together) end(loginId, how.end);
        send({ id, result: { type: 'chatgpt', loginId, authUrl: how.url ?? 'https://auth.openai.com/oauth/authorize?client_id=standin' } });
        if (how.end && !how.together) { send({ method: 'account/login/completed', params: { loginId: 'another', success: false, error: 'not this one' } }); setTimeout(() => end(loginId, how.end), 50); }
    } else if (id !== undefined) send({ id, error: { code: -32601, message: `unknown ${method}` } });
}).on('close', () => { if (json('saves.json')) setTimeout(() => { asked('saved'); process.exit(0); }, 500); else process.exit(0); });
