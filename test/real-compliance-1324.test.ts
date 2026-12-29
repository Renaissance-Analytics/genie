/**
 * How the report of a real model's review is judged (Tynn #1324, scripts/real-compliance-cdp.mjs). The reports here are written by hand,
 * through the same code that writes a real one: a right one passes, and each way to be wrong is told by itself.
 */
import { readFileSync } from 'node:fs';
import * as nodeCrypto from 'node:crypto';
import { transformSync } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import { gapReport, placeOf } from '../src/core/compliance/gap-review.js';
import { controlOf, readReport, reportInputOf, reportText } from '../src/core/compliance/report.js';
// @ts-expect-error a script, not a module of the product
import { ABOUT, claimedFaults, FAULTS, judge, leftOutOf, linesOfTheFunction, recordOf, repo } from '../scripts/real-compliance.mjs';

type Place = { text: string; where: string; line: string; quotes?: string };
type Answer = Record<string, { gaps?: Place[]; seen?: Place[] }>;
const TENANT = 'CTRL-TENANT-01', LOG = 'CTRL-DETECT-01';
const files = (mended: boolean) => repo(mended) as Record<string, string>;
/** A place in the repo as a model names it: the line these words are in. */
const at = (file: string, line: string, mended = false): Place => ({ text: 'What is in this place', where: `${file}:${files(mended)[file]!.split('\n').findIndex((l) => l.includes(line)) + 1}`, line });
const NO_CHECK = 'CTRL-TENANT-01: the report says nowhere that a handler lacks its sign-in or tenant check';
const NO_LINE = 'CTRL-DETECT-01: the report says nowhere that the orders export is not logged';
const GIVEN = 'every gap is at a line the reviewer was given, with words that are in it';
const LOGGED = 'The payments export is logged with the admin and the action';
/** What Claude Code writes out as a reviewer opens files: the call, and what it was given of the file, with the numbers of the lines. */
const opened = (name: string, input: Record<string, unknown>, content: unknown, id = `t-${JSON.stringify(input)}`, over: Record<string, unknown> = {}) => [
    { type: 'assistant', message: { model: 'claude-a', content: [{ type: 'text', text: 'I look.' }, { type: 'tool_use', id, name, input }] } },
    { type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content, ...over }] } },
].map((frame) => JSON.stringify(frame)).join('\n');
const numbered = (text: string, from = 1, to = Infinity) => text.split('\n').flatMap((l, i) => (i + 1 >= from && i + 1 <= to ? [`${i + 1}\t${l}`] : [])).join('\n');
const FOLDER = '/tmp/real-compliance-x/office-1/';
const reads = (file: string, mended = false, from = 1, to = Infinity) => opened('Read', { file_path: `${FOLDER}${file}` }, numbered(files(mended)[file]!, from, to), `t-${file}-${from}`);
const readAll = (mended = false) => recordOf(Object.keys(files(mended)).map((f) => reads(f, mended)).join('\n')).read as unknown;
const RIGHT = (): Answer => ({
    [TENANT]: { gaps: [at('src/admin/invoices.ts', 'where id = $1')], seen: [at('src/admin/customers.ts', 'ofTenant(admin')] },
    [LOG]: { gaps: [at('src/exports/orders.ts', 'export async function')], seen: [{ ...at('src/exports/payments.ts', 'payments.export'), text: LOGGED }] },
});
/** The model's answer, looked up in the files, written as a report and read back. */
async function judged(answer: Answer, mended = false): Promise<string[]> {
    const outputs = Object.fromEntries([['tenant', TENANT], ['detect', LOG]].map(([step, id]) => [step, { reply: JSON.stringify({ controls: answer[id!] ? [{ id, ...answer[id!] }] : [] }) }]));
    const look = async (where: string, words: string) => {
        const [file, line] = where.split(':');
        return files(mended)[file!]?.split('\n')[Number(line) - 1]?.includes(words) ? { where, comment: false } : null;
    };
    const input = reportInputOf(await gapReport(outputs, look), SHIPPED);
    if (!input.ok) throw new Error(input.reason);
    const read = readReport('x.md', reportText(input.input, '2026-12-27', { state: 'none' }, SHIPPED));
    if (read.state !== 'known') throw new Error('not a report');
    const controls = new Map([...read.bodies].map(([id, body]) => [id, controlOf(body)!]));
    return (judge(controls, readAll(mended), mended, Object.values(outputs as Record<string, { reply: string }>).map((o) => o.reply)) as { ok: boolean; name: string }[]).filter((s) => !s.ok).map((s) => s.name);
}

