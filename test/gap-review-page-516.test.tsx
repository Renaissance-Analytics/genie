// @vitest-environment happy-dom
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claimsIn } from '../src/core/compliance/claims.js';
import { ComplianceBody } from '../src/renderer/components/CompliancePage.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { complianceBridge } from './support/compliance-bridge.js';
import { reviews, TODAY, type Reviews } from './support/reviews.js';

/*
 * TYNN #516, ON THE PAGE: a person runs the repo gap review and reads it. The gap is on top and open, with its file and line; what
 * was not found reads as that; every other control is one click away and says that it was not assessed.
 */
const FLOW = 'builtin:repo-gap-review';
let dir: string, box: HTMLDivElement, root: Root, g: Reviews;
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    registerAppIcons();
    dir = await mkdtemp(join(tmpdir(), 'genie-516p-'));
    await mkdir(join(dir, 'shop', 'src'), { recursive: true });
    await writeFile(join(dir, 'shop', 'src', 'orders.ts'), "export const orderById = (id: string) => db.query('select * from orders where id = $1', [id]);\n");
    g = await reviews(dir);
    box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); await g.stop(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

const at = (selector: string) => box.querySelector<HTMLElement>(selector);
const until = async (what: string, so: () => boolean) => {
    for (let i = 0; i < 500; i++) { if (so()) return; await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); }
    throw new Error(`never: ${what}. The page says: ${box.textContent?.slice(0, 900)}`);
};
const click = async (selector: string) => { await until(`${selector} is there`, () => at(selector) !== null); await act(async () => { at(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); }); };
const finding = (id: string) => at(`[data-finding="${id}"]`)!;
const card = `[data-review="${FLOW}"]`;

describe('the repo gap review on the page', () => {
    it('six steps, then the gap first and open, and nothing that was not found reads as not done', async () => {
        await act(async () => { root.render(<ComplianceBody bridge={complianceBridge(g.host, g.runs)} workspaceId="shop" />); });
        await click('[data-compliance-tab="runs"]');
        await click(`${card} [data-action="run-review"]`);
        await until('the first step', () => /Step 1 of 6/.test(at(`${card} [data-review-running]`)?.textContent ?? ''));
        const answer = JSON.stringify({ controls: [
            { id: 'CTRL-TENANT-01', gaps: [{ text: 'This query reads an order by its id, without the tenant', where: 'src/orders.ts:1', line: 'where id = $1' }] },
            { id: 'CTRL-APP-02', not_found: [1] },
        ] });
        for (let step = 1; step <= 6; step++) { await until(`step ${step}`, () => g.prompts.length === step); await act(async () => { g.reply('wren', answer); }); }
        await click(`${card} [data-action="open-report"]`);
        await until('the report', () => at(`[data-report="${TODAY}-repo-gap-review"]`) !== null);
        const all = [...box.querySelectorAll('[data-finding]')];
        expect([all.length, all[0]!.getAttribute('data-finding')]).toEqual([27, 'CTRL-TENANT-01']);
        expect(finding('CTRL-TENANT-01').textContent).toMatch(/Gap seen in the repo.*Gaps seen.*without the tenant \(src\/orders\.ts:1\).*Ask a person.*What would show it:/);
        // The others say how they stand, and the rest of them is one click away.
        expect(finding('CTRL-APP-02').textContent).toMatch(/Not seen in the repo$/);
        await click('[data-finding="CTRL-APP-02"] [data-action="toggle-finding"]');
        expect(finding('CTRL-APP-02').textContent).toMatch(/Looked for, not found in the repo.*Scanner steps in CI/);
        expect(finding('CTRL-IAM-02').textContent).toMatch(/Not assessed: needs a person$/);
        const page = at('[data-compliance-panel="findings"]')!;
        expect(page.textContent).toMatch(/not found can be there under another name, or be done elsewhere/);
        // What Genie did not look at is said where the report says it (Tynn #1432): one written before that does not say it, and nor does the page.
        expect(at('[data-report-not-looked]')?.textContent).toBe('Not looked at: files that git ignores, and what Genie writes for itself.');
        expect(page.textContent).not.toMatch(/\bMissing\b|\bpass(?:es|ed)?\b|\bscore\b/i);
        expect(claimsIn(page.textContent!)).toEqual([]);
        expect(page.innerHTML).not.toMatch(/--success|bg-green|lucide-(?:circle-|square-|badge-|shield-)?check/);
        const file = join(dir, 'shop', '.ai', 'compliance', 'reports', `${TODAY}-repo-gap-review.md`);
        await writeFile(file, (await readFile(file, 'utf8')).replace('Not looked at: files that git ignores, and what Genie writes for itself.', ''));
        await click('[data-compliance-tab="runs"]');
        await click(`${card} [data-action="open-report"]`);
        await until('it is read again', () => at(`[data-report="${TODAY}-repo-gap-review"]`) !== null && at('[data-report-not-looked]') === null);
    });
});
