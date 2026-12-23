import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { followChoiceOf, leftBehind } from '../src/core/account-settings-follow.js';
import { applyClaudeFollow, findClaudeSettings } from '../src/main/claude-settings-follow.js';

/**
 * A RULE THE PERSON TOOK OUT OF AN ACCOUNT STAYS OUT (Tynn #1189, issue #865), also when it stopped following for a while. What the
 * account had of its own stays, whatever the main one does. Only what allows more is remembered as taken out: a deny or ask rule that
 * follows again comes back.
 */
const SAME = followChoiceOf(undefined, 'claude').parts;
/** Holds back every allow rule for curl, and a mode that asks nothing (Tynn #1186). */
const KEYED_DENY = 'Bash(curl -u me:pw *)';
let root: string, main: string, dir: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'removed-1189-')); main = join(root, '.claude'); dir = join(root, 'account'); mkdirSync(main); mkdirSync(dir); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
type Permissions = Record<string, unknown>;
const set = (folder: string, permissions: Permissions) => writeFileSync(join(folder, 'settings.json'), JSON.stringify({ permissions }));
/** Neither file is written while there is nothing to say in it. */
const text = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '{}');
const mine = (): Permissions => (JSON.parse(text('settings.json')) as { permissions?: Permissions }).permissions ?? {};
const note = () => text('.genie-follow.json');
/** What main has now reaches the account; twice, as two launches do it: the second changes nothing. */
const follow = (permissions: Permissions, parts = SAME) => { set(main, permissions); applyClaudeFollow({ main, dir, parts }); const once = [mine(), note()]; applyClaudeFollow({ main, dir, parts }); expect([mine(), note()]).toEqual(once); };

describe('an allow rule taken out of the account', () => {
    const ALLOW = ['Bash(curl *)', 'Bash(git status)'];
    beforeEach(() => { follow({ allow: ALLOW }); expect(mine()).toEqual({ allow: ALLOW }); set(dir, { allow: ['Bash(git status)'] }); });
    it.each<[string, Permissions, typeof SAME]>([
        ['a deny rule with a key holds it back', { allow: ALLOW, deny: [KEYED_DENY] }, SAME],
        ['it is taken out of the main account', { allow: ['Bash(git status)'] }, SAME],
        ['the main account has no rules at all', {}, SAME],
        ['permission rules do not follow', { allow: ALLOW }, []],
    ])('stays out after a while in which %s', (_, meanwhile, parts) => {
        follow(meanwhile, parts);
        follow({ allow: ALLOW });
        expect(mine()).toEqual({ allow: ['Bash(git status)'] });
    });
    it('stays out when it is taken out just before it stops following', () => {
        set(main, { allow: ['Bash(git status)'] }); applyClaudeFollow({ main, dir, parts: SAME });
        follow({ allow: ALLOW });
        expect(mine()).toEqual({ allow: ['Bash(git status)'] });
    });
    it('is back once the person puts it back, and is then the account\'s own', () => {
        follow({ allow: ['Bash(git status)'] });
        set(dir, { allow: ['Bash(git status)', 'Bash(curl *)'] });
        follow({ allow: ALLOW });
        expect(mine()['allow']).toEqual(expect.arrayContaining(ALLOW));
        follow({ allow: ['Bash(git status)'] });
        expect(mine()['allow']).toEqual(expect.arrayContaining(ALLOW));
    });
    it('a folder outside the project the same', () => {
        follow({ additionalDirectories: ['/a', '/b'] }); set(dir, { additionalDirectories: ['/b'] });
        follow({ additionalDirectories: ['/b'] }); follow({ additionalDirectories: ['/a', '/b'] });
        expect(mine()).toEqual({ additionalDirectories: ['/b'] });
    });
});

it('a permission mode taken out of the account stays out after it was held back', () => {
    follow({ defaultMode: 'bypassPermissions' }); expect(mine()).toEqual({ defaultMode: 'bypassPermissions' });
    set(dir, {});
    follow({ defaultMode: 'bypassPermissions', deny: [KEYED_DENY] });
    follow({ defaultMode: 'bypassPermissions' });
    expect(mine()).toEqual({});
});

