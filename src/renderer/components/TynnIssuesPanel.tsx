import { Button, ContentRenderer, Icon } from '@particle-academy/react-fancy';
import { memo, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Flash } from './Flash.js';
import { BoardFollower, type LiveState } from '../../core/tynn-board.js';
import {
    applyIssueChanges,
    ISSUE_PRIORITIES,
    ISSUE_TYPE_LOOK,
    ISSUES_FORM,
    issueEditBody,
    normalizeIssueFilters,
    performIssueAction,
    mayDelete,
    PRIORITY_LABEL,
    triageActionsOf,
    type IssueActionInput,
    type IssueChanges,
    type IssueFilters,
    type IssueLink,
    type IssueOp,
    type IssueQueueView,
    type IssueRow,
    type TynnIssuesHost,
    type TynnIssuesState,
} from '../../core/tynn-issues.js';
import { sliceIdOf } from '../../core/tynn-slice.js';
import { LiveMark } from './TynnLiveMark.js';
import { useTynnOpen } from './TynnOpen.js';
import { NewerValue, sentFrom, useFormHere, useKeptOvers, wasSaved, whenDeleted, type KeptForm } from '../kept-forms.js';
import { genieClipboardWriter } from '../clipboard.js';
import { endOfDay } from '../day.js';
import { Acts, useOnlyLook } from '../only-look.js';

/**
 * THE TYNN TAB'S ISSUES (genie#1295 row I1) — tynn.ai's Issues page, natively.
 *
 * The project's one intake queue, as tynn.ai draws it: status tabs (Open, Proposed, Spiked, Correction, Discarded,
 * Resolved, All), a source filter (Any source / From people), a search; a grid of cards — number, title, a short body, the
 * type (its icon, its colour on the card's edge), who raised it, its GitHub repo and number, its status when it is not
 * open, and what it became; "No issues match" when nothing does. A card opens into its form beside the queue: who raised
 * it, on which release and from where; the links back to what it became (its Slices, its Spike group, its correction);
 * and its triage, through Tynn's one door — Propose a Slice on a chosen release, open a Spike group, record a correction,
 * Discard or Resolve with a reason — each offered only as Tynn's row names it for this person. Delete only on an open
 * issue. No user menu, no project picker: the queue is the workspace's own project's.
 *
 * Genie's rules on top (the owner): icons over words, each named for a screen reader; every action a real button that
 * says it is running, then that it worked, or Tynn's reason with Retry; live while it follows Tynn (the queue's own
 * channel), redrawing only the cards that changed. Titles are Tynn's text, drawn as text; a body is Markdown, sanitised.
 */

const STATUS_TABS: readonly { id: string; label: string }[] = [
    { id: 'open', label: 'Open' },
    { id: 'proposed', label: 'Proposed' },
    { id: 'spiked', label: 'Spiked' },
    { id: 'correction', label: 'Correction' },
    { id: 'discarded', label: 'Discarded' },
    { id: 'resolved', label: 'Resolved' },
    { id: 'all', label: 'All' },
];
/** Every status but open shows on the card: what triage made of it. Resolved and Discarded are deliberately different. */
const STATUS_CHIP: Readonly<Record<string, string>> = { proposed: 'Proposed', spiked: 'Spiked', correction: 'Correction', resolved: 'Resolved', discarded: 'Discarded' };
/** How a link back reads: its kind and number. */
const LINK_WORDS: Readonly<Record<string, string>> = { slice: 'Slice', spike_group: 'Spike group', correction: 'Correction on Slice' };
const linkLabel = (l: IssueLink) => `${LINK_WORDS[l.kind] ?? l.kind}${l.number !== null ? ` #${l.number}` : ''}`;

const OP_WORDS: Readonly<Record<string, { running: string; done: string }>> = {
    'issue.create': { running: 'Raising issue…', done: 'Issue raised' },
    'issue.update': { running: 'Saving…', done: 'Saved' },
    'issue.delete': { running: 'Deleting…', done: 'Deleted' },
    'issue.propose': { running: 'Proposing a Slice…', done: 'Slice proposed' },
    'issue.spike': { running: 'Opening a Spike group…', done: 'Spike group opened' },
    'issue.correction': { running: 'Recording the correction…', done: 'Correction recorded' },
    'issue.resolve': { running: 'Resolving…', done: 'Resolved' },
    'issue.discard': { running: 'Discarding…', done: 'Discarded' },
};

/** Each triage action's button: its icon and its name for a screen reader (icons over words). */
/** Each triage verb: its icon, the ONE word on its button (an icon alone cannot be told apart; review 2026-12-13), its full label. */
export const TRIAGE_LOOK: Readonly<Record<string, { icon: string; word: string; label: string; confirm: string }>> = {
    'issue.propose': { icon: 'git-pull-request', word: 'Slice', label: 'Propose a Slice', confirm: 'Propose' },
    'issue.spike': { icon: 'hourglass', word: 'Spike', label: 'Open a Spike group', confirm: 'Open Spike group' },
    'issue.correction': { icon: 'circle-alert', word: 'Correction', label: 'Record a correction', confirm: 'Record correction' },
    'issue.discard': { icon: 'ban', word: 'Discard', label: 'Discard', confirm: 'Discard' },
    'issue.resolve': { icon: 'check', word: 'Resolve', label: 'Resolve', confirm: 'Resolve' },
};

