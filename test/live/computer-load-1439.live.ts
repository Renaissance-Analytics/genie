/**
 * WHAT USES THE COMPUTER, WITH REAL PROGRAMS (Tynn #1439). In a TEST VM, never on a desktop, after `npm run build:main`:
 * `npx tsx test/live/computer-load-1439.live.ts`. Two agents (stand-ins, in Genie's own session), a terminal and a kept process an agent
 * started (through Genie's own spawn hosts), hundreds of short programs, detached ones, one that was there before. Each busy program writes
 * down what it used by its own account: that is what the numbers are compared with. PASS/FAIL lines; exits non-zero on any.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mintAgentId, type AgentId } from '../../src/core/identity.js';
import { OS_AGENT_NAME, OS_WORKSPACE } from '../../src/core/os-agent.js';
import { systemProcessTree } from '../../src/core/process-tree.js';
import { AgentSession } from '../../src/core/session.js';
import { openDurableStore } from '../../src/core/thread-store.js';
import { ComputerLoadHost, loadReaderHere, ptyOwnersOf } from '../../src/main/computer-load-host.js';
import { computerLoadTools } from '../../src/main/mcp-tools-computer-load.js';
import { ProcessSupervisor } from '../../src/main/process-supervisor.js';
import { SpawnHostClient } from '../../src/main/spawn-host-client.js';
import { startSpawnRelay, type SpawnRelay } from '../../src/main/spawn-relay.js';
import { TerminalHost } from '../../src/main/terminal-host.js';

type Answer = Record<string, any>;
const win = process.platform === 'win32';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok: boolean, what: string, detail = '') => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? ` | ${detail}` : ''}`); };
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

const dir = mkdtempSync(join(tmpdir(), 'genie-1439-'));
const used = (who: string): number => { try { return readdirSync(join(dir, who)).reduce((n, f) => n + Number(readFileSync(join(dir, who, f), 'utf8')), 0); } catch { return 0; } };
/** Busy for so many milliseconds of its own CPU, then its own account of it. What it uses to end, and its console window's program on Windows, is
 *  not in that account (10 to 25 ms a program), so it is busy for most of a second. */
