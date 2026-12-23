import type { Preset } from './council/presets.js';
import type { DecisionMethod, Fraction, NoVote, Severity, Workflow } from './council/types.js';
import type { CharterRules, RuleLine, WorkflowRules } from './council-page.js';

/**
 * A COUNCIL'S SETTINGS, AS A PERSON EDITS THEM (Tynn #867 part 2, spec §2.2, §2.3 and §7). Pure, and safe in a window.
 *
 * NOTHING IS FILLED IN SILENTLY: a blank workflow has every rule open, and `workflowOf` names the first one that still is. A
 * preset is a starting point the person presses. What Genie cannot do yet (an owner's vote, a second check, a vote on a
 * change of the rules) is said and cannot be switched on: it would lock the council's rules for good.
 */
export type CharterEdit = Pick<CharterRules, 'default_weight' | 'default_silence_policy' | 'ballot_visibility'>;
/** Who it goes to, and what follows a ruling, stay as they are: main/council-page.ts puts them in. */
export type WorkflowEdit = Omit<WorkflowRules, 'escalate_to' | 'after'>;

export interface WorkflowCard { readonly version: number; readonly rules: WorkflowEdit; readonly lines: readonly RuleLine[] }
export interface CouncilSettings {
    /** Why this caller cannot change the rules, or null. */
    readonly cannot: string | null;
    readonly version: number;
    readonly charter: CharterEdit;
    readonly lines: readonly RuleLine[];
    readonly workflows: readonly WorkflowCard[];
}

/** The last part of its address, where a proposal's ref would be. No ref is this: they end in a number. */
export const SETTINGS = 'settings';
/** Its behaviour is not there yet: these tests come first. */
const NOT_YET: boolean = true;

/** A workflow while it is typed: a number is the text of it, and what is not chosen is null or empty. */
export interface WorkflowDraft {
    readonly project: string;
    readonly kind: string;
    readonly start: 'all_members' | 'owner_gate' | 'named' | null;
    readonly named: readonly string[];
    readonly method: DecisionMethod | null;
    readonly severities: readonly Severity[];
    readonly threshold: string;
    readonly majority: string;
    /** One time for each round. */
    readonly hours: string;
    readonly extension: string;
    readonly quorum: 'none' | 'all_required' | 'some' | null;
    readonly enough: string;
    readonly silence: readonly NoVote[];
    readonly unopposed: 'approve' | 'escalate' | 'unless_stale' | null;
    readonly days: string;
}
export const BLANK_WORKFLOW: WorkflowDraft = {
    project: '', kind: '', start: null, named: [], method: null, severities: [], threshold: '', majority: '', hours: '', extension: '', quorum: null, enough: '', silence: [], unopposed: null, days: '',
};

const typed = (n: number | Fraction | undefined): string => (n === undefined ? '' : typeof n === 'number' ? `${n}` : `${n.num}/${n.den}`);
const decidesOf = (w: Preset['workflow'] | WorkflowEdit): Omit<WorkflowDraft, 'project' | 'kind' | 'start' | 'named'> => ({
    method: w.decision_method, severities: w.blocking_severities ?? [], threshold: typed(w.blocking_threshold), majority: typed(w.majority),
    hours: w.round_hours.join(', '), extension: `${w.extension_hours}`,
    quorum: typeof w.quorum === 'string' ? w.quorum : 'some', enough: typeof w.quorum === 'string' ? '' : 'count' in w.quorum ? `${w.quorum.count}` : typed(w.quorum),
    silence: w.silence_outcomes, unopposed: typeof w.unopposed_rule === 'string' ? w.unopposed_rule : 'unless_stale', days: typeof w.unopposed_rule === 'string' ? '' : `${w.unopposed_rule.approve_unless_stale.max_age_days}`,
});
export function draftOf(w: WorkflowEdit): WorkflowDraft {
    if (NOT_YET) return BLANK_WORKFLOW;
    return { project: w.project, kind: w.kind, start: typeof w.initiation === 'string' ? w.initiation : 'named', named: typeof w.initiation === 'string' ? [] : w.initiation.members, ...decidesOf(w) };
}
/** A preset says how it is decided; for which proposals, and who starts them, stays the person's. */
export const withPreset = (draft: WorkflowDraft, preset: Preset): WorkflowDraft => (NOT_YET ? draft : { ...draft, ...decidesOf(preset.workflow) });

