// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseRules, proposalIsForOwn, proposalNow, type RulesOwnerView } from '../src/core/tynn-rules.js';
import { TynnRulesPanel } from '../src/renderer/components/TynnRulesPanel.js';

/**
 * Tynn #1416: THE WORKSPACE'S OWN REPOSITORY IS NOT IN THE RULES. It always uses the workspace's rules, and Tynn refuses
 * an edit there, so the tab shows no card and no choice for it; the workspace's rules are shown instead.
 *  - Tynn says so by sending the workspace's rules (`workspace`). Its own repositories are every one of kind `envelope`;
 *    where none is, the oldest whose address ends in `.agi`. Any other `.agi` name is a product's.
 *  - A Tynn that does not send `workspace` still takes an edit there, and it counts: nothing changes with that one.
 *  - An agent's override that is in force there still counts: it is shown and can be cleared.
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
const click = (sel: string) => { const el = $(sel); if (!el) throw new Error(`nothing to click: ${sel}`); act(() => { (el as HTMLElement).click(); }); };
const cards = () => $$('[data-rules-repo]').map((el) => el.getAttribute('data-rules-repo'));
const options = (sel: string) => [...($(sel)?.querySelectorAll('option') ?? [])].map((o) => o.getAttribute('value'));

type Repo = Record<string, unknown> & { id: string };
const set = (id: string, rules: Record<string, unknown> = {}, uses?: 'workspace' | 'own') => ({
    id, revision: 3, rules, ...(uses ? { uses } : {}), preset_id: null, updated_at: null, history: [],
});
const repo = (id: string, name: string, kind: string | null, uses: 'workspace' | 'own' | undefined = 'workspace'): Repo => ({
    id, name, url: `https://git.example.test/${name}`, kind, ruleset: set(`rs-${id}`, { 'wip.limit': 3 }, uses), wip: { count: 0, limit: 3, counts: ['running'] },
});
const APP = repo('01b', 'sample/app', 'code', 'own');
const OWN = repo('01a', 'sample/space.agi', 'envelope');
const override = (id: string, repositoryId: string) => ({
    id, agent_id: 'a1', repository_id: repositoryId, key: 'wip.limit', reason: null, source: 'agent', selected_by: null, created_at: null, revoked_at: null, revoked_by: null,
});
const proposal = (id: string, name: string) => ({
    proposal: id, repo: name, agent: 'builder', reason: 'More room', changes: [{ key: 'wip.limit', from: 2, to: 5 }], widens: [],
    expected_revision: 3, created_at: null, expires_in: null, can_decide: true,
});
/** GET /rules as Tynn sends it with the workspace's rules (`workspace`). */
function answer(repositories: Repo[], more: Record<string, unknown> = {}) {
    return {
        schema: 'rules.v1', project_id: 'p1', can_manage_rules: true, overrides_revision: 7,
        workspace: { ruleset: set('ws', { 'wip.limit': 9 }) },
        repositories,
        agents: [{ id: 'a1', name: 'builder', status: 'active', ruleset: set('as1', { tier: 'bounded' }) }],
        overrides: [],
        effective: repositories.map((r) => ({ agent_id: 'a1', repository_id: r.id, rules: { 'wip.limit': { key: 'wip.limit', value: 3, source: 'repository', scope: 'repository', revision: 3 } } })),
        catalogue: {
            keys: [
                { key: 'tier', label: 'Autonomy tier', scopes: ['agent'], type: 'enum', values: ['advisory', 'bounded'], overridable: false },
                { key: 'wip.limit', label: 'WIP limit', scopes: ['repository', 'agent'], type: 'limit', overridable: true },
            ],
            overridable: ['wip.limit'],
        },
        rules_url: 'https://tynn.ai/u/sample-owner/sample-project/details#rules',
        ...more,
    };
}
/** The same from a Tynn before the workspace had rules of its own: neither `workspace` nor `uses`. */
function older(repositories: Repo[]) {
    const { workspace: _workspace, ...rest } = answer(repositories.map((r) => {
        const { uses: _uses, ...ruleset } = r.ruleset as Record<string, unknown>;
        return { ...r, ruleset };
    }));
    return rest;
}
function read(json: unknown, proposals: unknown[] = []): RulesOwnerView {
    const v = parseRules(json, { type: 'rule_proposal.pending', proposals });
    if (!v) throw new Error('fixture did not parse');
    return v;
}
function draw(json: unknown, proposals: unknown[] = []) {
    const onAction = vi.fn();
    act(() => root.render(<TynnRulesPanel state={{ state: 'ready', view: read(json, proposals) }} op={null} onAction={onAction} />));
    return onAction;
}
const products = (json: unknown) => read(json).repositories.map((r) => r.id);

