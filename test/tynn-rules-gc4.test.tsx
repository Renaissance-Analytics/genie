// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TynnBoardPorts } from '../src/main/tynn-board-client.js';
import { readTynnPage, runTynnPageAction } from '../src/main/tynn-page-client.js';
import { TYNN_PAGES, TYNN_SECTIONS } from '../src/core/tynn-pages.js';
import {
    effectiveRows,
    editableKeys,
    overridableKeys,
    overrideSelectBody,
    parseRuleProposals,
    parseRules,
    proposalNow,
    proposalRejectBody,
    ruleLabel,
    rulesActionRequest,
    rulesEditBody,
    type RulesOwnerView,
    type RulesView,
} from '../src/core/tynn-rules.js';
import { TynnRulesPanel, type RulesOp } from '../src/renderer/components/TynnRulesPanel.js';

/**
 * PM GC-4 (Tynn #935): tynn.ai's Rules page in the Tynn tab (workspace-ux 0.15.0 surface `rules`, tynn.ai #536).
 *  - Each repository's and each agent's ruleset (pm-rules/1, flat dotted keys), each repository's WIP, the overrides in
 *    force, and for an agent in a repository every rule's effective value and where it comes from.
 *  - The owner edits a ruleset at the revision read (PUT /rules/repos/{id}, /rules/agents/{id}: only the changed keys,
 *    null clears one), and selects or clears an override at overrides_revision. A stale revision is refused
 *    `stale_revision`: the tab says so and reads the rules again.
 *  - Agents' pending rule proposals (§3.5): each key from and to, the reason, the agent, when, and whether it widens what
 *    agents may do; the owner approves, or rejects with a reason.
 *  - Only the project owner, as a person, sees the Rules: Tynn's 404 to anyone else reads as "only the owner".
 *  - Values come from Tynn's catalogue; a repository preset is applied on tynn.ai ("Open in Tynn", rules_url).
 */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});
