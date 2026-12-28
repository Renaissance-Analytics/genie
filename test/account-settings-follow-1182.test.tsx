// @vitest-environment happy-dom
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followChoiceOf, followProvider, leftBehind, mayHoldKey, withFollowChoice, type AccountSettingsFollowView, type FollowPartId } from '../src/core/account-settings-follow.js';
import { accountsActionOf, type AccountsAction, type AccountsActResult } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView } from '../src/core/accounts-view.js';
import { SettingsFollow } from '../src/main/account-settings-follow-host.js';
import { removeAccountDir } from '../src/main/claude-account-dirs.js';
import { applyClaudeFollow, findClaudeSettings, importLine } from '../src/main/claude-settings-follow.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';

/**
 * THE PERSON'S SETTINGS FOLLOW A SWITCH; THEIR KEYS DO NOT (Tynn #1182). Every secret below is planted in the MAIN folder, in each
 * place Claude Code takes one, and looked for in every file, link name and variable the account gets. Fixtures name no person.
 */
const ALL: readonly FollowPartId[] = ['instructions', 'skills', 'plugins', 'permissions', 'look', 'hooks'];
const SAME = followChoiceOf(undefined, 'claude').parts;
const put = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const ID = `account_${'a'.repeat(32)}`;

let root: string, main: string, dir: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'follow-1182-')); main = join(root, 'my home', '.claude'); dir = join(root, 'accounts', ID); mkdirSync(main, { recursive: true }); mkdirSync(dir, { recursive: true }); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const setMain = (value: unknown) => put(join(main, 'settings.json'), JSON.stringify(value));
const mine = () => json(join(dir, 'settings.json'));
const apply = (parts: readonly FollowPartId[] = SAME) => applyClaudeFollow({ main, dir, parts });
/** Main's plugins as Claude Code records them: `where` is the version folder each is installed in. */
const PLUGINS = () => join(main, 'plugins');
const market = (name: string, source: unknown, installLocation = join(PLUGINS(), 'marketplaces', name)) => ({ [name]: { source, installLocation, lastUpdated: '2026-12-01T00:00:00.000Z' } });
const install = (id: string, version: string, over: Record<string, unknown> = {}) => {
    const [plugin, from] = id.split('@') as [string, string], installPath = join(PLUGINS(), 'cache', from, plugin, version);
    put(join(installPath, 'skills', 's', 'SKILL.md'), version);
    return { [id]: [{ scope: 'user', installPath, version, installedAt: '2026-12-01T00:00:00.000Z', lastUpdated: '2026-12-01T00:00:00.000Z', ...over }] };
};
const setPlugins = (plugins: Record<string, unknown>, markets: Record<string, unknown>) => {
    put(join(PLUGINS(), 'installed_plugins.json'), JSON.stringify({ version: 2, plugins })); put(join(PLUGINS(), 'known_marketplaces.json'), JSON.stringify(markets));
};
const GIT = { source: 'git', url: 'https://example.invalid/m.git' };
const installedHere = () => json(join(dir, 'plugins', 'installed_plugins.json')).plugins as Record<string, Array<Record<string, unknown>>>;
const marketsHere = () => json(join(dir, 'plugins', 'known_marketplaces.json')) as Record<string, Record<string, unknown>>;
/** Everything under the account's folder as text, links by name and NOT followed: what is behind one is the main folder's. */
const everything = (at = dir): string => readdirSync(at, { withFileTypes: true }).map((e) => (e.isDirectory() ? everything(join(at, e.name)) : e.isSymbolicLink() ? e.name : `${e.name}\n${readFileSync(join(at, e.name), 'utf8')}`)).join('\n');

