import { useState } from 'react';
import { Badge, Button, Icon } from '@particle-academy/react-fancy';
import type { BoardRefusal, SliceRefusalDetail } from '../../core/tynn-board.js';
import type { TynnPageActionInput, TynnPageState } from '../../core/tynn-pages.js';
import {
    editableKeys,
    effectiveRows,
    overridableKeys,
    overrideSelectBody,
    proposalIsForOwn,
    proposalNow,
    proposalRejectBody,
    ruleLabel,
    rulesEditBody,
    ruleWords,
    type RuleKeyDef,
    type RuleProposal,
    type RulesAgent,
    type RulesOwnerView,
    type RulesRepository,
    type RulesView,
    type RuleValue,
} from '../../core/tynn-rules.js';
import { momentDay } from '../day.js';
import { NewerValue, sentFrom, sentOn, useFormHere, useKeptOvers, useSavedOnce } from '../kept-forms.js';
import { ReleaseSignersInput } from './ReleaseSignersInput.js';
import { inputClass, SendButton, WordButton } from './TynnBoardForms.js';

/**
 * THE TYNN TAB'S RULES (PM GC-4, Tynn #935; workspace-ux 0.15.0 surface `rules`) — tynn.ai's Rules page, the project
 * owner's alone: agents' pending rule proposals (approve, or reject with a reason), each repository's and each agent's
 * ruleset (edited at the revision read, only what changed), the workspace's rules (read only: they are changed on tynn.ai;
 * the workspace's own repository always uses them and has no card, Tynn #1416), the overrides in force (select, clear), and the effective
 * value of every rule for an agent in a repository with where it comes from. A preset is applied on tynn.ai: the page
 * links there. A stale revision says so and the rules are read again; any other refusal is Tynn's words and its rule.
 */
export type RulesOp =
    | { readonly key: string; readonly phase: 'running' }
    | { readonly key: string; readonly phase: 'refused'; readonly refusal: BoardRefusal };
export interface TynnRulesPanelProps {
    state: TynnPageState<RulesView>;
    /** The write in flight, or how the last one was refused; `key` names its row (`repository:<id>`, `override:<id>`…). */
    op: RulesOp | null;
    onAction: (input: TynnPageActionInput) => void;
}

const detailOf = (r: BoardRefusal): SliceRefusalDetail => (r.state === 'mismatch' ? {} : r);

function Section({ icon, title, count, data, children }: { icon: string; title: string; count?: number; data: Record<string, string>; children: React.ReactNode }) {
    return (
        <section {...data} className="flex flex-col gap-2">
            <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--fg-1)]">
                <Icon name={icon} size="sm" /> {title}
                {count !== undefined ? <span className="text-[11px] font-normal text-[var(--fg-3)]">{count}</span> : null}
            </h2>
            {children}
        </section>
    );
}

/** The write's outcome above the page: a stale revision is its own plain line; anything else is Tynn's refusal in full. */
function OpLine({ op }: { op: RulesOp }) {
    if (op.phase === 'running') return <p data-rules-write="running" aria-live="polite" className="flex items-center gap-1.5 text-[12px] text-[var(--fg-2)]"><Icon name="loader" size="xs" className="animate-spin" /> Saving…</p>;
    const d = detailOf(op.refusal);
    if (d.code === 'stale_revision') {
        return (
            <p data-rules-stale="" role="alert" className="rounded bg-[var(--warning)]/10 px-2 py-1.5 text-[12px] text-[var(--warning)]">
                {`Changed since you read it${d.revision !== undefined ? `: Tynn has revision ${d.revision}` : ''}. The rules were read again; make your change on them.`}
            </p>
        );
    }
    return (
        <div data-rules-refused="" role="alert" className="flex flex-col gap-1 rounded bg-[var(--warning)]/10 px-2 py-1.5 text-[12px] text-[var(--warning)]">
            <span>{op.refusal.reason}</span>
            {d.rule ? <span data-rules-refused-rule="" className="text-[11px]">{`Rule: ${d.rule.scope} · ${d.rule.key}`}</span> : null}
            {d.missing && d.missing.length > 0 ? <span className="text-[11px]">{`Missing: ${d.missing.join(', ')}`}</span> : null}
            {d.fix ? <span className="text-[11px]">{`Who can fix it: ${d.fix.who}`}</span> : null}
        </div>
    );
}

