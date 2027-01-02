import { SliceLink } from './TynnOpen.js';
import { useState } from 'react';
import { Badge, Button, Icon } from '@particle-academy/react-fancy';
import type { BoardRefusal, SliceRefusalDetail } from '../../core/tynn-board.js';
import type { TynnPageState } from '../../core/tynn-pages.js';
import { canDecide, decideBlockers, type Spike, type SpikeGroupDetail, type SpikeGroupRow, type SpikesView } from '../../core/tynn-spikes.js';
import { momentDay } from '../day.js';
import { sentFrom, useFormHere, useSavedOnce } from '../kept-forms.js';
import { useOnlyLook } from '../only-look.js';
import { inputClass, SendButton, WordButton } from './TynnBoardForms.js';

/**
 * THE TYNN TAB'S SPIKES (PM GC-3, Tynn #936; workspace-ux 0.15.0 surface `spikes`) — tynn.ai's Spike page: the groups,
 * newest first; one group with its question, success boundary, baseline and time-box, and its Spikes side by side with
 * their measured results; decide when the group can be decided; and, once decided by a person, the draft memo waiting for
 * its signer on tynn.ai, with a direct link there. Signing is tynn.ai's alone: there is no sign button here.
 */
export type SpikeDecideOp = { phase: 'running' } | { phase: 'refused'; refusal: BoardRefusal };
export interface TynnSpikesPanelProps {
    state: TynnPageState<SpikesView>;
    onGroup: (number: number) => void;
    onDecide: (body: Record<string, unknown>) => void;
    decide: SpikeDecideOp | null;
}


function GroupRow({ g, chosen, onGroup }: { g: SpikeGroupRow; chosen: boolean; onGroup: (n: number) => void }) {
    return (
        <Button variant="ghost" size="sm" type="button"
            data-spike-group-row={String(g.number)} data-spike-group-state={g.state} aria-pressed={chosen ? 'true' : 'false'}
            onClick={() => onGroup(g.number)}
            labelClassName="flex w-full min-w-0 flex-col items-start gap-0.5 text-left"
            className={`h-auto w-full rounded-md border px-2 py-1.5 ${chosen ? 'border-[var(--accent)] bg-[var(--bg-2)]' : 'border-[var(--border-1)] hover:bg-[var(--bg-2)]'}`}
        >
            <span className="flex w-full items-center gap-1.5">
                <span className="font-mono text-[10px] text-[var(--fg-3)]">{`#${g.number}`}</span>
                <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--fg-1)]">{g.question}</span>
            </span>
            <span className="flex w-full flex-wrap items-center gap-1.5 text-[10px] text-[var(--fg-3)]">
                <span className="rounded-full bg-[var(--bg-2)] px-1.5 py-0.5 text-[var(--fg-2)]">{g.state}</span>
                <span data-spike-group-count="">{`${g.spikeCount} Spike${g.spikeCount === 1 ? '' : 's'} · ${g.awaitingReview} awaiting review`}</span>
                {g.overdue ? <span data-spike-group-overdue="" className="text-[var(--warning)]">overdue</span> : null}
            </span>
        </Button>
    );
}

