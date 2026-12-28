#!/usr/bin/env node
// MEASUREMENT (Tynn #1286): WHAT CLAUDE CODE'S CLEAN-UP GOES BY. Its documentation says it deletes chats "older than" the period
// (30 days by default, 1 at the least) in the background after a session starts; it does not say what a chat's age is. Genie keeps its
// agents' chats by keeping their file's date fresh, which holds only if that date is what counts. Measured against the real CLI, on a
// test machine only, in homes made for it.
//
// No real credential exists here: each home carries an apiKeyHelper that prints a made-up key, and the CLI talks to a local stand-in for
// the Messages API (anthropic-mock.mjs), which also records what history each request carried.
//
//   node scripts/probes/claude-cleanup-probe.mjs <out-dir> <claude-program> [case,case]
//
// `FACT <what>: <seen>` for everything looked at; `PASS`/`FAIL` for the ones the design hangs on. Every "stays" is said only of a
// run in which the control, an old chat beside it, was deleted.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [outArg, claude, only] = process.argv.slice(2);
if (process.env.GENIE_TEST_MACHINE !== '1') { console.log('REFUSED: only on a test machine'); process.exit(2); }
if (!outArg || !claude) { console.error('usage: claude-cleanup-probe.mjs <out-dir> <claude-program>'); process.exit(2); }
const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const here = dirname(fileURLToPath(import.meta.url));
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cleanup-probe-')));
const work = join(root, 'work');
mkdirSync(work);
const HOUR = 3_600_000, DAY = 24 * HOUR;
const MODEL = 'claude-sonnet-4-5';
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const say = (line) => { console.log(line); appendFileSync(join(out, 'verdict.txt'), `${line}\n`); };
const fact = (what, seen) => say(`FACT ${what}: ${seen}`);
const check = (what, good) => say(`${good ? 'PASS' : 'FAIL'} ${what}`);
async function until(test, ms, every = 500) {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (test()) return true; await sleep(every); }
    return test();
}
const children = new Set();
process.on('exit', () => { for (const c of children) try { c.kill('SIGKILL'); } catch { /* ended */ } });

/** One home with a stand-in API of its own. */
async function home(name, { days, from } = {}) {
    const dir = join(root, name);
    if (from) cpSync(from, dir, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
    mkdirSync(join(dir, '.claude', 'projects'), { recursive: true });
    writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({ apiKeyHelper: 'echo sk-ant-probe', ...(days ? { cleanupPeriodDays: days } : {}) }));
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', projects: { [work]: { hasTrustDialogAccepted: true } } }));
    const log = join(out, `${name}.requests.jsonl`), port = join(root, `${name}.port`);
    writeFileSync(log, '');
    children.add(spawn(process.execPath, [join(here, 'anthropic-mock.mjs'), log, port], { stdio: 'ignore' }));
    if (!await until(() => existsSync(port) && readFileSync(port, 'utf8') !== '', 10_000, 50)) throw new Error('the stand-in API did not start');
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (/^(ANTHROPIC|CLAUDE)/.test(key)) delete env[key];
    Object.assign(env, { HOME: dir, USERPROFILE: dir, ANTHROPIC_BASE_URL: `http://127.0.0.1:${readFileSync(port, 'utf8')}`, DISABLE_TELEMETRY: '1', DISABLE_AUTOUPDATER: '1', DISABLE_ERROR_REPORTING: '1' });
    const sent = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).body);
    return { name, dir, env, sent, projects: join(dir, '.claude', 'projects') };
}

