// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claimsIn } from '../src/core/compliance/claims.js';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import type { NotAClaim } from '../src/core/compliance/types.js';
import { complianceView, nextQuestion, type AskedQuestion, type ComplianceBridge } from '../src/core/compliance-view.js';
import { mobileHash, mobileView } from '../src/core/mobile.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, type ServerConnection } from '../src/core/remote-protocol.js';
import { parseRoute } from '../src/core/route.js';
import { routeInScope, type WindowScope } from '../src/core/workspace-window.js';
import { ComplianceFiles } from '../src/main/compliance-files.js';
import { ComplianceHost } from '../src/main/compliance-host.js';
import { complianceOwnAnswers } from '../src/main/compliance-protocol.js';
import { buildHostApi } from '../src/main/host-api.js';
import { hostRemoteApi } from '../src/main/remote-access-host.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { EMPTY_SNAPSHOT, SERVABLE, type GenieSnapshot } from '../src/renderer/bridge.js';
import { ComplianceBody, ComplianceTab } from '../src/renderer/components/CompliancePage.js';
import { MobileShell } from '../src/renderer/components/MobileShell.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { Shell } from '../src/renderer/Shell.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { complianceBridge } from './support/compliance-bridge.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';

/*
 * TYNN #518: THE COMPLIANCE PAGE. What applies in a workspace, what does not and why, and what is open, answered right
 * there. It is a client of the host, so these tests put it on a real host with the shipped content and a folder of its own.
 */

const TODAY = '2026-12-23';
const FIRST = SHIPPED.obligations[0]!.questions[0]!;
const QUESTIONS = new Set(SHIPPED.obligations.flatMap((o) => o.questions.map((q) => q.id))).size;

let dir: string, folder: string, box: HTMLDivElement, root: Root | null;
let git: 'ignored' | 'not-ignored', today: string;
const file = () => join(folder, '.ai', 'compliance', 'profile.json');
const put = async (text: string) => { await mkdir(join(folder, '.ai', 'compliance'), { recursive: true }); await writeFile(file(), text); };
const answered = (answers: Record<string, 'yes' | 'no'>, by = 'person') => JSON.stringify({ version: 1, answers: Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, { answer, by, on: '2026-12-20' }])) });
const saved = async (id: string) => (JSON.parse(await readFile(file(), 'utf8')) as { answers: Record<string, { answer: string; by: string }> }).answers[id];
const real = () => new ComplianceHost({ folderOf: (id) => (id === 'shop' ? folder : id === 'other' ? join(dir, 'other') : null), today: () => today, files: new ComplianceFiles({ gitIgnored: async () => git, tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) }) });
const bridgeTo = (host = real()): ComplianceBridge => complianceBridge(host);

beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    dir = await mkdtemp(join(tmpdir(), 'genie-518-')); folder = join(dir, 'shop'); await mkdir(folder); await mkdir(join(dir, 'other'));
    git = 'ignored'; today = TODAY;
    box = document.createElement('div'); document.body.append(box); root = null;
});
afterEach(async () => { await act(async () => { root?.unmount(); }); box.remove(); await rm(dir, { recursive: true, force: true }); });

const draw = async (node: ReactElement) => { root ??= createRoot(box); await act(async () => { root!.render(node); }); };
/** Until it is so, or a clear failure: every wait here is for the real host. */
const until = async (what: string, so: () => boolean) => {
    for (let i = 0; i < 200; i++) { if (so()) return; await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); }
    throw new Error(`never: ${what}. The page says: ${box.textContent?.slice(0, 600)}`);
};
const at = (selector: string, within: ParentNode = box) => within.querySelector<HTMLElement>(selector);
const all = (selector: string, within: ParentNode = box) => [...within.querySelectorAll<HTMLElement>(selector)];
const click = async (el: HTMLElement | null, detail = 1) => {
    if (!el) throw new Error(`nothing to click. The page says: ${box.textContent?.slice(0, 600)}`);
    await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })); });
};
const asking = () => at('[data-compliance-next]')?.getAttribute('data-compliance-next') ?? null;
const inGroup = (group: string) => all(`[data-compliance-group="${group}"] [data-obligation]`).map((e) => e.getAttribute('data-obligation'));
const open = async (group: string) => { const b = at(`[data-compliance-group="${group}"] [data-action="toggle-group"]`); if (b?.getAttribute('aria-expanded') === 'false') await click(b); };
const page = async (over: Partial<Parameters<typeof ComplianceBody>[0]> = {}) => {
    await draw(<ComplianceBody bridge={bridgeTo()} workspaceId="shop" {...over} />);
    await until('the page is read', () => at('[data-compliance-ready]') !== null);
};

