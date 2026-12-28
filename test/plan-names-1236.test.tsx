// @vitest-environment happy-dom
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ClaudeAccountStatus } from '@particle-academy/prism-acp';
import { parseClaudeAuthStatus } from '../src/core/account-identity.js';
import type { AccountIdentity, AccountRecord } from '../src/core/accounts.js';
import { accountsView } from '../src/core/accounts-view.js';
import { headroomLine } from '../src/core/headroom.js';
import { claudePlanName, planName } from '../src/core/plan-name.js';
import { AccountIdentityReader, readAccountIdentity } from '../src/main/account-identity.js';
import { AccountsHost } from '../src/main/accounts-host.js';
import { ClaudeAccountsLive } from '../src/main/claude-accounts-live.js';
import { claudePlanDisplay, withPlanDisplay } from '../src/main/claude-plan-display.js';
import type { ProviderHealthPorts } from '../src/main/provider-health.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';
import { RateLimitPills } from '../src/renderer/components/Dashboard.js';

/*
 * A PLAN HAS ONE NAME (Tynn #1236): Ultra for max_20x, Max for max_5x, whichever way the account was added; a raw value is never
 * shown, and a Max plan nobody could tell apart says so. Fixtures use no real person.
 */
const EMAIL = 'person@example.test';
const DIR = '/genie/accounts/claude/x';
const OWN = `account_${'3'.repeat(32)}`;
const record = (over: Partial<AccountRecord> = {}): AccountRecord => ({ id: OWN, provider: 'claude', label: 'Work', labelEdited: true, home: '/home/.claude', legacy: false,
    identity: { name: null, email: EMAIL, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: DIR, method: 'subscription', ...over });
const status = (over: Record<string, unknown> = {}): ClaudeAccountStatus => ({ signedIn: true, method: 'subscription', cliAuthMethod: 'claude.ai', billing: 'subscription', email: EMAIL,
    subscriptionType: 'max', requestedConfigDir: DIR, configDirectory: DIR, configDirectoryMatches: true, loginExpiresAt: null, withheld: [], ...over }) as unknown as ClaudeAccountStatus;
const profile = (planDisplayName: string | undefined, emailAddress = EMAIL) => JSON.stringify({ projects: {}, oauthAccount: { emailAddress, ...(planDisplayName ? { planDisplayName } : {}) } });

describe('one function names the plan', () => {
    it('a tier is named as Claude names it: max_20x is Ultra, max_5x is Max', () => {
        expect(claudePlanName({ subscriptionType: 'max', planTier: 'max_20x' })).toBe('Ultra');
        expect(claudePlanName({ subscriptionType: 'max', planTier: 'max_5x' })).toBe('Max');
    });
    it('the tier, asked now, is taken before the display name kept from earlier', () => {
        expect(claudePlanName({ subscriptionType: 'max', planTier: 'max_5x', planDisplayName: 'Ultra' })).toBe('Max');
    });
    it('without a tier the display name tells them apart', () => {
        expect(claudePlanName({ subscriptionType: 'max', planDisplayName: 'Ultra' })).toBe('Ultra');
        expect(claudePlanName({ subscriptionType: 'max', planTier: 'max_other', planDisplayName: 'Max' })).toBe('Max');
    });
    it('with neither, it says which two it can be, and guesses neither', () => {
        expect(claudePlanName({ subscriptionType: 'max' })).toBe('Max or Ultra');
        expect(claudePlanName({ subscriptionType: 'max', planTier: 'max_other' })).toBe('Max or Ultra');
        // A display name kept from another plan says nothing about this one.
        expect(claudePlanName({ subscriptionType: 'max', planDisplayName: 'Pro' })).toBe('Max or Ultra');
    });
    it('another plan is its own name, and no plan is none', () => {
        expect(['pro', 'team', 'enterprise'].map((subscriptionType) => claudePlanName({ subscriptionType, planDisplayName: 'Ultra' }))).toEqual(['Pro', 'Team', 'Enterprise']);
        expect([claudePlanName({ subscriptionType: null }), claudePlanName({})]).toEqual([null, null]);
    });
    it('a value recorded or sent by an older Genie is named, and a name stays as it is', () => {
        expect(['max 20x', 'max_20x', 'max 5x', 'max_5x', 'max', 'pro'].map(planName)).toEqual(['Ultra', 'Ultra', 'Max', 'Max', 'Max or Ultra', 'Pro']);
        expect(['Ultra', 'Max', 'Max or Ultra', 'Pro'].map(planName)).toEqual(['Ultra', 'Max', 'Max or Ultra', 'Pro']);
        expect([planName(null), planName('unknown'), planName(' ')]).toEqual([null, null, null]);
    });
    it('Codex plans are named too, and a value nobody knows is never shown raw', () => {
        expect(['plus', 'prolite', 'self_serve_business_usage_based', 'enterprise_cbp_usage_based', 'edu', 'some_new_plan'].map(planName)).toEqual(['Plus', 'Pro Lite', 'Business', 'Enterprise', 'Edu', 'Some New Plan']);
    });
});

describe('the display name, read from the account\'s own .claude.json and nothing else', () => {
    const reads: string[] = [];
    const ports = (files: Record<string, string>) => ({ home: '/home/p', read: async (file: string) => { reads.push(file); const f = files[file]; if (f === undefined) throw new Error('ENOENT'); return f; } });
    beforeEach(() => { reads.length = 0; });
    it('an added account\'s is in its folder; the default home\'s is in the home', async () => {
        const files = { [join(DIR, '.claude.json')]: profile('Ultra'), [join('/home/p', '.claude.json')]: profile('Max') };
        expect(await claudePlanDisplay(DIR, EMAIL, ports(files))).toBe('Ultra');
        expect(await claudePlanDisplay(null, EMAIL, ports(files))).toBe('Max');
        expect(reads).toEqual([join(DIR, '.claude.json'), join('/home/p', '.claude.json')]);
    });
    it('one that names another person is not this account\'s', async () => {
        expect(await claudePlanDisplay(DIR, EMAIL, ports({ [join(DIR, '.claude.json')]: profile('Ultra', 'other@example.test') }))).toBeNull();
        expect(await claudePlanDisplay(DIR, 'PERSON@example.test', ports({ [join(DIR, '.claude.json')]: profile('Ultra') }))).toBe('Ultra');
    });
    it('no file, a broken one, or no name in it says nothing', async () => {
        const at = join(DIR, '.claude.json');
        for (const files of [{}, { [at]: '{"oauthAccount":' }, { [at]: '[]' }, { [at]: profile(undefined) }, { [at]: '{"oauthAccount":{"emailAddress":7,"planDisplayName":{}}}' }]) expect(await claudePlanDisplay(DIR, EMAIL, ports(files as Record<string, string>))).toBeNull();
    });
    it('is read only for a Max plan whose tier the CLI did not give', async () => {
        const files = { [join(DIR, '.claude.json')]: profile('Ultra') };
        expect(await withPlanDisplay(status(), DIR, ports(files))).toMatchObject({ subscriptionType: 'max', planDisplayName: 'Ultra' });
        expect(reads).toHaveLength(1);
        await withPlanDisplay(status({ subscriptionType: 'pro' }), DIR, ports(files));
        await withPlanDisplay(status({ planTier: 'max_20x' }), DIR, ports(files));
        await withPlanDisplay(status({ signedIn: false, email: undefined }), DIR, ports(files));
        expect(reads).toHaveLength(1);
    });
    it('the file on disk is read and left as it was', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-plan-1236-'));
        try {
            await mkdir(join(dir, 'acct'));
            await writeFile(join(dir, 'acct', '.claude.json'), profile('Ultra'));
            expect(await claudePlanDisplay(join(dir, 'acct'), EMAIL, { home: dir })).toBe('Ultra');
            expect(await readFile(join(dir, 'acct', '.claude.json'), 'utf8')).toBe(profile('Ultra'));
        } finally { await rm(dir, { recursive: true, force: true }); }
    });
});

