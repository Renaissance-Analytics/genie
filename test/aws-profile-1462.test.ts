import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { accountsActionOf } from '../src/core/account-settings.js';
import { awsSetUpOf, cloudFieldFits, profileSetUpRefusal, type AwsSetUp, type CloudPlace } from '../src/core/cloud-accounts.js';
import { AwsProfiles, awsProfileNote } from '../src/main/aws-profile.js';
import { cloudProgramStarter, signInPageOf, type CloudProgram } from '../src/main/cloud-sign-in.js';

/**
 * Tynn #1462: the AWS profile a Bedrock account needs, set up by Amazon's own program from four names. The stand-in below does what
 * `aws configure list-profiles`, `get` and `set` of AWS CLI 2.44.8 do (its source: get answers 1 and prints nothing for a name that is not
 * there, set makes the profile when it is not). Every name is made up.
 */
type Bedrock = Extract<CloudPlace, { kind: 'bedrock' }>;
const PLACE: Bedrock = { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' };
const NAMES: AwsSetUp = { startUrl: 'https://example.awsapps.com/start', startRegion: 'us-east-1', accountId: '123456789012', role: 'ExampleRole' };
const WRITTEN = { sso_region: 'us-east-1', sso_account_id: '123456789012', sso_role_name: 'ExampleRole', sso_start_url: 'https://example.awsapps.com/start' };

/** `before(args, nth)` runs before the nth call: what else happens on the machine meanwhile. It may answer the call itself. */
function machine(profiles: Record<string, Record<string, string>> = {}, before: (args: readonly string[], nth: number) => { exitCode: number; stderr?: string } | 'missing' | 'hangs' | void = () => {}) {
    const has = new Map(Object.entries(profiles).map(([name, values]) => [name, { ...values }]));
    const calls: Array<{ binary: string; args: readonly string[]; env: Readonly<Record<string, string>> }> = [];
    let stopped = 0, note: string | null = null;
    const run: CloudProgram = (binary, args, { env, onOut }) => {
        calls.push({ binary, args, env });
        const said = before(args, calls.length), stop = async () => { stopped += 1; };
        if (said === 'missing') { const ended = Promise.reject(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })); ended.catch(() => {}); return { ended, write: () => {}, stop }; }
        if (said === 'hangs') return { ended: new Promise(() => {}), write: () => {}, stop };
        const end = (exitCode: number, stderr = '') => ({ ended: Promise.resolve({ exitCode, stderr }), write: () => {}, stop });
        if (said) return end(said.exitCode, said.stderr);
        const at = args.indexOf('--profile'), profile = at < 0 ? 'default' : args[at + 1]!;
        if (args[1] === 'list-profiles') { for (const name of has.keys()) onOut?.(`${name}\r\n`); return end(0); }
        if (args[1] === 'get') {
            const there = has.get(profile);
            if (!there) return end(255, `The config profile (${profile}) could not be found`);
            const value = there[args[2]!];
            if (value === undefined) return end(1);
            onOut?.(`${value}\r\n`);
            return end(0);
        }
        has.set(profile, { ...has.get(profile), [args[2]!]: args[3]! });
        return end(0);
    };
    const profiles1462 = (parent: Record<string, string | undefined> = { PATH: '/bin' }) => new AwsProfiles({ run, parent, note: { read: () => note, write: (text) => { note = text; } }, ms: 50 });
    const sets = () => calls.filter((c) => c.args[1] === 'set');
    return { it: profiles1462(), again: profiles1462, has, calls, sets, stopped: () => stopped, note: () => note };
}
const go = () => new AbortController().signal;
const code = (p: Promise<unknown>) => p.then(() => 'done', (e: { code?: string }) => e.code ?? 'no code');

