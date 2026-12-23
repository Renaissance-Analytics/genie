// @vitest-environment happy-dom
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claimsIn } from '../src/core/compliance/claims.js';
import { COMPLIANCE_WRITE_OPTION } from '../src/core/compliance/consent.js';
import { readProfile, withAnswers, type AnsweredBy, type YesNo } from '../src/core/compliance/profile.js';
import type { ComplianceBridge } from '../src/core/compliance-view.js';
import type { AgentId } from '../src/core/identity.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import { ComplianceFiles, type ComplianceFilePorts } from '../src/main/compliance-files.js';
import { ComplianceHeld } from '../src/main/compliance-held.js';
import { ComplianceHost } from '../src/main/compliance-host.js';
import { complianceOwnAnswers } from '../src/main/compliance-protocol.js';
import { COMPLIANCE_TOOL, complianceTools } from '../src/main/mcp-tools-compliance.js';
import { ComplianceBody } from '../src/renderer/components/CompliancePage.js';
import { complianceBridge } from './support/compliance-bridge.js';

/* TYNN #1198: AN ANSWER SAYS WHETHER THE OWNER, A GUEST OR AN AGENT GAVE IT, and that is what was written down, never proof. */

const TODAY = '2026-12-23', BEFORE = '2026-12-20', Q = 'Q-CARD-DATA', MARK = 'Answered by a guest';
type Given = Record<string, { answer: string; by: string; on: string }>;

let dir: string, folder: string, box: HTMLDivElement, root: Root | null;
const file = () => join(folder, '.ai', 'compliance', 'profile.json');
const text = (answers: Record<string, [YesNo, string]>) => JSON.stringify({ version: 1, answers: Object.fromEntries(Object.entries(answers).map(([id, [answer, by]]) => [id, { answer, by, on: BEFORE }])) });
const put = async (answers: Record<string, [YesNo, string]>) => { await mkdir(join(folder, '.ai', 'compliance'), { recursive: true }); await writeFile(file(), text(answers)); };
const saved = async (): Promise<Given> => (JSON.parse(await readFile(file(), 'utf8')) as { answers: Given }).answers;
const host = (ports: Partial<ComplianceFilePorts> = {}) => new ComplianceHost({ folderOf: (id) => (id === 'shop' ? folder : null), today: () => TODAY, files: new ComplianceFiles({ gitIgnored: async () => 'ignored', ...ports }) });
const caller = (isOwner: boolean, over: Partial<CallContext> = {}): CallContext => ({ connectionId: 'c', origin: 'relay', profile: 'desktop', isOwner, workspaceId: isOwner ? null : 'shop', readonly: false, label: 'pat at example.com', ...over });
const OWNER = caller(true), GUEST = caller(false);
/** The page's bridge, through the protocol's own answers: who it is comes from the context and nowhere else. */
const bridgeAs = (context: CallContext, h = host()): ComplianceBridge => complianceBridge(h, undefined, context);

beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    dir = await mkdtemp(join(tmpdir(), 'genie-1198-')); folder = join(dir, 'shop'); await mkdir(folder);
    box = document.createElement('div'); document.body.append(box); root = null;
});
afterEach(async () => { await act(async () => { root?.unmount(); }); box.remove(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

describe('whose answer may replace whose', () => {
    const MAY: Readonly<Record<AnsweredBy, readonly AnsweredBy[]>> = { person: ['person', 'guest', 'agent'], guest: ['guest', 'agent'], agent: ['agent'] };
    const ALL = Object.keys(MAY) as AnsweredBy[];
    const give = (had: AnsweredBy | null, by: AnsweredBy, answer: YesNo | null) => withAnswers(readProfile(had === null ? null : text({ [Q]: ['no', had] })), new Map([[Q, answer]]), by, TODAY);

    it.each(ALL.flatMap((by) => ALL.map((had) => [by, had] as const)))('%s over %s', (by, had) => {
        for (const answer of ['yes', null] as const) {
            const got = give(had, by, answer);
            expect(got.ok, `${by} ${answer} over ${had}`).toBe(MAY[by].includes(had));
            if (got.ok) expect(got.value.answers).toEqual(answer === null ? {} : { [Q]: { answer, by, on: TODAY } });
        }
        // The same answer again: whoever may change it makes it theirs; for the rest it stands as it is, and nothing is wrong.
        const same = give(had, by, 'no'), takes = by !== had && MAY[by].includes(had);
        expect(same).toMatchObject({ ok: true, changed: takes, value: { answers: { [Q]: takes ? { by, on: TODAY } : { by: had, on: BEFORE } } } });
    });

    it.each(ALL)('%s answers where there is none', (by) => {
        expect(give(null, by, 'yes')).toMatchObject({ ok: true, changed: true, value: { answers: { [Q]: { answer: 'yes', by, on: TODAY } } } });
    });

    it('a refusal says why in one line, and claims nothing', () => {
        const why = (had: AnsweredBy, by: AnsweredBy) => { const got = give(had, by, 'yes'); return got.ok ? '' : got.reason; };
        expect(why('person', 'guest')).toMatch(/^A person answered Q-CARD-DATA, so a guest does not change it.*Nothing was saved\.$/);
        expect(why('person', 'agent')).toMatch(/^A person answered Q-CARD-DATA, so an agent does not change it.*Nothing was saved\.$/);
        expect(why('guest', 'agent')).toMatch(/^A guest answered Q-CARD-DATA, so an agent does not change it.*Nothing was saved\.$/);
        for (const said of [why('person', 'guest'), why('person', 'agent'), why('guest', 'agent')]) expect([said.includes('\n'), said.length < 200, claimsIn(said)]).toEqual([false, true, []]);
    });

    it('a file from before, with only a person and an agent, reads as it did; a guest\'s reads too, and any other word does not', () => {
        const old = readProfile(text({ [Q]: ['no', 'person'], 'Q-SOC2-ASKED': ['yes', 'agent'] }));
        expect(old.state === 'known' ? [...old.answers.values()].map((a) => a.by) : old).toEqual(['person', 'agent']);
        const now = readProfile(text({ [Q]: ['no', 'guest'] }));
        expect(now.state === 'known' ? now.answers.get(Q) : now).toEqual({ answer: 'no', by: 'guest', on: BEFORE });
        for (const by of ['owner', 'pat@example.com', 'constructor', '']) {
            const other = readProfile(text({ [Q]: ['no', by] }));
            expect(other.state, by).toBe('not_known');
            if (by !== '') expect(JSON.stringify(other)).not.toContain(by);
        }
    });
});

describe('who it was is the host\'s word', () => {
    it('a guest\'s answer is a guest\'s, and the file has no name; the owner\'s is a person\'s', async () => {
        expect(await bridgeAs(GUEST).answer('shop', { [Q]: 'no' })).toMatchObject({ ok: true });
        expect(await saved()).toEqual({ [Q]: { answer: 'no', by: 'guest', on: TODAY } });
        expect(await readFile(file(), 'utf8')).not.toMatch(/pat|example/);
        expect(await bridgeAs(OWNER).answer('shop', { 'Q-SOC2-ASKED': 'yes' })).toMatchObject({ ok: true });
        expect((await saved())['Q-SOC2-ASKED']!.by).toBe('person');
    });

    it('nothing the client sends makes a guest the owner', async () => {
        const own = complianceOwnAnswers(host());
        const answer = (...args: unknown[]) => own['compliance.answer']!(['shop', ...args], GUEST);
        await answer({ [Q]: 'no' }, 'person', { isOwner: true });
        expect((await saved())[Q]!.by).toBe('guest');
        for (const given of [{ [Q]: { answer: 'yes', by: 'person' } }, { [Q]: 'yes', by: 'person' }]) expect(await answer(given)).toMatchObject({ ok: false });
        expect(await saved()).toEqual({ [Q]: { answer: 'no', by: 'guest', on: TODAY } });
    });

    it('the page is told what its person\'s answers are written down as', async () => {
        expect([await bridgeAs(OWNER).scope('shop'), await bridgeAs(GUEST).scope('shop')]).toMatchObject([{ ok: true, you: 'person' }, { ok: true, you: 'guest' }]);
        expect(await bridgeAs(OWNER).scope('gone')).toEqual({ ok: false, reason: expect.any(String) });
    });

    it('a guest does not change the owner\'s answer, nor with one that waited while the owner answered', async () => {
        await put({ [Q]: ['yes', 'person'] });
        for (const v of ['no', null] as const) expect(await bridgeAs(GUEST).answer('shop', { [Q]: v })).toMatchObject({ ok: false, reason: expect.stringMatching(/A person answered/) });
        expect((await saved())[Q]).toEqual({ answer: 'yes', by: 'person', on: BEFORE });

        const held = new ComplianceHeld();
        const door = new ComplianceFiles({ held, gitIgnored: async () => 'not-ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) });
        const waits = new ComplianceHost({ folderOf: () => folder, today: () => TODAY, files: door });
        await rm(file());
        expect(await bridgeAs(GUEST, waits).answer('shop', { [Q]: 'no' })).toMatchObject({ ok: false, held: 'public' });
        await put({ [Q]: ['yes', 'person'] });
        await expect(door.answer(held.items()[0]!.id, COMPLIANCE_WRITE_OPTION)).rejects.toThrow('A person answered');
        expect((await saved())[Q]!.answer).toBe('yes');
    });
});

const at = (selector: string, within: ParentNode = box) => within.querySelector<HTMLElement>(selector);
const all = (selector: string, within: ParentNode = box) => [...within.querySelectorAll<HTMLElement>(selector)];
const until = async (what: string, so: () => boolean) => {
    for (let i = 0; i < 200; i++) { if (so()) return; await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); }
    throw new Error(`never: ${what}. The page says: ${box.textContent?.slice(0, 600)}`);
};
const click = async (el: HTMLElement | null, detail = 1) => {
    if (!el) throw new Error(`nothing to click. The page says: ${box.textContent?.slice(0, 600)}`);
    await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })); });
};
const page = async (context: CallContext, readOnly: string | null = null, bridge = bridgeAs(context)) => {
    await act(async () => { root?.unmount(); }); root = createRoot(box);
    await act(async () => { root!.render(<ComplianceBody bridge={bridge} workspaceId="shop" readOnly={readOnly} />); });
    await until('the page is read', () => at('[data-compliance-ready]') !== null);
};
const row = (id: string) => at(`[data-obligation="${id}"]`)!;
const marks = (within: ParentNode) => all(`[role="img"][aria-label="${MARK}"]`, within);
const openRow = async (id: string, question: string) => { await click(at('[data-action="toggle-obligation"]', row(id))); await until('its record', () => at(`[data-given="${question}"]`) !== null); };

