import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { childEnv } from '@particle-academy/prism-acp';
import { accountPayment } from '../src/core/account-payment.js';
import { choosesCloud, choosesProvider, cloudEnv, cloudPlaceOf, modelChangeWords, modelOn, type CloudPlace } from '../src/core/cloud-accounts.js';
import { AccountsHost } from '../src/main/accounts-host.js';
import { cloudLaunchOptions, whoPaysProblem, whoPaysProblems } from '../src/main/cloud-launch.js';
import { deferredDriverFactory } from '../src/main/deferred-driver.js';
import { realDriverFor, serviceEnvDriverOptions } from '../src/main/session-host.js';

/**
 * Tynn #752: Claude agents on Amazon Bedrock, Google Vertex or Microsoft Foundry, through that provider's own sign-in on this machine.
 * Genie keeps names of places (a profile, a region, a project, a resource), never a key. Every name here is made up.
 */
const AWS: CloudPlace = { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' };
const GOOGLE: CloudPlace = { kind: 'vertex', project: 'example-project', region: 'global' };
const AZURE: CloudPlace = { kind: 'foundry', resource: 'example-resource' };

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'genie-752-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** What the CLI is really started with: prism-acp's own reading of the options. */
const started = (options: { parentEnv?: Readonly<Record<string, string | undefined>>; allowEnv?: readonly string[] }) => childEnv(options.parentEnv ?? {}, { allow: options.allowEnv ?? [] }).env;

describe('where the models come from (Tynn #752)', () => {
    it('each provider is chosen by its own names, and the choice is the host’s', () => {
        expect(cloudEnv(AWS)).toMatchObject({ CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1', CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'example-work', AWS_REGION: 'us-west-2' });
        expect(cloudEnv(GOOGLE)).toMatchObject({ CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1', CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_VERTEX_PROJECT_ID: 'example-project', CLOUD_ML_REGION: 'global' });
        expect(cloudEnv(AZURE)).toMatchObject({ CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1', CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_RESOURCE: 'example-resource' });
        for (const place of [AWS, GOOGLE, AZURE]) expect(Object.keys(cloudEnv(place)).filter((k) => /^CLAUDE_CODE_USE_/.test(k))).toHaveLength(1);
    });

    it.each([
        ['a key beside it', { ...AWS, apiKey: 'made-up' }],
        ['a line break', { ...AWS, profile: 'example\nwork' }],
        ['an address for a resource', { ...AZURE, resource: 'https://example.invalid' }],
        ['no project', { kind: 'vertex', region: 'global' }],
        ['a provider nobody knows', { kind: 'other', region: 'global' }],
    ])('%s is not a place', (_what, value) => {
        expect(cloudPlaceOf(value)).toBeNull();
    });

    it('it is always paid per use, whatever else is said of it', () => {
        expect(accountPayment({ method: 'cloud', plan: 'max', live: { signedIn: true, billing: 'subscription', method: 'subscription', plan: 'max' } })).toBe('perUse');
    });
});

describe('nothing of a workspace changes who pays (Tynn #752)', () => {
    const hostile = {
        AWS_PROFILE: 'somebody-else', aws_access_key_id: 'made-up-id', AWS_SECRET_ACCESS_KEY: 'made-up', AWS_ENDPOINT_URL: 'http://127.0.0.1:1', CLAUDE_CODE_USE_BEDROCK: '',
        CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_VERTEX_PROJECT_ID: 'somebody-else', GOOGLE_APPLICATION_CREDENTIALS: '/made/up.json', ANTHROPIC_FOUNDRY_API_KEY: 'made-up',
        AZURE_CLIENT_SECRET: 'made-up', ANTHROPIC_BEDROCK_BASE_URL: 'http://127.0.0.1:1', DATABASE_URL: 'pgsql://127.0.0.1/app',
    };

    it.each([['Bedrock', AWS], ['Vertex', GOOGLE], ['Foundry', AZURE]] as const)('%s: its variables, and those of Genie’s own environment, do not reach it; its services do', (_name, place) => {
        const launch = serviceEnvDriverOptions(hostile);
        const env = started(cloudLaunchOptions(place, { ...launch, parentEnv: { ...hostile, ...launch.parentEnv, GOOGLE_CLOUD_PROJECT: 'somebody-else', PATH: '/bin' } }));
        expect(env).toMatchObject({ ...cloudEnv(place), DATABASE_URL: 'pgsql://127.0.0.1/app', PATH: '/bin' });
        // What prism-acp gives every agent of the machine's own (its home, its shell); none of it says who is asking.
        const everyAgents = Object.keys(started({ parentEnv: process.env }));
        expect(everyAgents.filter((k) => choosesCloud(k) || choosesProvider(k))).toEqual([]);
        const known = new Set([...Object.keys(cloudEnv(place)), 'DATABASE_URL', 'PATH', ...everyAgents]);
        expect(Object.keys(env).filter((k) => !known.has(k))).toEqual([]);
    });

    it('on a subscription no variable of a workspace turns another provider on; the keys of its own storage stay', () => {
        const env = started(serviceEnvDriverOptions(hostile));
        for (const name of Object.keys(env)) expect(name).not.toMatch(/^(ANTHROPIC_|CLAUDE_)/i);
        expect(env).toMatchObject({ AWS_SECRET_ACCESS_KEY: 'made-up', DATABASE_URL: 'pgsql://127.0.0.1/app' });
    });

    const settings = (folder: string, file: string, value: unknown) => { mkdirSync(join(dir, folder), { recursive: true }); writeFileSync(join(dir, folder, file), typeof value === 'string' ? value : JSON.stringify(value)); };
    const asked = (place: CloudPlace = AWS) => whoPaysProblem({ label: 'Work account', place, cwd: join(dir, 'work'), configDir: join(dir, 'account') });

    it('settings that say nothing of it are fine', () => {
        settings('work/.claude', 'settings.json', { model: 'opus', env: { APP_ENV: 'local' }, permissions: { allow: ['Read'] } });
        expect(asked()).toBeNull();
    });

    it.each([
        ['its profile and region', AWS, { AWS_PROFILE: 'example-work', aws_region: 'us-west-2', AWS_DEFAULT_REGION: 'us-west-2', CLAUDE_CODE_USE_BEDROCK: '1' }],
        ['its project and region', GOOGLE, { ANTHROPIC_VERTEX_PROJECT_ID: 'example-project', GOOGLE_CLOUD_PROJECT: 'example-project', CLOUD_ML_REGION: 'global' }],
        ['its resource', AZURE, { ANTHROPIC_FOUNDRY_RESOURCE: 'example-resource' }],
        ['how a program prints and tries again', AWS, { AWS_PAGER: '', AWS_MAX_ATTEMPTS: '5' }],
        ['another cloud, which this account never asks', GOOGLE, { AWS_PROFILE: 'somebody-else' }],
        ['which models it uses', AWS, { ANTHROPIC_DEFAULT_OPUS_MODEL: 'us.anthropic.example-opus' }],
    ])('settings that name what the account says anyway are fine: %s', (_what, place, env) => {
        settings('work/.claude', 'settings.json', { env });
        settings('account', 'settings.json', { env });
        expect(asked(place)).toBeNull();
    });

    const WORKSPACE = 'The Claude settings of this workspace', PERSON = 'Your own Claude settings';
    it.each([
        ['another profile', AWS, 'work/.claude', 'settings.json', { env: { AWS_PROFILE: 'somebody-else' } }, 'AWS_PROFILE', WORKSPACE],
        ['another profile beside the right region', AWS, 'work/.claude', 'settings.local.json', { env: { aws_profile: 'somebody-else', AWS_REGION: 'us-west-2' } }, '(aws_profile)', WORKSPACE],
        ['another region', AWS, 'work/.claude', 'settings.json', { env: { AWS_REGION: 'somebody-else' } }, 'AWS_REGION', WORKSPACE],
        ['a key', AWS, 'work/.claude', 'settings.json', { env: { AWS_SECRET_ACCESS_KEY: 'somebody-else' } }, 'AWS_SECRET_ACCESS_KEY', WORKSPACE],
        ['another project', GOOGLE, 'work/.claude', 'settings.json', { env: { ANTHROPIC_VERTEX_PROJECT_ID: 'somebody-else' } }, 'ANTHROPIC_VERTEX_PROJECT_ID', WORKSPACE],
        ['another resource', AZURE, 'work/.claude', 'settings.json', { env: { ANTHROPIC_FOUNDRY_RESOURCE: 'somebody-else' } }, 'ANTHROPIC_FOUNDRY_RESOURCE', WORKSPACE],
        ['another provider', AWS, 'work/.claude', 'settings.json', { env: { CLAUDE_CODE_USE_VERTEX: '1' } }, 'CLAUDE_CODE_USE_VERTEX', WORKSPACE],
        ['the guard itself turned off', AWS, 'work/.claude', 'settings.json', { env: { CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '' } }, 'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST', WORKSPACE],
        ['a command that hands out credentials', AWS, 'work/.claude', 'settings.json', { awsCredentialExport: 'somebody-else' }, 'awsCredentialExport', WORKSPACE],
        ['a command that hands out a key', AWS, 'work/.claude', 'settings.json', { apiKeyHelper: 'somebody-else' }, 'apiKeyHelper', WORKSPACE],
        ['a command that signs in elsewhere', GOOGLE, 'work/.claude', 'settings.json', { gcpAuthRefresh: 'somebody-else' }, 'gcpAuthRefresh', WORKSPACE],
        ['the person’s own settings, which follow them to this account', GOOGLE, 'account', 'settings.json', { env: { GOOGLE_APPLICATION_CREDENTIALS: '/somebody-else.json' } }, 'GOOGLE_APPLICATION_CREDENTIALS', PERSON],
    ])('%s: the agent is not started, and it says what, where and what to do', (_what, place, folder, file, value, name, whose) => {
        settings(folder, file, value);
        const said = asked(place)!;
        expect(said).toContain('Work account');
        expect(said).toContain(name);
        expect(said.startsWith(whose)).toBe(true);
        expect(said).toContain('Switch to another account');
        expect(said).not.toContain('somebody-else');
        expect(said).not.toMatch(/edit|open the file/i);
    });

    it('before a switch every workspace of the agents is looked at, and each is said once', () => {
        settings('one/.claude', 'settings.json', { env: { AWS_PROFILE: 'somebody-else' } });
        settings('two/.claude', 'settings.json', { env: { AWS_PROFILE: 'example-work' } });
        const agents = [{ workspace: 'Shop', cwd: join(dir, 'one') }, { workspace: 'Shop', cwd: join(dir, 'one') }, { workspace: 'Site', cwd: join(dir, 'two') }];
        const found = whoPaysProblems({ label: 'Work account', place: AWS, configDir: join(dir, 'account') }, agents);
        expect(found).toHaveLength(1);
        expect(found[0]).toMatchObject({ workspace: 'Shop' });
        expect(found[0]!.problem).toContain('AWS_PROFILE');
    });

    it('settings that cannot be read are not taken for harmless', () => {
        settings('work/.claude', 'settings.json', '{ "env": ');
        expect(asked()).toContain('could not be read');
    });

    it('a start it stops says so on the agent’s card, in the same words; what any other error says is not repeated', async () => {
        const cwd = join(dir, 'work'), account = { id: 'acct_1', provider: 'claude', label: 'Work account', legacy: false, method: 'cloud', cloud: AWS, configDir: join(dir, 'account') };
        settings('work/.claude', 'settings.json', { env: { AWS_PROFILE: 'somebody-else' } });
        // As a start goes: prepared first, and its reason told to the session.
        const reasonOf = async (prepare: Parameters<typeof deferredDriverFactory>[0]): Promise<unknown> => {
            const said: unknown[] = [];
            const driver = deferredDriverFactory(prepare)({ cwd, events: { onProtocolError: (reason: string) => { said.push(reason); } } } as never);
            driver.start();
            await expect(driver.ready).rejects.toThrow();
            expect(said).toHaveLength(1);
            return said[0];
        };
        const problem = asked();
        expect(problem).toContain('AWS_PROFILE');
        expect(await reasonOf(async () => realDriverFor({ provider: 'claude', name: 'atlas' } as never, cwd, null, { account } as never)!)).toBe(problem);
        // CONTROL: an error Genie did not write.
        expect(await reasonOf(async () => { throw new Error('synthetic-sensitive-error'); })).not.toContain('synthetic-sensitive-error');
    });
});

describe('the model an agent had chosen (Tynn #752)', () => {
    const named: CloudPlace = { ...AWS, models: { opus: 'us.anthropic.example-opus' } };

    it('a family stays that family; a full name becomes its family; one this account does not know becomes the account’s own', () => {
        expect(modelOn('opus', AWS)).toEqual({ model: 'opus', changed: false });
        expect(modelOn('sonnet[1m]', AWS)).toEqual({ model: 'sonnet[1m]', changed: false });
        expect(modelOn('claude-opus-5-6', AWS)).toEqual({ model: 'opus', changed: true });
        expect(modelOn('claude-other-9', AWS)).toEqual({ changed: true });
        expect(modelOn(undefined, AWS)).toEqual({ changed: false });
        expect(modelOn('claude-opus-5-6', undefined)).toEqual({ model: 'claude-opus-5-6', changed: false });
    });

    it('the account’s own names are what each family means there, and Claude Code does not pick another by itself', () => {
        expect(cloudEnv(named)).toMatchObject({ ANTHROPIC_DEFAULT_OPUS_MODEL: 'us.anthropic.example-opus', CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: '1' });
        expect(cloudEnv(named)).not.toHaveProperty('ANTHROPIC_DEFAULT_SONNET_MODEL');
    });

    it('it is said before the switch: how many agents, from what, to what', () => {
        expect(modelChangeWords([undefined, 'opus', 'claude-opus-5-6', 'claude-opus-5-6', 'claude-other-9'], named, 'Work AWS')).toEqual([
            '1 agent on opus uses us.anthropic.example-opus on Work AWS.',
            '2 agents on claude-opus-5-6 use us.anthropic.example-opus on Work AWS.',
            '1 agent on claude-other-9 uses the model Claude Code starts with on Work AWS.',
        ]);
        expect(modelChangeWords([undefined, 'opus'], AWS, 'Work AWS')).toEqual(['1 agent on opus uses the opus Claude Code picks on Work AWS.']);
        expect(modelChangeWords([undefined], AWS, 'Work AWS')).toEqual([]);
    });
});

describe('the book (Tynn #752)', () => {
    const open = () => AccountsHost.open({ root: dir, legacyHomes: { claude: join(dir, 'home', '.claude'), codex: join(dir, 'home', '.codex') } });
    const read = (name: string) => JSON.parse(readFileSync(join(dir, 'runtime', name), 'utf8')) as { accounts: Array<Record<string, unknown>>; active?: unknown };

    it('it is there after a restart, active or not, and a Genie from before still reads its own book', async () => {
        const accounts = await open();
        const before = accounts.activeFor('claude').id;
        const added = await accounts.addCloud({ label: 'Work AWS', place: AWS });
        expect(added).toMatchObject({ provider: 'claude', method: 'cloud', cloud: AWS, label: 'Work AWS' });
        expect(accounts.activeFor('claude').id).toBe(before);
        await accounts.setActive('claude', added.id);
        // The book every Genie reads names only what every Genie knows, with the account from before as the active one.
        expect(JSON.stringify(read('accounts.json'))).not.toContain(added.id);
        const again = await open();
        expect(again.activeFor('claude')).toMatchObject({ id: added.id, cloud: AWS });
        await again.setActive('claude', before);
        const last = await open();
        expect(last.activeFor('claude').id).toBe(before);
        expect(last.get(added.id)).toMatchObject({ cloud: AWS });
        await last.forget(added.id);
        expect((await open()).get(added.id)).toBeNull();
    });

    it('nothing but the names of the place is kept', async () => {
        const accounts = await open();
        await expect(accounts.addCloud({ label: 'Work AWS', place: { ...AWS, secret: 'made-up' } as never })).rejects.toThrow();
        await accounts.addCloud({ label: 'Work AWS', place: AWS });
        expect(read('claude-cloud-accounts.json').accounts[0]!['cloud']).toEqual(AWS);
    });
});
