import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ASK_ALWAYS, DEEDS, LOOSER_WORDS, readOwnRules, rulesFrom, USUAL } from '../src/core/deploy-rules.js';
import type { AuditRecord } from '../src/main/deploy-audit.js';
import { deployRuleBook } from '../src/main/deploy-rule-book.js';

/** DEPLOYMENT: THE RULES A PERSON SETS FOR AGENTS (Tynn #874). For a workspace, a repository, one service: the closest holds. */
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const person = { kind: 'person' } as const, WS = { workspaceId: 'ws-1', of: 'workspace' } as const;
const ENGINES = 'https://git.example/team/engines', SHOP = 'https://git.example/team/shop';
const place = (id: string, url: string | null, workspaceId = 'ws-1') => ({ workspaceId, id, repo: url === null ? null : { url } });

function world(append: (record: AuditRecord) => Promise<void> = async () => undefined) {
    const dir = mkdtempSync(join(tmpdir(), 'deploy-rules-')), file = join(dir, 'deploy-rules.json'), said: AuditRecord[] = [], held = new Map<string, string>();
    dirs.push(dir);
    return { file, said, book: deployRuleBook(file, { append: async (r) => { await append(r); said.push(r); } }, { get: async (name) => (held.has(name) ? { kind: 'value', value: held.get(name)! } : { kind: 'missing' }), set: async (name, value) => { held.set(name, value); return { ok: true }; } }) };
}

describe('which rule holds', () => {
    it('CONTROL: nothing set is the usual', () => {
        expect(world().book.rulesFor(place('t-1', SHOP))).toEqual(USUAL);
    });

    it('two repositories of one workspace have different rules, and one service of a repository its own', async () => {
        const { book } = world();
        await book.set(WS, { deeds: { set: 'alone' } }, person);
        await book.set({ workspaceId: 'ws-1', of: 'repo', repo: ENGINES }, { deeds: { make: 'alone', first: 'never' } }, person);
        await book.set({ workspaceId: 'ws-1', of: 'target', targetId: 't-live' }, { deeds: { make: 'ask' } }, person);
        const deeds = (id: string, url: string | null, ws?: string) => { const { set, make, first } = book.rulesFor(place(id, url, ws)).deeds; return { set, make, first }; };
        expect(deeds('t-1', SHOP)).toEqual({ set: 'alone', make: 'ask', first: 'ask' });
        expect(deeds('t-2', ENGINES)).toEqual({ set: 'alone', make: 'alone', first: 'never' });
        expect(deeds('t-live', ENGINES)).toEqual({ set: 'alone', make: 'ask', first: 'never' });
        expect(deeds('t-3', null)).toEqual({ set: 'alone', make: 'ask', first: 'ask' });
        expect(deeds('t-2', ENGINES, 'ws-2')).toEqual({ set: 'ask', make: 'ask', first: 'ask' });
    });

    it('a repository is the same one however its address is spelled', async () => {
        const { book } = world();
        await book.set({ workspaceId: 'ws-1', of: 'repo', repo: `${ENGINES}.git` }, { notKnown: 'never' }, person);
        expect(book.rulesFor(place('t-2', 'https://git.example/Team/Engines/')).notKnown).toBe('never');
        // Its provider names it by https, the workspace's own copy by the key it is reached with.
        for (const url of ['git@git.example:team/engines.git', 'ssh://git@git.example/team/engines']) expect(book.rulesFor(place('t-2', url)).notKnown, url).toBe('never');
        expect(book.rulesFor(place('t-2', 'git@git.example:other/engines.git')).notKnown).toBe('ask');
    });

    it('says where a rule was set: the closest place that has it', async () => {
        const { book } = world(), t = place('t-live', ENGINES);
        expect(book.setAt(t, 'first')).toBeNull();
        await book.set(WS, { deeds: { first: 'never' }, notKnown: 'never' }, person);
        expect(book.setAt(t, 'first')).toMatchObject({ of: 'workspace' });
        await book.set({ workspaceId: 'ws-1', of: 'repo', repo: ENGINES }, { deeds: { first: 'ask' } }, person);
        expect([book.setAt(t, 'first'), book.setAt(t, 'notKnown'), book.setAt(place('t-2', SHOP), 'first')]).toMatchObject([{ of: 'repo', repo: ENGINES }, { of: 'workspace' }, { of: 'workspace' }]);
        await book.set({ workspaceId: 'ws-1', of: 'target', targetId: 't-live' }, { deeds: { first: 'never' } }, person);
        expect(book.setAt(t, 'first')).toMatchObject({ of: 'target', targetId: 't-live' });
    });

    it('put back: the place is as the wider one again', async () => {
        const { book } = world(), repo = { workspaceId: 'ws-1', of: 'repo', repo: ENGINES } as const;
        await book.set(repo, { deeds: { destroy: 'never' } }, person);
        expect(book.own(repo)).toEqual({ deeds: { destroy: 'never' } });
        await book.set(repo, {}, person);
        expect(book.own(repo)).toEqual({});
        expect(book.rulesFor(place('t-2', ENGINES))).toEqual(USUAL);
    });

    it('the amount of the closest place holds as a whole', () => {
        const over = { amount: { amount: '20', currency: 'EUR' }, then: 'never' } as const;
        expect(rulesFrom([{ over }, undefined, { deeds: { make: 'alone' } }]).over).toEqual(over);
    });
});

