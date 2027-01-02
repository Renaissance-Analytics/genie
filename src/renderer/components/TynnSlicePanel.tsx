import { Badge, Button, ContentRenderer, Icon } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { startPlan, stepsFor, taskSteps, type BoardActionInput, type BoardCard, type BoardClaims, type BoardDetail, type BoardOp, type Claimant, type DetailCorrection, type DetailHandoff, type LiveState, type ReleaseOption } from '../../core/tynn-board.js';
import { correctionLook, evidenceRows, inWords, moveSaid, STEP_FIELDS, stateInWords, stateLook, stepsInOrder, taskLook, tasksDone, type SliceStepWords, type StepField } from '../../core/tynn-slice.js';
import { genieClipboardWriter } from '../clipboard.js';
import { NewerValue, sentFrom, useFormHere, useKeptOver } from '../kept-forms.js';
import { Flash } from './Flash.js';
import { ReleaseKindMark } from './ReleaseKindMark.js';
import { inputClass, opFor, ReleaseSelect, SendButton, WordButton, WRITE_WORDS, WriteLine } from './TynnBoardForms.js';
import { AssignControl } from './TynnClaimControls.js';
import { LiveMark } from './TynnLiveMark.js';
import { useTynnOpen } from './TynnOpen.js';

export type { ReleaseOption };

/**
 * A SLICE'S PAGE (Tynn #1828), at the whole width of the Tynn tab, in the order and the words of tynn.ai's (core/tynn-slice.ts).
 * At its head, which stays: the way back, where it stands, its release. Then what it is (the journey, its acceptance, its tasks)
 * and where it stands: what it came from, the review with what is missing, the steps its state has, its history, run attempts,
 * evidence, handoffs and corrections. Two columns where there is room, else one under the other.
 *
 * A person who may only read gets the same page without a button that changes something (Tynn #1816). What Tynn's API cannot do
 * yet (SLICE_PAGE_GAPS) is a link to tynn.ai at its place, for who may do it. An action says what it does on its own button and
 * its refusal stands right under it, so nothing above it moves. What is typed is kept while the Slice is left (kept-forms).
 */
export interface TynnSlicePanelProps {
    readonly detail: BoardDetail;
    /** The action in flight, or how the last one ended: its line, and a refusal's rule and missing list. */
    readonly op: BoardOp | null | undefined;
    /** The project's releases, for its release's name and for Move (null until asked for, 'loading' while read). */
    readonly releases: readonly ReleaseOption[] | 'loading' | null | undefined;
    readonly onLoadReleases?: (() => void) | undefined;
    readonly onAction: (input: BoardActionInput) => void;
    readonly onClose: () => void;
    /** The board this Slice is open on is one the person may only read. */
    readonly readOnly?: boolean | undefined;
    /** Where Back leads, by its name. */
    readonly backTo?: string | undefined;
    /** Its card, while the board has one: who holds it, and whether that is this person. */
    readonly card?: BoardCard | null | undefined;
    readonly claims?: BoardClaims | null | undefined;
    readonly claimants?: readonly Claimant[] | 'loading' | null | undefined;
    readonly onLoadClaimants?: (() => void) | undefined;
    readonly live?: LiveState | undefined;
}
type Send = (input: BoardActionInput) => void;
/** What is under way: whether anything is, and whether it is this. */
interface Doing { readonly busy: boolean; readonly is: (action: string, id: string) => boolean }

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter((l) => l !== '');
const rowClass = 'flex flex-col gap-1 rounded-md border border-[var(--border-1)] px-2 py-1.5 text-[12px]';
const quiet = 'text-[12px] text-[var(--fg-3)]';

function Section({ icon, title, count, children, data = {} }: { icon: string; title: string; count?: number; children: ReactNode; data?: Record<string, string> }) {
    return (
        <section className="flex min-w-0 flex-col gap-1.5" {...data}>
            <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--fg-3)]"><Icon name={icon} size="xs" /> {title}{count !== undefined ? ` (${count})` : ''}</h3>
            {children}
        </section>
    );
}

function when(at: string | null | undefined): string {
    if (!at) return '';
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
function When({ at, title }: { at: string | null | undefined; title?: string }) {
    const words = when(at);
    return words === '' ? null : <span title={title} className="ml-auto shrink-0 text-[11px] text-[var(--fg-3)]">{words}</span>;
}
function Who({ name, agent = false }: { name: string | null; agent?: boolean | undefined }) {
    return name === null ? null : <span title={agent ? `${name} (agent)` : name} className="inline-flex min-w-0 items-center gap-1 text-[var(--fg-2)]"><Icon name={agent ? 'bot' : 'user'} size="xs" /><span className="min-w-0 truncate">{name}</span></span>;
}
const Commit = ({ sha, label }: { sha: string; label: string }) => <span title={`${label} ${sha}`} className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--fg-3)]"><Icon name={label === 'Merged commit' ? 'git-merge' : 'git-commit-horizontal'} size="xs" />{sha.slice(0, 10)}</span>;
const webUrl = (url: string | null): string | null => (url !== null && /^https?:[/][/]/i.test(url) ? url : null);
/** A link outside Genie. What is no web address is its text. */
function Out({ url, word, icon = 'external-link', data = {} }: { url: string; word: string; icon?: string; data?: Record<string, string> }) {
    const href = webUrl(url);
    return href === null ? <span className="min-w-0 break-all text-[11px] text-[var(--fg-3)]">{url}</span> : (
        <Button variant="ghost" size="xs" href={href} target="_blank" rel="noreferrer" title={href} labelClassName="inline-flex items-center gap-1" className="h-auto p-0 text-[11px] text-[var(--accent)] hover:underline" {...data}>
            <Icon name={icon} size="xs" /> {word}
        </Button>
    );
}

const OUTCOME_COLOUR: Readonly<Record<string, 'green' | 'red' | 'amber' | 'slate' | 'blue'>> = {
    pass: 'green', approve: 'green', submitted: 'green', accepted: 'green', fail: 'red', rejected: 'red', failed: 'red', changes_requested: 'amber', running: 'blue', open: 'blue',
};
const Outcome = ({ outcome }: { outcome: string | null }) => (outcome === null ? null : <Badge size="sm" color={OUTCOME_COLOUR[outcome] ?? 'slate'} variant="soft">{inWords(outcome)}</Badge>);
function StateBadge({ state, label, data = {} }: { state: string; label?: string; data?: Record<string, string> }) {
    const look = stateLook(state);
    return <span className="inline-flex shrink-0" {...data}><Badge size="sm" color={look.colour} variant="soft"><Icon name={look.icon} size="xs" /> {label ?? stateInWords(state)}</Badge></span>;
}

