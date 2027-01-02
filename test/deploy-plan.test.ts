import { describe, expect, it } from 'vitest';
import { DEEDS, rulesFrom, type DeployRules } from '../src/core/deploy-rules.js';
import type { BillChange } from '../src/core/deploy-estimate.js';
import { approvalClass, canonicalJson, makePlan, type DeployTarget, type PlanInput, type PlanStep } from '../src/main/deploy-plan.js';

/**
 * DEPLOYMENT D0-1 (Tynn #871; spec .ai/plans/specs/deployment.md §4, decision D3). A plan is what Genie WOULD do to a
 * cloud account, made from reads only. Its hash binds an approval to exactly that plan AND the live state it was made
 * against: if either changes, the hash changes and the approval no longer applies.
 *
 * Who decides is the person's rules (core/deploy-rules.ts); here with the ones that hold until they say otherwise, and with their own.
 */

const NOTHING: BillChange = { notKnown: false, monthly: [], once: [] };
const usd = (amount: string): BillChange => ({ ...NOTHING, monthly: [{ amount, currency: 'USD' }] });

const target = (over: Partial<DeployTarget> = {}): DeployTarget => ({
    id: 'tgt-1',
    accountId: 'acc-do-1',
    provider: 'digitalocean',
    deployedBefore: true,
    adopted: false,
    managed: true,
    ...over,
});

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
    target: target(),
    steps: [{ kind: 'deploy', resource: { kind: 'app', name: 'shop' }, detail: 'commit abc1234' }],
    live: { app: { id: 'a-1', activeDeployment: 'd-9', commit: 'fff0000' } },
    bill: NOTHING,
    ...over,
});

