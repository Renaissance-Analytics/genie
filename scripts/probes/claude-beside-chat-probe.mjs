#!/usr/bin/env node
// MEASUREMENT (Tynn #1526): DOES CLAUDE CODE GO ON WITHOUT THE FILES BESIDE A CHAT? A chat has a folder of its name with its helpers'
// chats (`subagents`) and its long tool results (`tool-results`). Before Genie removes old ones, the real CLI is asked whether an agent
// whose files are gone goes on, resumes, compacts and is started again without an error. On a test machine only, in homes made for it.
//
// No credential exists here: the CLI talks to a stand-in for the Messages API in this file, which asks for the tools the words name.
//
//   node scripts/probes/claude-beside-chat-probe.mjs <out-dir> <claude-program>
//
// It also asks how a chat that is open in ANY process can be seen: Claude Code keeps `sessions/<pid>.json` in its settings folder.
//
// Six runs, all with the same words: the files are kept (the control), gone, or half gone, and the process stays open or is started
// again. `FACT` is something seen; `PASS`/`FAIL` is what the design hangs on. A run is judged against its control.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [outArg, claude] = process.argv.slice(2);
if (process.env.GENIE_TEST_MACHINE !== '1') { console.log('REFUSED: only on a test machine'); process.exit(2); }
if (!outArg || !claude) { console.error('usage: claude-beside-chat-probe.mjs <out-dir> <claude-program>'); process.exit(2); }
const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'beside-chat-')));
const MODEL = 'claude-sonnet-4-5';
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
let failed = 0;
const say = (line) => { console.log(line); appendFileSync(join(out, 'verdict.txt'), `${line}\n`); };
const fact = (what, seen) => say(`FACT ${what}: ${seen}`);
const check = (what, good) => { if (!good) failed++; say(`${good ? 'PASS' : 'FAIL'} ${what}`); };
async function until(test, ms, every = 200) {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (test()) return true; await sleep(every); }
    return test();
}
const children = new Set();
process.on('exit', () => { for (const c of children) try { c.kill('SIGKILL'); } catch { /* ended */ } });

const textOf = (content) => (typeof content === 'string' ? content : (content ?? []).map((b) => (b.type === 'text' ? b.text : '')).join('\n'));

/** What the stand-in answers: the tool the last words ask for, or a line of text. */
function answer(body) {
    const last = body.messages?.at(-1), names = (body.tools ?? []).map((t) => t.name);
    const has = (...any) => any.find((n) => names.includes(n));
    const words = last?.role === 'user' && !(Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_result')) ? textOf(last.content) : '';
    const asked = /DO_(HELPER|BACK|LONG|SEND|READ)<([^>]*)>/.exec(words);
    // SendMessage is not among the first tools: it is looked up, as a model does, and then called.
    const before = body.messages?.at(-2), looked = Array.isArray(before?.content) && before.content.some((b) => b.type === 'tool_use' && b.name === 'ToolSearch');
    const wanted = looked ? /DO_SEND<([^>]*)>/.exec(textOf(body.messages.findLast((m) => m.role === 'user' && textOf(m.content).includes('DO_SEND<'))?.content))?.[1] : undefined;
    const send = (to) => ({ tool: 'SendMessage', input: { to, summary: 'one more question', message: 'What did you find?' } });
    if (wanted) return send(wanted);
    const helper = has('Agent', 'Task'), shell = has('Bash', 'PowerShell');
    if (asked) {
        const [, what, arg] = asked;
        if ((what === 'HELPER' || what === 'BACK') && helper) return { tool: helper, input: { description: `helper ${arg}`, prompt: `You are HELPERWORDS_${arg}`, subagent_type: 'general-purpose', run_in_background: what === 'BACK' } };
        if (what === 'LONG' && shell) return { tool: shell, input: { command: `node -e "console.log('LONG_${arg} '.repeat(20000))"`, description: 'print much' } };
        if (what === 'SEND' && has('SendMessage', 'ToolSearch')) return has('SendMessage') ? send(arg) : { tool: 'ToolSearch', input: { query: 'select:SendMessage', max_results: 5 } };
        if (what === 'READ' && has('Read')) return { tool: 'Read', input: { file_path: arg, limit: 5 } };
        if (names.length > 0) return { text: `NO_TOOL_FOR ${what}` };
    }
    const mine = /HELPERWORDS_(\w+)/.exec(textOf(body.messages?.[0]?.content));
    return { text: mine ? `HELPERSAID_${mine[1]}` : 'probe reply' };
}

function api(log) {
    const server = createServer((req, res) => {
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', () => {
            let body = null;
            try { body = JSON.parse(raw); } catch { /* not JSON */ }
            if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"type":"error","error":{"type":"not_found_error","message":"stand-in"}}'); return; }
            if (req.url.includes('count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"input_tokens":1}'); return; }
            const a = answer(body);
            log(body, a);
            const block = a.tool ? { type: 'tool_use', id: `toolu_${randomUUID().replaceAll('-', '').slice(0, 24)}`, name: a.tool, input: a.input } : { type: 'text', text: a.text };
            const stop = a.tool ? 'tool_use' : 'end_turn', id = `msg_${randomUUID().slice(0, 8)}`;
            if (body.stream !== true) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id, type: 'message', role: 'assistant', model: body.model, content: [block], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 2 } })); return; }
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
            send('message_start', { message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
            send('content_block_start', { index: 0, content_block: a.tool ? { ...block, input: {} } : { type: 'text', text: '' } });
            send('content_block_delta', { index: 0, delta: a.tool ? { type: 'input_json_delta', partial_json: JSON.stringify(a.input) } : { type: 'text_delta', text: a.text } });
            send('content_block_stop', { index: 0 });
            send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 2 } });
            send('message_stop', {});
            res.end();
        });
    });
    return new Promise((done) => { server.listen(0, '127.0.0.1', () => done(server)); });
}

