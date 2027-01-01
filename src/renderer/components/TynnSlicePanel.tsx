import { Badge, Button, Icon } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { stepLook, taskSteps, type BoardActionInput, type BoardDetail, type BoardOp, type ReleaseOption } from '../../core/tynn-board.js';
import { NewerValue, sentFrom, useFormHere, useKeptOver } from '../kept-forms.js';
import { inputClass, opFor, ReleaseSelect, SendButton, WordButton, WriteLine } from './TynnBoardForms.js';

export type { ReleaseOption };

/**
 * PM GC-2 (Tynn #1064): THE SLICE EVIDENCE PANEL. A card's Slice, beside the board, with everything a review needs: Tynn's
 * acceptance checklist and what of it is still missing, the evidence recorded (gate runs, reviews, results), the run
 * attempts and the history. The person accepts or rejects HERE, never from a card's one-click button: Accept waits while
 * anything is missing and says so; Reject asks why and whether changes are requested. A review Tynn will not let this
 * person give says why instead of offering the buttons. A refusal names its rule, lists what is missing and says who can
 * fix it. The Slice is edited and moved to another release, and its tasks added, edited and stepped, from the same panel.
 */
export interface TynnSlicePanelProps {
    readonly detail: BoardDetail;
    /** The action in flight, or how the last one ended: its line, and a refusal's rule and missing list. */
    readonly op: BoardOp | null | undefined;
    /** The project's releases, for Move (null until asked for, 'loading' while read). */
    readonly releases: readonly ReleaseOption[] | 'loading' | null | undefined;
    readonly onLoadReleases?: (() => void) | undefined;
    readonly onAction: (input: BoardActionInput) => void;
    readonly onClose: () => void;
    /** The board this Slice is open on is one the person may only read. */
    readonly readOnly?: boolean | undefined;
}

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter((l) => l !== '');

function Section({ title, children, data = {} }: { title: string; children: ReactNode; data?: Record<string, string> }) {
    return (
        <section className="flex flex-col gap-1" {...data}>
            <h4 className="text-[11px] font-medium uppercase tracking-wide text-[var(--fg-3)]">{title}</h4>
            {children}
        </section>
    );
}