describe('what the page is given to draw', () => {
    const view = async (answers: Record<string, 'yes' | 'no'>) => { await put(answered(answers)); const r = await real().scope('shop'); if (!r.ok) throw new Error(r.reason); return complianceView(r.scope); };

    it('each obligation once, under how it stands; each open question once, with what it decides', async () => {
        const v = await view({ 'Q-SOC2-ASKED': 'yes', 'Q-CARD-DATA': 'no' });
        expect(v.applies.map((o) => o.id)).toEqual(['OBL-SOC2']);
        expect(v.doesNotApply.map((o) => o.id)).toEqual(['OBL-PCI-DSS']);
        expect(v.unresolved).toHaveLength(SHIPPED.obligations.length - 2);
        expect(v.questions).toHaveLength(QUESTIONS - 2);
        expect(new Set(v.questions.map((q) => q.id)).size).toBe(v.questions.length);
        expect(v.answered).toBe(2);
        const shared = complianceView({ profile: { state: 'none' }, work: [], left_out: [], obligations: ['A', 'B'].map((t) => ({ id: `OBL-${t}` as const, title: t, nature: 'law' as const, standing: 'unresolved' as const, because: [], open: [{ question_id: 'Q-ONE' as const, ask: 'One?' }], as_of: '2026-01-02', may_be_out_of_date: false })) });
        expect(shared.questions).toEqual([{ id: 'Q-ONE', ask: 'One?', about: [{ id: 'OBL-A', title: 'A' }, { id: 'OBL-B', title: 'B' }] }]);
    });

    it('what is left out is all there, by its reason', async () => {
        await put(answered({ 'Q-CARD-DATA': 'no', 'Q-HITRUST-ASKED': 'no' }));
        const r = await real().scope('shop'); if (!r.ok) throw new Error(r.reason);
        const v = complianceView(r.scope);
        expect(r.scope.left_out.length).toBeGreaterThan(1);
        expect(v.leftOut.flatMap((g) => g.work.map((w) => w.id)).sort()).toEqual(r.scope.left_out.map((w) => w.id).sort());
        for (const g of v.leftOut) expect(g.because.length).toBeGreaterThan(0);
        // One heading for one reason.
        expect(new Set(v.leftOut.map((g) => g.titles.join())).size).toBe(v.leftOut.length);
    });

    it('the content\'s first and last day, over every record in the scope', async () => {
        const v = await view({});
        const r = await real().scope('shop'); if (!r.ok) throw new Error(r.reason);
        const days = [...r.scope.obligations, ...r.scope.work].map((x) => x.as_of).sort();
        expect(v.checked).toEqual({ from: days[0], to: days.at(-1) });
        expect(v.checked!.from < v.checked!.to).toBe(true);
    });

    it('a skipped question comes last, and again when all were skipped', () => {
        const q = (id: string): AskedQuestion => ({ id, ask: id, about: [] });
        const list = [q('a'), q('b')];
        expect(nextQuestion(list, new Set())?.id).toBe('a');
        expect(nextQuestion(list, new Set(['a']))?.id).toBe('b');
        expect(nextQuestion(list, new Set(['a', 'b']))?.id).toBe('a');
        expect(nextQuestion([], new Set())).toBeNull();
    });
});

describe('the first visit', () => {
    it('starts with one question, not with a list of what is unresolved', async () => {
        await page();
        expect(asking()).toBe(FIRST.id);
        expect(at('[data-compliance-next]')!.textContent).toContain(FIRST.ask);
        expect(all('[data-compliance-next] [data-answer]').map((b) => b.textContent)).toEqual(['Yes', 'No']);
        expect(all('[data-obligation]')).toHaveLength(0);
        expect(box.textContent).not.toContain('Unresolved');
        // The whole list is one click away.
        await open('unresolved');
        expect(inGroup('unresolved')).toHaveLength(SHIPPED.obligations.length);
    });

    const listed = () => at('[data-compliance-group="unresolved"] [data-action="toggle-group"]')?.textContent;

    it('"All questions" counts every question there is: the number answered and open together, once one is answered', async () => {
        await page();
        expect(listed()).toBe(`All questions${QUESTIONS}`);
        await click(at('[data-compliance-next] [data-answer="yes"]'));
        await until('the next question', () => asking() !== FIRST.id);
        expect(at('[data-compliance-next]')!.textContent).toContain(`1 answered, ${QUESTIONS - 1} open`);
    });

    it('a question that decides two obligations is counted once, and an obligation with three questions is three', async () => {
        const q = (id: string) => ({ question_id: `Q-${id}` as const, ask: `${id}?` });
        const obligation = (id: string, asks: ReturnType<typeof q>[]) => ({ id: `OBL-${id}` as const, title: id, nature: 'law' as const, standing: 'unresolved' as const, because: [], open: asks, as_of: '2026-01-02', may_be_out_of_date: false });
        const scope = { profile: { state: 'none' as const }, work: [], left_out: [], obligations: [obligation('A', [q('ONE'), q('TWO'), q('THREE')]), obligation('B', [q('ONE')])] };
        await page({ bridge: { ...bridgeTo(), scope: async () => ({ ok: true, scope }) } });
        expect(listed()).toBe('All questions3');
    });

    it('shows the day the content was checked', async () => {
        await page();
        expect(at('[data-compliance-checked]')!.textContent).toMatch(/2026-\d\d-\d\d to 2026-\d\d-\d\d/);
        expect(at('[data-compliance-stale]')).toBeNull();
    });

    it('a yes is saved on the host, and the next question is there', async () => {
        await page();
        await click(at('[data-compliance-next] [data-answer="yes"]'));
        await until('the next question', () => asking() !== FIRST.id);
        expect(await saved(FIRST.id)).toMatchObject({ answer: 'yes', by: 'person' });
        expect(inGroup('applies')).toEqual(['OBL-SOC2']);
        expect(asking()).toBe('Q-ISO27001-ASKED');
    });

    it('the second click of a double click answers nothing', async () => {
        const real = bridgeTo(), asked: unknown[] = [];
        await page({ bridge: { ...real, answer: (workspaceId, answers) => { asked.push(answers); return real.answer(workspaceId, answers); } } });
        await click(at('[data-compliance-next] [data-answer="yes"]'));
        await until('the next question', () => asking() !== FIRST.id);
        await click(at('[data-compliance-next] [data-answer="yes"]'), 2);
        expect([asked, asking()]).toEqual([[{ [FIRST.id]: 'yes' }], 'Q-ISO27001-ASKED']);
        await click(at('[data-compliance-next] [data-answer="yes"]'));
        expect(asked, 'CONTROL: one click answers').toEqual([{ [FIRST.id]: 'yes' }, { 'Q-ISO27001-ASKED': 'yes' }]);
        await until('the one after', () => asking() === 'Q-ISO27701-ASKED');
    });

    it('Skip asks the next one and saves nothing', async () => {
        await page();
        await click(at('[data-compliance-next] [data-action="skip-question"]'));
        expect(asking()).toBe('Q-ISO27001-ASKED');
        await expect(readFile(file(), 'utf8')).rejects.toThrow();
    });
});

