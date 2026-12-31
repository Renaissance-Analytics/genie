/**
 * Tynn #1610: the room an agent gets, against the REAL servers on this machine, with a small model.
 *   npx tsx scripts/local-room-live.ts ollama <model> | lmstudio <model>
 * For a test machine: it loads and unloads models, removes one, and kills LM Studio's engine.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { findLocalServers } from '../src/main/local-servers.js';
import { lmsHere, lmsProgram } from '../src/main/lms-program.js';
import { LmStudioRoom, ownCopyOf } from '../src/main/lmstudio-room.js';
import { OllamaRoom, ownNameOf } from '../src/main/ollama-room.js';

if (process.env['GENIE_TEST_MACHINE'] !== '1') throw new Error('only on a test machine');
const [server, model = ''] = process.argv.slice(2), WANT = 65_536, file = join(mkdtempSync(join(tmpdir(), 'room-')), 'copies.json');
let bad = 0;
const show = (x: unknown): string => (typeof x === 'string' ? x : JSON.stringify(x));
const ok = (what: string, good: boolean, seen: unknown): void => { if (!good) bad += 1; console.log(`${good ? 'RIGHT' : 'WRONG'} ${what} | ${show(seen).slice(0, 500)}`); };
const same = (what: string, seen: unknown, want: unknown): void => { ok(what, isDeepStrictEqual(seen, want), seen); };
const written = (): unknown[] => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as unknown[] : []);
const busy = new Set<string>(), wait = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });
const timed = async <T>(what: string, run: () => Promise<T>): Promise<T> => { const t = Date.now(), r = await run(); console.log(`TIME  ${what}: ${((Date.now() - t) / 1000).toFixed(1)} s | ${show(r).slice(0, 300)}`); return r; };
const call = async (url: string, method: string, body?: unknown): Promise<{ status: number; json: any }> => {
    const r = await fetch(url, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }), text = await r.text();
    try { return { status: r.status, json: JSON.parse(text) }; } catch { return { status: r.status, json: null }; }
};

const all = await findLocalServers(), here = all.find((a) => a.server === server)?.found;
console.log('found', all.map((a) => `${a.server}: ${a.found.kind}`).join(', '));
if (here?.kind !== 'running') throw new Error(`${server} is not running`);
ok('the model is in the list', here.models.some((m) => m.name === model), here.models.map((m) => m.name));

if (server === 'ollama') {
    const at = here.address, own = ownNameOf(model, WANT);
    const tags = async (): Promise<Record<string, string>> => Object.fromEntries(((await call(`${at}/api/tags`, 'GET')).json.models as { name: string; digest: string }[]).map((m) => [m.name, m.digest]));
    const loaded = async (): Promise<Record<string, number>> => Object.fromEntries(((await call(`${at}/api/ps`, 'GET')).json.models as { name: string; context_length: number }[]).map((m) => [m.name, m.context_length]));
    let clock = Date.now();
    const room = (): OllamaRoom => new OllamaRoom({ address: at, file, busy: () => busy, now: () => clock, log: (l) => { console.log('log', l); } });
    const before = await tags();
    same('the pick makes the name', await timed('pick', () => room().prepare(model, WANT)), { ok: true, name: own, context: WANT });
    same('the person\'s models are as they were', Object.fromEntries(Object.entries(await tags()).filter(([n]) => n !== own)), before);
    same('before a turn it is loaded with the room', await timed('first load', () => room().beforeTurn(own)), { ok: true, name: own, context: WANT });
    // The same model under a name of the person's, with the same room: loaded once, and listed under that name only.
    await call(`${at}/api/generate`, 'POST', { model: own, stream: false, keep_alive: 0 }); await wait(3_000);
    await call(`${at}/api/create`, 'POST', { model: 'theirs:latest', from: model, parameters: { num_ctx: WANT }, stream: false });
    await call(`${at}/api/generate`, 'POST', { model: 'theirs:latest', stream: false });
    same('the person has the same loaded under a name of theirs', await timed('shared', () => room().beforeTurn(own)), { ok: true, name: own, context: WANT });
    console.log('loaded then', show(await loaded()));
    await call(`${at}/api/generate`, 'POST', { model: 'theirs:latest', stream: false, keep_alive: 0 }); await call(`${at}/api/delete`, 'DELETE', { model: 'theirs:latest' }); await wait(3_000);
    await call(`${at}/api/generate`, 'POST', { model: own, prompt: 'Say hello.', stream: false, options: { num_ctx: 4_096, num_predict: 3 } });
    console.log('another program asked for 4,096', show(await loaded()));
    same('and again after another program shrank it', await timed('load again', () => room().beforeTurn(own)), { ok: true, name: own, context: WANT });
    await call(`${at}/api/delete`, 'DELETE', { model: own });
    same('and after somebody removed the name', await room().beforeTurn(own), { ok: true, name: own, context: WANT });
    await call(`${at}/api/copy`, 'POST', { source: model, destination: 'another:latest' });
    const foreign = ownNameOf('another:latest', WANT);
    await call(`${at}/api/copy`, 'POST', { source: model, destination: foreign });
    same('a name that is somebody else’s: said', await room().prepare('another:latest', WANT), { ok: false, why: 'taken' });
    ok('and nothing is written over it', (await tags())[foreign] === (await tags())[model] && written().length === 1, written());
    for (const n of [foreign, 'another:latest']) await call(`${at}/api/delete`, 'DELETE', { model: n });
    await call(`${at}/api/delete`, 'DELETE', { model });
    await room().tidy();
    ok('the original is gone: at the first look the name stays', own in await tags(), Object.keys(await tags()));
    clock += 121_000; busy.add(own); await room().tidy();
    ok('two minutes later, during a turn, it stays', own in await tags(), Object.keys(await tags()));
    busy.clear(); await room().tidy();
    ok('and after the turn it goes', !(own in await tags()) && written().length === 0, [await tags(), written()]);
    same('the agent is told', await room().prepare(model, WANT), { ok: false, why: 'gone' });
} else {
    const at = here.address, own = ownCopyOf(model, WANT), program = lmsProgram(), lms = lmsHere();
    ok('LM Studio\'s own program is found by its whole path', program !== null, program);
    const copies = async (): Promise<Record<string, number>> => { const m = ((await call(`${at}/api/v1/models`, 'GET')).json.models as { key: string; loaded_instances: { id: string; config: { context_length: number } }[] }[]).find((x) => x.key === model)!; return Object.fromEntries(m.loaded_instances.map((c) => [c.id, c.config.context_length])); };
    const room = (free: () => number = freemem): LmStudioRoom => new LmStudioRoom({ address: at, file, busy: () => busy, lms, free, log: (l) => { console.log('log', l); } });
    const says = (name: string): Promise<{ status: number; json: any }> => call(`${at}/v1/chat/completions`, 'POST', { model: name, max_tokens: 3, messages: [{ role: 'user', content: 'Say hello.' }] });
    const good = { ok: true, name: own, context: WANT, own: true };
    await lms(['unload', '--all']);
    console.log('the person loads it', show(await lms(['load', model, '--context-length', '4096', '--yes'])).slice(0, 300), show(await copies()));
    console.log('what it says it takes', show(await lms(['load', model, '--context-length', String(WANT), '--estimate-only'])).slice(0, 500));
    const theirs = await copies();
    const small = await room(() => 1).beforeTurn(model, WANT);
    ok('no room for both: both numbers, and nothing is touched', small.ok === false && small.why === 'room' && small.have === 4_096 && (small.needsBytes ?? 0) > 0 && isDeepStrictEqual(await copies(), theirs), small);
    same('otherwise a copy of its own', await timed('own copy', () => room().beforeTurn(model, WANT)), good);
    same('beside the person\'s', await copies(), { ...theirs, [own]: WANT });
    // The engines: every process of LM Studio that holds a model.
    const list = process.platform === 'win32'
        ? execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Where-Object { "$($_.ExecutablePath) $($_.CommandLine)" -match "lmstudio|llmster" } | ForEach-Object { "$($_.ProcessId) $([int]($_.WorkingSetSize/1MB)) $($_.CommandLine)" }'], { encoding: 'utf8' })
        : execFileSync('sh', ['-c', 'ps -eo pid=,rss=,args= | grep -iE "lmstudio|llmster" | grep -v grep'], { encoding: 'utf8' });
    const lines = list.split('\n').map((l) => l.trim()).filter(Boolean);
    for (const l of lines) console.log('process', l.slice(0, 260));
    const engines = lines.filter((l) => /llama-s|worker/i.test(l) && !l.includes('local-room-live')).map((l) => Number(l.split(/\s+/)[0]));
    ok('its engines are found', engines.length > 0, engines);
    for (const pid of engines) try { process.kill(pid, 'SIGKILL'); } catch { /* It went with another. */ }
    await wait(3_000);
    console.log('after the engines were killed', show(await copies()));
    console.log('another program asks for the model', show((await says(model)).status), show(await copies()));
    ok('the engine is back with too little', !Object.values(await copies()).some((c) => c >= WANT), await copies());
    same('so the next turn waits for the room', await timed('after the engine died', () => room().beforeTurn(model, WANT)), good);
    await lms(['unload', own]);
    same('and also after somebody unloaded it', await room().beforeTurn(model, WANT), good);
    same('a request to its name is answered', (await says(own)).status, 200);
    busy.add(own); same('it is not unloaded during a turn', await room().release(own), false); busy.clear();
    const kept = Object.fromEntries(Object.entries(await copies()).filter(([n]) => n !== own));
    same('it is unloaded after, by a Genie started anew', await room().release(own), true);
    same('and only it', [await copies(), written()], [kept, []]);
    const none = await room(() => 1).makeRoom(model, WANT);
    ok('"Load it again with more room" without room: theirs are back', none.ok === false && none.why === 'room' && isDeepStrictEqual(await copies(), kept), [none, await copies()]);
    same('and with room', await timed('load again with more room', () => room().makeRoom(model, WANT)), good);
    same('only Genie\'s is there', await copies(), { [own]: WANT });
    await room().release(own);
    await lms(['server', 'stop']); await wait(1_000);
    same('the server is off', await room().beforeTurn(model, WANT), { ok: false, why: 'server' });
}
console.log(`RESULT ${server}: ${bad === 0 ? 'all right' : `${bad} wrong`}`);
process.exit(bad === 0 ? 0 : 1);