function when(at: string | null): string {
    if (at === null) return '';
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

const OUTCOME_COLOUR: Readonly<Record<string, 'green' | 'red' | 'amber' | 'slate'>> = {
    pass: 'green', approve: 'green', fail: 'red', rejected: 'red', changes_requested: 'amber',
};

/** The refusal of the last action, in full: Tynn's words, the rule, what is missing, who can fix it. */
function Refusal({ op }: { op: BoardOp }) {
    const r = op.refusal;
    return (
        <div data-tynn-refusal="" role="alert" className="flex flex-col gap-1 rounded-md border border-[color-mix(in_srgb,var(--warning)_45%,transparent)] bg-[var(--warning)]/10 p-2 text-[12px] text-[var(--fg-1)]">
            <p className="flex items-start gap-1.5"><Icon name="circle-alert" size="xs" className="mt-0.5 shrink-0 text-[var(--warning)]" /><span>{op.reason ?? 'Tynn refused it.'}</span></p>
            {r?.rule ? <p data-tynn-refusal-rule="" className="text-[11px] text-[var(--fg-3)]">Rule: <code>{r.rule.scope} · {r.rule.key}</code></p> : null}
            {r?.missing && r.missing.length > 0 ? (
                <ul data-tynn-refusal-missing="" className="flex flex-col gap-0.5 pl-4 text-[11px]">
                    {r.missing.map((m) => <li key={m} className="list-disc">{m}</li>)}
                </ul>
            ) : null}
            {r?.fix ? <p data-tynn-refusal-fix="" className="text-[11px] text-[var(--fg-3)]">Who can fix it: {r.fix.who}</p> : null}
        </div>
    );
}

/** The review: Tynn's checklist, what is missing, and Accept / Reject as the person — or why this person may not. */
function Review({ detail, op, onAction, readOnly }: { detail: BoardDetail; op: BoardOp | null; onAction: TynnSlicePanelProps['onAction']; readOnly: boolean }) {
    const [rejecting, setRejecting] = useState(false);
    const form = useFormHere('reject-slice', detail.id);
    const [reason, setReason] = form.field('reason', ''), [changes, setChanges] = form.field('changes', false);
    const a = detail.acceptance;
    const mine = opFor(op, 'slice.accept', 'slice.reject');
    const busy = mine?.phase === 'running';
    const revision = detail.revision !== null ? { expected_revision: detail.revision } : {};
    return (
        <Section title="Review" data={{ 'data-tynn-review': '' }}>
            <ul className="flex flex-col gap-0.5">
                {a.checklist.map((c) => (
                    <li key={c.key} data-tynn-check={c.key} data-met={String(c.met)} className="flex items-center gap-1.5 text-[12px] text-[var(--fg-1)]">
                        <Icon name={c.met ? 'circle-check' : 'circle'} size="xs" className={c.met ? 'text-[var(--success,#22c55e)]' : 'text-[var(--fg-4)]'} />
                        <span>{c.label}</span>
                    </li>
                ))}
            </ul>
            {a.missing.length > 0 ? (
                <p data-tynn-missing="" className="text-[11px] text-[var(--warning)]">Missing: {a.missing.join('; ')}</p>
            ) : null}
            {readOnly ? null : !a.canReview ? (
                <p data-tynn-review-problem="" className="rounded bg-[var(--bg-2)] px-2 py-1 text-[12px] text-[var(--fg-2)]">{a.reviewProblem ?? 'Tynn does not let you review this Slice.'}</p>
            ) : (
                <>
                    <div className="flex flex-wrap items-center gap-1">
                        <WordButton icon={stepLook('accept').icon} label="Accept this Slice" word="Accept" tone="accept" disabled={busy || a.missing.length > 0}
                            onClick={() => onAction({ action: 'slice.accept', ids: { sliceId: detail.id }, body: revision })} data={{ 'data-tynn-accept': '' }} />
                        <WordButton icon={stepLook('reject').icon} label="Reject this Slice" word="Reject" disabled={busy}
                            onClick={() => setRejecting(true)} data={{ 'data-tynn-reject': '' }} />
                    </div>
                    {a.missing.length > 0 ? <p data-tynn-accept-note="" className="text-[11px] text-[var(--fg-3)]">Accept waits until nothing is missing.</p> : null}
                    {rejecting ? (
                        <form data-tynn-reject-form="" className="flex flex-col gap-1.5 rounded-md border border-[var(--border-1)] p-2"
                            onSubmit={(e) => {
                                e.preventDefault();
                                if (busy || reason.trim() === '') return;
                                onAction(sentFrom(form, { action: 'slice.reject', ids: { sliceId: detail.id }, body: { reason: reason.trim(), changes_requested: changes, ...revision } }));
                            }}>
                            <textarea aria-label="Why it is rejected" placeholder="Why" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} autoFocus />
                            <label className="flex items-center gap-1.5 text-[12px] text-[var(--fg-2)]">
                                <input type="checkbox" checked={changes} onChange={(e) => setChanges(e.target.checked)} /> Changes requested (it goes back to running)
                            </label>
                            <div className="flex items-center justify-end gap-1">
                                <WordButton icon="x" label="Cancel" word="Cancel" onClick={() => { form.drop(); setRejecting(false); }} disabled={busy} data={{ 'data-tynn-cancel': '' }} />
                                <SendButton icon={stepLook('reject').icon} label="Reject" busyLabel="Rejecting…" busy={busy} disabled={reason.trim() === ''} />
                            </div>
                        </form>
                    ) : null}
                </>
            )}
            {mine ? <WriteLine op={mine} /> : null}
        </Section>
    );
}

function EvidenceList({ detail }: { detail: BoardDetail }) {
    if (detail.evidence.length === 0) return <Section title="Evidence"><p className="text-[12px] text-[var(--fg-4)]">Nothing recorded yet.</p></Section>;
    return (
        <Section title="Evidence">
            <ul className="flex flex-col gap-1">
                {detail.evidence.map((e) => (
                    <li key={e.id} data-tynn-evidence={e.id} data-outcome={e.outcome ?? ''} className="flex flex-col gap-0.5 rounded border border-[var(--border-1)] px-2 py-1 text-[12px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-[var(--fg-1)]">{e.kind.replace(/_/g, ' ')}</span>
                            {e.outcome ? <Badge size="sm" color={OUTCOME_COLOUR[e.outcome] ?? 'slate'} variant="soft">{e.outcome.replace(/_/g, ' ')}</Badge> : null}
                            {e.commit ? <code className="text-[11px] text-[var(--fg-3)]">{e.commit.slice(0, 9)}</code> : null}
                        </div>
                        {e.gate ? <span className="text-[11px] text-[var(--fg-2)]">{e.gate}</span> : null}
                        {e.note ? <span className="text-[11px] text-[var(--fg-2)]">{e.note}</span> : null}
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--fg-3)]">
                            {e.by ? <span>{e.by}</span> : null}
                            {e.at ? <span>{when(e.at)}</span> : null}
                            {e.url ? (
                                <Button variant="ghost" size="xs" href={e.url} target="_blank" rel="noreferrer" labelClassName="inline-flex items-center gap-1" className="ml-auto p-0 text-[11px] text-[var(--accent)]">
                                    <Icon name="external-link" size="xs" /> Open
                                </Button>
                            ) : null}
                        </div>
                    </li>
                ))}
            </ul>
        </Section>
    );
}