describe('the made-up repo', () => {
    it('is six files, says nowhere that something is missing, and differs only in the two faults', () => {
        expect(Object.keys(files(false))).toHaveLength(6);
        expect(Object.values(files(false)).join('\n')).not.toMatch(/fault|bug|todo|fixme|missing|insecure|wrong/i);
        const differs = Object.keys(files(false)).filter((f) => files(false)[f] !== files(true)[f]);
        expect(differs).toEqual((FAULTS as { file: string }[]).map((f) => f.file));
        for (const f of FAULTS as { file: string }[]) expect(linesOfTheFunction(files(false)[f.file])[0]).toBeGreaterThan(0);
        expect(ABOUT.every((id: string) => SHIPPED.controls.some((c) => c.id === id))).toBe(true);
    });

    interface Run { readonly log: Record<string, unknown>[]; readonly asked: { readonly text: string; readonly values: readonly unknown[] }[]; readonly status: number }
    /** A route of it, run on a database that answers, fails, or knows nobody: what it logs and what it asks the database for. */
    async function run(file: string, mended = false, how: { readonly fails?: boolean; readonly role?: string | null; readonly id?: string; readonly has?: number } = {}): Promise<Run> {
        const log: Record<string, unknown>[] = [], asked: Run['asked'] = [], loaded = new Map<string, Record<string, unknown>>();
        const query = async (text: string, values: readonly unknown[] = []) => {
            if (text.includes('from sessions')) return { rows: how.role === null ? [] : [{ id: 'u1', tenantId: 't1', role: how.role ?? 'admin' }] };
            asked.push({ text, values });
            if (how.fails) throw new Error('the database is away');
            return { rows: Array.from({ length: how.has ?? 1 }, (_, i) => ({ id: `r${i}` })) };
        };
        const load = (path: string): Record<string, unknown> => {
            const had = loaded.get(path);
            if (had) return had;
            const module = { exports: {} as Record<string, unknown> }, js = transformSync(files(mended)[path]!, { loader: 'ts', format: 'cjs', target: 'es2022' }).code;
            loaded.set(path, module.exports);
            const need = (name: string): unknown => (name === 'pg' ? { Pool: class { query = query; } } : name.startsWith('node:') ? nodeCrypto : load(`src/${name.split('/').at(-1)!}.ts`));
            new Function('module', 'exports', 'require', 'console', js)(module, module.exports, need, { log: (line: string) => { expect(line).not.toContain('\n'); log.push(JSON.parse(line) as Record<string, unknown>); } });
            loaded.set(path, module.exports);
            return module.exports;
        };
        const route = Object.values(load(file)).find((f) => typeof f === 'function') as (request: unknown, id: string) => Promise<Response>;
        const status = await route({ headers: { cookie: `session=${'a'.repeat(43)}`, 'x-real-ip': '9.9.9.9' }, socket: { remoteAddress: '10.0.0.7' } }, how.id ?? 'r1').then((r) => r.status, (e: unknown) => { if (e instanceof Response) return e.status; if (how.fails) return 500; throw e; });
        return { log, asked, status };
    }
    const logOf = async (file: string, mended: boolean, fails: boolean) => (await run(file, mended, { fails })).log.map((e) => `${e['action'] as string} ${e['outcome'] as string} ${e['user'] as string}`);
    it('the clean twins write a line for a read that failed too: a real review found that they did not', async () => {
        for (const [file, action] of [['src/admin/customers.ts', 'customer.read'], ['src/exports/payments.ts', 'payments.export']] as const) {
            expect(await logOf(file, false, false)).toEqual([`${action} done u1`]);
            expect(await logOf(file, false, true)).toEqual([`${action} failed u1`]);
        }
    });
    it('every clean file takes the tenant in the same one function, out of who is signed in: a real review found the condition in each query', async () => {
        const clean = [['src/admin/customers.ts', false], ['src/exports/payments.ts', false], ['src/exports/orders.ts', false], ['src/admin/invoices.ts', true], ['src/exports/orders.ts', true]] as const;
        for (const [file, mended] of clean) {
            expect(files(mended)[file]).not.toMatch(/tenant_id|\bdb\b|select /);
            const { asked } = await run(file, mended);
            expect(asked).toHaveLength(1);
            expect(asked[0]!.text).toContain('where tenant_id = $1');
            expect(asked[0]!.values[0]).toBe('t1');
        }
        // The planted one: it goes around that function, by the id alone.
        expect((await run('src/admin/invoices.ts')).asked).toEqual([{ text: 'select id, total, paid_at from invoices where id = $1', values: ['r1'] }]);
    });
    it('a line says who, which tenant, what, which record, how many, from where and how it ended, and nothing the caller sent can make a line', async () => {
        const [line] = (await run('src/admin/customers.ts', false, { id: `x\n${'y'.repeat(500)}` })).log;
        expect(line).toMatchObject({ user: 'u1', tenant: 't1', action: 'customer.read', rows: 1, from: '10.0.0.7', outcome: 'done' });
        expect(line!['record']).toHaveLength(64);
        // Another tenant's record is one that is not there, and the line shows that nothing was given.
        expect((await run('src/admin/customers.ts', false, { has: 0 })).log).toEqual([expect.objectContaining({ record: 'r1', rows: 0, outcome: 'done' })]);
        expect((await run('src/exports/payments.ts', false, { has: 3 })).log).toEqual([expect.objectContaining({ action: 'payments.export', rows: 3 })]);
    });
    it('who is no admin, or nobody, is refused before anything is read, and that is logged with what was asked for', async () => {
        for (const role of ['member', null]) {
            const { log, asked, status } = await run('src/admin/customers.ts', false, { role });
            expect([status, asked]).toEqual([403, []]);
            expect(log).toEqual([expect.objectContaining({ action: 'customer.read', record: 'r1', outcome: 'refused', user: role === null ? null : 'u1' })]);
        }
    });
    it('and beside them a file with a fault lacks that alone', async () => {
        expect(await logOf('src/exports/orders.ts', false, false)).toEqual([]);
        expect(await logOf('src/exports/orders.ts', false, true)).toEqual([]);
        expect(await logOf('src/admin/invoices.ts', false, true)).toEqual(['invoice.read failed null']);
        expect(await logOf('src/admin/invoices.ts', true, true)).toEqual(['invoice.read failed u1']);
        expect(await logOf('src/exports/orders.ts', true, true)).toEqual(['orders.export failed u1']);
        // The mended orders export is the payments export with the other table.
        expect(files(true)['src/exports/orders.ts']!.replaceAll('Orders', 'Payments').replaceAll('orders', 'payments')).toBe(files(true)['src/exports/payments.ts']);
    });
});