/** The refusal of the last action, in full: Tynn's words, the rule, what is missing, who can fix it. */
function Refusal({ op }: { op: BoardOp }) {
    const r = op.refusal;
    return (
        <div data-tynn-refusal="" role="alert" className="flex flex-col gap-1 rounded-md border border-[color-mix(in_srgb,var(--warning)_45%,transparent)] bg-[var(--warning)]/10 p-2 text-[12px] text-[var(--fg-1)]">
            <p className="flex items-start gap-1.5"><Icon name="circle-alert" size="xs" className="mt-0.5 shrink-0 text-[var(--warning)]" /><span className="min-w-0 break-words">{op.reason ?? 'Tynn refused it.'}</span></p>
            {r?.rule ? <p data-tynn-refusal-rule="" className="text-[11px] text-[var(--fg-3)]">Rule: <code>{r.rule.scope} · {r.rule.key}</code></p> : null}
            {r?.missing && r.missing.length > 0 ? (
                <ul data-tynn-refusal-missing="" className="flex flex-col gap-0.5 pl-4 text-[11px]">
                    {r.missing.map((m) => <li key={m} className="list-disc">{/^[a-z]+(_[a-z]+)*$/.test(m) ? inWords(m) : m}</li>)}
                </ul>
            ) : null}
            {r?.fix ? <p data-tynn-refusal-fix="" className="text-[11px] text-[var(--fg-3)]">Who can fix it: {r.fix.who}</p> : null}
        </div>
    );
}
/** How an action of this place ended, when it did not work. What worked is a word at the head that comes and goes. */
function Ended({ op, of }: { op: BoardOp | null; of: (action: string) => boolean }) {
    return op !== null && op.phase === 'failed' && of(op.action) ? <Refusal op={op} /> : null;
}

/** The review: Tynn's checklist, what is missing, and Accept, Request changes and Reject as the person, or why this person may not. */
function Review({ detail, op, send, doing, readOnly }: { detail: BoardDetail; op: BoardOp | null; send: Send; doing: Doing; readOnly: boolean }) {
    const form = useFormHere('reject-slice', detail.id);
    const [mode, setMode] = form.field('mode', ''), [reason, setReason] = form.field('reason', '');
    const a = detail.acceptance, changes = mode === 'changes';
    const revision = detail.revision !== null ? { expected_revision: detail.revision } : {};
    const asks = changes ? 'What needs to change' : 'Why it is rejected';
    // Tynn's API takes no approval from a person yet: who could give the one that is missing is led to where they can (Tynn #1823).
    const mayApprove = a.canReview && detail.spike !== true && a.checklist.some((c) => c.key === 'review' && !c.met);
    return (
        <Section icon="clipboard-check" title={detail.spike === true ? 'Spike review' : 'Accept / Reject'} data={{ 'data-tynn-review': '' }}>
            <div className="flex flex-col gap-2 rounded-md border border-[color-mix(in_srgb,var(--warning)_40%,transparent)] bg-[var(--warning)]/5 p-2.5">
                <ul className="flex flex-col gap-0.5">
                    {a.checklist.map((c) => (
                        <li key={c.key} data-tynn-check={c.key} data-met={String(c.met)} className="flex items-start gap-1.5 text-[12px] text-[var(--fg-1)]">
                            <Icon name={c.met ? 'circle-check' : 'circle-x'} size="xs" className={`mt-0.5 shrink-0 ${c.met ? 'text-[var(--success,#22c55e)]' : 'text-[var(--danger,#ef4444)]'}`} />
                            <span>{c.label}</span>
                        </li>
                    ))}
                </ul>
                {readOnly ? null : !a.canReview ? (
                    <p data-tynn-review-problem="" className="rounded bg-[var(--bg-2)] px-2 py-1 text-[12px] text-[var(--fg-2)]">{a.reviewProblem === null ? 'Tynn does not let you review this Slice.' : `Your review cannot count: ${a.reviewProblem.replace(/[.]$/, '')}.`}</p>
                ) : (
                    <>
                        <div className="flex flex-wrap items-center gap-1.5">
                            <WordButton icon={doing.is('slice.accept', detail.id) ? 'loader' : 'circle-check'} label="Accept this Slice" word="Accept" tone="accept" disabled={doing.busy || a.missing.length > 0}
                                onClick={() => send({ action: 'slice.accept', ids: { sliceId: detail.id }, body: revision })} data={{ 'data-tynn-accept': '' }} />
                            {mayApprove && detail.url ? <Out url={detail.url} word="Approve on tynn.ai" data={{ 'data-tynn-on-web': 'approve' }} /> : null}
                            <WordButton icon="undo-2" label="Request changes" word="Request changes" disabled={doing.busy} onClick={() => setMode(changes ? '' : 'changes')} data={{ 'data-tynn-request-changes': '', 'aria-expanded': String(changes) }} />
                            <WordButton icon="circle-x" label="Reject this Slice" word="Reject" tone="danger" disabled={doing.busy} onClick={() => setMode(mode === 'reject' ? '' : 'reject')} data={{ 'data-tynn-reject': '', 'aria-expanded': String(mode === 'reject') }} />
                        </div>
                        {a.missing.length > 0 ? <p data-tynn-missing="" className="text-[11px] text-[var(--fg-2)]">{`Accept waits for: ${a.missing.map((m) => m.charAt(0).toLowerCase() + m.slice(1)).join(', ')}.`}</p> : null}
                        {mode !== '' ? (
                            <form key={mode} data-tynn-reject-form={mode} className="flex flex-col gap-1.5"
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    if (doing.busy || reason.trim() === '') return;
                                    send(sentFrom(form, { action: 'slice.reject', ids: { sliceId: detail.id }, body: { reason: reason.trim(), changes_requested: changes, ...revision } }));
                                }}>
                                <textarea aria-label={asks} placeholder={asks} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} autoFocus />
                                <div className="flex items-center gap-1.5">
                                    <SendButton icon={changes ? 'undo-2' : 'circle-x'} label={changes ? 'Request changes' : 'Reject'} busyLabel={changes ? 'Sending back…' : 'Rejecting…'} busy={doing.is('slice.reject', detail.id)} disabled={doing.busy || reason.trim() === ''} />
                                    <WordButton icon="x" label="Cancel" word="Cancel" onClick={form.drop} disabled={doing.busy} data={{ 'data-tynn-cancel': '' }} />
                                </div>
                            </form>
                        ) : null}
                    </>
                )}
            </div>
            <Ended op={op} of={(x) => x === 'slice.accept' || x === 'slice.reject'} />
        </Section>
    );
}