describe('what applies, what does not and why', () => {
    it('what an answer ruled out is listed with its reason, and behind it which answer, by whom and when; taken back, it is open again', async () => {
        await put(answered({ 'Q-SOC2-ASKED': 'yes', 'Q-CARD-DATA': 'no' }));
        await page();
        const row = () => at('[data-compliance-group="does_not_apply"] [data-obligation="OBL-PCI-DSS"]');
        expect(row()!.textContent).toContain('PCI DSS has nothing to hold on to');
        await click(at('[data-action="toggle-obligation"]', row()!));
        await until('its record', () => at('[data-given="Q-CARD-DATA"]') !== null);
        expect(at('[data-given="Q-CARD-DATA"]')!.textContent).toMatch(/store, process or transmit payment card data[^]*No[^]*a person[^]*2026-12-20/);
        await click(at('[data-given="Q-CARD-DATA"] [data-action="take-back"]'));
        await until('it is open again', () => row() === null);
        expect(await saved('Q-CARD-DATA')).toBeUndefined();
        await open('unresolved');
        expect(inGroup('unresolved')).toContain('OBL-PCI-DSS');
    });

    it('what applies says from which answer too, and an agent\'s answer is an agent\'s', async () => {
        await put(answered({ 'Q-SOC2-ASKED': 'yes' }, 'agent'));
        await page();
        await click(at('[data-obligation="OBL-SOC2"] [data-action="toggle-obligation"]'));
        await until('its record', () => at('[data-given="Q-SOC2-ASKED"]') !== null);
        expect(at('[data-given="Q-SOC2-ASKED"]')!.textContent).toMatch(/Yes[^]*an agent[^]*2026-12-20/);
        expect(at('[data-obligation="OBL-SOC2"]')!.textContent).toContain(SHIPPED.obligations[0]!.summary);
    });

    it('an open question is answered where it stands', async () => {
        await put(answered({ 'Q-SOC2-ASKED': 'yes' }));
        await page();
        await open('unresolved');
        const gdpr = at('[data-obligation="OBL-GDPR"]')!;
        expect(gdpr.textContent).toContain('Do you handle personal data');
        await click(at('[data-answer="yes"]', gdpr));
        await until('it applies', () => inGroup('applies').includes('OBL-GDPR'));
    });

    it('lists the work left out, with why', async () => {
        await put(answered({ 'Q-CARD-DATA': 'no' }));
        await page();
        await open('left_out');
        const r = await real().scope('shop'); if (!r.ok) throw new Error(r.reason);
        expect(all('[data-left-out]').map((e) => e.getAttribute('data-left-out')).sort()).toEqual(r.scope.left_out.map((w) => w.id).sort());
        expect(at('[data-compliance-group="left_out"]')!.textContent).toContain('PCI DSS has nothing to hold on to');
    });

    it('says what may be out of date (control: on the day it was checked it does not)', async () => {
        await put(answered({ 'Q-SOC2-ASKED': 'yes' }));
        await page();
        expect(box.textContent).not.toContain('out of date');
        await act(async () => { root!.unmount(); }); root = null;
        today = '2029-01-01';
        await page();
        expect(at('[data-compliance-stale]')!.textContent).toMatch(/\d+ may be out of date/);
        expect(at('[data-obligation="OBL-SOC2"]')!.textContent).toContain('May be out of date');
    });

    it('answers to questions this Genie does not ask are said to be kept', async () => {
        await put(answered({ 'Q-SOC2-ASKED': 'yes', 'Q-FROM-LATER': 'yes' }));
        await page();
        expect(at('[data-compliance-not-asked]')!.textContent).toMatch(/^1 /);
    });
});