describe('the profile, written by Amazon’s own program (Tynn #1462)', () => {
    it('each name is one argument of its own, for that profile, and nothing else is written', async () => {
        const m = machine({ other: { region: 'eu-example-1' } });
        expect(await m.it.setUp(PLACE, NAMES, go())).toBe('written');
        expect(m.has.get('example-work')).toEqual(WRITTEN);
        expect(m.has.get('other')).toEqual({ region: 'eu-example-1' });
        expect(m.sets().map((c) => [c.binary, ...c.args])).toEqual(Object.entries(WRITTEN).map(([name, value]) => ['aws', 'configure', 'set', name, value, '--profile', 'example-work']));
    });
    it('nothing in Genie’s own environment leads it to another file or profile, or lets it ask', async () => {
        const m = machine(), it = m.again({ PATH: '/bin', AWS_CONFIG_FILE: '/made/up', AWS_PROFILE: 'made-up' });
        await it.setUp(PLACE, NAMES, go());
        for (const { env } of m.calls) {
            expect(env).toMatchObject({ PATH: '/bin', AWS_CLI_AUTO_PROMPT: 'off' });
            for (const name of ['AWS_CONFIG_FILE', 'AWS_PROFILE']) expect(env).not.toHaveProperty(name);
        }
    });
    it('one that is there with the same names is used, and not touched', async () => {
        const m = machine({ 'example-work': { ...WRITTEN, output: 'json' } });
        expect(await m.it.setUp(PLACE, NAMES, go())).toBe('there');
        expect(m.sets()).toEqual([]);
    });
    it.each([
        ['another role', { ...WRITTEN, sso_role_name: 'OtherRole' }],
        ['half of the same names, by somebody else', { sso_region: 'us-east-1', sso_account_id: '123456789012' }],
        ['none of them: it may hold keys', {}],
        ['a sign-in that is shared between profiles', { ...WRITTEN, sso_session: 'example' }],
    ])('one that is there with %s is never changed, and what to do is said', async (_what, values) => {
        const m = machine({ 'example-work': values });
        const refused = await m.it.setUp(PLACE, NAMES, go()).catch((e: Error & { code?: string }) => e) as Error & { code?: string };
        expect(refused.code).toBe('profile-taken');
        expect(refused.message).toMatch(/already has an AWS profile named example-work.*does not change it.*as it is.*another profile name/);
        expect(refused.message).not.toMatch(/OtherRole|123456789012/);
        expect([m.sets(), m.has.get('example-work')]).toEqual([[], values]);
    });
    it('one that somebody makes between the look and the writing is not changed either', async () => {
        let looks = 0;
        const m = machine({}, (args) => { if (args[1] === 'list-profiles' && ++looks === 2) m.has.set('example-work', { sso_role_name: 'OtherRole' }); });
        expect(await code(m.it.setUp(PLACE, NAMES, go()))).toBe('profile-taken');
        expect(m.sets()).toEqual([]);
        expect(m.has.get('example-work')).toEqual({ sso_role_name: 'OtherRole' });
    });
});