describe('what the account has of its own', () => {
    it.each(['allow', 'deny', 'ask'])('an %s rule the person added there stays, whatever main does', (list) => {
        follow({ [list]: ['Bash(a)'] });
        set(dir, { [list]: ['Bash(a)', 'Bash(own)'] });
        follow({ [list]: ['Bash(b)'] }); follow({});
        expect(mine()).toEqual({ [list]: ['Bash(own)'] });
    });
    it.each(['allow', 'deny', 'ask'])('an %s rule both had before Genie passed anything on stays when main drops it', (list) => {
        set(dir, { [list]: ['Bash(both)'] });
        follow({ [list]: ['Bash(both)', 'Bash(a)'] });
        expect(mine()[list]).toEqual(expect.arrayContaining(['Bash(both)', 'Bash(a)'])); expect(mine()[list]).toHaveLength(2);
        follow({ [list]: ['Bash(a)'] });
        expect((mine()[list] as string[]).slice().sort()).toEqual(['Bash(a)', 'Bash(both)']);
    });
    it('one main gets later is still the account\'s own', () => {
        follow({ allow: ['Bash(a)'] }); set(dir, { allow: ['Bash(a)', 'Bash(own)'] });
        follow({ allow: ['Bash(a)', 'Bash(own)'] }); follow({ allow: ['Bash(a)'] });
        expect((mine()['allow'] as string[]).slice().sort()).toEqual(['Bash(a)', 'Bash(own)']);
    });
});

describe('a deny or ask rule is never kept out by this', () => {
    it.each(['deny', 'ask'])('%s: taken out of the account and following again later, it is back', (list) => {
        follow({ [list]: ['Bash(a)', 'Bash(b)'] }); set(dir, { [list]: ['Bash(b)'] });
        follow({ [list]: ['Bash(a)', 'Bash(b)'] });
        expect(mine()).toEqual({ [list]: ['Bash(b)'] }); // As before: while it goes on following, the person's choice holds.
        follow({ [list]: ['Bash(b)'] }); follow({ [list]: ['Bash(a)', 'Bash(b)'] });
        expect((mine()[list] as string[]).slice().sort()).toEqual(['Bash(a)', 'Bash(b)']);
    });
    it('the same text taken out as an allow rule does not keep a deny rule out', () => {
        follow({ allow: ['Bash(a)'] }); set(dir, {}); follow({});
        follow({ allow: ['Bash(a)'], deny: ['Bash(a)'] });
        expect(mine()).toEqual({ deny: ['Bash(a)'] });
    });
});

describe('a note an older Genie left', () => {
    const old = (allow: string[]) => writeFileSync(join(dir, '.genie-follow.json'), JSON.stringify({ values: {}, lists: { 'permissions/allow': allow }, files: {}, plugins: {}, markets: {} }));
    it('a rule it lists and the account lacks was taken out; one it cannot tell apart goes with main\'s', () => {
        old(['Bash(a)', 'Bash(b)']); set(dir, { allow: ['Bash(b)'] });
        follow({}); expect(mine()).toEqual({});
        follow({ allow: ['Bash(a)', 'Bash(b)'] }); expect(mine()).toEqual({ allow: ['Bash(b)'] });
    });
    it('a rule with a key in it is not remembered, taken out or not', () => {
        old(['Bash(curl -u me:pw https://host)', 'Bash(b)']); set(dir, { allow: ['Bash(b)'] });
        follow({ allow: ['Bash(b)'] });
        expect(note()).not.toContain('me:pw');
    });
});

describe('a deny or ask rule too long to pass on is one that stayed behind (Tynn #1186 review)', () => {
    const LONG = `Bash(curl https://example.invalid/${'a/'.repeat(2_500)}*)`, ALLOW = ['Bash(curl *)', 'Bash(git status)'];
    const said = () => leftBehind({ choice: { mode: 'same', parts: SAME }, found: findClaudeSettings(main), main: 'Main', on: 'Weekly' })?.words;
    it.each(['deny', 'ask'])('%s: what it would stop is held back, and it is said', (list) => {
        follow({ allow: ALLOW, [list]: [LONG, 'Bash(rm *)'], defaultMode: 'bypassPermissions' });
        expect(mine()).toEqual({ allow: ['Bash(git status)'], [list]: ['Bash(rm *)'] });
        expect(said()).toBe(`1 ${list} rule too long to check stayed with Main: nothing on Weekly ${list === 'deny' ? 'stops what it denies' : 'asks first about what it names'}. 1 allow rule and the permission mode that would run it unasked stayed too.`);
    });
    it('one with a key and one too long are said together', () => {
        follow({ deny: [LONG, KEYED_DENY] });
        expect(said()).toBe('2 deny rules that may hold a key or are too long to check stayed with Main: nothing on Weekly stops what they deny.');
    });
    it('one Genie cannot read holds back every allow rule', () => {
        follow({ allow: [...ALLOW, 'Read'], deny: [`Bash(curl ${'a '.repeat(2_500)}`] });
        expect(mine()).toEqual({});
    });
    it('a long allow rule is only left out', () => {
        follow({ allow: [LONG, ...ALLOW] });
        expect(mine()).toEqual({ allow: ALLOW }); expect(said()).toBeUndefined();
    });
});
