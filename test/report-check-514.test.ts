import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claimsIn } from '../src/core/compliance/claims.js';
import { NOT_LOOKED_AT, resultWord } from '../src/core/compliance/report.js';
import type { LookUp } from '../src/core/compliance/review-steps.js';
import { checkLines, checkRead, checkSaid, ENV_NOT_COMPARED, leftOutWords, withoutSecrets, WORDS_LEFT_OUT } from '../src/core/compliance/report-check.js';
import { reviews, TODAY, type Reviews, type ReviewsOver } from './support/reviews.js';

/*
 * A REPORT IS CHECKED FOR KEYS BEFORE IT IS SAVED (Tynn #514). The Flows, their engine, the look at the files and the report are the
 * real ones; a test says what the review answered. Every key here is made up, and put together here, so no scanner takes it for one.
 */
const s = (...parts: string[]): string => parts.join('');
const KEY = s('AK', 'IA', 'ABCDEFGHIJKLMNOP'), TOKEN = s('gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4'), PASSWORD = s('plum-', 'kettle-', '47'), OWN = s('a1b2', 'c3d4').repeat(8);
const GAPS = 'builtin:repo-gap-review', ASKED = 'builtin:customer-questionnaire';
const GAP_REPORT = `${TODAY}-repo-gap-review`, ASKED_REPORT = `${TODAY}-customer-questionnaire`;
const STEPS = ['app', 'tenant', 'data', 'iam', 'ai', 'detect'] as const;
const REPO: Readonly<Record<string, string>> = {
    'src/pay.ts': "export const pay = (id: string) => send(id, settings.payKey);\nexport const refund = (id: string) => send(id, 'refund');\n",
    'README.md': 'Payments go through one file.\n',
};
const PAY = { where: 'src/pay.ts:1', line: 'send(id, settings.payKey)' }, REFUND = { text: 'A refund is sent without a limit', where: 'src/pay.ts:2', line: "send(id, 'refund')" };