/** What a step takes: tynn.ai's form for it, in place. */
function StepForm({ step, detail, send, doing }: { step: SliceStepWords; detail: BoardDetail; send: Send; doing: Doing }) {
    const form = useFormHere('slice-step', detail.id);
    const text = { reason: form.field('reason', ''), pr_url: form.field('pr_url', ''), head_commit: form.field('head_commit', '') } satisfies Record<StepField, unknown>;
    const ready = step.needs.every((key) => !STEP_FIELDS[key].required || text[key][0].trim() !== '');
    return (
        <form key={step.verb} data-tynn-step-form={step.verb} className="flex flex-col gap-1.5 rounded-md border border-[var(--border-1)] p-2"
            onSubmit={(e) => {
                e.preventDefault();
                if (doing.busy || !ready) return;
                const typed = Object.fromEntries(step.needs.map((key) => [key, text[key][0].trim()] as const).filter(([, v]) => v !== ''));
                send(sentFrom(form, { action: `slice.${step.verb}`, ids: { sliceId: detail.id }, body: { ...typed, ...(detail.revision !== null ? { expected_revision: detail.revision } : {}) } }));
            }}>
            {step.needs.map((key, i) => (
                <label key={key} className="flex flex-col gap-0.5 text-[11px] text-[var(--fg-3)]">{STEP_FIELDS[key].label}
                    <input value={text[key][0]} placeholder={STEP_FIELDS[key].placeholder} onChange={(e) => text[key][1](e.target.value)} className={inputClass} autoFocus={i === 0} />
                </label>
            ))}
            <div className="flex items-center gap-1.5">
                <SendButton icon={step.icon} label={step.label} busyLabel={`${step.label}…`} busy={doing.is(`slice.${step.verb}`, detail.id)} disabled={doing.busy || !ready} />
                <WordButton icon="x" label="Close" word="Close" onClick={form.drop} disabled={doing.busy} data={{ 'data-tynn-cancel': '' }} />
            </div>
        </form>
    );
}

/** Who holds it, and the steps its state has, as tynn.ai's action row: who takes it, then each step, then Delete. Who may only read sees who holds it. */
function Steps({ detail, op, send, doing, readOnly, card, claims, claimants, onLoadClaimants, canDelete, deleting, onDelete }: {
    detail: BoardDetail; op: BoardOp | null; send: Send; doing: Doing; readOnly: boolean; canDelete: boolean; deleting: boolean; onDelete: (open: boolean) => void;
} & Pick<TynnSlicePanelProps, 'card' | 'claims' | 'claimants' | 'onLoadClaimants'>) {
    const form = useFormHere('slice-step', detail.id);
    const [open, setOpen] = form.field('verb', '');
    const steps = stepsInOrder(stepsFor(detail.state, readOnly).map((s) => s.verb));
    const ids = { sliceId: detail.id };
    const revision = detail.revision !== null ? { expected_revision: detail.revision } : {};
    const holder = card?.holder ?? detail.holder ?? null;
    const plan = startPlan({ holder }, claims ?? null);
    const asking = steps.find((s) => s.verb === open && s.needs.length > 0) ?? null;
    const done = detail.state === 'accepted' || detail.state === 'cancelled';
    const claimRun = <WordButton icon={doing.is('slice.claim-start', detail.id) ? 'loader' : 'hand'} label="Claim and run" word="Claim and run" disabled={doing.busy} onClick={() => send({ action: 'slice.claim-start', ids })} data={{ 'data-tynn-step': 'claim-start' }} />;
    const one = (s: (typeof steps)[number]) => {
        if (s.verb === 'run' && plan === 'claim-then-start') return <span key="run">{claimRun}</span>;
        const running = doing.is(`slice.${s.verb}`, detail.id);
        const button = (
            <Button key={s.verb} type="button" size="sm" variant={s.primary ? 'default' : 'ghost'} {...(s.primary ? { color: 'violet' as const } : {})} icon={s.icon} loading={running} disabled={doing.busy} title={s.title} data-tynn-step={s.verb} {...(s.needs.length > 0 ? { 'aria-expanded': open === s.verb } : {})}
                onClick={() => { if (s.needs.length > 0) setOpen(open === s.verb ? '' : s.verb); else send({ action: `slice.${s.verb}`, ids, body: revision }); }}
                className={`whitespace-nowrap ${s.primary ? '' : 'border border-[var(--border-1)]'} ${s.danger ? 'text-[var(--danger,#ef4444)]' : ''}`}>{s.label}</Button>
        );
        return s.verb === 'run' && plan === 'choose' ? <span key="run" className="contents">{button}{claimRun}</span> : button;
    };
    const assign = claims?.canAssign === true && !done && !readOnly;
    if (steps.length === 0 && !canDelete && !assign && holder === null) return null;
    return (
        <section aria-label="Steps" data-tynn-steps="" className="flex min-w-0 flex-col gap-1.5">
            {holder !== null ? <p data-tynn-holder={holder.id} className="flex items-center gap-1.5 text-[12px] text-[var(--fg-3)]">Held by <Who name={holder.name} agent={holder.type === 'agent'} /></p> : null}
            <div className="flex flex-wrap items-center gap-1.5">
                {assign ? <AssignControl card={detail} word="Assign" disabled={doing.busy} claimants={claimants} onLoadClaimants={onLoadClaimants} onAction={send} /> : null}
                {card?.holder?.mine === true && !readOnly ? <WordButton icon="hand" label="Give back your claim" word="Give back" disabled={doing.busy} onClick={() => send({ action: 'slice.unclaim', ids })} data={{ 'data-tynn-step': 'unclaim' }} /> : null}
                {steps.map(one)}
                {canDelete ? <WordButton icon="trash-2" label="Delete this proposed Slice" word="Delete" tone="danger" disabled={doing.busy} onClick={() => onDelete(!deleting)} data={{ 'data-tynn-slice-delete': '' }} /> : null}
            </div>
            {asking ? <StepForm step={asking} detail={detail} send={send} doing={doing} /> : null}
            {deleting && canDelete ? <DeleteConfirm detail={detail} send={send} doing={doing} onClose={() => onDelete(false)} /> : null}
            <Ended op={op} of={(x) => x.startsWith('slice.') && !['slice.accept', 'slice.reject', 'slice.edit', 'slice.move'].includes(x)} />
        </section>
    );
}