/** The messages of a request in short, and what the real API would refuse: a tool call without its result, or an empty message. */
function shape(body) {
    const open = new Set(), wrong = [];
    const rows = (body.messages ?? []).map((m) => {
        const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content ?? [];
        if (blocks.length === 0) wrong.push('an empty message');
        // After compacting, Claude Code names what is still there: a long result it had read, a helper that was written to. What is gone is not
        // named, and a reminder of its own comes by the number of calls. No other difference is allowed.
        const named = blocks.filter((b) => b.type === 'text' && (/tool-results[^]*was read or changed before this conversation was summarized/.test(b.text) || /^<system-reminder>\s*Task a[0-9a-f]+ \(type: local_agent\)/.test(b.text) || b.text.includes("The task tools haven't been used recently"))).length;
        if (m.role === 'user') { for (const b of blocks) if (b.type === 'tool_result' && !open.delete(b.tool_use_id)) wrong.push('a result without its call'); if (open.size > 0) { wrong.push('a call without its result'); open.clear(); } }
        for (const b of blocks) if (b.type === 'tool_use') open.add(b.id);
        return `${m.role}:${blocks.map((b) => b.type).slice(named).join('+')}`;
    });
    return { rows, wrong };
}

const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : []);

/** The processes that say in their settings folder that they have this chat open: the file's pid, and whether that process is there. */
function openIn(config, session) {
    const dir = join(config, 'sessions');
    return (existsSync(dir) ? readdirSync(dir) : []).filter((f) => /^\d+\.json$/.test(f)).flatMap((f) => {
        const pid = Number(f.slice(0, -5));
        let at = null, alive = true;
        try { at = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { /* being written */ }
        try { process.kill(pid, 0); } catch (error) { alive = error.code === 'EPERM'; }
        return at?.sessionId === session ? [{ pid, alive, keys: Object.keys(at).join(',') }] : [];
    });
}

async function run(name, { files, restart }) {
    const dir = join(root, name), work = join(dir, 'work'), config = join(dir, 'config');
    mkdirSync(work, { recursive: true }); mkdirSync(config);
    writeFileSync(join(config, 'settings.json'), JSON.stringify({ apiKeyHelper: 'echo sk-ant-probe' }));
    writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', bypassPermissionsModeAccepted: true, projects: { [work]: { hasTrustDialogAccepted: true }, [work.replaceAll('\\', '/')]: { hasTrustDialogAccepted: true } } }));
    let phase = 'start';
    const requests = [];
    const server = await api((body, a) => { requests.push({ phase, body, a }); appendFileSync(join(out, `${name}.requests.jsonl`), `${JSON.stringify({ phase, answer: a, body })}\n`); });
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (/^(ANTHROPIC|CLAUDE)/.test(key)) delete env[key];
    Object.assign(env, { CLAUDE_CONFIG_DIR: config, IS_SANDBOX: '1', ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, DISABLE_TELEMETRY: '1', DISABLE_AUTOUPDATER: '1', DISABLE_ERROR_REPORTING: '1' });
    const errors = [];
    let session = null, p = null, text = '', ended = null;
    const events = () => text.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
    const start = () => {
        ended = null; text = '';
        p = spawn(claude, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--dangerously-skip-permissions', '--model', MODEL, ...(session ? ['--resume', session] : [])], { cwd: work, env, stdio: ['pipe', 'pipe', 'pipe'] });
        children.add(p);
        const mine = p;
        p.stdout.on('data', (d) => { text += d; appendFileSync(join(out, `${name}.events.jsonl`), d); });
        p.stderr.on('data', (d) => { errors.push(`${phase}: stderr ${String(d).trim().slice(0, 300)}`); });
        p.stdin.on('error', () => { /* it ended first */ });
        p.on('error', (e) => { errors.push(`${phase}: ${e.message}`); ended = 'error'; });
        p.on('close', (code) => { if (p === mine) ended = code ?? 'killed'; });
    };
    const end = async () => { p.stdin.end(); if (!await until(() => ended !== null, 20_000)) { errors.push(`${phase}: did not end by itself`); p.kill('SIGKILL'); } else if (ended !== 0) errors.push(`${phase}: ended with ${ended}`); };
    /** One turn; its own requests' tool results come back. */
    const turn = async (label, words) => {
        phase = label;
        const from = requests.length, seen = () => events().filter((e) => e.type === 'result');
        const before = seen().length;
        p.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: words }] } })}\n`);
        if (!await until(() => seen().length > before || ended !== null, 90_000)) errors.push(`${label}: no answer in 90 s`);
        await sleep(2500);
        for (const r of seen().slice(before)) if (r.is_error || r.subtype !== 'success') errors.push(`${label}: ${r.subtype} ${String(r.result ?? '').slice(0, 300)}`);
        session = events().findLast((e) => e.session_id)?.session_id ?? session;
        const results = requests.slice(from).flatMap((r) => { const m = r.body.messages?.at(-1); return m?.role === 'user' && Array.isArray(m.content) ? m.content.filter((b) => b.type === 'tool_result') : []; });
        return results.map((b) => ({ error: b.is_error === true, text: textOf(b.content) }));
    };

    start();
    await turn('make: helper', 'DO_HELPER<one>');
    await turn('make: background helper', 'DO_BACK<two>');
    const long = await turn('make: long result', 'DO_LONG<three>');
    await turn('make: words', 'WORDS_KEPT_IN_THE_CHAT');
    const chat = walk(join(config, 'projects')).find((f) => f.endsWith(`${session}.jsonl`));
    const folder = chat?.slice(0, -'.jsonl'.length);
    const made = folder ? walk(folder) : [];
    const helpers = made.filter((f) => /agent-[^/\\]+\.jsonl$/.test(f)), kept = made.filter((f) => /tool-results/.test(f));
    const helperId = (word) => { const f = helpers.find((h) => readFileSync(h, 'utf8').includes(`HELPERWORDS_${word}`)); return f ? /agent-([^/\\]+)\.jsonl$/.exec(f)[1] : 'none'; };
    fact(`${name}: beside the chat`, made.map((f) => f.slice(folder.length + 1)).join(', ') || 'NOTHING');
    check(`${name}: CONTROL: two helpers' chats and a long result were made`, helpers.length === 2 && kept.length === 1 && long.length === 1);
    const one = helperId('one'), two = helperId('two');

    phase = 'the files go';
    // In the open process what is finished has been still for a while, as with files days old: a line that is written late is no part of this.
    await sleep(20_000);
    if (restart) await end();
    if (files === 'gone') { rmSync(join(folder, 'subagents'), { recursive: true }); rmSync(join(folder, 'tool-results'), { recursive: true }); }
    // Stopped halfway: one helper's chat without its description, the other's description without its chat, and empty folders.
    if (files === 'half') { for (const f of made) if (kept.includes(f) || f.endsWith(`agent-${one}.jsonl`) || f.endsWith(`agent-${two}.meta.json`)) rmSync(f); }
    const before = chat ? readFileSync(chat) : Buffer.alloc(0);
    const left = () => (folder ? walk(folder) : []).map((f) => f.slice(folder.length + 1)).filter((f) => /agent-[^/\\]+\.jsonl$/.test(f)).length;
    const after = left();
    if (restart) start();

    // The chat is named by a process that lives, before a word is said in it when it is gone on with.
    await until(() => openIn(config, session).some((o) => o.alive), 15_000);
    const open = openIn(config, session);
    fact(`${name}: the process that has the chat open says so`, open.map((o) => `${o.alive ? 'alive' : 'GONE'} ${o.keys}`).join(' | ') || 'NOTHING');
    check(`${name}: a process that has the chat open is seen`, open.some((o) => o.alive));

    const said = {};
    said.on = await turn('goes on', 'GO_ON_ONE');
    await sleep(5_000);
    const still = left();
    said['a word to the first helper'] = await turn('a word to the first helper', `DO_SEND<${one}>`);
    said['a word to the background helper'] = await turn('a word to the background helper', `DO_SEND<${two}>`);
    said['reads the long result'] = await turn('reads the long result', `DO_READ<${kept[0]}>`);
    said['a new helper'] = await turn('a new helper', 'DO_HELPER<four>');
    said['a new long result'] = await turn('a new long result', 'DO_LONG<five>');
    phase = 'compacts';
    const compacted = () => events().filter((e) => e.subtype === 'compact_boundary').length;
    await turn('compacts', '/compact');
    const did = compacted();
    await turn('after compacting', 'GO_ON_TWO');
    await end(); start();
    await turn('started again', 'GO_ON_THREE');
    await end();
    check(`${name}: once it has ended, no process that lives names the chat`, !openIn(config, session).some((o) => o.alive));
    // Somebody's own terminal, with the same chat: on Linux `script` gives it one, on Windows `start` a console window of its own.
    if (files === 'kept') {
        const windows = process.platform === 'win32', opener = join(dir, 'open.cmd');
        if (windows) writeFileSync(opener, `@"${claude}" --resume ${session}\r\n@exit\r\n`);
        const tui = windows
            ? spawn('cmd.exe', ['/d', '/s', '/c', `"start "chat" /wait "${opener}""`], { cwd: work, env, stdio: ['ignore', 'pipe', 'ignore'], windowsVerbatimArguments: true })
            : spawn('script', ['-qec', `${JSON.stringify(claude)} --resume ${session}`, '/dev/null'], { cwd: work, env: { ...env, TERM: 'xterm-256color' }, stdio: ['pipe', 'pipe', 'ignore'], detached: true });
        children.add(tui);
        let drawn = '';
        tui.stdout.on('data', (d) => { drawn += d; appendFileSync(join(out, `${name}.terminal.txt`), d); });
        await until(() => openIn(config, session).some((o) => o.alive), 30_000);
        // Still there a while later, as one that somebody left open.
        await sleep(10_000);
        const own = openIn(config, session);
        fact(`${name}: open in a terminal`, own.map((o) => `${o.alive ? 'alive' : 'GONE'} ${o.keys}`).join(' | ') || `NOTHING, ${drawn.length} characters drawn, ${tui.exitCode === null ? 'the window is open' : `the window ended with ${tui.exitCode}`}`);
        if (windows) fact(`${name}: the processes of that window`, spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'claude.exe' -and $_.CommandLine -like '*--resume ${session}*' } | ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.CommandLine.Contains(' -p ') }`], { encoding: 'utf8' }).stdout.trim().split(/[\r\n]+/).join(', '));
        check(`${name}: a chat open in a terminal is seen`, own.some((o) => o.alive));
        if (!windows) try { process.kill(-tui.pid, 'SIGKILL'); } catch { /* ended */ }
        for (const o of own) try { process.kill(o.pid, 'SIGKILL'); } catch { /* ended */ }
        await sleep(1_000);
        check(`${name}: killed, its file may stay, and no process that lives is in it`, !openIn(config, session).some((o) => o.alive));
    }
    server.close();

    for (const [what, results] of Object.entries(said)) if (what !== 'on') fact(`${name}: ${what}`, results.map((r) => `${r.error ? 'ERROR ' : ''}${r.text.replaceAll(/\s+/g, ' ').slice(0, 420)}`).join(' || ') || 'no tool result');
    const first = requests.find((r) => r.phase === 'goes on')?.body;
    const wrong = requests.flatMap((r) => shape(r.body).wrong.map((w) => `${r.phase}: ${w}`));
    check(`${name}: every turn was answered, no error, every process ended well`, errors.length === 0);
    for (const e of errors) fact(`${name}: error`, e);
    check(`${name}: every request is one the API takes`, wrong.length === 0);
    for (const w of new Set(wrong)) fact(`${name}: request`, w);
    const sent = JSON.stringify(first ?? {});
    check(`${name}: it still knows its words, what both helpers said and the start of the long result`, ['WORDS_KEPT_IN_THE_CHAT', 'HELPERSAID_one', 'HELPERSAID_two', 'LONG_three'].every((w) => sent.includes(w)));
    check(`${name}: CONTROL: both words to a finished helper reached the tool`, ['a word to the first helper', 'a word to the background helper'].every((at) => requests.some((r) => r.phase === at && r.a.tool === 'SendMessage')));
    fact(`${name}: the helpers answered again`, ['one', 'two'].map((w) => `${w} ${requests.some((r) => r.phase.startsWith('a word to') && JSON.stringify(r.body.messages?.[0] ?? '').includes(`HELPERWORDS_${w}`)) ? 'yes, with its chat' : 'no'}`).join(', '));
    check(`${name}: no helper's chat came back by itself (${after}, then ${still})`, after === still && after === { kept: 2, gone: 0, half: 1 }[files]);
    const told = (what) => (said[what] ?? []).map((r) => r.text).join(' ');
    check(`${name}: a helper whose chat is gone is refused, one whose chat is there goes on with all of it`, ['one', 'two'].every((w) => {
        const there = files === 'kept' || (files === 'half' && w === 'two'), t = told(w === 'one' ? 'a word to the first helper' : 'a word to the background helper');
        const again = requests.some((r) => r.phase.startsWith('a word to') && JSON.stringify(r.body.messages?.[0] ?? '').includes(`HELPERWORDS_${w}`));
        return there ? again && t.includes('Resuming agent') : !again && t.includes('No transcript found');
    }));
    check(`${name}: it compacted`, did === 1);
    check(`${name}: what the chat held before is unchanged in it`, chat !== undefined && readFileSync(chat).subarray(0, before.length).equals(before));
    const now = folder ? walk(folder) : [];
    check(`${name}: a new helper's chat is written`, now.some((f) => /agent-[^/\\]+\.jsonl$/.test(f) && readFileSync(f, 'utf8').includes('HELPERWORDS_four')));
    check(`${name}: a new long result is written`, now.some((f) => /tool-results/.test(f) && readFileSync(f, 'utf8').includes('LONG_five')));
    fact(`${name}: beside the chat at the end`, now.map((f) => f.slice(folder.length + 1)).join(', '));
    return Object.fromEntries(['goes on', 'after compacting', 'started again'].map((at) => [at, shape(requests.find((r) => r.phase === at && (r.body.tools ?? []).length > 0)?.body ?? {}).rows.join(' ')]));
}

try {
    const runs = {};
    await Promise.all(['open', 'restarted'].flatMap((way) => ['kept', 'gone', 'half'].map(async (files) => {
        const name = `${way}-${files}`;
        try { runs[name] = await run(name, { files, restart: way === 'restarted' }); } catch (error) { check(`${name}: ${error instanceof Error ? error.stack : String(error)}`, false); }
    })));
    for (const way of ['open', 'restarted']) for (const files of ['gone', 'half']) for (const at of ['goes on', 'after compacting', 'started again']) {
        const a = runs[`${way}-kept`]?.[at], b = runs[`${way}-${files}`]?.[at];
        const same = a !== undefined && a !== '' && a === b;
        check(`${way}-${files}: "${at}" sends the same messages as with every file kept`, same);
        if (!same) { fact(`${way}-kept ${at}`, a); fact(`${way}-${files} ${at}`, b); }
    }
} finally {
    for (const c of children) try { c.kill('SIGKILL'); } catch { /* ended */ }
    await sleep(500);
    try { rmSync(root, { recursive: true, force: true }); } catch { /* a test machine's own folder */ }
}
say(failed === 0 ? 'RESULT every check passed' : `RESULT ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