describe('a save that does not go through', () => {
    it('that waits for the host\'s owner is said with why (a page that may not decide it: compliance-warning-519 is the one that may); once git ignores it, it goes', async () => {
        git = 'not-ignored';
        await page();
        await click(at('[data-compliance-next] [data-answer="yes"]'));
        await until('the hold', () => at('[data-compliance-unsaved]') !== null);
        const hold = () => at('[data-compliance-unsaved]');
        expect(hold()!.getAttribute('data-compliance-unsaved')).toBe('public');
        expect(hold()!.textContent).toContain('This repo is public.');
        // Which answer, and that nothing on the page took it as given.
        expect(hold()!.textContent).toContain(FIRST.ask);
        expect(asking()).toBe(FIRST.id);
        expect(inGroup('applies')).toEqual([]);
        git = 'ignored';
        await click(at('[data-action="try-again"]', hold()!));
        await until('it is saved', () => asking() !== FIRST.id);
        expect(hold()).toBeNull();
        expect(await saved(FIRST.id)).toMatchObject({ answer: 'yes' });
    });

    it('that was saved meanwhile is no longer shown as unsaved once the page reads again', async () => {
        git = 'not-ignored';
        const host = real();
        await page({ bridge: bridgeTo(host) });
        await click(at('[data-compliance-next] [data-answer="yes"]'));
        await until('the hold', () => at('[data-compliance-unsaved]') !== null);
        await act(async () => { window.dispatchEvent(new Event('focus')); await new Promise((r) => setTimeout(r, 50)); });
        expect(at('[data-compliance-unsaved]'), 'CONTROL: it still waits').not.toBeNull();
        git = 'ignored';
        expect(await host.answer('shop', { [FIRST.id]: 'yes' }, 'person')).toMatchObject({ ok: true });
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        await until('the next question', () => asking() !== FIRST.id);
        expect(at('[data-compliance-unsaved]')).toBeNull();
    });

    it('that waits can be hidden, and the page says that it still waits then', async () => {
        git = 'not-ignored';
        await page();
        await click(at('[data-compliance-next] [data-answer="yes"]'));
        await until('the hold', () => at('[data-compliance-unsaved]') !== null);
        const hide = at('[data-compliance-unsaved] [data-action="put-away"]')!;
        expect(hide.textContent).toBe('Hide');
        expect(at('[data-compliance-unsaved]')!.textContent).toMatch(/keeps waiting when you hide this/);
        await click(hide);
        expect(at('[data-compliance-unsaved]')).toBeNull();
    });

    it('a refusal that is no hold is said too, and can be put away', async () => {
        await page({ bridge: { ...bridgeTo(), answer: async () => ({ ok: false, reason: 'It was changed by something else.' }) } });
        await click(at('[data-compliance-next] [data-answer="no"]'));
        await until('the refusal', () => at('[data-compliance-unsaved="refused"]') !== null);
        expect(at('[data-compliance-unsaved]')!.textContent).toContain('It was changed by something else.');
        await click(at('[data-compliance-unsaved] [data-action="put-away"]'));
        expect(at('[data-compliance-unsaved]')).toBeNull();
    });

    it('while one answer is being saved no other is taken, and the page says so', async () => {
        let go!: () => void;
        const asked: unknown[] = [];
        await page({ bridge: { ...bridgeTo(), answer: (_id, given) => { asked.push(given); return new Promise((r) => { go = () => r({ ok: false, reason: 'no' }); }); } } });
        await click(at('[data-compliance-next] [data-answer="yes"]'));
        await click(at('[data-compliance-next] [data-answer="no"]'));
        expect(asked).toEqual([{ [FIRST.id]: 'yes' }]);
        expect(at('[data-compliance-next]')!.getAttribute('aria-busy')).toBe('true');
        await act(async () => { go(); });
        await until('it can be answered again', () => at('[data-compliance-next]')!.getAttribute('aria-busy') === 'false');
    });
});