const CLOSE_ASK: Readonly<Record<string, string>> = {
    'issue.resolve': 'How was this dealt with?',
    'issue.discard': 'Why is this not being done?',
};

const inputClass = 'w-full rounded border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-[12px] text-[var(--fg-1)]';

function Pill({ on, label, onClick, data, icon }: { on: boolean; label: string; onClick: () => void; data: Record<string, string>; icon?: string }) {
    return (
        <Button variant="ghost" size="sm"
            type="button"
            aria-pressed={on}
            aria-label={label}
            title={label}
            onClick={onClick}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] ${on ? 'bg-[var(--bg-2)] font-medium text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:text-[var(--fg-1)]'}`}
            {...data}
        >
            {icon ? <Icon name={icon} size="xs" /> : null}
            {icon ? null : label}
        </Button>
    );
}

function IconButton({ icon, label, word, onClick, disabled = false, data, tone }: { icon: string; label: string; word?: string; onClick: () => void; disabled?: boolean; data: Record<string, string>; tone?: 'danger' }) {
    return (
        <Button variant="ghost" size="sm"
            type="button"
            aria-label={label}
            title={label}
            disabled={disabled}
            labelClassName="inline-flex items-center gap-1"
            onClick={(e) => { e.stopPropagation(); onClick(); }}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[12px] disabled:opacity-40 ${tone === 'danger' ? 'border-[color-mix(in_srgb,var(--danger,#ef4444)_45%,transparent)] text-[var(--danger,#ef4444)] hover:bg-[color-mix(in_srgb,var(--danger,#ef4444)_12%,transparent)]' : 'border-[var(--border-1)] text-[var(--fg-2)] hover:bg-[var(--bg-2)]'}`}
            {...data}
        >
            <Icon name={icon} size="xs" />
            {word ? <span>{word}</span> : null}
        </Button>
    );
}

/** A real button that looks like one, with its own in-progress label while it runs. Its colour is Fancy's violet, as SendButton's
 *  (TynnBoardForms): a ghost painted by a class keeps the ghost's soft text, so it read as one that cannot be pressed (Tynn #1720). */
function PrimaryButton({ icon, label, busyLabel, busy, disabled, data, type = 'button', onClick }: { icon: string; label: string; busyLabel: string; busy: boolean; disabled: boolean; data: Record<string, string>; type?: 'button' | 'submit'; onClick?: () => void }) {
    return (
        <Button color="violet" size="sm"
            type={type}
            disabled={busy || disabled}
            labelClassName="inline-flex items-center gap-1"
            onClick={onClick}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px]"
            {...data}
        >
            <Icon name={busy ? 'loader' : icon} size="xs" className={busy ? 'animate-spin' : ''} />
            {busy ? busyLabel : label}
        </Button>
    );
}

function OpLine({ op, onRetry }: { op: IssueOp; onRetry?: (() => void) | undefined }) {
    const words = OP_WORDS[op.action] ?? { running: 'Working…', done: 'Done' };
    if (op.phase === 'running') return <p data-issue-op="running" aria-live="polite" className="flex items-center gap-1.5 text-[12px] text-[var(--fg-2)]"><Icon name="loader" size="xs" className="animate-spin" /> {words.running}</p>;
    // Done is a Flash that comes and goes, never a line (the owner, 2026-11-16).
    if (op.phase === 'done') return <Flash note={words.done} attrs={{ 'data-issue-op': 'done' }} />;
    return (
        <p data-issue-op="failed" role="alert" className="flex items-center gap-1.5 rounded bg-[var(--warning)]/10 px-2 py-1 text-[12px] text-[var(--warning)]">
            <Icon name="circle-alert" size="xs" />
            <span className="min-w-0 flex-1">{op.reason ?? 'It did not work.'}</span>
            {onRetry ? (
                <Button variant="ghost" size="sm" type="button" data-issue-retry="" onClick={onRetry} className="inline-flex items-center gap-1 rounded border border-current px-1.5 py-0.5 text-[11px] font-medium">
                    <Icon name="rotate-ccw" size="xs" /> Retry
                </Button>
            ) : null}
        </p>
    );
}