describe('on the page, the owner', () => {
    it('sees beside the reason that a guest ruled it out, and one click makes the answer theirs', async () => {
        await put({ [Q]: ['no', 'guest'] });
        await page(OWNER);
        expect(marks(row('OBL-PCI-DSS'))).toHaveLength(1);
        expect(marks(row('OBL-PCI-DSS'))[0]!.title).toBe(MARK);
        const confirm = at('[data-action="confirm-answer"]', row('OBL-PCI-DSS'))!;
        expect([confirm.textContent, confirm.getAttribute('aria-label')]).toEqual(['Confirm', expect.stringMatching(/^Confirm No: .*payment card data/)]);
        await click(confirm);
        await until('it is theirs', () => marks(row('OBL-PCI-DSS')).length === 0);
        expect(await saved()).toEqual({ [Q]: { answer: 'no', by: 'person', on: TODAY } });
        expect(row('OBL-PCI-DSS').getAttribute('data-standing')).toBe('does_not_apply');
        expect(all('[data-action="confirm-answer"], [data-action="change-answer"]')).toHaveLength(0);
    });

    it('changes it in one click; the second click of a double click does nothing', async () => {
        await put({ [Q]: ['no', 'guest'] });
        // What the page asks the host to save, at the click itself: the file only shows it later.
        const real = bridgeAs(OWNER), asked: unknown[] = [];
        await page(OWNER, null, { ...real, answer: (workspaceId, answers) => { asked.push(answers); return real.answer(workspaceId, answers); } });
        const change = () => at('[data-action="change-answer"]', row('OBL-PCI-DSS'));
        expect(change()!.textContent).toBe('Change to Yes');
        await click(change(), 2);
        expect(asked).toEqual([]);
        await click(change());
        expect(asked).toEqual([{ [Q]: 'yes' }]);
        await until('it applies', () => row('OBL-PCI-DSS').getAttribute('data-standing') === 'applies');
        expect((await saved())[Q]).toEqual({ answer: 'yes', by: 'person', on: TODAY });
    });

    it('has the same behind the row, once, where the answer and its day are', async () => {
        await put({ [Q]: ['no', 'guest'], 'Q-SOC2-ASKED': ['yes', 'guest'] });
        await page(OWNER);
        await openRow('OBL-SOC2', 'Q-SOC2-ASKED');
        expect(at('[data-given="Q-SOC2-ASKED"]')!.textContent).toMatch(new RegExp(`Yes[^]*${MARK}, ${BEFORE}`));
        await click(at('[data-given="Q-SOC2-ASKED"] [data-action="confirm-answer"]'));
        await until('it is theirs', () => /a person/.test(at('[data-given="Q-SOC2-ASKED"]')?.textContent ?? ''));
        expect((await saved())['Q-SOC2-ASKED']).toEqual({ answer: 'yes', by: 'person', on: TODAY });
        await openRow('OBL-PCI-DSS', Q);
        expect(all('[data-action="confirm-answer"]', row('OBL-PCI-DSS'))).toHaveLength(1);
        expect(all('[data-given] [data-action="take-back"]')).toHaveLength(2);
    });

    it('is asked nothing about a person\'s or an agent\'s answer (control: the reason is there)', async () => {
        for (const by of ['person', 'agent']) {
            await put({ [Q]: ['no', by] });
            await page(OWNER);
            expect(row('OBL-PCI-DSS').textContent).toContain('PCI DSS has nothing to hold on to');
            expect([marks(box).length, all('[data-action="confirm-answer"], [data-action="change-answer"]').length], by).toEqual([0, 0]);
        }
    });

    it('sees it at the work that was left out for it as well', async () => {
        await put({ [Q]: ['no', 'guest'] });
        await page(OWNER);
        await click(at('[data-compliance-group="left_out"] [data-action="toggle-group"]'));
        expect(marks(at('[data-compliance-group="left_out"]')!).length).toBeGreaterThan(0);
    });
});

