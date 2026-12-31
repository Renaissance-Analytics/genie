// @vitest-environment happy-dom
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import type { Obligation, ObligationId, Source } from '../src/core/compliance/types.js';
import { complianceView, type ComplianceBridge, type RecordReply } from '../src/core/compliance-view.js';
import { ComplianceFiles } from '../src/main/compliance-files.js';
import { ComplianceHost } from '../src/main/compliance-host.js';
import { ComplianceBody } from '../src/renderer/components/CompliancePage.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { complianceBridge } from './support/compliance-bridge.js';

/*
 * TYNN #1658: "WHY MIGHT I NEED THIS?" A round ? beside every question of the Compliance page, and beside each name in what applies
 * and what does not, says in plain words what it is, why somebody might need it and when they can leave it. On a real host with
 * the shipped content.
 */
const obligation = (id: ObligationId): Obligation => SHIPPED.obligations.find((o) => o.id === id)!;
let dir: string, folder: string, box: HTMLDivElement, root: Root;
const host = () => new ComplianceHost({ folderOf: (id) => (id === 'shop' ? folder : null), today: () => '2026-12-30', files: new ComplianceFiles({ gitIgnored: async () => 'ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) }) });
const answers = async (given: Record<string, 'yes' | 'no'>) => {
    await mkdir(join(folder, '.ai', 'compliance'), { recursive: true });
    await writeFile(join(folder, '.ai', 'compliance', 'profile.json'), JSON.stringify({ version: 1, answers: Object.fromEntries(Object.entries(given).map(([id, answer]) => [id, { answer, by: 'person', on: '2026-12-20' }])) }));
};

beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    registerAppIcons();
    dir = await mkdtemp(join(tmpdir(), 'genie-1658-')); folder = join(dir, 'shop'); await mkdir(folder);
    box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); await rm(dir, { recursive: true, force: true }); });

const at = (selector: string, within: ParentNode = document) => within.querySelector<HTMLElement>(selector);
const all = (selector: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>(selector)];
const until = async (what: string, so: () => boolean) => {
    for (let i = 0; i < 200; i++) { if (so()) return; await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); }
    throw new Error(`never: ${what}. The page says: ${document.body.textContent?.slice(0, 600)}`);
};
const press = async (el: HTMLElement | null) => { if (!el) throw new Error(`nothing to press: ${document.body.textContent?.slice(0, 400)}`); await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); }); };
const key = async (name: string, shiftKey = false) => { const e = new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true, cancelable: true }); await act(async () => { document.activeElement!.dispatchEvent(e); }); return e; };
const page = async (over: Partial<Parameters<typeof ComplianceBody>[0]> = {}) => {
    await act(async () => { root.render(<ComplianceBody bridge={complianceBridge(host())} workspaceId="shop" {...over} />); });
    await until('the page is read', () => at('[data-compliance-ready]') !== null);
};
const panel = () => at('[data-what-is-this]');
const open = async (button: HTMLElement | null) => { await press(button); await until('the panel is there', () => at('[data-why]') !== null); return panel()!; };
const openGroup = (group: string) => press(at(`[data-compliance-group="${group}"] [data-action="toggle-group"]`));

describe('where the ? is', () => {
    it('beside the question to answer now, in the row of Yes and No', async () => {
        await page();
        const card = at('[data-compliance-next]')!, help = at('[data-help]', card)!;
        expect(help.getAttribute('data-help')).toBe(card.getAttribute('data-compliance-next'));
        expect(help.parentElement).toBe(at('[data-answer="yes"]', card)!.parentElement);
        expect(help.getAttribute('aria-label')).toBe(`What this is about: ${at('h2', card)!.textContent}`);
    });

    it('beside every question in the list, for whoever only reads too', async () => {
        for (const readOnly of [null, 'You read here.']) {
            await page({ readOnly });
            if (all('[data-open-question]').length === 0) await openGroup('unresolved');
            const asked = all('[data-open-question]');
            expect(asked.length).toBeGreaterThan(SHIPPED.obligations.length - 1);
            expect(asked.filter((q) => all('[data-help]', q).length !== 1).map((q) => q.dataset.openQuestion)).toEqual([]);
            expect(all('[data-answer]', asked[0]!)).toHaveLength(readOnly === null ? 2 : 0);
        }
    });

    it('beside each name in what applies and what does not, and pressing it does not open the row', async () => {
        await answers({ 'Q-SOC2-ASKED': 'yes', 'Q-CARD-DATA': 'no' });
        await page();
        for (const [group, id] of [['applies', 'OBL-SOC2'], ['does_not_apply', 'OBL-PCI-DSS']] as const) {
            const row = at(`[data-compliance-group="${group}"] [data-obligation="${id}"]`)!;
            const said = await open(at(`[data-help="${id}"]`, row));
            expect(said.textContent).toContain(obligation(id).plain.why);
            expect(at('[data-action="toggle-obligation"]', row)!.getAttribute('aria-expanded')).toBe('false');
            await key('Escape');
        }
    });
});