describe('no key, variable or personal MCP server of the main account reaches another', () => {
    const SECRET = 'PLANTEDSECRET';
    const planted = {
        env: { ANTHROPIC_API_KEY: `sk-ant-${SECRET}-1`, HARMLESS: `${SECRET}-2` },
        apiKeyHelper: `/bin/echo ${SECRET}-3`, awsAuthRefresh: `${SECRET}-4`, awsCredentialExport: `${SECRET}-5`, otelHeadersHelper: `${SECRET}-6`, gcpAuthRefresh: `${SECRET}-7`,
        mcpServers: { mine: { command: 'x', env: { T: `${SECRET}-8` } } }, enabledMcpjsonServers: [`${SECRET}-9`], pluginConfigs: { 'a@b': { options: { token: `${SECRET}-10` } } },
        extraKnownMarketplaces: { m: { source: { source: 'git', url: `https://u:${SECRET}@example.invalid/x.git` } } },
        somethingNew: `${SECRET}-11`,
        permissions: { allow: ['Bash(npm test:*)', `Bash(curl -H "Authorization: Bearer ${SECRET}12" https://example.invalid)`, `Bash(API_KEY=${SECRET} make)`], deny: ['Read(./.env)'], unknownKey: `${SECRET}-13` },
        hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }, { type: 'command', command: `notify --token ${SECRET}14` }, { type: 'http', url: 'https://example.invalid', headers: { 'X-Mine': `${SECRET}-15` } }] }] },
        statusLine: { type: 'command', command: `line --api-key=${SECRET}16` },
        model: `sk-ant-${SECRET}17`, language: 'French',
    };
    it.each([['by default', SAME], ['with every part ticked', ALL]])('%s', (_, parts) => {
        setMain(planted);
        put(join(main, '.credentials.json'), `${SECRET}-18`);
        put(join(main, '.claude.json'), `${SECRET}-19`);
        put(join(main, 'keybindings.json'), JSON.stringify({ bindings: [{ command: `x token=${SECRET}20` }] }));
        // In a marketplace's address, its headers, a field nobody knows, a plugin's own declarations, and what a plugin kept.
        setPlugins(install('p@m', '1.0.0', { somethingNew: `${SECRET}-21`, entryDeclarations: { strict: false, mcpServers: { x: { env: { T: `${SECRET}-22` } } } } }), {
            ...market('m', { source: 'git', url: `https://u:${SECRET}23@example.invalid/m.git?t=${SECRET}24` }),
            ...market('h', { source: 'url', url: 'https://example.invalid/m.json', headers: { 'X-Mine': `${SECRET}-25` } }),
            ...market('k', { source: 'git', url: `https://example.invalid/token=${SECRET}26/m.git` }),
            ...market('n', { source: 'settings', plugins: [`${SECRET}-27`] }),
        });
        put(join(PLUGINS(), 'data', 'p-m', 'kept.txt'), `${SECRET}-28`);
        const { problems } = apply(parts);
        expect(everything()).not.toContain(SECRET);
        expect(JSON.stringify(problems)).not.toContain(SECRET);
        // Every marketplace is there all the same: without it Claude Code loads none of its plugins.
        expect(marketsHere()).toEqual({
            m: { ...market('m', { source: 'git', url: 'https://example.invalid/m.git' })['m'], autoUpdate: false },
            h: { ...market('h', { source: 'url', url: 'https://example.invalid/m.json' })['h'], autoUpdate: false },
            k: { ...market('k', { source: 'directory', path: join(PLUGINS(), 'marketplaces', 'k') })['k'], autoUpdate: false },
            n: { ...market('n', { source: 'directory', path: join(PLUGINS(), 'marketplaces', 'n') })['n'], autoUpdate: false },
        });
        expect(installedHere()['p@m']).toEqual([{ ...(install('p@m', '1.0.0')['p@m']![0]), entryDeclarations: { strict: false } }]);
        // CONTROL: the settings did follow, and the search does find what is there.
        expect(mine()).toMatchObject({ language: 'French', permissions: { allow: ['Bash(npm test:*)'], deny: ['Read(./.env)'] } });
        expect(everything(main)).toContain(SECRET);
    });
    it('nothing but the allow-list: no other key exists in the account', () => {
        setMain(planted);
        apply(ALL);
        expect(Object.keys(mine()).sort()).toEqual(['hooks', 'language', 'permissions']);
        expect(mine().hooks).toEqual({ Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] });
        expect(Object.keys(mine().permissions).sort()).toEqual(['allow', 'deny']);
    });
    it('settings.json is the account\'s own file, never a link to the main one', () => {
        setMain({ language: 'French' });
        apply(ALL);
        expect(lstatSync(join(dir, 'settings.json')).isSymbolicLink()).toBe(false);
        for (const name of ['settings.json', '.credentials.json', '.claude.json', 'plugins']) expect(readdirSync(dir).filter((n) => n === name && lstatSync(join(dir, n)).isSymbolicLink())).toEqual([]);
    });
    it('what may hold a key, and what does not', () => {
        for (const t of ['Bash(curl -u me:pw https://a:b@example.invalid)', 'Bash(GITHUB_TOKEN=abcdef gh pr list)', 'x ghp_abcdefghijklmnop1234', 'Bearer abcdef123456', '0123456789abcdef0123456789abcdef', 'cli --password hunter2']) expect(mayHoldKey(t), t).toBe(true);
        for (const t of ['Bash(npm run test:*)', 'Read(./secrets/**)', 'Read(~/.ssh/**)', 'mcp__tracker__list_events', 'WebFetch(domain:example.invalid)', 'Bash(git push:*)', '/a/long/path/to/some/folder/of/a/project']) expect(mayHoldKey(t), t).toBe(false);
    });
});

