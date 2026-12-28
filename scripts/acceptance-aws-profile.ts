/**
 * ACCEPTANCE: AN AWS PROFILE SET UP BY THE REAL AWS CLI (Tynn #1462). On a test machine, with the product's own classes, the newest AWS CLI as
 * Genie installs it, and a home of its own. Nothing is signed in and no sign-in page is asked for: the way to the network is closed for `aws`.
 *
 *   1. on a machine without any profile the four names are written, and nothing else; again, and nothing is written;
 *   2. a profile that is there with other names stays byte for byte;
 *   3. cut off after the second name, trying again finishes it, and what stands around it stays;
 *   4. its sign-in takes the profile; one with a single name of the four it does not take (the control);
 *   5. files nobody can read are not guessed about, and not touched;
 *   6. why some names are refused: a piece of the word "plugins" is written to another place.
 *
 * Usage (on the test machine, from the repo): GENIE_TEST_MACHINE=1 npx tsx scripts/acceptance-aws-profile.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AwsSetUp, BedrockPlace } from '../src/core/cloud-accounts.js';
import { AwsProfiles, awsProfileNote } from '../src/main/aws-profile.js';
import { CloudPrograms } from '../src/main/cloud-programs.js';
import { cloudProgramStarter, type CloudProgram } from '../src/main/cloud-sign-in.js';
import { httpFetchOver, nodePhpVersionsFs } from '../src/main/php-versions.js';
import { readAuthenticode } from '../src/main/tailscale-cli.js';
import { execFileRunner } from '../src/main/toolchain-runner.js';
import { unzip } from '../src/main/unzip.js';

if (process.env['GENIE_TEST_MACHINE'] !== '1') { console.error('refusing: this installs a program; test machines only (GENIE_TEST_MACHINE=1)'); process.exit(2); }
const results: boolean[] = [];
const check = (ok: boolean, label: string, detail = ''): void => { results.push(ok); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  :: ${detail.replace(/\s+/g, ' ').slice(0, 400)}` : ''}`); };
const CHECKS = 15;
const NAMES: AwsSetUp = { startUrl: 'https://example.awsapps.com/start', startRegion: 'us-east-1', accountId: '123456789012', role: 'ExampleRole' };
const LINES = ['sso_region = us-east-1', 'sso_account_id = 123456789012', 'sso_role_name = ExampleRole', 'sso_start_url = https://example.awsapps.com/start'];
const at = (profile: string): BedrockPlace => ({ kind: 'bedrock', profile, region: 'us-west-2' });

async function main(): Promise<void> {
    const base = mkdtempSync(join(tmpdir(), 'genie-aws-profile-')), root = join(base, 'cloud'), home = join(base, 'home'), config = join(home, '.aws', 'config');
    for (const dir of [root, home]) mkdirSync(dir, { recursive: true });
    const live = httpFetchOver(fetch);
    const programs = new CloudPrograms({
        platform: process.platform, arch: process.arch, root, systemRoot: process.env['SystemRoot'] ?? 'C:/Windows', localAppData: process.env['LOCALAPPDATA'], fs: nodePhpVersionsFs(),
        run: (binary, args, options) => execFileRunner(binary, args, { timeoutMs: options?.timeoutMs ?? 30 * 60_000, ...(options?.env ? { env: options.env } : {}) }),
        fetchBytes: live.bytes, fetchText: live.text, unzip, signature: readAuthenticode, progress: () => {},
    });
    const done = await programs.install('aws-cli', true);
    check(done.kind === 'installed', 'the AWS CLI is installed as Genie installs it', done.kind === 'installed' ? String(done.version) : JSON.stringify(done));
    const real = cloudProgramStarter((binary) => programs.own(binary));
    const parent = { ...process.env, HOME: home, USERPROFILE: home, HTTPS_PROXY: 'http://127.0.0.1:9', ...(process.platform === 'win32' ? {} : { https_proxy: 'http://127.0.0.1:9' }) };
    const note = awsProfileNote(join(base, 'begun.json'));
    const profiles = (run: CloudProgram = real) => new AwsProfiles({ run, parent, note });
    const read = () => (existsSync(config) ? readFileSync(config, 'utf8') : ''), plain = () => read().replace(/\r/g, '');
    const set = async (it: AwsProfiles, profile: string): Promise<string> => {
        const from = Date.now();
        const said = await it.setUp(at(profile), NAMES, new AbortController().signal).catch((e: Error & { code?: string }) => `${e.code ?? 'refused'}: ${e.message}`);
        console.log(`    ${profile}: ${Date.now() - from} ms`);
        return said;
    };
    /** Asked by itself, as a person would, in that home. */
    const aws = (...args: string[]) => {
        const env = Object.fromEntries(Object.entries(parent).filter((e): e is [string, string] => e[1] !== undefined && !/^AWS_/i.test(e[0])));
        return real('aws', args, { env: { ...env, AWS_CLI_AUTO_PROMPT: 'off', AWS_MAX_ATTEMPTS: '1' } }).ended;
    };

    console.log('a machine without any profile');
    const first = await set(profiles(), 'example-work');
    check(first === 'written' && plain().trim() === ['[profile example-work]', ...LINES].join('\n'), 'the four names are written, and nothing else', `${first} ${read()}`);
    const once = read(), again = await set(profiles(), 'example-work');
    check(again === 'there' && read() === once, 'again: it is there, and nothing is written', again);
    const spaced = await set(profiles(), 'example two'), known = await set(profiles(), 'example two');
    check(spaced === 'written' && known === 'there' && plain().startsWith(once.replace(/\r/g, '').trimEnd()), 'a name with a space in it too', `${spaced}, ${known}`);

    console.log('a profile that is there');
    writeFileSync(config, '# made up by hand\n[profile example-hand]\nsso_region = us-east-1\noutput = json   \n\n[default]\nregion=us-east-2\n');
    const hand = read(), taken = await set(profiles(), 'example-hand');
    check(taken.startsWith('profile-taken') && read() === hand, 'it is refused, and the file is the same byte for byte', taken);

    console.log('cut off after the second name');
    let sets = 0;
    const cut: CloudProgram = (binary, args, options) => (args[1] === 'set' && ++sets > 2 ? { ended: Promise.resolve({ exitCode: 1, stderr: 'cut' }), write: () => {}, stop: async () => {} } : real(binary, args, options));
    const half = await set(profiles(cut), 'example-half');
    check(half.startsWith('refused') && plain().includes(`[profile example-half]\n${LINES[0]}\n${LINES[1]}`) && !plain().includes(LINES[2]!), 'two of the four are there', `${half} ${read()}`);
    const whole = await set(profiles(), 'example-half');
    check(whole === 'written' && plain().includes(['[profile example-half]', ...LINES].join('\n')), 'trying again finishes it', `${whole} ${read()}`);
    check(plain().startsWith(hand.trimEnd()), 'what was there before it stands as it stood');

    console.log('its sign-in');
    const takes = await aws('sso', 'login', '--profile', 'example-half', '--no-browser', '--use-device-code');
    check(takes.exitCode !== 0 && /connect|proxy|endpoint/i.test(takes.stderr) && !/Missing the following|could not be found/i.test(takes.stderr), 'it takes the profile, and stops only at the closed network', takes.stderr);
    const lacks = await aws('sso', 'login', '--profile', 'example-hand', '--no-browser', '--use-device-code');
    check(/Missing the following required SSO configuration/i.test(lacks.stderr), 'control: one with a single name it does not take', lacks.stderr);

    console.log('files that cannot be read');
    const good = read();
    writeFileSync(config, '[profile example-work\nsso_region');
    const broken = read(), refused = await set(profiles(), 'example-new');
    check(/could not read/.test(refused) && read() === broken, 'nothing is guessed, and nothing is written', refused);
    writeFileSync(config, good);

    console.log('names that are refused');
    const before = read(), piece = await set(profiles(), 'plug'), usual = await set(profiles(), 'default');
    check(/another profile name/.test(piece) && /another profile name/.test(usual) && read() === before, 'plug and default, before anything is asked or written', `${piece} ${usual}`);
    const raw = await aws('configure', 'set', 'sso_region', 'us-east-1', '--profile', 'plug');
    check(raw.exitCode === 0 && /^\[plug\]/m.test(plain()) && !plain().includes('[profile plug]'), 'the AWS CLI itself writes that one to another place', plain().split('\n').filter((l) => l.startsWith('[')).join(' '));
    const stranger = await set(profiles(() => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); }), 'example-none');
    check(stranger.startsWith('missing'), 'without the program: said, so that its install is offered', stranger);
    check(!/example-new|example-none/.test(read()), 'and nothing was begun for the ones that were refused');

    rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    console.log(`${results.filter(Boolean).length} of ${results.length} passed`);
    process.exit(results.length === CHECKS && results.every(Boolean) ? 0 : 1);
}
main().catch((error: unknown) => { console.error('FAIL  it broke:', error); process.exit(1); });
