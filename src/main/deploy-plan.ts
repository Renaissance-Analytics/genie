import { createHash } from 'node:crypto';
import type { KeysRead } from '../core/deploy-keys.js';
import { costsMore, moneyWords, type BillChange, type StepPrice } from '../core/deploy-estimate.js';
import type { CodeRead } from '../core/deploy-view.js';
import { leaveFor, type Deed, type DeployRules, type RuleName } from '../core/deploy-rules.js';

/**
 * DEPLOYMENT: THE PLAN (Tynn #871; spec .ai/plans/specs/deployment.md §4).
 *
 * Every change Genie makes to a cloud account is a Plan first: a pure, serialisable object made from READS only (the
 * provider's dry-run where it has one, otherwise Genie's diff against live GETs). Planning is always allowed.
 *
 * THE HASH BINDS AN APPROVAL TO WHAT WAS SEEN. It covers the target (and so the account), the ordered steps with their prices
 * (but not the date a price was read: the same price read a day later is the same plan) AND the live state the plan was made against.
 * If anything at the provider moves between Approve and apply, re-planning gives a different hash and the approval no longer applies
 * (deploy-approval.ts). Key order never matters: the same state read twice hashes the same.
 *
 * WHO DECIDES (the owner, 2026-12-30; before it was fixed, D3). `approvalClass` is the one place, and it goes by the rules the person set
 * (core/deploy-rules.ts):
 * - free: no steps (a read, a plan).
 * - alone: the rules let an agent do all of it without the person.
 * - approval: it waits for the person.
 * - refused: the rules say never.
 * A target that was found at the provider waits for the person whatever the rules let go, each time, until they let Genie manage it
 * (section 4.5). They can do that with an approval, or approve this one time only.
 * What the person asks for is never refused by the rules. What Genie itself proposes is only the cleaning up after a failed deploy, which has
 * a rule of its own (`tidy`).
 */

export type CloudProvider = 'laravel-cloud' | 'digitalocean' | 'vercel' | 'azure' | 'aws' | 'render' | 'linode';
export type StepKind = 'create' | 'update' | 'destroy' | 'deploy' | 'rollback' | 'set-env' | 'set-budget';
export type ResourceKind = 'app' | 'environment' | 'service' | 'database' | 'cache' | 'bucket' | 'domain' | 'queue' | 'budget';

export interface PlanStep {
    readonly kind: StepKind;
    /** `providerId`: always there for what is at the provider already. A step without one is about what this plan makes. */
    readonly resource: { readonly kind: ResourceKind; readonly name: string; readonly providerId?: string };
    readonly detail?: string;
    /** Of a `destroy`: whether data goes with it, as a disk or a database inside an app. Left out counts as yes, and its name must be typed. */
    readonly data?: boolean;
}

/** One (repo, branch, provider account, provider environment) Genie manages, as far as approval needs it. */
export interface DeployTarget {
    readonly id: string;
    readonly accountId: string;
    readonly provider: CloudProvider;
    /** A deploy to it has gone through: the next one is not the first. */
    readonly deployedBefore: boolean;
    /** Found at the provider, not created by Genie. */
    readonly adopted: boolean;
    /** The person flipped "Genie may manage this" (itself an approval item). Always true for a target Genie created. */
    readonly managed: boolean;
}

export interface PlanInput<S extends PlanStep = PlanStep> {
    readonly target: DeployTarget;
    readonly steps: readonly S[];
    /** The live state the plan was made against, as read from the provider. */
    readonly live: unknown;
    /** What it does to the bill (core/deploy-estimate.ts `billChange`). */
    readonly bill: BillChange;
    /** What looks like a key in the commit, or that Genie could not look. Absent: it looked and found none, or nothing is built. */
    readonly keys?: KeysRead | undefined;
    /** Which code it puts there, and whether Genie saw it on the branch. Absent: it puts none there. */
    readonly code?: CodeRead | undefined;
}

export interface Plan<S extends PlanStep = PlanStep> extends PlanInput<S> {
    readonly hash: string;
}

export type ApprovalClass = 'free' | 'approval' | 'alone' | 'refused';

function sorted(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sorted);
    if (value !== null && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(value).sort()) {
            const item = (value as Record<string, unknown>)[key];
            if (item !== undefined) out[key] = sorted(item);
        }
        return out;
    }
    return value;
}

/** JSON with every object's keys sorted, so equal values always give equal text. */
export function canonicalJson(value: unknown): string {
    return JSON.stringify(sorted(value)) ?? 'null';
}

