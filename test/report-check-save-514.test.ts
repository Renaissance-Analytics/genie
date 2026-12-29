import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuiltinFlow } from '../src/core/builtin-flows.js';
import { ENV_NOT_COMPARED, WORDS_LEFT_OUT } from '../src/core/compliance/report-check.js';
import type { LookUp } from '../src/core/compliance/review-steps.js';
import { reviews, TODAY, type Reviews, type ReviewsOver } from './support/reviews.js';

/*
 * A REPORT IS CHECKED ONCE MORE AS IT IS SAVED (Tynn #514). Two stand-in reviews, each with a field of its own (`note`) that no
 * finding has. Every key here is made up, and put together here, so no scanner takes it for one.
 */
const G = vi.hoisted(() => ({ report: 'builtin:last-look', answers: 'builtin:last-look-answers', says: 'A customer can ask for this.' }));
vi.mock('../src/core/builtin-flows.js', async (original) => {
    const real = await original<typeof import('../src/core/builtin-flows.js')>();
    const { stepsDocument, readReply } = await import('../src/core/compliance/review-steps.js');
    const common = { title: 'Last look', says: 'A stand-in.', document: stepsDocument(real.RUN_AGENT, [{ id: 'look', prompt: 'Look.' }]) };
    const said = (outputs: Readonly<Record<string, unknown>>) => readReply((outputs.look as { reply: string }).reply) as { note: string; seen: { text: string; where: string }[] };
    // As a review does it: a place is written where Genie found it, and one that is not there is not written.
    const placed = async (seen: { text: string; where: string }[], look: LookUp) => (await Promise.all(seen.map(async ({ text, where }) => ({ text, where: (await look(where, ''))?.where ?? null })))).filter((x) => x.where !== null);
    const flows: BuiltinFlow[] = [
        { ...common, id: G.report as BuiltinFlow['id'], hands_in: 'report', report: async (outputs, look) => {
            const { note, seen } = said(outputs);
            return { flow: 'last-look', controls: [{ id: 'CTRL-GOV-01', state: 'seen', seen: [{ text: G.says }, { text: `Noted: ${note}` }, ...await placed(seen, look)] }] };
        } },
        { ...common, id: G.answers as BuiltinFlow['id'], hands_in: 'answers', report: said },
    ];
    return { ...real, BUILTIN_FLOWS: flows };
});

const s = (...parts: string[]): string => parts.join('');
const KEY = s('AK', 'IA', 'ABCDEFGHIJKLMNOP'), PASSWORD = s('plum-', 'kettle-', '47'), OWN = s('a1b2', 'c3d4').repeat(8);
const ENDS = { kind: 'no_report', reason: 'It ended, and what it found still held what looks like a secret. Nothing was saved.' };
const FINE = [{ text: 'A list is kept', where: 'src/a.ts:1' }];

