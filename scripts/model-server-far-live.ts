/**
 * Tynn #1610: the servers a person added, against a REAL Ollama and a REAL LM Studio on ANOTHER machine.
 *   npx tsx scripts/model-server-far-live.ts <address of the other machine> <model of Ollama> <model of LM Studio>
 * For two test machines: the other one runs scripts/model-server-far-other.mjs and starts and stops its servers when it is told.
 */
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModelServersHost, type Checked } from '../src/main/model-servers-host.js';
import { ModelServers } from '../src/main/model-servers.js';
import { ServerRooms } from '../src/main/server-rooms.js';

if (process.env['GENIE_TEST_MACHINE'] !== '1') throw new Error('only on a test machine');
const [far = '', ollama = '', lmstudio = ''] = process.argv.slice(2), WANT = 65_536;
let bad = 0;
const show = (x: unknown): string => (typeof x === 'string' ? x : JSON.stringify(x));
const ok = (what: string, good: boolean, seen: unknown): void => { if (!good) bad += 1; console.log(`${good ? 'RIGHT' : 'WRONG'} ${what} | ${show(seen).slice(0, 600)}`); };
const order = async (what: string): Promise<void> => { console.log(`ORDER ${what}: ${(await (await fetch(`http://${far}:18610/${encodeURIComponent(what.includes('|') ? what : `${what}|`)}`)).text()).replace(/\s+/g, ' ').slice(0, 200)}`); };
const works = async (): Promise<number> => { const share = Number(await (await fetch(`http://${far}:18610/cpu%7C`)).text()); if (!Number.isFinite(share)) throw new Error('the other machine does not say how much it works'); return share; };
const json = async (url: string): Promise<any> => (await fetch(url)).json();
const names = async (): Promise<string[]> => ((await json(`http://${far}:11434/api/tags`)).models as { name: string }[]).map((m) => m.name).sort();
const wait = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

/** One computer's Genie: its own folder and its own keychain. */
function genie(): { host: ModelServersHost; rooms: ServerRooms; folder: string } {
    const folder = mkdtempSync(join(tmpdir(), 'genie-')), kept = new Map<string, string>();
    const servers = new ModelServers({ file: join(folder, 'model-servers.json'), backend: 'os', secrets: { get: async (n) => (kept.has(n) ? { kind: 'value', value: kept.get(n)! } : { kind: 'missing' }), set: async (n, v) => { kept.set(n, v); return { ok: true }; }, delete: async (n) => { kept.delete(n); return { ok: true }; } } });
    const rooms = new ServerRooms({ servers, folder: join(folder, 'model-server-names'), log: (l) => { console.log('log', l); } });
    return { host: new ModelServersHost({ servers, rooms }), rooms, folder };
}
const add = async (g: ReturnType<typeof genie>, name: string, address: string, context = WANT): Promise<string> => { const r = await g.host.save({ name, address, context }); if (!r.ok) throw new Error(r.reason); return r.server.id; };
const check = async (g: ReturnType<typeof genie>, id: string, model: string, second = false): Promise<Checked> => {
    const began = Date.now(), said = await g.host.act({ kind: 'check', id, model, second });
    if (!said.ok) throw new Error(said.reason);
    const row = () => g.host.list().servers.find((s) => s.server.id === id)!;
    while (row().checking) await wait(500);
    console.log(`TIME  load and check ${model}: ${((Date.now() - began) / 1000).toFixed(1)} s | ${show(row().checked[model])}`);
    return row().checked[model]!;
};

/** Does the server there stop computing when Genie has read enough? The gauge first: it must show an answer that runs. */
const stops = async (server: string, address: string, model: string): Promise<void> => {
    await wait(1_000);
    const after = await works(), off = new AbortController();
    const long = await fetch(`${address}/v1/responses`, { method: 'POST', signal: off.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input: 'Write a story of three thousand words about a lighthouse.', stream: true, store: false }) });
    const body = long.body!.getReader(); await body.read();
    const during = await works();
    off.abort(); await body.cancel().catch(() => undefined); await wait(1_000);
    const cut = await works();
    ok(`${server}: the gauge shows an answer that runs, and one that was broken off no more`, during > 0.4 && cut < 0.2, { during, cut });
    ok(`${server}: after Load and check the server does not go on computing`, after < 0.2, after);
};

const A = genie(), B = genie(), OLLAMA = `http://${far}:11434`, LM = `http://${far}:1234`;

console.log('== Test, before anything is saved');
await order('ollama-own');
const shut = await A.host.tryTyped({ address: OLLAMA });
ok('Ollama as it comes: nothing answers from here, with the cure', !shut.ok && shut.what.includes('nothing answers on port 11434') && (shut.steps?.length ?? 0) > 0, shut);
await order('ollama-open');
const open = await A.host.tryTyped({ address: far });
ok('open to the network, typed without a port: reached, with its version and its models', open.ok && open.server === 'ollama' && open.version !== null && open.models.find((m) => m.name === ollama)?.tools === true && open.models.some((m) => m.tools === false), open);
await order('other-on');
const printer = await A.host.tryTyped({ address: `http://${far}:18099` });
ok('something else answers', !printer.ok && printer.what.includes('neither Ollama nor LM Studio'), printer);
await order('other-off');