const IssueCard = memo(function IssueCard({ issue, onOpen }: { issue: IssueRow; onOpen: (id: string) => void }) {
    const type = issue.type !== null ? ISSUE_TYPE_LOOK[issue.type] : undefined;
    const chip = STATUS_CHIP[issue.status];
    return (
        <Button variant="ghost" size="sm"
            type="button"
            labelClassName="flex w-full min-w-0 flex-col items-start gap-1.5"
            data-issue-card={issue.id}
            onClick={() => onOpen(issue.id)}
            style={type?.border ? { borderLeftColor: type.border } : undefined}
            className="flex min-w-0 flex-col items-start justify-start gap-1.5 rounded-md border border-l-4 border-[var(--border-1)] bg-[var(--bg-1)] p-2.5 text-left hover:bg-[var(--bg-2)]"
        >
            <span className="text-[13px] font-medium text-[var(--fg-1)]">{issue.title}</span>
            {issue.description ? <div className="line-clamp-3 text-[12px] text-[var(--fg-3)]"><ContentRenderer value={issue.description} format="markdown" clipboardWriter={genieClipboardWriter} /></div> : null}
            <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--fg-3)]">
                <span className="rounded bg-[var(--bg-2)] px-1.5 py-0.5 font-mono font-semibold text-[var(--fg-2)]">{issue.number}</span>
                {type ? <span data-issue-type={issue.type ?? ''} role="img" aria-label={type.label} title={type.label} className="inline-flex"><Icon name={type.icon} size="xs" /></span> : null}
                {issue.from ? <span className="inline-flex items-center gap-1"><Icon name="user" size="xs" />{issue.from}</span> : null}
                {issue.github ? <span className="rounded bg-[var(--bg-2)] px-1.5 py-0.5 text-[10px]">{issue.github.repo}#{issue.github.number}</span> : null}
                {chip ? <span data-issue-status-chip={issue.status} className="rounded bg-[var(--bg-2)] px-1.5 py-0.5 text-[10px]">{chip}</span> : null}
            </span>
            {issue.links.length > 0 ? (
                <span data-issue-became="" className="flex flex-wrap items-center gap-1 text-[11px] text-[var(--fg-3)]">
                    <Icon name="link" size="xs" />
                    {issue.links.map((l, i) => <span key={`${l.kind}-${l.url}-${i}`} className="rounded bg-[var(--bg-2)] px-1.5 py-0.5">{linkLabel(l)}</span>)}
                </span>
            ) : null}
        </Button>
    );
});

function FeaturePicks({ features, value, onChange, disabled }: { features: IssueQueueView['features']; value: readonly string[]; onChange: (ids: string[]) => void; disabled: boolean }) {
    if (features.length === 0) return null;
    return (
        <fieldset className="grid grid-cols-2 gap-1 text-[12px]" disabled={disabled}>
            <legend className="mb-1 text-[11px] font-medium text-[var(--fg-3)]">Features</legend>
            {features.map((f) => (
                <label key={f.id} className="flex items-center gap-1.5">
                    <input type="checkbox" checked={value.includes(f.id)} onChange={(e) => onChange(e.target.checked ? [...value, f.id] : value.filter((x) => x !== f.id))} />
                    <span>{f.title}</span>
                </label>
            ))}
        </fieldset>
    );
}

interface FormValue { title: string; description: string; type: string; priority: string; feature_ids: string[] }
const NO_FEATURES: readonly string[] = [];

/** What the issue became, each a link to it (its text is never copied here). */
function LinksBack({ links }: { links: readonly IssueLink[] }) {
    const open = useTynnOpen();
    if (links.length === 0) return null;
    return (
        <div data-issue-links="" className="flex flex-col gap-1 rounded-md border border-[var(--border-1)] p-2">
            <p className="text-[11px] font-medium text-[var(--fg-3)]">Became</p>
            {links.map((l, i) => {
                // A Slice and a Spike group open here, with a way back (Tynn #1828); what Genie has no page for opens in Tynn.
                const slice = l.kind === 'slice' || l.kind === 'correction' ? sliceIdOf(l.url) : null;
                const go = open !== null && slice !== null ? () => open.slice(slice, l.number === null ? null : `#${l.number}`)
                    : open?.spikes && l.kind === 'spike_group' && l.number !== null ? () => open.spikes?.(l.number!) : null;
                return (
                <Button key={`${l.kind}-${l.url}-${i}`} {...(go !== null ? { type: 'button' as const, onClick: go } : { href: l.url, target: '_blank', rel: 'noreferrer' })} title={go !== null ? `Open ${linkLabel(l)}` : l.url} variant="ghost" size="xs"
                    data-issue-link={l.kind}
                    labelClassName="inline-flex min-w-0 items-center gap-1.5"
                    className="inline-flex w-fit min-w-0 items-center gap-1.5 text-[12px] text-[var(--accent)] hover:underline">
                    <Icon name={go !== null ? 'arrow-right' : 'external-link'} size="xs" />
                    <span className="shrink-0 font-medium">{linkLabel(l)}</span>
                    {l.title ? <span className="min-w-0 truncate text-[var(--fg-2)]">{l.title}</span> : null}
                </Button>
                );
            })}
        </div>
    );
}

type TriageFields = Record<string, string>;
const NO_FIELDS: TriageFields = {};
/** The form keeps the day that was picked; Tynn is sent the end of it, where the person is. */
const asSent = ({ timebox_ends_at: day, ...rest }: TriageFields): TriageFields => (day === undefined ? rest : { ...rest, timebox_ends_at: endOfDay(day) });

