// @vitest-environment happy-dom
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claimsIn } from '../src/core/compliance/claims.js';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import type { ComplianceBridge } from '../src/core/compliance-view.js';
import { ComplianceBody } from '../src/renderer/components/CompliancePage.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { KeptPlace, KeptTabs } from '../src/renderer/kept-tabs.js';
import { complianceBridge } from './support/compliance-bridge.js';
import { reviews, TODAY, type Reviews } from './support/reviews.js';

/*
 * TYNN #517, ON THE PAGE: a person fills in what the evidence plan or the customer questionnaire needs, runs it, and reads the
 * result as columns that stay apart.
 */
const PLAN = 'builtin:evidence-plan', ASKED = 'builtin:customer-questionnaire';
let dir: string, box: HTMLDivElement, root: Root, g: Reviews;
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    registerAppIcons();
    dir = await mkdtemp(join(tmpdir(), 'genie-517p-'));
    await mkdir(join(dir, 'shop', 'src'), { recursive: true });
    await writeFile(join(dir, 'shop', 'src', 'auth.ts'), 'export const secondFactor = { required: true };\n');
    g = await reviews(dir);
    box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); await g.stop(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

const at = <E extends HTMLElement>(selector: string) => box.querySelector<E>(selector);
const until = async (what: string, so: () => boolean) => {
    for (let i = 0; i < 500; i++) { if (so()) return; await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); }
    throw new Error(`never: ${what}. The page says: ${box.textContent?.slice(0, 900)}`);
};
const click = async (selector: string) => { await until(`${selector} is there`, () => at(selector) !== null); await act(async () => { at(selector)!.click(); }); };
const fill = async (selector: string, value: string) => {
    await until(`${selector} is there`, () => at(selector) !== null);
    await act(async () => {
        const el = at<HTMLInputElement>(selector)!, own = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
        Object.getOwnPropertyDescriptor(own.prototype, 'value')!.set!.call(el, value);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
};
const card = (id: string) => `[data-review="${id}"]`;
const draw = async (bridge: ComplianceBridge = complianceBridge(g.host, g.runs), over: object = {}) => {
    await act(async () => { root.render(<ComplianceBody bridge={bridge} workspaceId="shop" {...over} />); });
    await click('[data-compliance-tab="runs"]');
};
const replies = async (...said: object[]) => { for (const [i, one] of said.entries()) { await until(`step ${i + 1}`, () => g.prompts.length === i + 1); await act(async () => { g.reply('wren', JSON.stringify(one)); }); } };
const cell = (row: string, column: string) => at(`[data-table-row="${row}"] [data-table-cell="${column}"]`)?.textContent ?? null;

describe('who fills in and runs it when the default agent cannot (Tynn #1551)', () => {
    const again = async (over: Parameters<typeof reviews>[1]) => { await g.stop(); g = await reviews(dir, over); await draw(); await until('the reviews are read', () => at(card(ASKED)) !== null); };

    it('another can: the form is offered, and names the agent that really gets it', async () => {
        await again({ provider: 'codex' });
        for (const id of [PLAN, ASKED]) {
            await click(`${card(id)} [data-action="fill-review"]`);
            await until('the form', () => at(`${card(id)} [data-action="run-review"]`) !== null);
            expect(at(`${card(id)} [data-action="run-review"]`)!.getAttribute('title')).toMatch(/^lark looks at the repo/);
        }
    });

    it('nobody can: no form is offered that could only be refused', async () => {
        await again({ provider: 'codex', second: 'codex' });
        expect(box.querySelectorAll('[data-review]').length).toBe(4);
        expect(box.querySelectorAll('[data-review] [data-action]').length).toBe(0);
    });
});

describe('the customer questionnaire', () => {
    it('a person pastes the questions, answers what they know, and reads implemented, planned and unverified apart', async () => {
        await draw();
        await click(`${card(ASKED)} [data-action="fill-review"]`);
        expect(at<HTMLButtonElement>(`${card(ASKED)} [data-action="run-review"]`)!.disabled).toBe(true);
        await fill(`${card(ASKED)} [data-form-questions] textarea, ${card(ASKED)} textarea`, '1. Do you ask for a second factor?\n2. Do you have a bug bounty?\n3. Are you SOC 2 compliant?');
        await until('the questions are counted', () => /3 questions/.test(at(card(ASKED))!.textContent!));
        expect(at(card(ASKED))!.textContent).toMatch(/sends nothing/i);
        await fill(`[data-form-question="2"] select`, 'planned');
        await fill(`[data-form-question="2"] input`, 'After the summer');
        await click(`${card(ASKED)} [data-action="run-review"]`);
        await until('it runs', () => at(`${card(ASKED)} [data-review-running]`) !== null);
        expect(at(`${card(ASKED)} textarea`)).toBeNull();
        await replies({ answers: [{ question: 1, implemented: [{ text: 'The sign-in asks for a second factor', where: 'src/auth.ts:1', line: 'required: true' }] }] });
        await click(`${card(ASKED)} [data-action="open-report"]`);
        await until('the report', () => at(`[data-report="${TODAY}-customer-questionnaire"]`) !== null);
        expect([cell('1', 'implemented'), cell('1', 'planned')]).toEqual([expect.stringMatching(/^Implemented.*\(src\/auth\.ts:1\)$/), expect.stringMatching(/^PlannedNothing listed$/)]);
        expect([cell('2', 'implemented'), cell('2', 'planned')]).toEqual(['ImplementedNothing listed', 'PlannedA person said: After the summer']);
        expect([cell('3', 'implemented'), cell('3', 'planned'), cell('3', 'unverified')]).toEqual(['ImplementedNothing listed', 'PlannedNothing listed', expect.stringMatching(/^Unverified.*does not mean that it is not done/)]);
        const page = at('[data-compliance-panel="findings"]')!;
        expect(page.textContent).toMatch(/Genie sends it to nobody/);
        // The one such word on the page is the customer's.
        expect(claimsIn(page.textContent!.replace('Are you SOC 2 compliant?', ''))).toEqual([]);
        expect(page.innerHTML).not.toMatch(/--success|bg-green|lucide-(?:circle-|square-|badge-|shield-)?check/);
    });

    it('a customer\'s words are text on the page: a tag or a link in them is shown, and is none', async () => {
        const evil = 'Do you log? <script>alert(1)</script> <img src=x onerror=alert(1)> [x](http://example.com) <b>now</b>';
        await draw();
        await click(`${card(ASKED)} [data-action="fill-review"]`);
        await fill(`${card(ASKED)} textarea`, evil);
        await click(`${card(ASKED)} [data-action="run-review"]`);
        await replies({ answers: [] });
        await click(`${card(ASKED)} [data-action="open-report"]`);
        await until('the report', () => at('[data-table-row="1"]') !== null);
        expect(at('[data-table-row="1"]')!.textContent).toContain(evil);
        expect(box.querySelector('script, img, b, a[href*="example.com"]')).toBeNull();
    });

    it('what was typed stays: after a refusal, on another tab, and for the next run', async () => {
        const words = 'Do you log?';
        await draw({ ...complianceBridge(g.host, g.runs), run: async () => ({ ok: false, reason: 'Another review is running.' }) });
        await click(`${card(ASKED)} [data-action="fill-review"]`);
        await fill(`${card(ASKED)} textarea`, words);
        await click(`${card(ASKED)} [data-action="run-review"]`);
        await until('the refusal', () => at(`${card(ASKED)} [data-review-refused]`) !== null);
        expect(at<HTMLTextAreaElement>(`${card(ASKED)} textarea`)!.value).toBe(words);
        await click('[data-compliance-tab="guides"]');
        await draw();
        await click(`${card(ASKED)} [data-action="fill-review"]`);
        expect(at<HTMLTextAreaElement>(`${card(ASKED)} textarea`)!.value).toBe(words);
        await click(`${card(ASKED)} [data-action="run-review"]`);
        await replies({ answers: [] });
        await until('it ended', () => at(`${card(ASKED)} [data-action="open-report"]`) !== null);
        await click(`${card(ASKED)} [data-action="fill-review"]`);
        expect(at<HTMLTextAreaElement>(`${card(ASKED)} textarea`)!.value).toBe(words);
    });
});

describe('kept while the person is elsewhere (Tynn #1290)', () => {
    it('what was typed is still there after another tab of the workspace, in the form it was typed in, and another workspace has none of it', async () => {
        const bridge = complianceBridge(g.host, g.runs), area = `${card(ASKED)} textarea`;
        const show = async (id: string | null) => { await act(async () => { root.render(
            <KeptTabs keep={() => true} draw={(ws) => <ComplianceBody bridge={bridge} workspaceId={ws} />}>{id === null ? <p>elsewhere</p> : <KeptPlace key={id} id={id} />}</KeptTabs>,
        ); }); };
        await show('shop');
        await click('[data-compliance-tab="runs"]');
        await click(`${card(ASKED)} [data-action="fill-review"]`);
        await fill(area, 'Do you log?');
        await show(null);
        expect(at(area)).toBeNull();
        await show('other');
        await click('[data-compliance-tab="runs"]');
        await click(`${card(ASKED)} [data-action="fill-review"]`);
        expect(at<HTMLTextAreaElement>(area)!.value).toBe('');
        await show('shop');
        expect(at<HTMLTextAreaElement>(area)!.value).toBe('Do you log?');
    });
});

describe('the evidence plan', () => {
    const card_ = card(PLAN), pci = SHIPPED.obligations.find((o) => o.id === 'OBL-PCI-DSS')!;
    it('a person chooses controls, those that apply first, and says who has one in hand; the plan has a card for each', async () => {
        expect(await g.host.answer('shop', Object.fromEntries(pci.questions.map((q) => [q.id, 'yes'])), 'person')).toMatchObject({ ok: true });
        const scope = await g.host.scope('shop');
        if (!scope.ok) throw new Error(scope.reason);
        const applies = scope.scope.work.filter((w) => w.kind === 'controls' && w.standing === 'applies').map((w) => w.id as string);
        expect(applies.length).toBeGreaterThan(0);
        await draw();
        await click(`${card_} [data-action="fill-review"]`);
        await until('the controls', () => at('[data-form-control]') !== null);
        expect([...box.querySelectorAll('[data-form-control]')].slice(0, applies.length).map((e) => e.getAttribute('data-form-control'))).toEqual(applies);
        expect(at<HTMLButtonElement>(`${card_} [data-action="run-review"]`)!.disabled).toBe(true);
        await click(`${card_} [data-action="choose-applying"]`);
        expect(box.querySelectorAll('[data-form-control] input[type="checkbox"]:checked').length).toBe(applies.length);
        // Only the first and the last stay.
        for (const id of applies.slice(1, -1)) await click(`[data-form-control="${id}"] input[type="checkbox"]`);
        const [one, two] = [applies[0]!, applies.at(-1)!];
        await fill(`[data-form-owner="${one}"] input, input[data-form-owner="${one}"]`, 'Office manager');
        await click(`${card_} [data-action="run-review"]`);
        await replies({ controls: [] });
        await click(`${card_} [data-action="open-report"]`);
        await until('the plan', () => at(`[data-report="${TODAY}-evidence-plan"]`) !== null);
        expect([...box.querySelectorAll('[data-table-row]')].map((e) => e.getAttribute('data-table-row')).sort()).toEqual([one, two].sort());
        const record = SHIPPED.controls.find((c) => c.id === one)!;
        expect(cell(one, 'owner')).toBe('OwnerOffice manager');
        expect(cell(two, 'owner')).toMatch(/Not named yet/);
        expect(cell(one, 'evidence')).toContain(record.evidence);
        expect(cell(one, 'cadence')).toBe(`How often (a proposal)${record.cadence}`);
        expect(claimsIn(at('[data-compliance-panel="findings"]')!.textContent!)).toEqual([]);
    });

    it('one that only reads the page is offered neither; the phone has targets a thumb can hit', async () => {
        await draw(undefined, { readOnly: 'You can only read here.' });
        await until('the reviews', () => at(card_) !== null);
        expect(at('[data-action="fill-review"]')).toBeNull();
        await draw(undefined, { readOnly: null, touch: true });
        await click(`${card_} [data-action="fill-review"]`);
        await until('the controls', () => at('[data-form-control]') !== null);
        for (const sel of [`${card_} [data-action="run-review"]`, '[data-form-control]']) expect(at(sel)!.className).toContain('min-h-11');
    });
});