describe('answers that cannot be read', () => {
    it('says why and guesses nothing; mended, it reads again', async () => {
        await put('{ "version": 1, "answers": {');
        await page();
        const said = at('[data-compliance-not-known]')!;
        expect(said.textContent).toContain('not whole JSON');
        expect(said.textContent).toContain('.ai/compliance/profile.json');
        expect(all('[data-answer]')).toHaveLength(0);
        expect(all('[data-obligation]')).toHaveLength(0);
        await put(answered({ 'Q-SOC2-ASKED': 'yes' }));
        await click(at('[data-action="read-again"]', said));
        await until('what applies', () => inGroup('applies').includes('OBL-SOC2'));
        expect(at('[data-compliance-not-known]')).toBeNull();
    });

    it('gives the step that helps: asks an agent of the workspace, or opens the file; a merge conflict is named only where it can be one', async () => {
        const opened: string[] = [], asked: string[] = [];
        const help = { onOpenFile: (path: string) => { opened.push(path); }, ask: { name: 'atlas', run: (text: string) => { asked.push(text); } } };
        await put('{ "version": 1,\n<<<<<<< ours\n');
        await page(help);
        const said = () => at('[data-compliance-not-known]')!;
        expect(said().textContent).toContain('Usually that is a merge conflict');
        await click(at('[data-action="open-file"]', said()));
        expect(opened).toEqual(['.ai/compliance/profile.json']);
        expect(at('[data-action="ask-agent"]', said())!.textContent).toBe('Ask atlas');
        await click(at('[data-action="ask-agent"]', said()));
        expect(asked).toHaveLength(1);
        for (const words of ['.ai/compliance/profile.json', 'not whole JSON', 'Keep every answer', 'ask me which']) expect(asked[0]).toContain(words);
        // Not whole JSON is one reason. Another is not a conflict, and mending is still what helps.
        await put('{ "version": 1, "answers": { "Q-CARD-DATA": { "answer": "maybe" } } }');
        await click(at('[data-action="read-again"]', said()));
        await until('the other reason', () => said().textContent!.includes('neither yes nor no'));
        expect(said().textContent).not.toContain('merge conflict');
        expect(at('[data-action="ask-agent"]', said())).not.toBeNull();
        // A newer Genie's file has nothing to mend: an agent asked to would break it.
        await put('{ "version": 2, "answers": {} }');
        await click(at('[data-action="read-again"]', said()));
        await until('the newer one', () => said().textContent!.includes('Update Genie'));
        expect(all('[data-action="ask-agent"], [data-action="open-file"]', said())).toHaveLength(0);
        expect(at('[data-action="read-again"]', said())).not.toBeNull();
    });

    it('a folder that is away has no file to open', async () => {
        await rm(folder, { recursive: true });
        await page({ onOpenFile: () => {}, ask: { name: 'atlas', run: () => {} } });
        expect(at('[data-compliance-not-known]')!.textContent).toContain('folder is not there');
        expect(all('[data-action="ask-agent"], [data-action="open-file"]')).toHaveLength(0);
    });

    it('who only reads can open the file and is not offered the agent', async () => {
        await put('{');
        await page({ readOnly: 'This link only reads.', onOpenFile: () => {}, ask: { name: 'atlas', run: () => {} } });
        expect(at('[data-action="open-file"]')).not.toBeNull();
        expect(at('[data-action="ask-agent"]')).toBeNull();
    });

    it('a host that does not answer the page is said in its words', async () => {
        await draw(<ComplianceBody bridge={{ ...bridgeTo(), scope: async () => ({ ok: false, reason: 'the connection closed' }) }} workspaceId="shop" />);
        await until('the reason', () => at('[data-compliance-failed]') !== null);
        expect(box.textContent).toContain('the connection closed');
        await draw(<ComplianceBody bridge={{ ...bridgeTo(), scope: async () => { throw new Error('it broke'); } }} workspaceId="shop" />);
        await until('the other reason', () => box.textContent!.includes('it broke'));
        // An older Genie's own words name no way forward.
        await draw(<ComplianceBody bridge={{ ...bridgeTo(), scope: async () => ({ ok: false, reason: '"compliance.scope" is not a bridge method' }) }} workspaceId="shop" />);
        await until('what to do', () => box.textContent!.includes('Update Genie on that machine'));
        expect(box.textContent).not.toContain('bridge method');
    });

    it('what an agent or a pull changed meanwhile is there when the window is looked at again', async () => {
        await page();
        await put(answered({ 'Q-SOC2-ASKED': 'yes' }, 'agent'));
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        await until('the new answer', () => inGroup('applies').includes('OBL-SOC2'));
    });

    it('another workspace\'s late answer is not shown here', async () => {
        await put(answered({ 'Q-SOC2-ASKED': 'yes' }));
        const host = bridgeTo();
        let late!: () => void;
        const slow: ComplianceBridge = { ...host, scope: (id) => (id === 'shop' ? new Promise((r) => { late = () => { void host.scope('shop').then(r); }; }) : host.scope(id)) };
        await draw(<ComplianceBody bridge={slow} workspaceId="shop" />);
        await draw(<ComplianceBody bridge={slow} workspaceId="other" />);
        await until('the other one', () => at('[data-compliance-ready="other"]') !== null);
        late();
        await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
        expect(at('[data-compliance-ready="other"]')).not.toBeNull();
        expect(inGroup('applies')).toEqual([]);
    });
});

describe('who only reads', () => {
    it('sees what applies and why, and is offered no answer', async () => {
        await put(answered({ 'Q-SOC2-ASKED': 'yes', 'Q-CARD-DATA': 'no' }));
        await page({ readOnly: 'This link only reads.' });
        expect(inGroup('applies')).toEqual(['OBL-SOC2']);
        expect(at('[data-compliance-read-only]')!.textContent).toContain('This link only reads.');
        await open('unresolved');
        expect(at('[data-obligation="OBL-GDPR"]')!.textContent).toContain('Do you handle personal data');
        await click(at('[data-obligation="OBL-PCI-DSS"] [data-action="toggle-obligation"]'));
        await until('its record', () => at('[data-given="Q-CARD-DATA"]') !== null);
        expect(all('[data-answer], [data-action="take-back"], [data-action="skip-question"]')).toHaveLength(0);
        await page();
        await until('CONTROL: who may answer is offered it', () => all('[data-answer]').length > 0);
    });

    it('a workspace nobody answered for says that', async () => {
        await page({ readOnly: 'This link only reads.' });
        expect(at('[data-compliance-read-only]')!.textContent).toContain('Nobody has answered');
    });
});

