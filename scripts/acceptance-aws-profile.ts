/**
 * ACCEPTANCE: AN AWS PROFILE SET UP BY THE REAL AWS CLI (Tynn #1462). On a test machine, with the product's own classes, the newest AWS CLI as
 * Genie installs it, and a home of its own. Nothing is signed in and no sign-in page is asked for: the way to the network is closed for `aws`.
 *
 *   1. on a machine without any profile a sign-in that Amazon renews and the profile that names it are written, and nothing else; again, and
 *      nothing is written;
 *   2. a profile that is there with other names stays byte for byte, and so does a sign-in of the name Genie would give; one in the older form
 *      with the same names is used;
 *   3. cut off in the middle, trying again finishes it, and what stands around it stays;
 *   4. its sign-in takes the profile; one with a single name of those it needs it does not take (the control);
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
const CHECKS = 18;
const NAMES: AwsSetUp = { startUrl: 'https://example.awsapps.com/start', startRegion: 'us-east-1', accountId: '123456789012', role: 'ExampleRole' };
const SIGN_IN = ['sso_region = us-east-1', 'sso_registration_scopes = sso:account:access', 'sso_start_url = https://example.awsapps.com/start'];
/** What is written for a profile, in that order. */
const lines = (profile: string, session = `genie-${profile}`): string[] => [`[sso-session ${session}]`, ...SIGN_IN, `[profile ${profile}]`, `sso_session = ${session}`, 'sso_account_id = 123456789012', 'sso_role_name = ExampleRole'];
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
    const read = () => (existsSync(config) ? readFileSync(config, 'utf8') : ''), plain = () => read().replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '').join('\n');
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
    check(first === 'written' && plain() === lines('example-work').join('\n'), 'the profile and its sign-in are written, and nothing else', `${first} ${read()}`);
    const once = read(), stood = plain(), again = await set(profiles(), 'example-work');
    check(again === 'there' && read() === once, 'again: it is there, and nothing is written', again);
    const spaced = await set(profiles(), 'example two'), known = await set(profiles(), 'example two');
    check(spaced === 'written' && known === 'there' && plain().startsWith(stood) && plain().includes('[sso-session genie-example-two]') && plain().includes('sso_session = genie-example-two'), 'a name with a space in it too', `${spaced}, ${known} ${read()}`);

    console.log('a profile that is there');
    writeFileSync(config, '# made up by hand\n[profile example-hand]\nsso_region = us-east-1\noutput = json   \n\n[default]\nregion=us-east-2\n');
    const hand = read(), taken = await set(profiles(), 'example-hand');
    check(taken.startsWith('profile-taken') && read() === hand, 'it is refused, and the file is the same byte for byte', taken);
    writeFileSync(config, `${hand}\n[sso-session genie-example-mine]\nsso_region = eu-west-1\nsso_start_url = https://other.awsapps.com/start\n\n[profile example-older]\n${[SIGN_IN[0], SIGN_IN[2], ...lines('example-older').slice(-2)].join('\n')}\n`);
    const more = read(), named = await set(profiles(), 'example-mine');
    check(/AWS sign-in named genie-example-mine.*another profile name/.test(named) && read() === more, 'nor is a sign-in of the name Genie would give it', named);
    const older = await set(profiles(), 'example-older');
    check(older === 'there' && read() === more, 'one in the older form with the same names is used as it is', older);
    writeFileSync(config, hand);

    console.log('cut off in the middle');
    let sets = 0;
    const cut: CloudProgram = (binary, args, options) => (args[1] === 'set' && ++sets > 4 ? { ended: Promise.resolve({ exitCode: 1, stderr: 'cut' }), write: () => {}, stop: async () => {} } : real(binary, args, options));
    const half = await set(profiles(cut), 'example-half');
    check(half.startsWith('refused') && plain().endsWith(lines('example-half').slice(0, 6).join('\n')), 'the sign-in and the first name of the profile are there', `${half} ${read()}`);
    const whole = await set(profiles(), 'example-half');
    check(whole === 'written' && plain().endsWith(lines('example-half').join('\n')), 'trying again finishes it', `${whole} ${read()}`);
    check(read().replace(/\r/g, '').startsWith(hand.trimEnd()), 'what was there before it stands as it stood');

    console.log('its sign-in');
    const takes = await aws('sso', 'login', '--profile', 'example-half', '--no-browser', '--use-device-code');
    check(takes.exitCode !== 0 && /connect|proxy|endpoint/i.test(takes.stderr) && !/Missing the following|could not be found/i.test(takes.stderr), 'it takes the profile, and stops only at the closed network', takes.stderr);
    const lacks = await aws('sso', 'login', '--profile', 'example-hand', '--no-browser', '--use-device-code');
    check(/Missing the following required SSO configuration/i.test(lacks.stderr), 'control: one with a single name it does not take', lacks.stderr);
    const unknown = await aws('configure', 'get', 'sso_region', '--sso-sessions-made-up', 'x');
    check(unknown.exitCode !== 0 && /unknown options/i.test(unknown.stderr), 'an option it does not know is said in the words Genie goes by for one that is too old', `${unknown.exitCode} ${unknown.stderr}`);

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