const $ = (sel: string) => host.querySelector(sel);
const $$ = (sel: string) => [...host.querySelectorAll(sel)];
const text = (sel: string) => ($(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();

type Call = { path: string; method: string; body?: unknown };
function ports(byPath: Record<string, { status: number; body: unknown }>) {
    const calls: Call[] = [];
    const p: TynnBoardPorts = {
        signedIn: () => true,
        projectFor: (ws) => (ws === 'ws1' ? 'p1' : null),
        request: async (path, init) => {
            calls.push({ path, method: init.method, ...(init.body !== undefined ? { body: init.body } : {}) });
            const a = byPath[`${init.method} ${path}`] ?? byPath[path] ?? { status: 404, body: { message: 'Not Found' } };
            return { ok: a.status < 300, status: a.status, json: async () => a.body };
        },
    };
    return { p, calls };
}
const P = '/api/v1/projects/p1';
const RULES_URL = 'https://tynn.ai/u/sample-owner/sample-project/rules';

const CATALOGUE = {
    schema: 'pm-rules/1',
    keys: [
        { key: 'tier', label: 'Autonomy tier', scopes: ['agent'], type: 'enum', values: ['advisory', 'bounded', 'delegated', 'manager', 'portfolio'], fallback: 'advisory', overridable: false, enforced: true },
        { key: 'tier.ceiling', label: 'Tier ceiling', scopes: ['repository'], type: 'enum', values: ['advisory', 'bounded', 'delegated', 'manager', 'portfolio'], fallback: null, overridable: true, enforced: true },
        { key: 'wip.limit', label: 'WIP limit', scopes: ['repository', 'agent'], type: 'limit', fallback: null, overridable: true, enforced: true, note: 'Unset: no limit.' },
        { key: 'wip.counts', label: 'What counts as work in progress', scopes: ['repository'], type: 'states', values: ['running', 'blocked', 'awaiting_review'], fallback: ['running', 'blocked', 'awaiting_review'], overridable: false, enforced: true },
        { key: 'claim.mode', label: 'Claiming', scopes: ['repository'], type: 'enum', values: ['off', 'optional', 'required'], fallback: 'off', overridable: false, enforced: true },
        { key: 'review.owner_may_self_review', label: 'The owner may review their own work', scopes: ['repository'], type: 'bool', fallback: true, overridable: false, enforced: true },
        { key: 'release.signoff', label: 'Release sign-off', scopes: ['repository'], type: 'signers', values: ['owner'], fallback: 'owner', overridable: false, enforced: true },
    ],
    tiers: ['advisory', 'bounded', 'delegated', 'manager', 'portfolio'],
    wip_states: ['running', 'blocked', 'awaiting_review'],
    permissions: [{ key: 'permissions.start', action: 'start', label: 'Start work' }, { key: 'permissions.finish', action: 'finish', label: 'Finish work' }],
    approval_surfaces: [{ surface: 'work.slice', label: 'Slices' }],
    // Tynn #1400: not every action is asked on every surface; `overridable` names each approval there is.
    approval_actions: ['start', 'finish', 'restart'],
    approval_levels: [{ value: 'none', label: 'No approval' }, { value: 'owner', label: 'The owner approves' }],
    overridable: ['tier.ceiling', 'wip.limit', 'wip.per_agent', 'permissions.start', 'permissions.finish',
        'approvals.default', 'approvals.work.slice.default', 'approvals.work.slice.start', 'approvals.work.slice.finish'],
};
const ev = (key: string, value: unknown, source: string, scope: string, revision: number | null = null) => ({ key, value, source, scope, revision });
/** GET /rules (rules.v1). */
const RULES = {
    schema: 'rules.v1', project_id: 'p1', can_manage_rules: true, overrides_revision: 7,
    repositories: [{
        id: 'r1', name: 'sample-app', url: 'https://git.example.test/sample-app', kind: 'github',
        ruleset: {
            id: 'rs1', revision: 4, rules: { 'wip.limit': 3, 'claim.mode': 'optional' }, preset_id: 'balanced', updated_at: '2026-12-14T10:00:00+00:00',
            history: [{ revision: 4, rules: { 'wip.limit': 3, 'claim.mode': 'optional' }, reason: 'Two builders', via: 'web', by: 'Test Person', at: '2026-12-14T10:00:00+00:00', proposed_by: null }],
        },
        wip: { count: 2, limit: 3, counts: ['running', 'blocked', 'awaiting_review'] },
    }],
    agents: [{
        id: 'a1', name: 'builder', status: 'active',
        ruleset: { id: 'as1', revision: 2, rules: { tier: 'bounded', 'permissions.start': 'allow' }, preset_id: null, updated_at: '2026-12-13T10:00:00+00:00', history: [] },
    }],
    overrides: [
        { id: 'o1', agent_id: 'a1', repository_id: 'r1', key: 'wip.limit', reason: 'Pairing week', source: 'agent', selected_by: 'Test Person', created_at: '2026-12-14T11:00:00+00:00', revoked_at: null, revoked_by: null },
        { id: 'o0', agent_id: 'a1', repository_id: 'r1', key: 'tier.ceiling', reason: 'Old', source: 'agent', selected_by: 'Test Person', created_at: '2026-12-01T11:00:00+00:00', revoked_at: '2026-12-02T11:00:00+00:00', revoked_by: 'Test Person' },
    ],
    effective: [{
        agent_id: 'a1', repository_id: 'r1',
        rules: {
            tier: ev('tier', 'bounded', 'agent', 'agent', 2),
            'wip.limit': ev('wip.limit', 3, 'override', 'agent', 2),
            'claim.mode': ev('claim.mode', 'optional', 'repository', 'repository', 4),
        },
    }],
    catalogue: CATALOGUE,
    rules_url: RULES_URL,
};
/** GET /rules/proposals (rule_proposal.pending). */
const PROPOSALS = {
    type: 'rule_proposal.pending',
    proposals: [{
        proposal: 'q1', repo: 'sample-app', agent: 'builder', reason: 'Room for two more',
        changes: [{ key: 'wip.limit', from: 3, to: 5 }], widens: ['wip.limit'], expected_revision: 4,
        created_at: '2026-12-15T09:00:00+00:00', expires_in: '6 days', can_decide: true,
        approve: { method: 'POST', path: '/rules/proposals/q1/approve' }, reject: { method: 'POST', path: '/rules/proposals/q1/reject' },
    }],
};
const STALE = { refused: true, code: 'stale_revision', message: 'The ruleset moved on: it is at revision 5.', revision: 5, rule: { scope: 'rules', key: 'revision' }, missing: [], fix: { who: 'anyone' } };
const BAD_VALUE = { refused: true, code: 'rule', message: 'wip.limit must be a whole number.', rule: { scope: 'repository', key: 'wip.limit' }, missing: ['wip.limit'], fix: { who: 'owner' } };

function view(): RulesOwnerView {
    const v = parseRules(RULES, PROPOSALS);
    if (!v) throw new Error('fixture did not parse');
    return v;
}
function draw(props: Partial<Parameters<typeof TynnRulesPanel>[0]> = {}) {
    const onAction = vi.fn();
    act(() => root.render(<TynnRulesPanel state={{ state: 'ready', view: view() }} op={null} onAction={onAction} {...props} />));
    return onAction;
}
function setValue(el: Element | null, value: string) {
    if (!el) throw new Error('no such input');
    act(() => {
        const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
}
const click = (el: Element | null) => { if (!el) throw new Error('nothing to click'); act(() => { (el as HTMLElement).click(); }); };
const submit = (sel: string) => { const f = $(sel); if (!f) throw new Error(`no form ${sel}`); act(() => { f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); };

describe('the Rules page joins the tab', () => {
    it('is a page of the tab, last as tynn.ai keeps it (under Settings), with a registered shield', () => {
        expect(TYNN_PAGES).toContain('rules');
        const ids = TYNN_SECTIONS.map((s) => s.id);
        expect(ids[ids.length - 1]).toBe('rules');
        expect(TYNN_SECTIONS.find((s) => s.id === 'rules')).toMatchObject({ icon: 'shield-check', label: 'Rules' });
    });
});

describe('the core reads Tynn\'s rules', () => {
    it('parseRules reads repositories (ruleset, revision, WIP), agents, overrides in force and revoked, the catalogue and rules_url', () => {
        const v = view();
        expect(v.canManage).toBe(true);
        expect(v.overridesRevision).toBe(7);
        expect(v.repositories.map((r) => [r.id, r.name, r.ruleset.revision, r.ruleset.rules['wip.limit'], r.wip.count, r.wip.limit])).toEqual([['r1', 'sample-app', 4, 3, 2, 3]]);
        expect(v.agents.map((a) => [a.id, a.name, a.ruleset.revision, a.ruleset.rules.tier])).toEqual([['a1', 'builder', 2, 'bounded']]);
        expect(v.overrides.map((o) => [o.id, o.key, o.revokedAt !== null])).toEqual([['o1', 'wip.limit', false], ['o0', 'tier.ceiling', true]]);
        expect(v.rulesUrl).toBe(RULES_URL);
        expect(v.catalogue.approvalLevels.map((l) => l.value)).toEqual(['none', 'owner']);
        expect(parseRules({ schema: 'board.v1' }, PROPOSALS)).toBeNull();
    });

    it('parseRuleProposals reads each proposal\'s diff, reason, agent, when, what widens, and whether this person may decide it', () => {
        const [q] = parseRuleProposals(PROPOSALS)!;
        expect(q).toMatchObject({ id: 'q1', repo: 'sample-app', agent: 'builder', reason: 'Room for two more', widens: ['wip.limit'], canDecide: true, createdAt: '2026-12-15T09:00:00+00:00' });
        expect(q!.changes).toEqual([{ key: 'wip.limit', from: 3, to: 5 }]);
        expect(parseRuleProposals({ type: 'rules.v1' })).toBeNull();
    });

    it('proposalNow names a change\'s current value when the repository\'s rules, read beside it, no longer hold its "from"', () => {
        // /rules and /rules/proposals are read in parallel, so the two can be out of step: the owner decides on what
        // approving does NOW. Tynn's "from" is the ruleset's value when it read the proposal; the client only adds
        // the current value when the rules it holds differ, and never guesses which repository a name means.
        const v = view();
        const q = (key: string, from: unknown, repo: string | null = 'sample-app') => ({ id: 'q9', repo, agent: 'builder', reason: null, changes: [{ key, from, to: 'off' }], widens: [], expectedRevision: 4, createdAt: null, expiresIn: null, canDecide: true });
        expect(proposalNow(v, q('claim.mode', 'off'), 'claim.mode')).toEqual({ now: 'optional' });
        expect(proposalNow(v, q('claim.mode', 'optional'), 'claim.mode')).toBeNull();
        expect(proposalNow(v, q('approvals.default', null), 'approvals.default')).toBeNull();
        expect(proposalNow(v, q('claim.mode', 'off', 'not-a-repo'), 'claim.mode')).toBeNull();
        expect(proposalNow(v, q('claim.mode', 'off', null), 'claim.mode')).toBeNull();
        const twin = { ...v, repositories: [...v.repositories, { ...v.repositories[0]!, id: 'r2' }] };
        expect(proposalNow(twin, q('claim.mode', 'off'), 'claim.mode')).toBeNull();
    });

    it('editableKeys offers each scope only the catalogue\'s keys for it; an agent also gets the permissions, allow or deny as tynn.ai offers', () => {
        const v = view();
        expect(editableKeys(v.catalogue, 'repository').map((k) => k.key)).toEqual(['tier.ceiling', 'wip.limit', 'wip.counts', 'claim.mode', 'review.owner_may_self_review', 'release.signoff', 'approvals.default']);
        const agent = editableKeys(v.catalogue, 'agent');
        expect(agent.map((k) => k.key)).toEqual(['tier', 'wip.limit', 'permissions.start', 'permissions.finish']);
        expect(agent.find((k) => k.key === 'permissions.start')).toMatchObject({ type: 'enum', values: ['allow', 'deny'], label: 'Allowed: Start work' });
        expect(editableKeys(v.catalogue, 'repository').find((k) => k.key === 'approvals.default')).toMatchObject({ type: 'enum', values: ['none', 'owner'] });
    });

    it('overridableKeys is the catalogue\'s overridable keys, permissions and the approval grid, as tynn.ai lists them', () => {
        expect(overridableKeys(view().catalogue).map((k) => k.key)).toEqual([
            'tier.ceiling', 'wip.limit', 'permissions.start', 'permissions.finish', 'approvals.default', 'approvals.work.slice.default', 'approvals.work.slice.start', 'approvals.work.slice.finish',
        ]);
    });

    it('a name of the approval grid that Tynn does not list as overridable is not offered: nothing reads it (Tynn #1400)', () => {
        const c = view().catalogue;
        expect(c.approvalActions).toContain('restart');
        expect(overridableKeys(c).map((k) => k.key)).not.toContain('approvals.work.slice.restart');
        const one = { ...c, overridable: ['permissions.finish'] };
        expect(overridableKeys(one).map((k) => k.key)).toEqual(['permissions.finish']);
    });

    it('a Tynn that lists them by prefix still has the whole grid offered', () => {
        const c = { ...view().catalogue, overridable: ['wip.limit', 'permissions.*', 'approvals.*'] };
        expect(overridableKeys(c).map((k) => k.key)).toEqual([
            'wip.limit', 'permissions.start', 'permissions.finish', 'approvals.default', 'approvals.work.slice.default', 'approvals.work.slice.start', 'approvals.work.slice.finish', 'approvals.work.slice.restart',
        ]);
    });

    it('an override stored under a name that is no longer offered keeps its label, so it can be told apart and cleared', () => {
        const c = view().catalogue;
        expect(ruleLabel(c, 'approvals.work.slice.restart')).toBe('Approvals: Slices, restart');
        expect(ruleLabel({ ...c, overridable: ['wip.limit'] }, 'permissions.start')).toBe('Allowed: Start work');
        // An action Tynn's list no longer has at all.
        expect(ruleLabel(c, 'approvals.work.slice.claim')).toBe('Approvals: Slices, claim');
        expect(ruleLabel(c, 'approvals.work.other.claim')).toBe('approvals.work.other.claim');
    });

    it('effectiveRows gives an agent in a repository every rule with its value and source, sorted by key', () => {
        expect(effectiveRows(view(), 'a1', 'r1').map((r) => [r.key, r.value, r.source])).toEqual([['claim.mode', 'optional', 'repository'], ['tier', 'bounded', 'agent'], ['wip.limit', 3, 'override']]);
        expect(effectiveRows(view(), 'a1', 'nope')).toEqual([]);
    });
});

describe('the core builds only the contract\'s bodies, and refuses what Tynn would', () => {
    it('a ruleset edit sends only the changed keys, null to clear, at the revision read, with the reason when given', () => {
        const v = view();
        const keys = editableKeys(v.catalogue, 'repository');
        expect(rulesEditBody(keys, { 'wip.limit': 3, 'claim.mode': 'optional' }, { 'wip.limit': '6', 'claim.mode': 'optional', 'tier.ceiling': '' }, 4, 'Two more hands'))
            .toEqual({ ok: true, body: { rules: { 'wip.limit': 6 }, expected_revision: 4, reason: 'Two more hands' } });
        expect(rulesEditBody(keys, { 'wip.limit': 3 }, { 'wip.limit': '' }, 4, '')).toEqual({ ok: true, body: { rules: { 'wip.limit': null }, expected_revision: 4 } });
        expect(rulesEditBody(keys, { 'review.owner_may_self_review': true }, { 'review.owner_may_self_review': 'false' }, 4, '')).toEqual({ ok: true, body: { rules: { 'review.owner_may_self_review': false }, expected_revision: 4 } });
        expect(rulesEditBody(keys, {}, { 'wip.counts': ['running', 'blocked'] }, 4, '')).toEqual({ ok: true, body: { rules: { 'wip.counts': ['running', 'blocked'] }, expected_revision: 4 } });
    });

    it('a ruleset edit refuses nothing changed, a value the catalogue does not offer, and a limit that is not a whole number', () => {
        const keys = editableKeys(view().catalogue, 'repository');
        expect(rulesEditBody(keys, { 'wip.limit': 3 }, { 'wip.limit': '3' }, 4, '')).toMatchObject({ ok: false, reason: expect.stringMatching(/nothing changed/i) });
        expect(rulesEditBody(keys, {}, { 'claim.mode': 'sometimes' }, 4, '')).toMatchObject({ ok: false, reason: expect.stringMatching(/Claiming/) });
        expect(rulesEditBody(keys, {}, { 'wip.limit': 'lots' }, 4, '')).toMatchObject({ ok: false, reason: expect.stringMatching(/WIP limit/) });
        expect(rulesEditBody(keys, {}, { 'nope.key': 'x' }, 4, '')).toMatchObject({ ok: false });
    });

    it('an override names an overridable key, the agent, the repository and a reason, at overrides_revision', () => {
        const v = view();
        expect(overrideSelectBody(v.catalogue, { agentId: 'a1', repositoryId: 'r1', key: 'wip.limit', reason: 'Pairing week' }, 7))
            .toEqual({ ok: true, body: { agent_id: 'a1', repository_id: 'r1', key: 'wip.limit', reason: 'Pairing week', expected_revision: 7 } });
        expect(overrideSelectBody(v.catalogue, { agentId: 'a1', repositoryId: 'r1', key: 'claim.mode', reason: 'x' }, 7)).toMatchObject({ ok: false });
        expect(overrideSelectBody(v.catalogue, { agentId: 'a1', repositoryId: 'r1', key: 'wip.limit', reason: '  ' }, 7)).toMatchObject({ ok: false, reason: expect.stringMatching(/reason/i) });
        expect(overrideSelectBody(v.catalogue, { agentId: '', repositoryId: 'r1', key: 'wip.limit', reason: 'x' }, 7)).toMatchObject({ ok: false });
    });

    it('a rejection needs a reason; the doors are the contract\'s, with the row\'s id', () => {
        expect(proposalRejectBody('Not this week')).toEqual({ ok: true, body: { reason: 'Not this week' } });
        expect(proposalRejectBody(' ')).toMatchObject({ ok: false });
        expect(rulesActionRequest('p1', 'rules.repo.edit', 'r1')).toEqual({ method: 'PUT', path: `${P}/rules/repos/r1` });
        expect(rulesActionRequest('p1', 'rules.agent.edit', 'a1')).toEqual({ method: 'PUT', path: `${P}/rules/agents/a1` });
        expect(rulesActionRequest('p1', 'rules.override.select', undefined)).toEqual({ method: 'POST', path: `${P}/rules/overrides` });
        expect(rulesActionRequest('p1', 'rules.override.clear', 'o1')).toEqual({ method: 'DELETE', path: `${P}/rules/overrides/o1` });
        expect(rulesActionRequest('p1', 'rule_proposal.approve', 'q1')).toEqual({ method: 'POST', path: `${P}/rules/proposals/q1/approve` });
        expect(rulesActionRequest('p1', 'rule_proposal.reject', 'q1')).toEqual({ method: 'POST', path: `${P}/rules/proposals/q1/reject` });
        expect(rulesActionRequest('p1', 'rules.repo.edit', undefined)).toBeNull();
        expect(rulesActionRequest('p1', 'rules.repo.preset', 'r1')).toBeNull();
        expect(rulesActionRequest('p1', 'spike_group.decide', '7')).toBeNull();
    });
});

describe('the page client reads and writes at the contract\'s doors, as the person', () => {
    it('reads GET /rules and GET /rules/proposals into one view', async () => {
        const { p, calls } = ports({ [`GET ${P}/rules`]: { status: 200, body: RULES }, [`GET ${P}/rules/proposals`]: { status: 200, body: PROPOSALS } });
        const r = await readTynnPage(p, 'ws1', 'rules', {});
        expect(r.ok && r.page === 'rules' && r.view.access === 'owner' && r.view.proposals.length).toBe(1);
        expect(calls.map((c) => `${c.method} ${c.path}`).sort()).toEqual([`GET ${P}/rules`, `GET ${P}/rules/proposals`]);
    });

    it('Tynn\'s 404 on the rules reads as "only the project owner sees the Rules", not as an error', async () => {
        const { p } = ports({});
        const r = await readTynnPage(p, 'ws1', 'rules', {});
        expect(r.ok && r.page === 'rules' && r.view.access).toBe('not-owner');
    });

    it('proposals that cannot be read leave the rules readable, and say so', async () => {
        const { p } = ports({ [`GET ${P}/rules`]: { status: 200, body: RULES }, [`GET ${P}/rules/proposals`]: { status: 500, body: { message: 'boom' } } });
        const r = await readTynnPage(p, 'ws1', 'rules', {});
        expect(r.ok && r.page === 'rules' && r.view.access === 'owner' ? [r.view.proposals.length, typeof r.view.proposalsRefused] : null).toEqual([0, 'string']);
    });

    it('an edit PUTs the contract\'s body; Tynn\'s stale_revision comes back with its code and the current revision', async () => {
        const { p, calls } = ports({ [`PUT ${P}/rules/repos/r1`]: { status: 422, body: STALE } });
        const r = await runTynnPageAction(p, 'ws1', { action: 'rules.repo.edit', id: 'r1', body: { rules: { 'wip.limit': 6 }, expected_revision: 3, reason: 'Two more hands' } });
        expect(calls).toEqual([{ path: `${P}/rules/repos/r1`, method: 'PUT', body: { rules: { 'wip.limit': 6 }, expected_revision: 3, reason: 'Two more hands' } }]);
        expect(r.ok).toBe(false);
        expect(!r.ok && 'code' in r ? [r.code, r.revision] : null).toEqual(['stale_revision', 5]);
    });

    it('every write sends only its contract body; clear sends expected_revision alone; approve sends none', async () => {
        const ok = { status: 200, body: { type: 'rule_override' } };
        const { p, calls } = ports({ [`POST ${P}/rules/overrides`]: ok, [`DELETE ${P}/rules/overrides/o1`]: ok, [`POST ${P}/rules/proposals/q1/approve`]: ok, [`POST ${P}/rules/proposals/q1/reject`]: ok, [`PUT ${P}/rules/agents/a1`]: ok });
        for (const input of [
            { action: 'rules.override.select', body: { agent_id: 'a1', repository_id: 'r1', key: 'wip.limit', reason: 'Pairing week', expected_revision: 7, extra: 'dropped' } },
            { action: 'rules.override.clear', id: 'o1', body: { expected_revision: 7, reason: 'dropped' } },
            { action: 'rule_proposal.approve', id: 'q1', body: { anything: 1 } },
            { action: 'rule_proposal.reject', id: 'q1', body: { reason: 'Not this week' } },
            { action: 'rules.agent.edit', id: 'a1', body: { rules: { tier: 'delegated' }, expected_revision: 2 } },
        ]) expect(await runTynnPageAction(p, 'ws1', input)).toEqual({ ok: true, page: null });
        expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
            ['POST', `${P}/rules/overrides`, { agent_id: 'a1', repository_id: 'r1', key: 'wip.limit', reason: 'Pairing week', expected_revision: 7 }],
            ['DELETE', `${P}/rules/overrides/o1`, { expected_revision: 7 }],
            ['POST', `${P}/rules/proposals/q1/approve`, undefined],
            ['POST', `${P}/rules/proposals/q1/reject`, { reason: 'Not this week' }],
            ['PUT', `${P}/rules/agents/a1`, { rules: { tier: 'delegated' }, expected_revision: 2 }],
        ]);
    });

    it('a write with no expected_revision is not sent', async () => {
        const { p, calls } = ports({});
        const r = await runTynnPageAction(p, 'ws1', { action: 'rules.repo.edit', id: 'r1', body: { rules: { 'wip.limit': 6 } } });
        expect(r.ok).toBe(false);
        expect(calls).toEqual([]);
    });
});

describe('the panel', () => {
    it('shows each repository\'s rules with its WIP and revision, and each agent\'s', () => {
        draw();
        // tynn.ai's own chip (Rules.jsx: `WIP ${count} / ${limit or 'no limit'}`; coordinator 2026-12-16).
        expect(text('[data-rules-repo="r1"] [data-rules-progress]')).toBe('WIP 2 / 3');
        expect(text('[data-rules-repo="r1"] [data-rule-value="wip.limit"]')).toContain('3');
        expect(text('[data-rules-repo="r1"] [data-rule-value="claim.mode"]')).toContain('optional');
        expect(text('[data-rules-repo="r1"] [data-rules-revision]')).toBe('revision 4');
        expect(text('[data-rules-agent="a1"] [data-rule-value="tier"]')).toContain('bounded');
        expect(text('[data-rules-agent="a1"] [data-rule-value="permissions.start"]')).toContain('allow');
    });

    it('a repository with no WIP limit says so as tynn.ai does', () => {
        const noLimit = { ...RULES, repositories: [{ ...RULES.repositories[0]!, wip: { count: 2, limit: null, counts: ['running'] } }] };
        act(() => root.render(<TynnRulesPanel state={{ state: 'ready', view: parseRules(noLimit, PROPOSALS)! }} op={null} onAction={vi.fn()} />));
        expect(text('[data-rules-repo="r1"] [data-rules-progress]')).toBe('WIP 2 / no limit');
    });

    it('edits a repository\'s rules at the revision read, sending only what changed', () => {
        const onAction = draw();
        click($('[data-rules-repo="r1"] [data-rules-edit]'));
        setValue($('[data-rules-form="repository:r1"] [data-rule-input="wip.limit"]'), '6');
        setValue($('[data-rules-form="repository:r1"] [data-rules-reason]'), 'Two more hands');
        submit('[data-rules-form="repository:r1"]');
        expect(onAction).toHaveBeenCalledWith({ action: 'rules.repo.edit', id: 'r1', body: { rules: { 'wip.limit': 6 }, expected_revision: 4, reason: 'Two more hands' } });
    });

    it('a stale revision says the rules moved on and were read again, with Tynn\'s revision', () => {
        const refusal = { ok: false as const, state: 'transition-refused' as const, reason: STALE.message, code: 'stale_revision', revision: 5 };
        draw({ op: { key: 'repository:r1', phase: 'refused', refusal } as RulesOp });
        expect(text('[data-rules-stale]')).toMatch(/changed since you read it/i);
        expect(text('[data-rules-stale]')).toContain('revision 5');
        expect($('[data-rules-refused]')).toBeNull();
    });

    it('any other refusal shows Tynn\'s words and the rule it names', () => {
        const refusal = { ok: false as const, state: 'transition-refused' as const, reason: BAD_VALUE.message, code: 'rule', rule: { scope: 'repository', key: 'wip.limit' }, missing: ['wip.limit'], fix: { who: 'owner' } };
        draw({ op: { key: 'repository:r1', phase: 'refused', refusal } as RulesOp });
        expect(text('[data-rules-refused]')).toContain('wip.limit must be a whole number.');
        expect(text('[data-rules-refused]')).toContain('repository · wip.limit');
    });

    it('lists the overrides in force with Clear (at overrides_revision), and selects a new one with a reason', () => {
        const onAction = draw();
        expect($$('[data-rule-override]').map((el) => el.getAttribute('data-rule-override'))).toEqual(['o1']);
        expect(text('[data-rule-override="o1"]')).toContain('Pairing week');
        expect(text('[data-rule-override="o1"]')).toContain('builder');
        expect(text('[data-rule-override="o1"]')).toContain('sample-app');
        click($('[data-rule-override="o1"] [data-override-clear]'));
        expect(onAction).toHaveBeenLastCalledWith({ action: 'rules.override.clear', id: 'o1', body: { expected_revision: 7 } });
        click($('[data-override-new]'));
        setValue($('[data-override-form] [data-override-agent]'), 'a1');
        setValue($('[data-override-form] [data-override-repo]'), 'r1');
        setValue($('[data-override-form] [data-override-key]'), 'permissions.start');
        setValue($('[data-override-form] [data-override-reason]'), 'Lets it start here');
        submit('[data-override-form]');
        expect(onAction).toHaveBeenLastCalledWith({ action: 'rules.override.select', body: { agent_id: 'a1', repository_id: 'r1', key: 'permissions.start', reason: 'Lets it start here', expected_revision: 7 } });
        // Only overridable keys are offered.
        expect([...($('[data-override-form] [data-override-key]') as HTMLSelectElement).options].map((o) => o.value)).not.toContain('approvals.work.slice.restart');
        expect([...($('[data-override-form] [data-override-key]') as HTMLSelectElement).options].map((o) => o.value)).not.toContain('claim.mode');
    });

    it('shows the effective rules for an agent in a repository, each with where it comes from', () => {
        draw();
        expect(text('[data-effective-row="wip.limit"]')).toMatch(/WIP limit.*3.*override/);
        expect(text('[data-effective-row="claim.mode"]')).toMatch(/Claiming.*optional.*repository/);
    });

    it('shows a pending proposal\'s diff, reason, agent and that it widens; approve, or reject with a reason', () => {
        const onAction = draw();
        expect(text('[data-rule-proposal="q1"] [data-proposal-change="wip.limit"]')).toMatch(/WIP limit.*3.*5/);
        expect(text('[data-rule-proposal="q1"]')).toContain('Room for two more');
        expect(text('[data-rule-proposal="q1"]')).toContain('builder');
        expect($('[data-rule-proposal="q1"] [data-proposal-widens]')).not.toBeNull();
        click($('[data-rule-proposal="q1"] [data-proposal-approve]'));
        expect(onAction).toHaveBeenLastCalledWith({ action: 'rule_proposal.approve', id: 'q1' });
        click($('[data-rule-proposal="q1"] [data-proposal-reject-open]'));
        setValue($('[data-rule-proposal="q1"] [data-proposal-reject-reason]'), 'Not this week');
        submit('[data-rule-proposal="q1"] form[data-proposal-reject-form]');
        expect(onAction).toHaveBeenLastCalledWith({ action: 'rule_proposal.reject', id: 'q1', body: { reason: 'Not this week' } });
    });

    it('a proposal whose "from" the rules no longer hold says what it is now; the widens mark and its lines are Tynn\'s only', () => {
        const stale = { ...PROPOSALS, proposals: [{ ...PROPOSALS.proposals[0]!, proposal: 'q2', changes: [{ key: 'claim.mode', from: 'required', to: 'off' }], widens: [] }] };
        const v = parseRules(RULES, stale)!;
        act(() => root.render(<TynnRulesPanel state={{ state: 'ready', view: v }} op={null} onAction={vi.fn()} />));
        expect(text('[data-rule-proposal="q2"] [data-proposal-change="claim.mode"]')).toBe('Claiming: required → off · now optional');
        expect(text('[data-rule-proposal="q2"] [data-proposal-now]')).toBe('now optional');
        // Tynn sent no widens: the client does not judge required/optional/off itself.
        expect($('[data-rule-proposal="q2"] [data-proposal-widens]')).toBeNull();

        draw();
        expect($('[data-rule-proposal="q1"] [data-proposal-now]')).toBeNull();
        expect($$('[data-rule-proposal="q1"] [data-proposal-widens-line]').map((el) => (el.textContent ?? '').trim())).toEqual(['wip.limit']);
    });

    it('a preset is tynn.ai\'s: an "Open in Tynn" link to rules_url, and no preset control', () => {
        draw();
        const link = $('[data-rules-open-tynn]') as HTMLAnchorElement | null;
        expect(link?.getAttribute('href')).toBe(RULES_URL);
        expect(link?.getAttribute('target')).toBe('_blank');
        expect($('[data-rules-preset]')).toBeNull();
    });

    it('anyone but the project owner sees only that the Rules are the owner\'s', () => {
        act(() => root.render(<TynnRulesPanel state={{ state: 'ready', view: { access: 'not-owner' } as RulesView }} op={null} onAction={vi.fn()} />));
        expect(text('[data-rules-not-owner]')).toMatch(/only the project owner/i);
        expect($('[data-rules-repo]')).toBeNull();
    });
});
