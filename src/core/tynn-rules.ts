/**
 * THE TYNN TAB'S RULES (PM GC-4, Tynn #935; workspace-ux 0.15.0 surface `rules`, tynn.ai #536) — tynn.ai's Rules page:
 * each repository's and each agent's ruleset (pm-rules/1: WIP limits, tiers, sign-offs, approvals, claims, review), the
 * overrides that select an agent's value in one repository, the effective value of every rule for an agent in a
 * repository and where it comes from, and the agents' pending rule proposals (pm-cutover §3.5).
 *
 * Only the project owner, as a person, may read or write them; Tynn answers anyone else 404, which the tab reads as "the
 * Rules are the owner's". A ruleset is written at the revision read (its own `revision`), an override at the project's
 * `overrides_revision`; a stale one is refused `stale_revision` and the tab reads the rules again. Every key and value
 * offered comes from Tynn's catalogue — Genie invents none (a permission is allow or deny, as tynn.ai's own Rules page
 * and pm-rules/1's definition have it). A repository preset is applied on tynn.ai (no route): the tab links to it.
 */
import { isSigner, BY_ROLE, NOBODY_NAMED, SIGNOFF, signerWords, type ReleaseSigners } from './release-signers.js';
import type { BoardMethod } from './tynn-board.js';

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);