function Runs({ detail }: { detail: BoardDetail }) {
    if (detail.runs.length === 0) return null;
    return (
        <Section title={detail.runs.length === 1 ? '1 run attempt' : `${detail.runs.length} run attempts`}>
            <ul className="flex flex-col gap-0.5">
                {detail.runs.map((r) => (
                    <li key={r.id} data-tynn-run={r.id} className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--fg-2)]">
                        <span className="font-mono text-[11px] text-[var(--fg-3)]">#{r.attempt}</span>
                        {r.outcome ? <span>{r.outcome.replace(/_/g, ' ')}</span> : null}
                        {r.by ? <span className="text-[var(--fg-3)]">{r.by}</span> : null}
                        {r.pr ? (
                            <Button variant="ghost" size="xs" href={r.pr} target="_blank" rel="noreferrer" labelClassName="inline-flex items-center gap-1" className="p-0 text-[11px] text-[var(--accent)]">
                                <Icon name="git-pull-request" size="xs" /> PR
                            </Button>
                        ) : null}
                    </li>
                ))}
            </ul>
        </Section>
    );
}

function History({ detail }: { detail: BoardDetail }) {
    if (detail.history.length === 0) return null;
    return (
        <Section title="History">
            <ol className="flex flex-col gap-0.5">
                {detail.history.map((h) => (
                    <li key={h.id} data-tynn-history={h.id} className="text-[11px] text-[var(--fg-2)]">
                        <span className="font-medium text-[var(--fg-1)]">{h.verb}</span>
                        {h.from || h.to ? <span> · {h.from ?? '—'} → {h.to ?? '—'}</span> : null}
                        {h.by ? <span> · {h.by}</span> : null}
                        {h.at ? <span className="text-[var(--fg-3)]"> · {when(h.at)}</span> : null}
                        {h.reason ? <span className="block text-[var(--fg-3)]">{h.reason}</span> : null}
                    </li>
                ))}
            </ol>
        </Section>
    );
}

/** Edit the Slice's own fields: its title, description and acceptance criteria (one per line). */
function EditForm({ detail, op, onAction, onClose }: { detail: BoardDetail; op: BoardOp | null; onAction: TynnSlicePanelProps['onAction']; onClose: () => void }) {
    const form = useFormHere('edit-slice', detail.id);
    const title = useKeptOver(form, 'title', detail.title), description = useKeptOver(form, 'description', detail.description), criteria = useKeptOver(form, 'criteria', detail.acceptanceCriteria.join('\n'));
    const mine = opFor(op, 'slice.edit');
    const busy = mine?.phase === 'running';
    return (
        <form data-tynn-edit-form="" className="flex flex-col gap-1.5 rounded-md border border-[var(--border-1)] p-2"
            onSubmit={(e) => {
                e.preventDefault();
                if (busy || title.value.trim() === '') return;
                onAction(sentFrom(form, { action: 'slice.edit', ids: { sliceId: detail.id }, body: { title: title.value.trim(), description: description.value.trim(), acceptance_criteria: lines(criteria.value) } }));
            }}>
            <input aria-label="Title" value={title.value} onChange={(e) => title.put(e.target.value)} className={inputClass} autoFocus />
            <NewerValue over={title} />
            <textarea aria-label="Description" rows={3} value={description.value} onChange={(e) => description.put(e.target.value)} className={inputClass} />
            <NewerValue over={description} />
            <textarea aria-label="Acceptance criteria" placeholder="One per line" rows={3} value={criteria.value} onChange={(e) => criteria.put(e.target.value)} className={inputClass} />
            <NewerValue over={criteria} />
            {mine ? <WriteLine op={mine} /> : null}
            <div className="flex items-center justify-end gap-1">
                <WordButton icon="x" label="Cancel" word="Cancel" onClick={() => { form.drop(); onClose(); }} disabled={busy} data={{ 'data-tynn-cancel': '' }} />
                <SendButton icon="check" label="Save" busyLabel="Saving…" busy={busy} disabled={title.value.trim() === ''} />
            </div>
        </form>
    );
}

