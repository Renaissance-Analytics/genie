import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ASK_ALWAYS, type OwnRules } from '../src/core/deploy-rules.js';
import type { AuditRecord } from '../src/main/deploy-audit.js';
import { deployRuleBook, type RulePlace } from '../src/main/deploy-rule-book.js';
import type { KeychainRead } from '../src/main/keychain.js';

/** RULES ARE CHANGED ON THE RULES PAGE (Tynn #883): which ones hold, and going through them again. */
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const person = { kind: 'person' } as const, atlas = { kind: 'agent', name: 'atlas', workspace: 'ws-1' } as const;
const WS = { workspaceId: 'ws-1', of: 'workspace' } as const, OTHER = { workspaceId: 'ws-2', of: 'workspace' } as const, LIVE = { workspaceId: 'ws-1', of: 'target', targetId: 't-1' } as const;
const at = (workspaceId = 'ws-1') => ({ workspaceId, id: 't-1', repo: null });

function world() {
    const dir = mkdtempSync(join(tmpdir(), 'deploy-rules-mark-')), file = join(dir, 'rules.json'), said: AuditRecord[] = [], held = new Map<string, string>(), chain = { answers: true, keeps: true, hangs: false, writes: 0, stopsAt: 0, stopsBefore: 0, wait: 20 };
    dirs.push(dir);
    const keychain = {
        get: async (name: string): Promise<KeychainRead> => (chain.hangs ? new Promise<never>(() => undefined) : !chain.answers ? { kind: 'unavailable', reason: 'it is locked' } : held.has(name) ? { kind: 'value', value: held.get(name)! } : { kind: 'missing' }),
        set: async (name: string, value: string) => { if (!chain.answers || !chain.keeps) return { ok: false as const, reason: 'it is locked' }; chain.writes += 1; if (chain.writes === chain.stopsBefore) return new Promise<never>(() => undefined); held.set(name, value); if (chain.writes === chain.stopsAt) return new Promise<never>(() => undefined); return { ok: true as const }; },
    };
    /** As at a start of Genie: nothing in memory. */
    const start = async (...workspaces: readonly string[]) => { chain.stopsAt = 0; chain.stopsBefore = 0; const book = deployRuleBook(file, { append: async (r) => { said.push(r); } }, keychain, chain.wait); for (const id of workspaces.length === 0 ? ['ws-1', 'ws-2'] : workspaces) await book.ready(id); return book; };
    const forge = (...rules: readonly { place: RulePlace; own: OwnRules }[]) => writeFileSync(file, JSON.stringify({ rules }));
    return { dir, file, said, held, chain, start, forge };
}
const ALONE: OwnRules = { deeds: { make: 'alone' } };