// ── The contract ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Every rules door the tab calls (paths relative to the project's /api/v1/projects/{id}). */
export const RULES_API: Readonly<Record<string, { readonly method: BoardMethod; readonly path: string }>> = {
    'rules.read': { method: 'GET', path: '/rules' },
    'rule_proposal.list': { method: 'GET', path: '/rules/proposals' },
    'rules.repo.edit': { method: 'PUT', path: '/rules/repos/{repositoryId}' },
    'rules.agent.edit': { method: 'PUT', path: '/rules/agents/{agentId}' },
    'rules.override.select': { method: 'POST', path: '/rules/overrides' },
    'rules.override.clear': { method: 'DELETE', path: '/rules/overrides/{overrideId}' },
    'rule_proposal.approve': { method: 'POST', path: '/rules/proposals/{proposalId}/approve' },
    'rule_proposal.reject': { method: 'POST', path: '/rules/proposals/{proposalId}/reject' },
};
/** The contract's actions with no route, and what the tab does instead. */
export const RULES_GAPS: Readonly<Record<string, string>> = {
    'rules.effective': 'The effective rules are inside GET /rules (effective[]): the panel draws them from that read; there is no separate call.',
    'rules.repo.preset': 'A preset is applied on tynn.ai\'s Rules page (no route): the panel links there ("Open in Tynn", rules_url) and offers no preset control.',
};
export const RULES_ANSWER: readonly string[] = ['schema', 'project_id', 'can_manage_rules', 'overrides_revision', 'repositories', 'agents', 'overrides', 'effective', 'catalogue', 'rules_url'];
export const RULES_PROPOSALS_ANSWER: readonly string[] = ['type', 'proposals'];
export const RULES_FIELDS: Readonly<Record<string, readonly string[]>> = {
    repository: ['id', 'name', 'url', 'kind', 'ruleset', 'wip'],
    agent: ['id', 'name', 'status', 'ruleset'],
    ruleset: ['id', 'revision', 'rules', 'preset_id', 'updated_at', 'history'],
    history: ['revision', 'rules', 'reason', 'via', 'by', 'at', 'proposed_by'],
    wip: ['count', 'limit', 'counts'],
    override: ['id', 'agent_id', 'repository_id', 'key', 'reason', 'source', 'selected_by', 'created_at', 'revoked_at', 'revoked_by'],
    effective: ['agent_id', 'repository_id', 'rules'],
    value: ['key', 'value', 'source', 'scope', 'revision'],
    proposal: ['proposal', 'repo', 'agent', 'reason', 'changes', 'widens', 'expected_revision', 'created_at', 'expires_in', 'can_decide', 'approve', 'reject'],
};
/** Each write's body: exactly the contract's (a GET or an approve sends none). */
export const RULES_BODIES: Readonly<Record<string, readonly string[]>> = {
    'rules.repo.edit': ['rules', 'expected_revision', 'reason'],
    'rules.agent.edit': ['rules', 'expected_revision', 'reason'],
    'rules.override.select': ['agent_id', 'repository_id', 'key', 'reason', 'expected_revision'],
    'rules.override.clear': ['expected_revision'],
    'rule_proposal.approve': [],
    'rule_proposal.reject': ['reason'],
};
export const RULES_STATES: readonly string[] = [
    'loading', 'repositories', 'agents', 'effective', 'overrides', 'edit', 'stale', 'proposals', 'refused', 'not-owner', 'not-linked', 'signed-out',
];
export const RULES_STATE_GAPS: Readonly<Record<string, string>> = {};
/** A permission's values: pm-rules/1's definition (RuleKeys::definition) and tynn.ai's Rules page both offer exactly these. */
const PERMISSION_VALUES: readonly string[] = ['allow', 'deny'];

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type RuleValue = string | number | boolean | readonly string[] | null;
export interface RuleKeyDef {
    readonly key: string;
    readonly label: string;
    /** pm-rules/1's type: enum | limit | bool | states | signers. */
    readonly type: string;
    readonly values: readonly string[];
    readonly note: string | null;
    /** It takes agents too, by name or by role (Tynn #1820), and Tynn said who can be named. */
    readonly agents?: boolean;
}
export interface CatalogueKey extends RuleKeyDef { readonly scopes: readonly string[]; readonly overridable: boolean; readonly enforced: boolean }
export interface RulesCatalogue {
    readonly keys: readonly CatalogueKey[];
    readonly tiers: readonly string[];
    readonly progressStates: readonly string[];
    readonly permissions: readonly { key: string; action: string; label: string }[];
    readonly approvalSurfaces: readonly { surface: string; label: string }[];
    readonly approvalActions: readonly string[];
    readonly approvalLevels: readonly { value: string; label: string }[];
    readonly overridable: readonly string[];
}
export interface RulesetRevision { readonly revision: number; readonly rules: Readonly<Record<string, RuleValue>>; readonly reason: string | null; readonly via: string | null; readonly by: string | null; readonly at: string | null; readonly proposedBy: string | null }
export interface Ruleset { readonly id: string; readonly revision: number; readonly rules: Readonly<Record<string, RuleValue>>; readonly presetId: string | null; readonly updatedAt: string | null; readonly history: readonly RulesetRevision[] }
export interface RulesRepository { readonly id: string; readonly name: string; readonly kind: string | null; /** Tynn says it uses the workspace's rules; a save gives it its own. */ readonly usesWorkspace: boolean; readonly ruleset: Ruleset; readonly wip: { readonly count: number; readonly limit: number | null; readonly counts: readonly string[] } }
export interface RulesAgent { readonly id: string; readonly name: string; readonly status: string | null; readonly ruleset: Ruleset }
export interface RuleOverride {
    readonly id: string;
    readonly agentId: string;
    readonly repositoryId: string;
    readonly key: string;
    readonly reason: string | null;
    readonly source: string | null;
    /** Its own answer for that one repository; null = the agent's own value counts there. */
    readonly value: RuleValue;
    readonly selectedBy: string | null;
    readonly createdAt: string | null;
    readonly revokedAt: string | null;
    readonly revokedBy: string | null;
}
export interface EffectiveValue { readonly key: string; readonly value: unknown; readonly source: string; readonly scope: string | null; readonly revision: number | null }
export interface EffectiveRules { readonly agentId: string; readonly repositoryId: string; readonly rules: Readonly<Record<string, EffectiveValue>> }
export interface RuleProposal {
    readonly id: string;
    readonly repo: string | null;
    readonly agent: string | null;
    readonly reason: string | null;
    readonly changes: readonly { key: string; from: unknown; to: unknown }[];
    readonly widens: readonly string[];
    readonly expectedRevision: number | null;
    readonly createdAt: string | null;
    readonly expiresIn: string | null;
    readonly canDecide: boolean;
}
export interface RulesOwnerView {
    readonly access: 'owner';
    readonly canManage: boolean;
    readonly overridesRevision: number;
    /** The product repositories: those that may have rules of their own. */
    readonly repositories: readonly RulesRepository[];
    /** The workspace's own, which always use the workspace's rules (Tynn refuses an edit there): never offered, only told apart. */
    readonly ownRepositories: readonly RulesRepository[];
    /** The workspace's rules, read only: Tynn has no door for them here. Null from a Tynn that does not send them. */
    readonly workspace: Ruleset | null;
    readonly agents: readonly RulesAgent[];
    /** In force first, as Tynn sends them (newest first); a revoked one has `revokedAt`. */
    readonly overrides: readonly RuleOverride[];
    readonly effective: readonly EffectiveRules[];
    readonly catalogue: RulesCatalogue;
    /** Who can be named to sign a release; null from a Tynn that does not say, where that rule is as it was (Tynn #1820). */
    readonly signers: ReleaseSigners | null;
    /** tynn.ai's Rules page (a preset is applied there); only an https URL. */
    readonly rulesUrl: string | null;
    readonly proposals: readonly RuleProposal[];
    /** Why the pending proposals could not be read (the rules still were); null when they were. */
    readonly proposalsRefused: string | null;
}
/** The Rules page as the tab draws it: the owner's, or only that they are the owner's. */
export type RulesView = RulesOwnerView | { readonly access: 'not-owner' };