let dir: string;
let started: Reviews[];
const genie = async (over: ReviewsOver = {}) => { const g = await reviews(dir, over); started.push(g); return g; };
const put = async (path: string, text: string) => { const at = join(dir, 'shop', ...path.split('/')); await mkdir(dirname(at), { recursive: true }); await writeFile(at, text); };
const until = async (what: string, so: () => boolean | Promise<boolean>) => { for (let i = 0; i < 500; i++) { if (await so()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error(`never: ${what}`); };
const at = (report: string) => join(dir, 'shop', '.ai', 'compliance', 'reports', `${report}.md`);
const seen = async (g: Reviews, flow: string) => { const r = await g.host.reviews('shop'); if (!r.ok) throw new Error(r.reason); return r.reviews.find((x) => x.id === flow)!; };
/** What stands in every file of this test's folder, Genie's own too. A file that is being replaced has nothing in that moment. */
const everything = async () => (await Promise.all((await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => readFile(join(f.parentPath, f.name), 'utf8').catch(() => '')))).join('\n');

/** A gap review, by a person or by the agent; one control of the step `app` is answered with this, and every other step with nothing. */
async function gaps(g: Reviews, control: object, by: 'person' | 'agent' = 'person') {
    const n = g.prompts.length;
    expect(await (by === 'person' ? g.host.runAsPerson('shop', GAPS, 'person') : g.host.run('shop', GAPS, { id: 'agent-wren', name: 'wren' }))).toMatchObject({ ok: true });
    for (const [i, step] of STEPS.entries()) {
        await until(`the step ${step}`, () => g.prompts.length > n + i);
        g.reply('wren', JSON.stringify({ controls: step === 'app' ? [{ id: 'CTRL-APP-01', ...control }] : [] }));
    }
    await until('its end', async () => (await seen(g, GAPS)).running === null);
    return (await seen(g, GAPS)).last!.end;
}
const report = async (g: Reviews, id = GAP_REPORT) => { const r = await g.host.report('shop', id); if (!r.ok) throw new Error(r.reason); return r; };
const app01 = async (g: Reviews) => (await report(g)).view.controls.find((c) => c.id === 'CTRL-APP-01')!;

beforeEach(async () => { started = []; dir = await mkdtemp(join(tmpdir(), 'genie-514-')); for (const [path, text] of Object.entries(REPO)) await put(path, text); });
afterEach(async () => { for (const g of started) await g.stop(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

describe('a finding with a key in it', () => {
    it('is saved without its words, at its place; the rest is as it was, and the top of the report says where', async () => {
        const g = await genie();
        expect(await gaps(g, { gaps: [{ text: `The payment key ${KEY} stands in the code`, ...PAY }, REFUND] })).toEqual({ kind: 'report', report: GAP_REPORT });
        expect(await app01(g)).toMatchObject({ state: 'gap', left_out: 0, gaps: [`${WORDS_LEFT_OUT} (src/pay.ts:1)`, 'A refund is sent without a limit (src/pay.ts:2)'] });
        const text = await readFile(at(GAP_REPORT), 'utf8'), top = text.split('\n## ')[0]!;
        expect(top).toContain('Genie left out the words of one finding, because they may hold a secret.');
        expect(top.replaceAll('\x5c', '')).toContain('- Step app: src/pay.ts:1');
        expect(await everything()).not.toContain(KEY);
    });

    it('the page and the mail say how many, and where', async () => {
        const g = await genie();
        await gaps(g, { gaps: [{ text: `It uses ${KEY}`, ...PAY }], seen: [{ ...REFUND, text: `It uses ${TOKEN}` }] }, 'agent');
        expect((await report(g)).left_out).toEqual({ says: 'Genie left out the words of 2 findings, because they may hold a secret', places: ['src/pay.ts:1', 'src/pay.ts:2'], more: 0 });
        expect((await report(g)).not_looked_at).toBe(NOT_LOOKED_AT);
        await until('the mail', () => g.mails.length > 0);
        expect(g.mails.at(-1)!.text).toContain('Genie left out the words of 2 findings, because they may hold a secret: src/pay.ts:1, src/pay.ts:2.');
        expect(JSON.stringify(g.mails) + await everything()).not.toMatch(new RegExp(`${KEY}|${TOKEN}`));
    });

    it('a long quote is checked before it is cut', async () => {
        const g = await genie();
        // The cut of a long quote would leave eight characters of the key, which no rule knows any more.
        const long = `${'x '.repeat(96)}${KEY}`;
        expect(long.slice(0, 200)).toContain(KEY.slice(0, 8));
        expect(long.slice(0, 200)).not.toContain(KEY);
        await gaps(g, { seen: [{ text: 'The text says where payments go', where: 'README.md:1', line: 'Payments go through one file', quotes: long }] });
        const now = await app01(g);
        expect([now.state, now.seen, now.ask.filter((a) => a.includes('README.md:1')).length]).toEqual(['not_assessed', [], 1]);
        expect(await everything()).not.toContain(KEY.slice(0, 8));
    });

    it('a value of the workspace\'s env is left out too', async () => {
        const g = await genie({ env: async () => [['DB_PASSWORD', PASSWORD], ['APP_NAME', 'refund']] });
        await gaps(g, { gaps: [{ text: `The password is ${PASSWORD}`, ...PAY }, REFUND] });
        expect((await app01(g)).gaps).toEqual([`${WORDS_LEFT_OUT} (src/pay.ts:1)`, 'A refund is sent without a limit (src/pay.ts:2)']);
        expect(await everything()).not.toContain(PASSWORD);
    });

    it.each([['alone', OWN], ['in a header', `Bearer ${OWN}`]])('a key the host knows is left out too, %s', async (_how, words) => {
        for (const env of [async () => [], async () => { throw new Error('not now'); }]) {
            const g = await genie({ env, genieKey: () => OWN });
            const end = await gaps(g, { gaps: [{ text: `It holds ${words}`, ...PAY }, REFUND] });
            // Its own report, and not the one of the run before it.
            expect(end).toMatchObject({ kind: 'report', report: expect.any(String) });
            const { view } = await report(g, (end as { report: string }).report);
            expect(view.controls.find((c) => c.id === 'CTRL-APP-01')!.gaps).toEqual([`${WORDS_LEFT_OUT} (src/pay.ts:1)`, 'A refund is sent without a limit (src/pay.ts:2)']);
            expect(JSON.stringify(g.mails) + await everything()).not.toContain(OWN);
        }
    });

    it('a key in a header is left out, and a digest is not', async () => {
        const other = OWN.replaceAll('a1', 'e5'), g = await genie({ genieKey: () => OWN });
        await gaps(g, { gaps: [{ text: `It sends Bearer ${other}`, ...PAY }, { ...REFUND, text: `It is pinned to ${other}` }] });
        expect((await app01(g)).gaps).toEqual([`${WORDS_LEFT_OUT} (src/pay.ts:1)`, `It is pinned to ${other} (src/pay.ts:2)`]);
    });

    it('the key it is compared with is the one in use', async () => {
        expect(await readFile('src/main/genie-host.ts', 'utf8')).toContain('genieKey: () => mcp?.endpoint()?.token ?? null,');
    });

    it('an env that cannot be read: the report says so, and is still checked for keys', async () => {
        const g = await genie({ env: async () => { throw new Error(`cannot read ${PASSWORD}`); } });
        await gaps(g, { gaps: [{ text: `It uses ${KEY}`, ...PAY }] });
        expect((await readFile(at(GAP_REPORT), 'utf8')).split('\n## ')[0]!.split('\n')).toContain(ENV_NOT_COMPARED);
        expect((await report(g)).not_looked_at).toContain(ENV_NOT_COMPARED);
        expect(await everything()).not.toMatch(new RegExp(`${KEY}|${PASSWORD}`));
    });

    it('a report without one says nothing about it', async () => {
        const g = await genie();
        await gaps(g, { gaps: [REFUND] });
        expect(await readFile(at(GAP_REPORT), 'utf8')).not.toMatch(/may hold a secret|Not checked/);
        expect(await report(g)).toMatchObject({ not_looked_at: NOT_LOOKED_AT });
        expect(await report(g)).not.toHaveProperty('left_out');
    });

    it('only the top of the file says what was left out', async () => {
        const g = await genie();
        await gaps(g, { gaps: [REFUND] });
        await writeFile(at(GAP_REPORT), (await readFile(at(GAP_REPORT), 'utf8')).replace('\n## Since the last report\n', `\n## Since the last report\n\n${ENV_NOT_COMPARED}\n`));
        expect((await report(g)).not_looked_at).not.toContain(ENV_NOT_COMPARED);
    });
});

/** Lines as they stand in people's files. Every value here is made up. */
const WITH_A_KEY: readonly (readonly [what: string, line: string, value: string])[] = [
    ['a cloud key', `const id = '${KEY}';`, KEY],
    ['a repository token', `GITHUB_TOKEN=${TOKEN}`, TOKEN],
    ['a service key', `stripe(${s("'sk", '_live_', 'a1B2c3D4e5F6g7H8i9J0k1', "'")})`, s('sk', '_live_', 'a1B2c3D4e5F6g7H8i9J0k1')],
    ['a password', `password: '${s('Plum', 'Kettle', '4711', 'x')}'`, s('Plum', 'Kettle', '4711', 'x')],
    ['a password in an address', s('postgres://', 'shop:', 'plumkettle', '@db.example/shop'), 'plumkettle'],
    ['a private key', s('-----BEGIN RSA ', 'PRIVATE KEY-----', ' MIIBmadeup'), 'MIIBmadeup'],
];
const HARMLESS: readonly (readonly [what: string, line: string])[] = [
    ['a password read from the env', 'const password = process.env.DB_PASSWORD;'],
    ['a type', 'password: string; token: string | null'],
    ['a call', 'const token = createToken(user.id, 3600);'],
    ['a name', 'headers.authorization = settings.payKey;'],
    ['a commit', 'pinned to 3f2a9c1e5b7d8f0a1c2e4b6d8f0a2c4e6b8d0f1a'],
    ['an address', 'fetch(https://api.example.com/v1/tokens?limit=20)'],
    ['a form', 'input type="password" name="password" minlength="12"'],
];

describe('a line of code in a finding', () => {
    /** The line in a finding's own words, and as what a text says. */
    const both = async (g: Reviews, line: string) => {
        await gaps(g, { gaps: [{ text: `It has ${line}`, ...PAY }, REFUND], seen: [{ text: 'The text has a line', where: 'README.md:1', line: 'Payments go through one file', quotes: line }] });
        const now = await app01(g);
        return { gap: now.gaps[0]!, quote: now.ask.find((a) => a.includes('README.md:1')) ?? '', top: leftOutWords((await report(g)).left_out), rest: now.gaps[1]! };
    };

    it.each(WITH_A_KEY)('with %s in it is not saved, and its place is said', async (_what, line, value) => {
        const g = await genie(), now = await both(g, line);
        expect(now.gap).toBe(`${WORDS_LEFT_OUT} (src/pay.ts:1)`);
        expect(now.quote).toContain(WORDS_LEFT_OUT);
        expect(now.top).toMatch(/Genie left out the words of 2 findings, because they may hold a secret: src\/pay\.ts:1, README\.md:1\.$/);
        expect(now.rest).toBe('A refund is sent without a limit (src/pay.ts:2)');
        expect(JSON.stringify([now, g.mails]) + await everything()).not.toContain(value);
    });

    it.each(HARMLESS)('with %s in it is saved as it is', async (_what, line) => {
        const now = await both(await genie(), line);
        expect(now.gap).toBe(`It has ${line} (src/pay.ts:1)`);
        expect(now.quote).toContain(line);
        expect(JSON.stringify(now)).not.toMatch(/left out/);
    });
});

describe('what somebody filled in', () => {
    it('with a key in it: nothing is run, and it says why', async () => {
        const g = await genie({ env: async () => [['DB_PASSWORD', PASSWORD]] });
        for (const words of [KEY, PASSWORD]) {
            const said = await g.host.runAsPerson('shop', ASKED, 'person', { questions: `Do you know ${words}?` });
            expect(said).toMatchObject({ ok: false, reason: expect.stringMatching(/looks like a secret.*Take it out.*Nothing was run\.$/) });
            expect(JSON.stringify(said)).not.toContain(words);
        }
        expect([g.prompts, existsSync(at(ASKED_REPORT))]).toEqual([[], false]);
        // Nothing is left in the way of the next one.
        expect(await g.host.runAsPerson('shop', ASKED, 'person', { questions: 'Do you encrypt?' })).toEqual({ ok: true });
    });

    it('nor with a key the host knows in it', async () => {
        const g = await genie({ genieKey: () => OWN });
        for (const by of ['person', 'guest'] as const) expect(await g.host.runAsPerson('shop', ASKED, by, { questions: `Do you know ${OWN}?` })).toMatchObject({ ok: false, reason: expect.stringMatching(/looks like a secret/) });
        expect(g.prompts).toEqual([]);
    });

    it('a guest\'s words are checked for keys', async () => {
        const g = await genie({ env: async () => [['DB_PASSWORD', PASSWORD]] });
        expect(await g.host.runAsPerson('shop', ASKED, 'guest', { questions: `Is it ${PASSWORD}?` })).toEqual({ ok: true });
        await until('the step', () => g.prompts.length === 1);
        g.reply('wren', JSON.stringify({ answers: [{ question: 1, implemented: [REFUND], planned: [] }] }));
        await until('its end', async () => (await seen(g, ASKED)).running === null);
        expect((await seen(g, ASKED)).last!.end).toEqual({ kind: 'report', report: ASKED_REPORT });
        expect(await g.host.runAsPerson('other', ASKED, 'guest', { questions: `Is it ${KEY}?` })).toMatchObject({ ok: false, reason: expect.stringMatching(/looks like a secret/) });
    });

    it('a value of the env that is a plain word of the draft stops nothing', async () => {
        await put('src/who.ts', 'export const customerOf = (id: string) => id;\n');
        const g = await genie({ env: async () => [['DB_PASSWORD', 'customer']] });
        expect(await g.host.runAsPerson('shop', ASKED, 'person', { questions: 'Who pays?' })).toEqual({ ok: true });
        await until('the step', () => g.prompts.length === 1);
        g.reply('wren', JSON.stringify({ answers: [{ question: 1, implemented: [{ text: 'It says who pays', where: 'src/who.ts:1', line: 'customerOf' }], planned: [] }] }));
        await until('its end', async () => (await seen(g, ASKED)).running === null);
        expect((await seen(g, ASKED)).last!.end).toEqual({ kind: 'report', report: ASKED_REPORT });
        expect((await report(g, ASKED_REPORT)).table!.rows[0]!.lists).toMatchObject({ implemented: ['It says who pays (src/who.ts:1)'], unverified: [expect.stringContaining('the customer asks about')] });
    });

    it('a draft for a customer is checked too', async () => {
        const g = await genie();
        expect(await g.host.runAsPerson('shop', ASKED, 'person', { questions: 'How do you take payments?' })).toEqual({ ok: true });
        await until('the step', () => g.prompts.length === 1);
        g.reply('wren', JSON.stringify({ answers: [{ question: 1, implemented: [{ text: `With ${TOKEN}`, ...PAY }], planned: [] }] }));
        await until('its end', async () => (await seen(g, ASKED)).running === null);
        expect((await report(g, ASKED_REPORT)).table!.rows[0]!.lists.implemented).toEqual([`${WORDS_LEFT_OUT} (src/pay.ts:1)`]);
        expect((await readFile(at(ASKED_REPORT), 'utf8')).split('\n## ')[0]!.replaceAll('\x5c', '')).toContain('- Step questions-1: src/pay.ts:1');
        expect(await everything()).not.toContain(TOKEN);
    });
});

describe('what a step answered', () => {
    const look: LookUp = async (where) => (where.startsWith('src/') ? { where, comment: false } : null);
    const of = async (said: unknown, env: Parameters<typeof withoutSecrets>[1] = []) => {
        const { outputs, check } = await withoutSecrets({ look: { reply: typeof said === 'string' ? said : JSON.stringify(said) } }, env, look);
        const { reply } = outputs.look as { reply: string };
        return { reply, check };
    };

    it('is passed on as it is when no key is in it', async () => {
        for (const said of ['I looked around.', '```json\n{"controls": [ {"gaps": [{"text": "Fine", "where": "src/a.ts:1"}]} ]}\n```']) expect(await of(said)).toEqual({ reply: said, check: { left: [], env: true } });
    });

    it('is checked in every finding, and through a character that shows nothing', async () => {
        const split = `${KEY.slice(0, 7)}\u200b${KEY.slice(7)}`;
        const { reply, check } = await of({ text: 'A word', found: [{ text: 'Also here', seen: [{ text: split, where: 'src/a.ts:1' }, { text: 'Fine', quotes: ['a', TOKEN], where: 'src/b.ts:2' }] }] });
        expect(JSON.parse(reply)).toEqual({ text: 'A word', found: [{ text: 'Also here', seen: [{ text: WORDS_LEFT_OUT, where: 'src/a.ts:1' }, { text: WORDS_LEFT_OUT, quotes: '…', where: 'src/b.ts:2' }] }] });
        expect(check.left).toEqual([{ step: 'look', file: 'src/a.ts:1' }, { step: 'look', file: 'src/b.ts:2' }]);
    });

    it('one finding that two steps give is counted once, and the same words about another control are another', async () => {
        const reply = JSON.stringify({ controls: ['CTRL-APP-01', 'CTRL-APP-02'].map((id) => ({ id, gaps: [{ text: `It has ${KEY}`, where: 'src/a.ts:1' }] })) });
        const { outputs, check } = await withoutSecrets({ app: { reply }, tenant: { reply } }, [], look);
        expect(check.left).toEqual([1, 2].map(() => ({ step: 'app', file: 'src/a.ts:1' })));
        expect(JSON.stringify(outputs)).not.toContain(KEY);
        expect(checkSaid(check)).toEqual(['Genie left out the words of 2 findings, because they may hold a secret: src/a.ts:1.']);
    });

    it('a finding whose file is named like a key goes whole, and only a file that is there is named', async () => {
        const { reply, check } = await of({ seen: [{ text: 'A file', where: `src/${KEY}.ts:1` }, { text: KEY, where: 'elsewhere/a.ts:1' }, { text: KEY }, { text: 'Fine', where: 'src/a.ts:1' }] });
        expect(JSON.parse(reply)).toEqual({ seen: [{ text: WORDS_LEFT_OUT, where: 'elsewhere/a.ts:1' }, { text: WORDS_LEFT_OUT }, { text: 'Fine', where: 'src/a.ts:1' }] });
        expect(check.left).toEqual([1, 2, 3].map(() => ({ step: 'look', file: null })));
        expect(checkLines(check).filter((line) => line.startsWith('- '))).toEqual([1, 2, 3].map(() => '- Step look: a place that is not named here'));
    });

    /** What the page has of it, in the words of the mail. */
    const read = (top: readonly string[]) => { const { left_out, notes } = checkRead(top); return [...(left_out === null ? [] : [leftOutWords(left_out)]), ...notes]; };

    it('what Genie says of it is no result, is read back as its own, and has an end', () => {
        const many = { left: Array.from({ length: 60 }, () => ({ step: 'app', file: 'src/a.ts:1' })), env: false };
        for (const said of [WORDS_LEFT_OUT, ...checkSaid(many)]) expect([said, resultWord(said), claimsIn(said)]).toEqual([said, null, []]);
        expect(read(checkLines(many))).toEqual(checkSaid(many));
        expect(checkRead([`${ENV_NOT_COMPARED} And more.`, 'Genie left out the words of all findings, because they may hold a secret.', '- Step app: src/a.ts:1'])).toEqual({ left_out: null, notes: [] });
        const seven = { left: Array.from({ length: 7 }, (_, i) => ({ step: 'app', file: `src/a_${i}.ts:1` })), env: true };
        expect([checkSaid(seven), read(checkLines(seven))]).toEqual(Array(2).fill(['Genie left out the words of 7 findings, because they may hold a secret: src/a_0.ts:1, src/a_1.ts:1, src/a_2.ts:1, src/a_3.ts:1, src/a_4.ts:1 and 2 more.']));
        expect(checkLines(many).filter((line) => line.startsWith('- '))).toHaveLength(51);
        expect(checkLines(many)).toContain('- And 10 more');
    });
});