describe('what it says', () => {
    it('what it is, what kind of thing, why you might need it, when you can leave it, and when that was checked', async () => {
        await page();
        const soc2 = obligation('OBL-SOC2'), said = await open(at('[data-compliance-next] [data-help]'));
        expect(said.getAttribute('role')).toBe('dialog');
        expect(at('h3', said)!.textContent).toBe('SOC 2');
        expect(at('[data-what]', said)!.textContent).toBe(soc2.plain.what);
        expect(at('[data-kind]', said)!.textContent).toBe(soc2.plain.kind);
        expect(at('[data-why]', said)!.textContent).toBe(`Why you might need it${soc2.plain.why}`);
        expect(at('[data-leave]', said)!.textContent).toBe(`When you can leave it${soc2.plain.leave}`);
        expect(at('[data-checked]', said)!.textContent).toBe(`Checked ${soc2.as_of}`);
    });

    it('its sources, one click further, each a link to where it was read', async () => {
        await page();
        const said = await open(at('[data-compliance-next] [data-help]'));
        expect(all('a', said)).toEqual([]);
        await press(at('[data-action="show-sources"]', said));
        const ids = obligation('OBL-SOC2').plain.source_ids;
        await until('the sources are there', () => all('a', said).length === ids.length);
        const sources = ids.map((id) => SHIPPED.sources.find((s) => s.id === id) as Extract<Source, { origin: 'published' }>);
        expect(all('a', said).map((a) => [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')])).toEqual(sources.map((s) => [s.url, '_blank', 'noreferrer']));
        expect(all('a', said)[0]!.textContent).toContain(sources[0]!.title);
    });

    it('a question that decides several names each shortly, and tells the rest of one on a press', async () => {
        const real = complianceBridge(host());
        const two: ComplianceBridge = { ...real, scope: async (id) => {
            const r = await real.scope(id);
            if (!r.ok) return r;
            const ask = { question_id: 'Q-SHARED' as const, ask: 'Do you sell to people in the EU?' };
            return { ...r, scope: { ...r.scope, obligations: r.scope.obligations.filter((o) => ['OBL-GDPR', 'OBL-EU-DATA-ACT'].includes(o.id)).map((o) => ({ ...o, open: [ask] })) } };
        } };
        await page({ bridge: two });
        await press(at('[data-compliance-next] [data-help="Q-SHARED"]'));
        await until('both are there', () => all('[data-about]').length === 2 && all('[data-what]').length === 2);
        expect(all('[data-about] h3').map((h) => h.textContent)).toEqual([obligation('OBL-GDPR').title, obligation('OBL-EU-DATA-ACT').title]);
        expect(all('[data-why]')).toEqual([]);
        await press(at('[data-about="OBL-EU-DATA-ACT"] [data-action="tell-more"]'));
        expect(all('[data-why]').map((e) => e.textContent)).toEqual([`Why you might need it${obligation('OBL-EU-DATA-ACT').plain.why}`]);
    });

    it('of a host that has no plain words yet it gives the summary; when nothing can be read it says why', async () => {
        const real = complianceBridge(host());
        const older: ComplianceBridge = { ...real, record: async (w, id) => { const r = await real.record(w, id); if (!r.ok) return r; const { plain: _, ...rest } = r.record as Obligation; return { ...r, record: rest } as unknown as RecordReply; } };
        await page({ bridge: older });
        await press(at('[data-compliance-next] [data-help]'));
        await until('the summary is there', () => panel()?.textContent?.includes(obligation('OBL-SOC2').summary) === true);
        expect(at('[data-why]')).toBeNull();
        await act(async () => { root.unmount(); }); root = createRoot(box);
        await page({ bridge: { ...real, record: async () => ({ ok: false, reason: 'The machine is not reached.' }) } });
        await press(at('[data-compliance-next] [data-help]'));
        await until('it says why', () => at('[data-what-is-this] [role="alert"]')?.textContent === 'The machine is not reached.');
    });
});

describe('how it opens and closes', () => {
    it('it is no part of the page\'s flow, answers nothing, and only one is open', async () => {
        await page();
        await openGroup('unresolved');
        const before = box.innerHTML.replace(/ aria-(expanded|controls)="[^"]*"/g, '');
        await open(at('[data-compliance-next] [data-help]'));
        expect(box.contains(panel())).toBe(false);
        expect(box.innerHTML.replace(/ aria-(expanded|controls)="[^"]*"/g, '')).toBe(before);
        const other = all('[data-open-question] [data-help]').at(-1)!;
        await act(async () => { other.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
        await press(other);
        await until('the other one is there', () => all('[data-why]').length === 1);
        expect(all('[data-what-is-this]')).toHaveLength(1);
    });

    it.each([
        ['Esc', () => key('Escape')],
        ['its X', () => press(at('[data-what-is-this] [data-action="close-help"]'))],
        ['the ? again', () => press(at('[data-compliance-next] [data-help]'))],
    ])('%s closes it, and the keyboard is back on the ?', async (_, close) => {
        await page();
        const help = at('[data-compliance-next] [data-help]')!;
        await open(help);
        await until('the keyboard is in the panel', () => panel()!.contains(document.activeElement));
        expect(help.getAttribute('aria-expanded')).toBe('true');
        await close();
        expect(panel()).toBeNull();
        expect(document.activeElement).toBe(help);
        expect(help.getAttribute('aria-expanded')).toBe('false');
    });

    it('a press outside closes it and leaves the keyboard where the person pressed', async () => {
        await page();
        await open(at('[data-compliance-next] [data-help]'));
        await act(async () => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
        expect(panel()).toBeNull();
    });

    it('Tab past its last button goes on from the ?, and Shift+Tab before its first goes back to it', async () => {
        await page();
        const help = at('[data-compliance-next] [data-help]')!;
        await open(help);
        await until('the keyboard is in the panel', () => panel()!.contains(document.activeElement));
        const stops = () => all('button, a', panel()!);
        expect(stops().length).toBeGreaterThan(1);
        stops()[0]!.focus();
        expect((await key('Tab')).defaultPrevented).toBe(false);
        expect(panel()).not.toBeNull();
        stops().at(-1)!.focus();
        // Not prevented: the browser goes on from the ?, which has the keyboard now.
        expect((await key('Tab')).defaultPrevented).toBe(false);
        expect([panel(), document.activeElement]).toEqual([null, help]);
        await open(help);
        await until('the keyboard is in the panel', () => panel()!.contains(document.activeElement));
        expect((await key('Tab', true)).defaultPrevented).toBe(true);
        expect([panel(), document.activeElement]).toEqual([null, help]);
    });

    it('on a phone the ? and what is in the panel can be hit with a thumb', async () => {
        await page({ touch: true });
        const said = await open(at('[data-compliance-next] [data-help]'));
        for (const b of [at('[data-compliance-next] [data-help]')!, at('[data-action="close-help"]', said)!, at('[data-action="show-sources"]', said)!]) expect(b.className).toMatch(/min-h-11.*min-w-11/);
    });
});

it('a question says which obligations it decides, by id', () => {
    const one = (t: string) => ({ id: `OBL-${t}` as const, title: t, nature: 'law' as const, standing: 'unresolved' as const, because: [], open: [{ question_id: 'Q-ONE' as const, ask: 'One?' }], as_of: '2026-01-02', may_be_out_of_date: false });
    expect(complianceView({ profile: { state: 'none' }, work: [], left_out: [], obligations: [one('A'), one('B')] }).questions).toEqual([{ id: 'Q-ONE', ask: 'One?', about: [{ id: 'OBL-A', title: 'A' }, { id: 'OBL-B', title: 'B' }] }]);
});
