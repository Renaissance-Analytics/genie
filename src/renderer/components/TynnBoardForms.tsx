import { Button, Icon } from '@particle-academy/react-fancy';
import type { ReactNode } from 'react';
import { NewerValue, sentFrom, useFormHere, useKeptOver } from '../kept-forms.js';
import { Flash } from './Flash.js';
import type { BoardActionInput, BoardOp, ReleaseOption } from '../../core/tynn-board.js';

/**
 * PM GC-2 (Tynn #1064): THE BOARD'S WRITES, as forms. Proposing a Slice (a title, a description and a release: Tynn takes
 * nothing less, so the Propose waits until all three are there), and a release's create and edit (a release's kind is
 * chosen when it is made and fixed after, so an edit never offers it). Every control is a real Fancy button that looks
 * clickable, and every write says what it is doing while it runs (the owner: obvious actions, visible progress).
 */

export const inputClass = 'w-full rounded border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-[12px] text-[var(--fg-1)]';

/** An icon with its one word (or alone, named for a screen reader); danger-toned for what cannot be undone. */
export function WordButton({ icon, label, word, onClick, disabled = false, data, tone }: {
    icon: string; label: string; word?: string; onClick: () => void; disabled?: boolean; data: Record<string, string>; tone?: 'danger' | 'accept';
}) {
    const look = tone === 'danger'
        ? 'border-[color-mix(in_srgb,var(--danger,#ef4444)_45%,transparent)] text-[var(--danger,#ef4444)] hover:bg-[color-mix(in_srgb,var(--danger,#ef4444)_12%,transparent)]'
        : tone === 'accept'
            ? 'border-[color-mix(in_srgb,var(--success,#22c55e)_45%,transparent)] text-[var(--success,#22c55e)] hover:bg-[color-mix(in_srgb,var(--success,#22c55e)_12%,transparent)]'
            : 'border-[var(--border-1)] text-[var(--fg-2)] hover:bg-[var(--bg-2)]';
    return (
        <Button variant="ghost" size="sm"
            type="button"
            aria-label={label}
            title={label}
            disabled={disabled}
            labelClassName="inline-flex items-center gap-1"
            onClick={(e) => { e.stopPropagation(); onClick(); }}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[12px] disabled:opacity-40 ${look}`}
            {...data}
        >
            <Icon name={icon} size="xs" />
            {word ? <span>{word}</span> : null}
        </Button>
    );
}

/** A form's send: a real button that looks like one, with its own in-progress label while it runs. */
export function SendButton({ icon, label, busyLabel, busy, disabled, data = {} }: { icon: string; label: string; busyLabel: string; busy: boolean; disabled: boolean; data?: Record<string, string> }) {
    return (
        // Fancy's solid violet primary, the chat Send's own paint: an enabled send looks clickable in both themes. (It was a
        // ghost Button on var(--accent), the pale violet-400 text accent in dark mode, with the ghost's soft text left on top,
        // so an enabled Decide read as disabled; GC-3 review, 13c.) Fancy's base `disabled:opacity-50` fades it only when
        // it is disabled or pending.
        <Button color="violet" size="sm"
            type="submit"
            disabled={busy || disabled}
            labelClassName="inline-flex items-center gap-1"
            className="inline-flex shrink-0 items-center gap-1 px-2.5 py-1 text-[12px]"
            data-tynn-submit=""
            {...data}
        >
            <Icon name={busy ? 'loader' : icon} size="xs" className={busy ? 'animate-spin' : ''} />
            {busy ? busyLabel : label}
        </Button>
    );
}

/** What each write says while it runs, and when it is done. */
export const WRITE_WORDS: Readonly<Record<string, { running: string; done: string }>> = {
    'slice.propose': { running: 'Proposing…', done: 'Slice proposed' },
    'slice.accept': { running: 'Accepting…', done: 'Slice accepted' },
    'slice.reject': { running: 'Rejecting…', done: 'Slice sent back' },
    'slice.edit': { running: 'Saving…', done: 'Slice saved' },
    'slice.move': { running: 'Moving…', done: 'Slice moved' },
    'release.create': { running: 'Creating the release…', done: 'Release created' },
    'release.edit': { running: 'Saving the release…', done: 'Release saved' },
    'task.create': { running: 'Adding the task…', done: 'Task added' },
    'task.edit': { running: 'Saving the task…', done: 'Task saved' },
    'slice.delete': { running: 'Deleting…', done: 'Slice deleted' },
    'slice.ready': { running: 'Marking it ready…', done: 'Marked ready' },
    'slice.unready': { running: 'Moving it back…', done: 'Back to proposed' },
    'slice.run': { running: 'Starting…', done: 'Started' },
    'slice.claim-start': { running: 'Claiming and running…', done: 'Claimed and running' },
    'slice.unclaim': { running: 'Giving it back…', done: 'Given back' },
    'slice.assign': { running: 'Assigning…', done: 'Assigned' },
    'slice.submit': { running: 'Submitting…', done: 'Sent for review' },
    'slice.abandon': { running: 'Giving it back…', done: 'Given back' },
    'slice.fail': { running: 'Marking it failed…', done: 'Marked as failed' },
    'slice.block': { running: 'Blocking…', done: 'Blocked' },
    'slice.unblock': { running: 'Unblocking…', done: 'Unblocked' },
    'slice.cancel': { running: 'Cancelling…', done: 'Cancelled' },
    'slice.repropose': { running: 'Proposing it again…', done: 'Proposed again' },
    'task.start': { running: 'Starting…', done: 'Task started' },
    'task.submit': { running: 'Sending it to QA…', done: 'Task in QA' },
    'task.done': { running: 'Finishing…', done: 'Task done' },
    'task.reopen': { running: 'Reopening…', done: 'Task reopened' },
    'task.block': { running: 'Blocking…', done: 'Task blocked' },
};

/** A write's line: running, done (a Flash that comes and goes), or failed in Tynn's words. */
export function WriteLine({ op }: { op: BoardOp }) {
    const words = WRITE_WORDS[op.action] ?? { running: 'Working…', done: 'Done' };
    if (op.phase === 'running') return <p data-tynn-write="running" aria-live="polite" className="flex items-center gap-1.5 text-[12px] text-[var(--fg-2)]"><Icon name="loader" size="xs" className="animate-spin" /> {words.running}</p>;
    if (op.phase === 'done') return <Flash note={words.done} attrs={{ 'data-tynn-write': 'done' }} />;
    // A refusal with Tynn's rule and missing list is drawn in full by the Slice panel; any other failure is said here.
    if (op.refusal !== undefined) return null;
    return (
        <p data-tynn-write="failed" role="alert" className="flex items-center gap-1.5 rounded bg-[var(--warning)]/10 px-2 py-1 text-[12px] text-[var(--warning)]">
            <Icon name="circle-alert" size="xs" /> <span className="min-w-0 flex-1">{op.reason ?? 'It did not work.'}</span>
        </p>
    );
}

/** The op when it is this action's (or one of these), else null. */
export function opFor(op: BoardOp | null | undefined, ...actions: string[]): BoardOp | null {
    return op && actions.includes(op.action) ? op : null;
}

/**
 * A release picker over the project's releases (release.list): shipped ones are left out (nothing lands in a released
 * release). `except` leaves out the one a Slice is already in.
 */
export function ReleaseSelect({ releases, value, onChange, except, data, label = 'Release' }: {
    releases: readonly ReleaseOption[] | 'loading' | null | undefined; value: string; onChange: (id: string) => void; except?: string | null; data: Record<string, string>; label?: string;
}) {
    const list = Array.isArray(releases) ? releases.filter((r) => r.status !== 'released' && r.status !== 'archived' && r.id !== except) : [];
    return (
        <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass} {...data}>
            <option value="">{releases === 'loading' ? 'Loading releases…' : 'Pick a release'}</option>
            {list.map((r) => <option key={r.id} value={r.id}>{[r.number, r.title].filter(Boolean).join(' · ')}{r.kind === 'hotfix' ? ' (hotfix)' : ''}</option>)}
        </select>
    );
}

/** A board form: its fields, then its write's line, Cancel and its one submit (a click or Enter sends it). */
function FormFrame({ data, onSubmit, op, onClose, send, children }: {
    data: Record<string, string>; onSubmit: () => void; op: BoardOp | null; onClose: () => void;
    send: { icon: string; label: string; busyLabel: string; disabled: boolean }; children: ReactNode;
}) {
    const busy = op?.phase === 'running';
    return (
        <form
            {...data}
            onSubmit={(e) => { e.preventDefault(); onSubmit(); }}
            className="flex flex-col gap-1.5 rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] p-2"
        >
            {children}
            {op ? <WriteLine op={op} /> : null}
            <div className="flex items-center justify-end gap-1">
                <WordButton icon="x" label="Cancel" word="Cancel" onClick={onClose} disabled={busy} data={{ 'data-tynn-cancel': '' }} />
                <SendButton icon={send.icon} label={send.label} busyLabel={send.busyLabel} busy={busy} disabled={send.disabled} />
            </div>
        </form>
    );
}

/**
 * "Propose a Slice": a title, a description and its release (the board's when it is narrowed to one). It lands in Proposed.
 * Tynn takes all three or none, so Propose waits until they are there.
 */
export function ProposeForm({ release, releases, op, onAction, onClose }: {
    release: string | undefined; releases: readonly ReleaseOption[] | 'loading' | null | undefined; op: BoardOp | null; onAction: (input: BoardActionInput) => void; onClose: () => void;
}) {
    const form = useFormHere('propose-slice');
    const [title, setTitle] = form.field('title', ''), [description, setDescription] = form.field('description', '');
    const [releaseId, setReleaseId] = form.field('release', release ?? '');
    const mine = opFor(op, 'slice.propose');
    const busy = mine?.phase === 'running';
    const ready = title.trim() !== '' && description.trim() !== '' && releaseId !== '';
    return (
        <FormFrame data={{ 'data-tynn-new-form': 'slice' }} op={mine} onClose={() => { form.drop(); onClose(); }} send={{ icon: 'plus', label: 'Propose', busyLabel: 'Proposing…', disabled: !ready }}
            onSubmit={() => { if (!busy && ready) onAction(sentFrom(form, { action: 'slice.propose', ids: {}, body: { title: title.trim(), description: description.trim(), release_id: releaseId } })); }}>
            <input aria-label="Title" placeholder="Title" value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} className={inputClass} autoFocus />
            <textarea aria-label="Description" placeholder="What it does, for whom" rows={3} value={description} disabled={busy} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
            <ReleaseSelect releases={releases} value={releaseId} onChange={setReleaseId} data={{ 'data-tynn-propose-release': '' }} />
        </FormFrame>
    );
}

/**
 * A release's form: "New release" (a title, why it ships, its kind) or editing the release the board is narrowed to (its
 * title, why, what and how; never its kind, which is fixed once it is made). An edit sends only what was filled in.
 */
export function ReleaseForm({ editing, op, onAction, onClose }: {
    editing: ReleaseOption | null; op: BoardOp | null; onAction: (input: BoardActionInput) => void; onClose: () => void;
}) {
    const form = useFormHere('release', editing?.id ?? '');
    const over = useKeptOver(form, 'title', editing?.title ?? ''), { value: title, put: setTitle } = over;
    const [why, setWhy] = form.field('why', '');
    const [kind, setKind] = form.field<'roadmap' | 'hotfix'>('kind', 'roadmap');
    const action = editing ? 'release.edit' : 'release.create';
    const mine = opFor(op, action);
    const busy = mine?.phase === 'running';
    const changedTitle = title.trim() !== '' && title.trim() !== (editing?.title ?? '');
    const ready = editing ? changedTitle || why.trim() !== '' : title.trim() !== '' && why.trim() !== '';
    const send = () => {
        if (busy || !ready) return;
        if (editing) {
            onAction(sentFrom(form, { action, ids: { releaseId: editing.id }, body: { ...(changedTitle ? { title: title.trim() } : {}), ...(why.trim() !== '' ? { why: why.trim() } : {}) } }));
        } else {
            onAction(sentFrom(form, { action, ids: {}, body: { title: title.trim(), why: why.trim(), release_kind: kind } }));
        }
    };
    return (
        <FormFrame data={{ 'data-tynn-release-form': editing ? editing.id : 'new' }} onSubmit={send} op={mine} onClose={() => { form.drop(); onClose(); }}
            send={{ icon: editing ? 'check' : 'plus', label: editing ? 'Save release' : 'Create release', busyLabel: editing ? 'Saving…' : 'Creating…', disabled: !ready }}>
            <input aria-label="Title" placeholder={editing ? editing.title : 'Title, e.g. 0.6.0'} value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} className={inputClass} autoFocus />
            <NewerValue over={over} />
            <textarea aria-label="Why" placeholder={editing ? 'Why it ships (leave empty to keep it)' : 'Why it ships'} rows={2} value={why} disabled={busy} onChange={(e) => setWhy(e.target.value)} className={inputClass} />
            {editing ? null : (
                <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value === 'hotfix' ? 'hotfix' : 'roadmap')} className={inputClass}>
                    <option value="roadmap">Roadmap release</option>
                    <option value="hotfix">Hotfix</option>
                </select>
            )}
        </FormFrame>
    );
}
