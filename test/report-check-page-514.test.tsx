// @vitest-environment happy-dom
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ComplianceBody } from '../src/renderer/components/CompliancePage.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { complianceBridge } from './support/compliance-bridge.js';
import { reviews, type Reviews } from './support/reviews.js';

/*
 * A REPORT IS CHECKED FOR KEYS BEFORE IT IS SAVED (Tynn #514), ON THE PAGE: what was left out is a warning on a line of its own, and
 * its place opens the file. The key here is made up, and put together here, so no scanner takes it for one.
 */
const FLOW = 'builtin:repo-gap-review', card = `[data-review="${FLOW}"]`;
const KEY = ['AK', 'IA', 'ABCDEFGHIJKLMNOP'].join('');
let dir: string, box: HTMLDivElement, root: Root, g: Reviews;
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    registerAppIcons();
    dir = await mkdtemp(join(tmpdir(), 'genie-514p-'));
    await mkdir(join(dir, 'shop', 'src'), { recursive: true });
    await writeFile(join(dir, 'shop', 'src', 'pay.ts'), 'export const id = 1;\nexport const pay = (n: number) => send(n);\n');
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
/** A gap review whose one finding says this, read on the page. */
async function read(text: string, onOpenFile?: (path: string, line?: number) => void) {
    await act(async () => { root.render(<ComplianceBody bridge={complianceBridge(g.host, g.runs)} workspaceId="shop" onOpenFile={onOpenFile} />); });
    await click('[data-compliance-tab="runs"]');
    await click(`${card} [data-action="run-review"]`);
    for (let step = 1; step <= 6; step++) {
        await until(`step ${step}`, () => g.prompts.length === step);
        await act(async () => { g.reply('wren', JSON.stringify({ controls: step === 1 ? [{ id: 'CTRL-APP-01', gaps: [{ text, where: 'src/pay.ts:2', line: 'send(n)' }] }] : [] })); });
    }
    await click(`${card} [data-action="open-report"]`);
    await until('the report', () => at('[data-report]') !== null);
}

describe('a finding whose words were left out, on the page', () => {
    it('is a warning on a line of its own, and its place opens the file at its line', async () => {
        const opened: unknown[] = [];
        await read(`It uses ${KEY}`, (...given) => { opened.push(given); });
        const note = at('[data-report-left-out]')!;
        expect(note.textContent).toBe('Genie left out the words of one finding, because they may hold a secret: src/pay.ts:2.');
        expect(note.className).toContain('--warning');
        expect(note.querySelector('svg')).not.toBeNull();
        expect(at('[data-report-not-looked]')!.textContent).not.toMatch(/left out/);
        expect(box.innerHTML).not.toContain(KEY);
        await click('[data-report-left-out] [data-action="open-place"]');
        expect(opened).toEqual([['src/pay.ts', 2]]);
    });

    it('is only words where no file can be opened', async () => {
        await read(`It uses ${KEY}`);
        expect(at('[data-report-left-out]')!.textContent).toMatch(/: src\/pay\.ts:2\.$/);
        expect(at('[data-action="open-place"]')).toBeNull();
    });

    it('is not there when nothing was left out', async () => {
        await read('A payment is sent without a limit');
        expect(at('[data-report-left-out]')).toBeNull();
    });
});