const ruleValue = (v: unknown): RuleValue => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : Array.isArray(v) ? strings(v) : null);
const ruleMap = (v: unknown): Record<string, RuleValue> => (isRow(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ruleValue(x)])) : {});
const https = (v: unknown): string | null => { const s = str(v); return s !== null && /^https:\/\//i.test(s) ? s : null; };

function ruleset(raw: unknown): Ruleset | null {
    if (!isRow(raw)) return null;
    const id = str(raw.id); const revision = num(raw.revision);
    if (id === null || revision === null) return null;
    return {
        id, revision, rules: ruleMap(raw.rules), presetId: str(raw.preset_id), updatedAt: str(raw.updated_at),
        history: rows(raw.history).flatMap((h) => {
            const r = num(h.revision);
            return r === null ? [] : [{ revision: r, rules: ruleMap(h.rules), reason: str(h.reason), via: str(h.via), by: str(h.by), at: str(h.at), proposedBy: str(h.proposed_by) }];
        }),
    };
}

/** rules.v1 `release_signers`, where the rule takes agents; else null. */
function releaseSigners(json: Row): ReleaseSigners | null {
    const takes = isRow(json.catalogue) && rows(json.catalogue.keys).some((k) => k.key === SIGNOFF && k.agents === true);
    const raw = json.release_signers;
    if (!takes || !isRow(raw) || !Array.isArray(raw.people) || !Array.isArray(raw.agents)) return null;
    return {
        people: rows(raw.people).flatMap((p) => { const id = str(p.id), name = str(p.name); return id === null || name === null ? [] : [{ id, name, you: p.you === true }]; }),
        agents: rows(raw.agents).flatMap((a) => { const id = str(a.id), name = str(a.name); return id === null || name === null ? [] : [{ id, name, manager: a.manager === true, active: a.active === true, no: a.no === true }]; }),
    };
}

function catalogue(raw: unknown, signers: ReleaseSigners | null): RulesCatalogue {
    const c = isRow(raw) ? raw : {};
    return {
        keys: rows(c.keys).flatMap((k) => {
            const key = str(k.key); const type = str(k.type);
            return key === null || type === null ? [] : [{
                key, type, label: str(k.label) ?? key, values: strings(k.values), note: str(k.note),
                scopes: strings(k.scopes), overridable: k.overridable === true, enforced: k.enforced !== false, ...(key === SIGNOFF && signers ? { agents: true } : {}),
            }];
        }),
        tiers: strings(c.tiers),
        progressStates: strings(c.wip_states),
        permissions: rows(c.permissions).flatMap((p) => { const key = str(p.key); return key === null ? [] : [{ key, action: str(p.action) ?? key, label: str(p.label) ?? key }]; }),
        approvalSurfaces: rows(c.approval_surfaces).flatMap((s) => { const surface = str(s.surface); return surface === null ? [] : [{ surface, label: str(s.label) ?? surface }]; }),
        approvalActions: strings(c.approval_actions),
        approvalLevels: rows(c.approval_levels).flatMap((l) => { const value = str(l.value); return value === null ? [] : [{ value, label: str(l.label) ?? value }]; }),
        overridable: strings(c.overridable),
    };
}

/**
 * The ids of the workspace's OWN repositories among those Tynn sent, chosen as Tynn chooses them (ownAmong, Tynn #1410):
 * every one of kind `envelope`; where none is, the oldest (ids are in order of making) whose address ends in `.agi`. Any
 * other `.agi` name is a product's. Only for a Tynn that sends the workspace's rules: an older one takes an edit there.
 */
function ownRepositoryIds(json: Row): ReadonlySet<string> {
    if (!Object.hasOwn(json, 'workspace')) return new Set();
    const all = rows(json.repositories).flatMap((r) => { const id = str(r.id); return id === null ? [] : [{ id, kind: str(r.kind), url: str(r.url) ?? '' }]; });
    const tagged = all.filter((r) => r.kind === 'envelope');
    if (tagged.length > 0) return new Set(tagged.map((r) => r.id));
    const named = all.filter((r) => /\.agi(?:\.git)?\/?$/i.test(r.url)).map((r) => r.id).sort();
    return new Set(named.slice(0, 1));
}

/** GET /rules/proposals (rule_proposal.pending); null when it is not that. */
export function parseRuleProposals(json: unknown): RuleProposal[] | null {
    if (!isRow(json) || json.type !== 'rule_proposal.pending' || !Array.isArray(json.proposals)) return null;
    return rows(json.proposals).flatMap((p) => {
        const id = str(p.proposal);
        if (id === null) return [];
        return [{
            id, repo: str(p.repo), agent: str(p.agent), reason: str(p.reason),
            changes: rows(p.changes).flatMap((c) => { const key = str(c.key); return key === null ? [] : [{ key, from: c.from ?? null, to: c.to ?? null }]; }),
            widens: strings(p.widens), expectedRevision: num(p.expected_revision), createdAt: str(p.created_at), expiresIn: str(p.expires_in), canDecide: p.can_decide === true,
        }];
    });
}

/**
 * GET /rules (rules.v1), with the pending proposals beside it (`proposals`: GET /rules/proposals's answer, or a string
 * saying why it could not be read). Null when the rules answer is not rules.v1.
 */
export function parseRules(json: unknown, proposals: unknown): RulesOwnerView | null {
    if (!isRow(json) || json.schema !== 'rules.v1') return null;
    const own = ownRepositoryIds(json);
    const all = rows(json.repositories).flatMap((r): RulesRepository[] => {
        const id = str(r.id); const set = ruleset(r.ruleset);
        if (id === null || set === null) return [];
        const wip = isRow(r.wip) ? r.wip : {};
        return [{ id, name: str(r.name) ?? id, kind: str(r.kind), usesWorkspace: isRow(r.ruleset) && r.ruleset.uses === 'workspace', ruleset: set, wip: { count: num(wip.count) ?? 0, limit: num(wip.limit), counts: strings(wip.counts) } }];
    });
    const agents = rows(json.agents).flatMap((a): RulesAgent[] => {
        const id = str(a.id); const set = ruleset(a.ruleset);
        return id === null || set === null ? [] : [{ id, name: str(a.name) ?? id, status: str(a.status), ruleset: set }];
    });
    const overrides = rows(json.overrides).flatMap((o): RuleOverride[] => {
        const id = str(o.id); const agentId = str(o.agent_id); const repositoryId = str(o.repository_id); const key = str(o.key);
        if (id === null || agentId === null || repositoryId === null || key === null) return [];
        return [{ id, agentId, repositoryId, key, reason: str(o.reason), source: str(o.source), value: ruleValue(o.value), selectedBy: str(o.selected_by), createdAt: str(o.created_at), revokedAt: str(o.revoked_at), revokedBy: str(o.revoked_by) }];
    });
    const effective = rows(json.effective).flatMap((e): EffectiveRules[] => {
        const agentId = str(e.agent_id); const repositoryId = str(e.repository_id);
        if (agentId === null || repositoryId === null || !isRow(e.rules)) return [];
        const values: Record<string, EffectiveValue> = {};
        for (const [id, v] of Object.entries(e.rules)) {
            if (!isRow(v)) continue;
            values[id] = { key: str(v.key) ?? id, value: v.value ?? null, source: str(v.source) ?? 'default', scope: str(v.scope), revision: num(v.revision) };
        }
        return [{ agentId, repositoryId, rules: values }];
    });
    const signers = releaseSigners(json);
    const read = typeof proposals === 'string' ? null : parseRuleProposals(proposals);
    return {
        access: 'owner',
        canManage: json.can_manage_rules === true,
        overridesRevision: num(json.overrides_revision) ?? 0,
        repositories: all.filter((r) => !own.has(r.id)),
        ownRepositories: all.filter((r) => own.has(r.id)),
        workspace: isRow(json.workspace) ? ruleset(json.workspace.ruleset) : null,
        agents, overrides, effective,
        catalogue: catalogue(json.catalogue, signers),
        signers,
        rulesUrl: https(json.rules_url),
        proposals: read ?? [],
        proposalsRefused: read !== null ? null : typeof proposals === 'string' ? proposals : 'Tynn answered with something that is not the pending proposals.',
    };
}

// ── What the owner may set ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * The keys a repository's or an agent's ruleset may be edited on, from the catalogue: its fixed keys for that scope, then
 * an agent's permissions (allow or deny), and a repository's default approval level (the catalogue's levels).
 */
export function editableKeys(c: RulesCatalogue, scope: 'repository' | 'agent'): RuleKeyDef[] {
    const out: RuleKeyDef[] = c.keys.filter((k) => k.scopes.includes(scope)).map(({ key, label, type, values, note, agents }) => ({ key, label, type, values, note, ...(agents ? { agents } : {}) }));
    if (scope === 'agent') for (const p of c.permissions) out.push({ key: p.key, label: `Allowed: ${p.label}`, type: 'enum', values: PERMISSION_VALUES, note: null });
    if (scope === 'repository' && c.approvalLevels.length > 0) out.push({ key: 'approvals.default', label: 'Approvals: default', type: 'enum', values: c.approvalLevels.map((l) => l.value), note: null });
    return out;
}

/** Every key the catalogue can put together, with its label: the overridable fixed keys, the permissions, the approval grid. */
function namedKeys(c: RulesCatalogue): { key: string; label: string }[] {
    const out = c.keys.filter((k) => k.overridable).map((k) => ({ key: k.key, label: k.label }));
    for (const p of c.permissions) out.push({ key: p.key, label: `Allowed: ${p.label}` });
    if (c.approvalSurfaces.length > 0 || c.approvalActions.length > 0) out.push({ key: 'approvals.default', label: 'Approvals: default' });
    for (const { surface, label } of c.approvalSurfaces) {
        out.push({ key: `approvals.${surface}.default`, label: `Approvals: ${label}, default` });
        for (const action of c.approvalActions) out.push({ key: `approvals.${surface}.${action}`, label: `Approvals: ${label}, ${action}` });
    }
    return out;
}

/**
 * Every key an override may select, as tynn.ai lists them. Not every action of the approval grid is asked on every surface:
 * only those Tynn names in `overridable` are offered, the others decide nothing and are refused (Tynn #1400).
 */
export function overridableKeys(c: RulesCatalogue): { key: string; label: string }[] {
    return namedKeys(c).filter((k) => keyIsOverridable(c, k.key));
}

/**
 * A short label for any rule key, from the catalogue (the key itself when it has none). Also for one that is not offered
 * any more: an override stored under it is still listed, and can be cleared.
 */
export function ruleLabel(c: RulesCatalogue, key: string): string {
    const fixed = c.keys.find((k) => k.key === key);
    if (fixed) return fixed.label;
    const suffix = / \(([a-z]+)\)$/.exec(key);
    if (suffix) { const base = key.slice(0, suffix.index); const label = ruleLabel(c, base); if (label !== base) return `${label} (${suffix[1]})`; }
    const named = namedKeys(c).find((k) => k.key === key);
    if (named) return named.label;
    const surface = c.approvalSurfaces.find((s) => key.startsWith(`approvals.${s.surface}.`));
    return surface ? `Approvals: ${surface.label}, ${key.slice(`approvals.${surface.surface}.`.length)}` : key;
}

/** A rule value as short text, as tynn.ai shows it. */
export function formatRuleValue(value: unknown): string {
    if (value === null || value === undefined || value === '') return 'unset';
    if (Array.isArray(value)) return value.join(', ');
    if (value === true) return 'on';
    if (value === false) return 'off';
    return String(value);
}

/** A rule's value as the page shows it: who signs is told by name, never by id (Tynn #1820). */
export function ruleWords(v: RulesOwnerView, key: string, value: unknown): string {
    if (v.catalogue.keys.find((k) => k.key === key)?.type !== 'signers') return formatRuleValue(value);
    if (key === SIGNOFF && v.signers && (unset(value) || value === 'owner')) return 'You, the owner';
    return signerWords(v.signers, value) ?? formatRuleValue(value);
}

/** The effective rules for an agent in a repository, each with its value and where it comes from, sorted by key. */
export function effectiveRows(v: RulesOwnerView, agentId: string, repositoryId: string): (EffectiveValue & { id: string })[] {
    const entry = v.effective.find((e) => e.agentId === agentId && e.repositoryId === repositoryId);
    if (!entry) return [];
    return Object.entries(entry.rules).map(([id, r]) => ({ ...r, id })).sort((a, b) => a.id.localeCompare(b.id));
}

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────────────────────────

type Built = { ok: true; body: Record<string, unknown> } | { ok: false; reason: string };
const unset = (v: unknown) => v === null || v === undefined || v === '';
const same = (a: unknown, b: unknown): boolean => {
    if (unset(a) && unset(b)) return true;
    if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
    return a === b;
};

/** One edited value as pm-rules/1 takes it; `{ error }` names what is wrong in the key's own label. */
function coerce(def: RuleKeyDef, raw: unknown): { value: RuleValue } | { error: string } {
    if (def.type === 'states') {
        const list = Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : null;
        if (list === null || list.some((s) => !def.values.includes(s))) return { error: `${def.label}: choose from ${def.values.join(', ')}.` };
        return { value: def.values.filter((s) => list.includes(s)) };
    }
    if (unset(raw)) return { value: null };
    if (def.agents && raw === BY_ROLE) return { value: BY_ROLE };
    if (def.agents && Array.isArray(raw)) {
        const list = [...new Set(raw)];
        return list.length === 0 ? { error: NOBODY_NAMED } : list.every(isSigner) ? { value: list } : { error: `${def.label}: choose from the people and agents of this project.` };
    }
    const text = typeof raw === 'string' ? raw.trim() : raw;
    if (def.type === 'limit') {
        if (typeof text === 'number' && Number.isInteger(text) && text >= 0) return { value: text };
        if (typeof text === 'string' && /^\d+$/.test(text)) return { value: Number.parseInt(text, 10) };
        return { error: `${def.label} is a whole number, or blank for no limit.` };
    }
    if (def.type === 'bool') {
        if (text === true || text === 'true') return { value: true };
        if (text === false || text === 'false') return { value: false };
        return { error: `${def.label} is on or off.` };
    }
    if (typeof text === 'string' && def.values.includes(text)) return { value: text };
    return { error: `${def.label}: choose from ${def.values.join(', ')}.` };
}

/**
 * A ruleset edit (rules.repo.edit / rules.agent.edit): only the keys the edit changed, null to clear one, each value one
 * the catalogue offers, at the revision read, with the reason when there is one. As tynn.ai's page saves it.
 */
export function rulesEditBody(keys: readonly RuleKeyDef[], original: Readonly<Record<string, unknown>>, edited: Readonly<Record<string, unknown>>, revision: number, reason: string): Built {
    if (!Number.isInteger(revision)) return { ok: false, reason: 'The rules were not read: read them again before saving.' };
    const rules: Record<string, RuleValue> = {};
    for (const [key, raw] of Object.entries(edited)) {
        const def = keys.find((k) => k.key === key);
        if (!def) return { ok: false, reason: `${key} is not a rule this ruleset takes.` };
        const c = coerce(def, raw);
        if ('error' in c) return { ok: false, reason: c.error };
        if (!same(original[key], c.value)) rules[key] = c.value;
    }
    if (Object.keys(rules).length === 0) return { ok: false, reason: 'Nothing changed.' };
    const why = reason.trim();
    return { ok: true, body: { rules, expected_revision: revision, ...(why !== '' ? { reason: why } : {}) } };
}

/** Whether an override may select `key` (catalogue.overridable: exact keys and `prefix.*`). */
export function keyIsOverridable(c: RulesCatalogue, key: string): boolean {
    return c.overridable.some((k) => (k.endsWith('.*') ? key.startsWith(k.slice(0, -1)) && key.length > k.length - 1 : k === key));
}

/** Select an override (rules.override.select): an overridable key, the agent, the repository and a reason, at overrides_revision. */
export function overrideSelectBody(c: RulesCatalogue, o: { agentId: string; repositoryId: string; key: string; reason: string }, revision: number): Built {
    if (o.agentId === '' || o.repositoryId === '') return { ok: false, reason: 'Choose the agent and the repository.' };
    if (!overridableKeys(c).some((k) => k.key === o.key)) return { ok: false, reason: `${o.key || 'That rule'} cannot be overridden.` };
    const reason = o.reason.trim();
    if (reason === '') return { ok: false, reason: 'Say why: an override needs a reason.' };
    return { ok: true, body: { agent_id: o.agentId, repository_id: o.repositoryId, key: o.key, reason, expected_revision: revision } };
}

/** Reject a proposal (rule_proposal.reject): a reason. */
/**
 * A proposed change's current value, when the repository's rules read beside the proposal no longer hold its "from".
 * Tynn computes "from" (and what widens) against the ruleset when it reads the proposal; /rules and /rules/proposals
 * are read in parallel, so the two can be out of step, and the owner decides on what approving does now. Null when they
 * agree, or when the proposal's repository is not exactly one of the repositories read (no guessing which one it means).
 */
export function proposalNow(v: RulesOwnerView, p: RuleProposal, key: string): { now: RuleValue } | null {
    const change = p.changes.find((c) => c.key === key);
    const repos = p.repo === null ? [] : [...v.repositories, ...v.ownRepositories].filter((r) => r.name === p.repo);
    if (!change || repos.length !== 1) return null;
    const rules = repos[0]!.ruleset.rules;
    const now = Object.prototype.hasOwnProperty.call(rules, key) ? rules[key]! : null;
    return same(now, change.from) ? null : { now };
}

/** Whether a proposal is for the workspace's own repository: Tynn refuses to approve it. Not when a product has that name too. */
export function proposalIsForOwn(v: RulesOwnerView, p: RuleProposal): boolean {
    return v.ownRepositories.some((r) => r.name === p.repo) && !v.repositories.some((r) => r.name === p.repo);
}

export function proposalRejectBody(reason: string): Built {
    const why = reason.trim();
    return why === '' ? { ok: false, reason: 'Say why you reject it.' } : { ok: true, body: { reason: why } };
}

const ROW_PARAM: Readonly<Record<string, string>> = {
    'rules.repo.edit': '{repositoryId}', 'rules.agent.edit': '{agentId}', 'rules.override.clear': '{overrideId}', 'rule_proposal.approve': '{proposalId}', 'rule_proposal.reject': '{proposalId}',
};
/** A rules write's door on the project (null: not a rules write, or its row is missing). */
export function rulesActionRequest(projectId: string, action: string, id: string | undefined): { method: BoardMethod; path: string } | null {
    const api = Object.hasOwn(RULES_BODIES, action) ? RULES_API[action] : undefined;
    if (!api) return null;
    const param = ROW_PARAM[action];
    if (param !== undefined && (typeof id !== 'string' || id === '')) return null;
    const path = param !== undefined ? api.path.replace(param, encodeURIComponent(id!)) : api.path;
    return { method: api.method, path: `/api/v1/projects/${encodeURIComponent(projectId)}${path}` };
}

/** The body a write sends: only the contract's fields (approve: none). `null` when a field the write needs is missing. */
export function rulesActionBody(action: string, raw: unknown): Record<string, unknown> | undefined | null {
    const fields = RULES_BODIES[action];
    if (!fields) return null;
    if (fields.length === 0) return undefined;
    const b = isRow(raw) ? raw : {};
    const body: Record<string, unknown> = {};
    for (const f of fields) if (b[f] !== undefined) body[f] = b[f];
    if (fields.includes('expected_revision') && !Number.isInteger(body.expected_revision)) return null;
    if (action === 'rule_proposal.reject' && (typeof body.reason !== 'string' || body.reason.trim() === '')) return null;
    if ((action === 'rules.repo.edit' || action === 'rules.agent.edit') && !isRow(body.rules)) return null;
    return body;
}