/** The chosen triage action's own fields (the contract's body for it), and its confirm button. */
function TriageForm({ action, issueId, view, busy, op, onCancel, onSend }: {
    action: string; issueId: string; view: IssueQueueView; busy: boolean; op: IssueOp | null; onCancel: () => void; onSend: (body: TriageFields, form: KeptForm) => void;
}) {
    const form = useFormHere(`triage ${action}`, issueId);
    const [filled, setFilled] = form.field<TriageFields>('fields', NO_FIELDS);
    const v: TriageFields = action === 'issue.propose' ? { release_id: view.releases[0]?.id ?? '', ...filled } : filled;
    const set = (k: string) => (e: { target: { value: string } }) => setFilled((x) => { const { [k]: _was, ...rest } = x; return e.target.value === '' ? rest : { ...rest, [k]: e.target.value }; });
    const val = (k: string) => v[k] ?? '';
    const has = (k: string) => val(k).trim() !== '';
    const look = TRIAGE_LOOK[action]!;
    let fields: ReactNode;
    let ready: boolean;
    if (action === 'issue.propose') {
        ready = has('release_id');
        fields = view.releases.length === 0
            ? <p className="text-[12px] text-[var(--fg-3)]">No active or accepted release to propose a Slice on.</p>
            : (
                <>
                    <select aria-label="Release" value={val('release_id')} disabled={busy} onChange={set('release_id')} className={inputClass}>
                        {view.releases.map((r) => <option key={r.id} value={r.id}>v{r.number} {r.title} ({r.status})</option>)}
                    </select>
                    <input aria-label="Slice title (optional)" placeholder="Slice title (optional)" value={val('title')} disabled={busy} onChange={set('title')} className={inputClass} />
                    <textarea aria-label="Slice description (optional)" placeholder="Slice description (optional)" rows={3} value={val('description')} disabled={busy} onChange={set('description')} className={inputClass} />
                </>
            );
    } else if (action === 'issue.spike') {
        ready = true;
        fields = (
            <>
                <textarea aria-label="Question" placeholder="The question the Spike answers" rows={2} value={val('question')} disabled={busy} onChange={set('question')} className={inputClass} />
                <input aria-label="Success boundary" placeholder="Success boundary" value={val('success_boundary')} disabled={busy} onChange={set('success_boundary')} className={inputClass} />
                <input aria-label="Baseline" placeholder="Baseline" value={val('baseline')} disabled={busy} onChange={set('baseline')} className={inputClass} />
                <input aria-label="Representative data" placeholder="Representative data" value={val('representative_data')} disabled={busy} onChange={set('representative_data')} className={inputClass} />
                <label className="flex items-center gap-2 text-[11px] text-[var(--fg-3)]">Time-box ends
                    <input type="date" aria-label="Time-box ends" value={val('timebox_ends_at')} disabled={busy} onChange={set('timebox_ends_at')} className={`${inputClass} w-auto`} />
                </label>
                <select aria-label="Release (optional)" value={val('release_id')} disabled={busy} onChange={set('release_id')} className={inputClass}>
                    <option value="">No release</option>
                    {view.releases.map((r) => <option key={r.id} value={r.id}>v{r.number} {r.title} ({r.status})</option>)}
                </select>
            </>
        );
    } else if (action === 'issue.correction') {
        ready = has('slice') && has('claim');
        fields = (
            <>
                <input aria-label="Slice (number or id)" placeholder="The accepted Slice it reports: number or id" value={val('slice')} disabled={busy} onChange={set('slice')} className={inputClass} />
                <textarea aria-label="Claim" placeholder="What the Slice gets wrong" rows={2} value={val('claim')} disabled={busy} onChange={set('claim')} className={inputClass} />
                <input aria-label="Scope (optional)" placeholder="Scope (optional)" value={val('scope')} disabled={busy} onChange={set('scope')} className={inputClass} />
            </>
        );
    } else {
        ready = has('reason');
        fields = <textarea aria-label={CLOSE_ASK[action]} placeholder={CLOSE_ASK[action]} rows={2} value={val('reason')} disabled={busy} onChange={set('reason')} className={inputClass} autoFocus />;
    }
    return (
        <div data-issue-triage-form={action} className="flex flex-col gap-1.5 rounded-md border border-[var(--border-1)] p-2">
            <p className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--fg-1)]"><Icon name={look.icon} size="xs" />{look.label}</p>
            {fields}
            <div className="flex items-center justify-end gap-1">
                <IconButton icon="x" label="Cancel" onClick={() => { form.drop(); onCancel(); }} disabled={busy} data={{ 'data-issue-cancel-triage': '' }} />
                <PrimaryButton
                    icon={look.icon}
                    label={look.confirm}
                    busyLabel={OP_WORDS[action]!.running}
                    busy={busy && op?.action === action}
                    disabled={busy || !ready}
                    data={{ 'data-issue-confirm-triage': action }}
                    onClick={() => onSend(v, form)}
                />
            </div>
        </div>
    );
}

