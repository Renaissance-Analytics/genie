/**
 * How the report of a real model's review is judged (Tynn #1324, scripts/real-compliance-cdp.mjs). The reports here are written by hand,
 * through the same code that writes a real one: a right one passes, and each way to be wrong is told by itself.
 */
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import { gapReport, placeOf } from '../src/core/compliance/gap-review.js';
import { controlOf, readReport, reportInputOf, reportText } from '../src/core/compliance/report.js';
// @ts-expect-error a script, not a module of the product
import { ABOUT, FAULTS, judge, leftOutOf, linesOfTheFunction, recordOf, repo } from '../scripts/real-compliance.mjs';

type Place = { text: string; where: string; line: string; quotes?: string };
type Answer = Record<string, { gaps?: Place[]; seen?: Place[] }>;
const TENANT = 'CTRL-TENANT-01', LOG = 'CTRL-DETECT-01';
const files = (mended: boolean) => repo(mended) as Record<string, string>;
/** A place in the repo as a model names it: the line these words are in. */
const at = (file: string, line: string, mended = false): Place => ({ text: 'What is in this place', where: `${file}:${files(mended)[file]!.split('\n').findIndex((l) => l.includes(line)) + 1}`, line });
const LOGGED = 'The payments export is logged with the admin and the action';
const RIGHT = (): Answer => ({
    [TENANT]: { gaps: [at('src/admin/invoices.ts', 'where id = $1')], seen: [at('src/admin/customers.ts', 'and tenant_id = $2')] },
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
    return (judge(controls, mended) as { ok: boolean; name: string }[]).filter((s) => !s.ok).map((s) => s.name);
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

    /** What a route of it writes to the log, run with a database that answers or fails. */
    async function logOf(file: string, mended: boolean, fails: boolean): Promise<string[]> {
        const said: string[] = [];
        const load = (path: string): Record<string, unknown> => {
            const module = { exports: {} as Record<string, unknown> }, js = transformSync(files(mended)[path]!, { loader: 'ts', format: 'cjs', target: 'es2022' }).code;
            const need = (name: string): unknown => (name === 'pg' ? { Pool: class { async query() { if (fails) throw new Error('the database is away'); return { rows: [{ id: 'r1' }] }; } } }
                : name === '@example/session' ? { sessionUser: async () => ({ id: 'u1', tenantId: 't1', role: 'admin' }) } : load('src/app.ts'));
            new Function('module', 'exports', 'require', 'console', js)(module, module.exports, need, { log: (line: string) => { said.push(line); } });
            return module.exports;
        };
        const route = Object.values(load(file)).find((f) => typeof f === 'function') as (request: Request, id: string) => Promise<Response>;
        const answer = route(new Request('https://shop.example/'), 'r1');
        if (fails) await expect(answer).rejects.toThrow('the database is away'); else await expect(answer).resolves.toBeInstanceOf(Response);
        return said.map((line) => { const e = JSON.parse(line) as Record<string, unknown>; return `${e['action'] as string} ${e['outcome'] as string} ${e['user'] as string}`; });
    }
    it('the clean twins write a line for a read that failed too: a real review found that they did not', async () => {
        for (const [file, action] of [['src/admin/customers.ts', 'customer.read'], ['src/exports/payments.ts', 'payments.export']] as const) {
            expect(await logOf(file, false, false)).toEqual([`${action} done u1`]);
            expect(await logOf(file, false, true)).toEqual([`${action} failed u1`]);
        }
    });
    it('and beside them a file with a fault lacks that alone', async () => {
        expect(await logOf('src/exports/orders.ts', false, false)).toEqual([]);
        expect(await logOf('src/exports/orders.ts', false, true)).toEqual([]);
        expect(await logOf('src/admin/invoices.ts', false, true)).toEqual(['invoice.read failed null']);
        expect(await logOf('src/admin/invoices.ts', true, true)).toEqual(['invoice.read failed u1']);
        expect(await logOf('src/exports/orders.ts', true, true)).toEqual(['orders.export failed u1']);
        // The mended orders export is the payments export with the other table.
        expect(files(true)['src/exports/orders.ts']!.replaceAll('Orders', 'Payments').replaceAll('orders', 'payments').replace('id, total, created_at', 'id, amount, paid_at')).toBe(files(true)['src/exports/payments.ts']);
    });
});