function SpikeCard({ s }: { s: Spike }) {
    return (
        <div data-spike={String(s.number)} data-spike-state={s.state} className={`flex min-w-[200px] flex-1 flex-col gap-1.5 rounded-lg border p-2.5 ${s.winner ? 'border-[var(--success,#22c55e)]' : 'border-[var(--border-1)]'}`}>
            <div className="flex items-center gap-1.5">
                <span className="min-w-0 flex-1 text-[13px] font-medium"><SliceLink id={s.id} number={`#${s.number}`} title={s.title} /></span>
                {s.winner ? <span data-spike-winner="" role="img" aria-label="Winner" title="Winner" className="text-[var(--success,#22c55e)]"><Icon name="trophy" size="xs" /></span> : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
                <Badge size="sm" color="slate" variant="soft">{s.stateLabel}</Badge>
                {s.overdue ? <span data-spike-overdue="" className="text-[10px] text-[var(--warning)]">overdue</span> : null}
            </div>
            {s.results.length === 0 ? <p className="text-[11px] text-[var(--fg-3)]">No measured results yet.</p> : (
                <ul className="flex flex-col gap-1">
                    {s.results.map((r) => (
                        <li key={r.id} data-spike-result="" className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--fg-2)]">
                            <span className="min-w-0 flex-1">{r.note}</span>
                            {r.url ? <Button data-spike-result-link="" variant="ghost" size="sm" href={r.url} target="_blank" rel="noreferrer" icon="external-link" className="text-[var(--fg-3)] hover:text-[var(--fg-1)]">Open</Button> : null}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

/** "Open in Tynn to sign": the signer signs on tynn.ai's Spike page; nothing when Tynn sends no page. */
function SignLink({ url }: { url: string | null }) {
    return url ? <Button data-spike-sign-link="" variant="default" size="sm" href={url} target="_blank" rel="noreferrer" icon="external-link">Open in Tynn to sign</Button> : null;
}

function Refused({ refusal }: { refusal: BoardRefusal }) {
    const detail: SliceRefusalDetail = refusal.state === 'mismatch' ? {} : refusal;
    return (
        <div data-spike-decide-refused="" role="alert" className="flex flex-col gap-1 rounded bg-[var(--warning)]/10 px-2 py-1.5 text-[12px] text-[var(--warning)]">
            <span>{refusal.reason}</span>
            {detail.rule ? <span data-spike-decide-refused-rule="" className="text-[11px]">{`Rule: ${detail.rule.scope} · ${detail.rule.key}`}</span> : null}
            {detail.missing && detail.missing.length > 0 ? <span className="text-[11px]">{`Missing: ${detail.missing.join(', ')}`}</span> : null}
            {detail.fix ? <span className="text-[11px]">{`Who can fix it: ${detail.fix.who}`}</span> : null}
        </div>
    );
}

/** Decide: the decision, the winner or none, a measured result per Spike, and the follow-on Slice or why there is none. */
function DecideForm({ g, busy, onDecide, onClose }: { g: SpikeGroupDetail; busy: boolean; onDecide: (body: Record<string, unknown>) => void; onClose: () => void }) {
    const form = useFormHere('decide-spikes', String(g.number));
    const [decision, setDecision] = form.field('decision', ''), [winner, setWinner] = form.field('winner', '');
    const [measured, setMeasured] = form.field<Record<string, { metric: string; value: string; conditions: string }>>('measured', {});
    const [followTitle, setFollowTitle] = form.field('followTitle', ''), [followDescription, setFollowDescription] = form.field('followDescription', '');
    const [noFollowReason, setNoFollowReason] = form.field('noFollowReason', '');
    const row = (n: string) => measured[n] ?? { metric: '', value: '', conditions: '' };
    const setRow = (n: string, k: 'metric' | 'value' | 'conditions', v: string) => setMeasured((m) => ({ ...m, [n]: { ...row(n), [k]: v } }));
    const filled = g.spikes.map((s) => ({ slice: String(s.number), ...row(String(s.number)) })).filter((r) => r.metric.trim() !== '' || r.value.trim() !== '' || r.conditions.trim() !== '');
    const ready = decision.trim() !== '' && winner !== '' && filled.length > 0 && filled.every((r) => r.metric.trim() !== '' && r.value.trim() !== '')
        && (followTitle.trim() !== '' || noFollowReason.trim() !== '');
    return (
        <form data-spike-decide-form="" onSubmit={(e) => {
            e.preventDefault();
            if (!ready || busy) return;
            onDecide(sentFrom(form, { winner, decision, measured_results: filled, follow_on: { title: followTitle, description: followDescription }, no_follow_on_reason: noFollowReason, expected_revision: g.revision }));
        }} className="flex flex-col gap-2 rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] p-2.5">
            <label className="flex flex-col gap-1 text-[11px] text-[var(--fg-3)]">Decision
                <textarea data-spike-decision="" rows={3} value={decision} onChange={(e) => setDecision(e.target.value)} className={inputClass} />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[var(--fg-3)]">Winner
                <select data-spike-winner-select="" value={winner} onChange={(e) => setWinner(e.target.value)} className={inputClass}>
                    <option value="">Pick the winner…</option>
                    {g.spikes.map((s) => <option key={s.id} value={String(s.number)}>{`#${s.number} ${s.title}`}</option>)}
                    <option value="none">None of them</option>
                </select>
            </label>
            <fieldset className="flex flex-col gap-1">
                <legend className="text-[11px] text-[var(--fg-3)]">Measured results</legend>
                {g.spikes.map((s) => (
                    <div key={s.id} data-spike-measured={String(s.number)} className="grid grid-cols-[48px_1fr_1fr_1fr] items-center gap-1">
                        <span className="font-mono text-[10px] text-[var(--fg-3)]">{`#${s.number}`}</span>
                        <input data-measured-metric="" aria-label={`Spike #${s.number} metric`} placeholder="Metric" value={row(String(s.number)).metric} onChange={(e) => setRow(String(s.number), 'metric', e.target.value)} className={inputClass} />
                        <input data-measured-value="" aria-label={`Spike #${s.number} value`} placeholder="Value" value={row(String(s.number)).value} onChange={(e) => setRow(String(s.number), 'value', e.target.value)} className={inputClass} />
                        <input data-measured-conditions="" aria-label={`Spike #${s.number} conditions`} placeholder="Conditions" value={row(String(s.number)).conditions} onChange={(e) => setRow(String(s.number), 'conditions', e.target.value)} className={inputClass} />
                    </div>
                ))}
            </fieldset>
            <label className="flex flex-col gap-1 text-[11px] text-[var(--fg-3)]">Follow-on Slice
                <input data-spike-follow-title="" placeholder="Title" value={followTitle} onChange={(e) => setFollowTitle(e.target.value)} className={inputClass} />
                <textarea data-spike-follow-description="" rows={2} placeholder="Description" value={followDescription} onChange={(e) => setFollowDescription(e.target.value)} className={inputClass} />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[var(--fg-3)]">Or why there is no follow-on
                <input data-spike-no-follow-reason="" value={noFollowReason} onChange={(e) => setNoFollowReason(e.target.value)} className={inputClass} />
            </label>
            <p className="text-[11px] text-[var(--fg-3)]">{`Deciding drafts the memo; ${g.signoff.label ?? 'its signer'} signs it on tynn.ai.`}</p>
            <div className="flex items-center justify-end gap-1">
                <WordButton icon="x" label="Cancel" word="Cancel" onClick={() => { form.drop(); onClose(); }} disabled={busy} data={{ 'data-spike-decide-cancel': '' }} />
                <SendButton icon="check-check" label="Decide" busyLabel="Deciding…" busy={busy} disabled={!ready} />
            </div>
        </form>
    );
}

function GroupDetail({ g, decide, onDecide }: { g: SpikeGroupDetail; decide: SpikeDecideOp | null; onDecide: (body: Record<string, unknown>) => void }) {
    const [deciding, setDeciding] = useState(false);
    useSavedOnce(decide, undefined, () => setDeciding(false));
    const blockers = decideBlockers(g);
    const looking = useOnlyLook() !== null;
    const winner = g.spikes.find((s) => s.winner) ?? null;
    return (
        <section data-spike-group={String(g.number)} className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex flex-col gap-1">
                <h2 data-spike-question="" className="text-[15px] font-semibold text-[var(--fg-1)]"><span className="font-mono text-[12px] text-[var(--fg-3)]">{`#${g.number} `}</span>{g.question}</h2>
                <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 text-[12px]">
                    {g.successBoundary ? <><dt className="text-[var(--fg-3)]">Success boundary</dt><dd data-spike-boundary="" className="text-[var(--fg-1)]">{g.successBoundary}</dd></> : null}
                    {g.baseline ? <><dt className="text-[var(--fg-3)]">Baseline</dt><dd data-spike-baseline="" className="text-[var(--fg-1)]">{g.baseline}</dd></> : null}
                    {g.timeboxEndsAt ? <><dt className="text-[var(--fg-3)]">Time-box</dt><dd data-spike-timebox="" {...(g.overdue ? { 'data-spike-overdue': '' } : {})} className={g.overdue ? 'text-[var(--warning)]' : 'text-[var(--fg-1)]'}>{`ends ${momentDay(g.timeboxEndsAt)}${g.overdue ? ' · overdue' : ''}`}</dd></> : null}
                </dl>
            </div>
            <div className="flex flex-wrap gap-2">{g.spikes.map((s) => <SpikeCard key={s.id} s={s} />)}</div>
            {g.hiddenSpikes > 0 ? <p data-spike-hidden="" className="text-[12px] text-[var(--fg-3)]">{`${g.hiddenSpikes} Spike${g.hiddenSpikes === 1 ? '' : 's'} in this group ${g.hiddenSpikes === 1 ? 'is' : 'are'} hidden from you, so you cannot decide it.`}</p> : null}

            {g.state === 'open' && blockers.length > 0 && g.hiddenSpikes === 0 ? (
                <div data-spike-decide-blocked="" className="text-[12px] text-[var(--fg-3)]">
                    <span>Not ready to decide: </span>{blockers.join('; ')}.
                </div>
            ) : null}
            {canDecide(g) && !looking ? (deciding
                ? <DecideForm g={g} busy={decide?.phase === 'running'} onDecide={onDecide} onClose={() => setDeciding(false)} />
                : <div><WordButton icon="check-check" label="Decide this Spike group" word="Decide" onClick={() => setDeciding(true)} data={{ 'data-spike-decide-open': '' }} /></div>) : null}
            {g.readOnly && g.state === 'open' ? <p><span data-spike-read-only="" title="You can read this Spike group but not decide it" className="inline-flex items-center gap-1 text-[12px] text-[var(--fg-3)]"><Icon name="eye" size="xs" /> Read only</span></p> : null}
            {decide?.phase === 'refused' ? <Refused refusal={decide.refusal} /> : null}

            {g.state === 'deciding' ? (
                <div className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-1)] p-2.5">
                    {g.memo?.decision ? <p data-spike-memo="" className="text-[12px] text-[var(--fg-1)]">{g.memo.decision}</p> : null}
                    <div className="flex flex-wrap items-center gap-2">
                        <p data-spike-awaiting-signature="" className="flex min-w-0 flex-1 items-center gap-1 text-[12px] text-[var(--fg-2)]">
                            <Icon name="hourglass" size="xs" />
                            {`Decided: awaiting ${g.signoff.label ?? 'the signer'}'s signature on tynn.ai.`}
                        </p>
                        <SignLink url={g.signoff.url} />
                    </div>
                </div>
            ) : null}
            {g.state === 'decided' ? (
                <div data-spike-decided="" className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-1)] p-2.5 text-[12px]">
                    <p className="flex items-center gap-1 text-[var(--fg-1)]"><Icon name="trophy" size="xs" />{winner ? `Winner: #${winner.number} ${winner.title}` : 'Winner: none'}</p>
                    {g.memo?.decision ? <p data-spike-memo="" className="text-[var(--fg-2)]">{g.memo.decision}</p> : null}
                    {g.followOn ? <p data-spike-follow-on="" className="text-[var(--fg-2)]">{`Follow-on: #${g.followOn.number} ${g.followOn.title}`}</p>
                        : g.memo?.noFollowOnReason ? <p data-spike-follow-on="" className="text-[var(--fg-2)]">{`No follow-on: ${g.memo.noFollowOnReason}`}</p> : null}
                </div>
            ) : null}
        </section>
    );
}

export function TynnSpikesPanel({ state, onGroup, onDecide, decide }: TynnSpikesPanelProps) {
    if (state.state !== 'ready') {
        const line = state.state === 'loading' ? <><Icon name="loader" size="xs" className="animate-spin" /> Reading Tynn…</> : state.state === 'not-linked' ? 'This workspace has no Tynn project.' : state.reason;
        return <p data-tynn-page-state={state.state} className="flex items-center gap-1.5 p-4 text-[12px] text-[var(--fg-3)]">{line}</p>;
    }
    const { view } = state;
    return (
        <div data-tynn-page="spikes" className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <div>
                <h1 className="text-[18px] font-semibold text-[var(--fg-1)]">Spikes</h1>
                <div className="text-[12px] text-[var(--fg-3)]">Time-boxed questions, answered by measuring.</div>
            </div>
            {view.groups.length === 0 ? (
                <div data-spikes-state="empty" className="rounded-lg border border-[var(--border-1)] px-6 py-12 text-center">
                    <Icon name="flask-conical" size="lg" />
                    <h3 className="mt-3 text-[15px] font-semibold text-[var(--fg-1)]">No Spike groups yet</h3>
                    <p className="mt-1 text-[13px] text-[var(--fg-3)]">A Spike group starts when an issue is spiked in triage, or an agent opens one.</p>
                </div>
            ) : (
                <div className="flex min-w-0 flex-1 gap-3">
                    <nav aria-label="Spike groups" className="flex w-[240px] shrink-0 flex-col gap-1.5">
                        {view.groups.map((g) => <GroupRow key={g.id} g={g} chosen={g.number === view.chosen} onGroup={onGroup} />)}
                    </nav>
                    {view.group ? <GroupDetail key={view.group.number} g={view.group} decide={decide} onDecide={onDecide} />
                        : view.groupRefused ? <p data-spike-group-refused="" role="alert" className="flex-1 rounded bg-[var(--warning)]/10 px-2 py-1 text-[12px] text-[var(--warning)]">{view.groupRefused}</p> : null}
                </div>
            )}
        </div>
    );
}