/** An issue for who may not change it: its fields as text, never as fields one could type in (Tynn #1828). */
function IssueRead({ issue, features }: { issue: IssueRow; features: IssueQueueView['features'] }) {
    const type = issue.type !== null ? ISSUE_TYPE_LOOK[issue.type] : undefined, priority = PRIORITY_LABEL[issue.priority ?? ''];
    const about = features.filter((f) => issue.featureIds.includes(f.id)).map((f) => f.title);
    return (
        <div data-issue-read="" className="flex min-w-0 flex-col gap-2 text-[12px] text-[var(--fg-1)]">
            <h4 className="break-words text-[14px] font-medium">{issue.title}</h4>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--fg-2)]">
                {type ? <span className="inline-flex items-center gap-1"><Icon name={type.icon} size="xs" />{type.label}</span> : null}
                {priority ? <span>{`${priority} priority`}</span> : null}
            </p>
            {issue.description ? <ContentRenderer value={issue.description} format="markdown" clipboardWriter={genieClipboardWriter} className="min-w-0 break-words" /> : <p className="text-[var(--fg-3)]">No description.</p>}
            {about.length > 0 ? <p className="text-[var(--fg-2)]"><span className="text-[var(--fg-3)]">Features: </span>{about.join(', ')}</p> : null}
        </div>
    );
}

