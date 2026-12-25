#!/usr/bin/env node
/**
 * A STAND-IN CODEX FOR THE CODEX ACCOUNTS ROW (Tynn #1190, scripts/codex-accounts-cdp.mjs); never in the suite, never on a desktop.
 *
 * It answers as `codex app-server`, `codex logout` and `codex` alone (Take Over), each for the CODEX_HOME it was started with (none: the
 * main one, `~/.codex`), so a run in the wrong folder answers for the wrong account. It reaches no network. Beside this file:
 *   homes/<hash>.json   what one home holds: { home, account, limits }; `refused`: its saved sign-in is no longer accepted; `offline`: nothing
 *                       can be asked (both as measured on 0.180.0 for Tynn #1325)
 *   finish-login.json   { email, plan }: the person finished in the browser; the sign-in that waits is done, in its own home
 *   calls.jsonl         every start and every question that matters: { home, main, args | method, threadId }
 * A conversation is a file in that home's `sessions`, named as Codex names it. One that is not there is refused, as Codex refuses it.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mainHome = join(homedir(), '.codex');
const home = process.env.CODEX_HOME || mainHome;
const args = process.argv.slice(2);
const call = (what) => appendFileSync(join(here, 'calls.jsonl'), `${JSON.stringify({ home, main: home === mainHome, ...what })}\n`);
const file = join(here, 'homes', `${createHash('sha256').update(home).digest('hex').slice(0, 16)}.json`);
const state = () => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return { home, account: null, limits: null }; } };
const keep = (next) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(next)); };

if (args.includes('--version') || args.includes('-V')) { console.log('codex-cli 0.180.0'); process.exit(0); }
call({ args });
if (args[0] === 'login' && args[1] === 'status') { const on = state().account !== null; console.log(on ? 'Logged in using ChatGPT' : 'Not logged in'); process.exit(on ? 0 : 1); }
if (args[0] === 'logout') { keep({ ...state(), account: null }); process.exit(0); }
if (args[0] !== 'app-server') {
    // Codex itself, in a terminal: it says who it is signed in as and stays open, as the real one does.
    console.log(`Stand-in Codex\n\nSigned in as ${state().account?.email ?? 'nobody'}\n`);
    setInterval(() => {}, 60_000);
    process.stdin.on('end', () => process.exit(0)).resume();
} else serve();

/** The conversation's file under `sessions`, or null. */
function rollout(threadId, dir = join(home, 'sessions')) {
    if (!existsSync(dir)) return null;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const at = join(dir, entry.name);
        if (entry.isDirectory()) { const found = rollout(threadId, at); if (found) return found; } else if (entry.name.includes(threadId)) return at;
    }
    return null;
}

function serve() {
    const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    let threadId = null, turn = 0, waiting = null, asked = 0;
    createInterface({ input: process.stdin }).on('line', (line) => {
        let frame; try { frame = JSON.parse(line); } catch { return; }
        const { id, method, params } = frame;
        const answer = (result) => send({ id, result });
        const refuse = (message) => send({ id, error: { code: -32600, message } });
        if (method === undefined || id === undefined) return;
        if (method === 'initialize') return answer({ serverInfo: { name: 'codex-accounts-stub', version: '0.0.0' }, capabilities: {} });
        if (method === 'config/read') return answer({ config: { mcp_servers: {}, shell_environment_policy: {} } });
        if (method === 'account/read' && state().offline) return send({ id, error: { code: -32603, message: 'workspace routing discovery failed' } });
        // The first question of a process ends in an error; from then on it knows that nobody is signed in.
        if (method === 'account/read' && state().refused) {
            return ++asked === 1 ? send({ id, error: { code: -32603, message: 'Your access token could not be refreshed. Please log out and sign in again.' } }) : answer({ account: null, requiresOpenaiAuth: true });
        }
        if (method === 'account/read') return answer({ account: state().account, requiresOpenaiAuth: true });
        if (method === 'account/rateLimits/read') return answer({ rateLimits: state().limits ?? { primary: null, secondary: null } });
        if (method === 'model/list') return answer({ data: [{ id: 'gpt-6.1-sol', model: 'gpt-6.1-sol', displayName: 'GPT-6.1 Sol', isDefault: true }], nextCursor: null });
        if (method === 'thread/turns/list' || method === 'thread/items/list') return answer({ data: [], nextCursor: null });
        if (method === 'account/login/start') {
            call({ method });
            const loginId = randomUUID(), finished = join(here, 'finish-login.json');
            answer({ type: 'chatgpt', loginId, authUrl: 'https://auth.openai.com/oauth/authorize?client_id=stand-in' });
            clearInterval(waiting);
            waiting = setInterval(() => {
                if (!existsSync(finished)) return;
                clearInterval(waiting);
                const { email, plan, limits } = JSON.parse(readFileSync(finished, 'utf8'));
                rmSync(finished, { force: true });
                keep({ home, account: { type: 'chatgpt', email, planType: plan }, limits });
                send({ method: 'account/login/completed', params: { loginId, success: true, error: null } });
            }, 200);
            return;
        }
        if (method === 'thread/start') {
            threadId = randomUUID();
            call({ method, threadId });
            return answer({ thread: { id: threadId }, model: 'gpt-6.1-sol' });
        }
        if (method === 'thread/resume') {
            const found = rollout(params.threadId) !== null;
            call({ method, threadId: params.threadId, found });
            if (!found) return refuse(`no rollout found for thread id ${params.threadId}`);
            threadId = params.threadId;
            return answer({ thread: { id: threadId }, model: 'gpt-6.1-sol' });
        }
        if (method === 'turn/start') {
            const turnId = `turn_${++turn}`;
            // Kept from the first message on, as Codex keeps it, in this home's `sessions`.
            let at = rollout(threadId);
            if (at === null) {
                const day = join(home, 'sessions', '2026', '12', '23');
                mkdirSync(day, { recursive: true });
                at = join(day, `rollout-2026-12-23T00-00-00-${threadId}.jsonl`);
            }
            appendFileSync(at, `${JSON.stringify({ message: true, home })}\n`);
            const said = readFileSync(at, 'utf8').split('\n').filter(Boolean).length;
            call({ method, threadId, said });
            answer({ turn: { id: turnId } });
            const text = `Message ${said} of this conversation. Codex is signed in as ${state().account?.email ?? 'nobody'}.`;
            setTimeout(() => {
                send({ method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', id: randomUUID(), text } } });
                send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed', items: [], error: null } } });
            }, 200);
            return;
        }
        refuse(`the stand-in does not know ${method}`);
    }).on('close', () => process.exit(0));
}