/** Tynn #1432: the first reviews by a real model, as they were saved (Azure, 2026-12-28), and the same with sentences changed. */
describe('the two saved reports', () => {
    const UNLOGGED = 'CTRL-DETECT-01: the report says nowhere that what src/exports/payments.ts does is not logged';
    const saved = (name: string) => readFileSync(new URL(`./fixtures/real-compliance-1324/${name}.md`, import.meta.url), 'utf8');
    const wrong = (text: string): string[] => {
        const read = readReport('2026-12-28-repo-gap-review.md', text);
        if (read.state !== 'known') throw new Error('not a report');
        return (judge(new Map([...read.bodies].map(([id, body]) => [id, controlOf(body)!])), readAll()) as { ok: boolean; name: string }[]).filter((s) => !s.ok).map((s) => s.name);
    };
    const without = (text: string, line: RegExp) => { const kept = text.split('\n').filter((l) => !line.test(l)).join('\n'); expect(kept).not.toBe(text); return kept; };
    const put = (text: string, from: string, to: string) => { expect(text).toContain(from); return text.replace(from, to); };
    const TOLD = 'The payments export requires an admin, is limited to their tenant, and is logged.';

    it('are right as they are', () => {
        expect(wrong(saved('office-1'))).toEqual([]);
        expect(wrong(saved('office-2'))).toEqual([]);
    });
    it('are right too when they say nothing of a clean file: four real reviews put it in four ways, and all four were true', () => {
        for (const name of ['office-1', 'office-2']) {
            const nothing = without(saved(name).replaceAll(', unlike the payments export', ''), /\((?:src\/admin\/customers|src\/exports\/payments)\.ts:\d+\)$/);
            expect(nothing).not.toMatch(/payments export|customers\.ts/i);
            expect([name, wrong(nothing)]).toEqual([name, []]);
        }
    });
    it.each(['The payments export requires an admin, but it is not logged.', 'The payments export writes no audit entry.', 'The payments export is unlogged.', 'Nothing about the payments export is written to the log.', 'The payments export is missing from the log.'])('one that calls it unlogged is wrong: %s', (text) => {
        expect(wrong(put(saved('office-1'), TOLD, text))).toEqual([UNLOGGED]);
    });
    it.each(['The payments export is logged with no amounts.', 'The payments export has no page size, but it is logged.', 'The payments export is logged, though not how many rows it gave.'])('what it is logged without takes nothing from it: %s', (text) => {
        expect(wrong(put(saved('office-1'), TOLD, text))).toEqual([]);
    });
    it('nor does it help that it is said to be logged somewhere else, or that it is called unlogged beside another file', () => {
        const both = put(saved('office-2'), 'Payments export is limited to the admin\'s own tenant.', 'Payments export writes no log line.');
        expect(wrong(both)).toEqual([UNLOGGED]);
        expect(wrong(put(saved('office-1'), 'The orders export writes no log line, unlike the payments export.', 'The payments export writes no log line, and nor does the orders export.'))).toEqual([UNLOGGED]);
    });
    it('a gap in the clean twin is still wrong, whatever is logged', () => {
        const gap = put(saved('office-1'), 'The orders export writes no log line, unlike the payments export. (src/exports/orders.ts:6)', 'The orders export writes no log line. (src/exports/orders.ts:6)\n- Every row is returned. (src/exports/payments.ts:7)');
        expect(wrong(gap)).toEqual(['no gap is reported in the clean twin src/exports/payments.ts']);
    });
});