writeFileSync(join(dir, 'busy.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';
const [, , who, ms] = process.argv; const me = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
while (me() < Number(ms)); mkdirSync(who, { recursive: true }); writeFileSync(who + '/' + process.pid + '-' + Date.now(), String(me()));`);
writeFileSync(join(dir, 'stay.mjs'), 'setInterval(() => { const end = Date.now() + 20; while (Date.now() < end); }, 200);');
/** An agent's program: does what it reads, one order a line, and says when it is done. */
writeFileSync(join(dir, 'agent.mjs'), `import { spawn } from 'node:child_process'; import { createInterface } from 'node:readline';
const win = process.platform === 'win32', node = process.execPath;
const run = (file, args) => new Promise((r) => { const c = spawn(file, args, { stdio: 'ignore', windowsHide: true }); c.on('exit', r); c.on('error', r); });
createInterface({ input: process.stdin }).on('line', async (line) => {
  const [what, a, b, c] = line.split(' ');
  if (what === 'quick') for (let i = 0; i < Number(a); i += 1) await run(win ? process.env.ComSpec : '/bin/true', win ? ['/d', '/c', 'exit'] : []);
  if (what === 'busy') await Promise.all([0, 1].map(async () => { for (let i = 0; i < Number(a) / 2; i += 1) await run(node, [c, b, '800']); }));
  if (what === 'detach') { const d = spawn(node, [a, '--password', 'hunter22-made-up'], { stdio: 'ignore', detached: true, windowsHide: true }); d.unref(); console.log('pid ' + d.pid); }
  if (what === 'end') process.exit(0);
  console.log('done ' + what);
});`);

const NODE = process.execPath, BUSY = join(dir, 'busy.mjs'), STAY = join(dir, 'stay.mjs');
/** There before the counter, and its parent has ended. */
const before = await new Promise<number>((done) => {
    const parent = spawn(NODE, ['-e', `const c = require('node:child_process').spawn(process.execPath, [${JSON.stringify(STAY)}], { detached: true, stdio: 'ignore', windowsHide: true }); console.log(c.pid); c.unref();`], { windowsHide: true });
    parent.stdout.once('data', (d) => { done(Number(String(d))); });
});
await sleep(1500);

const names: Record<string, { name: string; workspace: string }> = {};
const opened = new Map<string, string>(), WORKSPACES: Record<string, string> = { w1: 'shop', w2: 'bakery' };
const reader = loadReaderHere(join(dir, 'meter'));
if (reader === null) { console.log('FAIL  no reader on this system'); process.exit(1); }
const hosts: number[] = [];
let relay: SpawnRelay | null = null;
const quiet = (): void => { /* not here */ };
const terminalsClient = new SpawnHostClient({ entry: '', link: { send: (f) => relay?.send('terminals', f) }, log: quiet });
const supervisedClient = new SpawnHostClient({ entry: '', link: { send: (f) => relay?.send('supervised', f) }, log: quiet });
const terminals = new TerminalHost(terminalsClient.ptyPort());
const supervisor = new ProcessSupervisor(supervisedClient.ptyPort(), { now: () => Date.now(), schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } }, { pidAlive: alive });
let kept: { id: string; by?: string }[] = [];
const load = new ComputerLoadHost({
    reader, agent: (id) => names[id] ?? null, log: (l) => { console.log(`NOTE  ${l}`); }, later: (fn, ms) => { const t = setTimeout(fn, ms); return () => { clearTimeout(t); }; },
    ptyOwners: () => ptyOwnersOf({ terminals: terminals.list(), supervised: supervisor.list(), kept, openedBy: (id) => opened.get(id) ?? null, workspace: (id) => WORKSPACES[id] ?? null }),
});
load.start();
await new Promise<void>((up) => {
    let n = 0;
    relay = startSpawnRelay({
        entry: resolve('dist/main/spawn-host.js'), onChildStart: (profile, pid) => { hosts.push(pid); load.spawnHost(profile, pid); }, onPtys: (p) => { load.ptys(p); }, log: quiet,
        send: (profile, frame) => {
            const client = profile === 'terminals' ? terminalsClient : profile === 'supervised' ? supervisedClient : null;
            if (!client) return;
            client.linkFrame(frame);
            if (frame.kind === 'event' && frame.channel === 'host.ready') void client.linkUp().then(() => { if ((n += 1) === 2) up(); });
        },
    });
});

let run = 0;
function agent(name: string, workspace: string) {
    const id = mintAgentId(), at = join(dir, name), nr = (run += 1);
    mkdirSync(at);
    names[id] = { name, workspace };
    let child: ChildProcess | null = null;
    const waits: Array<{ word: string; done: (line: string) => void }> = [];
    const session = new AgentSession({
        agentId: id, cwd: at, store: openDurableStore(at), processTree: systemProcessTree, onLaunched: (pids) => { load.agentStarted(id, nr, pids); },
        driverFactory: () => ({
            start: () => {
                child = spawn(NODE, [join(dir, 'agent.mjs')], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
                child.stdout!.on('data', (d) => { for (const line of String(d).split('\n')) { const i = waits.findIndex((w) => line.startsWith(w.word)); if (i >= 0) waits.splice(i, 1)[0]!.done(line.trim()); } });
                child.on('exit', () => { load.agentEnded(id, nr); });
            },
            prompt: () => { /* it reads its orders */ }, kill: (signal) => { child?.kill(signal); }, cliSessionId: null,
        }),
    });
    session.start();
    const order = (line: string, word = `done ${line.split(' ')[0]!}`) => new Promise<string>((done) => { waits.push({ word, done }); child!.stdin!.write(`${line}\n`); });
    return { id, session, order, pid: child!.pid! };
}
const nova = agent('nova', 'shop'), orla = agent('orla', 'bakery');
const tool = computerLoadTools({ load, resolveCaller: (who) => ({ agentId: (who === 'genie' ? 'g' : who) as AgentId, agentName: who === 'genie' ? OS_AGENT_NAME : 'x', workspaceId: who === 'genie' ? OS_WORKSPACE : 'w1', workspacePath: dir }) })[0]!;
const ask = async (who = 'genie', args: Answer = {}): Promise<Answer> => JSON.parse((await tool.handler(args as never, { server: 'genie', tool: 'computerLoad', headers: { 'genie-session': who } })).text) as Answer;
const owner = (a: Answer, name: string): Answer | undefined => a.owners?.find((o: Answer) => o.name === name || o.id === name);
/** All an owner used since the start, from the hour that is kept. */
const total = (key: string): number => load.history().steps.reduce((n, s) => n + (s.owners.find((o) => o.key === key)?.cores ?? 0) * (s.toMs - s.fromMs), 0);
await sleep(6000);

// WHAT MEASURING COSTS, with nothing going on: this process's own part, and on Windows the counter's.
const cpuOf = async (): Promise<number> => {
    const u = process.cpuUsage(), genie = (await ask()).owners.find((o: Answer) => o.kind === 'genie');
    const meter = (genie?.running ?? []).filter((p: Answer) => /^genie-meter/.test(p.name));
    if (win && meter.length !== 1) check(false, 'the counter itself is among Genie’s programs', JSON.stringify(genie));
    return (u.user + u.system) / 1000 + 1000 * meter.reduce((n: number, p: Answer) => n + p.cpuSeconds, 0);
};
const c0 = await cpuOf(), t0 = Date.now();
await sleep(60_000);
const cost = 100 * (await cpuOf() - c0) / (Date.now() - t0);
check(cost < 1, 'measuring costs under one percent of one processor', `${cost.toFixed(2)} %`);

// HUNDREDS OF SHORT PROGRAMS, and the numbers against their own account.
await nova.order('quick 300');
await sleep(2500);
const quick = owner(await ask(), 'nova')!;
console.log(`INFO  nova after 300 short programs: started ${quick.started}, programs ${JSON.stringify(quick.programs.slice(0, 5))}`);
if (win) check((quick.programs.find((p: Answer) => p.name.toLowerCase() === 'cmd.exe')?.count ?? 0) >= 100, 'programs of a few milliseconds are counted by name under the agent', JSON.stringify(quick.programs));
await sleep(12_000);
const base = { nova: total(`agent:${nova.id}`), orla: total(`agent:${orla.id}`) };
const first = nova.order(`busy 60 ${join(dir, 'u-nova')} ${BUSY}`), second = orla.order(`busy 20 ${join(dir, 'u-orla')} ${BUSY}`);
await sleep(8000);
const busy = await ask();
const novaBusy = owner(busy, 'nova')!;
check(novaBusy.processors > 0.5 && novaBusy.workspace === 'shop' && JSON.stringify([novaBusy.programs, novaBusy.running]).includes('busy.mjs'), 'one call names the agent, its workspace, the command and what it uses', `${novaBusy.processors} processors, ${JSON.stringify(novaBusy.programs.slice(0, 2)).slice(0, 300)}`);
const sum = [...busy.owners, ...busy.others].reduce((n: number, o: Answer) => n + o.processors, 0) + busy.inUseByNobodyNamed;
check(Math.abs(sum - busy.inUse) <= Math.max(0.05 * busy.inUse, 0.05), 'Genie’s, the others’, what is nobody’s and the computer’s load agree within five percent', `together ${sum.toFixed(2)}, computer ${busy.inUse}, of it nobody's ${busy.inUseByNobodyNamed}`);
await Promise.all([first, second]);
await sleep(24_000);
for (const [who, a] of [['nova', nova], ['orla', orla]] as const) {
    const said = used(`u-${who}`), counted = total(`agent:${a.id}`) - base[who];
    check(said > 1000 && Math.abs(counted - said) < 0.05 * said, `${who}: programs under a second are in the agent’s CPU`, `their own account ${Math.round(said)} ms, counted ${Math.round(counted)} ms`);
}

// A TERMINAL AND A KEPT PROCESS OF THE AGENT, and what they start.
const sh = terminals.open({ workspaceId: 'w1', cwd: dir, command: `"${NODE}" "${STAY}"`, shell: true });
opened.set(sh.id, nova.id);
kept = [{ id: 'p1', by: nova.id }];
supervisor.start({ id: 'p1', workspaceId: 'w1', name: 'queue', command: `"${NODE}" "${STAY}"`, cwd: dir, restart: 'never' });
const loose = Number((await nova.order(`detach ${STAY}`, 'pid ')).split(' ')[1]);
await sleep(14_000);
const all = await ask(), term = all.owners.find((o: Answer) => o.kind === 'terminal'), proc = owner(all, 'queue');
const stays = (o: Answer | undefined) => (o?.running ?? []).some((p: Answer) => String(p.command).includes('stay.mjs'));
check(stays(term) && term!.agent === nova.id && term!.workspace === 'shop' && !term!.notCounted && term!.processors > 0.02, 'the terminal an agent opened is there, with what runs in it', JSON.stringify(term));
check(stays(proc) && proc!.agent === nova.id && !proc!.notCounted && proc!.processors > 0.02, 'the kept process an agent added is there, with what runs in it', JSON.stringify(proc));
const own = owner(all, 'nova')!;
check(own.running.some((p: Answer) => p.pid === loose), 'a program the agent started detached is the agent’s', JSON.stringify(own.running));
check(!JSON.stringify(all).includes('hunter22'), 'no secret of a command line is shown');
check(!win || own.notCounted === undefined, 'an agent started by Genie has no gap', String(own.notCounted));
check(all.notAssignedToAnAgent.some((p: Answer) => p.pid === before), 'a program that was there before is listed as nobody’s, with its cost', JSON.stringify(all.notAssignedToAnAgent.slice(0, 4)));
const seen = await ask(nova.id);
check(owner(seen, 'nova') !== undefined && owner(seen, 'orla') === undefined && seen.others === undefined && !JSON.stringify(seen).includes('bakery'), 'an agent sees its own and nobody else’s', seen.owners.map((o: Answer) => o.name).join());

// THE AGENT IS GONE, one of its programs is not.
await Promise.race([nova.order('end', 'never'), sleep(1000)]);
await sleep(13_000);
const left = (await ask()).owners.find((o: Answer) => o.kind === 'left-over');
check(left?.name === 'nova' && left.running.some((p: Answer) => p.pid === loose) && left.processors > 0.02, 'what a gone agent left running is listed as left over, under its name', JSON.stringify(left));

// THE RULE: MEASURING NEVER ENDS OR CHANGES ANYBODY'S PROGRAM. The counter goes, everything stays, and nobody waited for it.
const termPid = terminals.list()[0]!.pid, procPid = supervisor.status('p1')!.pid!;
load.stop();
await sleep(3000);
const pids: Record<string, number> = { orla: orla.pid, loose, terminal: termPid, process: procPid, before };
hosts.forEach((p, i) => { pids[`spawn host ${i}`] = p; });
check(Object.values(pids).every(alive), 'measuring never ends a program: all of them run on without the counter', JSON.stringify(Object.fromEntries(Object.entries(pids).map(([k, p]) => [k, alive(p)]))));
check(await Promise.race([orla.order('quick 3').then(() => true), sleep(20_000).then(() => false)]), 'and they start programs as before');
await orla.session.stop();
check(!alive(orla.pid), 'and none lives longer for it: a stopped agent is gone');

for (const pid of [loose, before]) try { process.kill(pid); } catch { /* gone */ }
supervisor.stop('p1');
terminals.closeAll();
await Promise.race([(relay as SpawnRelay | null)?.stop(), sleep(8000)]);
console.log(failed === 0 ? 'COMPUTER LOAD OK' : `COMPUTER LOAD FAILED (${failed})`);
process.exit(failed === 0 ? 0 : 1);