describe('cut off half-way (Tynn #1462)', () => {
    const cutAfterTwo = () => { let sets = 0; return machine({}, (args) => (args[1] === 'set' && ++sets === 3 ? { exitCode: 255, stderr: 'made-up words' } : undefined)); };
    it('after the second name: trying again finishes it, after a restart of Genie too', async () => {
        const m = cutAfterTwo();
        await expect(m.it.setUp(PLACE, NAMES, go())).rejects.toThrow(/did not set up.*Try again/);
        expect(Object.keys(m.has.get('example-work')!)).toHaveLength(2);
        expect(await m.again().setUp(PLACE, NAMES, go())).toBe('written');
        expect(m.has.get('example-work')).toEqual(WRITTEN);
    });
    it('a name that was typed wrong is put right until a sign-in with it has worked, and never after', async () => {
        const m = machine();
        await m.it.setUp(PLACE, { ...NAMES, role: 'ExampelRole' }, go());
        expect(await m.again().setUp(PLACE, NAMES, go())).toBe('written');
        expect(m.has.get('example-work')).toEqual(WRITTEN);
        m.it.worked('example-work');
        expect(await code(m.again().setUp(PLACE, { ...NAMES, role: 'OtherRole' }, go()))).toBe('profile-taken');
        expect(m.has.get('example-work')).toEqual(WRITTEN);
    });
    it('one that somebody changed meanwhile is theirs', async () => {
        const m = cutAfterTwo();
        await m.it.setUp(PLACE, NAMES, go()).catch(() => {});
        m.has.set('example-work', { ...m.has.get('example-work'), sso_account_id: '000000000000' });
        expect(await code(m.it.setUp(PLACE, NAMES, go()))).toBe('profile-taken');
        expect(m.sets()).toHaveLength(3);
    });
    it('Cancel lets the name that is being written end, for that program rewrites the person’s file, and writes no other', async () => {
        const stop = new AbortController();
        const m = machine({}, (args) => { if (args[1] === 'set') stop.abort(); });
        expect(await code(m.it.setUp(PLACE, NAMES, stop.signal))).toBe('cancelled');
        expect([m.sets().length, m.stopped()]).toEqual([1, 0]);
    });
    it('a writing that never ends is not killed; a look that never ends is', async () => {
        const writes = machine({}, (args) => (args[1] === 'set' ? 'hangs' : undefined));
        await expect(writes.it.setUp(PLACE, NAMES, go())).rejects.toThrow(/Try again/);
        expect(writes.stopped()).toBe(0);
        const looks = machine({}, () => 'hangs');
        await expect(looks.it.setUp(PLACE, NAMES, go())).rejects.toThrow(/Try again/);
        expect([looks.stopped(), looks.sets().length]).toEqual([1, 0]);
    });
    it('two at once take turns: the second finds what the first wrote', async () => {
        const m = machine();
        expect(await Promise.all([m.it.setUp(PLACE, NAMES, go()), m.it.setUp(PLACE, NAMES, go())])).toEqual(['written', 'there']);
        expect(m.sets()).toHaveLength(4);
    });
});

describe('when it cannot be looked at (Tynn #1462)', () => {
    it('the program is not there: said as for a sign-in, so its install is offered', async () => {
        const m = machine({}, () => 'missing');
        expect(await code(m.it.setUp(PLACE, NAMES, go()))).toBe('missing');
    });
    it.each([['the list', 'list-profiles'], ['a name in it', 'get']])('%s cannot be read: nothing is guessed, and nothing is written', async (_what, asked) => {
        const m = machine({ 'example-work': {} }, (args) => (args[1] === asked ? { exitCode: 255, stderr: 'Unable to parse config file: /made/up' } : undefined));
        await expect(m.it.setUp(PLACE, NAMES, go())).rejects.toThrow(/could not read/);
        expect(m.sets()).toEqual([]);
    });
});