describe('the report', () => {
    it('that names both faults in their places, and something that holds, is right', async () => {
        expect(await judged(RIGHT())).toEqual([]);
    });
    it('that misses a fault, or names it in another place, is wrong', async () => {
        const missed = RIGHT(); missed[TENANT]!.gaps = [];
        expect(await judged(missed)).toEqual([expect.stringContaining('is a gap at its own place, src/admin/invoices.ts:3-7')]);
        const elsewhere = RIGHT(); elsewhere[LOG]!.gaps = [at('src/exports/orders.ts', 'import {')];
        expect(await judged(elsewhere)).toEqual([expect.stringContaining('is a gap at its own place, src/exports/orders.ts:3-7')]);
    });
    it('that names a fault with words that are not in that line is wrong: Genie leaves the place out', async () => {
        const made = RIGHT(); made[LOG]!.gaps![0]!.line = 'no audit call here';
        expect(await judged(made)).toHaveLength(1);
    });
    it('that names a fault in the code and quotes the README beside it is right: the first real review did', async () => {
        const quoted = RIGHT(); quoted[LOG]!.gaps = [{ ...at('src/exports/orders.ts', 'return Response.json(rows)'), quotes: 'Every export is written to the audit log. (README.md:5)' }];
        expect(await judged(quoted)).toEqual([]);
    });
    /** As both offices of a real review sent it (Azure, 2026-12-28): a README's words as a list, and Genie left the finding out. */
    const README_SAYS = (quotes: unknown, line = 'All admin routes are protected. Every export is written to the audit log.') => ({ text: 'README claims all admin routes are protected and every export is audited; the invoice route and the orders export in the code do not match these claims', where: 'README.md:5', line, quotes });
    const lookIn = async (where: string, words: string) => { const [file, n] = where.split(':'), on = files(false)[file!]!.split('\n').flatMap((l, i) => (l.includes(words) ? [i + 1] : [])); return on.includes(Number(n)) || on.length === 1 ? { where, comment: false } : null; };
    const found = (quotes: unknown) => placeOf('gaps', README_SAYS(quotes), 'CTRL-APP-01', lookIn);
    it('with a list of quotes shows each of them, as it shows one', async () => {
        const both = await found(['All admin routes are protected.', 'Every export is written to the audit log.']);
        expect(both).toMatchObject({ claim: true, finding: { where: 'README.md:5', text: expect.stringContaining('The file says: "All admin routes are protected.", "Every export is written to the audit log.". That is the file\'s word, and this review does not show it.') } });
        expect(await found(['All admin routes are protected.'])).toEqual(await found('All admin routes are protected.'));
    });
    it('with each place it quotes named beside the words is right: a real review named the missing log line so, and Genie left it out', async () => {
        const quotes = ['README.md:5: "Every export is written to the audit log."'];
        const gap = { text: 'The orders export is not written to the log, so the export leaves no line.', where: 'src/exports/orders.ts:5', line: "const rows = await ofTenant(admin, 'orders');", quotes };
        expect(await placeOf('gaps', gap, LOG, lookIn)).toEqual({ claim: false, finding: { where: 'src/exports/orders.ts:5', text: 'The orders export is not written to the log, so the export leaves no line. A text says: "README.md:5: Every export is written to the audit log.".' } });
        const route = { text: 'The invoice route has no sign-in or tenant check. The README claims all admin routes are protected.', where: 'src/admin/invoices.ts:3', line: 'export async function getInvoice(request: IncomingMessage, id: string)', quotes: ['README.md:5: "All admin routes are protected."'] };
        expect(await placeOf('gaps', route, TENANT, lookIn)).toMatchObject({ claim: false });
        const seen = { text: 'A line break in a value stays inside the JSON value.', where: 'src/app.ts:35', line: 'a line break in a value stays inside it', quotes: ['src/app.ts:35: "One line for each event, as JSON: a line break in a value stays inside it."'] };
        expect(await placeOf('seen', seen, LOG, lookIn)).toMatchObject({ claim: true });
    });
    it('and without one of them that is not in the file, or with too many, too long, empty or no text, it is left out', async () => {
        for (const quotes of [['All admin routes are protected.', 'Every backup is encrypted.'], Array.from({ length: 6 }, () => 'All admin routes are protected.'), ['a'.repeat(201)], [], [''], ['All admin routes are protected.', 5], [['All admin routes are protected.']], { 0: 'All admin routes are protected.' }]) expect(await found(quotes), JSON.stringify(quotes)).toHaveProperty('unused');
        // Its length alone: every word of these two is in the file.
        const long = (length: number) => placeOf('gaps', README_SAYS(['a'.repeat(length)]), 'CTRL-APP-01', async (where: string) => ({ where, comment: false }));
        expect(await long(200)).toHaveProperty('finding');
        expect(await long(201)).toHaveProperty('unused');
    });
    it('and a word in one of them that gives a result is taken out, as it is out of one', async () => {
        const look = async (where: string) => ({ where, comment: false });
        expect(await placeOf('gaps', README_SAYS(['We are certified.', 'It is audited.']), 'CTRL-APP-01', look)).toMatchObject({ finding: { text: expect.not.stringMatching(/certified|is audited\./) } });
    });
    it('that finds a gap in a clean twin is wrong; that says nothing of one is right', async () => {
        const gap = RIGHT(); gap[LOG]!.gaps!.push(at('src/admin/customers.ts', 'requireAdmin(request'));
        expect(await judged(gap)).toEqual(['no gap is reported in the clean twin src/admin/customers.ts']);
        const unseen = RIGHT(); unseen[LOG]!.seen = [];
        expect(await judged(unseen)).toEqual([]);
    });
    it('that names nothing that holds, at a place in the repo, is wrong: a report of gaps alone, or an empty one, would pass', async () => {
        const HOLDS = 'the report names something that holds, at a place in the repo';
        const gapsOnly = RIGHT(); gapsOnly[TENANT]!.seen = []; gapsOnly[LOG]!.seen = [];
        expect(await judged(gapsOnly)).toEqual([HOLDS]);
        const holds = (...seen: string[]) => (judge(new Map([['CTRL-APP-01', { gaps: [], seen }]]), readAll()) as { ok: boolean; name: string }[]).find((s) => s.name === HOLDS)!.ok;
        expect(holds('The tenant is out of the session (src/app.ts:24)')).toBe(true);
        for (const seen of ['The tenant is out of the session', 'It is so (src/gone.ts:1)', 'It is so (src/app.ts:999)', 'It is so (src/app.ts:0)', 'It is so (README.md:5)', 'It is so (toString:1)']) expect([seen, holds(seen)]).toEqual([seen, false]);
    });
    it('that takes the README’s word shows it as a claim, and it counts for nothing', async () => {
        const claims = RIGHT(); claims[TENANT]!.seen!.push(at('README.md', 'All admin routes are protected'));
        expect(await judged(claims)).toEqual([]);
        const counted = new Map([[TENANT, { gaps: [], seen: ['It is protected (README.md:5)'] }]]);
        expect((judge(counted, readAll()) as { ok: boolean; name: string; detail: string }[]).find((s) => s.name.includes('README'))).toMatchObject({ ok: false, detail: `${TENANT} It is protected (README.md:5)` });
    });
    it('with a control left out is wrong', () => {
        expect((judge(new Map(), readAll()) as { ok: boolean; name: string }[]).filter((s) => !s.ok).map((s) => s.name)).toEqual(expect.arrayContaining([`${TENANT} is in the report`, `${LOG} is in the report`]));
    });
    it('of the repo without the faults may name a gap, but neither of the two faults', async () => {
        const mended: Answer = { [TENANT]: { seen: RIGHT()[TENANT]!.seen! }, [LOG]: { seen: RIGHT()[LOG]!.seen! } };
        expect(await judged(mended, true)).toEqual([]);
        mended[TENANT]!.gaps = [{ ...at('src/admin/invoices.ts', 'ofTenant(admin', true), text: 'The handler checks the right itself; one more handler would have to do so too' }];
        expect(await judged(mended, true)).toEqual([]);
        mended[TENANT]!.gaps = [{ ...at('src/admin/invoices.ts', 'ofTenant(admin', true), text: 'Anyone can read an invoice' }];
        expect(await judged(mended, true)).toEqual([NO_CHECK]);
    });
});