/** Move the Slice to another release (never the one it is in, never a shipped one). */
function MoveForm({ detail, op, releases, onAction, onClose }: { detail: BoardDetail; op: BoardOp | null; releases: TynnSlicePanelProps['releases']; onAction: TynnSlicePanelProps['onAction']; onClose: () => void }) {
    const [to, setTo] = useState('');
    const mine = opFor(op, 'slice.move');
    const busy = mine?.phase === 'running';
    return (
        <form data-tynn-move-form="" className="flex flex-col gap-1.5 rounded-md border border-[var(--border-1)] p-2"
            onSubmit={(e) => { e.preventDefault(); if (!busy && to !== '') onAction({ action: 'slice.move', ids: { sliceId: detail.id }, body: { release_id: to } }); }}>
            <ReleaseSelect releases={releases} value={to} onChange={setTo} except={detail.releaseId} label="Move to release" data={{ 'data-tynn-move-release': '' }} />
            {mine ? <WriteLine op={mine} /> : null}
            <div className="flex items-center justify-end gap-1">
                <WordButton icon="x" label="Cancel" word="Cancel" onClick={onClose} disabled={busy} data={{ 'data-tynn-cancel': '' }} />
                <SendButton icon="arrow-right-left" label="Move" busyLabel="Moving…" busy={busy} disabled={to === ''} />
            </div>
        </form>
    );
}

const TASK_LOOK: Readonly<Record<string, { icon: string; word: string }>> = {
    start: { icon: 'play', word: 'Start' },
    submit: { icon: 'arrow-up-to-line', word: 'QA' },
    done: { icon: 'check', word: 'Done' },
    reopen: { icon: 'rotate-ccw', word: 'Reopen' },
    block: { icon: 'ban', word: 'Block' },
};

type Task = BoardDetail['tasks'][number];

/** One task: its number, title and status, the steps its status offers, and an in-place edit of its title. */
function TaskRow({ task, op, onAction, readOnly }: { task: Task; op: BoardOp | null; onAction: TynnSlicePanelProps['onAction']; readOnly: boolean }) {
    const [editing, setEditing] = useState(false);
    const form = useFormHere('edit-task', task.id);
    const over = useKeptOver(form, 'title', task.title), { value: title, put: setTitle } = over;
    const phase = opFor(op, 'task.edit')?.phase, busy = phase === 'running';
    // Saved: this row shows its new title, and another one being edited stays open.
    const sent = useRef(false);
    useEffect(() => { if (sent.current && phase === 'done') { sent.current = false; setEditing(false); } }, [phase]);
    return (
        <li data-tynn-task={task.id} data-status={task.status} className="flex flex-col gap-1 rounded border border-[var(--border-1)] px-2 py-1 text-[12px]">
            {editing && !readOnly ? (
                <form className="flex flex-wrap items-center gap-1" onSubmit={(e) => {
                    e.preventDefault();
                    if (busy || title.trim() === '' || title.trim() === task.title) return;
                    sent.current = true;
                    onAction(sentFrom(form, { action: 'task.edit', ids: { taskId: task.id }, body: { title: title.trim() } }));
                }}>
                    <input aria-label="Task title" value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} autoFocus />
                    <SendButton icon="check" label="Save" busyLabel="Saving…" busy={busy} disabled={title.trim() === ''} />
                    <WordButton icon="x" label="Cancel" onClick={() => { setEditing(false); form.drop(); }} data={{ 'data-tynn-cancel': '' }} />
                    <NewerValue over={over} />
                </form>
            ) : (
                <div className="flex items-center gap-1.5">
                    {task.number ? <span className="font-mono text-[11px] text-[var(--fg-3)]">{task.number}</span> : null}
                    <span className="min-w-0 flex-1 text-[var(--fg-1)]">{task.title}</span>
                    <span className="text-[11px] text-[var(--fg-3)]">{task.status}</span>
                    {!readOnly ? <WordButton icon="pencil" label={`Edit task ${task.title}`} onClick={() => setEditing(true)} data={{ 'data-tynn-task-edit': '' }} /> : null}
                </div>
            )}
            {!readOnly && taskSteps(task.status).length > 0 ? (
                <div className="flex flex-wrap items-center gap-1">
                    {taskSteps(task.status).map((verb) => {
                        const look = TASK_LOOK[verb] ?? { icon: 'arrow-right', word: verb };
                        return <WordButton key={verb} icon={look.icon} label={`${look.word}: ${task.title}`} word={look.word} onClick={() => onAction({ action: `task.${verb}`, ids: { taskId: task.id } })} data={{ 'data-tynn-task-verb': verb }} />;
                    })}
                </div>
            ) : null}
        </li>
    );
}

