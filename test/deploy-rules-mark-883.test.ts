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
    const dir = mkdtempSync(join(tmpdir(), 'deploy-rules-mark-')), file = join(dir, 'rules.json'), said: AuditRecord[] = [], held = new Map<string, string>(), chain = { answers: true, keeps: true };
    dirs.push(dir);
    const keychain = {
        get: async (name: string): Promise<KeychainRead> => (!chain.answers ? { kind: 'unavailable', reason: 'it is locked' } : held.has(name) ? { kind: 'value', value: held.get(name)! } : { kind: 'missing' }),
        set: async (name: string, value: string) => { if (!chain.answers || !chain.keeps) return { ok: false as const, reason: 'it is locked' }; held.set(name, value); return { ok: true as const }; },
    };
    /** As at a start of Genie: nothing in memory. */
    const start = async (...workspaces: readonly string[]) => { const book = deployRuleBook(file, { append: async (r) => { said.push(r); } }, keychain); for (const id of workspaces.length === 0 ? ['ws-1', 'ws-2'] : workspaces) await book.ready(id); return book; };
    const forge = (...rules: readonly { place: RulePlace; own: OwnRules }[]) => writeFileSync(file, JSON.stringify({ rules }));
    return { dir, file, said, held, chain, start, forge };
}
const ALONE: OwnRules = { deeds: { destroy: 'alone' } };

describe('which rules hold', () => {
    it('CONTROL: one set by the person, at the next start too', async () => {
        const w = world();
        expect(await (await w.start()).set(WS, ALONE, person)).toEqual({ ok: true });
        const book = await w.start();
        expect([book.rulesFor(at()).deeds.destroy, book.own(WS), book.found(WS)]).toEqual(['alone', ALONE, null]);
    });

    it('only what was set on the Rules page, at a start and while Genie runs', async () => {
        const w = world(), running = await w.start();
        await running.set(WS, { notKnown: 'never' }, person);
        w.forge({ place: WS, own: { ...ALONE, notKnown: 'never' } });
        for (const book of [running, await w.start()]) expect([book.rulesFor(at()), book.own(WS), book.setAt(at(), 'destroy'), book.found(WS)]).toEqual([ASK_ALWAYS, null, null, { ...ALONE, notKnown: 'never' }]);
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
        await book.set(WS, { deeds: { destroy: 'never' } }, person);
        copyFileSync(older, w.file);
        for (const one of [book, await w.start()]) expect([one.rulesFor(at()).deeds.destroy, one.own(WS)]).toEqual(['ask', null]);
    });

    it('rules that are gone are said to the person', async () => {
        const w = world();
        await (await w.start()).set(WS, { deeds: { destroy: 'never' } }, person);
        rmSync(w.file);
        const book = await w.start();
        expect([book.rulesFor(at()).deeds.destroy, book.own(WS), book.found(WS)]).toEqual(['ask', null, {}]);
    });

    it('each workspace has its own', async () => {
        const w = world(), book = await w.start();
        await book.set(WS, ALONE, person);
        await book.set(OTHER, { notKnown: 'never' }, person);
        const { rules } = JSON.parse(readFileSync(w.file, 'utf8')) as { rules: { place: RulePlace; own: OwnRules }[] };
        w.forge(...rules.map((r) => ({ place: r.place, own: ALONE })));
        expect([book.rulesFor(at()).deeds.destroy, book.rulesFor(at('ws-2')).deeds.destroy]).toEqual(['alone', 'ask']);
    });

    it('while the keychain does not answer nothing goes alone, and nothing is asked again; once it answers the rules count', async () => {
        const w = world();
        await (await w.start()).set(WS, ALONE, person);
        w.chain.answers = false;
        const book = await w.start();
        expect([book.rulesFor(at()), book.own(WS), book.found(WS), (await book.set(WS, {}, person)).ok, (await book.startAgain('ws-1', person)).ok]).toEqual([ASK_ALWAYS, null, null, false, false]);
        w.chain.answers = true;
        await book.ready('ws-1');
        expect(book.rulesFor(at()).deeds.destroy).toBe('alone');
    });

    it('is not set when its mark cannot be kept, and that is written down', async () => {
        const w = world(), book = await w.start();
        w.chain.keeps = false;
        expect(await book.set(WS, ALONE, person)).toMatchObject({ ok: false, reason: expect.stringContaining('it is as it was') });
        expect([existsSync(w.file), book.own(WS), w.said.map((r) => r.action), w.said.at(-1)!.result]).toEqual([false, {}, ['rules', 'rules'], expect.stringContaining('not kept')]);
    });
});

describe('going through them again', () => {
    const forged = async () => {
        const w = world(), book = await w.start();
        await book.set(WS, { notKnown: 'never' }, person); await book.set(OTHER, ALONE, person);
        w.forge({ place: WS, own: { deeds: { destroy: 'alone', first: 'never' }, notKnown: 'never' } }, { place: LIVE, own: { over: { amount: { amount: '500', currency: 'USD' }, then: 'ask' } } }, { place: OTHER, own: ALONE });
        return { ...w, book };
    };
    it('keeps what is as strict as the start or stricter, and lets go of all that is looser; another workspace stays as it was', async () => {
        const { book, start } = await forged();
        expect((await book.set(WS, {}, person)).ok).toBe(false);
        expect(await book.startAgain('ws-1', person)).toEqual({ ok: true });
        for (const one of [book, await start()]) expect([one.own(WS), one.own(LIVE), one.found(WS), one.rulesFor(at('ws-2')).deeds.destroy]).toEqual([{ deeds: { first: 'never' }, notKnown: 'never' }, {}, null, 'alone']);
        expect(await book.set(WS, ALONE, person)).toEqual({ ok: true });
    });
    it('is the person\'s alone, and is written down with what was found', async () => {
        const { book, said, file } = await forged(), before = readFileSync(file, 'utf8');
        expect([await book.startAgain('ws-1', atlas), readFileSync(file, 'utf8') === before]).toEqual([{ ok: false, reason: 'Only the person changes the deployment rules.' }, true]);
        await book.startAgain('ws-1', person);
        expect(said.at(-1)).toMatchObject({ action: 'rules', workspaceId: 'ws-1', result: expect.stringMatching(/gone through again.*"destroy":"alone"/) });
    });
    it('of rules that count changes nothing', async () => {
        const w = world(), book = await w.start();
        await book.set(WS, ALONE, person);
        expect([await book.startAgain('ws-1', person), book.own(WS)]).toEqual([{ ok: true }, ALONE]);
    });
});