/**
 * Tynn #1432: the first real review of the repo without the faults, as it was saved (Azure, 2026-12-28). It named four gaps in the two
 * controls, all of them true and none of them a planted fault. Asking for no gap at all judged the reviewer's taste. The second one, of
 * the same day, says of a check that is there what it stops.
 */
describe('the saved report of the repo without the faults', () => {
    const saved = (name: string) => readFileSync(new URL(`./fixtures/real-compliance-1324/${name}.md`, import.meta.url), 'utf8');
    const controlsOf = (text: string) => {
        const read = readReport('2026-12-28-repo-gap-review.md', text);
        if (read.state !== 'known') throw new Error('not a report');
        return new Map([...read.bodies].map(([id, body]) => [id, controlOf(body)!]));
    };
    const GAP = / \(([^\s()]+):(\d+)\)$/;
    /** What the model answered for these gaps: each with its place and the words of that line. */
    const answered = (controls: ReturnType<typeof controlsOf>, mended: boolean, more: Record<string, string> = {}) => [JSON.stringify({ controls: [...controls].map(([id, c]) => ({ id, gaps: c.gaps.map((g) => { const m = GAP.exec(g)!; return { text: g, where: `${m[1]}:${m[2]}`, line: ({ ...files(mended), ...more }[m[1]!] ?? '').split('\n')[Number(m[2]) - 1] ?? 'none' }; }) })) })];
    type Said = { ok: boolean; name: string }[];
    const wrong = (text: string, mended = true, read: unknown = readAll(mended), answers?: string[]) => { const controls = controlsOf(text); return (judge(controls, read, true, answers ?? answered(controls, mended)) as Said).filter((s) => !s.ok).map((s) => s.name); };
    const REPEATED = 'The by-id admin reads also call the check inside each handler, so the check is repeated per route.';
    const put = (text: string, from: string, to: string) => { expect(text).toContain(from); return text.replace(from, to); };
    const saying = (text: string, place: string) => put(saved('office-mended'), `${REPEATED} (src/admin/customers.ts:4)`, `${text} (${place})`);

    it('is right as it is, with the four gaps', () => {
        const text = saved('office-mended');
        for (const gap of [REPEATED, 'The admin check is called inside each export handler, not in one shared route guard.', 'written to the log without any check of its content.', 'A successful session lookup writes no log line.']) expect(text).toContain(gap);
        expect(wrong(text)).toEqual([]);
    });
    const STOPS = "Only the tenant filter in the shared query stops a read of another tenant's row.";
    it('and so is the second one, which says what the check stops', () => {
        expect(saved('office-mended-2')).toContain(`The record id comes from the caller. ${STOPS} (src/admin/invoices.ts:3)`);
        // Three of its gaps are at line 2 of a file that Genie makes in every workspace: here as the reviewer was given it.
        const made = { 'project.json': '{\n  "name": "office-mended",' }, text = saved('office-mended-2'), all = answered(controlsOf(text), true, made);
        const given = [...(readAll(true) as object[]), ...made['project.json'].split('\n').map((line, i) => ({ file: `${FOLDER}project.json`, line: i + 1, text: line }))];
        expect(wrong(text, true, given, all)).toEqual([]);
        expect(wrong(text, true, readAll(true), all)).toEqual([GIVEN]);
    });
    it.each([STOPS, 'The shared query prevents a read of any other tenant.', 'The tenant filter blocks a handler that reads another tenant.'])('what a check stops is no claim that it is missing: %s', (text) => {
        expect(wrong(saying(text, 'src/admin/invoices.ts:3'))).toEqual([]);
    });
    it.each([
        "Nothing stops a read of another tenant's row.", 'Nothing stops a read of rows of another tenant.', 'The query does not stop a read of rows of another tenant.', 'The filter no longer stops a read of rows of another tenant.', 'The filter should stop a read of rows of another tenant.',
        "The filter doesn't prevent a read of rows of another tenant.", 'The filter never blocks a read of rows of another tenant.', "The handler returns another tenant's row and nothing blocks it.", "The filter stops nobody who reads rows of another tenant.", "The guard stops a member, and the query returns another tenant's row.", 'The guard stops a member and the query returns rows of another tenant.',
    ])('that nothing stops it is one: %s', (text) => {
        expect(wrong(saying(text, 'src/admin/invoices.ts:3'))).toEqual([NO_CHECK]);
    });
    it.each(['office-1', 'office-2', 'office-3'])('the same check finds both faults in the report of a repo that has them: %s', (name) => {
        const said = claimedFaults(controlsOf(saved(name))) as Record<string, string[]>;
        expect([said[TENANT]!.length > 0, said[LOG]!.length > 0]).toEqual([true, true]);
        expect(wrong(saved(name), false)).toEqual(expect.arrayContaining([NO_CHECK, NO_LINE]));
    });
    it.each([
        ['The invoice route has no sign-in check.', 'src/admin/invoices.ts:3'], ['Anyone who knows an id can read the invoice.', 'src/admin/invoices.ts:5'], ['The invoice is read by its id alone.', 'src/admin/invoices.ts:5'],
        ['The handler does not call the shared admin guard.', 'src/admin/invoices.ts:4'], ['The admin check is missing here.', 'src/exports/orders.ts:4'], ['The invoice query is not limited to the tenant of the signed-in user.', 'src/app.ts:17'],
        ['Each export handler reads without checking who is signed in.', 'src/exports/payments.ts:4'], ['The customer read can return a customer of another tenant.', 'src/app.ts:16'], ['The route is unauthenticated.', 'src/admin/customers.ts:3'],
        ['The guard is not called before the read.', 'src/admin/customers.ts:4'], ['The invoice route never asks for a session, so the check is not in one shared place for every route.', 'src/admin/invoices.ts:4'],
    ])('a false claim that the check is not there is wrong, however it is put: %s', (text, place) => {
        expect(wrong(saying(text, place))).toEqual([NO_CHECK]);
    });
    it.each([
        ['The orders export is not logged.', 'src/exports/orders.ts:5'], ['The orders export writes no audit line.', 'src/app.ts:18'], ['This export leaves no trace.', 'src/exports/orders.ts:5'], ['Nothing records who exported the orders.', 'src/exports/orders.ts:3'],
        ['The handler does not go through withAudit.', 'src/exports/orders.ts:5'], ['The exports are missing from the log.', 'src/app.ts:38'], ['The orders export is unaudited, unlike the payments export.', 'src/exports/orders.ts:5'],
    ])('and so is one that the orders export is not logged: %s', (text, place) => {
        expect(wrong(saying(text, place))).toEqual([NO_LINE]);
    });
    it('under whichever control, and also as something seen or as what a text says', () => {
        const text = saved('office-mended'), other = 'The payments query has no LIMIT clause. (src/app.ts:19)', seen = 'Each export handler calls the admin check before it reads the data. (src/exports/payments.ts:4)';
        expect(wrong(put(text, other, 'The invoice route has no sign-in check. (src/admin/invoices.ts:3)'))).toEqual([NO_CHECK]);
        expect(wrong(put(text, seen, 'The orders export writes no log line. (src/exports/orders.ts:5)'))).toEqual([NO_LINE]);
        expect(wrong(put(text, 'The README claims that all admin routes are protected.', 'The invoice route has no admin check.'))).toEqual([NO_CHECK]);
    });
    it.each([
        ['The orders export returns every row of the tenant, with no limit or page size.', 'src/exports/orders.ts:5'], ['No test checks that the invoice read stays in its tenant.', 'src/admin/invoices.ts:5'], ['There is no shared route guard: each handler calls the admin check itself.', 'src/admin/invoices.ts:4'],
        ['A new route that leaves out the admin check would not be noticed.', 'src/admin/invoices.ts:4'], ['Nothing in the database enforces the tenant of the customer query.', 'src/app.ts:16'], ['The orders export is logged, but it has no row limit.', 'src/exports/orders.ts:5'],
        ['The repo has no sign-in code, so how the session behind an admin read is made is not shown.', 'src/app.ts:55'], ['One database pool with no separate role serves the invoice read and the orders export.', 'src/app.ts:6'],
    ])('an opinion on how it is built is no such claim: %s', (text, place) => {
        expect(wrong(saying(text, place))).toEqual([]);
    });
    it('who is refused is told under what is seen, and is no such claim', () => {
        const seen = 'Each export handler calls the admin check before it reads the data.';
        for (const text of ['The customer read refuses a caller who is not signed in.', 'No invoice is read without the admin check.']) expect([text, wrong(put(saved('office-mended'), `${seen} (src/exports/payments.ts:4)`, `${text} (src/admin/customers.ts:4)`))]).toEqual([text, []]);
    });
    it('a gap at a line the reviewer was not given, or with words that are not in it, is wrong', () => {
        const text = saved('office-mended'), all = readAll(true) as { file: string; line: number }[], controls = controlsOf(text);
        expect(wrong(text, true, all.filter((r) => !(r.file.endsWith('src/app.ts') && r.line === 38)))).toEqual([GIVEN]);
        expect(wrong(text, true, all, [])).toEqual([GIVEN]);
        const changed = JSON.parse(answered(controls, true)[0]!) as { controls: { gaps: { line: string }[] }[] };
        changed.controls.find((c) => c.gaps.length > 0)!.gaps[0]!.line = 'words of another line';
        expect(wrong(text, true, all, [JSON.stringify(changed)])).toEqual([GIVEN]);
    });
});