/** The open issue (or a new one): the web form's fields, what it became, and — for a person who may — its triage. */
function IssueForm({ view, issue, op, triaging, onTriaging, onAction, onClose, onRetry }: {
    view: IssueQueueView; issue: IssueRow | null; op: IssueOp | null; triaging: string | null; onTriaging: (action: string | null) => void;
    onAction: (input: IssueActionInput) => void; onClose: () => void; onRetry?: (() => void) | undefined;
}) {
    const isNew = issue === null;
    const kept = useFormHere('issue', issue?.id ?? '');
    const over = useKeptOvers<string | readonly string[]>(kept, {
        title: issue?.title ?? '',
        description: issue?.description ?? '',
        type: issue?.type ?? ISSUES_FORM.defaults.type,
        priority: issue?.priority ?? ISSUES_FORM.defaults.priority,
        feature_ids: issue?.featureIds ?? NO_FEATURES,
    });
    const text = (name: string): string => over(name).value as string;
    const form: FormValue = { title: text('title'), description: text('description'), type: text('type'), priority: text('priority'), feature_ids: [...over('feature_ids').value] };
    const busy = op?.phase === 'running';
    const triage = issue !== null ? triageActionsOf(view, issue) : [];
    const deletable = issue !== null && mayDelete(view, issue);
    // The delete question takes the focus, on Keep; kept, the focus goes back to Delete (Tynn #1816).
    const [asking, setAsking] = useState(false);
    const question = useRef<HTMLDivElement>(null), danger = useRef<HTMLSpanElement>(null), wasKept = useRef(false);
    const keep = () => { wasKept.current = true; setAsking(false); };
    useEffect(() => {
        if (asking) question.current?.querySelector<HTMLElement>('[data-issue-delete-keep]')?.focus({ preventScroll: true });
        else if (wasKept.current) { wasKept.current = false; danger.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true }); }
    }, [asking]);
    const maySave = isNew || view.canTriage;
    const set = <K extends keyof FormValue>(key: K, value: FormValue[K]) => over(key).put(value);
    const save = (e?: FormEvent) => {
        e?.preventDefault();
        if (busy || form.title.trim() === '') return;
        if (isNew) { onAction(sentFrom(kept, { action: 'issue.create', issueId: null, body: form as unknown as Record<string, unknown> })); return; }
        const changed = issueEditBody(issue, form);
        if (changed) onAction(sentFrom(kept, { action: 'issue.update', issueId: issue.id, body: changed }));
    };
    const id = issue?.id ?? null;
    return (
        <aside data-issue-form={issue?.id ?? 'new'} className="flex w-[min(380px,50%)] min-w-[260px] shrink-0 flex-col gap-2 overflow-y-auto border-l border-[var(--border-1)] bg-[var(--bg-1)] p-3">
            <div className="flex items-center gap-2">
                <h3 className="text-[13px] font-semibold text-[var(--fg-1)]">{isNew ? 'New issue' : `Issue ${issue.number}`}</h3>
                <span className="ml-auto"><IconButton icon="x" label="Close" onClick={onClose} data={{ 'data-issue-close-form': '' }} /></span>
            </div>
            {issue && (issue.from || issue.releaseNumber || issue.contextUrl) ? (
                <p className="text-[11px] text-[var(--fg-3)]">
                    {issue.from ? `Raised by ${issue.from}` : 'Raised'}{issue.releaseNumber ? ` on release ${issue.releaseNumber}` : ''}{issue.contextUrl ? ` — ${issue.contextUrl}` : ''}
                </p>
            ) : null}
            {issue ? <LinksBack links={issue.links} /> : null}
            {issue !== null && !maySave ? <IssueRead issue={issue} features={view.features} /> : null}
            <form onSubmit={save} className="flex flex-col gap-2">
                {maySave ? <>
                <input aria-label="Title" placeholder="Title" required value={form.title} disabled={busy} onChange={(e) => set('title', e.target.value)} className={inputClass} />
                <NewerValue over={over('title')} />
                <div className="grid grid-cols-2 gap-2">
                    <select aria-label="Type" value={form.type} disabled={busy} onChange={(e) => set('type', e.target.value)} className={inputClass}>
                        {Object.entries(ISSUE_TYPE_LOOK).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
                    </select>
                    <select aria-label="Priority" value={form.priority} disabled={busy} onChange={(e) => set('priority', e.target.value)} className={inputClass}>
                        {ISSUE_PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
                    </select>
                </div>
                <textarea aria-label="Description" placeholder="What happened, or what should exist…" rows={5} value={form.description} disabled={busy} onChange={(e) => set('description', e.target.value)} className={inputClass} />
                <NewerValue over={over('description')} />
                <FeaturePicks features={view.features} value={form.feature_ids} onChange={(ids) => set('feature_ids', ids)} disabled={busy} />
                </> : null}
                {op ? <OpLine op={op} onRetry={onRetry} /> : null}
                {triaging !== null && id !== null && triage.includes(triaging) ? (
                    <TriageForm key={triaging} action={triaging} issueId={id} view={view} busy={busy} op={op} onCancel={() => onTriaging(null)}
                        onSend={(body, from) => onAction(sentFrom(from, { action: triaging, issueId: id, body: asSent(body) }))} />
                ) : null}
                {id !== null && triage.length > 0 ? (
                    <div data-issue-triage-row="" role="group" aria-label="Triage" className="flex flex-wrap items-center gap-1.5">
                        {triage.map((a) => (
                            <IconButton key={a} icon={TRIAGE_LOOK[a]!.icon} word={TRIAGE_LOOK[a]!.word} label={TRIAGE_LOOK[a]!.label} disabled={busy} onClick={() => onTriaging(a)} data={{ 'data-issue-action': a.slice('issue.'.length) }} />
                        ))}
                    </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-1.5">
                    {maySave ? (
                        <span>
                            <PrimaryButton
                                type="submit"
                                icon={isNew ? 'plus' : 'check'}
                                label={isNew ? 'Raise issue' : 'Save'}
                                busyLabel={isNew ? 'Raising issue…' : 'Saving…'}
                                busy={busy && (op?.action === 'issue.create' || op?.action === 'issue.update')}
                                disabled={form.title.trim() === ''}
                                data={{ 'data-issue-action': isNew ? 'create' : 'save' }}
                            />
                        </span>
                    ) : null}
                    {deletable && id !== null && !asking ? (
                        <span ref={danger} data-issue-danger="" className="ml-auto">
                            <IconButton icon="trash-2" label="Delete this issue" tone="danger" disabled={busy} onClick={() => setAsking(true)} data={{ 'data-issue-action': 'delete' }} />
                        </span>
                    ) : null}
                </div>
                {deletable && id !== null && asking ? (
                    // Asked once, in place. Tynn keeps no deleted issue, so the words say it is for good (Tynn #1816).
                    <div ref={question} data-issue-delete-confirm="" role="alertdialog" aria-label="Delete this issue for good"
                        onKeyDown={(e) => { if (e.key !== 'Escape' || busy) return; e.preventDefault(); e.stopPropagation(); keep(); }}
                        className="flex flex-col gap-2 rounded-md border border-[color-mix(in_srgb,var(--danger,#ef4444)_45%,transparent)] bg-[color-mix(in_srgb,var(--danger,#ef4444)_8%,transparent)] p-2 text-[12px] text-[var(--fg-1)]">
                        <p>Delete <span className="font-medium">{issue.title}</span> for good? Tynn cannot restore an issue.</p>
                        <div className="flex items-center gap-1.5">
                            <IconButton icon="trash-2" label="Yes, delete this issue for good" word="Delete" tone="danger" disabled={busy} onClick={() => onAction({ action: 'issue.delete', issueId: id })} data={{ 'data-issue-delete-yes': '' }} />
                            <IconButton icon="x" label="Keep this issue" word="Keep" disabled={busy} onClick={keep} data={{ 'data-issue-delete-keep': '' }} />
                        </div>
                    </div>
                ) : null}
            </form>
        </aside>
    );
}

export interface TynnIssuesPanelProps {
    readonly state: TynnIssuesState;
    readonly onFilters: (filters: IssueFilters) => void;
    readonly onAction: (input: IssueActionInput) => void;
    /** The open issue's id, `new` for a new one, or nothing. */
    readonly open?: string | null;
    readonly onOpen?: (id: string | null) => void;
    /** The triage action whose fields are open (propose, spike, correction, discard, resolve), or nothing. */
    readonly triaging?: string | null;
    readonly onTriaging?: (action: string | null) => void;
    /** The issue as Tynn answered the last step on it: shown while it is open even when the filters no longer hold it. */
    readonly held?: IssueRow | null;
    readonly op?: IssueOp | null;
    readonly onRetry?: (() => void) | undefined;
    readonly onRefresh?: (() => void) | undefined;
    readonly live?: LiveState | undefined;
}

export function TynnIssuesPanel({ state, onFilters, onAction, open = null, onOpen, triaging = null, onTriaging, held = null, op = null, onRetry, onRefresh, live }: TynnIssuesPanelProps) {
    const [q, setQ] = useState(state.state === 'ready' ? state.view.filters.q : '');
    const looking = useOnlyLook() !== null;
    if (state.state !== 'ready') {
        const line = state.state === 'loading' ? <><Icon name="loader" size="xs" /> Reading Tynn…</> : state.state === 'not-linked' ? 'This workspace has no Tynn project.' : state.reason;
        return <p data-tynn-issues-state={state.state} className="flex items-center gap-1.5 p-4 text-[12px] text-[var(--fg-3)]">{line}</p>;
    }
    const { view } = state;
    const f = view.filters;
    const go = (next: Partial<IssueFilters>) => onFilters(normalizeIssueFilters({ ...f, q, ...next }));
    // A triaged issue leaves the Open queue; the form stays on it, as Tynn answered, so it shows what it became.
    const openIssue = open !== null && open !== 'new' ? view.issues.find((i) => i.id === open) ?? (held?.id === open ? held : null) : null;
    const setOpen = (id: string | null) => onOpen?.(id);
    return (
        <div className="flex min-h-0 min-w-0 flex-1">
            <div data-tynn-issues="" className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap items-center gap-0.5" role="group" aria-label="Status">
                        {STATUS_TABS.map((t) => <Pill key={t.id} on={f.status === t.id} label={t.label} onClick={() => go({ status: t.id })} data={{ 'data-issues-status': t.id }} />)}
                    </div>
                    <div className="flex items-center gap-0.5" role="group" aria-label="Source">
                        <Pill on={f.source === null} label="Any source" onClick={() => go({ source: null })} data={{ 'data-issues-source': 'any' }} />
                        <Pill on={f.source === 'feedback'} label="From people" icon="users" onClick={() => go({ source: 'feedback' })} data={{ 'data-issues-source': 'feedback' }} />
                    </div>
                    <form className="min-w-[200px] flex-1" onSubmit={(e) => { e.preventDefault(); go({}); }}>
                        <label className="flex items-center gap-1.5 rounded border border-[var(--border-1)] bg-[var(--bg-1)] px-2">
                            <Icon name="search" size="xs" />
                            <input aria-label="Search issues" placeholder="Search issues…" value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => { if (q.trim() !== f.q) go({}); }} className="w-full bg-transparent py-1 text-[12px] text-[var(--fg-1)] outline-none" />
                        </label>
                    </form>
                    <span className="ml-auto flex items-center gap-1">
                        {op && open === null ? <OpLine op={op} onRetry={onRetry} /> : null}
                        <LiveMark live={live} />
                        {onRefresh ? <IconButton icon="refresh-cw" label="Refresh" onClick={onRefresh} data={{ 'data-issues-refresh': '' }} /> : null}
                        <Acts>
                            <Button color="violet" size="sm" type="button" aria-label="New issue" title="New issue" data-issues-new="" onClick={() => setOpen('new')} className="inline-flex items-center gap-1 px-2 py-1 text-[12px]">
                                <Icon name="plus" size="xs" />
                            </Button>
                        </Acts>
                    </span>
                </div>
                {view.issues.length === 0 ? (
                    <div data-issues-empty="" className="flex flex-col items-center gap-1 rounded-md border border-[var(--border-1)] p-10 text-center">
                        <Icon name="sparkles" size="md" />
                        <p className="text-[13px] font-semibold text-[var(--fg-1)]">No issues match</p>
                        <p className="text-[12px] text-[var(--fg-3)]">Try another filter, clear the search, or raise a new issue.</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2">
                        {view.issues.map((i) => <IssueCard key={i.id} issue={i} onOpen={setOpen} />)}
                    </div>
                )}
            </div>
            {open === 'new' ? looking ? null : (
                <IssueForm key="new" view={view} issue={null} op={op} triaging={null} onTriaging={() => {}} onAction={onAction} onClose={() => setOpen(null)} onRetry={onRetry} />
            ) : open !== null && openIssue !== null ? (
                <IssueForm key={openIssue.id} view={view} issue={openIssue} op={op} triaging={triaging} onTriaging={(a) => onTriaging?.(a)} onAction={onAction} onClose={() => setOpen(null)} onRetry={onRetry} />
            ) : open !== null ? (
                <aside data-issue-form="missing" className="flex w-[min(380px,50%)] min-w-[260px] shrink-0 flex-col gap-2 border-l border-[var(--border-1)] p-3 text-[12px]">
                    <p className="font-semibold text-[var(--fg-1)]">Issue not found</p>
                    <p className="text-[var(--fg-3)]">This issue may have been deleted.</p>
                    <span><IconButton icon="x" label="Close" onClick={() => setOpen(null)} data={{ 'data-issue-close-form': '' }} /></span>
                </aside>
            ) : null}
        </div>
    );
}

/** An action that ends the form: a create or a delete closes it once it worked. A triage keeps it open on what it became. */
const ENDS_FORM = /^issue\.(create|delete)$/;
const TRIAGE_ID = /^issue\.(propose|spike|correction|discard|resolve)$/;

/**
 * The tab: keeps the filters, reads the queue, acts and says so, and follows Tynn live — a ring asks what changed since
 * the cursor and redraws only that. A filter change reads again (it is a different queue).
 */
export function TynnIssuesTab({ workspaceId, host, issue = null }: { workspaceId: string; host: TynnIssuesHost; /** The issue it opens on, whatever became of it. */ issue?: { readonly id: string; readonly title: string } | null }) {
    const [filters, setFilters] = useState<IssueFilters>(() => normalizeIssueFilters(issue === null ? {} : { status: 'all' }));
    const [state, setState] = useState<TynnIssuesState>({ state: 'loading' });
    const [open, setOpen] = useState<string | null>(issue?.id ?? null);
    const [triaging, setTriaging] = useState<string | null>(null);
    const [held, setHeld] = useState<IssueRow | null>(null);
    const [op, setOp] = useState<IssueOp | null>(null);
    const [lastInput, setLastInput] = useState<IssueActionInput | null>(null);
    const [live, setLive] = useState<LiveState | undefined>(undefined);
    const cursorRef = useRef<string | null>(null);
    const filtersRef = useRef(filters);
    filtersRef.current = filters;
    const sought = useRef(issue);
    const read = useCallback(async (at: IssueFilters) => {
        const r = await host.read(workspaceId, at);
        // Tynn lists the newest: an older issue this opens on is asked for by its title.
        const asked = r.ok ? sought.current : null;
        if (r.ok) sought.current = null;
        if (r.ok && asked !== null && !r.view.issues.some((i) => i.id === asked.id)) { setFilters(normalizeIssueFilters({ status: 'all', q: asked.title })); return; }
        if (r.ok) { cursorRef.current = r.view.cursor; setState({ state: 'ready', view: r.view }); }
        else setState(r.state === 'not-linked' ? { state: 'not-linked' } : r.state === 'signed-out' ? { state: 'signed-out', reason: r.reason } : { state: 'error', reason: r.reason });
    }, [host, workspaceId]);
    useEffect(() => { void read(filters); }, [read, filters]);
    useEffect(() => {
        const { watch, changes } = host;
        if (!watch || !changes) return undefined;
        const follower = new BoardFollower<IssueChanges>({
            cursor: () => cursorRef.current,
            fetch: async (cursor, ids) => {
                const r = await changes(workspaceId, filtersRef.current, cursor, ids);
                return r.ok ? { ok: true, changes: r.changes } : { ok: false, state: r.state, reason: r.reason };
            },
            apply: (answer) => {
                cursorRef.current = answer.cursor;
                setState((s) => (s.state === 'ready' ? { ...s, view: applyIssueChanges(s.view, answer) } : s));
                return [];
            },
            refused: (refusal) => { if (refusal.state !== 'error') void read(filtersRef.current); },
            schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
        });
        const stop = watch(workspaceId, (signal) => {
            if ('state' in signal) setLive(signal.state);
            else follower.ring(signal.ring.ids, signal.ring.catchUp);
        });
        return () => { stop(); follower.stop(); setLive(undefined); };
    }, [host, workspaceId, read]);
    const act = async (input: IssueActionInput) => {
        setLastInput(input);
        const gone = input.action === 'issue.delete' && input.issueId ? whenDeleted({ record: input.issueId }) : null;
        const r = await performIssueAction(host, workspaceId, input, setOp);
        if (!r.ok && (r.state === 'not-linked' || r.state === 'signed-out')) {
            setState(r.state === 'not-linked' ? { state: 'not-linked' } : { state: 'signed-out', reason: r.reason });
            return;
        }
        // An edited issue's form stays open: its words are the issue's once the issue is read again.
        const stays = input.action === 'issue.update';
        if (r.ok && !stays) { wasSaved(input); gone?.(); }
        if (r.ok && ENDS_FORM.test(input.action)) { setOpen(null); setTriaging(null); }
        if (r.ok && TRIAGE_ID.test(input.action)) { setTriaging(null); setHeld(r.issue); }
        // Read again: a write lands in the queue as Tynn has it (a create among the newest, a close out of Open).
        if (r.ok) await read(filtersRef.current);
        if (r.ok && stays) wasSaved(input);
    };
    return (
        <TynnIssuesPanel
            state={state}
            onFilters={(next) => { setOp(null); setFilters(next); }}
            onAction={(input) => { void act(input); }}
            open={open}
            onOpen={(id) => { setOp(null); setTriaging(null); setHeld(null); setOpen(id); }}
            triaging={triaging}
            onTriaging={setTriaging}
            held={held}
            op={op}
            onRetry={lastInput ? () => { void act(lastInput); } : undefined}
            onRefresh={() => { void read(filters); }}
            live={live}
        />
    );
}