// ── Proposals ────────────────────────────────────────────────────────────────────────────────────────────────────────

function Proposal({ p, view, busy, onAction }: { p: RuleProposal; view: RulesOwnerView; busy: boolean; onAction: (input: TynnPageActionInput) => void }) {
    const [rejecting, setRejecting] = useState(false);
    const form = useFormHere('reject-proposal', p.id);
    const [reason, setReason] = form.field('reason', '');
    const [error, setError] = useState<string | null>(null);
    const forOwn = proposalIsForOwn(view, p);
    const reject = (e: React.FormEvent) => {
        e.preventDefault();
        const built = proposalRejectBody(reason);
        if (!built.ok) { setError(built.reason); return; }
        setError(null);
        onAction(sentFrom(form, { action: 'rule_proposal.reject', id: p.id, body: built.body }));
    };
    const nowOf = (key: string) => {
        const n = proposalNow(view, p, key);
        return n ? <>{' · '}<span data-proposal-now="" className="font-medium text-[var(--warning)]">{`now ${ruleWords(view, key, n.now)}`}</span></> : null;
    };
    return (
        <div data-rule-proposal={p.id} className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-1)] p-2.5">
            <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                <Icon name="bot" size="xs" />
                <span className="font-medium text-[var(--fg-1)]">{p.agent ?? 'An agent'}</span>
                <span className="text-[var(--fg-3)]">{`proposes for ${p.repo ?? 'a repository'}${p.createdAt ? ` · ${momentDay(p.createdAt)}` : ''}${p.expiresIn ? ` · expires in ${p.expiresIn}` : ''}`}</span>
                {p.widens.length > 0 ? <span data-proposal-widens=""><Badge color="amber" variant="soft" size="sm"><Icon name="triangle-alert" size="xs" /> Widens what agents can do</Badge></span> : null}
            </div>
            <ul className="flex flex-col gap-0.5">
                {p.changes.map((c) => (
                    <li key={c.key} data-proposal-change={c.key} className="text-[12px] text-[var(--fg-2)]">
                        <span className="text-[var(--fg-1)]">{ruleLabel(view.catalogue, c.key)}</span>{`: ${ruleWords(view, c.key, c.from)} → ${ruleWords(view, c.key, c.to)}`}
                        {nowOf(c.key)}
                    </li>
                ))}
            </ul>
            {p.widens.length > 0 ? (
                <ul data-proposal-widens-lines="" className="flex flex-col gap-0.5">
                    {p.widens.map((line) => <li key={line} data-proposal-widens-line="" className="text-[11px] text-[var(--warning)]">{line}</li>)}
                </ul>
            ) : null}
            {p.reason ? <p className="text-[12px] text-[var(--fg-2)]">{`“${p.reason}”`}</p> : null}
            {forOwn ? <p data-proposal-own="" className="text-[12px] text-[var(--fg-2)]">This is the workspace's own repository. It always uses the workspace's rules, so this cannot be approved.</p> : null}
            {!p.canDecide ? <p className="text-[11px] text-[var(--fg-3)]">Only the project owner decides it.</p> : rejecting ? (
                <form data-proposal-reject-form="" onSubmit={reject} className="flex flex-col gap-1.5">
                    <input data-proposal-reject-reason="" aria-label="Why you reject it" placeholder="Why you reject it" className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
                    {error ? <p data-rules-form-error="" className="text-[11px] text-[var(--warning)]">{error}</p> : null}
                    <div className="flex justify-end gap-1.5">
                        <WordButton icon="x" label="Cancel" word="Cancel" onClick={() => { setRejecting(false); form.drop(); setError(null); }} data={{ 'data-proposal-reject-cancel': '' }} />
                        <SendButton icon="circle-x" label="Reject" busyLabel="Rejecting…" busy={busy} disabled={reason.trim() === ''} data={{ 'data-proposal-reject': '' }} />
                    </div>
                </form>
            ) : (
                <div className="flex justify-end gap-1.5">
                    <WordButton icon="circle-x" label="Reject" word="Reject" disabled={busy} onClick={() => setRejecting(true)} data={{ 'data-proposal-reject-open': '' }} tone="danger" />
                    {forOwn ? null : <WordButton icon="check" label="Approve" word="Approve" disabled={busy} onClick={() => onAction({ action: 'rule_proposal.approve', id: p.id })} data={{ 'data-proposal-approve': '' }} tone="accept" />}
                </div>
            )}
        </div>
    );
}