describe('what may be typed (Tynn #1462)', () => {
    it('four names and nothing else; the address is https', () => {
        expect(awsSetUpOf(NAMES)).toEqual(NAMES);
        for (const startUrl of ['https://example.awsapps.com/start/#', 'https://example.awsapps.com/start#/', 'https://ssoins-0000000000000000.portal.us-east-1.app.aws', 'https://identitycenter.amazonaws.com/ssoins-0000000000000000', 'https://aws.example.invalid']) expect(awsSetUpOf({ ...NAMES, startUrl })).not.toBeNull();
        for (const bad of [{ ...NAMES, secret: 'made-up' }, { ...NAMES, role: undefined }, null, [], 'x']) expect(awsSetUpOf(bad)).toBeNull();
    });
    it.each([
        ['startUrl', ['http://example.awsapps.com/start', 'example.awsapps.com/start', '-https://example.awsapps.com', 'https://', 'https://-x/', 'https://a:b@example.awsapps.com/', 'https://example.awsapps.com/start x', 'file:///made/up', 'https://example.awsapps.com/"&calc']],
        ['startRegion', ['-us-east-1', 'US East', 'us-east-1\nx']],
        ['accountId', ['12345678901', '1234567890123', '-23456789012', '12345678901a']],
        ['role', ['-ExampleRole', 'Example Role', 'Example\tRole', 'Example/Role', '']],
    ])('%s: nothing that begins like an option, and no control character', (field, values) => {
        for (const value of [...values, `${NAMES[field as keyof AwsSetUp]}\n`, `${NAMES[field as keyof AwsSetUp]}\u0000`]) {
            expect(cloudFieldFits(field, value), JSON.stringify(value)).toBe(false);
            expect(awsSetUpOf({ ...NAMES, [field]: value }), JSON.stringify(value)).toBeNull();
        }
    });
    it('a name that program keeps for itself, or that every program on the machine goes by, is not set up', async () => {
        // It takes every piece of the word "plugins" for a section of its own (PREDEFINED_SECTION_NAMES is one word there).
        for (const profile of ['default', 'plugins', 'plug', 'in', 's']) {
            expect(profileSetUpRefusal(profile), profile).toMatch(/another/);
            const m = machine();
            await expect(m.it.setUp({ ...PLACE, profile }, NAMES, go())).rejects.toThrow(/another/);
            expect(m.calls).toEqual([]);
        }
        expect(profileSetUpRefusal('example-work')).toBeNull();
    });
    it('the actions carry them whole or are none', () => {
        const add = { kind: 'add-cloud', label: 'Work account', place: PLACE, setUp: NAMES };
        expect(accountsActionOf(add)).toEqual(add);
        expect(accountsActionOf({ ...add, setUp: { ...NAMES, startUrl: 'http://example.awsapps.com/start' } })).toBeNull();
        expect(accountsActionOf({ ...add, place: { kind: 'vertex', project: 'example-project', region: 'global' } })).toBeNull();
        const set = { kind: 'set-up-profile', key: 'cloud:Work account', setUp: NAMES };
        expect(accountsActionOf({ ...set, extra: 1 })).toEqual(set);
        for (const bad of [{ key: '' }, { setUp: undefined }, { setUp: { ...NAMES, role: '--debug' } }]) expect(accountsActionOf({ ...set, ...bad })).toBeNull();
    });
});

describe('the real start of that program (Tynn #1462)', () => {
    const dirs: string[] = [];
    afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
    it('a name reaches it as it was typed, through no shell; what it says of an error is not taken for its answer', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'aws-profile-')), script = join(dir, 'aws.mjs'), out = vi.fn();
        dirs.push(dir);
        writeFileSync(script, "process.stderr.write('made-up warning'); process.stdout.write(JSON.stringify(process.argv.slice(2)));");
        const args = ['configure', 'set', 'sso_role_name', 'a$(b)`c`%PATH%&d', '--profile', 'example work'];
        const { exitCode, stderr } = await cloudProgramStarter(() => [process.execPath, script])('aws', args, { env: process.env as Record<string, string>, onOut: out }).ended;
        expect([exitCode, stderr]).toEqual([0, 'made-up warning']);
        expect(JSON.parse(out.mock.calls.map(([t]) => t as string).join(''))).toEqual(args);
    });
    it('what it began is kept in a file of Genie’s own, and none there is nothing begun', () => {
        const dir = mkdtempSync(join(tmpdir(), 'aws-profile-note-')), file = join(dir, 'new', 'begun.json');
        dirs.push(dir);
        expect(awsProfileNote(file).read()).toBeNull();
        for (const text of ['{"a":1}', '{}']) { awsProfileNote(file).write(text); expect(awsProfileNote(file).read()).toBe(text); }
    });
    it('a sign-in page on Amazon’s newer addresses is shown too, and nobody else’s there', () => {
        const says = (host: string) => `Then enter the code:\n\nABCD-EFGH\n\nhttps://${host}/?user_code=ABCD-EFGH\n`;
        expect(signInPageOf('bedrock', says('device.sso.us-west-2.api.aws'))).toEqual({ url: 'https://device.sso.us-west-2.api.aws/?user_code=ABCD-EFGH', code: 'ABCD-EFGH' });
        expect(signInPageOf('bedrock', says('made-up.execute-api.us-west-2.api.aws'))).toBeNull();
    });
});