describe('which repository is the workspace\'s own', () => {
    it('every one of kind envelope, wherever it stands in the list', () => {
        expect(products(answer([OWN, APP]))).toEqual(['01b']);
        expect(products(answer([APP, OWN]))).toEqual(['01b']);
        expect(products(answer([OWN, APP, repo('01c', 'sample/second', 'envelope')]))).toEqual(['01b']);
        expect(read(answer([APP, OWN])).ownRepositories.map((r) => r.id)).toEqual(['01a']);
    });

    it.each(['sample/space.agi', 'sample/space.agi.git', 'sample/space.agi/', 'sample/SPACE.AGI'])('where none is, the oldest whose address ends in .agi: %s', (name) => {
        const later = repo('01c', 'sample/other.agi', null);
        expect(products(answer([later, APP, repo('01a', name, null)]))).toEqual(['01c', '01b']);
    });

    it('a product keeps its card, also one whose name ends the same or only holds it', () => {
        expect(products(answer([OWN, repo('01c', 'sample/other.agi', 'code')]))).toEqual(['01c']);
        expect(products(answer([APP, repo('01c', 'sample/space.agile', null), repo('01d', 'sample/agi', null)]))).toEqual(['01b', '01c', '01d']);
    });

    it('a Tynn that sends no rules of the workspace still takes an edit there: every repository keeps its card', () => {
        const { kind: _kind, ...untagged } = OWN;
        for (const own of [OWN, untagged as Repo]) {
            const v = read(older([own, APP]));
            expect(v.repositories.map((r) => r.id)).toEqual(['01a', '01b']);
            expect(v.ownRepositories).toEqual([]);
            expect(v.workspace).toBeNull();
        }
        draw(older([OWN, APP]));
        expect(cards()).toEqual(['01a', '01b']);
        expect($('[data-rules-repo="01a"] [data-rules-edit]')).not.toBeNull();
        expect($('[data-rules-workspace]')).toBeNull();
    });
});

describe('the page', () => {
    it('shows the workspace\'s rules and a card for each product repository, and counts those only', () => {
        draw(answer([OWN, APP]));
        expect(cards()).toEqual(['01b']);
        expect(text('[data-rules-repos] h2')).toMatch(/^Repositories ?1$/);
        expect(text('[data-rules-workspace] [data-rule-value="wip.limit"]')).toBe('WIP limit9');
        expect(host.textContent).not.toContain('space.agi');
    });

    it('offers no edit of the workspace\'s rules, for which Tynn has no door here, and says where they are changed', () => {
        draw(answer([OWN, APP]));
        expect($('[data-rules-workspace]')).not.toBeNull();
        expect($('[data-rules-workspace] [data-rules-edit]')).toBeNull();
        expect(text('[data-rules-workspace]')).toContain('Change in Tynn');
        expect($('[data-rules-repo="01b"] [data-rules-edit]')).not.toBeNull();
    });

    it('opens the place in Tynn where the rules of the workspace are changed, outside Genie', () => {
        draw(answer([OWN, APP]));
        const change = $('[data-rules-workspace] a[data-rules-workspace-change]');
        expect(change?.getAttribute('href')).toBe('https://tynn.ai/u/sample-owner/sample-project/details#rules');
        expect(change?.getAttribute('target')).toBe('_blank');
        expect(change?.getAttribute('rel')).toBe('noreferrer');
    });

    it('has no button where Tynn gave no address, and still says where the rules are changed', () => {
        draw({ ...answer([OWN, APP]), rules_url: null });
        expect($('[data-rules-workspace] [data-rules-workspace-change]')).toBeNull();
        expect(text('[data-rules-workspace]')).toContain('They are changed in Tynn.');
    });

    it('offers it in neither choice of a repository', () => {
        draw(answer([OWN, APP]));
        expect(options('[data-effective-repo]')).toEqual(['01b']);
        expect($$('[data-effective-row]')).toHaveLength(1);
        click('[data-override-new]');
        expect(options('[data-override-repo]')).toEqual(['01b']);
    });

    it('a workspace with only its own repository shows its rules, and no choice that has nothing in it', () => {
        draw(answer([OWN]));
        expect(cards()).toEqual([]);
        expect(text('[data-rules-workspace] [data-rule-value="wip.limit"]')).toBe('WIP limit9');
        expect(text('[data-rules-repos]')).toContain('No product repository yet');
        expect($('[data-override-new]')).toBeNull();
        expect($('[data-rules-effective]')).toBeNull();
        expect($('[data-rules-agent="a1"] [data-rules-edit]')).not.toBeNull();
    });

    it('an override in force there is still shown, and can be cleared', () => {
        const onAction = draw(answer([OWN, APP], { overrides: [override('o1', '01a'), override('o2', '01b')] }));
        expect(text('[data-rule-override="o1"]')).toContain("builder in the workspace's own repository");
        expect(text('[data-rule-override="o2"]')).toContain('builder in sample/app');
        click('[data-rule-override="o1"] [data-override-clear]');
        expect(onAction).toHaveBeenLastCalledWith({ action: 'rules.override.clear', id: 'o1', body: { expected_revision: 7 } });
    });
});