describe('what follows, part by part', () => {
    it('instructions are imported from the main file; folders are linked', () => {
        put(join(main, 'CLAUDE.md'), 'Mine.'); put(join(main, 'rules', 'a.md'), 'A rule.'); put(join(main, 'skills', 's', 'SKILL.md'), 'S'); put(join(main, 'agents', 'a.md'), 'A');
        const { problems } = apply();
        expect(problems).toEqual([]);
        expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe(importLine(join(main, 'CLAUDE.md')));
        expect(importLine('C:\\my home\\CLAUDE.md')).toBe('@C:/my\\ home/CLAUDE.md\n');
        for (const name of ['rules', 'skills', 'agents']) expect(lstatSync(join(dir, name)).isSymbolicLink(), name).toBe(true);
        expect(readFileSync(join(dir, 'skills', 's', 'SKILL.md'), 'utf8')).toBe('S');
        expect(existsSync(join(dir, 'plugins'))).toBe(false);
    });
    it('plugins: the account\'s own records point at the main one\'s installed files; what plugins keep is not linked or named', () => {
        setMain({ enabledPlugins: { 'p@m': true, 'q@m': false } });
        setPlugins({ ...install('p@m', '1.0.0'), ...install('q@m', '2.0.0') }, market('m', GIT));
        put(join(PLUGINS(), 'data', 'p-m', 'kept.txt'), 'kept');
        expect(apply()).toEqual({ problems: [] });
        expect(installedHere()['p@m']![0]!['installPath']).toBe(join(PLUGINS(), 'cache', 'm', 'p', '1.0.0'));
        expect(Object.keys(installedHere())).toEqual(['p@m', 'q@m']);
        expect(marketsHere()['m']).toMatchObject({ source: GIT, installLocation: join(PLUGINS(), 'marketplaces', 'm'), autoUpdate: false });
        expect(readdirSync(join(dir, 'plugins')).sort()).toEqual(['installed_plugins.json', 'known_marketplaces.json']);
        expect(mine().enabledPlugins).toEqual({ 'p@m': true, 'q@m': false });
    });
    it('plugins: an update in the main account is in use here at the next start; one removed there goes here', () => {
        setPlugins({ ...install('p@m', '1.0.0'), ...install('q@m', '1.0.0') }, { ...market('m', GIT), ...market('o', GIT) });
        apply();
        setPlugins(install('p@m', '2.0.0'), market('m', GIT));
        apply();
        expect(Object.keys(installedHere())).toEqual(['p@m']);
        expect(installedHere()['p@m']![0]!['version']).toBe('2.0.0');
        expect(Object.keys(marketsHere())).toEqual(['m']);
    });
    it('plugins: one the account updated, installed or removed itself is the account\'s; the main one is not changed', () => {
        setPlugins({ ...install('p@m', '1.0.0'), ...install('q@m', '1.0.0') }, market('m', GIT));
        const before = everything(PLUGINS());
        apply();
        const own = (id: string) => ({ [id]: [{ scope: 'user', installPath: join(dir, 'plugins', 'cache', id), version: '9.0.0' }] });
        // p updated here, q removed here, z installed here.
        put(join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { ...own('p@m'), ...own('z@m') } }));
        expect(everything(PLUGINS())).toBe(before);
        setPlugins({ ...install('p@m', '2.0.0'), ...install('q@m', '2.0.0') }, market('m', GIT));
        apply(); apply();
        expect(installedHere()).toEqual({ ...own('p@m'), ...own('z@m') });
        apply([]);
        expect(installedHere()).toEqual({ ...own('p@m'), ...own('z@m') });
        expect(existsSync(join(dir, 'plugins', 'known_marketplaces.json'))).toBe(false);
    });
    it('plugins: a project\'s own install, one whose files are gone, and a plugins folder that is a link are left alone', () => {
        const gone = install('g@m', '1.0.0'); rmSync(join(PLUGINS(), 'cache', 'm', 'g'), { recursive: true });
        setPlugins({ ...install('p@m', '1.0.0', { scope: 'project', projectPath: '/work' }), ...gone, ...install('q@m', '1.0.0') }, market('m', GIT));
        apply();
        expect(Object.keys(installedHere())).toEqual(['q@m']);
        // The account's folder linked to the main one by the person: writing there would write in the main one.
        rmSync(join(dir, 'plugins'), { recursive: true }); rmSync(join(dir, '.genie-follow.json'));
        symlinkSync(PLUGINS(), join(dir, 'plugins'), process.platform === 'win32' ? 'junction' : 'dir');
        const before = everything(PLUGINS());
        apply(); apply([]);
        expect(everything(PLUGINS())).toBe(before);
    });
    it('plugins: records Genie cannot read, or of a form it does not know, are left, on either side, and said', () => {
        setPlugins(install('p@m', '1.0.0'), market('m', GIT));
        apply();
        put(join(PLUGINS(), 'installed_plugins.json'), '{ "vers');
        expect(apply().problems.join()).toMatch(/installed_plugins\.json: the main one/);
        expect(Object.keys(installedHere())).toEqual(['p@m']);
        setPlugins(install('p@m', '2.0.0'), market('m', GIT));
        put(join(dir, 'plugins', 'installed_plugins.json'), '{"version":3,"plugins":[]}');
        expect(apply().problems.join()).toMatch(/installed_plugins\.json: the account's/);
        expect(readFileSync(join(dir, 'plugins', 'installed_plugins.json'), 'utf8')).toBe('{"version":3,"plugins":[]}');
    });
    it('Genie never turns hooks off in an account: that would stop its own Stop hook in the project too', () => {
        setMain({ disableAllHooks: true, theme: 'dark' });
        apply();
        expect(mine()).toEqual({ theme: 'dark' });
    });
    it('hooks and the status line follow, and go again when unticked', () => {
        setMain({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] }, statusLine: { type: 'command', command: 'line' }, theme: 'dark' });
        apply();
        expect(Object.keys(mine()).sort()).toEqual(['hooks', 'statusLine', 'theme']);
        apply(ALL.filter((id) => id !== 'hooks'));
        expect(Object.keys(mine())).toEqual(['theme']);
    });
    it('a change in the main account reaches the other; what is taken away there goes here too', () => {
        setMain({ language: 'French', permissions: { allow: ['A', 'B'] }, enabledPlugins: { 'p@m': true } });
        apply();
        setMain({ language: 'German', permissions: { allow: ['B', 'C'] } });
        apply();
        expect(mine()).toEqual({ language: 'German', permissions: { allow: ['B', 'C'] } });
    });
    it('a plugin turned off in one account stays off there, and on in the main one', () => {
        setMain({ enabledPlugins: { 'p@m': true, 'q@m': true } });
        const before = readFileSync(join(main, 'settings.json'), 'utf8');
        apply();
        writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'p@m': false, 'q@m': true } }));
        apply(); apply();
        expect(mine().enabledPlugins).toEqual({ 'p@m': false, 'q@m': true });
        expect(readFileSync(join(main, 'settings.json'), 'utf8')).toBe(before);
    });
    it('what the account set for itself is kept: a value, a rule, a rule it removed, a folder, its own CLAUDE.md', () => {
        put(join(dir, 'settings.json'), JSON.stringify({ model: 'own', cleanupPeriodDays: 30 }));
        put(join(dir, 'skills', 'own', 'SKILL.md'), 'O'); put(join(main, 'skills', 's', 'SKILL.md'), 'S');
        put(join(dir, 'CLAUDE.md'), 'Own.'); put(join(main, 'CLAUDE.md'), 'Mine.');
        setMain({ model: 'main', permissions: { allow: ['A', 'B'] } });
        apply();
        expect(mine()).toEqual({ model: 'own', cleanupPeriodDays: 30, permissions: { allow: ['A', 'B'] } });
        expect(readdirSync(join(dir, 'skills'))).toEqual(['own']);
        expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe('Own.');
        put(join(dir, 'settings.json'), JSON.stringify({ ...mine(), permissions: { allow: ['B', 'Z'] } }));
        apply(); apply();
        expect(mine().permissions.allow.sort()).toEqual(['B', 'Z']);
        expect(mine().model).toBe('own');
    });
    it('Separate takes away what Genie put there, and nothing else; the main folder keeps everything', () => {
        put(join(main, 'CLAUDE.md'), 'Mine.'); put(join(main, 'skills', 's', 'SKILL.md'), 'S');
        put(join(dir, 'settings.json'), JSON.stringify({ cleanupPeriodDays: 30 }));
        setMain({ language: 'French', permissions: { allow: ['A'] } });
        setPlugins(install('p@m', '1.0.0'), market('m', GIT));
        apply(ALL);
        // The account remembered something of its own beside Genie's import line.
        writeFileSync(join(dir, 'CLAUDE.md'), `${readFileSync(join(dir, 'CLAUDE.md'), 'utf8')}Own memory.\n`);
        expect(apply([])).toEqual({ problems: [] });
        expect(readdirSync(join(dir, 'plugins'))).toEqual([]);
        expect(mine()).toEqual({ cleanupPeriodDays: 30 });
        expect(existsSync(join(dir, 'skills'))).toBe(false);
        expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe('Own memory.\n');
        expect(readFileSync(join(main, 'skills', 's', 'SKILL.md'), 'utf8')).toBe('S');
    });
    it('a settings file that cannot be read as one is left, on either side, and said without its contents', () => {
        put(join(main, 'settings.json'), '{ "language": "Fr'); put(join(dir, 'settings.json'), '{"theme":"dark"}');
        expect(apply().problems.join()).toMatch(/settings\.json: the main one is not a JSON object/);
        expect(mine()).toEqual({ theme: 'dark' });
        setMain({ language: 'French' }); writeFileSync(join(dir, 'settings.json'), 'nope');
        expect(apply().problems.join()).toMatch(/the account's is not a JSON object/);
        expect(readFileSync(join(dir, 'settings.json'), 'utf8')).toBe('nope');
    });
    it('the account removed: its links go, what they point to stays', async () => {
        put(join(main, 'skills', 's', 'SKILL.md'), 'S'); put(join(main, 'rules', 'r.md'), 'R'); mkdirSync(join(main, 'projects'));
        apply();
        symlinkSync(join(main, 'projects'), join(dir, 'projects'), process.platform === 'win32' ? 'junction' : 'dir');
        expect(await removeAccountDir(dir, join(root, 'accounts'))).toEqual({ ok: true });
        expect(existsSync(dir)).toBe(false);
        expect(existsSync(join(main, 'skills', 's', 'SKILL.md'))).toBe(true);
        expect(existsSync(join(main, 'rules', 'r.md'))).toBe(true);
    });
});