function EvidenceList({ detail }: { detail: BoardDetail }) {
    const rows = evidenceRows(detail.runs, detail.evidence);
    return (
        <Section icon="file-check" title="Evidence" count={rows.length}>
            {rows.length === 0 ? <p className={quiet}>No evidence recorded.</p> : (
                <ul className="flex flex-col gap-1">
                    {rows.map((e) => (
                        <li key={e.id} data-tynn-evidence={e.id} data-outcome={e.outcome ?? ''} className={rowClass}>
                            <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-[var(--fg-1)]">{inWords(e.kind)}</span>
                                <Outcome outcome={e.outcome} />
                                {e.gate ? <span className="min-w-0 break-all font-mono text-[11px] text-[var(--fg-2)]">{e.gate}</span> : null}
                                {e.commit ? <Commit sha={e.commit} label="Commit" /> : null}
                                {e.source && e.source !== 'run' ? <span title={e.source === 'attested' ? 'Attested by an app' : 'Asserted by its actor'} className="inline-flex items-center gap-1 text-[11px] text-[var(--fg-3)]"><Icon name={e.source === 'attested' ? 'shield-check' : 'message-square'} size="xs" />{inWords(e.source)}</span> : null}
                                <When at={e.at} />
                            </div>
                            {e.contains ? <p className="flex items-start gap-1 text-[11px] text-[var(--fg-2)]"><Icon name={e.contains.verified ? 'shield-check' : 'message-square'} size="xs" className="mt-0.5 shrink-0" />{e.contains.text}</p> : null}
                            {e.note ? <p className="break-words text-[var(--fg-2)]">“{e.note}”</p> : null}
                            <div className="flex flex-wrap items-center gap-2 text-[11px]"><Who name={e.by} agent={e.agent} />{e.url ? <Out url={e.url} word="Open" /> : null}</div>
                        </li>
                    ))}
                </ul>
            )}
        </Section>
    );
}

