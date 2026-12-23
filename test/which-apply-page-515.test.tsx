// @vitest-environment happy-dom
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ComplianceBridge } from '../src/core/compliance-view.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import { ComplianceFiles } from '../src/main/compliance-files.js';
import { ComplianceHost } from '../src/main/compliance-host.js';
import { complianceOwnAnswers } from '../src/main/compliance-protocol.js';
import { ComplianceBody } from '../src/renderer/components/CompliancePage.js';

/* TYNN #515, ON THE PAGE: an answer Genie found in the repo says in which file, and a person's says no such thing. */
let dir: string, box: HTMLDivElement, root: Root;
const at = (selector: string) => box.querySelector<HTMLElement>(selector);
const until = async (what: string, so: () => boolean) => {
    for (let i = 0; i < 200; i++) { if (so()) return; await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); }
    throw new Error(`never: ${what}. The page says: ${box.textContent?.slice(0, 600)}`);
};
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    dir = await mkdtemp(join(tmpdir(), 'genie-515-page-')); await mkdir(join(dir, '.ai', 'compliance'), { recursive: true });
    box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

it.each([['agent', 'src/pay.ts:2'], ['person', undefined]] as const)('an answer by: %s', async (by, where) => {
    await writeFile(join(dir, '.ai', 'compliance', 'profile.json'), JSON.stringify({ version: 1, answers: { 'Q-CARD-DATA': { answer: 'yes', by, on: '2026-12-20', seen_in: ['src/pay.ts:2'] } } }));
    const own = complianceOwnAnswers(new ComplianceHost({ folderOf: () => dir, today: () => '2026-12-23', files: new ComplianceFiles({ gitIgnored: async () => 'ignored' }) })) as Record<string, (args: unknown[], context?: CallContext) => Promise<never>>;
    const owner: CallContext = { connectionId: 'c', origin: 'relay', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'x' };
    const bridge: ComplianceBridge = { scope: (id) => own['compliance.scope']!([id], owner), record: (id, what) => own['compliance.record']!([id, what], owner), answer: (id, given) => own['compliance.answer']!([id, given], owner) };
    await act(async () => { root.render(<ComplianceBody bridge={bridge} workspaceId="shop" readOnly={null} />); });
    await until('the page is read', () => at('[data-compliance-ready]') !== null);
    await act(async () => { at('[data-obligation="OBL-PCI-DSS"] [data-action="toggle-obligation"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
    await until('its answer', () => at('[data-given="Q-CARD-DATA"]') !== null);
    expect(at('[data-given="Q-CARD-DATA"]')!.parentElement!.querySelector('[data-seen-in]')?.textContent).toBe(where);
});