describe('the choice, per provider', () => {
    it('Same is the default and is every part; Choose is what was ticked; Separate is none; a provider with no list has none', () => {
        expect(SAME).toEqual(['instructions', 'skills', 'plugins', 'permissions', 'look', 'hooks']);
        for (const raw of ['', 'nope', '[]', '{"claude":{"mode":"x"}}']) expect(followChoiceOf(raw, 'claude').mode).toBe('same');
        const chosen = withFollowChoice('{"other":{"mode":"separate"}}', 'claude', { mode: 'choose', parts: ['hooks', 'skills'] });
        expect(followChoiceOf(chosen, 'claude')).toEqual({ mode: 'choose', parts: ['skills', 'hooks'] });
        expect(JSON.parse(chosen).other).toEqual({ mode: 'separate' });
        expect(followChoiceOf(withFollowChoice('', 'claude', { mode: 'separate' }), 'claude').parts).toEqual([]);
        expect(followProvider('other')).toBeNull();
        expect(followProvider('constructor')).toBeNull();
        expect(followChoiceOf('{"other":{"mode":"same"}}', 'other').parts).toEqual([]);
    });
    it('the action is checked: known parts only, a known provider only', () => {
        expect(accountsActionOf({ kind: 'follow', provider: 'claude', mode: 'choose', parts: ['skills', 'env', 'mcpServers'], x: 1 })).toEqual({ kind: 'follow', provider: 'claude', mode: 'choose', parts: ['skills'] });
        expect(accountsActionOf({ kind: 'follow', provider: 'claude', mode: 'same', parts: ['skills'] })).toEqual({ kind: 'follow', provider: 'claude', mode: 'same' });
        for (const bad of [{ kind: 'follow', provider: 'other', mode: 'same' }, { kind: 'follow', provider: 'claude', mode: 'all' }, { kind: 'dismiss-left', provider: 'claude' }]) expect(accountsActionOf(bad)).toBeNull();
    });

    const account = (id: string, over: Partial<AccountRecord> = {}): AccountRecord => ({ id, provider: 'claude', label: 'Main', labelEdited: true, home: main, legacy: false, identity: { name: null, email: 'main@example.invalid', plan: null }, createdAt: '2026-12-01T00:00:00Z', ...over });
    function host(active = ID) {
        const stored: Record<string, unknown> = {};
        const accounts = [account('account_main'), account(ID, { label: 'Weekly', configDir: dir, method: 'subscription' }), account('account_x', { provider: 'other' as AccountRecord['provider'], label: 'Other', configDir: join(root, 'codex') })];
        const s = new SettingsFollow({ main: () => main, accounts: () => accounts, activeId: () => active, setting: (k) => stored[k], save: async (k, v) => { stored[k] = v; }, log: () => {} });
        return { s, accounts };
    }
    it('the host: a new choice is in every account\'s folder at once, and each launch makes that folder ready again', async () => {
        setMain({ language: 'French' });
        const { s, accounts } = host();
        s.prepareAll();
        expect(mine()).toEqual({ language: 'French' });
        setMain({ language: 'German' });
        // The main account, and a provider Genie passes nothing on for, get nothing.
        const before = everything(main);
        s.prepare(accounts[0]!); s.prepare(accounts[2]!);
        expect(everything(main)).toBe(before); expect(existsSync(join(root, 'codex'))).toBe(false);
        expect(mine()).toEqual({ language: 'French' });
        s.prepare(accounts[1]!);
        expect(mine()).toEqual({ language: 'German' });
        await s.choose('claude', 'separate');
        expect(mine()).toEqual({});
        expect(s.view('other')).toBeNull();
    });
    it('a missing deny rule is said once another account is active, until it is put away; what agents only run without is not', async () => {
        setMain({ permissions: { deny: ['Bash(curl -u me:pw *)'] } });
        const { s } = host();
        const left = s.view('claude')!.left!;
        expect(left.words).toBe('1 deny rule that may hold a key stayed with Main: nothing on Weekly stops what it denies.');
        await s.dismiss('claude', left.key);
        expect(s.view('claude')!.left).toBeUndefined();
        expect(host('account_main').s.view('claude')!.left).toBeUndefined();
        const found = { ...findClaudeSettings(main), keyedRules: 1, keyedHooks: 1 };
        expect(leftBehind({ choice: { mode: 'choose', parts: ['permissions', 'hooks'] }, found: { ...found, keyedDeny: 0 }, main: 'Main', on: 'Weekly' })).toBeNull();
        expect(leftBehind({ choice: { mode: 'separate', parts: [] }, found, main: 'Main', on: 'Weekly' })).toBeNull();
    });
});

