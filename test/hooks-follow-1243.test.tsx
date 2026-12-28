// @vitest-environment happy-dom
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACCOUNT_SETTINGS_FOLLOW_SETTING, type AccountSettingsFollowView } from '../src/core/account-settings-follow.js';
import { accountsView } from '../src/core/accounts-view.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { SettingsFollow } from '../src/main/account-settings-follow-host.js';
import { AccountSettingsFollow } from '../src/renderer/components/AccountSettingsFollow.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';

/**
 * THE PERSON'S OWN HOOKS AND STATUS LINE FOLLOW A SWITCH, AND NO NOTICE COMES AFTER EACH ONE (Tynn #1243). What stays, because it may
 * hold a key, is said in Settings. Only a deny or ask rule that is missing is still said after a switch: it makes an account freer.
 */
const ID = `account_${'c'.repeat(32)}`;
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: string, main: string, dir: string, place: HTMLDivElement, tree: Root;
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'follow-1243-')); main = join(root, '.claude'); dir = join(root, 'accounts', ID);
    mkdirSync(main, { recursive: true }); mkdirSync(dir, { recursive: true });
    g.IS_REACT_ACT_ENVIRONMENT = true; place = document.createElement('div'); document.body.appendChild(place); tree = createRoot(place);
});
afterEach(() => { act(() => tree.unmount()); document.body.innerHTML = ''; rmSync(root, { recursive: true, force: true }); });

const setMain = (value: unknown) => writeFileSync(join(main, 'settings.json'), JSON.stringify(value));
const mine = (): Record<string, unknown> => (existsSync(join(dir, 'settings.json')) ? JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) : {});
const run = (command: string, over: Record<string, unknown> = {}) => ({ type: 'command', command, ...over });
const stop = (...hooks: unknown[]) => ({ Stop: [{ hooks }] });
const KEYED = run('curl -u me:pw https://host'), DENY = 'Bash(curl -u me:pw *)';
const STORED = (choice: unknown) => JSON.stringify({ claude: choice });

/** The host as it runs: the main account is active, then the person switches to Weekly and an agent starts there. */
function switched(choice?: string, other?: string) {
    const stored: Record<string, unknown> = choice === undefined ? {} : { [ACCOUNT_SETTINGS_FOLLOW_SETTING]: choice };
    const account = (id: string, over: Partial<AccountRecord>): AccountRecord => ({ id, provider: 'claude', label: 'Main', labelEdited: true, home: main, legacy: false, identity: { name: null, email: 'main@example.invalid', plan: null }, createdAt: '2026-12-01T00:00:00Z', ...over });
    const accounts = [account('account_main', {}), account(ID, { label: 'Weekly', configDir: dir, method: 'subscription' }), ...(other !== undefined ? [account(`account_${'d'.repeat(32)}`, { label: 'Lab', configDir: other, method: 'subscription' })] : [])];
    let active = 'account_main';
    const host = new SettingsFollow({ main: () => main, accounts: () => accounts, activeId: () => active, setting: (k) => stored[k], save: async (k, v) => { stored[k] = v; }, log: () => {} });
    host.prepareAll();
    active = ID;
    host.prepare(accounts[1]!);
    return { host, stored, view: () => host.view('claude')! };
}
/** The notice in the open Accounts popover after the switch, or `null`. */
async function notice(follow: AccountSettingsFollowView): Promise<string | null> {
    const view = { ...accountsView([{ id: ID, provider: 'claude', label: 'Weekly', identity: { email: 'weekly@example.invalid', plan: null } }], [], { claude: ID })[0]!, follow };
    act(() => tree.render(<AccountsChip view={view} offer={null} now={0} onAccountsAct={async () => ({ ok: true })} onOpenSettings={() => {}} />));
    if (!document.querySelector('[data-account-popover="claude"]')) await act(async () => { (place.querySelector('[data-account-chip="claude"]') as HTMLElement).click(); await Promise.resolve(); });
    expect(document.querySelector('[data-account-popover="claude"]')).not.toBeNull();
    return document.querySelector('[data-settings-left="claude"] p')?.textContent ?? null;
}
const settings = (view: AccountSettingsFollowView) => { act(() => tree.render(<AccountSettingsFollow provider="claude" view={view} onAct={async () => ({ ok: true })} />)); return place.querySelector('[data-account-settings-follow="claude"]')!; };
const stayed = (view: AccountSettingsFollowView) => settings(view).querySelector('[data-follow-stayed]')?.textContent ?? null;
const ownKept = (view: AccountSettingsFollowView) => settings(view).querySelector('[data-follow-own]')?.textContent ?? null;

