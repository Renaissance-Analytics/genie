// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formKey, type FormWords } from '../src/core/form-drafts.js';
import { parseBoard, parseDetail, type TynnBoardHost } from '../src/core/tynn-board.js';
import type { TynnIssuesHost } from '../src/core/tynn-issues.js';
import type { RulesOwnerView } from '../src/core/tynn-rules.js';
import type { SpikeGroupDetail } from '../src/core/tynn-spikes.js';
import { ComplianceForm } from '../src/renderer/components/ComplianceTables.js';
import { TynnBoardTab } from '../src/renderer/components/TynnBoardPanel.js';
import { Editable } from '../src/renderer/components/TynnHomePanel.js';
import { TynnRulesPanel } from '../src/renderer/components/TynnRulesPanel.js';
import { TynnSlicePanel } from '../src/renderer/components/TynnSlicePanel.js';
import { TynnSpikesPanel } from '../src/renderer/components/TynnSpikesPanel.js';
import { TynnTab } from '../src/renderer/components/TynnTab.js';
import { FormsOfWorkspace, keepFormsWith } from '../src/renderer/kept-forms.js';
import { boardJson, card, sliceJson } from './tynn-board-fixture.js';

/**
 * WHAT IS TYPED ON THE TYNN AND COMPLIANCE PAGES STAYS (Tynn #1287): the page left, the form closed, a no from Tynn or a change made
 * elsewhere cost nothing; a yes, Cancel, or the record's own delete end it. Each through the page that sends the save.
 */
let host: HTMLDivElement, root: Root;
let disk: Record<string, FormWords>;
let n = 0, W = '';
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    disk = {}; W = `ws-${n += 1}`;
    await keepFormsWith({ load: async () => ({}), save: (_host, key, words) => { if (words) disk[key] = words; else delete disk[key]; } });
});
afterEach(async () => { await act(async () => { root.unmount(); }); document.body.innerHTML = ''; });

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
const draw = async (what: React.ReactNode) => { await act(async () => { root.render(<FormsOfWorkspace.Provider value={W}>{what}</FormsOfWorkspace.Provider>); }); await settle(); };
const has = (sel: string) => document.querySelector(sel) !== null;
const at = <T extends HTMLElement = HTMLInputElement>(sel: string): T => { const e = document.querySelector<T>(sel); if (!e) throw new Error(`${sel} is not there: ${document.body.textContent}`); return e; };
const press = async (sel: string) => { await act(async () => { at(sel).click(); }); await settle(); };
const type = (sel: string, text: string) => act(async () => {
    const e = at(sel);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e) as object, 'value')!.set!.call(e, text);
    e.dispatchEvent(new Event('input', { bubbles: true }));
});
const send = async (sel: string) => { await act(async () => { at(sel).closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await settle(); };
const pressWord = async (word: string) => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent?.trim() === word); if (!b) throw new Error(`no ${word}`); await act(async () => { b.click(); }); await settle(); };
const offered = () => document.querySelector('[data-form-newer]')?.textContent ?? null;
const NO = { ok: false as const, state: 'error' as const, reason: 'The disk is full.' };

describe('the board', () => {
    const answers: unknown[] = [];
    const board = (): TynnBoardHost => ({
        read: async (_ws: string, scope: { focus?: string }) => {
            const view = parseBoard(boardJson([card('s1', 'proposed')], scope.focus ? { detail: sliceJson(scope.focus, { state: 'proposed', state_label: 'Proposed' }) } : {}));
            return { ok: true, view };
        },
        act: async (_ws: string, input: { action: string }) => (input.action === 'releases.list' ? { ok: true, releases: [{ id: 'r1', number: '0.4.0', title: 'Board', status: 'active', kind: 'roadmap' }] } : input.action === 'repositories.list' ? { ok: true, repositories: [] } : answers.shift() ?? { ok: true }),
    }) as unknown as TynnBoardHost;
    const TITLE = '[data-tynn-release-form] [aria-label="Title"]', WHY = '[data-tynn-release-form] [aria-label="Why"]';

    it('a new release: left and come back, and after a no, the words are there; a yes ends them', async () => {
        answers.length = 0;
        answers.push(NO, { ok: true });
        await draw(<TynnBoardTab workspaceId={W} host={board()} />);
        await press('[data-tynn-new-release]');
        await type(TITLE, '0.6.0');
        await type(WHY, 'It is time');
        await draw(null);
        await draw(<TynnBoardTab workspaceId={W} host={board()} />);
        await press('[data-tynn-new-release]');
        expect([at(TITLE).value, at(WHY).value]).toEqual(['0.6.0', 'It is time']);
        await send(TITLE);
        expect(at(TITLE).value).toBe('0.6.0');
        await send(TITLE);
        expect(disk).toEqual({});
    });
    it('Cancel ends them', async () => {
        await draw(<TynnBoardTab workspaceId={W} host={board()} />);
        await press('[data-tynn-new-release]');
        await type(TITLE, '0.6.0');
        expect(Object.values(disk)).toHaveLength(1);
        await press('[data-tynn-release-form] [data-tynn-cancel]');
        expect(disk).toEqual({});
    });
    it('a Slice being edited: a title changed elsewhere is offered beside what is typed', async () => {
        const panel = (title: string) => draw(<TynnSlicePanel detail={parseDetail(sliceJson('s1', { title }))!} op={null} releases={null} onAction={() => {}} onClose={() => {}} />);
        await panel('One');
        await press('[data-tynn-slice-edit]');
        await type('[data-tynn-edit-form] [aria-label="Title"]', 'Mine');
        await panel('Two');
        expect(at('[data-tynn-edit-form] [aria-label="Title"]').value).toBe('Mine');
        expect(offered()).toContain('Two');
    });
});