describe('the plan hash', () => {
    it('changes when the live state the plan was made against changes', () => {
        const a = makePlan(input());
        const b = makePlan(input({ live: { app: { id: 'a-1', activeDeployment: 'd-10', commit: 'fff0000' } } }));
        expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
        expect(b.hash).not.toBe(a.hash);
    });

    it('changes when a step, the account or the cost delta changes', () => {
        const base = makePlan(input()).hash;
        expect(makePlan(input({ steps: [{ kind: 'deploy', resource: { kind: 'app', name: 'shop' }, detail: 'commit abc1235' }] })).hash).not.toBe(base);
        expect(makePlan(input({ target: target({ accountId: 'acc-do-2' }) })).hash).not.toBe(base);
        expect(makePlan(input({ bill: usd('5') })).hash).not.toBe(base);
    });

    it('changes with a price, and not with the day the same price was read', () => {
        const priced = (amount: string, asOf: string) => makePlan(input({ steps: [{ kind: 'deploy', resource: { kind: 'app', name: 'shop' }, price: { known: true, monthly: { amount, currency: 'USD' }, once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/prices', source: 'the provider', asOf } } as PlanStep] })).hash;
        expect(priced('5.00', '2026-12-31')).toBe(priced('5.00', '2026-12-30'));
        expect(priced('6.00', '2026-12-30')).not.toBe(priced('5.00', '2026-12-30'));
    });

    it('does not depend on key order (the same plan read twice hashes the same)', () => {
        const a = makePlan(input({ live: { app: { id: 'a-1', activeDeployment: 'd-9', commit: 'fff0000' } } }));
        const b = makePlan(input({ live: { app: { commit: 'fff0000', activeDeployment: 'd-9', id: 'a-1' } } }));
        expect(b.hash).toBe(a.hash);
        expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
    });
});

type Kind = PlanInput['steps'][number]['kind'];
const doing = (kind: Kind, over: Partial<PlanInput> = {}) => makePlan(input({ steps: [{ kind, resource: { kind: 'app', name: 'shop' } }], ...over }));
/** Of a person who lets agents deploy again and go back. */
const USUAL = rulesFrom([{ deeds: { again: 'alone', back: 'alone' } }]);
const agent = (plan: ReturnType<typeof makePlan>, rules: DeployRules = USUAL) => approvalClass(plan, rules, 'agent');

describe('what an agent may do as the rules come', () => {
    it('a plan with no steps (a read, a plan) is free', () => {
        expect(agent(makePlan(input({ steps: [] }))).cls).toBe('free');
    });
    it('deploying again and going back, at no change of the bill, go alone', () => {
        expect([agent(doing('deploy')).cls, agent(doing('rollback')).cls]).toEqual(['alone', 'alone']);
    });
    it.each<Kind>(['create', 'destroy', 'set-budget', 'update', 'set-env'])('%s asks, at $0 too', (kind) => {
        expect(agent(doing(kind)).cls).toBe('approval');
    });
    it('the first deploy to a target asks', () => {
        expect(agent(doing('deploy', { target: target({ deployedBefore: false }) }))).toEqual({ cls: 'approval', why: 'The rules here: ask before the first deploy.' });
    });
    it('a redeploy that changes the bill, or whose price is not known, asks and says why', () => {
        expect(agent(doing('deploy', { bill: usd('0.01') }))).toEqual({ cls: 'approval', why: 'The rules here: ask before changing the bill by more than $0.00.' });
        expect(agent(doing('deploy', { bill: { ...NOTHING, notKnown: true } }))).toEqual({ cls: 'approval', why: 'The rules here: ask before anything whose price is not known or may be stale.' });
    });
});

describe('what an agent may do as the person set it', () => {
    const rules = (deeds: Partial<DeployRules['deeds']>, over: Partial<DeployRules> = {}): DeployRules => ({ ...USUAL, ...over, deeds: { ...USUAL.deeds, ...deeds } });

    it('a rule holds for its own deed and no other', () => {
        const loose = rules({ change: 'alone' });
        expect(agent(doing('update'), loose).cls).toBe('alone');
        expect(agent(doing('create'), loose).cls).toBe('approval');
    });
    const ALL = { ...rules(Object.fromEntries(DEEDS.map((d) => [d, 'alone'])), { notKnown: 'alone', over: { amount: { amount: '0', currency: 'USD' }, then: 'alone' } }) };
    it('destroying waits for the person whatever the rules are, alone or beside something else', () => {
        for (const by of ['agent', 'person'] as const) expect([by, approvalClass(doing('destroy'), ALL, by)]).toEqual([by, { cls: 'approval', why: 'Destroying always waits for your yes.' }]);
        const steps: PlanInput['steps'] = [{ kind: 'deploy', resource: { kind: 'app', name: 'shop' } }, { kind: 'destroy', resource: { kind: 'app', name: 'old' } }];
        expect(agent(makePlan(input({ steps })), ALL).cls).toBe('approval');
    });
    it.each<Kind>(['deploy', 'rollback', 'create', 'update', 'set-env', 'set-budget'])('%s: Alone is for agents; what the person asks for waits for their yes', (kind) => {
        expect(agent(doing(kind), ALL).cls).toBe('alone');
        expect(approvalClass(doing(kind), ALL, 'person')).toEqual({ cls: 'approval', why: 'You asked for this. Nothing is done before your yes.' });
    });
    it('a deed that goes alone still asks for a price that is not known, until that is let go too', () => {
        const open: BillChange = { ...NOTHING, notKnown: true };
        expect(agent(doing('create', { bill: open }), rules({ make: 'alone' })).cls).toBe('approval');
        expect(agent(doing('create', { bill: open }), rules({ make: 'alone' }, { notKnown: 'alone' })).cls).toBe('alone');
    });
    it('up to the amount the person typed, and not a cent more', () => {
        const twenty = rules({ make: 'alone' }, { over: { amount: { amount: '20', currency: 'USD' }, then: 'ask' } });
        expect([agent(doing('create', { bill: usd('20') }), twenty).cls, agent(doing('create', { bill: usd('20.01') }), twenty).cls]).toEqual(['alone', 'approval']);
    });
    it('of several steps the strictest rule holds, wherever it stands', () => {
        const steps: PlanInput['steps'] = [{ kind: 'deploy', resource: { kind: 'app', name: 'shop' } }, { kind: 'destroy', resource: { kind: 'app', name: 'old' } }];
        expect(agent(makePlan(input({ steps })), rules({ destroy: 'never' })).cls).toBe('refused');
        expect(agent(makePlan(input({ steps: [...steps].reverse() })), rules({ destroy: 'never' })).cls).toBe('refused');
    });
    it('never: the agent is refused in words; the person who asks for the same decides', () => {
        const none = rules({ again: 'never' });
        expect(agent(doing('deploy'), none)).toEqual({ cls: 'refused', why: 'The rules here do not let an agent do this: deploying again.', rule: 'again' });
        expect(approvalClass(doing('deploy'), none, 'person').cls).toBe('approval');
    });
    describe('cleaning up after a failed deploy is a rule of its own', () => {
        const paid = { bill: usd('15') };
        it('as the rules come, the person confirms it, whatever agents may destroy', () => {
            expect(approvalClass(doing('destroy'), rules({ destroy: 'alone' }), 'genie', true)).toEqual({ cls: 'approval', why: 'The rules here: ask before cleaning up after a failed deploy.' });
        });
        it('let go, it goes alone: the bill is as it was before, so no amount holds it back', () => {
            expect(approvalClass(doing('destroy', paid), rules({ tidy: 'alone' }), 'genie', true).cls).toBe('alone');
        });
        it('let go, it still waits when not all of it was made by the plan that failed, or when it does more than destroy', () => {
            expect(approvalClass(doing('destroy'), rules({ tidy: 'alone' }), 'genie', false)).toEqual({ cls: 'approval', why: 'Not all of this is known to be made by the deploy that failed.' });
            expect(approvalClass(doing('update'), rules({ tidy: 'alone' }), 'genie', true).cls).toBe('approval');
        });
        it.each([['once', { monthly: null, once: { amount: '4.20', currency: 'USD' } }], ['each month', { monthly: { amount: '0.05', currency: 'USD' }, once: null }]])('a deletion that itself costs something %s waits, and says so', (_when, cost) => {
            const priced = (price: object) => makePlan(input({ steps: [{ kind: 'destroy', resource: { kind: 'database', name: 'orders' }, price } as PlanInput['steps'][number]] }));
            const known = { known: true, usage: false, how: 'exact', source: 'the provider', asOf: '2026-12-30' };
            expect(approvalClass(priced({ ...known, ...cost }), rules({ tidy: 'alone' }), 'genie', true)).toEqual({ cls: 'approval', why: 'Cleaning this up costs something itself.' });
            expect(approvalClass(priced({ ...known, monthly: { amount: '-15', currency: 'USD' }, once: null }), rules({ tidy: 'alone' }), 'genie', true).cls).toBe('alone');
        });
        it('it lets no agent destroy anything', () => {
            expect(agent(doing('destroy'), rules({ tidy: 'alone' })).cls).toBe('approval');
        });
    });
    it('a target found at the provider waits for the person whatever the rules let go, until Genie manages it', () => {
        const found = target({ adopted: true, managed: false });
        const verdict = agent(doing('deploy', { target: found }));
        expect(verdict.cls).toBe('approval');
        expect(verdict.why).toMatch(/was there already, and Genie does not manage it/);
        expect(approvalClass(doing('destroy', { target: found }), rules({ tidy: 'alone' }), 'genie', true).cls).toBe('approval');
        expect(agent(doing('deploy', { target: found }), rules({ again: 'never', first: 'never' })).cls).toBe('refused');
        expect(agent(doing('deploy', { target: { ...found, managed: true } })).cls).toBe('alone');
        expect(agent(makePlan(input({ target: found, steps: [] }))).cls).toBe('free');
    });
});