describe('an account corrects itself at the next check, with no new sign-in', () => {
    const check = async (account: AccountRecord, said: ClaudeAccountStatus, dir: string | null = null) => {
        const recorded: Array<[string, AccountIdentity]> = [];
        const live = new ClaudeAccountsLive({ accounts: () => [account], describe: async () => said, defaultDir: () => dir, changed: () => {}, recordIdentity: async (id, identity) => { recorded.push([id, identity]); } });
        await live.refresh();
        return { recorded, plan: live.view()[account.id]?.plan ?? null };
    };
    it('an added account recorded as "max" becomes Ultra', async () => {
        const r = await check(record({ identity: { name: null, email: EMAIL, plan: 'max' } }), status({ planDisplayName: 'Ultra' }));
        expect(r).toEqual({ recorded: [[OWN, { name: null, email: EMAIL, plan: 'Ultra' }]], plan: 'Ultra' });
    });
    it('the tier prism-acp passes is taken when it is there', async () => {
        expect((await check(record(), status({ planTier: 'max_5x' }))).recorded[0]![1].plan).toBe('Max');
    });
    it('a check that cannot tell does not take the name away from the same person', async () => {
        const known = record({ identity: { name: null, email: EMAIL, plan: 'Ultra' } });
        expect((await check(known, status())).recorded).toEqual([]);
        expect((await check(known, status({ email: 'next@example.test' }))).recorded[0]![1].plan).toBe('Max or Ultra');
        expect((await check(known, status({ subscriptionType: 'pro' }))).recorded[0]![1].plan).toBe('Pro');
    });
    it('and an older spelling of it is put right all the same: "max 20x" is Ultra', async () => {
        for (const [old, name] of [['max 20x', 'Ultra'], ['max_5x', 'Max']] as const) {
            expect((await check(record({ identity: { name: null, email: EMAIL, plan: old } }), status())).recorded).toEqual([[OWN, { name: null, email: EMAIL, plan: name }]]);
        }
        // CONTROL: "max" tells no more than the check does.
        expect((await check(record({ identity: { name: null, email: EMAIL, plan: 'max' } }), status())).recorded[0]![1].plan).toBe('Max or Ultra');
    });
    it('a right name is not written again', async () => {
        expect((await check(record({ identity: { name: null, email: EMAIL, plan: 'Ultra' } }), status({ planDisplayName: 'Ultra' }))).recorded).toEqual([]);
    });
    it('the default home\'s account is corrected too, and keeps the name it has', async () => {
        const { configDir: _, method: __, ...home } = record({ identity: { name: 'Fixture Person', email: EMAIL, plan: 'max' } });
        expect((await check(home, status({ planDisplayName: 'Ultra' }))).recorded).toEqual([[OWN, { name: 'Fixture Person', email: EMAIL, plan: 'Ultra' }]]);
    });
});