/** A whole number from `min`, or null. */
export function whole(text: string, min: number, max = 1_000_000): number | null {
    const n = /^\d{1,9}$/.test(text.trim()) ? Number(text) : NaN;
    return n >= min && n <= max ? n : null;
}
/** Part of the whole, as `1/2`. */
function share(text: string): Fraction | null {
    const [num, den, more] = text.split('/').map((t) => whole(t, 1));
    return num && den && more === undefined && num <= den ? { num, den } : null;
}

/** The rules of a draft, or the first thing that is still open or cannot be read. */
export function workflowOf(d: WorkflowDraft): { readonly rules: WorkflowEdit } | { readonly missing: string } {
    const missing = (words: string) => ({ missing: words });
    if (NOT_YET) return missing('');
    if (!d.project) return missing('Choose a project');
    if (!/^[a-z][a-z0-9_-]*$/.test(d.kind)) return missing(d.kind ? 'The kind is lower-case letters, digits and dashes' : 'Name the kind of proposal it takes');
    if (d.start === null) return missing('Choose who starts a vote');
    if (d.start === 'named' && !d.named.length) return missing('Choose which members start a vote');
    if (d.method === null) return missing('Choose how it decides');
    const threshold = whole(d.threshold, 1) ?? share(d.threshold), majority = share(d.majority);
    if (d.method === 'consent' && !d.severities.length) return missing('Choose which objections stop it');
    if (d.method === 'consent' && threshold === null) return missing('Say how much weight stops it: 1, or 1/3');
    if (d.method === 'majority' && (majority === null || majority.num === majority.den)) return missing('Say how much must approve: more than 1/2');
    const hours = d.hours.split(',').map((h) => whole(h, 1, 87_600));
    if (!hours.every((h): h is number => h !== null)) return missing('Give each round its hours: 72, or 72, 48');
    const extension = whole(d.extension, 0, 87_600);
    if (extension === null) return missing('Say how many hours more a silent member gets; 0 for none');
    const count = whole(d.enough, 1), part = share(d.enough);
    if (d.quorum === null) return missing('Choose how many must vote');
    if (d.quorum === 'some' && count === null && part === null) return missing('Say how much weight must vote: 2, or 1/2');
    if (!d.silence.length) return missing('Choose what counts as silent');
    const days = whole(d.days, 1, 36_500);
    if (d.unopposed === null) return missing('Choose what happens when nobody must vote');
    if (d.unopposed === 'unless_stale' && days === null) return missing('Say after how many days it is too old');
    return {
        rules: {
            project: d.project, kind: d.kind, initiation: d.start === 'named' ? { members: [...d.named] } : d.start, rounds: hours.length, round_hours: hours, extension_hours: extension, decision_method: d.method,
            ...(d.method === 'consent' ? { blocking_threshold: threshold!, blocking_severities: d.severities } : {}), ...(d.method === 'majority' ? { majority: majority! } : {}),
            quorum: d.quorum === 'some' ? (count !== null ? { count } : part!) : d.quorum, silence_outcomes: d.silence, unopposed_rule: d.unopposed === 'unless_stale' ? { approve_unless_stale: { max_age_days: days! } } : d.unopposed,
        },
    };
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** What a client sent as a workflow, when it can be one. Its rules are the record's own schema to check, as it is signed. */
export function workflowEditOf(value: unknown): WorkflowEdit | null {
    if (NOT_YET) return null;
    if (!record(value) || typeof value.project !== 'string' || typeof value.kind !== 'string' || value.kind.length > 200 || JSON.stringify(value).length > 10_000) return null;
    const { initiation } = value;
    const named = record(initiation) && Array.isArray(initiation.members) && initiation.members.every((m) => typeof m === 'string');
    return initiation === 'all_members' || initiation === 'owner_gate' || named ? (value as unknown as WorkflowEdit) : null;
}
export function charterEditOf(value: unknown): CharterEdit | null {
    if (NOT_YET) return null;
    if (!record(value)) return null;
    const { default_weight, default_silence_policy: silence, ballot_visibility: votes } = value;
    if (!Number.isSafeInteger(default_weight) || (silence !== 'escalate' && silence !== 'proceed_and_notify') || (votes !== 'members' && votes !== 'owner_only')) return null;
    return { default_weight: default_weight as number, default_silence_policy: silence, ballot_visibility: votes };
}
/** The rules of a workflow a person edits, of all that is in its signed record. */
export const editOf = ({ schema: _s, version: _v, key_id: _k, signature: _g, escalate_to: _e, after: _a, ...rules }: Workflow): WorkflowEdit => rules;
