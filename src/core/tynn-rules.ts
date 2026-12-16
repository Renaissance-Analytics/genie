/**
 * THE TYNN TAB'S RULES (PM GC-4, Tynn #935; workspace-ux 0.15.0 surface `rules`, tynn.ai #536). RED STUB: the names
 * only, so the tests fail on behaviour, not on a missing module.
 */
export const RULES_API: Readonly<Record<string, { readonly method: string; readonly path: string }>> = {};
export const RULES_GAPS: Readonly<Record<string, string>> = {};
export const RULES_ANSWER: readonly string[] = [];
export const RULES_PROPOSALS_ANSWER: readonly string[] = [];
export const RULES_FIELDS: Readonly<Record<string, readonly string[]>> = {};
export const RULES_BODIES: Readonly<Record<string, readonly string[]>> = {};
export const RULES_STATES: readonly string[] = [];
export const RULES_STATE_GAPS: Readonly<Record<string, string>> = {};

export type RuleValue = string | number | boolean | readonly string[] | null;
export interface RuleKeyDef { readonly key: string; readonly label: string; readonly type: string; readonly values: readonly string[]; readonly note: string | null }
export interface RulesCatalogue { readonly approvalLevels: readonly { value: string; label: string }[] }
export interface RulesOwnerView {
    readonly access: 'owner';
    readonly canManage: boolean;
    readonly overridesRevision: number;
    readonly repositories: readonly { id: string; name: string; ruleset: { revision: number; rules: Record<string, RuleValue> }; wip: { count: number; limit: number | null } }[];
    readonly agents: readonly { id: string; name: string; ruleset: { revision: number; rules: Record<string, RuleValue> } }[];
    readonly overrides: readonly { id: string; key: string; revokedAt: string | null }[];
    readonly catalogue: RulesCatalogue;
    readonly rulesUrl: string | null;
    readonly proposals: readonly unknown[];
    readonly proposalsRefused: string | null;
}
export type RulesView = RulesOwnerView | { readonly access: 'not-owner' };
type Built = { ok: true; body: Record<string, unknown> } | { ok: false; reason: string };

export function parseRules(_rules: unknown, _proposals: unknown): RulesOwnerView | null { return null; }
export function parseRuleProposals(_json: unknown): { id: string; changes: unknown[] }[] | null { return null; }
export function editableKeys(_c: RulesCatalogue, _scope: 'repository' | 'agent'): RuleKeyDef[] { return []; }
export function overridableKeys(_c: RulesCatalogue): { key: string; label: string }[] { return []; }
export function effectiveRows(_v: RulesOwnerView, _agentId: string, _repoId: string): { key: string; value: unknown; source: string }[] { return []; }
export function rulesEditBody(_keys: readonly RuleKeyDef[], _original: Record<string, unknown>, _edited: Record<string, unknown>, _revision: number, _reason: string): Built { return { ok: false, reason: 'stub' }; }
export function overrideSelectBody(_c: RulesCatalogue, _o: { agentId: string; repositoryId: string; key: string; reason: string }, _revision: number): Built { return { ok: false, reason: 'stub' }; }
export function proposalRejectBody(_reason: string): Built { return { ok: false, reason: 'stub' }; }
export function rulesActionRequest(_projectId: string, _action: string, _id: string | undefined): { method: string; path: string } | null { return null; }