describe('nobody chose', () => {
    it.each([['nothing is stored', undefined], ['Same is stored', STORED({ mode: 'same' })]])('%s: a hook and a status line work on the other account after a switch, and no notice shows', async (_when, choice) => {
        const from = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [run('check it', { timeout: 5 })] }], ...stop(run('say done')) }, statusLine: run('line', { padding: 0 }) };
        setMain(from);
        const before = readFileSync(join(main, 'settings.json'), 'utf8');
        const { view } = switched(choice);
        expect(mine()).toEqual(from);
        expect(await notice(view())).toBeNull();
        expect(stayed(view())).toBeNull();
        expect(readFileSync(join(main, 'settings.json'), 'utf8')).toBe(before);
    });
    it('Settings says that variables and MCP servers stay, and no longer that hooks do', () => {
        setMain({ hooks: stop(run('say done')) });
        const says = settings(switched().view()).textContent!;
        expect(says).toContain('Environment variables and your own MCP servers stay with Main.');
        expect(says).not.toContain('Your own hooks');
    });
    it.each<[string, Record<string, unknown>, string]>([
        ['hooks and a status line', { hooks: stop(run('mine')), statusLine: run('my line') }, 'Weekly keeps its own hooks and status line, so those from Main do not follow there.'],
        ['hooks', { hooks: stop(run('mine')) }, 'Weekly keeps its own hooks, so those from Main do not follow there.'],
        ['a status line', { statusLine: run('my line') }, 'Weekly keeps its own status line, so the one from Main does not follow there.'],
    ])('%s the account has of its own are left as they are, and Settings says so', (_name, own, words) => {
        writeFileSync(join(dir, 'settings.json'), JSON.stringify(own));
        const from = { hooks: stop(run('say done')), statusLine: run('line') };
        setMain(from);
        const { view } = switched();
        expect(mine()).toEqual({ ...from, ...own });
        expect(ownKept(view())).toBe(words);
        expect(view().left).toBeUndefined();
    });
    it('nothing is said of an account whose hooks are the ones Genie passed on, the same ones, or kept apart by choice', async () => {
        const from = { hooks: stop(run('say done')) };
        setMain(from);
        expect(ownKept(switched().view())).toBeNull();
        // Changed in the main account and not yet passed on: still Genie's, not the account's own.
        const { host, view } = switched();
        setMain({ hooks: stop(run('say more')) });
        expect(ownKept(view())).toBeNull();
        await host.choose('claude', 'separate');
        writeFileSync(join(dir, 'settings.json'), JSON.stringify(from));
        setMain(from);
        expect(ownKept(switched().view())).toBeNull();
        writeFileSync(join(dir, 'settings.json'), JSON.stringify({ hooks: stop(run('mine')) }));
        expect(ownKept(switched(STORED({ mode: 'separate' })).view())).toBeNull();
        expect(ownKept(switched().view())).toBe('Weekly keeps its own hooks, so those from Main do not follow there.');
        // The main one has none that would follow: nothing is missing there.
        setMain({ theme: 'dark' });
        expect(ownKept(switched().view())).toBeNull();
    });
    it('several accounts with their own are said in one line', () => {
        const other = join(root, 'accounts', 'other');
        mkdirSync(other, { recursive: true });
        writeFileSync(join(dir, 'settings.json'), JSON.stringify({ hooks: stop(run('mine')) }));
        writeFileSync(join(other, 'settings.json'), JSON.stringify({ statusLine: run('my line') }));
        setMain({ hooks: stop(run('say done')), statusLine: run('line') });
        expect(ownKept(switched(undefined, other).view())).toBe('Weekly and Lab keep hooks or a status line of their own, so those from Main do not follow there.');
    });
});

