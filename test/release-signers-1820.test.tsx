// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseReleaseDecision } from '../src/core/tynn-pages.js';
import { editableKeys, parseRules, rulesEditBody, ruleWords, type RulesOwnerView } from '../src/core/tynn-rules.js';
import { TynnReleasesPanel } from '../src/renderer/components/TynnReleasesPanel.js';
import { TynnRulesPanel } from '../src/renderer/components/TynnRulesPanel.js';
import { FormsOfWorkspace } from '../src/renderer/kept-forms.js';

/**
 * WHO SIGNS A RELEASE (Tynn #1820): the choices of tynn.ai's Rules page, by name and never by id, with what the choice gives and
 * who still may not sign, before it is saved. A Tynn that does not say who can be named leaves the rule as it was.
 */
let host: HTMLDivElement;
let root: Root;
let workspace = 0;
beforeEach(() => {
    // What is typed is kept per workspace: each test has one of its own.
    workspace += 1;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); localStorage.clear(); });
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel);
const $$ = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];
const words = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const click = (sel: string) => act(() => { const el = $(sel); if (!el) throw new Error(`nothing to click: ${sel}`); el.click(); });
const choose = (sel: string, value: string) => act(() => {
    const el = $<HTMLSelectElement>(sel); if (!el) throw new Error(`nothing to choose in: ${sel}`);
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
});