describe('who changes them', () => {
    it('an agent does not', async () => {
        const { book, file, said } = world();
        const done = await book.set(WS, { deeds: { make: 'alone' } }, { kind: 'agent', name: 'atlas', workspace: 'ws-1' });
        expect(done).toEqual({ ok: false, reason: 'Only the person changes the deployment rules.' });
        expect([existsSync(file), said.length]).toEqual([false, 0]);
    });

    it('each change is written down with what it was; one that cannot be is not made', async () => {
        const w = world();
        await w.book.set(WS, { notKnown: 'alone' }, person);
        await w.book.set(WS, { notKnown: 'never' }, person);
        expect(w.said.map((r) => [r.action, r.result])).toEqual([['rules', 'was {}, is {"notKnown":"alone"}'], ['rules', 'was {"notKnown":"alone"}, is {"notKnown":"never"}']]);
        const full = world(async () => { throw new Error('the disk is full'); });
        expect((await full.book.set(WS, { notKnown: 'alone' }, person)).ok).toBe(false);
        expect(full.book.rulesFor(place('t-1', SHOP)).notKnown).toBe('ask');
    });

    it('two changes at once are both kept', async () => {
        const { book } = world();
        await Promise.all([book.set(WS, { notKnown: 'never' }, person), book.set({ workspaceId: 'ws-1', of: 'repo', repo: SHOP }, { deeds: { again: 'ask' } }, person)]);
        expect(book.rulesFor(place('t-1', SHOP))).toMatchObject({ notKnown: 'never', deeds: { again: 'ask' } });
    });
});

describe('when they cannot be read, agents ask for everything', () => {
    it.each([['no JSON', '{"rules": ['], ['another shape', '{"rules": {}}'], ['a rule nobody can set', JSON.stringify({ rules: [{ place: WS, own: { deeds: { again: 'sometimes' } } }] })], ['a place nobody knows', JSON.stringify({ rules: [{ place: { workspaceId: 'ws-1', of: 'moon' }, own: {} }] })]])('%s', async (_what, text) => {
        const { book, file } = world();
        writeFileSync(file, text);
        expect(book.rulesFor(place('t-1', SHOP))).toEqual(ASK_ALWAYS);
        expect(Object.values(ASK_ALWAYS.deeds)).toEqual(DEEDS.map(() => 'ask'));
        expect(book.own(WS)).toBeNull();
        expect((await book.set(WS, { notKnown: 'alone' }, person)).ok).toBe(false);
        expect(readFileSync(file, 'utf8')).toBe(text);
    });
});

describe('what a rule can be', () => {
    it.each([['any amount typed', { over: { amount: { amount: '137.50', currency: 'EUR' }, then: 'alone' } }], ['nothing', {}]])('%s is one', (_what, own) => { expect(readOwnRules(own)).toEqual(own); });
    it.each([['a deed nobody knows', { deeds: { fly: 'alone' } }], ['an amount below 0', { over: { amount: { amount: '-5', currency: 'USD' }, then: 'ask' } }], ['an amount in words', { over: { amount: { amount: 'a lot', currency: 'USD' }, then: 'ask' } }], ['that cleaning up is never done: the person gets that plan in any case, so it would say nothing', { deeds: { tidy: 'never' } }], ['no currency', { over: { amount: { amount: '5', currency: '' }, then: 'ask' } }], ['something more', { neverMind: true }], ['a list', []]])('%s is none', (_what, own) => { expect(readOwnRules(own)).toBeNull(); });
});

it('destroying is never let go, and each other rule says what it lets go', () => {
    expect(readOwnRules({ deeds: { destroy: 'alone' } })).toBeNull();
    for (const leave of ['ask', 'never']) expect(readOwnRules({ deeds: { destroy: leave } })).toEqual({ deeds: { destroy: leave } });
    for (const text of Object.values(LOOSER_WORDS)) expect(text).toContain('without asking you');
});

it('at the start each kind of step asks the person, a deletion and a price nobody knows too', () => {
    expect(USUAL.deeds).toEqual(Object.fromEntries(DEEDS.map((deed) => [deed, 'ask'])));
    expect([USUAL.notKnown, USUAL.over]).toEqual(['ask', { amount: { amount: '0', currency: 'USD' }, then: 'ask' }]);
});
