#!/usr/bin/env node
/**
 * A STUB CLAUDE CODE THAT KEEPS ITS CONVERSATIONS BY FOLDER, AS THE REAL ONE DOES (Tynn #1133's row, scripts/move-workspace-cdp.mjs).
 *
 * The real Claude Code cannot run a session on a test VM (it has no account there). What a workspace move must carry is the
 * one property this stub copies exactly: a conversation lives in `<config>/projects/<key>/<session>.jsonl`, where `<key>` is
 * the session's folder with every character that is not a letter or digit made `-`, and `--resume <session>` finds it ONLY
 * under the key of the folder it is started in. Started in a folder whose key has no such file, it refuses, as the real CLI
 * does ("No conversation found with session ID"), and exits 1.
 *
 * `<config>` is CLAUDE_CONFIG_DIR (Genie sets it for an account's own folder), else `~/.claude`.
 *
 * Its state is the `state` folder BESIDE THIS FILE, never an environment variable (prism-acp hands a session a filtered
 * environment); the row copies this file into a folder of its own.
 *
 *   --version        `2.1.300 (Claude Code)`
 *   auth status      exit 0: signed in
 *   anything else    a session: every control request answered (initialize with its models); each `user` frame answered with
 *                    a turn, and a line appended to the conversation's file under the folder's key. A turn ends at once,
 *                    unless its prompt carries HOLD_MARKER: that turn HOLDS (a word a second) until the row writes
 *                    <state>/release-held-turn, so a drain has a turn to wait for for as long as the row needs to see it.
 *                    (It used to be "the first turn of the stub's whole state lasts 12 s"; Genie's usage probe runs this same
 *                    stub in a folder of its own, and on main at 173d68b0 its turn came 4 ms first and took the long turn, so
 *                    the agent was between turns at Move and the drain was never photographed.) A held turn that is never
 *                    released ends after HOLD_BOUND_MS, past the drain's own 120 s bound, so a broken row cannot hang it.
 *
 * FOLDER TRUST (Tynn #1140): on every session start it says whether the real CLI would ask its folder-trust question, by the
 * real CLI's own record: its global config (`<CLAUDE_CONFIG_DIR>/.claude.json`, else `~/.claude.json`) and
 * `projects[<its folder>].hasTrustDialogAccepted` (keys compared with either slash, and without case on Windows):
 * `trust accepted key=…` or `trust asked key=…`. It only reads that file.
 *
 * Every event is a line in <state>/events.log, with its time, pid and folder: the row reads them.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const state = join(here, 'state');
mkdirSync(state, { recursive: true });
const VERSION = '2.1.300';
const cwd = process.cwd();
const event = (line) => appendFileSync(join(state, 'events.log'), `${Date.now()} pid=${process.pid} ${line} cwd=${cwd}\n`);
const args = process.argv.slice(2);

if (args[0] === '--version') { console.log(`${VERSION} (Claude Code)`); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'stub' })); process.exit(0); }

const SESSION = '5c1e7a2d-3b4f-4a6e-9c0d-1f2e3a4b5c6d';
const config = process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME || process.env.USERPROFILE || homedir(), '.claude');
const key = cwd.replace(/[^A-Za-z0-9]/g, '-');
const conversation = (id) => join(config, 'projects', key, `${id}.jsonl`);

// Folder trust, as the real CLI keeps it (Tynn #1140).
const globalConfig = process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : join(process.env.HOME || process.env.USERPROFILE || homedir(), '.claude.json');
const norm = (p) => { const s = String(p).replace(/\\/g, '/').replace(/\/+$/, ''); return process.platform === 'win32' ? s.toLowerCase() : s; };
let trusted = false;
try {
    const projects = JSON.parse(readFileSync(globalConfig, 'utf8'))?.projects ?? {};
    trusted = Object.entries(projects).some(([k, v]) => norm(k) === norm(cwd) && v?.hasTrustDialogAccepted === true);
} catch { /* no config: asked */ }