describe('issues', () => {
    const answers: unknown[] = [];
    const issue = () => ({ id: 'i1', number: '#7', title: 'Old title', description: '', status: 'open', type: 'bug', priority: 'medium', source: null, contextUrl: null, from: null, releaseNumber: null, featureIds: [], solutions: [], actions: ['discard'], links: [], slices: [], spikeGroup: null, github: null, createdAt: null });
    const rows = [issue()];
    const issues = (): TynnIssuesHost => ({
        read: async (_ws: string, filters: object) => ({ ok: true, view: { issues: rows, filters, features: [], releases: [], canTriage: true, cursor: null } }),
        act: async () => answers.shift(),
    }) as unknown as TynnIssuesHost;
    const page = () => <TynnTab workspaceId={W} host={{ read: async () => NO, act: async () => NO } as never} issues={issues()} initialSection="issues" />;
    const TITLE = '[data-issue-form] [aria-label="Title"]';

    it('a new issue: closed and opened again it is there, on this workspace’s page only, and after a no; a yes ends it', async () => {
        answers.length = 0;
        answers.push(NO, { ok: true, issue: null });
        await draw(page());
        await press('[data-issues-new]');
        await type(TITLE, 'It breaks');
        await press('[data-issue-close-form]');
        await press('[data-issues-new]');
        expect(at(TITLE).value).toBe('It breaks');
        expect(Object.keys(disk)).toEqual([formKey(W, 'issue')]);
        await send(TITLE);
        await draw(null);
        await draw(page());
        await press('[data-issues-new]');
        expect(at(TITLE).value).toBe('It breaks');
        await send(TITLE);
        expect(disk).toEqual({});
        await press('[data-issues-new]');
        expect(at(TITLE).value).toBe('');
    });
    it('an issue that is deleted takes its words along', async () => {
        answers.length = 0;
        answers.push({ ok: true, issue: null });
        await draw(page());
        await press('[data-issue-card="i1"]');
        await type(TITLE, 'New title');
        expect(Object.keys(disk)).toEqual([formKey(W, 'issue', 'i1')]);
        await press('[data-issue-action="delete"]');
        await press('[data-issue-delete-yes]');
        expect(disk).toEqual({});
    });
});

describe('features', () => {
    it('a form that closes as it is sent has its words again when Tynn said no', async () => {
        const answers: unknown[] = [NO, { ok: true }];
        const view = { features: [], domains: [], repositories: [], models: [], envelope: 'present', canManage: true };
        const page = <TynnTab workspaceId={W} initialSection="features" host={{ read: async () => NO, act: async () => NO, page: async () => ({ ok: true, page: 'features', view }), pageAct: async () => answers.shift() } as never} />;
        const NAME = '[data-features-form="domain"] [data-features-field="name"]';
        const input = () => (at(NAME).matches('input') ? NAME : `${NAME} input`);
        await draw(page);
        await press('[data-features-tab="domains"]');
        await press('[data-features-add="domain"]');
        await type(input(), 'Work');
        await send(NAME);
        expect(has(NAME)).toBe(false);
        await press('[data-features-add="domain"]');
        expect(at(input()).value).toBe('Work');
        await send(NAME);
        await press('[data-features-add="domain"]');
        expect(at(input()).value).toBe('');
        expect(disk).toEqual({});
    });
});