const set = (id: string, rules: Record<string, unknown>) => ({ id, revision: 3, rules, preset_id: null, updated_at: null, history: [] });
const SIGNERS = {
    people: [{ id: '7', name: 'Reader', you: true }, { id: '8', name: 'Second Person', you: false }],
    agents: [
        { id: 'a1', name: 'builder', manager: false, active: true, no: false },
        { id: 'a2', name: 'releaser', manager: true, active: true, no: false },
        { id: 'a3', name: 'sleeper', manager: false, active: false, no: false },
        { id: 'a4', name: 'closed', manager: false, active: true, no: true },
    ],
};
interface Given { signoff?: unknown; signers?: unknown; agents?: boolean; rules?: Record<string, unknown>; own?: Record<string, unknown>; overrides?: Record<string, unknown>[] }
function view({ signoff, signers = SIGNERS, agents = true, rules = {}, own = {}, overrides = [] }: Given = {}): RulesOwnerView {
    return parseRules({
        schema: 'rules.v1', project_id: 'p1', can_manage_rules: true, overrides_revision: 7,
        repositories: [{ id: 'r1', name: 'sample-app', url: 'https://git.example.test/app', kind: 'code', wip: { count: 0, limit: null, counts: [] }, ruleset: set('rs1', { 'claim.mode': 'off', ...(signoff === undefined ? {} : { 'release.signoff': signoff }), ...rules }) }],
        agents: SIGNERS.agents.map((a) => ({ id: a.id, name: a.name, status: 'active', ruleset: set(`s-${a.id}`, a.id === 'a1' ? own : {}) })),
        overrides: overrides.map((o, i) => ({ id: `o${i}`, agent_id: 'a1', repository_id: 'r1', revoked_at: null, ...o })), effective: [],
        catalogue: {
            keys: [
                { key: 'claim.mode', label: 'Claiming', scopes: ['repository'], type: 'enum', values: ['off', 'optional'] },
                { key: 'release.signoff', label: 'Release sign-off', scopes: ['repository'], type: 'signers', values: ['owner'], ...(agents ? { agents: true } : {}) },
            ], tiers: [], wip_states: [], permissions: [], approval_surfaces: [], approval_actions: [], approval_levels: [], overridable: [],
        },
        ...(signers === null ? {} : { release_signers: signers }),
    }, { type: 'rule_proposal.pending', proposals: [] })!;
}
function open(given: Given = {}) {
    const onAction = vi.fn();
    const draw = (now: Given) => act(() => root.render(<FormsOfWorkspace.Provider value={`ws${workspace}`}><TynnRulesPanel state={{ state: 'ready', view: view(now) }} op={null} onAction={onAction} /></FormsOfWorkspace.Provider>));
    draw(given);
    click('[data-rules-repo="r1"] [data-rules-edit]');
    return { draw, onAction, save: () => act(() => $('[data-rules-form]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))) };
}
const sent = (onAction: ReturnType<typeof vi.fn>) => onAction.mock.calls[0]?.[0].body.rules;
const tags = () => $$('[data-signer]').map((el) => words(el));
const warnings = () => $$('[data-signer-note]').map((el) => words(el.querySelector('span')));

describe('the three choices', () => {
    it('are tynn.ai\'s own; a rule that is not set is the owner', () => {
        open();
        expect($$('[data-signers-choice] option').map(words)).toEqual(['You, the owner', 'You, or any release manager agent', 'People and agents I name']);
        expect($<HTMLSelectElement>('[data-signers-choice]')!.value).toBe('owner');
        expect($('[data-signer-gives]')).toBeNull();
    });

    it('by role: says who has it now and what it gives, and sends it', () => {
        const { onAction, save } = open();
        choose('[data-signers-choice]', 'release_manager_agent');
        expect(words($('[data-signers-managers]'))).toBe('Now: releaser. An agent that gets the role later may sign too.');
        expect(words($('[data-signer-gives] b'))).toBe('What this gives agents with this role');
        expect(words($('[data-signer-gives]'))).toContain('It allows no deployment, and no agent can change this rule.');
        save();
        expect(sent(onAction)).toEqual({ 'release.signoff': 'release_manager_agent' });
    });

    it('by name: people and agents are added and taken off, an agent with its icon; an id is never shown', () => {
        const { onAction, save } = open();
        choose('[data-signers-choice]', 'named');
        expect(words($('[data-signers-none]'))).toBe('Choose at least one person or agent.');
        save();
        expect(onAction).not.toHaveBeenCalled();
        expect(words($('[data-rules-form-error]'))).toBe('Choose at least one person or agent.');
        expect($$('[data-signer-add] option').map(words)).toEqual(['Add a person or agent', 'You', 'Second Person', 'builder', 'releaser, release manager', 'sleeper', 'closed']);
        choose('[data-signer-add]', '8');
        choose('[data-signer-add]', 'agent:a1');
        expect(tags()).toEqual(['Second Person', 'builder']);
        expect($$('[data-signer]').map((el) => el.getAttribute('data-signer'))).toEqual(['person', 'agent']);
        expect($$('[data-signer-add] option').map(words)).not.toContain('builder');
        expect(words($('[data-signer-gives] b'))).toBe('What this gives builder');
        expect(words($('[data-signers-said]'))).toContain('What this gives builder: It may sign a finished release');
        act(() => $$('[data-signer]')[0]!.click());
        expect(tags()).toEqual(['builder']);
        expect(document.activeElement).toBe($$('[data-signer]')[0]);
        save();
        expect(sent(onAction)).toEqual({ 'release.signoff': ['agent:a1'] });
        expect(host.querySelector('form')!.textContent).not.toMatch(/agent:|a1/);
    });

    it('going to another choice and back changes nothing', () => {
        const { onAction, save } = open({ signoff: ['7', 'agent:a1'] });
        choose('[data-signers-choice]', 'owner');
        choose('[data-signers-choice]', 'named');
        expect(tags()).toEqual(['You', 'builder']);
        save();
        expect(onAction).not.toHaveBeenCalled();
        expect(words($('[data-rules-form-error]'))).toBe('Nothing changed.');
    });
});

describe('changed elsewhere while it is typed', () => {
    it('what was chosen stays, and the newer value is offered in words, whichever of the two is a list', () => {
        const { draw } = open({ signoff: ['7'] });
        choose('[data-signer-add]', 'agent:a1');
        draw({ signoff: 'release_manager_agent' });
        expect(tags()).toEqual(['You', 'builder']);
        expect(words($('[data-form-newer] span'))).toBe('Changed elsewhere while you typed: You, or any release manager agent');
        click('[data-action="take-newer"]');
        expect($<HTMLSelectElement>('[data-signers-choice]')!.value).toBe('release_manager_agent');
    });
});

describe('who still may not sign, said before Save', () => {
    const NEVER = { key: 'approvals.work.release.finish', value: 'human-only' };
    it.each<[string, Given, string[]]>([
        ['one that is not active', { signoff: ['7', 'agent:a3'] }, ['sleeper cannot sign now: it is not active.']],
        ['one with a No of its own', { signoff: ['7', 'agent:a4'] }, ['closed still may not sign: releasing is set to No for it.']],
        ['one with Never as its own approval', { signoff: ['7', 'agent:a1'], own: { 'approvals.work.release.finish': 'human-only' } }, ['builder still may not sign: releasing is set to No for it.']],
        ['a No for it in this repository', { signoff: ['7', 'agent:a1'], overrides: [{ key: 'permissions.release', value: 'deny' }] }, ['builder still may not sign in sample-app: releasing is set to No for it there.']],
        ['Never for it in this repository', { signoff: ['7', 'agent:a1'], overrides: [NEVER] }, ['builder still may not sign in sample-app: releasing is set to No for it there.']],
        ['a No for it there that was taken back', { signoff: ['7', 'agent:a1'], overrides: [{ ...NEVER, revoked_at: '2026-12-01T00:00:00Z' }] }, []],
        ['a Yes for it there over a No of its own', { signoff: ['7', 'agent:a4'], overrides: [{ key: 'permissions.release', value: 'allow', agent_id: 'a4' }] }, []],
        ['a repository that says No to every agent', { signoff: ['7', 'agent:a1', 'agent:a2'], rules: { 'permissions.release': 'deny' } }, ['No agent can sign: “Mark a release as released” is set to Never for every agent.']],
        ['one that is gone', { signoff: ['7', 'agent:zz'] }, ['An agent that is gone is still on the list.']],
    ])('%s', (_, given, expected) => {
        open(given);
        expect(warnings()).toEqual(expected);
        expect($('[data-signers-stuck]')).toBeNull();
    });

    it('nobody is left who could: said, and for a person on the list it is not', () => {
        open({ signoff: ['agent:a3', 'agent:a4'] });
        expect(words($('[data-signers-stuck]'))).toBe('Nobody on this list could sign now, so nothing could be released.');
        expect($('[data-signer-gives]')).toBeNull();
        choose('[data-signer-add]', '8');
        expect($('[data-signers-stuck]')).toBeNull();
    });
});

describe('a Tynn that does not say who can be named', () => {
    it.each<[string, Given]>([['no lists', { signers: null }], ['the rule takes no agents', { agents: false }], ['another shape', { signers: { people: 'x' } }]])('%s: the rule is as it was', (_, given) => {
        open(given);
        expect($('[data-signers-choice]')).toBeNull();
        expect($$('[data-rule-input="release.signoff"] option').map(words)).toEqual(['unset', 'owner']);
    });

    it.each<[unknown, string]>([
        [['7', 'agent:a1', 'agent:a2'], '1 person and 2 agents named in Tynn'],
        ['release_manager_agent', 'You, or any release manager agent'],
    ])('a value it cannot offer is said in words, and saving another rule leaves it', (signoff, said) => {
        const { onAction, save } = open({ signers: null, signoff });
        expect(words($('[data-rule-signers="release.signoff"]'))).toBe(`${said}. Change it in Tynn.`);
        expect($('[data-rule-input="release.signoff"]')).toBeNull();
        choose('[data-rule-input="claim.mode"]', 'optional');
        save();
        expect(sent(onAction)).toEqual({ 'claim.mode': 'optional' });
    });

    it('such a value cannot be written from here either', () => {
        const v = view({ signers: null }), keys = editableKeys(v.catalogue, 'repository');
        expect(rulesEditBody(keys, {}, { 'release.signoff': ['7'] }, 3, '').ok).toBe(false);
        expect(rulesEditBody(keys, {}, { 'release.signoff': 'release_manager_agent' }, 3, '').ok).toBe(false);
        expect(rulesEditBody(editableKeys(view().catalogue, 'repository'), {}, { 'release.signoff': ['<b>'] }, 3, '').ok).toBe(false);
    });
});

describe('by name everywhere', () => {
    it('in the list of rules, and where somebody left', () => {
        const v = view({ signoff: ['7', '8', 'agent:a1', '99'] });
        expect(ruleWords(v, 'release.signoff', ['7', '8', 'agent:a1', '99'])).toBe('You, Second Person, builder and Somebody who left');
        expect(ruleWords(v, 'release.signoff', null)).toBe('You, the owner');
        expect(ruleWords(v, 'claim.mode', null)).toBe('unset');
        act(() => root.render(<TynnRulesPanel state={{ state: 'ready', view: v }} op={null} onAction={vi.fn()} />));
        expect(words($('[data-rules-repo="r1"] [data-rule-value="release.signoff"] dd'))).toBe('You, Second Person, builder and Somebody who left');
    });
});

describe('a decision an agent signed', () => {
    const draw = (signedBy: unknown) => {
        const decision = parseReleaseDecision({ schema: 'release_decision.v1', version: { id: 'v1' }, required: true, draft: null, decision: { signed: true, valid: true, problem: null, signed_by: signedBy, signed_at: '2026-12-12T10:00:00Z', in: [], not_in: [], evidence: [] } })!;
        act(() => root.render(<TynnReleasesPanel state={{ state: 'ready', view: { releases: [], totalSlices: 0, kind: null, waiting: [{ id: 'v1', number: '1.0', title: 'One', kind: null, decision, decisionRefused: null }] } }} />));
        return { said: words($('[data-decision-signer]')), icon: $('[data-decision-signer] svg, [data-decision-signer] [data-icon]')?.outerHTML ?? '' };
    };
    it('says so, with an icon of its own', () => {
        const agent = draw({ id: null, name: 'the agent releaser', agent: { id: 'a2', name: 'releaser' } }), person = draw({ id: '7', name: 'Reader' });
        expect(agent.said).toMatch(/^Signed by the agent releaser · /);
        expect(person.said).toMatch(/^Signed by Reader · /);
        expect(agent.icon).not.toBe('');
        expect(agent.icon).not.toBe(person.icon);
    });
});

describe('no agent reaches this rule through Genie', () => {
    it('none of the tools an agent has names the door it is written through', () => {
        const tools = readdirSync('src/main').filter((f) => /^(?:mcp-|builtin-tool)/.test(f));
        expect(tools.length).toBeGreaterThan(5);
        for (const f of tools) expect(readFileSync(`src/main/${f}`, 'utf8'), f).not.toMatch(/tynnPageAction|runTynnPageAction|runTynnRulesAction|rules\.repo\.edit/);
    });
});