describe('a choice already made is kept', () => {
    it.each([
        ['Choose without hooks', { mode: 'choose', parts: ['look'] }, { theme: 'dark' }],
        ['Separate', { mode: 'separate' }, {}],
    ])('%s: hooks stay, the stored choice is not touched, and no notice shows', async (_name, choice, expected) => {
        setMain({ hooks: stop(run('say done'), KEYED), statusLine: run('line'), theme: 'dark' });
        const { stored, view } = switched(STORED(choice));
        expect(mine()).toEqual(expected);
        expect(stored).toEqual({ [ACCOUNT_SETTINGS_FOLLOW_SETTING]: STORED(choice) });
        expect(view().mode).toBe(choice.mode);
        expect(view().parts.find((p) => p.id === 'hooks')!.on).toBe(false);
        expect(await notice(view())).toBeNull();
        // Kept apart by choice: not said as something that could not follow.
        expect(stayed(view())).toBeNull();
    });
});

describe('what may hold a key stays, and Settings says so', () => {
    const cases: Array<[string, Record<string, unknown>, string]> = [
        ['one hook', { hooks: stop(run('say done'), KEYED) }, '1 hook may hold a key, so it stays with Main. Agents on your other accounts run without it.'],
        ['the status line', { hooks: stop(run('say done')), statusLine: KEYED }, 'The status line may hold a key, so it stays with Main. Agents on your other accounts run without it.'],
        ['hooks, the status line and a rule', { hooks: stop(run('say done'), KEYED, KEYED), statusLine: KEYED, permissions: { allow: ['Bash(mysql -pSECRET)'] } }, '2 hooks, the status line and 1 allow rule may hold a key, so they stay with Main. Agents on your other accounts run without them.'],
    ];
    it.each(cases)('%s: does not follow, is said in plain words, and gives no notice', async (_name, from, words) => {
        setMain(from);
        const { view } = switched();
        expect(mine()).toEqual({ hooks: stop(run('say done')) });
        expect(readFileSync(join(dir, '.genie-follow.json'), 'utf8')).not.toContain('me:pw');
        expect(stayed(view())).toBe(words);
        expect(await notice(view())).toBeNull();
    });
    it('an allow rule is not said while permission rules do not follow', () => {
        setMain({ hooks: stop(KEYED), permissions: { allow: ['Bash(mysql -pSECRET)'] } });
        expect(stayed(switched(STORED({ mode: 'choose', parts: ['hooks'] })).view())).toBe('1 hook may hold a key, so it stays with Main. Agents on your other accounts run without it.');
    });
    it('a password in a hook\'s arguments or in what it matches is found too', () => {
        setMain({ hooks: { Stop: [{ hooks: [run('curl', { args: ['-H', 'it\'s', '-u', 'me:pw', 'https://host'] }), run('say', { args: ['done'] })] }], PreToolUse: [{ matcher: 'token=abcdef', hooks: [run('check')] }] } });
        const { view } = switched();
        expect(mine()).toEqual({ hooks: stop(run('say', { args: ['done'] })) });
        expect(stayed(view())).toContain('2 hooks may hold a key');
    });
});