export function sha256Hex(text: string): string {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The step without the date its price was read at. */
function undated(step: PlanStep & { readonly price?: object }): unknown {
    return step.price === undefined ? step : { ...step, price: { ...step.price, asOf: undefined } };
}

/** The hash of exactly what the plan would do, to which account, against which live state. */
export function planHash(input: PlanInput): string {
    const { target, steps, live, bill, keys, code } = input;
    return sha256Hex(canonicalJson({ v: 2, target, steps: steps.map(undated), live, bill, keys, code }));
}

export function makePlan<S extends PlanStep>(input: PlanInput<S>): Plan<S> {
    const { target, steps, live, bill, keys, code } = input;
    return { target, steps, live, bill, ...(keys === undefined ? {} : { keys }), ...(code === undefined ? {} : { code }), hash: planHash(input) };
}

function deedOf(step: PlanStep, target: DeployTarget): Deed {
    switch (step.kind) {
        case 'deploy': return target.deployedBefore ? 'again' : 'first';
        case 'rollback': return 'back';
        case 'create': return 'make';
        case 'set-env': return 'set';
        case 'destroy': return 'destroy';
        case 'update': case 'set-budget': return 'change';
    }
}

const DOING: Readonly<Record<Deed | 'notKnown', string>> = { again: 'deploying again', back: 'going back to an older version', first: 'the first deploy', make: 'making services', change: 'changing services', set: 'setting variables', destroy: 'destroying services', tidy: 'cleaning up after a failed deploy', notKnown: 'anything whose price is not known or may be stale' };

const FOUND = 'This service was there already, and Genie does not manage it.';

/** `ownOnly`: all that a cleanup destroys is known to be made by the deploy that failed. `unsafe`: something is known that the person must see first. */
export function approvalClass(plan: Plan, rules: DeployRules, by: 'person' | 'agent' | 'genie', ownOnly = false, unsafe = false): { readonly cls: ApprovalClass; readonly why: string; /** The rule that refused it to an agent. */ readonly rule?: RuleName } {
    if (plan.steps.length === 0) return { cls: 'free', why: 'It only reads.' };
    const found = plan.target.adopted && !plan.target.managed;
    if (by === 'genie') {
        if (found) return { cls: 'approval', why: FOUND };
        if (unsafe) return { cls: 'approval', why: 'Genie always asks before this one.' };
        // The rules on prices do not hold it back: the bill is as it was before that deploy. What the deletion itself costs does.
        if (rules.deeds.tidy !== 'alone') return { cls: 'approval', why: `The rules here: ask before ${DOING.tidy}.` };
        if (plan.steps.some((step: PlanStep & { readonly price?: StepPrice }) => step.price !== undefined && costsMore(step.price))) return { cls: 'approval', why: 'Cleaning this up costs something itself.' };
        return ownOnly && plan.steps.every((step) => step.kind === 'destroy') ? { cls: 'alone', why: 'The rules let this go without asking.' } : { cls: 'approval', why: 'Not all of this is known to be made by the deploy that failed.' };
    }
    const { leave, by: rule } = leaveFor(rules, plan.steps.map((step) => deedOf(step, plan.target)), plan.bill);
    if (found && !(leave === 'never' && by === 'agent')) return { cls: 'approval', why: FOUND };
    // Nor does a rule take their own look away from the person, or the name that is typed.
    if (leave === 'alone' && plan.steps.some((step) => step.kind === 'destroy')) return { cls: 'approval', why: 'Destroying always waits for your yes.' };
    // No rule lets a key go out alone: what was read by others cannot be taken back.
    if (leave === 'alone' && plan.keys !== undefined) return { cls: 'approval', why: !plan.keys.looked ? 'Genie could not look for keys in it.' : plan.keys.found.length > 0 ? 'It holds what looks like a key.' : 'Genie could not look through all of it.' };
    // Nor code that is not where the person thinks it is from, nor anything after an end that nobody knows.
    if (leave === 'alone' && (plan.code?.on === 'not' || plan.code?.on === 'unknown')) return { cls: 'approval', why: plan.code.on === 'not' ? 'This commit is not on the branch.' : 'Genie could not see whether this commit is on the branch.' };
    if (leave === 'alone' && unsafe) return { cls: 'approval', why: 'Genie always asks before this one.' };
    // "Alone" says what agents may do. What the person asks for is shown to them first.
    if (leave === 'alone' && by === 'person') return { cls: 'approval', why: 'You asked for this. Nothing is done before your yes.' };
    if (leave === 'alone') return { cls: 'alone', why: 'The rules let this go without asking.' };
    const doing = rule === 'over' ? `changing the bill by more than ${moneyWords(rules.over.amount)}` : DOING[rule ?? 'notKnown'];
    return leave === 'never' && by === 'agent' ? { cls: 'refused', why: `The rules here do not let an agent do this: ${doing}.`, ...(rule === null ? {} : { rule }) } : { cls: 'approval', why: `The rules here: ask before ${doing}.` };
}