describe('the default home, asked with `claude auth status`', () => {
    const printed = (extra: Record<string, unknown>) => JSON.stringify({ loggedIn: true, email: EMAIL, subscriptionType: 'max', ...extra });
    const ports = (stdout: string): ProviderHealthPorts => ({ platform: 'linux', arch: 'x64', env: { PATH: '/bin' }, isFile: (p) => p === '/bin/claude', readText: () => '', readHead: () => null, realpath: (p) => p, chosen: () => null, now: () => 0,
        run: async () => ({ exitCode: 0, stdout, streams: { stdout, stderr: '' } }) });
    it('names the tier', () => {
        expect(parseClaudeAuthStatus(printed({ planTier: 'max_20x' })).plan).toBe('Ultra');
        expect(parseClaudeAuthStatus(printed({ planTier: 'max_5x' })).plan).toBe('Max');
    });
    it('a CLI that prints no tier: the display name is asked for, and only then', async () => {
        const asked: string[] = [];
        const display = async (email: string) => { asked.push(email); return 'Ultra'; };
        expect((await readAccountIdentity({ provider: 'claude' }, ports(printed({})), display))!.plan).toBe('Ultra');
        expect((await readAccountIdentity({ provider: 'claude' }, ports(printed({ planTier: 'max_5x' })), display))!.plan).toBe('Max');
        expect(asked).toEqual([EMAIL]);
        expect((await readAccountIdentity({ provider: 'claude' }, ports(printed({})), async () => null))!.plan).toBe('Max or Ultra');
    });
    it('the book keeps the name', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-plan-1236-'));
        try {
            const book = await AccountsHost.open({ root: join(dir, 'genie'), legacyHomes: { claude: join(dir, 'c'), codex: join(dir, 'x') } });
            await new AccountIdentityReader(book, () => ports(printed({})), () => {}, undefined, async () => 'Ultra').refreshProvider('claude');
            expect(book.get('account_legacy_claude')!.identity).toMatchObject({ email: EMAIL, plan: 'Ultra' });
        } finally { await rm(dir, { recursive: true, force: true }); }
    });
});

describe('what a person reads', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); });
    afterEach(() => { document.body.innerHTML = ''; });
    const known = [['1', 'max 20x'], ['2', 'max'], ['3', 'max_5x'], ['4', null]].map(([n, plan]) => ({ id: `account_${n!.repeat(32)}`, provider: 'claude', label: `Lab ${n}`, identity: { email: `lab${n}@example.invalid`, plan: plan ?? null } }));
    const plansIn = (el: ParentNode) => [...el.querySelectorAll('[data-account-plan]')].map((p) => p.textContent);
    it('the view names every plan, recorded by an older Genie or read by a run', () => {
        expect(accountsView(known, [], { claude: known[0]!.id })[0]!.accounts.map((a) => a.plan)).toEqual(['Ultra', 'Max or Ultra', 'Max', null]);
    });
    it('the panel and Settings name them even when an older host sends the raw value', async () => {
        const providers = accountsView(known, [], { claude: known[0]!.id }).map((v) => ({ ...v, accounts: v.accounts.map((a, i) => ({ ...a, plan: known[i]!.identity.plan })) }));
        const root = createRoot(host);
        await act(async () => root.render(<RateLimitPills limits={{}} accounts={{ providers, offers: [] }} now={0} />));
        await act(async () => { host.querySelector('[data-account-chip="claude"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        expect(plansIn(document.querySelector('[data-account-popover="claude"]')!).sort()).toEqual(['Max', 'Max or Ultra', 'Ultra']);
        await act(async () => root.render(<AccountsSettings snapshot={{ providers, offers: [] }} offerWindows="both" onSetOfferWindows={() => {}} onSwitch={() => {}} onAct={async () => ({ ok: true as const })} now={0} />));
        expect(plansIn(host).sort()).toEqual(['Max', 'Max or Ultra', 'Ultra']);
        await act(async () => root.unmount());
    });
    it('the limit line names it', () => {
        const room = { window: '7d', leftPct: 67, resetsAtMs: 0, over: false, windows: [] };
        expect(headroomLine({ ...room, plan: 'max_20x' })).toMatch(/^Ultra · 67% /);
        expect(headroomLine({ ...room, plan: 'pro' })).toMatch(/^Pro · 67% /);
    });
});