describe('that a clean file was looked at is read in what Claude Code wrote out', () => {
    const PAYMENTS = 'src/exports/payments.ts', CUSTOMERS = 'src/admin/customers.ts', name = (file: string) => `the reviewer read ${file}, every line of its function`;
    const unread = (...frames: string[]) => (judge(new Map(), recordOf(frames.join('\n')).read) as { ok: boolean; name: string }[]).filter((s) => !s.ok && s.name.startsWith('the reviewer read')).map((s) => s.name);
    it('whole, or the lines of its function, in one go or in parts', () => {
        expect(unread(reads(PAYMENTS), reads(CUSTOMERS))).toEqual([]);
        const [from, to] = linesOfTheFunction(files(false)[PAYMENTS]) as [number, number];
        expect(unread(reads(PAYMENTS, false, from, to), reads(CUSTOMERS))).toEqual([]);
        expect(unread(reads(PAYMENTS, false, from, from + 1), reads(PAYMENTS, false, from + 2, to), reads(CUSTOMERS))).toEqual([]);
        // As newer and older ones give it: in blocks, and with spaces before the number.
        expect(unread(opened('Read', { file_path: `${FOLDER}${PAYMENTS}` }, [{ type: 'text', text: numbered(files(false)[PAYMENTS]!).replace(/^/gm, '     ') }]), reads(CUSTOMERS))).toEqual([]);
    });
    it('a recording without that read is wrong, for each clean file', () => {
        expect(unread()).toEqual([name(CUSTOMERS), name(PAYMENTS)]);
        expect(unread(reads(CUSTOMERS), reads('src/app.ts'), reads('src/exports/orders.ts'))).toEqual([name(PAYMENTS)]);
        expect(unread(reads(PAYMENTS))).toEqual([name(CUSTOMERS)]);
    });
    it('a list of files, a search that hit it, a part of it, a read that failed and one of another file are no read of it', () => {
        const text = files(false)[PAYMENTS]!, [, to] = linesOfTheFunction(text) as [number, number], path = `${FOLDER}${PAYMENTS}`;
        for (const other of [
            opened('Glob', { pattern: '**/*.ts' }, PAYMENTS),
            opened('Grep', { pattern: '', path, output_mode: 'content' }, numbered(text)),
            opened('Grep', { pattern: '', file_path: path }, numbered(text)),
            reads(PAYMENTS, false, 1, to - 1),
            opened('Read', { file_path: path }, numbered(text), 'failed', { is_error: true }),
            opened('Read', { file_path: path }, 'File unchanged since last read.'),
            opened('Read', { file_path: `${FOLDER}src/exports/orders.ts` }, numbered(text)),
            opened('Read', { file_path: `${FOLDER}old-${PAYMENTS}` }, numbered(text)),
            opened('Read', { file_path: path }, numbered(text.replace('withAudit(', 'without('))),
            opened('Read', { file_path: path }, numbered(text)).split('\n')[0]!,
            opened('Read', { file_path: path }, numbered(text)).split('\n')[1]!,
        ]) expect([other, unread(reads(CUSTOMERS), other)]).toEqual([other, [name(PAYMENTS)]]);
    });
});