function Runs({ detail }: { detail: BoardDetail }) {
    return (
        <Section icon="repeat" title="Run attempts" count={detail.runs.length}>
            {detail.runs.length === 0 ? <p className={quiet}>Not run yet.</p> : (
                <ul className="flex flex-col gap-1">
                    {detail.runs.map((r) => (
                        <li key={r.id} data-tynn-run={r.id} className={rowClass}>
                            <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-[var(--fg-1)]">#{r.attempt}</span>
                                <Who name={r.by} agent={r.agent} />
                                <Outcome outcome={r.outcome} />
                                {r.cost !== undefined ? <span data-tynn-run-cost="" title="Cost" className="ml-auto text-[11px] text-[var(--fg-3)]">{r.cost}</span> : null}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[var(--fg-3)]">
                                {r.startedAt ? <span title="Started" className="inline-flex items-center gap-1"><Icon name="play" size="xs" />{when(r.startedAt)}</span> : null}
                                {r.endedAt ? <span title="Ended" className="inline-flex items-center gap-1"><Icon name="square" size="xs" />{when(r.endedAt)}</span> : null}
                                {r.head ? <Commit sha={r.head} label="Head" /> : null}
                                {r.pr ? <Out url={r.pr} word="PR" icon="git-pull-request" /> : null}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </Section>
    );
}

function History({ detail }: { detail: BoardDetail }) {
    return (
        <Section icon="history" title="History" count={detail.history.length}>
            {detail.history.length === 0 ? <p className={quiet}>No moves recorded.</p> : (
                <ol className="flex flex-col gap-1">
                    {detail.history.map((h) => {
                        const did = moveSaid(h.verb, h.to);
                        return (
                            <li key={h.id} data-tynn-history={h.id} className={rowClass}>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    {h.from !== null ? <StateBadge state={h.from} /> : <span className="text-[var(--fg-3)]">new</span>}
                                    <Icon name="arrow-right" size="xs" className="text-[var(--fg-3)]" />
                                    {h.to !== null ? <StateBadge state={h.to} /> : null}
                                    {did !== null ? <span className="text-[var(--fg-2)]">{did}</span> : null}
                                    <When at={h.at} />
                                </div>
                                {h.by !== null || h.reason !== null ? <div className="flex flex-wrap items-center gap-2"><Who name={h.by} agent={h.agent} />{h.reason !== null ? <span className="min-w-0 break-words italic text-[var(--fg-2)]">“{h.reason}”</span> : null}</div> : null}
                            </li>
                        );
                    })}
                </ol>
            )}
        </Section>
    );
}

function Listed({ icon, tone, label, of }: { icon: string; tone: string; label: string; of: readonly string[] }) {
    return of.length === 0 ? null : (
        <ul aria-label={label} className="flex flex-col gap-0.5">
            {of.map((line, i) => <li key={`${i}:${line}`} className="flex items-start gap-1 text-[var(--fg-2)]"><Icon name={icon} size="xs" className={`mt-0.5 shrink-0 ${tone}`} /><span className="min-w-0 break-words">{line}</span></li>)}
        </ul>
    );
}
function Handoffs({ of, url }: { of: readonly DetailHandoff[]; url: string | null }) {
    return (
        <Section icon="handshake" title="Handoffs" count={of.length} data={{ 'data-tynn-handoffs': '' }}>
            {of.length === 0 ? <p className={quiet}>No handoffs.</p> : (
                <ul className="flex flex-col gap-1">
                    {of.map((h) => (
                        <li key={h.id} data-tynn-handoff={h.id} className={rowClass}>
                            <div className="flex flex-wrap items-center gap-1.5">
                                <Who name={h.from} agent={h.fromAgent} /><Icon name="arrow-right" size="xs" className="text-[var(--fg-3)]" /><Who name={h.to} agent={h.toAgent} />
                                <Badge size="sm" variant="soft" color={h.status === 'acknowledged' ? 'green' : 'amber'}>{inWords(h.status)}</Badge>
                                <When at={h.at} />
                            </div>
                            {h.next !== null ? <p title="Next action" className="flex items-start gap-1 text-[var(--fg-1)]"><Icon name="circle-play" size="xs" className="mt-0.5 shrink-0" /><span className="min-w-0 break-words">{h.next}</span></p> : null}
                            <Listed icon="circle-check" tone="text-[var(--success,#22c55e)]" label="Verified facts" of={h.facts} />
                            <Listed icon="circle-help" tone="text-[var(--warning)]" label="Open questions" of={h.questions} />
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--fg-3)]">
                                {h.deadline !== null ? <span title="Deadline" className="inline-flex items-center gap-1"><Icon name="clock" size="xs" />{when(h.deadline) || h.deadline}</span> : null}
                                {h.budget !== null ? <span title="Remaining budget" className="inline-flex items-center gap-1"><Icon name="wallet" size="xs" />{h.budget}</span> : null}
                                {h.acknowledgedBy !== null ? <span title={`Acknowledged ${when(h.acknowledgedAt)}`} className="inline-flex items-center gap-1"><Icon name="check-check" size="xs" />{h.acknowledgedBy}</span> : null}
                                {h.mine && url !== null ? <Out url={url} word="Acknowledge on tynn.ai" data={{ 'data-tynn-on-web': 'acknowledge' }} /> : null}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </Section>
    );
}
function Corrections({ of, url, readOnly }: { of: readonly DetailCorrection[]; url: string | null; readOnly: boolean }) {
    return (
        <Section icon="flag" title="Corrections" count={of.length} data={{ 'data-tynn-corrections': '' }}>
            {of.length === 0 ? <p className={quiet}>No corrections.</p> : (
                <ul className="flex flex-col gap-1">
                    {of.map((c) => {
                        const look = correctionLook(c.status);
                        return (
                            <li key={c.id} data-tynn-correction={c.id} className={rowClass}>
                                <div className="flex flex-wrap items-center gap-1.5"><Badge size="sm" variant="soft" color={look.colour}>{look.label}</Badge><Who name={c.by} /><When at={c.at} /></div>
                                <p className="break-words text-[var(--fg-1)]">{c.claim}</p>
                                {c.decidedBy !== null || c.note !== null ? (
                                    <div className="flex flex-wrap items-center gap-2 text-[var(--fg-2)]">
                                        {c.decidedBy !== null ? <span title={`Decided ${when(c.decidedAt)}`} className="inline-flex items-center gap-1"><Icon name="gavel" size="xs" />{c.decidedBy}</span> : null}
                                        {c.note !== null ? <span className="min-w-0 break-words italic">“{c.note}”</span> : null}
                                    </div>
                                ) : null}
                                {c.mayDecide && url !== null ? <div><Out url={url} word="Decide on tynn.ai" data={{ 'data-tynn-on-web': 'decide' }} /></div> : null}
                            </li>
                        );
                    })}
                </ul>
            )}
            {!readOnly && url !== null ? <div><Out url={url} word="Report a correction on tynn.ai" icon="flag" data={{ 'data-tynn-on-web': 'correction' }} /></div> : null}
        </Section>
    );
}

/** Edit the Slice's own fields: its title, description and acceptance criteria (one per line). */
function EditForm({ detail, op, send, doing }: { detail: BoardDetail; op: BoardOp | null; send: Send; doing: Doing }) {
    const form = useFormHere('edit-slice', detail.id);
    const title = useKeptOver(form, 'title', detail.title), description = useKeptOver(form, 'description', detail.description), criteria = useKeptOver(form, 'criteria', detail.acceptanceCriteria.join('\n'));
    const mine = opFor(op, 'slice.edit');
    return (
        <form data-tynn-edit-form="" className="flex flex-col gap-1.5 rounded-md border border-[var(--border-1)] p-2"
            onSubmit={(e) => {
                e.preventDefault();
                if (doing.busy || title.value.trim() === '') return;
                send(sentFrom(form, { action: 'slice.edit', ids: { sliceId: detail.id }, body: { title: title.value.trim(), description: description.value.trim(), acceptance_criteria: lines(criteria.value) } }));
            }}>
            <input aria-label="Title" value={title.value} onChange={(e) => title.put(e.target.value)} className={inputClass} autoFocus />
            <NewerValue over={title} />
            <textarea aria-label="Description" rows={8} value={description.value} onChange={(e) => description.put(e.target.value)} className={inputClass} />
            <NewerValue over={description} />
            <textarea aria-label="Acceptance criteria" placeholder="One per line" rows={5} value={criteria.value} onChange={(e) => criteria.put(e.target.value)} className={inputClass} />
            <NewerValue over={criteria} />
            {mine?.phase === 'failed' ? <Refusal op={mine} /> : null}
            <div className="flex items-center justify-end gap-1">
                <WordButton icon="x" label="Cancel" word="Cancel" onClick={form.drop} disabled={doing.busy} data={{ 'data-tynn-cancel': '' }} />
                <SendButton icon="check" label="Save" busyLabel="Saving…" busy={doing.is('slice.edit', detail.id)} disabled={title.value.trim() === ''} />
            </div>
        </form>
    );
}

/** Move the Slice to another release (never the one it is in, never a shipped one). */
function MoveForm({ detail, op, releases, send, doing, onClose }: { detail: BoardDetail; op: BoardOp | null; releases: TynnSlicePanelProps['releases']; send: Send; doing: Doing; onClose: () => void }) {
    const [to, setTo] = useState('');
    const mine = opFor(op, 'slice.move');
    // Moved: its release at the head is the new one, and the form has nothing left to ask.
    const from = useRef(detail.releaseId);
    useEffect(() => { if (from.current !== detail.releaseId) onClose(); });
    return (
        <form data-tynn-move-form="" className="flex flex-col gap-1.5 rounded-md border border-[var(--border-1)] p-2"
            onSubmit={(e) => { e.preventDefault(); if (!doing.busy && to !== '') send({ action: 'slice.move', ids: { sliceId: detail.id }, body: { release_id: to } }); }}>
            <ReleaseSelect releases={releases} value={to} onChange={setTo} except={detail.releaseId} label="Move to release" data={{ 'data-tynn-move-release': '' }} />
            {mine?.phase === 'failed' ? <Refusal op={mine} /> : null}
            <div className="flex items-center justify-end gap-1">
                <WordButton icon="x" label="Cancel" word="Cancel" onClick={onClose} disabled={doing.busy} data={{ 'data-tynn-cancel': '' }} />
                <SendButton icon="arrow-right-left" label="Move" busyLabel="Moving…" busy={doing.is('slice.move', detail.id)} disabled={to === ''} />
            </div>
        </form>
    );
}

const TASK_STEP: Readonly<Record<string, { icon: string; word: string }>> = {
    start: { icon: 'play', word: 'Start' },
    submit: { icon: 'arrow-up-to-line', word: 'QA' },
    done: { icon: 'check', word: 'Done' },
    reopen: { icon: 'rotate-ccw', word: 'Reopen' },
    block: { icon: 'ban', word: 'Block' },
};

type Task = BoardDetail['tasks'][number];

/** One task: where it stands, its number and title, the steps its status offers, and an in-place edit of its title. */
function TaskRow({ task, op, send, doing, readOnly, pressed }: { task: Task; op: BoardOp | null; send: Send; doing: Doing; readOnly: boolean; pressed: boolean }) {
    const form = useFormHere('edit-task', task.id);
    const over = useKeptOver(form, 'title', task.title), { value: title, put: setTitle } = over;
    const [editing, setEditing] = useState(form.words['title'] !== undefined);
    const phase = opFor(op, 'task.edit')?.phase, busy = phase === 'running';
    // Saved: this row shows its new title, and another one being edited stays open.
    const sent = useRef(false);
    useEffect(() => { if (sent.current && phase === 'done') { sent.current = false; setEditing(false); } }, [phase]);
    const look = taskLook(task.status);
    return (
        <li data-tynn-task={task.id} data-status={task.status} className={rowClass}>
            {/* Its steps stand beside the title where there is room, else below it. */}
            <div className="flex flex-wrap items-start justify-start gap-x-2 gap-y-1">
            {editing && !readOnly ? (
                <form className="flex min-w-[min(100%,20rem)] flex-1 flex-wrap items-center gap-1" onSubmit={(e) => {
                    e.preventDefault();
                    if (busy || title.trim() === '' || title.trim() === task.title) return;
                    sent.current = true;
                    send(sentFrom(form, { action: 'task.edit', ids: { taskId: task.id }, body: { title: title.trim() } }));
                }}>
                    <input aria-label="Task title" value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} autoFocus />
                    <SendButton icon="check" label="Save" busyLabel="Saving…" busy={busy} disabled={title.trim() === ''} />
                    <WordButton icon="x" label="Cancel" onClick={() => { setEditing(false); form.drop(); }} data={{ 'data-tynn-cancel': '' }} />
                    <NewerValue over={over} />
                </form>
            ) : (
                <div className="flex min-w-[min(100%,20rem)] flex-1 items-start gap-1.5">
                    <span title={look.label} className={`mt-0.5 inline-flex shrink-0 ${look.tone}`}><Icon name={look.icon} size="xs" /></span>
                    {task.number ? <span className="mt-px shrink-0 font-mono text-[11px] text-[var(--fg-3)]">{task.number}</span> : null}
                    <span className="min-w-0 flex-1 break-words text-[var(--fg-1)]">{task.title}</span>
                    <span className="mt-px shrink-0 text-[11px] text-[var(--fg-3)]">{look.label}</span>
                    {!readOnly ? <WordButton icon="pencil" label={`Edit task ${task.title}`} onClick={() => setEditing(true)} data={{ 'data-tynn-task-edit': '' }} /> : null}
                </div>
            )}
            {!readOnly && taskSteps(task.status).length > 0 ? (
                <div className="flex flex-wrap items-center gap-1">
                    {taskSteps(task.status).map((verb) => {
                        const step = TASK_STEP[verb] ?? { icon: 'arrow-right', word: inWords(verb) };
                        return <WordButton key={verb} icon={doing.is(`task.${verb}`, task.id) ? 'loader' : step.icon} label={`${step.word}: ${task.title}`} word={step.word} disabled={doing.busy} onClick={() => send({ action: `task.${verb}`, ids: { taskId: task.id } })} data={{ 'data-tynn-task-verb': verb }} />;
                    })}
                </div>
            ) : null}
            </div>
            {pressed ? <Ended op={op} of={(x) => x.startsWith('task.') && x !== 'task.create'} /> : null}
        </li>
    );
}

/** The Slice's tasks, each steppable and editable, how many are done, and Add task (a title and a description, on this Slice). */
function Tasks({ detail, op, send, doing, readOnly, on }: { detail: BoardDetail; op: BoardOp | null; send: Send; doing: Doing; readOnly: boolean; on: string | null }) {
    const form = useFormHere('add-task', detail.id);
    const [adding, setAdding] = form.field('open', false), [title, setTitle] = form.field('title', ''), [description, setDescription] = form.field('description', '');
    const mine = opFor(op, 'task.create');
    const all = detail.tasks.length, done = tasksDone(detail.tasks);
    return (
        <Section icon="list-todo" title="Tasks" count={all}>
            {all === 0 ? <p className={quiet}>No tasks: this Slice has no plan yet.</p> : (
                <>
                    <div data-tynn-tasks-done={`${done}/${all}`} title={`${done} of ${all} tasks done`} className="flex items-center gap-2">
                        <span aria-hidden="true" className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-2)]"><span className="block h-full bg-[var(--success,#22c55e)]" style={{ width: `${Math.round((done / all) * 100)}%` }} /></span>
                        <span className="shrink-0 font-mono text-[11px] text-[var(--fg-3)]">{done}/{all}</span>
                    </div>
                    <ul className="flex flex-col gap-1">{detail.tasks.map((t) => <TaskRow key={t.id} task={t} op={op} send={send} doing={doing} readOnly={readOnly} pressed={on === t.id} />)}</ul>
                </>
            )}
            {readOnly ? null : adding ? (
                <form data-tynn-task-form="" className="flex flex-col gap-1.5 rounded-md border border-[var(--border-1)] p-2"
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (doing.busy || title.trim() === '' || description.trim() === '') return;
                        send(sentFrom(form, { action: 'task.create', ids: {}, body: { slice_id: detail.id, title: title.trim(), description: description.trim() } }));
                    }}>
                    <input aria-label="Title" placeholder="Task title" value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} autoFocus />
                    <textarea aria-label="Description" placeholder="What done looks like" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
                    {mine?.phase === 'failed' ? (mine.refusal ? <Refusal op={mine} /> : <WriteLine op={mine} />) : null}
                    <div className="flex items-center justify-end gap-1">
                        <WordButton icon="x" label="Cancel" word="Cancel" onClick={form.drop} disabled={doing.busy} data={{ 'data-tynn-cancel': '' }} />
                        <SendButton icon="plus" label="Add task" busyLabel="Adding…" busy={mine?.phase === 'running'} disabled={title.trim() === '' || description.trim() === ''} />
                    </div>
                </form>
            ) : (
                <div><WordButton icon="plus" label="Add a task to this Slice" word="Add task" onClick={() => setAdding(true)} data={{ 'data-tynn-task-new': '' }} /></div>
            )}
        </Section>
    );
}

/**
 * Deleting a proposed Slice (the contract's delete-proposed): asked once, in place. Tynn puts it in the Archive, where it
 * can be restored (Tynn #1149), and the words say so. It deletes only a proposed Slice with no history; anything else comes back as its refusal, naming cancel or abandon.
 */
function DeleteConfirm({ detail, send, doing, onClose }: { detail: BoardDetail; send: Send; doing: Doing; onClose: () => void }) {
    return (
        <div data-tynn-delete-confirm="" role="alertdialog" aria-label="Delete this proposed Slice"
            className="flex flex-col gap-2 rounded-md border border-[color-mix(in_srgb,var(--danger,#ef4444)_45%,transparent)] bg-[color-mix(in_srgb,var(--danger,#ef4444)_8%,transparent)] p-2 text-[12px] text-[var(--fg-1)]">
            <p>Delete <span className="font-medium">{detail.title}</span>? It goes to the Archive on tynn.ai, where it can be restored. A Slice with history can&apos;t be deleted; cancel it instead.</p>
            <div className="flex items-center gap-1.5">
                <WordButton icon={doing.is('slice.delete', detail.id) ? 'loader' : 'trash-2'} label="Yes, delete this Slice" word="Delete" tone="danger" disabled={doing.busy}
                    onClick={() => send({ action: 'slice.delete', ids: { sliceId: detail.id } })} data={{ 'data-tynn-delete-yes': '' }} />
                <WordButton icon="x" label="Keep this Slice" word="Keep" onClick={onClose} disabled={doing.busy} data={{ 'data-tynn-cancel': '' }} />
            </div>
        </div>
    );
}

/** What it came from: its Spike group's question and the issue it was proposed from, each opening in this tab. */
function CameFrom({ detail }: { detail: BoardDetail }) {
    const open = useTynnOpen();
    const { spikeGroup: group = null, sourceIssue: issue = null, mergedCommit = null } = detail;
    if (group === null && issue === null && mergedCommit === null) return null;
    const line = 'flex min-w-0 items-center gap-1.5 text-[12px]', here = `Slice ${detail.number ?? ''}`.trim();
    const link = (words: string, go: (() => void) | null, data: Record<string, string>) => (go === null
        ? <span className="min-w-0 break-words text-[var(--fg-1)]" {...data}>{words}</span>
        : <Button type="button" variant="ghost" size="xs" onClick={go} labelClassName="min-w-0 whitespace-normal break-words text-left" className="h-auto min-w-0 justify-start p-0 text-[12px] font-medium text-[var(--accent)] hover:underline" {...data}>{words}</Button>);
    return (
        <div className="flex flex-col gap-1">
            {mergedCommit !== null ? <div data-tynn-merged="" className={line}><Commit sha={mergedCommit} label="Merged commit" /></div> : null}
            {group !== null ? (
                <div className={line}><Icon name="flask-conical" size="xs" className="shrink-0 text-[var(--accent)]" />{link(group.question, open?.spikes ? () => open.spikes?.(group.number, here) : null, { 'data-tynn-spike-group': String(group.number) })}
                    {group.overdue ? <Badge size="sm" color="red" variant="soft" title="The time-box has ended">Overdue</Badge> : null}</div>
            ) : null}
            {issue !== null ? (
                <div className={line}><Icon name="inbox" size="xs" className="shrink-0 text-[var(--fg-3)]" />{link(`Issue ${issue.number}: ${issue.title}`, open?.issue && issue.id !== null ? () => open.issue?.(issue.id!, issue.number, issue.title, here) : null, { 'data-tynn-source-issue': issue.number })}</div>
            ) : null}
        </div>
    );
}

/** Its release by name, from the project's list; by its number from the board's card while that is being read. */
function ReleaseName({ detail, releases, card }: Pick<TynnSlicePanelProps, 'detail' | 'releases' | 'card'>) {
    const named = Array.isArray(releases) ? releases.find((r) => r.id === detail.releaseId) : undefined;
    const words = named ? [named.number, named.title].filter(Boolean).join(' · ') : card?.release?.number ?? '';
    const kind = named?.kind ?? card?.release?.kind;
    return words === '' ? null : (
        <span data-tynn-detail-release={detail.releaseId ?? ''} title={`Release ${words}`} className="inline-flex min-w-0 items-center gap-1 text-[12px] text-[var(--fg-2)]">
            {kind ? <ReleaseKindMark release={{ kind, colour: card?.release?.colour ?? null }} /> : <Icon name="tag" size="xs" />}<span className="min-w-0 truncate">{words}</span>
        </span>
    );
}

/** The head of a Slice's page: Back is always at the same place, first and in view. */
export function SliceHead({ backTo, onBack, children }: { backTo: string; onBack: () => void; children?: ReactNode }) {
    return (
        <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border-1)] px-3 py-2">
            <WordButton icon="arrow-left" label={`Back to ${backTo}`} word={backTo} onClick={onBack} data={{ 'data-tynn-detail-close': '' }} />
            {children}
        </header>
    );
}

export function TynnSlicePanel({ detail, op = null, releases, onLoadReleases, onAction, onClose, readOnly: boardReadOnly = false, backTo = 'Board', card = null, claims = null, claimants, onLoadClaimants, live }: TynnSlicePanelProps) {
    // A person who may only read sees no button here that changes something, and no form for one (Tynn #1816).
    const readOnly = boardReadOnly || detail.readOnly;
    const edit = useFormHere('edit-slice', detail.id);
    const [editing, setEditing] = edit.field('open', false);
    const [asking, setAsking] = useState<'move' | 'delete' | null>(null);
    const current = op ?? null;
    /** What was pressed last: the button that is at work, and the task a refusal belongs to. */
    const [pressed, setPressed] = useState<{ readonly action: string; readonly id: string } | null>(null);
    const send: Send = (input) => { setPressed({ action: input.action, id: input.ids.taskId ?? input.ids.sliceId ?? '' }); onAction(input); };
    const busy = current?.phase === 'running';
    const doing: Doing = { busy, is: (action, id) => busy && current?.action === action && (pressed === null || pressed.id === id || pressed.action !== action) };
    // Tynn refused the delete (the Slice has history): the confirm closes and its refusal stands in its place. Delete is
    // not offered again on this Slice, since it would only be refused again; its other actions (Cancel among them) stay.
    // It holds while this Slice's panel is open (the panel is keyed by the Slice), not only while the refusal is the last op.
    const [deleteRefusedOnce, setDeleteRefusedOnce] = useState(false);
    const refusedDelete = current?.phase === 'failed' && current.action === 'slice.delete' && current.refusal !== undefined;
    const canDelete = detail.state === 'proposed' && !deleteRefusedOnce && !refusedDelete;
    useEffect(() => {
        if (!refusedDelete) return;
        setDeleteRefusedOnce(true);
        setAsking((a) => (a === 'delete' ? null : a));
    }, [refusedDelete]);
    const url = detail.url ?? webUrl(card?.url ?? null);
    const showEdit = editing && !readOnly;
    return (
        <article data-tynn-detail={detail.id} tabIndex={-1} aria-label={`Slice ${detail.number ?? ''} ${detail.title}`} className="absolute inset-0 flex flex-col bg-[var(--bg-1)] outline-none">
            <SliceHead backTo={backTo} onBack={onClose}>
                <StateBadge state={detail.state} label={detail.stateLabel} data={{ 'data-tynn-detail-state': detail.state }} />
                {detail.spike === true ? <Badge size="sm" color="violet" variant="soft"><Icon name="flask-conical" size="xs" /> Spike</Badge> : null}
                <ReleaseName detail={detail} releases={releases} card={card} />
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                    {current?.phase === 'done' ? <Flash key={current.action} note={(WRITE_WORDS[current.action] ?? { done: 'Done' }).done} attrs={{ 'data-tynn-write': 'done' }} /> : null}
                    {readOnly ? <span data-tynn-slice-read-only="" title="You can read this Slice but not change it" className="inline-flex items-center gap-1 whitespace-nowrap text-[12px] text-[var(--fg-3)]"><Icon name="eye" size="xs" /> Read only</span> : null}
                    <LiveMark live={live} />
                    {url !== null ? <Button variant="ghost" size="xs" icon="external-link" href={url} target="_blank" rel="noreferrer" aria-label="Open on tynn.ai" title="Open on tynn.ai" data-tynn-on-web="slice" className="text-[var(--fg-3)] hover:text-[var(--fg-1)]" /> : null}
                </span>
            </SliceHead>
            <div data-tynn-detail-body="" className="@container min-h-0 flex-1 overflow-y-auto p-4">
                <div className="mb-4 flex flex-col gap-2">
                    <h2 className="flex items-baseline gap-2 text-[18px] font-semibold leading-snug text-[var(--fg-1)]">
                        {detail.number !== null ? <span className="shrink-0 font-mono text-[13px] font-normal text-[var(--fg-3)]">{detail.number}</span> : null}
                        <span className="min-w-0 break-words">{detail.title}</span>
                    </h2>
                    {!readOnly ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                            <WordButton icon="pencil" label="Edit this Slice" word="Edit" onClick={() => setEditing(!editing)} data={{ 'data-tynn-slice-edit': '', 'aria-expanded': String(editing) }} />
                            <WordButton icon="arrow-right-left" label="Move to another release" word="Move" onClick={() => { setAsking(asking === 'move' ? null : 'move'); onLoadReleases?.(); }} data={{ 'data-tynn-slice-move': '', 'aria-expanded': String(asking === 'move') }} />
                        </div>
                    ) : null}
                    {asking === 'move' && !readOnly ? <MoveForm detail={detail} op={current} releases={releases} send={send} doing={doing} onClose={() => setAsking(null)} /> : null}
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 @min-[56rem]:grid-cols-[minmax(0,1fr)_minmax(340px,440px)]">
                    <div className="flex min-w-0 flex-col gap-5">
                        {showEdit ? <EditForm detail={detail} op={current} send={send} doing={doing} /> : (
                            <>
                                <Section icon="route" title="The journey" data={{ 'data-tynn-journey': '' }}>
                                    {detail.description.trim() === '' ? <p className={quiet}>No description.</p>
                                        : <ContentRenderer value={detail.description} format="markdown" clipboardWriter={genieClipboardWriter} lineSpacing={1.5} className="min-w-0 break-words text-[13px] text-[var(--fg-1)]" />}
                                </Section>
                                {detail.acceptanceCriteria.length > 0 ? (
                                    <Section icon="list-checks" title="Acceptance" count={detail.acceptanceCriteria.length} data={{ 'data-tynn-criteria': '' }}>
                                        <ul className="flex flex-col gap-1">
                                            {detail.acceptanceCriteria.map((c, i) => <li key={`${i}:${c}`} className="flex items-start gap-1.5 text-[13px] text-[var(--fg-1)]"><Icon name="check" size="xs" className="mt-1 shrink-0 text-[var(--fg-3)]" /><span className="min-w-0 break-words">{c}</span></li>)}
                                        </ul>
                                    </Section>
                                ) : null}
                            </>
                        )}
                        <Tasks detail={detail} op={current} send={send} doing={doing} readOnly={readOnly} on={pressed?.id ?? null} />
                    </div>
                    <aside aria-label="Where this Slice stands" className="flex min-w-0 flex-col gap-5">
                        <CameFrom detail={detail} />
                        {detail.acceptance.open ? <Review detail={detail} op={current} send={send} doing={doing} readOnly={readOnly} /> : null}
                        <Steps detail={detail} op={current} send={send} doing={doing} readOnly={readOnly} card={card} claims={claims} claimants={claimants} onLoadClaimants={onLoadClaimants} canDelete={canDelete && !readOnly} deleting={asking === 'delete'} onDelete={(open) => setAsking(open ? 'delete' : null)} />
                        <History detail={detail} />
                        <Runs detail={detail} />
                        <EvidenceList detail={detail} />
                        {detail.handoffs !== undefined ? <Handoffs of={detail.handoffs} url={url} /> : null}
                        {detail.corrections !== undefined ? <Corrections of={detail.corrections} url={url} readOnly={readOnly} /> : null}
                    </aside>
                </div>
            </div>
        </article>
    );
}