describe('on the page, a guest', () => {
    it('sees that a guest answered and can take that back; confirming is not theirs, and the owner\'s answer has no button', async () => {
        await put({ [Q]: ['no', 'guest'], 'Q-SOC2-ASKED': ['yes', 'person'] });
        await page(GUEST);
        expect(marks(row('OBL-PCI-DSS'))).toHaveLength(1);
        await openRow('OBL-SOC2', 'Q-SOC2-ASKED');
        await openRow('OBL-PCI-DSS', Q);
        expect(all('[data-action="confirm-answer"], [data-action="change-answer"]')).toHaveLength(0);
        expect(at('[data-given="Q-SOC2-ASKED"] [data-action="take-back"]')).toBeNull();
        await click(at(`[data-given="${Q}"] [data-action="take-back"]`));
        await until('it is open again', () => at('[data-compliance-group="does_not_apply"]') === null);
        expect(Object.keys(await saved())).toEqual(['Q-SOC2-ASKED']);
    });

    it('and one that only reads, sees it and is offered nothing', async () => {
        await put({ [Q]: ['no', 'guest'] });
        await page(caller(false, { readonly: true }), 'This link only reads.');
        expect(marks(row('OBL-PCI-DSS'))).toHaveLength(1);
        await openRow('OBL-PCI-DSS', Q);
        expect(all('[data-action="confirm-answer"], [data-action="change-answer"], [data-action="take-back"]')).toHaveLength(0);
    });
});

/** What these tests read of an answer of the tool. */
interface ToolSays {
    readonly ok: boolean;
    readonly error?: string;
    readonly by?: string;
    readonly answers?: { readonly given: readonly { readonly question_id: string; readonly by: string }[]; readonly by_means: string };
    readonly obligations?: readonly { readonly id: string; readonly because: readonly { readonly answered_by: string }[] }[];
}

describe('the agents\' tool', () => {
    const tool = (h = host()) => complianceTools({ resolveCaller: () => ({ agentId: 'a' as AgentId, agentName: 'a', workspaceId: 'shop', workspacePath: folder }), compliance: h })[0]!;
    const ask = async (action: string, args: object = {}): Promise<ToolSays & { readonly isError: boolean }> => { const r = await tool().handler({ action, ...args } as never, { server: 'genie', tool: 'compliance', headers: { 'genie-session': 's' } }); return { ...(JSON.parse(r.text) as ToolSays), isError: r.isError }; };

    it('does not change a guest\'s answer, and says why (control: an open question it answers)', async () => {
        await put({ [Q]: ['no', 'guest'] });
        for (const v of ['yes', null]) expect(await ask('answer', { answers: { [Q]: v } })).toMatchObject({ ok: false, isError: true, error: expect.stringMatching(/A guest answered Q-CARD-DATA/) });
        expect((await saved())[Q]).toEqual({ answer: 'no', by: 'guest', on: BEFORE });
        expect(await ask('answer', { answers: { 'Q-SOC2-ASKED': 'yes' } })).toMatchObject({ ok: true, by: 'agent' });
    });

    it('says who an answer is written down as, and that this is no proof', async () => {
        await put({ [Q]: ['no', 'guest'] });
        const said = await ask('applies');
        expect(said.answers).toMatchObject({ given: [{ question_id: Q, by: 'guest' }], by_means: expect.stringMatching(/written.*not proof/i) });
        expect(said.obligations?.find((o) => o.id === 'OBL-PCI-DSS')?.because[0]?.answered_by).toBe('guest');
        const { description } = COMPLIANCE_TOOL;
        expect(description).toMatch(/never replaces a person's or a guest's/);
        expect(description).toMatch(/`by` is what was written down, not proof of who answered/);
    });
});