describe('saving a repository that uses the workspace\'s rules', () => {
    const FOLLOWS = repo('01c', 'sample/site', 'code', 'workspace');
    const said = (id: string) => {
        click(`[data-rules-repo="${id}"] [data-rules-edit]`);
        return text(`[data-rules-form="repository:${id}"] [data-rules-makes-own]`);
    };

    it('says before Save that it gets its own rules, and what that means', () => {
        draw(answer([OWN, APP, FOLLOWS]));
        expect($('[data-rules-makes-own]')).toBeNull();
        expect(said('01c')).toBe('Saving gives this repository its own rules: later changes to the workspace\'s rules no longer reach it.');
        const form = $('[data-rules-form="repository:01c"]')!;
        const order = form.querySelector('[data-rules-makes-own]')!.compareDocumentPosition(form.querySelector('[data-rules-save]')!);
        expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('says nothing for a repository that has its own rules, for an agent, or when Tynn does not say which it uses', () => {
        draw(answer([OWN, APP, FOLLOWS]));
        expect(said('01b')).toBe('');
        click('[data-rules-agent="a1"] [data-rules-edit]');
        expect($('[data-rules-form="agent:a1"]')).not.toBeNull();
        expect($('[data-rules-makes-own]')).toBeNull();
        act(() => root.unmount());
        root = createRoot(host);
        draw(older([APP, FOLLOWS]));
        expect(said('01c')).toBe('');
        expect($('[data-rules-form="repository:01c"]')).not.toBeNull();
    });
});

describe('a proposal that waited for the workspace\'s own repository', () => {
    it('can only be rejected: approving it would be refused', () => {
        draw(answer([OWN, APP]), [proposal('q1', 'sample/space.agi'), proposal('q2', 'sample/app')]);
        expect($('[data-rule-proposal="q1"] [data-proposal-approve]')).toBeNull();
        expect($('[data-rule-proposal="q1"] [data-proposal-reject-open]')).not.toBeNull();
        expect(text('[data-rule-proposal="q1"] [data-proposal-own]')).toContain('always uses the workspace\'s rules');
        expect($('[data-rule-proposal="q2"] [data-proposal-approve]')).not.toBeNull();
        expect($('[data-rule-proposal="q2"] [data-proposal-own]')).toBeNull();
    });

    it('still says what the rule is now, and a name that a product has too is not taken for the workspace\'s', () => {
        const v = read(answer([OWN, APP]), [proposal('q1', 'sample/space.agi')]);
        expect(proposalNow(v, v.proposals[0]!, 'wip.limit')).toEqual({ now: 3 });
        const twice = read(answer([OWN, repo('01c', 'sample/space.agi', 'code')]), [proposal('q1', 'sample/space.agi')]);
        expect(proposalIsForOwn(twice, twice.proposals[0]!)).toBe(false);
        expect(proposalNow(twice, twice.proposals[0]!, 'wip.limit')).toBeNull();
    });
});