describe('which rules hold', () => {
    it('CONTROL: one set by the person, at the next start too', async () => {
        const w = world();
        expect(await (await w.start()).set(WS, ALONE, person)).toEqual({ ok: true });
        const book = await w.start();
        expect([book.rulesFor(at()).deeds.make, book.own(WS), book.found(WS)]).toEqual(['alone', ALONE, null]);
    });

    it('only what was set on the Rules page, at a start and while Genie runs', async () => {
        const w = world(), running = await w.start();
        await running.set(WS, { notKnown: 'never' }, person);
        w.forge({ place: WS, own: { ...ALONE, notKnown: 'never' } });
        for (const book of [running, await w.start()]) expect([book.rulesFor(at()), book.own(WS), book.setAt(at(), 'make'), book.found(WS)]).toEqual([ASK_ALWAYS, null, null, { ...ALONE, notKnown: 'never' }]);
    });

    it('one that lets go of destroying, which no Genie sets any more: agents ask there, the rules of other workspaces hold, and they can be changed', async () => {
        const w = world(), book = await w.start();
        await book.set(OTHER, ALONE, person);
        const { rules } = JSON.parse(readFileSync(w.file, 'utf8')) as { rules: { place: RulePlace; own: OwnRules }[] };
        w.forge(...rules, { place: WS, own: { deeds: { destroy: 'alone' } } });
        const next = await w.start();
        expect([next.rulesFor(at()).deeds.destroy, next.rulesFor(at('ws-2')).deeds.make, next.found(WS)]).toEqual(['ask', 'alone', { deeds: { destroy: 'ask' } }]);
        expect([await next.startAgain('ws-1', person), await next.set(WS, { deeds: { make: 'never' } }, person)]).toEqual([{ ok: true }, { ok: true }]);
    });

    it('none where nothing was set', async () => {
        const w = world();
        w.forge({ place: WS, own: ALONE });
        expect((await w.start()).rulesFor(at())).toEqual(ASK_ALWAYS);
    });

    it('the last one set, not one from before it', async () => {
        const w = world(), book = await w.start(), older = join(w.dir, 'older.json');
        await book.set(WS, ALONE, person);
        copyFileSync(w.file, older);
        await book.set(WS, { deeds: { make: 'never' } }, person);
        copyFileSync(older, w.file);
        for (const one of [book, await w.start()]) expect([one.rulesFor(at()).deeds.make, one.own(WS)]).toEqual(['ask', null]);
    });

    it('rules that are gone are said to the person', async () => {
        const w = world();
        await (await w.start()).set(WS, { deeds: { make: 'never' } }, person);
        rmSync(w.file);
        const book = await w.start();
        expect([book.rulesFor(at()).deeds.make, book.own(WS), book.found(WS)]).toEqual(['ask', null, {}]);
    });

    it('each workspace has its own', async () => {
        const w = world(), book = await w.start();
        await book.set(WS, ALONE, person);
        await book.set(OTHER, { notKnown: 'never' }, person);
        const { rules } = JSON.parse(readFileSync(w.file, 'utf8')) as { rules: { place: RulePlace; own: OwnRules }[] };
        w.forge(...rules.map((r) => ({ place: r.place, own: ALONE })));
        expect([book.rulesFor(at()).deeds.make, book.rulesFor(at('ws-2')).deeds.make]).toEqual(['alone', 'ask']);
    });

    it('while the keychain does not answer nothing goes alone, and nothing is asked again; once it answers the rules count', async () => {
        const w = world();
        await (await w.start()).set(WS, ALONE, person);
        w.chain.answers = false;
        const book = await w.start();
        expect([book.rulesFor(at()), book.own(WS), book.found(WS), (await book.set(WS, {}, person)).ok, (await book.startAgain('ws-1', person)).ok]).toEqual([ASK_ALWAYS, null, null, false, false]);
        w.chain.answers = true;
        await book.ready('ws-1');
        expect(book.rulesFor(at()).deeds.make).toBe('alone');
    });

    it('is not set when its mark cannot be kept, and that is written down', async () => {
        const w = world(), book = await w.start();
        w.chain.keeps = false;
        expect(await book.set(WS, ALONE, person)).toMatchObject({ ok: false, reason: expect.stringContaining('it is as it was') });
        expect([existsSync(w.file), book.own(WS), w.said.map((r) => r.action), w.said.at(-1)!.result]).toEqual([false, {}, ['rules', 'rules'], expect.stringContaining('not kept')]);
    });
});

describe('Genie or the computer stops while a rule is saved', () => {
    /** The first Genie does nothing more after it: its keychain never answers it again. */
    const until = async (own: OwnRules, where: 'before the file' | 'after the file') => {
        const w = world();
        w.chain.wait = 60_000;
        const book = await w.start();
        w.chain.wait = 20;
        await book.set(WS, ALONE, person);
        if (where === 'before the file') w.chain.stopsAt = w.chain.writes + 1; else w.chain.stopsBefore = w.chain.writes + 2;
        void book.set(WS, own, person);
        await new Promise((r) => setTimeout(r, 50));
        return { ...w, next: await w.start() };
    };
    it('between the mark and the file: agents ask for everything, and it says that Genie ended, not that somebody changed them', async () => {
        const { next } = await until({ deeds: { make: 'never' } }, 'before the file');
        expect([next.rulesFor(at()).deeds.make, next.own(WS), next.doubt('ws-1'), next.found(WS)]).toEqual(['ask', null, 'stopped', ALONE]);
        expect([await next.startAgain('ws-1', person), next.own(WS), next.doubt('ws-1')]).toEqual([{ ok: true }, {}, null]);
    });
    it('after the file: what the person pressed counts, and from the next start on nothing is left of the stop', async () => {
        const { next, held, file, start } = await until({ deeds: { make: 'never' } }, 'after the file');
        expect([next.own(WS), next.doubt('ws-1'), [...held.values()][0]!.length]).toEqual([{ deeds: { make: 'never' } }, null, 64]);
        writeFileSync(file, JSON.stringify({ rules: [{ place: WS, own: ALONE }] }));
        expect([(await start()).doubt('ws-1'), (await start()).rulesFor(at()).deeds.make]).toEqual(['elsewhere', 'ask']);
    });
});

