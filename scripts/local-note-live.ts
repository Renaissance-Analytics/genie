/**
 * Tynn #1610: Codex adds a note to a conversation when a command runs longer, and again when it ends. Genie leaves it where it stands, so that
 * the server need not read the whole conversation again (core/local-request.ts). It knows the note by the name of its element.
 *   npx tsx scripts/local-note-live.ts codex <codex>                          does Codex still write it so? Run it with each new Codex. No model.
 *   npx tsx scripts/local-note-live.ts reads <ollama|lmstudio> <address> <model>    does a model read it there?
 */
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LocalServer } from '../src/core/local-models.js';
import { startForwarder } from '../src/main/local-forwarder.js';
import { askLocal } from '../src/main/local-http.js';

if (process.env['GENIE_TEST_MACHINE'] !== '1') throw new Error('only on a test machine');
let bad = 0;
const ok = (what: string, good: boolean, seen: unknown): void => { if (!good) bad += 1; console.log(`${good ? 'RIGHT' : 'WRONG'} ${what} | ${JSON.stringify(seen).slice(0, 700)}`); };
interface Item { readonly type?: string; readonly role?: string; readonly content?: string | readonly { readonly text?: string }[] }
const textOf = (i: Item): string => (typeof i.content === 'string' ? i.content : (i.content ?? []).map((c) => c.text ?? '').join(''));
const lines: string[] = [], log = (l: string): void => { lines.push(l); console.log('log', l); };
const [what = '', ...args] = process.argv.slice(2);