// ── Rulesets ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A value as an input holds it: '' for unset, 'true'/'false' for a switch, a list for states. */
const asInput = (def: RuleKeyDef, v: RuleValue | undefined): string | string[] => {
    if (def.type === 'states') return Array.isArray(v) ? [...v] : [];
    if (Array.isArray(v)) return [...v];
    if (v === null || v === undefined) return '';
    return typeof v === 'boolean' ? String(v) : String(v);
};

function RuleInput({ def, value, onChange }: { def: RuleKeyDef; value: string | string[]; onChange: (v: string | string[]) => void }) {
    if (def.type === 'states') {
        const list = Array.isArray(value) ? value : [];
        return (
            <fieldset data-rule-input={def.key} className="flex flex-wrap gap-2">
                {def.values.map((s) => (
                    <label key={s} className="flex items-center gap-1 text-[12px] text-[var(--fg-2)]">
                        <input type="checkbox" data-rule-state={s} checked={list.includes(s)} onChange={(e) => onChange(e.target.checked ? [...list, s] : list.filter((x) => x !== s))} /> {s}
                    </label>
                ))}
            </fieldset>
        );
    }
    const text = typeof value === 'string' ? value : '';
    if (def.type === 'limit') return <input data-rule-input={def.key} inputMode="numeric" aria-label={def.label} placeholder="no limit" className={inputClass} value={text} onChange={(e) => onChange(e.target.value)} />;
    const options = def.type === 'bool' ? [{ value: 'true', label: 'on' }, { value: 'false', label: 'off' }] : def.values.map((v) => ({ value: v, label: v }));
    return (
        <select data-rule-input={def.key} aria-label={def.label} className={inputClass} value={text} onChange={(e) => onChange(e.target.value)}>
            <option value="">{def.key === 'tier.ceiling' ? 'no ceiling' : 'unset'}</option>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
    );
}

function RulesetForm({ of, view, repository, keys, rules, revision, makesOwn, busy, onSave, onClose }: {
    of: string; view: RulesOwnerView; repository: { readonly id: string; readonly name: string } | null; keys: readonly RuleKeyDef[]; rules: Readonly<Record<string, RuleValue>>; revision: number; makesOwn: boolean; busy: boolean;
    onSave: (body: Record<string, unknown>) => void; onClose: () => void;
}) {
    const form = useFormHere('ruleset', of);
    const initial: Record<string, string | string[]> = Object.fromEntries(keys.map((k) => [k.key, asInput(k, rules[k.key])]));
    const over = useKeptOvers<string | readonly string[]>(form, initial, (name) => keys.some((k) => k.key === name && k.agents === true));
    const [reason, setReason] = form.field('why it changes', '');
    const [error, setError] = useState<string | null>(null);
    const save = (e: React.FormEvent) => {
        e.preventDefault();
        // Only the inputs the owner changed are an edit (an unset list left alone is not "an empty list").
        const touched = Object.fromEntries(keys.map((k) => [k.key, over(k.key).value as string | string[]] as const).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(initial[k])));
        const built = rulesEditBody(keys, rules, touched, revision, reason);
        if (!built.ok) { setError(built.reason); return; }
        setError(null);
        onSave(sentFrom(form, built.body));
    };
    return (
        <form data-rules-form={of} onSubmit={save} className="@container flex flex-col gap-2 rounded border border-[var(--border-1)] bg-[var(--bg-2)] p-2">
            <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 @sm:grid-cols-[minmax(140px,max-content)_1fr]">
                {keys.map((k) => k.type === 'signers' && (k.agents || !['', ...k.values].includes(over(k.key).value as string)) ? (
                    <div key={k.key} className="contents">
                        <span className="self-start pt-1 text-[12px] text-[var(--fg-2)]" title={k.note ?? undefined}>{k.label}</span>
                        <div className="flex min-w-0 flex-col gap-1">
                            {k.agents && view.signers && repository ? <ReleaseSignersInput label={k.label} view={view} signers={view.signers} repository={repository} stored={initial[k.key]!} value={over(k.key).value} onChange={(v) => over(k.key).put(v)} />
                                // Said and left as it is: this page cannot offer who can be named here.
                                : <span data-rule-signers={k.key} className="text-[12px] text-[var(--fg-1)]">{`${ruleWords(view, k.key, over(k.key).value)}. Change it in Tynn.`}</span>}
                            <NewerValue over={over(k.key)} words={(v) => ruleWords(view, k.key, v)} />
                        </div>
                    </div>
                ) : (
                    <label key={k.key} className="contents">
                        <span className="text-[12px] text-[var(--fg-2)]" title={k.note ?? undefined}>{k.label}</span>
                        <span className="flex min-w-0 flex-col gap-1"><RuleInput def={k} value={over(k.key).value as string | string[]} onChange={(v) => over(k.key).put(v)} /><NewerValue over={over(k.key)} /></span>
                    </label>
                ))}
            </div>
            <input data-rules-reason="" aria-label="Why (optional)" placeholder="Why (optional)" className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
            {makesOwn ? <p data-rules-makes-own="" className="text-[12px] text-[var(--fg-2)]">Saving gives this repository its own rules: later changes to the workspace's rules no longer reach it.</p> : null}
            {error ? <p data-rules-form-error="" className="text-[11px] text-[var(--warning)]">{error}</p> : null}
            <div className="flex justify-end gap-1.5">
                <WordButton icon="x" label="Cancel" word="Cancel" onClick={() => { form.drop(); onClose(); }} data={{ 'data-rules-cancel': '' }} />
                <SendButton icon="check" label="Save" busyLabel="Saving…" busy={busy} disabled={false} data={{ 'data-rules-save': '' }} />
            </div>
        </form>
    );
}