/** A run that ends by itself. */
function once(h, args, extra = {}) {
    return new Promise((done) => {
        const p = spawn(claude, args, { cwd: work, env: { ...h.env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
        children.add(p);
        let text = '', err = '';
        p.stdout.on('data', (d) => { text += d; });
        p.stderr.on('data', (d) => { err += d; });
        const late = setTimeout(() => p.kill('SIGKILL'), 90_000);
        p.on('close', (code) => { clearTimeout(late); if (code !== 0) appendFileSync(join(out, 'errors.txt'), `${h.name} ${args.join(' ')} exit ${code}\n${err.slice(0, 2000)}\n`); done({ code, text }); });
    });
}

/** A session that stays open, as an agent's does: words go in one at a time. */
function held(h, args = [], extra = {}) {
    const p = spawn(claude, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', MODEL, ...args], { cwd: work, env: { ...h.env, ...extra }, stdio: ['pipe', 'pipe', 'pipe'] });
    children.add(p);
    let text = '', ended = null;
    p.stdout.on('data', (d) => { text += d; });
    p.stderr.on('data', (d) => { appendFileSync(join(out, 'errors.txt'), `${h.name}: ${String(d).slice(0, 2000)}\n`); });
    p.on('close', (code) => { ended = code ?? 'killed'; });
    const results = () => text.split('"type":"result"').length - 1;
    return {
        ended: () => ended,
        session: () => /"session_id":"([0-9a-f-]{36})"/.exec(text)?.[1] ?? null,
        async say(words) {
            const before = results();
            p.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: words } })}\n`);
            return until(() => results() > before || ended !== null, 60_000);
        },
        async end() { p.stdin.end(); if (!await until(() => ended !== null, 10_000)) p.kill('SIGKILL'); },
    };
}

/** Everything below `path`, and `path` itself, gets this date. */
function date(path, at, { dirs = at } = {}) {
    if (!existsSync(path)) return;
    const s = statSync(path);
    if (s.isDirectory()) for (const name of readdirSync(path)) date(join(path, name), at, { dirs });
    const when = new Date(s.isDirectory() ? dirs : at);
    lutimesSync(path, when, when);
}

/** A copy of a real chat under an id of its own, with a folder beside it as Claude Code makes one. */
function chat(h, template, { age, beside = age, dirs = beside, words = 40 * DAY, canary = `WORD_${randomUUID().slice(0, 8)}` }) {
    const id = randomUUID(), at = join(h.projects, template.project), now = Date.now();
    mkdirSync(join(at, id, 'subagents'), { recursive: true });
    mkdirSync(join(at, id, 'tool-results'), { recursive: true });
    const text = template.text.replaceAll(template.id, id).replaceAll(template.canary, canary).replace(/"timestamp":"[^"]+"/g, `"timestamp":"${new Date(now - words).toISOString()}"`);
    writeFileSync(join(at, `${id}.jsonl`), text);
    writeFileSync(join(at, id, 'subagents', 'agent-probe.jsonl'), text);
    writeFileSync(join(at, id, 'tool-results', 'probe.txt'), 'a long result');
    date(join(at, id), now - beside, { dirs: now - dirs });
    date(join(at, `${id}.jsonl`), now - age);
    const file = join(at, `${id}.jsonl`);
    const parts = { chat: file, subagent: join(at, id, 'subagents', 'agent-probe.jsonl'), result: join(at, id, 'tool-results', 'probe.txt') };
    return {
        id, canary, file, folder: join(at, id), there: () => existsSync(file),
        seen: () => Object.entries(parts).map(([part, path]) => `${part} ${existsSync(path) ? 'stays' : 'DELETED'}`).join(', '),
        whole: () => Object.values(parts).every((path) => existsSync(path)),
    };
}

const list = (h) => {
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [`${new Date(statSync(join(dir, e.name)).mtimeMs).toISOString()} ${join(dir, e.name).slice(h.dir.length)}`]));
    writeFileSync(join(out, `${h.name}.files.txt`), walk(h.dir).join('\n'));
};

/** WHAT THE DATE DECIDES, for one period. */
async function dates(template, { name, days, config }) {
    const h = await home(name, { days });
    const P = (days ?? 30) * DAY, extra = {};
    if (config) {
        // As an account Genie adds: a folder of its own whose `projects` leads to the main one's.
        const own = join(h.dir, 'account');
        mkdirSync(own);
        writeFileSync(join(own, 'settings.json'), readFileSync(join(h.dir, '.claude', 'settings.json')));
        writeFileSync(join(own, '.claude.json'), readFileSync(join(h.dir, '.claude.json')));
        symlinkSync(h.projects, join(own, 'projects'), process.platform === 'win32' ? 'junction' : 'dir');
        extra.CLAUDE_CONFIG_DIR = own;
    }
    const make = (o) => chat(h, template, o);
    const c = {
        'old date, old words': make({ age: P + 10 * DAY }),
        'old date, words of now': make({ age: P + 10 * DAY, words: 0 }),
        'just past the period': make({ age: P + 6 * HOUR }),
        'just within the period': make({ age: P - 6 * HOUR }),
        'nine hours old, old words': make({ age: 9 * HOUR }),
        'fresh date, old words': make({ age: 0 }),
        'fresh date, old files beside it': make({ age: 0, beside: P + 10 * DAY }),
        'fresh date and files, old folders': make({ age: 0, dirs: P + 10 * DAY }),
        'old date, fresh files beside it': make({ age: P + 10 * DAY, beside: 0 }),
    };
    const began = Date.now();
    const s = held(h, [], extra);
    const answered = await s.say('hello');
    const control = c['old date, old words'];
    const cleaned = await until(() => !control.there(), 300_000);
    fact(`${name}: the session answered`, answered);
    fact(`${name}: the clean-up came`, cleaned ? `${Math.round((Date.now() - began) / 1000)} s after the start` : 'NOT in 5 minutes');
    await sleep(30_000);
    for (const [what, one] of Object.entries(c)) fact(`${name}: ${what}`, one.seen());
    check(`${name}: an old chat is deleted`, cleaned);
    check(`${name}: the date of the file decides, not the words' own dates`, cleaned && !c['old date, words of now'].there() && c['fresh date, old words'].there());
    check(`${name}: a chat with a fresh date stays, whole`, cleaned && c['fresh date, old words'].whole());
    check(`${name}: nine hours old stays, whole`, cleaned && c['nine hours old, old words'].whole());
    list(h);
    await s.end();
}

/** A SESSION THAT IS RUNNING, AND ANOTHER THAT CLEANS UP. The second waits 10 minutes, since the first cleaned up just before. */
async function live(template) {
    const h = await home('live');
    const first = chat(h, template, { age: 40 * DAY });
    const running = held(h);
    await running.say('Remember this word: LIVE_CANARY');
    const file = join(h.projects, template.project, `${running.session()}.jsonl`);
    fact('live: the first session cleaned up', await until(() => !first.there(), 300_000));
    fact('live: its own chat is on disk', existsSync(file));
    const control = chat(h, template, { age: 40 * DAY }), fresh = chat(h, template, { age: 0 });
    date(file, Date.now() - 40 * DAY);
    const began = Date.now();
    const second = held(h);
    await second.say('hello');
    const cleaned = await until(() => !control.there(), 16 * 60_000, 2000);
    fact('live: a second session cleaned up', cleaned ? `${Math.round((Date.now() - began) / 1000)} s after its start` : 'NOT in 16 minutes');
    await sleep(15_000);
    if (cleaned) {
        fact('live: the chat of a session that runs, with an old date', existsSync(file) ? 'stays' : 'DELETED');
        check('live: a chat with a fresh date stays, whole', fresh.whole());
        await running.say('and one more thing');
        fact('live: its chat after its next words', !existsSync(file) ? 'none' : readFileSync(file, 'utf8').includes('LIVE_CANARY') ? 'whole' : 'CUT: only the new words');
    }
    list(h);
    await running.end(); await second.end();
}

/** AN OLD CHAT THAT IS GONE ON WITH: does that session's own clean-up take it, and is it whole with a fresh date? */
async function resumed(template, fresh) {
    const name = fresh ? 'resumed-fresh' : 'resumed-old', h = await home(name);
    const mine = chat(h, template, { age: 40 * DAY }), control = chat(h, template, { age: 40 * DAY });
    if (fresh) date(mine.file, Date.now());
    const s = held(h, ['--resume', mine.id]);
    const cleaned = await until(() => !control.there() || s.ended() !== null, 300_000) && s.ended() === null;
    fact(`${name}: the clean-up came before its first words`, cleaned);
    await sleep(15_000);
    fact(`${name}: the chat it goes on with`, mine.seen());
    await s.say('What was the word?');
    const knows = h.sent().some((body) => body.includes(mine.canary));
    fact(`${name}: its next request holds what was said`, knows);
    if (fresh) check('an old chat given a fresh date right before the resume stays and is known', cleaned && mine.there() && knows);
    list(h);
    await s.end();
}

/** SIDE EFFECT: whose chat `--continue` takes and `--resume` lists first, when an agent's older chat in the same folder gets a fresh date. */
async function order(template, fresh) {
    const name = fresh ? 'order-fresh' : 'order-before', h = await home(name);
    const agent = chat(h, template, { age: 20 * DAY, words: 20 * DAY, canary: 'WORD_AGENTS' }), person = chat(h, template, { age: DAY, words: DAY, canary: 'WORD_PERSONS' });
    if (fresh) date(agent.file, Date.now());
    // The list is only looked at: `script` gives it a terminal, and nothing is chosen.
    const looked = await new Promise((done) => {
        const p = spawn('script', ['-qec', `stty cols 160 rows 50; exec '${claude}' --resume`, '/dev/null'], { cwd: work, env: { ...h.env, TERM: 'xterm-256color' }, stdio: ['pipe', 'pipe', 'ignore'] });
        children.add(p);
        let text = '';
        p.stdout.on('data', (d) => { text += d; });
        p.on('error', () => done(''));
        setTimeout(() => { p.kill('SIGKILL'); done(text); }, 20_000);
    });
    writeFileSync(join(out, `${name}.list.txt`), looked);
    const at = ['WORD_AGENTS', 'WORD_PERSONS'].map((w) => looked.indexOf(w));
    fact(`${name}: the list of --resume`, at.some((n) => n < 0) ? `not read (see ${name}.list.txt)` : at[0] < at[1] ? 'the agent\'s first' : 'the person\'s first');
    await once(h, ['-p', '--continue', 'go on', '--output-format', 'json', '--model', MODEL]);
    const sent = h.sent().join('\n');
    fact(`${name}: --continue took`, sent.includes('WORD_AGENTS') ? 'the agent\'s' : sent.includes('WORD_PERSONS') ? 'the person\'s' : 'neither');
    list(h);
}

/** CLAUDE CODE IN A TERMINAL, as a person starts it: no -p. It ends when the chat holds the answer to `words`, or after a minute. */
async function terminal(h, words, args = []) {
    const p = spawn('script', ['-qec', `stty cols 160 rows 50; exec '${claude}' --model ${MODEL} ${args.join(' ')} '${words}'`, '/dev/null'], { cwd: work, env: { ...h.env, TERM: 'xterm-256color' }, stdio: ['pipe', 'pipe', 'ignore'] });
    children.add(p);
    let text = '', ended = false;
    p.stdout.on('data', (d) => { text += d; });
    p.stdin.on('error', () => { /* it ended first */ });
    p.on('error', () => { ended = true; });
    p.on('close', () => { ended = true; });
    const answered = () => { const file = holding(h, words); if (file === null) return false; const text = readFileSync(file, 'utf8'); return text.slice(text.indexOf(words)).includes('probe reply'); };
    const good = await until(() => answered() || ended, 60_000) && answered();
    await sleep(1500);
    for (let i = 0; i < 3 && !ended; i++) { p.stdin.write('\u0003'); await sleep(400); }
    if (!await until(() => ended, 8000)) p.kill('SIGKILL');
    await sleep(500);
    appendFileSync(join(out, `${h.name}.terminal.txt`), `\n=== ${args.join(' ')} ${words}\n${text}`);
    return good;
}

/** The chat these words are in. */
const holding = (h, words) => readdirSync(h.projects, { withFileTypes: true }).filter((e) => e.isDirectory())
    .flatMap((e) => readdirSync(join(h.projects, e.name)).filter((n) => n.endsWith('.jsonl')).map((n) => join(h.projects, e.name, n)))
    .find((file) => readFileSync(file, 'utf8').includes(words)) ?? null;

/**
 * SIDE EFFECT, AS A PERSON MEETS IT: whose chat `claude --continue` takes in a terminal. The person's chat is made in a terminal, the agent's
 * with the arguments Genie gives (prism-acp's claudeArgs). `agent`: 'renewed' = left alone for 20 days, then given a fresh date; 'worked' =
 * it worked last, no date touched, as today; 'old' = left alone and not renewed (the control); 'alone' = there is no other chat. `taken`:
 * the person had it open once with Take Over, which goes on with it in a terminal. `print`: the question is asked with -p.
 */
async function plain(name, { agent, taken = false, print = false }) {
    const h = await home(name);
    const theirs = async () => {
        const s = held(h, ['--include-partial-messages', '--settings', '{"disableRemoteControl":true}']);
        await s.say([{ type: 'text', text: 'Remember this word: WORD_AGENTS' }]);
        await s.end();
        if (taken) await terminal(h, 'WORD_TAKEN', ['--resume', s.session()]);
    };
    const mine = async () => { await terminal(h, 'Remember this word: WORD_PERSONS'); };
    if (agent === 'worked') { await mine(); await theirs(); } else { await theirs(); if (agent !== 'alone') await mine(); }
    const files = { agent: holding(h, 'WORD_AGENTS'), person: holding(h, 'WORD_PERSONS') };
    if (files.agent === null || (agent !== 'alone' && (files.person === null || files.person === files.agent))) { say(`FAIL ${name}: the chats were not made (see ${name}.terminal.txt)`); list(h); return; }
    const dated = (file, words, at) => { writeFileSync(file, readFileSync(file, 'utf8').replace(/"timestamp":"[^"]+"/g, `"timestamp":"${new Date(Date.now() - words).toISOString()}"`)); date(file, Date.now() - at); };
    if (files.person !== null) dated(files.person, DAY, DAY);
    if (agent === 'renewed') dated(files.agent, 20 * DAY, 0);
    if (agent === 'old') dated(files.agent, 20 * DAY, 20 * DAY);
    const kinds = Object.entries(files).filter(([, file]) => file !== null).map(([who, file]) => `${who} ${[...new Set(readFileSync(file, 'utf8').match(/"entrypoint":"[^"]+"/g) ?? ['no entrypoint'])].join('+')}`);
    fact(`${name}: how the chats say they were made`, kinds.join(', '));
    list(h);
    if (print) await once(h, ['-p', '--continue', 'GO_ON_NOW', '--output-format', 'json', '--model', MODEL]); else await terminal(h, 'GO_ON_NOW', ['--continue']);
    const sent = h.sent().filter((body) => body.includes('GO_ON_NOW')).join('\n');
    fact(`${name}: ${print ? '-p ' : 'plain '}--continue took`, sent === '' ? `nothing: no request was sent (see ${name}.terminal.txt)` : sent.includes('WORD_AGENTS') ? 'the AGENT\'s' : sent.includes('WORD_PERSONS') ? 'the PERSON\'s' : 'neither: a new chat');
}

/** A FILE ANOTHER PROCESS HAS OPEN: its date can be set, and what that process writes afterwards is all there. */
async function open() {
    const file = join(root, 'open.jsonl');
    const old = new Date(Date.now() - 40 * DAY), now = new Date();
    const dated = (when) => { try { lutimesSync(file, when, when); return Math.abs(statSync(file).mtimeMs - when.getTime()) < 2000 ? 'set' : 'NOT set'; } catch (error) { return error.code ?? 'an error'; } };
    writeFileSync(file, 'one ');
    const writer = spawn(process.execPath, ['-e', "const fs=require('fs');const h=fs.openSync(process.argv[1],'a');console.log('open');process.stdin.on('data',()=>{fs.writeSync(h,'two');fs.closeSync(h);process.exit(0)})", file], { stdio: ['pipe', 'pipe', 'inherit'] });
    children.add(writer);
    await new Promise((done) => { writer.stdout.once('data', done); writer.once('close', done); });
    const seen = [dated(old), dated(now)];
    const closed = new Promise((done) => { writer.once('close', done); });
    writer.stdin.write('go');
    await closed;
    check('a file another process has open for writing gets its date, and is whole afterwards', seen.every((s) => s === 'set') && readFileSync(file, 'utf8') === 'one two');
    if (process.platform !== 'win32') return;
    const alone = spawn('powershell.exe', ['-NoProfile', '-Command', '$f=[IO.File]::Open($env:PROBE_FILE,"Open","ReadWrite","None");"open";Start-Sleep 60'], { env: { ...process.env, PROBE_FILE: file }, stdio: ['ignore', 'pipe', 'inherit'] });
    children.add(alone);
    await new Promise((done) => { alone.stdout.once('data', done); alone.once('close', done); });
    fact('a file another process has open for itself alone', dated(old));
    alone.kill();
}

try {
    const maker = await home('maker');
    const canary = 'WORD_TEMPLATE';
    const made = await once(maker, ['-p', `Remember this word: ${canary}`, '--output-format', 'json', '--model', MODEL]);
    let id = null;
    try { id = JSON.parse(made.text).session_id; } catch { /* said below */ }
    const project = readdirSync(maker.projects).find((p) => existsSync(join(maker.projects, p, `${id}.jsonl`)));
    check('CONTROL: a real chat was made', project !== undefined);
    if (project !== undefined) {
        const template = { id, canary, project, text: readFileSync(join(maker.projects, project, `${id}.jsonl`), 'utf8') };
        const cases = {
            open: () => open(),
            thirty: () => dates(template, { name: 'thirty' }), two: () => dates(template, { name: 'two', days: 2 }), one: () => dates(template, { name: 'one', days: 1 }),
            account: () => dates(template, { name: 'account', config: true }), live: () => live(template),
            old: () => resumed(template, false), fresh: () => resumed(template, true), before: () => order(template, false), after: () => order(template, true),
            plainrenewed: () => plain('plain-renewed', { agent: 'renewed' }), plainworked: () => plain('plain-worked', { agent: 'worked' }),
            plainold: () => plain('plain-old', { agent: 'old' }), plainalone: () => plain('plain-alone', { agent: 'alone' }),
            plaintaken: () => plain('plain-taken', { agent: 'renewed', taken: true }), plainprint: () => plain('plain-print', { agent: 'renewed', print: true }),
        };
        // All at once, each in a home of its own; one that breaks is said and stops no other.
        await Promise.all(Object.entries(cases).filter(([name]) => !only || only.split(',').includes(name)).map(([name, run]) => run().catch((error) => { say(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`); })));
    }
} finally {
    for (const c of children) try { c.kill('SIGKILL'); } catch { /* ended */ }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* a test machine's own folder */ }
}
process.exit(0);
