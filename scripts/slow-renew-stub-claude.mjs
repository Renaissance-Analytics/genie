#!/usr/bin/env node
/**
 * A STAND-IN CLAUDE CODE THAT RENEWS ITS SIGN-IN SLOWLY (Tynn #1378); tests and test VMs only. No sign-in exists here: a sign-in is a
 * NUMBER in `sign-in.json` of the account's folder, and `service.json` beside this file says which number the provider takes now.
 *
 * Asked for a turn it does what a CLI with such a sign-in does: it shows its number; another one than the provider's is refused
 * ("authentication_failed"). Then it renews: the provider takes only the next number from that moment on, and the CLI saves it in the
 * folder a while later. One ended in between leaves a number behind that is no longer taken: the sign-in is lost.
 *
 * `how.json` beside this file: `beforeMs` between renewing and saving when it renews before it answers, `afterMs` when it answers first,
 * `startMs` before anything at all, for a machine on which a program takes long to start,
 * `whenTold: true` to save only once a file `save` lies beside this one, however long that takes,
 * `deaf: true` for one that never answers and does not end when its input does.
 * `log.jsonl` beside this file has what happened: began, renewing, saved, refused, ended. Neither says anything of a real account.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)), DIR = process.env.CLAUDE_CONFIG_DIR ?? HERE;
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const note = (what) => appendFileSync(join(HERE, 'log.jsonl'), `${JSON.stringify({ at: Date.now(), pid: process.pid, what })}\n`);
const how = read(join(HERE, 'how.json'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
const SESSION = '5b0c6a1e-84d2-4c3f-9e7a-1378aaaa0001', usage = { input_tokens: 0, output_tokens: 0 };

if (how.startMs) await sleep(how.startMs);
note('began');
if (how.deaf) setInterval(() => {}, 1_000);

async function turn() {
    send({ type: 'system', subtype: 'init', session_id: SESSION, claude_code_version: '2.1.330', model: 'stand-in', tools: [], mcp_servers: [], cwd: process.cwd() });
    const service = join(HERE, 'service.json'), mine = read(join(DIR, 'sign-in.json')).number;
    if (mine !== read(service).takes) {
        note('refused');
        send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, error: 'authentication_failed', message: { id: 'msg_1378', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: 401' }], usage } });
        send({ type: 'result', subtype: 'success', is_error: true, stop_reason: 'stop_sequence', session_id: SESSION, num_turns: 1, result: 'API Error: 401', usage });
        return;
    }
    const renew = async (ms) => {
        writeFileSync(service, JSON.stringify({ takes: mine + 1 }));
        note('renewing');
        await sleep(ms);
        while (how.whenTold && !existsSync(join(HERE, 'save'))) await sleep(20);
        writeFileSync(join(DIR, 'sign-in.json'), JSON.stringify({ number: mine + 1 }));
        note('saved');
    };
    if (how.beforeMs !== undefined) await renew(how.beforeMs);
    const after = how.afterMs !== undefined ? renew(how.afterMs) : null;
    const resetsAt = Math.floor(Date.now() / 1000) + 86_400;
    send({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', resetsAt, isUsingOverage: false, unifiedWindows: { seven_day: { utilization: 0.3, resetsAt } } }, session_id: SESSION });
    await after;
    send({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', session_id: SESSION, num_turns: 1, result: 'OK', usage });
}

let work = Promise.resolve(), buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    buffer += chunk;
    for (let nl = buffer.indexOf('\n'); nl !== -1; nl = buffer.indexOf('\n')) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const frame = JSON.parse(line);
        if (frame.type === 'control_request') send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: frame.request?.subtype === 'initialize' ? { models: [], claude_code_version: '2.1.330' } : {} } });
        if (frame.type === 'user' && !how.deaf) work = work.then(turn);
    }
});
process.stdin.on('end', () => { if (!how.deaf) void work.then(() => { note('ended'); process.exit(0); }); });