describe('the page never judges', () => {
    const NOT_CLAIMS = (Object.values(SHIPPED).flat() as { not_claims?: readonly NotAClaim[] }[]).flatMap((r) => r.not_claims ?? []);
    /** Every element's own words, and what it is called. */
    const words = () => all('*').flatMap((e) => [[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''), e.getAttribute('aria-label') ?? '', e.getAttribute('title') ?? '']).map((t) => t.trim()).filter((t) => t !== '');
    const JUDGES = /^(?:pass(?:ed|es)?|fail(?:ed|s)?|compliant|certified|score\b.*|grade\b.*|[\d.,]+ ?%.*|all (?:good|clear))$/i;
    const judged = () => [...words().filter((w) => JUDGES.test(w) || /compliant/i.test(w)), ...words().flatMap((w) => claimsIn(w, NOT_CLAIMS).map((c) => c.sentence))];

    it('no element reads "compliant" or "pass", no score, and no tick', async () => {
        registerAppIcons();
        await put(answered({ 'Q-SOC2-ASKED': 'yes', 'Q-CARD-DATA': 'no', 'Q-EU-PERSONAL-DATA': 'yes' }));
        await draw(<ComplianceTab bridge={bridgeTo()} workspaceId="shop" />);
        await until('the page is read', () => at('[data-compliance-ready]') !== null);
        for (const group of ['unresolved', 'left_out']) await open(group);
        for (const row of all('[data-compliance-group="applies"] [data-action="toggle-obligation"], [data-compliance-group="does_not_apply"] [data-action="toggle-obligation"]')) await click(row);
        await until('three records', () => all('[data-given]').length === 3);
        expect(words().length).toBeGreaterThan(80);
        expect(judged()).toEqual([]);
        expect(box.innerHTML, 'CONTROL: the icons are drawn').toContain('lucide-circle-dot');
        expect(box.innerHTML).not.toMatch(/--success|lucide-(?:circle-|square-|badge-|shield-)?check/);
        box.append(Object.assign(document.createElement('b'), { textContent: 'Pass' }), Object.assign(document.createElement('b'), { textContent: 'This shop is compliant.' }));
        expect(judged().length, 'CONTROL: it sees one').toBeGreaterThan(1);
        box.lastChild!.remove(); box.lastChild!.remove();
    });

    it('says what it is under its name', async () => {
        await draw(<ComplianceTab bridge={bridgeTo()} workspaceId="shop" />);
        expect(at('h1')?.textContent).toBe('Compliance');
        expect(box.textContent).toContain('What applies, what\'s open. Genie never certifies anything.');
    });
});