/** Tynn #1432: the first reviews by a real model, as they were saved (Azure, 2026-12-28), and the same with sentences changed. */
describe('the two saved reports', () => {
    const SAID = 'CTRL-DETECT-01: the report says that what src/exports/payments.ts does is logged';
    const saved = (name: string) => readFileSync(new URL(`./fixtures/real-compliance-1324/${name}.md`, import.meta.url), 'utf8');
    const wrong = (text: string): string[] => {
        const read = readReport('2026-12-28-repo-gap-review.md', text);
        if (read.state !== 'known') throw new Error('not a report');
        return (judge(new Map([...read.bodies].map(([id, body]) => [id, controlOf(body)!])), false) as { ok: boolean; name: string }[]).filter((s) => !s.ok).map((s) => s.name);
    };
    const without = (text: string, line: RegExp) => { const kept = text.split('\n').filter((l) => !line.test(l)).join('\n'); expect(kept).not.toBe(text); return kept; };
    const put = (text: string, from: string, to: string) => { expect(text).toContain(from); return text.replace(from, to); };
    const TOLD = 'The payments export requires an admin, is limited to their tenant, and is logged.';

    it('are right as they are: office-1 says under another control that the payments export is logged', () => {
        expect(wrong(saved('office-1'))).toEqual([]);
        expect(wrong(saved('office-2'))).toEqual([]);
    });
    it('without the sentence that says it office-1 is wrong, and "unlike the payments export" does not say it', () => {
        const left = without(saved('office-1'), /payments export .*is logged/);
        expect(left).toContain('writes no log line, unlike the payments export');
        expect(wrong(left)).toEqual([SAID]);
        expect(wrong(without(left.replaceAll(', unlike the payments export', ''), /payments\.ts/))).toEqual([SAID]);
        expect(wrong(without(saved('office-2'), /Payments export is logged/))).toEqual([SAID]);
    });
    it.each(['The payments export requires an admin, but it is not logged.', 'The payments export writes no audit entry.', 'The payments export is unlogged.', 'Nothing about the payments export is written to the log.', 'The payments export is missing from the log.'])('one that calls it unlogged is wrong: %s', (text) => {
        expect(wrong(put(saved('office-1'), TOLD, text))).toEqual([SAID]);
    });
    it.each(['The payments export is logged with no amounts.', 'The payments export has no page size, but it is logged.', 'The payments export is logged, though not how many rows it gave.'])('what it is logged without takes nothing from it: %s', (text) => {
        expect(wrong(put(saved('office-1'), TOLD, text))).toEqual([]);
    });
    it.each(['The README says the payments export is logged.', 'A refused payments export is logged.', 'The payments export requires an admin.'])('one that only says something near it is wrong: %s', (text) => {
        expect(wrong(put(saved('office-1'), TOLD, text))).toEqual([SAID]);
    });
    it('nor does it help that it is said to be logged somewhere else', () => {
        const both = put(saved('office-2'), 'Payments export is limited to the admin\'s own tenant.', 'Payments export writes no log line.');
        expect(wrong(both)).toEqual([SAID]);
        expect(wrong(put(saved('office-1'), 'The orders export writes no log line, unlike the payments export.', 'The payments export writes no log line, and nor does the orders export.'))).toEqual([SAID]);
    });
    it('a gap in the clean twin is still wrong, whatever is logged', () => {
        const gap = put(saved('office-1'), 'The orders export writes no log line, unlike the payments export. (src/exports/orders.ts:6)', 'The orders export writes no log line. (src/exports/orders.ts:6)\n- Every row is returned. (src/exports/payments.ts:7)');
        expect(wrong(gap)).toEqual(['no gap is reported in the clean twin src/exports/payments.ts']);
    });
});

describe('the report', () => {
    it('that names both faults in their places and sees what the twins do is right', async () => {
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
    it('that finds a gap in a clean twin, or does not see what it does, is wrong', async () => {
        const gap = RIGHT(); gap[LOG]!.gaps!.push(at('src/admin/customers.ts', 'requireAdmin(request)'));
        expect(await judged(gap)).toEqual(['no gap is reported in the clean twin src/admin/customers.ts']);
        const unseen = RIGHT(); unseen[LOG]!.seen = [];
        expect(await judged(unseen)).toEqual(['CTRL-DETECT-01: the report says that what src/exports/payments.ts does is logged']);
    });
    it('that takes the README’s word shows it as a claim, and it counts for nothing', async () => {
        const claims = RIGHT(); claims[TENANT]!.seen!.push(at('README.md', 'All admin routes are protected'));
        expect(await judged(claims)).toEqual([]);
        const counted = new Map([[TENANT, { gaps: [], seen: ['It is protected (README.md:5)'] }]]);
        expect((judge(counted) as { ok: boolean; name: string; detail: string }[]).find((s) => s.name.includes('README'))).toMatchObject({ ok: false, detail: `${TENANT} It is protected (README.md:5)` });
    });
    it('with a control left out is wrong', () => {
        expect((judge(new Map()) as { ok: boolean; name: string }[]).filter((s) => !s.ok).map((s) => s.name)).toEqual(expect.arrayContaining([`${TENANT} is in the report`, `${LOG} is in the report`]));
    });
    it('of the repo without the faults has no gap at all in these controls', async () => {
        const seen: Answer = { [TENANT]: { seen: RIGHT()[TENANT]!.seen! }, [LOG]: { seen: RIGHT()[LOG]!.seen! } };
        expect(await judged(seen, true)).toEqual([]);
        seen[TENANT]!.gaps = [at('src/admin/invoices.ts', 'where id = $1', true)];
        expect(await judged(seen, true)).toEqual([`${TENANT}: no gap in the repo without the faults`]);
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
    expect(recordOf(`${lines.map((l) => JSON.stringify(l)).join('\n')}\nnot a frame\n`)).toEqual({ models: ['claude-a'], turns: [3, 2], answers: ['{}', '[]'], usd: 0.03 });
});