describe('the keychain', () => {
    it('that is locked while Genie runs: from the next look on agents ask for everything, and nothing is set', async () => {
        const w = world(), book = await w.start();
        await book.set(WS, ALONE, person);
        w.chain.answers = false; await book.ready('ws-1');
        expect([book.rulesFor(at()), book.own(WS), book.found(WS), book.doubt('ws-1'), await book.set(WS, {}, person)]).toEqual([ASK_ALWAYS, null, null, 'keychain', { ok: false, reason: expect.stringContaining('keychain') }]);
    });
    it('that never answers holds nothing up, and counts as locked', async () => {
        const w = world();
        await (await w.start()).set(WS, ALONE, person);
        w.chain.hangs = true;
        const book = await w.start();
        expect([book.rulesFor(at()), book.doubt('ws-1')]).toEqual([ASK_ALWAYS, 'keychain']);
        w.chain.hangs = false; await book.ready('ws-1');
        expect([book.own(WS), book.doubt('ws-1')]).toEqual([ALONE, null]);
    });
});

describe('another computer, another Genie', () => {
    it('Genie\'s folder on another computer: agents ask for everything once, and after going through them no more', async () => {
        const here = world(), there = world();
        await (await here.start()).set(WS, { deeds: { make: 'never' }, notKnown: 'alone' }, person);
        copyFileSync(here.file, there.file);
        const book = await there.start();
        expect([book.rulesFor(at()), book.doubt('ws-1')]).toEqual([ASK_ALWAYS, 'elsewhere']);
        await book.startAgain('ws-1', person);
        const next = await there.start();
        expect([next.own(WS), next.doubt('ws-1')]).toEqual([{ deeds: { make: 'never' } }, null]);
    });
    it('an older Genie that changed nothing, and this one again: the rules count; one it changed is gone through', async () => {
        const w = world();
        await (await w.start()).set(WS, ALONE, person);
        expect((await w.start()).own(WS)).toEqual(ALONE);
        w.forge({ place: WS, own: { deeds: { make: 'alone', set: 'ask' } } });
        expect((await w.start()).doubt('ws-1')).toBe('elsewhere');
    });
    it('a rule of a newer Genie is not lost by an older one: agents ask, nothing is written over it, and the newer one reads it again', async () => {
        const w = world();
        await (await w.start()).set(WS, ALONE, person);
        const mine = readFileSync(w.file, 'utf8'), newer = mine.replace('"make"', '"teleport"');
        writeFileSync(w.file, newer);
        const book = await w.start();
        expect([book.rulesFor(at()), book.doubt('ws-1'), (await book.set(WS, {}, person)).ok, (await book.startAgain('ws-1', person)).ok, readFileSync(w.file, 'utf8')]).toEqual([ASK_ALWAYS, 'file', false, false, newer]);
        writeFileSync(w.file, mine);
        expect(book.own(WS)).toEqual(ALONE);
    });
});

describe('going through them again', () => {
    const forged = async () => {
        const w = world(), book = await w.start();
        await book.set(WS, { notKnown: 'never' }, person); await book.set(OTHER, ALONE, person);
        w.forge({ place: WS, own: { deeds: { make: 'alone', first: 'never' }, notKnown: 'never' } }, { place: LIVE, own: { over: { amount: { amount: '500', currency: 'USD' }, then: 'ask' } } }, { place: OTHER, own: ALONE });
        return { ...w, book };
    };
    it('keeps what is as strict as the start or stricter, and lets go of all that is looser; another workspace stays as it was', async () => {
        const { book, start } = await forged();
        expect((await book.set(WS, {}, person)).ok).toBe(false);
        expect(await book.startAgain('ws-1', person)).toEqual({ ok: true });
        for (const one of [book, await start()]) expect([one.own(WS), one.own(LIVE), one.found(WS), one.rulesFor(at('ws-2')).deeds.make]).toEqual([{ deeds: { first: 'never' }, notKnown: 'never' }, {}, null, 'alone']);
        expect(await book.set(WS, ALONE, person)).toEqual({ ok: true });
    });
    it('is the person\'s alone, and is written down with what was found', async () => {
        const { book, said, file } = await forged(), before = readFileSync(file, 'utf8');
        expect([await book.startAgain('ws-1', atlas), readFileSync(file, 'utf8') === before]).toEqual([{ ok: false, reason: 'Only the person changes the deployment rules.' }, true]);
        await book.startAgain('ws-1', person);
        expect(said.at(-1)).toMatchObject({ action: 'rules', workspaceId: 'ws-1', result: expect.stringMatching(/gone through again.*"make":"alone"/) });
    });
    it('of rules that count changes nothing', async () => {
        const w = world(), book = await w.start();
        await book.set(WS, ALONE, person);
        expect([await book.startAgain('ws-1', person), book.own(WS)]).toEqual([{ ok: true }, ALONE]);
    });
});
