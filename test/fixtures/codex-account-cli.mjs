/**
 * A STAND-IN CODEX for one account's folder (Tynn #1190): `app-server` over stdio and `logout`. What it knows is in files of its own in
 * the CODEX_HOME it was started with, so a run in the wrong folder answers for the wrong account. It reaches no network.
 *   standin-account.json  who is signed in (none = signed out)
 *   standin-limits.json   the answer to account/rateLimits/read
 *   standin-login.json    { url?, end?: 'success' | 'refused', together?: true }
 *   standin-silent.json   there = it is asked and answers nothing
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
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const end = (loginId, how) => {
    if (how === 'success') writeFileSync(at('account.json'), JSON.stringify({ type: 'chatgpt', email: 'second@example.invalid', planType: 'plus' }));
    send({ method: 'account/login/completed', params: { loginId, success: how === 'success', error: how === 'success' ? null : 'The sign-in was refused.' } });
};
createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params } = JSON.parse(line);
    asked(method);
    if (json('silent.json')) return;
    if (method === 'initialize') send({ id, result: {} });
    else if (method === 'account/read') { if (params.refreshToken !== false) asked('REFRESH'); send({ id, result: { account: json('account.json'), requiresOpenaiAuth: true } }); }
    else if (method === 'account/rateLimits/read') { const limits = json('limits.json'); send(limits ? { id, result: limits } : { id, error: { code: -32000, message: 'no limits here' } }); }
    else if (method === 'account/login/start') {
        const how = json('login.json') ?? {}, loginId = 'login-1';
        // One that ends before its start is even answered must not be missed.
        if (how.together) end(loginId, how.end);
        send({ id, result: { type: 'chatgpt', loginId, authUrl: how.url ?? 'https://auth.openai.com/oauth/authorize?client_id=standin' } });
        if (how.end && !how.together) { send({ method: 'account/login/completed', params: { loginId: 'another', success: false, error: 'not this one' } }); setTimeout(() => end(loginId, how.end), 50); }
    } else if (id !== undefined) send({ id, error: { code: -32601, message: `unknown ${method}` } });
}).on('close', () => process.exit(0));