describe('rules and Spikes: a newer revision does not close the form', () => {
    const view = (revision: number, limit: number) => ({
        access: 'owner', canManage: true, overridesRevision: 1, agents: [], overrides: [], effective: [], rulesUrl: null, proposals: [], proposalsRefused: null,
        repositories: [{ id: 'r1', name: 'sample-app', kind: 'github', ruleset: { id: 's', revision, rules: { 'wip.limit': limit }, presetId: null, updatedAt: null, history: [] }, wip: { count: 0, limit, counts: [] } }],
        catalogue: { keys: [{ key: 'wip.limit', label: 'WIP limit', type: 'limit', values: [], note: null, scopes: ['repository'], overridable: true, enforced: true }], tiers: [], progressStates: [], permissions: [], approvalSurfaces: [], approvalActions: [], approvalLevels: [] },
    }) as unknown as RulesOwnerView;
    const LIMIT = '[data-rule-input="wip.limit"]';
    const rules = (revision: number, limit: number, op: Parameters<typeof TynnRulesPanel>[0]['op'] = null) => draw(<TynnRulesPanel state={{ state: 'ready', view: view(revision, limit) }} op={op} onAction={() => {}} />);

    it('a rule: the typed limit stays, the newer one is offered, and the form closes once it is saved', async () => {
        await rules(4, 3);
        await press('[data-rules-edit]');
        await type(LIMIT, '8');
        await rules(5, 6);
        expect(at(LIMIT).value).toBe('8');
        expect(offered()).toContain('6');
        await rules(5, 6, { key: 'repository:other', phase: 'running' });
        await rules(5, 6);
        expect(has(LIMIT), 'another one was saved, not this one').toBe(true);
        await rules(5, 6, { key: 'repository:r1', phase: 'running' });
        await rules(5, 6, { key: 'repository:other', phase: 'running' });
        expect(has(LIMIT), 'another save says nothing about this one').toBe(true);
        await rules(5, 6, { key: 'repository:r1', phase: 'running' });
        await rules(5, 6);
        expect(has(LIMIT)).toBe(false);
    });

    it('a repository gets its own rules while its form is open: the typed limit stays, the line about its own rules goes, and Save sends the newest revision with that one rule', async () => {
        const sent: unknown[] = [], OWN = '[data-rules-makes-own]', PARKED = '[data-rule-input="wip.parked"]';
        const page = (revision: number, usesWorkspace: boolean, limits: Record<string, number>) => {
            const seen = view(revision, 3), [repo] = seen.repositories, [key] = seen.catalogue.keys;
            const now = { ...seen, repositories: [{ ...repo!, usesWorkspace, ruleset: { ...repo!.ruleset, rules: limits } }], catalogue: { ...seen.catalogue, keys: [key!, { ...key!, key: 'wip.parked', label: 'Parked limit' }] } };
            return draw(<TynnRulesPanel state={{ state: 'ready', view: now }} op={null} onAction={(input) => { sent.push(input); }} />);
        };
        await page(4, true, { 'wip.limit': 3, 'wip.parked': 2 });
        await press('[data-rules-edit]');
        expect(has(OWN), 'it uses the rules of the workspace').toBe(true);
        await type(LIMIT, '8');
        await page(5, false, { 'wip.limit': 6, 'wip.parked': 5 });
        expect([at(LIMIT).value, at(PARKED).value]).toEqual(['8', '5']);
        expect(offered()).toContain('6');
        expect(has(OWN)).toBe(false);
        await send(LIMIT);
        expect(sent).toEqual([{ action: 'rules.repo.edit', id: 'r1', body: { rules: { 'wip.limit': 8 }, expected_revision: 5 } }]);
    });

    it('a Spike group being decided: the decision stays', async () => {
        const group = (revision: number) => ({
            id: 'g', number: 3, question: 'Which one?', state: 'open', successBoundary: null, baseline: null, timeboxEndsAt: null, overdue: false, hiddenSpikes: 0, revision, memo: null, followOn: null, winner: null, canDecide: true, awaitingReview: 0, spikeCount: 1,
            signoff: { label: null, url: null }, spikes: [{ id: 's', number: 9, title: 'A', state: 'awaiting_review', stateLabel: 'Awaiting review', overdue: false, winner: false, results: [{ id: 'x', note: 'Fast', url: null }] }],
        }) as unknown as SpikeGroupDetail;
        const page = (revision: number) => draw(<TynnSpikesPanel state={{ state: 'ready', view: { groups: [group(1)], group: group(revision) } as never }} decide={null} onGroup={() => {}} onDecide={() => {}} />);
        await page(1);
        await press('[data-spike-decide-open]');
        await type('[data-spike-decision]', 'The first');
        await page(2);
        expect(at('[data-spike-decision]').value).toBe('The first');
    });
});

describe('the project’s own words, and a questionnaire', () => {
    it('the vision: left and opened again it is there, what changed elsewhere is offered, Cancel ends it', async () => {
        const panel = (value: string) => draw(<Editable field="vision" title="Vision" value={value} canEdit busy={false} onSave={async () => ({ ok: true })} />);
        await panel('Old');
        await press('[data-home-edit="vision"]');
        await type('textarea', 'Mine');
        await draw(null);
        await panel('Newer');
        await press('[data-home-edit="vision"]');
        expect(at('textarea').value).toBe('Mine');
        expect(offered()).toContain('Newer');
        await pressWord('Cancel');
        expect(disk).toEqual({});
        await press('[data-home-edit="vision"]');
        expect(at('textarea').value).toBe('Newer');
    });
    it('a customer’s questions and what is said to them stay when the page is left', async () => {
        const form = <ComplianceForm bridge={undefined} workspaceId={W} flow="questionnaire" needs="questions" touch={false} agent="kai" busy={false} running={false} onRun={() => {}} />;
        await draw(form);
        await type('textarea', 'Do you encrypt?');
        await draw(null);
        await draw(form);
        expect(at('textarea').value).toBe('Do you encrypt?');
        expect(document.querySelectorAll('[data-form-question]')).toHaveLength(1);
        expect(Object.keys(disk)).toEqual([formKey(W, 'compliance', 'questionnaire')]);
    });
});