console.log('== Ollama, two Genies');
const theirs = await names(), a = await add(A, 'Studio machine', OLLAMA), b = await add(B, 'Studio machine', OLLAMA);
const first = await check(A, a, ollama);
ok('loaded with the room, and its instructions arrive', first.ok && first.context === WANT && first.instructions === 'arrived' && first.maxContext !== null && first.others?.length === 0, first);
if (first.ok) await stops('Ollama', OLLAMA, first.name);
const other = await check(B, b, ollama);
ok('the second Genie has a name of its own, and sees the first one\'s number', other.ok && first.ok && other.name !== first.name && other.others?.[0] === WANT, other);
const t = Date.now(), again = await A.rooms.beforeTurn(a, ollama);
ok('the first one\'s model is still loaded: no waiting', again.ok && Date.now() - t < 3_000, `${Date.now() - t} ms ${show(again)}`);
if (again.ok) again.end();
const smaller = await A.host.save({ context: 32_768 }, a);
await A.host.act({ kind: 'check', id: a, model: ollama, second: false }); await wait(8_000);
const running = A.host.list().servers.find((s) => s.server.id === a)!.checking !== null, pressed = Date.now();
await A.host.act({ kind: 'stop', id: a });
while (A.host.list().servers.find((s) => s.server.id === a)!.checking !== null && Date.now() - pressed < 60_000) await wait(50);
const ended = Date.now() - pressed;
while (await works() > 0.2 && Date.now() - pressed < 600_000) await wait(1_000);
ok('Cancel ends it at once here', running && ended < 3_000, `${ended} ms; the server there is quiet after ${Date.now() - pressed} ms`);
const less = await check(A, a, ollama);
ok('another number: loaded with it, and the name of before is gone', smaller.ok && less.ok && less.context === 32_768 && (await names()).length === theirs.length + 2, await names());
const tooMuch = await A.host.save({ context: 10_000_000 }, a), most = await check(A, a, ollama);
ok('more than the model holds: loaded with what it holds, or the largest that fits is said', tooMuch.ok && (most.ok ? most.context === most.maxContext && most.asked === 10_000_000 : most.why === 'room' && most.fits !== null), most);
const refused = await A.host.act({ kind: 'remove', id: a });
ok('removed here: this Genie\'s names go, the other\'s and the person\'s stay', refused.ok && refused.left === 0 && (await names()).length === theirs.length + 1 && theirs.every((n) => !n.startsWith('genie.local')) , await names());
ok('and nothing is left of it here', !existsSync(join(A.folder, 'model-server-names')) || readdirSync(join(A.folder, 'model-server-names')).length === 0, 'files');

console.log('== the server goes');
await order('ollama-stop');
const gone = await B.rooms.beforeTurn(b, ollama);
ok('before a turn: it is said, and what to do', !gone.ok && gone.why === 'server' && gone.what.includes('nothing answers'), gone);
await order('ollama-open');
const back = await B.rooms.beforeTurn(b, ollama);
ok('it is there again: loaded anew with the room', back.ok && back.context === WANT, back);
if (back.ok) back.end();
await order(`ollama-rm|${ollama}`);
const lost = await B.rooms.beforeTurn(b, ollama);
ok('the person removed the model there: it is said', !lost.ok && lost.why === 'gone', lost);
await B.host.act({ kind: 'remove', id: b });
ok('after both are removed only the person\'s are there', (await names()).join() === theirs.filter((n) => n !== ollama).join(), await names());

console.log('== LM Studio, two Genies');
const c = await add(A, 'Studio LM', LM), d = await add(B, 'Studio LM', LM);
await A.host.act({ kind: 'look', id: c }); while (A.host.list().servers.some((s) => s.looking)) await wait(200);
ok('reached, with its models', A.host.list().servers[0]?.tried?.ok === true, A.host.list().servers[0]?.tried);
const copies = async (): Promise<unknown[]> => ((await json(`${LM}/api/v1/models`)).models as { key: string; loaded_instances: { id: string; config: { context_length: number } }[] }[]).filter((m) => m.key === lmstudio).flatMap((m) => m.loaded_instances.map((i) => ({ id: i.id, context: i.config.context_length })));
const lm = await check(A, c, lmstudio);
ok('loaded with the room, and its instructions arrive', lm.ok && lm.context >= WANT && lm.instructions === 'arrived', lm);
if (lm.ok) await stops('LM Studio', LM, lm.name);
const shared = await B.rooms.beforeTurn(d, lmstudio);
ok('the second Genie uses the same copy', shared.ok && lm.ok && shared.name === lm.name && (await copies()).length === 1, await copies());
if (shared.ok) shared.end();
await B.host.save({ context: 100_000 }, d);
const asks = await check(B, d, lmstudio);
ok('it needs more: a second copy is not loaded before the person pressed on', !asks.ok && asks.why === 'second' && asks.have === WANT && (await copies()).length === 1, asks);
const two = await check(B, d, lmstudio, true);
ok('pressed on: a second copy, and the first stays', two.ok && two.context >= 100_000 && (await copies()).length === 2, await copies());
await A.host.act({ kind: 'remove', id: c }); await B.host.act({ kind: 'remove', id: d });
ok('removed here: nothing is unloaded there', (await copies()).length === 2, await copies());
console.log(bad === 0 ? 'all right' : `${bad} wrong`);
process.exit(bad === 0 ? 0 : 1);
