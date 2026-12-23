import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { followChoiceOf } from '../src/core/account-settings-follow.js';
import { applyClaudeFollow } from '../src/main/claude-settings-follow.js';

/**
 * A RULE THE ACCOUNT HAD ITSELF WHILE THE MAIN ONE HAS IT TOO, TAKEN OUT OF THE ACCOUNT, STAYS OUT (Tynn #1189, review of #2322). Genie
 * did not write that rule, so its note knew nothing of it: when the person took it out it read as a new rule of the main account, and the
 * next follow wrote it back. It is still the account's own: Genie never deletes it.
 */
const SAME = followChoiceOf(undefined, 'claude').parts;
const R = 'Bash(npm test)', OTHER = 'Bash(git status)', KEYED_DENY = 'Bash(curl -u me:pw *)';
type Permissions = Record<string, unknown>;
let root: string, main: string, dir: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'own-1189-')); main = join(root, '.claude'); dir = join(root, 'account'); mkdirSync(main); mkdirSync(dir); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const set = (folder: string, permissions: Permissions) => writeFileSync(join(folder, 'settings.json'), JSON.stringify({ permissions }));
const text = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '{}');
const mine = (): Permissions => (JSON.parse(text('settings.json')) as { permissions?: Permissions }).permissions ?? {};
const note = () => text('.genie-follow.json');
const once = (permissions: Permissions, parts = SAME) => { set(main, permissions); applyClaudeFollow({ main, dir, parts }); };
/** Twice, as two launches do it: the second changes nothing. */
const follow = (permissions: Permissions, parts = SAME) => { once(permissions, parts); const first = [mine(), note()]; applyClaudeFollow({ main, dir, parts }); expect([mine(), note()]).toEqual(first); };
const sorted = (list: string) => ((mine()[list] ?? []) as string[]).slice().sort();
const LISTS = ['allow', 'deny', 'ask', 'additionalDirectories'], LOOSER = ['allow', 'additionalDirectories'];

describe('both accounts had the rule, and the person takes it out of this one', () => {
    it.each(LISTS)('%s: had before Genie passed anything on, it stays out', (list) => {
        set(dir, { [list]: [R, OTHER] }); follow({ [list]: [R] });
        set(dir, { [list]: [OTHER] }); follow({ [list]: [R] });
        expect(mine()).toEqual({ [list]: [OTHER] });
    });
    it.each(LISTS)('%s: added in this account and only later in the main one ("Always allow"), it stays out', (list) => {
        follow({ [list]: [OTHER] }); set(dir, { [list]: [OTHER, R] }); follow({ [list]: [OTHER] });
        follow({ [list]: [OTHER, R] }); expect(sorted(list)).toEqual([OTHER, R]);
        set(dir, { [list]: [OTHER] }); follow({ [list]: [OTHER, R] });
        expect(mine()).toEqual({ [list]: [OTHER] });
    });
    it.each(LISTS)('%s: taken out, put back, and taken out again, it stays out', (list) => {
        follow({ [list]: [OTHER, R] }); set(dir, { [list]: [OTHER] }); follow({ [list]: [OTHER, R] });
        set(dir, { [list]: [OTHER, R] }); follow({ [list]: [OTHER, R] }); expect(sorted(list)).toEqual([OTHER, R]);
        set(dir, { [list]: [OTHER] }); follow({ [list]: [OTHER, R] });
        expect(mine()).toEqual({ [list]: [OTHER] });
    });
    it.each(LOOSER)('%s: put back and taken out again while the main one does not have it, it stays out when it does', (list) => {
        follow({ [list]: [R] }); set(dir, {}); follow({});
        set(dir, { [list]: [R] }); follow({}); set(dir, {}); follow({});
        follow({ [list]: [R] });
        expect(mine()).toEqual({});
    });
    it.each<[string, Permissions, typeof SAME]>([
        ['the main one has no rules', {}, SAME],
        ['a deny rule with a key holds it back', { allow: ['Bash(curl *)'], deny: [KEYED_DENY] }, SAME],
        ['permission rules do not follow', { allow: ['Bash(curl *)'] }, []],
    ])('it stays out after a while in which %s, taken out before, in or after it', (_, meanwhile, parts) => {
        for (const at of ['before', 'in', 'after']) {
            rmSync(join(dir, '.genie-follow.json'), { force: true });
            set(dir, { allow: ['Bash(curl *)'] }); follow({ allow: ['Bash(curl *)'] });
            if (at === 'before') set(dir, {});
            once(meanwhile, parts);
            if (at === 'in') { set(dir, {}); once(meanwhile, parts); }
            if (at === 'after') set(dir, {});
            follow({ allow: ['Bash(curl *)'] });
            expect(mine(), at).toEqual({});
        }
    });
    it('it stays out when the account\'s list could not be read for a while', () => {
        set(dir, { allow: [R] }); follow({ allow: [R] });
        set(dir, { allow: R }); follow({ allow: [R] });
        set(dir, {}); follow({ allow: [R] });
        expect(mine()).toEqual({});
    });
    it.each(['deny', 'ask'])('%s: once the main one dropped it and has it again, it is back, whenever it was taken out', (list) => {
        for (const at of ['before', 'after']) {
            rmSync(join(dir, '.genie-follow.json'), { force: true });
            set(dir, { [list]: [R] }); follow({ [list]: [R] });
            if (at === 'before') { set(dir, {}); follow({ [list]: [R] }); expect(mine()).toEqual({}); }
            follow({});
            if (at === 'after') set(dir, {});
            follow({ [list]: [R] });
            expect(mine(), at).toEqual({ [list]: [R] });
        }
    });
});

