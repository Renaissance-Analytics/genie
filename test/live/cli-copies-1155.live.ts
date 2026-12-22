/**
 * Tynn #1155: THREE REAL CODEX COPIES ON ONE MACHINE, ON A TEST VM (never a desktop: it installs Codex three times).
 *
 *   GENIE_TEST_MACHINE=1 npx tsx test/live/cli-copies-1155.live.ts
 *
 * The owner's layout, in a home of its own: an older Codex from npm first on PATH, an older one from Codex's own installer
 * (CODEX_RELEASE), and a third from npm in another prefix. Then Genie's own update, with the real resolution, the real
 * installer and the real runner, and what a new agent's program answers before and after. No login, no account.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { VENDOR_INSTALLERS } from '../../src/core/toolchain.js';
import { runCliUpdate } from '../../src/main/cli-repair.js';
import { checkProviderHealth, realProviderHealthPorts } from '../../src/main/provider-health.js';
import { providerBinary } from '../../src/main/session-host.js';
import { execFileRunner } from '../../src/main/toolchain-runner.js';

if (process.env['GENIE_TEST_MACHINE'] !== '1') { console.error('installs Codex: a test machine only (GENIE_TEST_MACHINE=1)'); process.exit(2); }
const WIN = process.platform === 'win32';
let failed = 0;
const check = (ok: boolean, label: string, detail = '') => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`); };

const root = mkdtempSync(join(tmpdir(), 'genie-1155-'));
const home = join(root, 'home');
const npmA = join(root, 'npm'), npmB = join(root, 'genie1');
const bin = (prefix: string) => (WIN ? prefix : join(prefix, 'bin'));
const place = WIN ? join(home, 'AppData', 'Local', 'Programs', 'OpenAI', 'Codex', 'bin') : join(home, '.local', 'bin');
for (const d of [npmA, npmB, join(home, 'AppData', 'Local'), join(home, 'AppData', 'Roaming')]) mkdirSync(d, { recursive: true });
for (const name of Object.keys(process.env)) if (/^(npm_config_prefix|codex_|genie2_codex)/i.test(name)) delete process.env[name];
Object.assign(process.env, { HOME: home, USERPROFILE: home, LOCALAPPDATA: join(home, 'AppData', 'Local'), APPDATA: join(home, 'AppData', 'Roaming') });

const npm = (args: string[]) => execFileSync(WIN ? 'npm.cmd' : 'npm', args, { encoding: 'utf8', shell: WIN, windowsHide: true, timeout: 600_000 }).trim();
const versions = (JSON.parse(npm(['view', '@openai/codex', 'versions', '--json'])) as string[]).filter((v) => /^\d+\.\d+\.\d+$/.test(v));
const latest = npm(['view', '@openai/codex', 'version']);
const [oldest, older, standalone] = [versions.at(-9)!, versions.at(-7)!, versions.at(-4)!];
console.log(`newest ${latest}; npm ${older}, standalone ${standalone}, third ${oldest}`);
npm(['install', '-g', `--prefix=${npmA}`, `@openai/codex@${older}`]);
npm(['install', '-g', `--prefix=${npmB}`, `@openai/codex@${oldest}`]);
const [shell, ...args] = VENDOR_INSTALLERS['codex']![WIN ? 'win32' : 'linux'];
execFileSync(shell!, args, { env: { ...process.env, CODEX_RELEASE: standalone }, stdio: ['ignore', 'inherit', 'inherit'], timeout: 900_000, windowsHide: true });
process.env['PATH'] = [bin(npmA), place, bin(npmB), process.env['PATH'] ?? ''].join(delimiter);

const run = (binary: string, a: readonly string[], options?: { readonly timeoutMs?: number }) => execFileRunner(binary, a, { timeoutMs: options?.timeoutMs ?? 60_000 });
const measure = () => checkProviderHealth('codex', realProviderHealthPorts(run));
/** What a new agent session's program answers, by the path the session host hands the driver. */
const agentRuns = () => { const p = providerBinary('codex'); return p === undefined ? 'left to PATH' : execFileSync(p, ['--version'], { encoding: 'utf8', windowsHide: true }).trim(); };
const copyAt = (prefix: string) => { const file = join(bin(prefix), WIN ? 'codex.cmd' : 'codex'); return execFileSync(WIN ? `"${file}"` : file, ['--version'], { encoding: 'utf8', shell: WIN, windowsHide: true }).trim(); };

check(copyAt(npmA).includes(older) && copyAt(npmB).includes(oldest), 'CONTROL: the two npm copies answer their own versions', `${copyAt(npmA)}; ${copyAt(npmB)}`);
const before = await measure();
check(before.version === standalone, 'the health check measures the standalone copy, not the npm one first on PATH', JSON.stringify({ version: before.version, copy: before.copy }));
check(agentRuns().includes(standalone), 'a new agent session runs that same copy', agentRuns());
check(before.copy?.using === 'genie' && before.copy.others.filter((o) => o.startsWith(root)).length === 2, 'the other two are named', JSON.stringify(before.copy?.others));
const at = Date.now();
const outcome = await runCliUpdate('codex', {
    platform: process.platform, env: { get: (n) => process.env[n], set: (n, v) => { process.env[n] = v; } }, isFile: realProviderHealthPorts(run).isFile,
    run: (b, a, o) => run(b, a, o), refreshPath: async () => undefined, check: measure, progress: (step) => { if (step) console.log(`  ${step}`); },
}, latest);
check(outcome.kind === 'repaired' && outcome.from === standalone && outcome.to === latest, `the update is ${standalone} → ${latest}`, `${JSON.stringify(outcome)} in ${Math.round((Date.now() - at) / 1000)} s`);
check(agentRuns().includes(latest), 'a new agent session runs the new version', `${providerBinary('codex')}: ${agentRuns()}`);
check(copyAt(npmA).includes(older) && copyAt(npmB).includes(oldest), 'the npm copies are as they were', `${copyAt(npmA)}; ${copyAt(npmB)}`);
console.log(failed === 0 ? 'cli-copies OK' : `cli-copies FAILED: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