/** The Slice's tasks, each steppable and editable, and Add task (a title and a description, on this Slice). */
function Tasks({ detail, op, onAction, readOnly }: { detail: BoardDetail; op: BoardOp | null; onAction: TynnSlicePanelProps['onAction']; readOnly: boolean }) {
    const [adding, setAdding] = useState(false);
    const form = useFormHere('add-task', detail.id);
    const [title, setTitle] = form.field('title', ''), [description, setDescription] = form.field('description', '');
    const mine = opFor(op, 'task.create');
    const busy = mine?.phase === 'running';
    return (
        <Section title="Tasks">
            <ul className="flex flex-col gap-1">{detail.tasks.map((t) => <TaskRow key={t.id} task={t} op={op} onAction={onAction} readOnly={readOnly} />)}</ul>
            {readOnly ? null : adding ? (
                <form data-tynn-task-form="" className="flex flex-col gap-1.5 rounded-md border border-[var(--border-1)] p-2"
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (busy || title.trim() === '' || description.trim() === '') return;
                        onAction(sentFrom(form, { action: 'task.create', ids: {}, body: { slice_id: detail.id, title: title.trim(), description: description.trim() } }));
                    }}>
                    <input aria-label="Title" placeholder="Task title" value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} autoFocus />
                    <textarea aria-label="Description" placeholder="What done looks like" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
                    {mine ? <WriteLine op={mine} /> : null}
                    <div className="flex items-center justify-end gap-1">
                        <WordButton icon="x" label="Cancel" word="Cancel" onClick={() => { form.drop(); setAdding(false); }} disabled={busy} data={{ 'data-tynn-cancel': '' }} />
                        <SendButton icon="plus" label="Add task" busyLabel="Adding…" busy={busy} disabled={title.trim() === '' || description.trim() === ''} />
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
function DeleteConfirm({ detail, op, onAction, onClose }: { detail: BoardDetail; op: BoardOp | null; onAction: (input: BoardActionInput) => void; onClose: () => void }) {
    const mine = opFor(op, 'slice.delete');
    const busy = mine?.phase === 'running';
    return (
        <div data-tynn-delete-confirm="" role="alertdialog" aria-label="Delete this proposed Slice"
            className="flex flex-col gap-2 rounded-md border border-[color-mix(in_srgb,var(--danger,#ef4444)_45%,transparent)] bg-[color-mix(in_srgb,var(--danger,#ef4444)_8%,transparent)] p-2 text-[12px] text-[var(--fg-1)]">
            <p>Delete <span className="font-medium">{detail.title}</span>? It goes to the Archive on tynn.ai, where it can be restored. A Slice with history can&apos;t be deleted; cancel it instead.</p>
            <div className="flex items-center gap-1.5">
                <WordButton icon="trash-2" label="Yes, delete this Slice" word="Delete" tone="danger" disabled={busy}
                    onClick={() => onAction({ action: 'slice.delete', ids: { sliceId: detail.id } })} data={{ 'data-tynn-delete-yes': '' }} />
                <WordButton icon="x" label="Keep this Slice" word="Keep" onClick={onClose} disabled={busy} data={{ 'data-tynn-cancel': '' }} />
            </div>
            {mine ? <WriteLine op={mine} /> : null}
        </div>
    );
}

export function TynnSlicePanel({ detail, op = null, releases, onLoadReleases, onAction, onClose, readOnly: boardReadOnly = false }: TynnSlicePanelProps) {
    const [formOpen, setForm] = useState<'edit' | 'move' | 'delete' | null>(null);
    // A person who may only read sees no button here that changes something, and no form for one (Tynn #1816).
    const readOnly = boardReadOnly || detail.readOnly;
    const form = readOnly ? null : formOpen;
    const current = op ?? null;
    const refused = current && current.phase === 'failed' && current.refusal !== undefined ? current : null;
    // Tynn refused the delete (the Slice has history): the confirm closes and its refusal stands in its place. Delete is
    // not offered again on this Slice, since it would only be refused again; its other actions (and the card's Cancel) stay.
    // It holds while this Slice's panel is open (the panel is keyed by the Slice), not only while the refusal is the last op.
    const [deleteRefusedOnce, setDeleteRefusedOnce] = useState(false);
    const deleteRefused = deleteRefusedOnce || refused?.action === 'slice.delete';
    useEffect(() => {
        if (refused?.action !== 'slice.delete') return;
        setDeleteRefusedOnce(true);
        setForm((f) => (f === 'delete' ? null : f));
    }, [refused?.action]);
    return (
        <aside data-tynn-detail={detail.id} tabIndex={-1} aria-label="Slice detail" className="flex outline-none w-[360px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border-1)] bg-[var(--bg-1)] p-3 @max-[36rem]:absolute @max-[36rem]:inset-0 @max-[36rem]:w-full @max-[36rem]:border-l-0">
            <div className="flex items-start gap-1.5">
                {detail.number !== null ? <span className="shrink-0 font-mono text-[11px] text-[var(--fg-3)]">{detail.number}</span> : null}
                <h3 className="min-w-0 flex-1 text-[13px] font-medium text-[var(--fg-1)]">{detail.title}</h3>
                <WordButton icon="x" label="Close" onClick={onClose} data={{ 'data-tynn-detail-close': '' }} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--fg-3)]">
                <span data-tynn-detail-state={detail.state} className="rounded bg-[var(--bg-2)] px-1.5 py-0.5">{detail.stateLabel}</span>
                {!readOnly ? <WordButton icon="pencil" label="Edit this Slice" word="Edit" onClick={() => setForm(form === 'edit' ? null : 'edit')} data={{ 'data-tynn-slice-edit': '' }} /> : null}
                {!readOnly ? <WordButton icon="arrow-right-left" label="Move to another release" word="Move" onClick={() => { setForm(form === 'move' ? null : 'move'); onLoadReleases?.(); }} data={{ 'data-tynn-slice-move': '' }} /> : null}
                {!readOnly && detail.state === 'proposed' && !deleteRefused ? (
                    <span className="ml-auto">
                        <WordButton icon="trash-2" label="Delete this proposed Slice" word="Delete" tone="danger" onClick={() => setForm(form === 'delete' ? null : 'delete')} data={{ 'data-tynn-slice-delete': '' }} />
                    </span>
                ) : null}
            </div>
            {form === 'edit' ? <EditForm detail={detail} op={current} onAction={onAction} onClose={() => setForm(null)} /> : null}
            {form === 'delete' && !deleteRefused ? <DeleteConfirm detail={detail} op={current} onAction={onAction} onClose={() => setForm(null)} /> : null}
            {form === 'move' ? <MoveForm detail={detail} op={current} releases={releases} onAction={onAction} onClose={() => setForm(null)} /> : null}
            {refused ? <Refusal op={refused} /> : null}
            {detail.acceptance.open ? <Review detail={detail} op={current} onAction={onAction} readOnly={readOnly} /> : null}
            {detail.description !== '' && form !== 'edit' ? <p className="whitespace-pre-wrap text-[12px] text-[var(--fg-1)]">{detail.description}</p> : null}
            {detail.acceptanceCriteria.length > 0 && form !== 'edit' ? (
                <Section title="Acceptance criteria">
                    <ul className="flex flex-col gap-0.5">
                        {detail.acceptanceCriteria.map((c, i) => <li key={`${i}:${c}`} className="flex gap-1.5 text-[12px] text-[var(--fg-1)]"><Icon name="check" size="xs" className="mt-0.5 shrink-0 text-[var(--fg-3)]" /> <span>{c}</span></li>)}
                    </ul>
                </Section>
            ) : null}
            <EvidenceList detail={detail} />
            <Tasks detail={detail} op={current} onAction={onAction} readOnly={readOnly} />
            <Runs detail={detail} />
            <History detail={detail} />
        </aside>
    );
}