describe('what Genie cannot pass on whole stays, and is not called a key', () => {
    const HTTP = { type: 'http', url: 'https://example.invalid' };
    it.each<[string, Record<string, unknown>, Record<string, unknown>, string]>([
        ['a hook with a setting Genie does not know', { hooks: stop(run('a', { onlyWhen: 'x' }), run('b')) }, { hooks: stop(run('b')) }, '1 hook is of a kind Genie does not pass on, so it stays with Main. Agents on your other accounts run without it.'],
        ['a group with a setting Genie does not know', { hooks: { Stop: [{ onlyWhen: 'x', hooks: [run('a'), run('c')] }, { hooks: [run('b')] }] } }, { hooks: stop(run('b')) }, '2 hooks are of a kind Genie does not pass on, so they stay with Main. Agents on your other accounts run without them.'],
        ['a status line with a setting Genie does not know', { hooks: stop(run('b')), statusLine: run('line', { onlyWhen: 'x' }) }, { hooks: stop(run('b')) }, 'The status line is of a kind Genie does not pass on, so it stays with Main. Agents on your other accounts run without it.'],
        ['an HTTP hook', { hooks: stop(HTTP, run('b')) }, { hooks: stop(run('b')) }, '1 hook is of a kind Genie does not pass on, so it stays with Main. Agents on your other accounts run without it.'],
        ['one of each', { hooks: stop(HTTP, KEYED, run('b')), statusLine: run('line', { onlyWhen: 'x' }) }, { hooks: stop(run('b')) }, '1 hook may hold a key, so it stays with Main. 1 hook and the status line are of a kind Genie does not pass on, so they stay too. Agents on your other accounts run without them.'],
        ['an HTTP hook with a key in its headers', { hooks: stop({ ...HTTP, headers: { Authorization: 'Bearer abcdefgh' } }, run('b')) }, { hooks: stop(run('b')) }, '1 hook may hold a key, so it stays with Main. Agents on your other accounts run without it.'],
    ])('%s', async (_name, from, expected, words) => {
        setMain(from);
        const { view } = switched();
        expect(mine()).toEqual(expected);
        expect(stayed(view())).toBe(words);
        expect(await notice(view())).toBeNull();
    });
});

describe('a hook does on the other account what it does on the main one', () => {
    it('it follows with every setting that says when and how it runs', () => {
        const hooks = { PreToolUse: [{ matcher: 'Bash', hooks: [run('node', { args: ['check.js'], if: 'Bash(rm *)', timeout: 30, statusMessage: 'Checking', async: false, asyncRewake: false, once: false, shell: 'bash', onFailure: 'block' })] }] };
        const statusLine = run('line', { padding: 1, refreshInterval: 5, hideVimModeIndicator: true });
        setMain({ hooks, statusLine });
        switched();
        expect(mine()).toEqual({ hooks, statusLine });
    });
    it('one whose condition cannot be read stays: without it, it would run more often', () => {
        setMain({ hooks: { PreToolUse: [{ hooks: [run('a', { if: ['Bash(rm *)'] }), run('b')] }, { matcher: ['Bash'], hooks: [run('c')] }] } });
        switched();
        expect(mine()).toEqual({ hooks: { PreToolUse: [{ hooks: [run('b')] }] } });
    });
    it('hooks the person turned off in the main account do not start running on the other', () => {
        setMain({ disableAllHooks: true, hooks: stop(run('say done'), KEYED), statusLine: run('line'), theme: 'dark' });
        const { view } = switched();
        expect(mine()).toEqual({ theme: 'dark' });
        // They run nowhere, so no agent is without them.
        expect(stayed(view())).toBeNull();
    });
});

describe('a deny or ask rule that did not follow is still said', () => {
    it.each([
        ['deny', '1 deny rule that may hold a key stayed with Main: nothing on Weekly stops what it denies.'],
        ['ask', '1 ask rule that may hold a key stayed with Main: nothing on Weekly asks first about what it names.'],
    ])('%s: the notice says that and nothing else; Settings says all of it', async (list, words) => {
        setMain({ hooks: stop(KEYED), permissions: { allow: ['Bash(mysql -pSECRET)'], [list]: [DENY] } });
        const { host, view } = switched();
        expect(await notice(view())).toBe(words);
        const block = settings(view());
        expect(block.querySelector('[data-follow-missing]')!.textContent).toBe(words.replace('Weekly', 'your other accounts'));
        expect(block.querySelector('[data-follow-stayed]')!.textContent).toBe('1 hook and 1 allow rule may hold a key, so they stay with Main. Agents on your other accounts run without them.');
        await host.dismiss('claude', view().left!.key);
        expect(await notice(view())).toBeNull();
    });
});