/** A ruleset's values, one line a rule. */
function RuleValues({ view, keys, rules }: { view: RulesOwnerView; keys: readonly RuleKeyDef[]; rules: Readonly<Record<string, RuleValue>> }) {
    return (
        <dl className="grid grid-cols-[minmax(140px,max-content)_1fr] gap-x-3 gap-y-0.5">
            {keys.map((k) => (
                <div key={k.key} data-rule-value={k.key} className="contents">
                    <dt className="text-[12px] text-[var(--fg-3)]" title={k.note ?? undefined}>{k.label}</dt>
                    <dd className={`text-[12px] ${rules[k.key] === undefined || rules[k.key] === null ? 'text-[var(--fg-3)]' : 'text-[var(--fg-1)]'}`}>{ruleWords(view, k.key, rules[k.key])}</dd>
                </div>
            ))}
        </dl>
    );
}

function RulesetCard({ kind, id, name, sub, keys, view, set, makesOwn = false, op, onAction }: {
    kind: 'repository' | 'agent'; id: string; name: string; sub: React.ReactNode; keys: readonly RuleKeyDef[]; view: RulesOwnerView;
    set: RulesRepository['ruleset']; makesOwn?: boolean; op: RulesOp | null; onAction: (input: TynnPageActionInput) => void;
}) {
    const [editing, setEditing] = useState(false);
    const of = `${kind}:${id}`;
    const busy = op?.key === of && op.phase === 'running';
    useSavedOnce(op, of, () => setEditing(false));
    return (
        <div {...{ [kind === 'repository' ? 'data-rules-repo' : 'data-rules-agent']: id }} className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-1)] p-2.5">
            <div className="flex flex-wrap items-center gap-2">
                <Icon name={kind === 'repository' ? 'git-branch' : 'bot'} size="xs" />
                <span className="text-[13px] font-medium text-[var(--fg-1)]">{name}</span>
                {sub}
                <span data-rules-revision="" className="text-[11px] text-[var(--fg-3)]">{`revision ${set.revision}`}</span>
                {view.canManage && !editing ? <span className="ml-auto"><WordButton icon="pencil" label={`Edit ${name}'s rules`} word="Edit" onClick={() => setEditing(true)} data={{ 'data-rules-edit': '' }} /></span> : null}
            </div>
            {editing ? (
                <RulesetForm of={of} view={view} repository={kind === 'repository' ? { id, name } : null} keys={keys} rules={set.rules} revision={set.revision} makesOwn={makesOwn} busy={busy}
                    onSave={(body) => onAction(sentOn(body, { action: kind === 'repository' ? 'rules.repo.edit' : 'rules.agent.edit', id, body }))} onClose={() => setEditing(false)} />
            ) : (
                <RuleValues view={view} keys={keys} rules={set.rules} />
            )}
        </div>
    );
}