describe('on screen', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let place: HTMLDivElement;
    let tree: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; place = document.createElement('div'); document.body.appendChild(place); tree = createRoot(place); });
    afterEach(() => { act(() => tree.unmount()); place.remove(); document.body.innerHTML = ''; });
    type Act = (action: AccountsAction) => Promise<AccountsActResult>;
    const view = (mode: AccountSettingsFollowView['mode'], on: readonly FollowPartId[], left?: { key: string; words: string }) => ({
        ...accountsView([{ id: ID, provider: 'claude', label: 'Weekly', identity: { email: 'weekly@example.invalid', plan: null } }], [], { claude: ID })[0]!,
        follow: { mode, main: 'Main', parts: ALL.map((id) => ({ id, on: on.includes(id), found: id === 'plugins' ? '3 found' : '' })), ...(left ? { left } : {}) },
    });
    const settings = (v: ReturnType<typeof view>, onAct: Act) => { act(() => tree.render(<AccountsSettings snapshot={{ providers: [v], offers: [] }} offerWindows="both" onSetOfferWindows={() => {}} onAct={onAct} now={0} />)); return place.querySelector('[data-account-settings-follow="claude"]')!; };
    const click = async (el: Element | null | undefined) => { await act(async () => { if (!el) throw new Error('nothing to click'); (el as HTMLElement).click(); await Promise.resolve(); }); };
    const asked = (f: { mock: { calls: AccountsAction[][] } }) => f.mock.calls.map((c) => c[0]!).filter((a) => a.kind !== 'read-usage');

    it('Settings: Same says what stays; Choose starts from what follows now, and a tick changes one part', async () => {
        const onAct = vi.fn<Act>(async () => ({ ok: true }));
        const block = settings(view('same', SAME), onAct);
        expect(block.textContent).toContain('your agents keep these settings from Main');
        expect(block.textContent).toContain('Environment variables and your own MCP servers stay with Main.');
        // Hooks a plugin or skill brings come with it: never promised away, and not said when neither follows.
        expect(block.textContent).toContain('A plugin, skill or subagent that follows can still run hooks and MCP servers of its own.');
        expect(settings(view('choose', ['look']), onAct).textContent).not.toContain('MCP servers of its own.');
        settings(view('same', SAME), onAct);
        expect(block.querySelectorAll('[data-follow-part]')).toHaveLength(0);
        await click([...block.querySelectorAll('button, [role="radio"]')].find((b) => b.textContent?.trim() === 'Choose'));
        expect(asked(onAct)).toEqual([{ kind: 'follow', provider: 'claude', mode: 'choose', parts: SAME }]);
        const chosen = settings(view('choose', SAME), onAct);
        // The change of mode is over once the host shows it; until then no part of the list changes (Tynn #1285).
        await act(async () => {});
        expect([...chosen.querySelectorAll('[data-follow-part]')].map((p) => [p.getAttribute('data-follow-part'), p.getAttribute('data-on')])).toEqual(ALL.map((id) => [id, 'true']));
        expect(chosen.querySelector('[data-follow-part="plugins"] [data-follow-found]')!.textContent).toBe('3 found');
        expect(chosen.querySelector('[data-follow-never]')!.textContent).toContain('Never shared');
        await click(chosen.querySelector('[data-follow-part="plugins"] input, [data-follow-part="plugins"] [role="checkbox"]'));
        expect(asked(onAct).at(-1)).toEqual({ kind: 'follow', provider: 'claude', mode: 'choose', parts: SAME.filter((p) => p !== 'plugins') });
    });
    it('the popover says what stayed behind, with the way to choose and Dismiss; nothing when nothing did', async () => {
        const onAct = vi.fn<Act>(async () => ({ ok: true })), onOpenSettings = vi.fn();
        const show = (v: ReturnType<typeof view>) => act(() => tree.render(<AccountsChip view={v} offer={null} now={0} onAccountsAct={onAct} onOpenSettings={onOpenSettings} />));
        show(view('same', SAME));
        await click(place.querySelector('[data-account-chip="claude"]'));
        expect(document.querySelector('[data-settings-left]')).toBeNull();
        show(view('same', SAME, { key: '1 deny', words: '1 deny rule that may hold a key stayed with Main: nothing on Weekly stops what it denies.' }));
        const line = document.querySelector('[data-settings-left="claude"]')!;
        expect(line.textContent).toContain('1 deny rule that may hold a key stayed with Main');
        await click(line.querySelector('[data-action="settings-left-dismiss"]'));
        expect(asked(onAct)).toEqual([{ kind: 'dismiss-left', provider: 'claude', key: '1 deny' }]);
        await click(line.querySelector('[data-action="settings-left-choose"]'));
        expect(onOpenSettings).toHaveBeenCalledTimes(1);
    });
});