let dir: string;
let started: Reviews[];
const genie = async (over: ReviewsOver = {}) => { const g = await reviews(dir, { look: () => async (where) => ({ where, comment: false }), ...over }); started.push(g); return g; };
const until = async (what: string, so: () => boolean | Promise<boolean>) => { for (let i = 0; i < 500; i++) { if (await so()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error(`never: ${what}`); };
const file = () => join(dir, 'shop', '.ai', 'compliance', 'reports', `${TODAY}-last-look.md`);
const everything = async () => (await Promise.all((await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => readFile(join(f.parentPath, f.name), 'utf8').catch(() => '')))).join('\n');
async function run(g: Reviews, flow: string, answer: object) {
    const at = g.prompts.length, seen = async () => { const r = await g.host.reviews('shop'); if (!r.ok) throw new Error(r.reason); return r.reviews.find((x) => x.id === flow)!; };
    expect(await g.host.run('shop', flow, { id: 'agent-wren', name: 'wren' })).toMatchObject({ ok: true });
    await until('the step', () => g.prompts.length > at);
    g.reply('wren', JSON.stringify(answer));
    await until('its end and its mail', async () => (await seen()).running === null && g.mails.length > 0);
    return (await seen()).last!.end;
}

beforeEach(async () => { started = []; dir = await mkdtemp(join(tmpdir(), 'genie-514s-')); });
afterEach(async () => { for (const g of started) await g.stop(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

describe('a review that writes a field of its own', () => {
    it.each([['a key', KEY], ['a value of the env', PASSWORD], ['Genie\'s own key', OWN]])('with %s in it: nothing is saved, and it says so', async (_what, secret) => {
        const g = await genie({ env: async () => [['DB_PASSWORD', PASSWORD]], genieKey: () => OWN });
        expect(await run(g, G.report, { note: `it is ${secret}`, seen: FINE })).toEqual(ENDS);
        expect(existsSync(file())).toBe(false);
        expect(g.mails.at(-1)!.text).toContain(ENDS.reason);
        expect(JSON.stringify(g.mails) + await everything()).not.toMatch(new RegExp(`${secret}|AWS|DB_PASSWORD|GENIE_KEY`));
    });

    it('nor are its answers saved', async () => {
        const handed: unknown[] = [];
        const g = await genie({ answers: { refusal: async () => null, save: async (_ws, given) => { handed.push(given); return { end: { kind: 'answers', found: 0, asked: 0 }, told: 'Saved.' }; } } });
        expect(await run(g, G.answers, { note: KEY, seen: FINE })).toEqual(ENDS);
        expect(handed).toEqual([]);
        expect(await run(g, G.answers, { note: 'nothing', seen: FINE })).toMatchObject({ kind: 'answers' });
        expect(handed).toHaveLength(1);
    });

    it('with an env that cannot be read is checked for known kinds of keys, and its report says so', async () => {
        const g = await genie({ env: async () => { throw new Error('not now'); } });
        expect(await run(g, G.report, { note: KEY, seen: FINE })).toEqual(ENDS);
        expect(await run(g, G.report, { note: 'nothing', seen: FINE })).toMatchObject({ kind: 'report' });
        expect((await readFile(file(), 'utf8')).split('\n')).toContain(ENV_NOT_COMPARED);
    });
});

describe('what is saved all the same', () => {
    it('Genie\'s own sentences, where a value of the env is a plain word in them', async () => {
        // "customer" stands in the review's own sentence, and "review" in Genie's words for what it left out.
        const g = await genie({ env: async () => [['DB_PASSWORD', 'customer'], ['API_KEY', 'review']] }), named = 'src/release-2026-11.ts:1';
        expect(await run(g, G.report, { note: 'nothing', seen: [{ text: `It uses ${KEY}`, where: named }] })).toEqual({ kind: 'report', report: `${TODAY}-last-look` });
        const text = (await readFile(file(), 'utf8')).replaceAll('\x5c', '');
        for (const words of [G.says, WORDS_LEFT_OUT, named]) expect(text).toContain(words);
        expect(await everything()).not.toContain(KEY);
    });

    it('the name of a file that has a value of the env in it', async () => {
        const g = await genie({ env: async () => [['API_KEY', 'orders-list']], look: () => async (where) => ({ where: where.toLowerCase(), comment: false }) });
        expect(await run(g, G.report, { note: 'nothing', seen: [{ text: 'A list is kept', where: 'src/Orders-List.ts:1' }] })).toEqual({ kind: 'report', report: `${TODAY}-last-look` });
        expect((await readFile(file(), 'utf8')).replaceAll('\x5c', '')).toContain('src/orders-list.ts:1');
    });

    it('a report without the field that had a key', async () => {
        const g = await genie();
        expect(await run(g, G.report, { note: 'nothing', other: KEY, seen: [{ ...FINE[0], line: KEY }] })).toMatchObject({ kind: 'report' });
        expect(await everything()).not.toContain(KEY);
    });
});
