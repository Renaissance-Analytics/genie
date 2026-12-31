// Tynn #1610, on a test machine only: the watch against a real server, while it reads a long text.
//   npx tsx scripts/server-watch-live.ts <address> <model>
// Two it must leave alone (much to read on a machine that is overloaded; its door shut for 50 s while its engine works), two it must name.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerState } from '../src/core/server-watch.js';
import { askLocal } from '../src/main/local-http.js';
import { loadReaderHere } from '../src/main/computer-load-host.js';
import { allOnProcessor, watchServer, workBehind, type Counted } from '../src/main/server-watch.js';

if (process.env['GENIE_TEST_MACHINE'] !== '1') { console.log('This stops programs. On a test machine only.'); process.exit(2); }
const [address, model] = process.argv.slice(2) as [string, string], port = Number(new URL(address).port), WIN = process.platform === 'win32';
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const shell = (c: string): string => { try { return WIN ? execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8' }) : execFileSync('bash', ['-c', c], { encoding: 'utf8' }); } catch (e) { return `failed: ${String((e as { stderr?: string }).stderr ?? e).slice(0, 300)}`; } };
const door = (): number => Number(WIN ? shell(`(Get-NetTCPConnection -State Listen -LocalPort ${port} | Select-Object -First 1).OwningProcess`) : shell(`ss -ltnp 'sport = :${port}' | grep -oE 'pid=[0-9]+' | head -1 | cut -d= -f2`));
const programs = (): { pid: number; parent: number; name: string }[] => (WIN ? shell("Get-CimInstance Win32_Process | ForEach-Object { '' + $_.ProcessId + ' ' + $_.ParentProcessId + ' ' + $_.Name }") : shell('ps -eo pid=,ppid=,comm=')).split(/\r?\n/).map((l) => l.trim().split(/\s+/)).map(([p, q, ...n]) => ({ pid: Number(p), parent: Number(q), name: n.join(' ') }));
const tree = (root: number): number[] => { const all = programs(), of = (p: number): number[] => [p, ...all.filter((k) => k.parent === p && k.pid !== p).flatMap((k) => of(k.pid))]; return of(root); };
const NT = 'Add-Type -Namespace G -Name N -MemberDefinition \'[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h); [DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h);\';';
const still = (pids: number[], on: boolean): void => { const said = shell(WIN ? `${NT} ${pids.map((p) => `[void][G.N]::Nt${on ? 'Suspend' : 'Resume'}Process((Get-Process -Id ${p}).Handle)`).join('; ')}` : `kill -${on ? 'STOP' : 'CONT'} ${pids.join(' ')}`); if (said.trim() !== '') console.log(`   ${said.trim().slice(0, 300)}`); };
const words = (many: number, by: number): string => Array.from({ length: many }, (_, n) => ['river', 'stone', 'lamp', 'window', 'garden', 'paper', 'bridge', 'morning', 'table', 'cloud', 'market'][(n * by + (n >> 4)) % 11]).join(' ');

let wrong = 0, counted: Counted | null = null;
const reader = loadReaderHere(join(tmpdir(), 'watch-meter'));
if (!reader) { console.log('nothing counts here: build the launcher first'); process.exit(2); }
reader.start({ reading: (r) => { counted = r; }, ended: (why) => { console.log(`the counter ended: ${why}`); counted = null; } });
await sleep(5_000);
async function round(name: string, must: 'leave alone' | 'name it' | 'say it, end nothing', many: number, by: number, deed: () => void): Promise<void> {
    const off = new AbortController(), t = Date.now(), said: string[] = [];
    let answered: string | null = null, done: number | null = null, named: { state: ServerState; at: number } | null = null;
    void askLocal(`${address}/v1/responses`, { method: 'POST', body: JSON.stringify({ model, input: `Answer only with the word: ready. ${words(many, by)}`, max_output_tokens: 20 }), timeoutMs: 1_500_000, signal: off.signal }).then((a) => { answered = a.kind === 'answer' ? `answer ${a.status}` : a.kind; });
    const s = (at: number): string => `${((at - t) / 1000).toFixed(0)} s`;
    const stop = watchServer({ address, counted: () => counted, seen: (state) => { said.push(`${state.kind} at ${s(Date.now())}`); if (state.kind === 'gone' || state.kind === 'hanging') named = { state, at: Date.now() }; } });
    while (Date.now() - t < 1_400_000 && named === null && (must !== 'leave alone' ? done === null || Date.now() - done < 150_000 : answered === null)) {
        if (done === null && Date.now() - t > 15_000) {
            if (answered !== null) { console.log(`   it was done before: ${String(answered)}`); break; }
            deed(); done = Date.now();
        }
        await sleep(1_000);
    }
    stop(); off.abort();
    const at = (named as { at: number } | null)?.at ?? null;
    const right = must === 'say it, end nothing' ? named === null && done !== null && said.some((l) => l.startsWith('silent')) : must === 'leave alone' ? named === null && done !== null && answered === 'answer 200' : done !== null && at !== null && at > done && at - done < 60_000;
    if (!right) wrong += 1;
    console.log(`${right ? 'RIGHT' : 'WRONG'} (${must}) ${name}: ${said.join(', ')} | done to it at ${done === null ? 'never' : s(done)}, named ${at === null || done === null ? 'never' : `${((at - done) / 1000).toFixed(0)} s later`} | the request: ${String(answered)}`);
}

console.log(`listens: ${programs().find((p) => p.pid === door())?.name ?? 'nobody'}, its programs: ${tree(door()).map((p) => programs().find((q) => q.pid === p)?.name).join(', ')}, seen by Genie: ${JSON.stringify(await workBehind(port, counted))}`);
const burners: ChildProcess[] = [], MANY = Number(process.env['MANY'] ?? 20_000);
await round('much to read, on a machine that is overloaded', 'leave alone', Math.round(MANY / 3), 3, () => { for (let i = 0; i < availableParallelism() * 3; i += 1) burners.push(spawn(process.execPath, ['-e', 'const e = Date.now() + 90000; while (Date.now() < e);'], { stdio: 'ignore' })); });
for (const b of burners) b.kill();
await round('its door does not answer for 50 s, its engine works on', 'leave alone', MANY, 5, () => { const p = door(); still([p], true); setTimeout(() => { still([p], false); }, 50_000); });
let all: number[] = [];
// Only Ollama says that no graphics card does the work. Where that is not known, a standstill is said and no turn ends.
const told = await askLocal(`${address}/api/ps`, { timeoutMs: 5_000 }), processor = told.kind === 'answer' && told.status === 200 && allOnProcessor(JSON.parse(told.body.toString('utf8')));
console.log(`its models run on the processor alone: ${processor ? 'it says so' : 'not known'}`);
await round('all of it stands still', processor ? 'name it' : 'say it, end nothing', MANY, 7, () => { all = tree(door()); still(all, true); });
still(all, false); await sleep(8_000);
await round('it is gone', 'name it', MANY, 9, () => { for (const p of tree(door()).reverse()) try { process.kill(p, 'SIGKILL'); } catch { /* it went with another */ } });
console.log(`RESULT watch ${address}: ${wrong === 0 ? 'all right' : `${wrong} wrong`}`);
process.exit(wrong === 0 ? 0 : 1);