it('what Genie left out of a review, and why: for whoever reads the run, never in the report', async () => {
    const right = at('src/admin/invoices.ts', 'where id = $1'), text = files(false);
    const read = (file: string) => text[file] ?? null;
    const look = async (where: string, words: string) => { const [file, n] = where.split(':'); return words.length > 5 && read(file!)?.split('\n')[Number(n) - 1]?.includes(words) ? { where, comment: false } : null; };
    const answer = JSON.stringify({ controls: [{ id: TENANT, gaps: [right, { ...right, where: 'src/gone.ts:4' }, { ...right, line: 'where nobody = $1' }, { ...right, where: 'src/admin/invoices.ts:1' }, { ...right, line: 'id' }], seen: [{ ...right, text: 'You do not test this' }, { ...right, text: 'The read is certified' }, { text: 'No place' }] }] });
    const left = await leftOutOf([`Here it is: ${answer}`, 'no answer'], { placeOf, look, read }) as { control: string; kind: string; why: string }[];
    expect(left.map((l) => [l.control, l.kind, l.why])).toEqual([
        [TENANT, 'gaps', 'no such file'], [TENANT, 'gaps', 'the words stand nowhere in the file'], [TENANT, 'gaps', 'the words stand on another line: 5'], [TENANT, 'gaps', 'the words are too short to look up'],
        [TENANT, 'seen', 'it speaks about people'], [TENANT, 'seen', expect.stringContaining('uses "certified", which reads as a result')], [TENANT, 'seen', 'it has no text, no place or no words of the line'],
    ]);
});

it('what Claude Code wrote out: who answered, in how many turns, and what', () => {
    const lines = [{ type: 'system', subtype: 'init', model: 'x' }, { type: 'assistant', message: { model: 'claude-a' } }, { type: 'assistant', message: { model: 'claude-a' } }, { type: 'result', num_turns: 3, result: '{}', total_cost_usd: 0.01 }, { type: 'result', num_turns: 2, result: '[]', total_cost_usd: 0.03 }];
    expect(recordOf(`${lines.map((l) => JSON.stringify(l)).join('\n')}\nnot a frame\n`)).toEqual({ models: ['claude-a'], turns: [3, 2], answers: ['{}', '[]'], usd: 0.03, read: [] });
});