const at = args.indexOf('--resume');
const resume = at >= 0 ? args[at + 1] ?? '' : null;
event(`session start config=${config} args=${args.filter((x) => !x.startsWith('{')).join(' ').slice(0, 600)}`);
event(`trust ${trusted ? 'accepted' : 'asked'} key=${key} file=${globalConfig}`);
if (resume !== null) {
    if (!existsSync(conversation(resume))) {
        event(`resume missing ${resume} key=${key}`);
        console.error(`No conversation found with session ID: ${resume}`);
        process.exit(1);
    }
    event(`resume found ${resume} key=${key}`);
}
process.on('exit', () => { event('session end'); });
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => { event(`signal ${signal}`); process.exit(0); });
process.on('uncaughtException', (error) => { event(`crash ${String(error?.stack ?? error).slice(0, 300)}`); process.exit(1); });

const MODELS = [{ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', resolvedModel: 'claude-opus-5-5' }];
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
const stream = (e) => send({ type: 'stream_event', session_id: SESSION, parent_tool_use_id: null, event: e });
/** The row's prompt carries this; scripts/move-workspace-cdp.mjs names the same text. */
const HOLD_MARKER = '[row: hold this turn until released]';
const RELEASE = join(state, 'release-held-turn');
const HOLD_BOUND_MS = 300_000;
let turns = 0;
let chain = Promise.resolve();
async function turn(text) {
    const n = ++turns;
    const id = `msg_move_${n}`;
    mkdirSync(dirname(conversation(SESSION)), { recursive: true });
    appendFileSync(conversation(SESSION), `${JSON.stringify({ type: 'user', sessionId: SESSION, cwd, message: { role: 'user', content: String(text).slice(0, 200) } })}\n`);
    event(`turn ${n} key=${key}`);
    send({ type: 'system', subtype: 'init', session_id: SESSION, claude_code_version: VERSION, model: 'claude-opus-5-5', tools: [], mcp_servers: [], cwd });
    stream({ type: 'message_start', message: { id, usage: { input_tokens: 10, output_tokens: 1 } } });
    stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    const word = (i) => stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `${i === 0 ? '' : ' '}working${i}` } });
    word(0);
    if (String(text).includes(HOLD_MARKER)) {
        event(`turn ${n} holding key=${key}`);
        const bound = Date.now() + HOLD_BOUND_MS;
        let i = 1;
        let next = Date.now() + 1000;
        while (!existsSync(RELEASE) && Date.now() < bound) {
            await new Promise((r) => setTimeout(r, 200));
            if (Date.now() >= next) { word(i++); next += 1000; }
        }
        event(existsSync(RELEASE) ? `turn ${n} released` : `turn ${n} hold bound reached`);
    }
    appendFileSync(conversation(SESSION), `${JSON.stringify({ type: 'assistant', sessionId: SESSION, cwd, message: { role: 'assistant', content: `turn ${n} done` } })}\n`);
    event(`turn ${n} ended`);
    stream({ type: 'content_block_stop', index: 0 });
    stream({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } });
    stream({ type: 'message_stop' });
    send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text: `turn ${n} done` }], usage: { input_tokens: 10, output_tokens: 3 } } });
    send({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', session_id: SESSION, num_turns: 1, result: `turn ${n} done`, usage: { input_tokens: 10, output_tokens: 3 } });
}
const textOf = (frame) => {
    const content = frame?.message?.content;
    if (typeof content === 'string') return content;
    return Array.isArray(content) ? content.map((b) => (typeof b?.text === 'string' ? b.text : '')).join(' ') : '';
};
function handle(frame) {
    if (frame?.type === 'control_request') {
        const id = frame.request_id;
        const response = frame.request?.subtype === 'initialize' ? { models: MODELS, claude_code_version: VERSION } : {};
        return send({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
    }
    if (frame?.type === 'user') { const text = textOf(frame); chain = chain.then(() => turn(text)).catch(() => {}); }
}
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let nl = buffer.indexOf('\n');
    while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf('\n');
        if (!line) continue;
        try { handle(JSON.parse(line)); } catch { /* not a frame */ }
    }
});
process.stdin.on('end', () => { event('stdin end'); void chain.then(() => process.exit(0)); });
