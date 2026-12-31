// Tynn #1610, a test machine only: the other computer. It starts and stops its servers when the machine that tests against it says so.
//   L=<folder with ollama/> node scripts/model-server-far-other.mjs <mark>     listens on 18610 of the test network, for scripts/model-server-far-live.ts
import { execFileSync, execSync, spawn } from 'node:child_process';
import { openSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
if (process.env.GENIE_TEST_MACHINE !== '1') throw new Error('only on a test machine');
const [mark] = process.argv.slice(2), L = process.env.L;
let other = null;
const sh = (c) => { try { return execSync(c, { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }).slice(-600); } catch (e) { return `failed: ${String(e.stderr ?? e).slice(-400)}`; } };
const DO = new Map(Object.entries({
    // As it comes: only its own computer. And open to the network.
    'ollama-own': () => { sh('pkill -f "ollama serve"; sleep 2'); return ollama('127.0.0.1:11434'); },
    'ollama-open': () => { sh('pkill -f "ollama serve"; sleep 2'); return ollama('0.0.0.0:11434'); },
    'ollama-stop': () => sh('pkill -9 -f ollama; sleep 1; echo stopped'),
    'ollama-rm': (x) => { try { return execFileSync(`${L}/ollama/bin/ollama`, ['rm', x], { encoding: 'utf8', timeout: 120_000, env: { ...process.env, OLLAMA_HOST: '127.0.0.1:11434' } }); } catch (e) { return `failed: ${String(e.stderr ?? e).slice(-400)}`; } },
    'other-on': () => { other = createServer((q, r) => { r.end('<h1>A printer</h1>'); }).listen(18099, '0.0.0.0'); return 'on'; },
    'other-off': () => { other?.closeAllConnections(); other?.close(); return 'off'; },
    'lms-ps': () => sh('lms ps'),
    // How much of this computer works, over three seconds.
    'cpu': () => { const at = () => readFileSync('/proc/stat', 'utf8').split('\n')[0].split(/ +/).slice(1, 9).map(Number), a = at(); sh('sleep 3'); const d = at().map((n, i) => n - a[i]); return String(1 - (d[3] + d[4]) / d.reduce((x, y) => x + y, 0)); },
}));
function ollama(host) {
    const log = openSync('ci-out/ollama.log', 'a');
    spawn(`${L}/ollama/bin/ollama`, ['serve'], { detached: true, stdio: ['ignore', log, log], env: { ...process.env, OLLAMA_HOST: host, OLLAMA_CONTEXT_LENGTH: '4096', OLLAMA_KEEP_ALIVE: '60m' } }).unref();
    return sh('for i in $(seq 40); do curl -fsS http://127.0.0.1:11434/api/version && break; sleep 1; done');
}
createServer((q, r) => {
    const [, what, arg = ''] = decodeURIComponent(q.url).split('|').length > 1 ? ['', ...decodeURIComponent(q.url).slice(1).split('|')] : q.url.split('/');
    if (what === 'who') { r.end(mark); return; }
    if (what === 'done') { r.end('bye'); setTimeout(() => process.exit(0), 200); return; }
    const run = DO.get(what);
    const said = typeof run === 'function' ? run(arg) : 'unknown';
    console.log(`ORDER ${what} ${arg}: ${said.replace(/\s+/g, ' ').slice(0, 200)}`);
    r.end(said);
}).listen(18610, '0.0.0.0', () => { console.log('waiting for the other machine'); });
setTimeout(() => { console.log('nobody came'); process.exit(3); }, 80 * 60_000);