/** The repository's work in progress against its limit, as tynn.ai's Rules page writes it (Rules.jsx). */
const countLine = (r: RulesRepository) => {
    const limit = r.wip.limit === null ? 'no limit' : String(r.wip.limit);
    return `WIP ${r.wip.count} / ${limit}`;
};

// ── Overrides ────────────────────────────────────────────────────────────────────────────────────────────────────────

function OverrideForm({ view, busy, onAction, onClose }: { view: RulesOwnerView; busy: boolean; onAction: (input: TynnPageActionInput) => void; onClose: () => void }) {
    const form = useFormHere('override');
    const [agentId, setAgent] = form.field('agent', view.agents[0]?.id ?? ''), [repositoryId, setRepo] = form.field('repository', view.repositories[0]?.id ?? '');
    const keys = overridableKeys(view.catalogue);
    const [key, setKey] = form.field('rule', keys[0]?.key ?? ''), [reason, setReason] = form.field('reason', '');
    const [error, setError] = useState<string | null>(null);
    const select = (e: React.FormEvent) => {
        e.preventDefault();
        const built = overrideSelectBody(view.catalogue, { agentId, repositoryId, key, reason }, view.overridesRevision);
        if (!built.ok) { setError(built.reason); return; }
        setError(null);
        onAction(sentFrom(form, { action: 'rules.override.select', body: built.body }));
    };
    return (
        <form data-override-form="" onSubmit={select} className="flex flex-col gap-1.5 rounded border border-[var(--border-1)] bg-[var(--bg-2)] p-2">
            <p className="text-[11px] text-[var(--fg-3)]">An override uses the agent's own value for one rule in one repository.</p>
            <div className="grid grid-cols-3 gap-1.5">
                <select data-override-agent="" aria-label="Agent" className={inputClass} value={agentId} onChange={(e) => setAgent(e.target.value)}>
                    {view.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <select data-override-repo="" aria-label="Repository" className={inputClass} value={repositoryId} onChange={(e) => setRepo(e.target.value)}>
                    {view.repositories.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
                <select data-override-key="" aria-label="Rule" className={inputClass} value={key} onChange={(e) => setKey(e.target.value)}>
                    {keys.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
                </select>
            </div>
            <input data-override-reason="" aria-label="Why" placeholder="Why" className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
            {error ? <p data-rules-form-error="" className="text-[11px] text-[var(--warning)]">{error}</p> : null}
            <div className="flex justify-end gap-1.5">
                <WordButton icon="x" label="Cancel" word="Cancel" onClick={() => { form.drop(); onClose(); }} data={{ 'data-override-cancel': '' }} />
                <SendButton icon="layers" label="Select override" busyLabel="Selecting…" busy={busy} disabled={reason.trim() === ''} data={{ 'data-override-select': '' }} />
            </div>
        </form>
    );
}

function Overrides({ view, op, onAction }: { view: RulesOwnerView; op: RulesOp | null; onAction: (input: TynnPageActionInput) => void }) {
    const [adding, setAdding] = useState(false);
    useSavedOnce(op, 'override:new', () => setAdding(false));
    const agent = (id: string) => view.agents.find((a) => a.id === id)?.name ?? id;
    // An override in the workspace's own repository still counts there, so it is told and can be cleared.
    const where = (id: string) => (view.ownRepositories.some((r) => r.id === id) ? "in the workspace's own repository" : `in ${view.repositories.find((r) => r.id === id)?.name ?? id}`);
    const live = view.overrides.filter((o) => o.revokedAt === null);
    const revoked = view.overrides.filter((o) => o.revokedAt !== null);
    return (
        <Section icon="layers" title="Overrides" count={live.length} data={{ 'data-rules-overrides': '' }}>
            {live.length === 0 ? <p className="text-[12px] text-[var(--fg-3)]">No overrides in force.</p> : (
                <ul className="flex flex-col gap-1">
                    {live.map((o) => (
                        <li key={o.id} data-rule-override={o.id} className="flex flex-wrap items-center gap-1.5 rounded border border-[var(--border-1)] px-2 py-1 text-[12px]">
                            <span className="font-medium text-[var(--fg-1)]">{ruleLabel(view.catalogue, o.key)}</span>
                            <span className="text-[var(--fg-2)]">{`${agent(o.agentId)} ${where(o.repositoryId)}`}</span>
                            {o.reason ? <span className="text-[var(--fg-3)]">{`· ${o.reason}`}</span> : null}
                            {o.selectedBy ? <span className="text-[11px] text-[var(--fg-3)]">{`· ${o.selectedBy}${o.createdAt ? `, ${momentDay(o.createdAt)}` : ''}`}</span> : null}
                            {view.canManage ? (
                                <span className="ml-auto">
                                    <WordButton icon="x" label={`Clear the ${o.key} override`} word="Clear" disabled={op?.phase === 'running'}
                                        onClick={() => onAction({ action: 'rules.override.clear', id: o.id, body: { expected_revision: view.overridesRevision } })} data={{ 'data-override-clear': '' }} />
                                </span>
                            ) : null}
                        </li>
                    ))}
                </ul>
            )}
            {revoked.length > 0 ? (
                <ul className="flex flex-col gap-0.5">
                    {revoked.map((o) => (
                        <li key={o.id} data-rule-override-revoked={o.id} className="text-[11px] text-[var(--fg-3)] line-through">
                            {`${ruleLabel(view.catalogue, o.key)} · ${agent(o.agentId)} ${where(o.repositoryId)}${o.revokedBy ? ` · cleared by ${o.revokedBy}` : ''}`}
                        </li>
                    ))}
                </ul>
            ) : null}
            {!view.canManage || view.repositories.length === 0 ? null : adding ? (
                <OverrideForm view={view} busy={op?.key === 'override:new' && op.phase === 'running'} onAction={onAction} onClose={() => setAdding(false)} />
            ) : (
                <span><WordButton icon="plus" label="Select an override" word="Select an override" onClick={() => setAdding(true)} data={{ 'data-override-new': '' }} /></span>
            )}
        </Section>
    );
}

// ── Effective ────────────────────────────────────────────────────────────────────────────────────────────────────────

function Effective({ view }: { view: RulesOwnerView }) {
    const [agentId, setAgent] = useState(view.agents[0]?.id ?? '');
    const [repositoryId, setRepo] = useState(view.repositories[0]?.id ?? '');
    const list = effectiveRows(view, agentId, repositoryId);
    return (
        <Section icon="list-checks" title="Effective rules" data={{ 'data-rules-effective': '' }}>
            <div className="flex gap-1.5">
                <select data-effective-agent="" aria-label="Agent" className={inputClass} value={agentId} onChange={(e) => setAgent(e.target.value)}>
                    {view.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <select data-effective-repo="" aria-label="Repository" className={inputClass} value={repositoryId} onChange={(e) => setRepo(e.target.value)}>
                    {view.repositories.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
            </div>
            {list.length === 0 ? <p className="text-[12px] text-[var(--fg-3)]">Choose an agent and a repository.</p> : (
                <table className="w-full text-[12px]">
                    <tbody>
                        {list.map((r) => (
                            <tr key={r.id} data-effective-row={r.id} className="border-b border-[var(--border-1)]">
                                <td className="py-0.5 pr-3 text-[var(--fg-2)]">{ruleLabel(view.catalogue, r.id)}</td>
                                <td className="py-0.5 pr-3 text-[var(--fg-1)]">{ruleWords(view, r.id, r.value)}</td>
                                <td className="py-0.5 text-[11px] text-[var(--fg-3)]" data-effective-source={r.source}>{r.source}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </Section>
    );
}

// ── The page ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export function TynnRulesPanel({ state, op, onAction }: TynnRulesPanelProps) {
    if (state.state !== 'ready') {
        const line = state.state === 'loading' ? <><Icon name="loader" size="xs" className="animate-spin" /> Reading Tynn…</> : state.state === 'not-linked' ? 'This workspace has no Tynn project.' : state.reason;
        return <p data-tynn-page-state={state.state} className="flex items-center gap-1.5 p-4 text-[12px] text-[var(--fg-3)]">{line}</p>;
    }
    const { view } = state;
    if (view.access === 'not-owner') {
        return (
            <div data-tynn-page="rules" className="p-4">
                <p data-rules-not-owner="" className="flex items-center gap-1.5 text-[12px] text-[var(--fg-3)]">
                    <Icon name="shield-check" size="xs" /> Only the project owner sees the Rules. If that is you, sign in to Tynn again (Settings → Accounts → Tynn).
                </p>
            </div>
        );
    }
    const repoKeys = editableKeys(view.catalogue, 'repository');
    const agentKeys = editableKeys(view.catalogue, 'agent');
    const busyProposal = (id: string) => op?.key === `proposal:${id}` && op.phase === 'running';
    return (
        <div data-tynn-page="rules" className="flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
            <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                    <h1 className="text-[18px] font-semibold text-[var(--fg-1)]">Rules</h1>
                    <div className="text-[12px] text-[var(--fg-3)]">Work-in-progress limits, tiers, sign-offs and approvals, {view.workspace ? 'for the workspace, per repository and per agent.' : 'per repository and per agent.'}</div>
                </div>
                {view.rulesUrl ? (
                    <span className="flex flex-col items-end gap-0.5">
                        <Button data-rules-open-tynn="" variant="default" size="sm" href={view.rulesUrl} target="_blank" rel="noreferrer" icon="external-link">Open in Tynn</Button>
                        <span className="text-[10px] text-[var(--fg-3)]">Presets are applied on tynn.ai</span>
                    </span>
                ) : null}
            </div>
            {op ? <OpLine op={op} /> : null}
            {view.proposals.length > 0 || view.proposalsRefused ? (
                <Section icon="git-pull-request" title="Proposed changes" count={view.proposals.length} data={{ 'data-rules-proposals': '' }}>
                    {view.proposalsRefused ? <p data-rules-proposals-refused="" role="alert" className="rounded bg-[var(--warning)]/10 px-2 py-1 text-[12px] text-[var(--warning)]">{view.proposalsRefused}</p> : null}
                    {view.proposals.map((p) => <Proposal key={p.id} p={p} view={view} busy={busyProposal(p.id)} onAction={onAction} />)}
                </Section>
            ) : null}
            {view.workspace ? (
                <Section icon="layout-grid" title="Workspace" data={{ 'data-rules-workspace': '' }}>
                    <div className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-1)] p-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                            <p className="min-w-0 flex-1 text-[12px] text-[var(--fg-3)]">These count for work without a repository, and in every repository that uses them.{view.rulesUrl ? null : ' They are changed in Tynn.'}</p>
                            {view.rulesUrl ? <Button data-rules-workspace-change="" variant="default" size="sm" href={view.rulesUrl} target="_blank" rel="noreferrer" icon="external-link">Change in Tynn</Button> : null}
                        </div>
                        <RuleValues view={view} keys={repoKeys} rules={view.workspace.rules} />
                    </div>
                </Section>
            ) : null}
            <Section icon="git-branch" title="Repositories" count={view.repositories.length} data={{ 'data-rules-repos': '' }}>
                {view.repositories.length === 0 && view.workspace ? <p className="text-[12px] text-[var(--fg-3)]">No product repository yet. The workspace's rules count.</p> : null}
                {view.repositories.map((r) => (
                    <RulesetCard key={r.id} kind="repository" id={r.id} name={r.name} keys={repoKeys} view={view} set={r.ruleset} makesOwn={r.usesWorkspace} op={op} onAction={onAction}
                        sub={<span data-rules-progress="" className="rounded-full bg-[var(--bg-2)] px-1.5 py-0.5 text-[11px] text-[var(--fg-2)]">{countLine(r)}</span>} />
                ))}
            </Section>
            <Section icon="bot" title="Agents" count={view.agents.length} data={{ 'data-rules-agents': '' }}>
                {view.agents.map((a: RulesAgent) => (
                    <RulesetCard key={a.id} kind="agent" id={a.id} name={a.name} keys={agentKeys} view={view} set={a.ruleset} op={op} onAction={onAction}
                        sub={a.status ? <span className="text-[11px] text-[var(--fg-3)]">{a.status}</span> : null} />
                ))}
            </Section>
            <Overrides view={view} op={op} onAction={onAction} />
            {view.repositories.length === 0 && view.workspace ? null : <Effective view={view} />}
        </div>
    );
}