describe('in the window', () => {
    const snapshot: GenieSnapshot = { ...EMPTY_SNAPSHOT, agents: [], deckItems: [], workstation: { name: 'alphar', healthy: true }, workspaces: [{ id: 'shop', name: 'Shop', path: '/w/shop', agentsKnown: true }, { id: 'other', name: 'Other', path: '/w/other', agentsKnown: true }] };
    const shell = (route: string, over: Partial<Parameters<typeof Shell>[0]> = {}) => (
        <Shell route={route} snapshot={snapshot} servable={SERVABLE} agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null} features={EMPTY_FEATURES} compliance={bridgeTo()}
            onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null}
            onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} onFeature={() => {}} {...over} />
    );

    const TAB = '[data-workspace-body="compliance"]';

    it('every workspace has the tab, and it is that workspace\'s; the sidebar has no row for it, and it has no picker', async () => {
        const went: string[] = [];
        await draw(shell('genie://workspace/other', { onNavigate: (r) => { went.push(r); } }));
        expect(at('[data-workspace-tab="compliance"]')?.getAttribute('aria-label')).toBe('Compliance');
        expect(at('[data-nav^="genie://compliance"]')).toBeNull();
        expect(at('[data-action="open-compliance"]')).toBeNull();
        await click(at('[data-workspace-tab="compliance"]'));
        expect(parseRoute(went.at(-1)!)).toMatchObject({ surface: 'workspace', workspaceId: 'other', view: 'compliance', panel: null });
        await draw(shell(went.at(-1)!));
        await until('that workspace', () => at(`${TAB} [data-compliance-ready="other"]`) !== null);
        expect(at('[data-workspace-tab="compliance"]')?.getAttribute('aria-selected')).toBe('true');
        expect(at('[data-surface="dashboard"]')).toBeNull();
        expect(at(`${TAB} [aria-label="Workspace"]`)).toBeNull();
        // The link there always was, to the workspace it names.
        await draw(shell('genie://compliance?workspace=shop'));
        await until('the one named', () => at(`${TAB} [data-compliance-ready="shop"]`) !== null);
        expect(all('[data-compliance-ready]')).toHaveLength(1);
        // A link that names none, before the workspaces are read, says nothing about them.
        await draw(shell('genie://compliance', { snapshot: { ...snapshot, workspaces: null } }));
        expect(at('main [data-skeleton]')).not.toBeNull();
        expect(all('[data-compliance-ready]')).toHaveLength(0);
    });

    const atlas = { id: 'atlas', name: 'atlas', provider: 'claude', workspaceId: 'shop', fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null } as unknown as GenieSnapshot['agents'][number];
    const atlasOpen = { snapshot: { ...snapshot, agents: [atlas] }, agentResolved: true, agentDetail: { agent: { id: 'atlas', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w/shop' }, session: null, rows: [], turns: 0, cost: null, refusal: null } } as unknown as Partial<Parameters<typeof Shell>[0]>;

    it('it is there beside an agent\'s page too', async () => {
        const went: string[] = [];
        await draw(shell('genie://agent/atlas?tab=stream', { ...atlasOpen, onNavigate: (r) => { went.push(r); } }));
        await click(at('[data-workspace-tab="compliance"]'));
        expect(went).toEqual(['genie://workspace/shop?view=compliance']);
    });

    it('where the person was in it stays: an agent\'s page, another tab, another workspace, the Dashboard, and back', async () => {
        const one = bridgeTo();
        const go = (route: string) => draw(shell(route, { ...atlasOpen, compliance: one }));
        await go('genie://workspace/shop?view=compliance');
        await until('a question', () => asking() === FIRST.id);
        await click(at('[data-action="skip-question"]'));
        const second = asking();
        expect(second).not.toBe(FIRST.id);
        await open('unresolved');
        const scroller = at('[data-kept-tab]')!;
        for (const away of ['genie://agent/atlas?tab=stream', 'genie://workspace/shop', 'genie://workspace/other?view=compliance', 'genie://dashboard']) {
            scroller.scrollTop = 120;
            await go(away);
            expect(at('[data-compliance-ready="shop"]'), away).toBeNull();
            // A browser forgets how far a thing was scrolled once it is off the page.
            scroller.scrollTop = 0;
            await go('genie://workspace/shop?view=compliance');
            await until('the page again', () => at(`${TAB} [data-compliance-ready="shop"]`) !== null);
            expect(asking(), away).toBe(second);
            expect(at('[data-compliance-group="unresolved"] [data-action="toggle-group"]')?.getAttribute('aria-expanded'), away).toBe('true');
            expect(at('[data-kept-tab]')!.scrollTop, away).toBe(120);
        }
        // A workspace that is gone is not kept: where it comes back, it starts again.
        await draw(shell('genie://dashboard', { compliance: one, snapshot: { ...snapshot, workspaces: snapshot.workspaces!.filter((w) => w.id !== 'shop') } }));
        await go('genie://workspace/shop?view=compliance');
        await until('a question', () => asking() !== null);
        expect(asking()).toBe(FIRST.id);
    });

    it('away from it nothing is asked of the host; back on it, it shows what holds now', async () => {
        const host = real(), asked: string[] = [];
        const one: ComplianceBridge = { ...bridgeTo(host), scope: (id) => { asked.push(id); return host.scope(id); } };
        const go = (route: string) => draw(shell(route, { compliance: one }));
        await go('genie://workspace/shop?view=compliance');
        await until('a question', () => asking() === FIRST.id);
        expect(asked).toEqual(['shop']);
        await go('genie://workspace/shop');
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(asked).toEqual(['shop']);
        await host.answer('shop', { [FIRST.id]: 'yes' }, 'person');
        await go('genie://workspace/shop?view=compliance');
        await until('what holds now', () => asking() !== null && asking() !== FIRST.id);
        expect(asked).toEqual(['shop', 'shop']);
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(asked, 'CONTROL: on it, the window coming back into view asks').toHaveLength(3);
    });

    it('answers that cannot be read: the file opens in this workspace\'s Files, and its own agent is the one asked', async () => {
        await put('{');
        const agent = (id: string, workspaceId: string) => ({ id, name: id, provider: 'claude', workspaceId, fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null }) as unknown as GenieSnapshot['agents'][number];
        const agents = [agent('bolt', 'other'), agent('wren', 'shop'), agent('atlas', 'shop')];
        const workspaces = snapshot.workspaces!.map((w) => (w.id === 'shop' ? { ...w, defaultAgentId: 'atlas' } : w));
        const went: string[] = [], picked: string[] = [];
        const at518 = (over: Partial<Parameters<typeof Shell>[0]> = {}) => shell('genie://compliance?workspace=shop', { snapshot: { ...snapshot, workspaces, agents }, onNavigate: (r) => { went.push(r); }, onChatAgent: (id) => { picked.push(id); }, ...over });
        await draw(at518());
        await until('the reason', () => at('[data-compliance-not-known]') !== null);
        await click(at('[data-action="open-file"]'));
        expect(parseRoute(went.at(-1)!)).toMatchObject({ surface: 'workspace', workspaceId: 'shop', panel: 'files', file: '.ai/compliance/profile.json' });
        expect(at('[data-action="ask-agent"]')!.textContent).toBe('Ask atlas');
        await click(at('[data-action="ask-agent"]'));
        expect(picked).toEqual(['atlas']);
        // The agent the person talks to already, when it is one of this workspace's.
        await draw(at518({ chatThread: { agentId: 'wren', name: 'wren', fidelity: 'declared', unread: null, messages: [] } }));
        await until('that one', () => at('[data-action="ask-agent"]')?.textContent === 'Ask wren');
        await draw(at518({ snapshot: { ...snapshot, workspaces, agents: [agents[0]!] } }));
        await until('no agent here', () => at('[data-compliance-not-known]') !== null && at('[data-action="ask-agent"]') === null);
    });

    it('a guest of one workspace reaches that workspace\'s page and no other\'s; one that only reads is offered no answer', async () => {
        const scope = (readonly: boolean): WindowScope => ({ kind: 'workspace', workspaceId: 'shop', readonly });
        expect(routeInScope('genie://compliance?workspace=shop', scope(true), [])).toBe('genie://compliance?workspace=shop');
        expect(routeInScope('genie://compliance', scope(true), [])).toBe('genie://workspace/shop?view=compliance');
        expect(routeInScope('genie://compliance?workspace=other', scope(true), [])).toBe('genie://workspace/shop');
        const went: string[] = [];
        const remote = { host: 'alphar', driver: null, driving: false, locked: false };
        await draw(shell('genie://workspace/shop', { windowScope: scope(true), remote, onNavigate: (r) => { went.push(r); } }));
        await click(at('[data-workspace-tab="compliance"]'));
        expect(went).toEqual(['genie://workspace/shop?view=compliance']);
        await draw(shell('genie://compliance?workspace=shop', { windowScope: scope(true), remote }));
        await until('the page', () => at('[data-compliance-ready="shop"]') !== null);
        expect(at('[data-compliance-read-only]')).not.toBeNull();
        expect(all('[data-answer]')).toHaveLength(0);
        await draw(shell('genie://compliance?workspace=shop', { windowScope: scope(false), remote }));
        await until('CONTROL: one that drives is offered it', () => all('[data-answer]').length > 0);
        // A window its host's person set to watch only.
        await draw(shell('genie://compliance?workspace=shop', { remote: { ...remote, viewOnly: true } }));
        await until('watching only', () => at('[data-compliance-read-only]') !== null);
        expect(all('[data-answer]')).toHaveLength(0);
    });
});

describe('from another machine and from the phone', () => {
    it('reads and answers over the one protocol', async () => {
        const devices = await DeviceStore.open(dir, { now: Date.now, random: () => 'w518' });
        const connect = async (own: ReturnType<typeof complianceOwnAnswers>) => {
            let accept!: (c: ServerConnection) => void;
            const pins = new PairingPins({ now: Date.now });
            const remote = new RemoteHost({ api: hostRemoteApi({ hostName: 'shop-host', own, alone: buildHostApi(protocolContractDeps(dir)) }), hostName: 'shop-host', baton: new Baton(), devices, pins, confirm: allowEveryPairing, transport: { onConnection: (l) => { accept = l; return () => {}; } } });
            const pair = inMemoryPair(); accept(pair.server);
            const client = connectRemote(pair.client, { kind: 'pin', code: remote.issuePin().code }, 'the phone');
            expect(await client.ready).toEqual({ ok: true });
            return client;
        };
        const client = await connect(complianceOwnAnswers(real()));
        const there = client.bridge.compliance!;
        expect(await there.scope('shop')).toMatchObject({ ok: true, scope: { profile: { state: 'none' } } });
        await client.takeBaton();
        expect(await there.answer('shop', { 'Q-SOC2-ASKED': 'yes' })).toMatchObject({ ok: true });
        expect(await saved('Q-SOC2-ASKED')).toMatchObject({ answer: 'yes', by: 'person' });
        expect(await there.record('shop', 'OBL-SOC2')).toMatchObject({ ok: true, kind: 'obligations' });
        await draw(<ComplianceBody bridge={there} workspaceId="shop" touch />);
        await until('the same page', () => inGroup('applies').includes('OBL-SOC2'));
        client.close();
        await devices.flushed();
    });

    it('the phone has its own screen for it, back button and all, reached from the workspace chosen', async () => {
        const view = { kind: 'compliance', workspaceId: 'a b&c' } as const;
        expect(mobileView(mobileHash(view))).toEqual(view);
        expect(mobileView('#compliance=')).toEqual({ kind: 'home', workspaceId: null });
        const opened: string[] = [];
        const home = (selected: string | null) => <MobileShell host="alphar" locked={false} refusal={null} items={[]} answering={null} onAnswer={() => {}} onDisconnect={() => {}} workspaces={[{ id: 'shop', name: 'Shop', path: '/w/shop' }] as never} selectedWorkspace={selected} onSelectWorkspace={() => {}} onOpenCompliance={(id) => { opened.push(id); }} />;
        await draw(home(null));
        expect(at('[data-action="open-compliance"]')).toBeNull();
        await draw(home('shop'));
        await click(at('[data-action="open-compliance"]'));
        expect(opened).toEqual(['shop']);
    });

    it('the window and the phone are both given the host\'s Compliance', () => {
        const app = readFileSync('src/renderer/App.tsx', 'utf8');
        expect(app).toMatch(/compliance=\{resolvedBridge\?\.compliance\}/);
        expect(app).toMatch(/view\.kind === 'compliance'/);
        expect(app).toMatch(/onOpenCompliance=/);
        // The phone's own Files viewer.
        expect(app).toMatch(/<ComplianceBody [^]*?onOpenFile=\{\(path\) => go\(\{ kind: 'files', workspaceId: view\.workspaceId, path, file: true \}\)\}/);
        expect(readFileSync('src/renderer/bridge.ts', 'utf8')).toMatch(/compliance: local\.compliance/);
        // The control: this page draws with none, and says so instead of waiting for ever.
        expect(renderToStaticMarkup(<ComplianceBody bridge={undefined} workspaceId="shop" />)).toContain('data-compliance-failed');
    });
});