/** A stand-in of a server that starts a long command, waits with a second one until the first is over, and ends. */
async function codex(program: string): Promise<void> {
    const seen: string[] = [], event = (e: unknown): string => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`;
    const command = (n: number, cmd: string): unknown => ({ type: 'function_call', id: `fc_${n}`, call_id: `call_${n}`, name: 'exec_command', arguments: JSON.stringify({ cmd }), status: 'completed' });
    const server = createServer((req, res) => {
        const parts: Buffer[] = []; req.on('data', (c: Buffer) => parts.push(c));
        req.on('end', () => {
            if (req.method !== 'POST') { res.end('{"object":"list","data":[]}'); return; }
            seen.push(Buffer.concat(parts).toString('utf8'));
            const n = seen.length, item = n === 1 ? command(1, 'sleep 14; echo first') : n === 2 ? command(2, 'sleep 7; echo second') : { type: 'message', id: `m_${n}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'done', annotations: [] }] };
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            res.end([{ type: 'response.created', response: { id: `r_${n}` } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { id: `r_${n}`, output: [item], usage: { input_tokens: 9, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 10 } } }].map(event).join(''));
        });
    });
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    const f = await startForwarder({ to: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server: 'lmstudio', log }), folder = mkdtempSync(join(tmpdir(), 'note-')), at = 'model_providers.genie_local';
    const set = ['model_provider="genie_local"', `${at}.name="local"`, `${at}.base_url="${f.address}"`, `${at}.wire_api="responses"`, `${at}.env_key="GENIE_LOCAL_KEY"`, 'web_search="disabled"', 'features.plugins=false', 'analytics.enabled=false'].flatMap((x) => ['-c', x]);
    const run = spawn(program, ['exec', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', '-m', 'some-model', ...set, 'Go on.'], { cwd: folder, env: { ...process.env, CODEX_HOME: folder, GENIE_LOCAL_KEY: f.key }, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = ''; run.stdout.on('data', (c: Buffer) => { said += c.toString(); }); run.stderr.on('data', (c: Buffer) => { said += c.toString(); });
    const code = await new Promise<number | null>((done) => { const limit = setTimeout(() => { run.kill('SIGKILL'); }, 120_000); run.once('exit', (c) => { clearTimeout(limit); done(c); }); });
    const inputs = seen.map((b) => (JSON.parse(b) as { input: Item[] }).input), notes = (inputs.at(-1) ?? []).filter((i) => i.role === 'user' && textOf(i).includes('command_sessions')).map(textOf);
    ok('Codex ran both commands and went on', code === 0 && inputs.length >= 3, { code, requests: inputs.length, said: said.slice(-400) });
    // An old Codex writes none (0.163.0). One that writes it in another form shows below, as a late instruction Genie does not know.
    console.log(notes.length === 0 ? 'SEEN  no note: this Codex writes none, or it has another form' : `SEEN  ${notes.length} notes | ${JSON.stringify(notes)}`);
    ok('a note comes when the first command runs on and when it is over, or never', notes.length === 0 || notes.length >= 2, notes.length);
    ok('each request begins with all of the one before: nothing is read again', inputs.length >= 3 && inputs.slice(1).every((now, i) => inputs[i]!.every((x, k) => JSON.stringify(x) === JSON.stringify(now[k]))), inputs.map((i) => i.map((x) => `${x.role ?? x.type} ${JSON.stringify(x).length}`)));
    ok('no instruction came late that Genie does not know', !lines.some((l) => l.includes('reads the whole conversation again')), lines);
    await f.close(); server.closeAllConnections(); server.close();
}

async function reads(server: LocalServer, to: string, model: string): Promise<void> {
    const f = await startForwarder({ to, server, log }), say = (role: string, text: string): unknown => ({ type: 'message', role, content: [{ type: 'input_text', text }] });
    const ask = async (input: unknown[]): Promise<{ text: string; s: number; read: number; kept: number }> => {
        const began = Date.now(), r = await askLocal(`${f.address}/responses`, { method: 'POST', timeoutMs: 40 * 60_000, headers: { 'content-type': 'application/json', authorization: `Bearer ${f.key}` }, body: JSON.stringify({ model, input, stream: false, store: false }) });
        if (r.kind !== 'answer' || r.status !== 200) throw new Error(`no answer: ${r.kind === 'answer' ? r.status : r.kind}`);
        const a = JSON.parse(r.body.toString('utf8')) as { output?: Item[]; usage?: { input_tokens: number; input_tokens_details?: { cached_tokens?: number } } };
        return { text: (a.output ?? []).filter((o) => o.type === 'message').map(textOf).join(' '), s: (Date.now() - began) / 1000, read: a.usage?.input_tokens ?? -1, kept: a.usage?.input_tokens_details?.cached_tokens ?? -1 };
    };
    const rules = `You are a careful helper who answers in few words.\n${Array.from({ length: 220 }, (_, i) => `Rule ${i + 1}: be exact, be brief, and say only what you know.`).join('\n')}`;
    let running = 0, over = 0, quick = 0;
    for (let i = 1; i <= 5; i += 1) {
        const id = randomInt(10_000, 99_999), command = (n: number, cmd: string, output: string): unknown[] => [{ type: 'function_call', call_id: `c${n}`, name: 'exec_command', arguments: JSON.stringify({ cmd }) }, { type: 'function_call_output', call_id: `c${n}`, output }];
        const start = [say('developer', rules), say('user', 'Start the build. Then tell me the number of the command session that is running. Answer with the number only. If you were told none, answer: none.'), ...command(1, 'npm run build', 'The command goes on.')];
        const without = await ask(start), at = say('developer', `<command_sessions>running ${id}</command_sessions>`), seen = await ask([...start, at]);
        if (seen.text.includes(String(id))) running += 1;
        if (seen.kept > seen.read / 2) quick += 1;
        const end = await ask([...start, at, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: String(id) }] }, say('user', 'Look what else is there. Then say whether that session still runs or has ended. Answer with one word: runs or ended.'), ...command(2, 'ls', 'src'), say('developer', `<command_sessions>exited; poll to collect ${id}</command_sessions>`)]);
        if (/ended/i.test(end.text) && !/runs/i.test(end.text)) over += 1;
        console.log(`TRY ${i} ${id} | without a note ${JSON.stringify(without)} | running ${JSON.stringify(seen)} | ended ${JSON.stringify(end)}`);
    }
    // The control: moved to the start, as before. The same words in an element Genie does not know, and the length is in what comes after the start.
    const start = [say('developer', 'Answer in few words.'), say('user', `${rules} Say hello.`)]; await ask(start);
    const stays = await ask([...start, say('developer', '<command_sessions>running 1</command_sessions>')]), moved = await ask([...start, say('developer', '<other_sessions>running 1</other_sessions>')]);
    console.log('left in its place', JSON.stringify(stays), 'moved to the start', JSON.stringify(moved));
    ok('the model reads the note where it stands: which command runs', running === 5, `${running} of 5`);
    ok('and that it is over', over === 5, `${over} of 5`);
    ok('the server reads only what is new', quick === 5, `${quick} of 5`);
    ok('the gauge: moved to the start, it reads all again', moved.kept < moved.read / 2 && stays.kept > stays.read / 2, { moved, stays });
    await f.close();
}

if (what === 'codex') await codex(args[0]!); else await reads(args[0] as LocalServer, args[1]!, args[2]!);
console.log(bad === 0 ? 'all right' : `${bad} wrong`);
process.exit(bad === 0 ? 0 : 1);