describe('Genie still does not delete it', () => {
    it.each(LISTS)('%s: when the main one drops it, and when rules no longer follow', (list) => {
        set(dir, { [list]: [R] }); follow({ [list]: [R, OTHER] }); expect(sorted(list)).toEqual([OTHER, R]);
        follow({ [list]: [OTHER] }); expect(sorted(list)).toEqual([OTHER, R]);
        follow({}); expect(mine()).toEqual({ [list]: [R] });
        follow({ [list]: [R] }); follow({ [list]: [R] }, []); expect(mine()).toEqual({ [list]: [R] });
    });
});

describe('notes that do not know of such rules', () => {
    const old = (note: object) => writeFileSync(join(dir, '.genie-follow.json'), JSON.stringify({ values: {}, lists: {}, files: {}, plugins: {}, markets: {}, ...note }));
    it('one from beta.68, which lists it as passed on: taken out, it stays out', () => {
        old({ lists: { 'permissions/allow': [R, OTHER] } }); set(dir, { allow: [R, OTHER] }); follow({ allow: [R, OTHER] });
        set(dir, { allow: [OTHER] }); follow({ allow: [R, OTHER] }); follow({}); follow({ allow: [R, OTHER] });
        expect(mine()['allow'] ?? []).not.toContain(R);
    });
    it('one from #2322, which says nothing of it: known from the next follow on', () => {
        old({ lists: { 'permissions/allow': [OTHER] }, removed: {} }); set(dir, { allow: [R, OTHER] }); follow({ allow: [R, OTHER] });
        set(dir, { allow: [OTHER] }); follow({ allow: [R, OTHER] });
        expect(mine()).toEqual({ allow: [OTHER] });
        follow({ allow: [OTHER] }); follow({ allow: [R, OTHER] });
        expect(mine()).toEqual({ allow: [OTHER] });
    });
    it('a rule with a key in it is not written down', () => {
        const keyed = 'Bash(curl -u me:pw https://host)';
        old({ removed: { 'permissions/allow': [keyed] }, both: { 'permissions/allow': [keyed] } }); set(dir, { allow: [keyed] });
        follow({ allow: [keyed] });
        expect(mine()).toEqual({ allow: [keyed] }); expect(note()).not.toContain('me:pw');
    });
});

describe('a permission mode the account had itself', () => {
    it.each(['bypassPermissions', 'plan'])('%s: taken out, the main one\'s mode does not take its place', (own) => {
        set(dir, { defaultMode: own }); follow({ defaultMode: 'bypassPermissions' }); expect(mine()).toEqual({ defaultMode: own });
        set(dir, {}); follow({ defaultMode: 'bypassPermissions' });
        expect(mine()).toEqual({});
    });
    it.each(['before', 'after'])('nor after the main one\'s was held back, taken out %s that', (at) => {
        set(dir, { defaultMode: 'acceptEdits' }); follow({ defaultMode: 'bypassPermissions' });
        if (at === 'before') set(dir, {});
        follow({ defaultMode: 'bypassPermissions', deny: [KEYED_DENY] });
        if (at === 'after') set(dir, {});
        follow({ defaultMode: 'bypassPermissions' });
        expect(mine()).toEqual({});
    });
    it('Genie still does not delete it', () => {
        set(dir, { defaultMode: 'plan' }); follow({ defaultMode: 'plan' }); follow({}); follow({ defaultMode: 'plan' }, []);
        expect(mine()).toEqual({ defaultMode: 'plan' });
    });
});
