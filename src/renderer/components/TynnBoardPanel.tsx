import { Badge, Button, Dropdown, Icon } from '@particle-academy/react-fancy';
import { RELEASE_COLOURS, type ReleaseColour } from '../../core/release-kind.js';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Flash } from './Flash.js';
import { ProposeForm, ReleaseForm, WordButton } from './TynnBoardForms.js';
import { sentFrom, useFormHere, wasSaved, whenDeleted, type KeptForm } from '../kept-forms.js';
import type { PickableRelease } from '../../core/release-picker.js';
import { ReleasePicker } from './ReleasePicker.js';
import { deviceStore } from '../device-store.js';
import { useReleaseList } from '../release-list.js';
import { TynnSlicePanel } from './TynnSlicePanel.js';
import {
    applyBoardChanges,
    BOARD_ACCEPTED_DAYS,
    BOARD_LENSES,
    BoardFollower,
    idsOf,
    initialsOf,
    LANE_GAP,
    laneFirstFor,
    laneFit,
    performBoardAction,
    performClaimThenStart,
    readBoardChoice,
    refusalRule,
    startPlan,
    wipLevel,
    writeBoardChoice,
    type BoardActionInput,
    type BoardCard,
    type BoardChanges,
    type BoardColumnView,
    type BoardDetail,
    type BoardLens,
    type BoardOp,
    type BoardRelease,
    type BoardScope,
    type BoardStep,
    type BoardView,
    type Claimant,
    type LiveState,
    type ReleaseOption,
    type RepositoryOption,
    type TynnBoardHost,
    type TynnBoardState,
} from '../../core/tynn-board.js';

export type { BoardActionInput, TynnBoardHost };

/**
 * THE TYNN TAB'S BOARD: Tynn's PULL board, natively (genie#1295; workspace-ux 0.15.0, PM GC-1 Tynn #1099).
 *
 * Five columns (ready, running, awaiting review, blocked, accepted), each heading its label and count, a counted column
 * showing the WIP count against the repository's limit (it turns at the limit and again over it); Proposed before them, a
 * lane while it is all the board has and else a slim rail that opens in place (Tynn #1126). Each column scrolls its own
 * cards under its header (icon, name, count), as on tynn.ai (Tynn #1810); cards stack from the top at their natural height.
 * The bar offers the repository and the release the board is about (Tynn #1815). A card: its number on its own line, its
 * title as text (two lines at most), no state chip (its column says it), the open Slice's card marked, its release chip (a hotfix in its colour, said in words), who holds it, how long it has run, why it is blocked, its
 * evidence while it waits for review, and the verbs its state has an edge for, as buttons. Nothing is dragged: a card
 * moves only by its verbs. Lenses (mine, needs attention, blocked) narrow the board; Pull next runs the oldest ready Slice
 * as the person; New proposes a Slice. A read-only board offers none of these. A refused verb is said in Tynn's words.
 *
 * The board is live: when it changes on Tynn the tab asks what changed since its cursor and redraws only the cards that
 * changed (core/tynn-board.ts applyBoardChanges keeps every other card and column object; cards are memoised).
 *
 * The Slice evidence panel (accept and reject, with what is missing) is GC-2 (Tynn #1064): a card's detail here is minimal.
 */

export interface TynnBoardPanelProps {
    readonly state: TynnBoardState;
    /** Where the tab is: the repository, the release and lens it is narrowed by, the open card. */
    readonly scope?: BoardScope | undefined;
    readonly onScope: (scope: BoardScope) => void;
    readonly onAction: (input: BoardActionInput) => void;
    readonly onRefresh?: (() => void | Promise<unknown>) | undefined;
    /** Run the last failed action again. */
    readonly onRetry?: (() => void) | undefined;
    /** The project's eligible claimants for the Assign picker: null until asked for, 'loading' while read. */
    readonly claimants?: readonly Claimant[] | 'loading' | null | undefined;
    readonly onLoadClaimants?: (() => void) | undefined;
    /** Following Tynn live (an icon), or not (none). */
    readonly live?: LiveState | undefined;
    /** The project's releases for the propose and move pickers (PM GC-2): null until asked for, 'loading' while read. */
    readonly releases?: readonly ReleaseOption[] | 'loading' | null | undefined;
    /** Why that list could not be read, or null. */
    readonly releasesUnread?: string | null | undefined;
    readonly onLoadReleases?: (() => void) | undefined;
    /** The project's repositories for the picker (Tynn #1815); none while they are not known. */
    readonly repositories?: readonly RepositoryOption[] | undefined;
    /** Whether the release picker offers the shipped ones too. */
    readonly shipped?: boolean | undefined;
    readonly onShipped?: ((on: boolean) => void) | undefined;
    /** Another board was asked for and is not here yet: the one shown stands back. */
    readonly reading?: boolean | undefined;
    /** What was chosen and is no longer in the project, in words; null when nothing is. */
    readonly gone?: string | null | undefined;
}

/** The board's small icon actions: a react-fancy Button (ghost), its look kept (Tynn #1115). */
const iconButtonClass = 'h-auto w-auto rounded p-1 text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)] disabled:opacity-40';

function IconButton({ icon, label, onClick, disabled = false, data }: { icon: string; label: string; onClick: () => void; disabled?: boolean; data: Record<string, string> }) {
    return (
        <Button
            variant="ghost"
            size="xs"
            icon={icon}
            type="button"
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={(e) => { e.stopPropagation(); onClick(); }}
            className={iconButtonClass}
            {...data}
        />
    );
}

/** A Slice verb: an icon named for what it does (the owner: icons over words). */
function VerbButton({ step, onClick, disabled = false }: { step: Pick<BoardStep, 'actionId' | 'label' | 'icon' | 'needsReason'>; onClick: () => void; disabled?: boolean }) {
    return (
        <Button
            variant="ghost"
            size="xs"
            icon={step.icon}
            type="button"
            data-tynn-verb={step.actionId}
            aria-label={step.label}
            title={step.label}
            {...(step.needsReason ? { 'data-tynn-needs-reason': '' } : {})}
            disabled={disabled}
            onClick={(e) => { e.stopPropagation(); onClick(); }}
            className={iconButtonClass}
        />
    );
}

/** A real button that looks like one: the form's submit, with its own in-progress label while it runs. */
function SubmitButton({ icon, label, busyLabel, busy, disabled }: { icon: string; label: string; busyLabel: string; busy: boolean; disabled: boolean }) {
    return (
        <Button
            size="xs"
            color="blue"
            labelClassName="contents"
            type="submit"
            data-tynn-submit=""
            disabled={busy || disabled}
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium"
        >
            <Icon name={busy ? 'loader' : icon} size="xs" className={busy ? 'animate-spin' : ''} />
            {busy ? busyLabel : label}
        </Button>
    );
}

const VERB_WORDS: Record<string, { running: string; done: string }> = {
    'slice.propose': { running: 'Proposing…', done: 'Slice proposed' },
    'slice.claim-start': { running: 'Claiming and running…', done: 'Claimed and running' },
    'slice.unclaim': { running: 'Releasing claim…', done: 'Claim released' },
    'slice.assign': { running: 'Assigning…', done: 'Assigned' },
    'task.start': { running: 'Starting…', done: 'Started' },
    'task.submit': { running: 'Submitting…', done: 'Submitted' },
    'task.done': { running: 'Finishing…', done: 'Done' },
    'task.reopen': { running: 'Reopening…', done: 'Reopened' },
    // The Home's Details save (row H1).
    'details.update': { running: 'Saving…', done: 'Saved' },
    // The Features page's writes (row F1).
    'feature.create': { running: 'Creating feature…', done: 'Feature created' },
    'feature.update': { running: 'Saving…', done: 'Saved' },
    'feature.delete': { running: 'Deleting feature…', done: 'Feature deleted' },
    'domain.create': { running: 'Creating domain…', done: 'Domain created' },
    'domain.update': { running: 'Saving…', done: 'Saved' },
    'domain.delete': { running: 'Deleting domain…', done: 'Domain deleted' },
    'repository.create': { running: 'Adding repository…', done: 'Repository added' },
    'repository.update': { running: 'Saving…', done: 'Saved' },
    'repository.delete': { running: 'Removing repository…', done: 'Repository removed' },
};

/** The claim actions: their progress is said on the board's own line, not in a form. */
const CLAIM_OP = /\.(claim-start|unclaim|assign)$/;

/** Who holds a card: a person's initials or an agent's mark, the name on hover and for a screen reader. */
export function Avatar({ who }: { who: { type: 'user' | 'agent'; id: string; name: string; initials?: string } }) {
    const label = `Claimed by ${who.name}${who.type === 'agent' ? ' (agent)' : ''}`;
    return (
        <span
            data-tynn-claimant={who.id}
            data-tynn-claimant-kind={who.type}
            title={label}
            aria-label={label}
            role="img"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-2)] text-[9px] font-semibold text-[var(--fg-2)]"
        >
            {who.type === 'agent' ? <Icon name="bot" size="xs" /> : (who.initials ?? who.name.charAt(0).toUpperCase())}
        </span>
    );
}

/** A small menu under an icon button (the Run choice, the Assign picker): react-fancy's Dropdown (Tynn #1115). */
const menuItemClass = 'gap-1.5 px-2.5 py-1.5 text-[12px]';
/** Dropdown.Item takes no data-* attributes, so each item's test hook rides on its content. */
const menuItemBody = 'flex min-w-0 items-center gap-1.5';
const menuClass = 'max-h-56 min-w-[10rem] overflow-y-auto';

function MenuTrigger({ icon, label, disabled = false, onOpen, data }: { icon: string; label: string; disabled?: boolean; onOpen?: () => void; data: Record<string, string> }) {
    return (
        <Dropdown.Trigger>
            <Button variant="ghost" size="xs" icon={icon} type="button" aria-label={label} title={label} aria-haspopup="menu" disabled={disabled}
                // Our handler runs before the Dropdown toggles, so aria-expanded still says whether this click OPENS it.
                onClick={(e) => { e.stopPropagation(); if (e.currentTarget.getAttribute('aria-expanded') !== 'true') onOpen?.(); }} className={iconButtonClass} {...data} />
        </Dropdown.Trigger>
    );
}

/** What an action is doing, or how it ended: running, done (a Flash), or Tynn's reason with Retry. */
export function OpLine({ op, onRetry }: { op: BoardOp; onRetry?: (() => void) | undefined }) {
    const words = VERB_WORDS[op.action] ?? { running: 'Working…', done: 'Done' };
    if (op.phase === 'running') {
        return <p data-tynn-op="running" aria-live="polite" className="flex items-center gap-1.5 text-[12px] text-[var(--fg-2)]"><Icon name="loader" size="xs" className="animate-spin" /> {words.running}</p>;
    }
    // Done is a Flash that comes and goes, never a line that pushes the board (the owner, 2026-11-16).
    if (op.phase === 'done') return <Flash note={words.done} attrs={{ 'data-tynn-op': 'done' }} />;
    return (
        <p data-tynn-op="failed" role="alert" className="flex items-center gap-1.5 rounded bg-[var(--warning)]/10 px-2 py-1 text-[12px] text-[var(--warning)]">
            <Icon name="circle-alert" size="xs" />
            <span className="min-w-0 flex-1">{op.reason ?? 'It did not work.'}</span>
            {onRetry ? (
                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-tynn-retry="" onClick={onRetry} className="inline-flex items-center gap-1 rounded border border-current px-1.5 py-0.5 text-[11px] font-medium text-current hover:bg-transparent hover:opacity-80">
                    <Icon name="rotate-ccw" size="xs" /> Retry
                </Button>
            ) : null}
        </p>
    );
}

const inputClass = 'w-full rounded border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-[12px] text-[var(--fg-1)]';

/** Tynn's colour token as Fancy's Badge colour (the theme's palette, never a class here). A token Genie does not know is slate. */
const tokenOf = (colour: string | null | undefined): ReleaseColour => ((RELEASE_COLOURS as readonly string[]).includes(colour ?? '') ? colour as ReleaseColour : 'slate');

/** A card's release: its number in its colour token; a hotfix says so in words. Pressing it narrows the board to it. */
function ReleaseChip({ release, onPick }: { release: BoardRelease; onPick: () => void }) {
    const hotfix = release.kind === 'hotfix';
    const colour = release.colour ?? (hotfix ? 'red' : 'slate');
    const label = `${hotfix ? 'Hotfix' : 'Release'} ${release.number}: show only its Slices`;
    return (
        <Button
            variant="ghost"
            size="xs"
            type="button"
            data-tynn-release={release.kind}
            data-tynn-release-colour={colour}
            title={label}
            aria-label={label}
            onClick={(e) => { e.stopPropagation(); onPick(); }}
            className="rounded-full p-0"
        >
            <Badge size="sm" color={tokenOf(colour)} variant={hotfix ? 'solid' : 'outline'}>
                {release.number}
                {hotfix ? <span className="font-semibold"> Hotfix</span> : null}
            </Badge>
        </Button>
    );
}

/** How long a card has run: hours, or days and hours. */
function ageText(hours: number): string {
    if (hours < 24) return `${hours}h`;
    const d = Math.floor(hours / 24);
    const h = hours % 24;
    return h === 0 ? `${d}d` : `${d}d ${h}h`;
}

const EVIDENCE: ReadonlyArray<{ key: 'pr' | 'merged' | 'gate' | 'review'; icon: string; label: string }> = [
    { key: 'pr', icon: 'git-pull-request', label: 'Pull request' },
    { key: 'merged', icon: 'git-merge', label: 'Merged' },
    { key: 'gate', icon: 'shield-check', label: 'Gate passed' },
    { key: 'review', icon: 'eye', label: 'Reviewed' },
];

function Evidence({ card }: { card: BoardCard }) {
    return (
        <span className="inline-flex items-center gap-0.5">
            {EVIDENCE.map(({ key, icon, label }) => {
                const met = key === 'pr' ? card.evidence.pr !== null : card.evidence[key];
                const words = `${label}: ${met ? 'yes' : 'not yet'}`;
                return (
                    <span key={key} data-tynn-evidence={key} data-met={met ? 'true' : 'false'} title={words} aria-label={words} role="img" className={met ? 'text-[var(--success)]' : 'text-[var(--fg-4)]'}>
                        <Icon name={icon} size="xs" />
                    </span>
                );
            })}
        </span>
    );
}

/** A verb Tynn wants a reason for: the reason, asked in place, then sent. */
function ReasonForm({ step, on, onSend, onClose }: { step: BoardStep; on: string; onSend: (reason: string, form: KeptForm) => void; onClose: () => void }) {
    const form = useFormHere(`why ${step.actionId}`, on);
    const [reason, setReason] = form.field('reason', '');
    return (
        <form
            data-tynn-reason-form={step.actionId}
            onSubmit={(e) => { e.preventDefault(); if (reason.trim() !== '') onSend(reason.trim(), form); }}
            className="flex flex-col gap-1"
        >
            <input aria-label={`Why: ${step.label}`} placeholder={`Why? (${step.label})`} value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} autoFocus />
            <div className="flex items-center justify-end gap-1">
                <IconButton icon="x" label="Cancel" onClick={() => { form.drop(); onClose(); }} data={{ 'data-tynn-cancel': '' }} />
                <SubmitButton icon={step.icon} label={step.label} busyLabel={step.label} busy={false} disabled={reason.trim() === ''} />
            </div>
        </form>
    );
}

/** A ready card's Run, by the project's claim mode (tynn.ai's Claim.jsx): off or mine → Run; required → "Claim and run"; optional → a choice. */
function RunControl({ card, step, claims, onAction }: { card: BoardCard; step: BoardStep; claims: BoardView['claims']; onAction: TynnBoardPanelProps['onAction'] }) {
    const plan = startPlan(card, claims);
    const claimRun = () => onAction({ action: 'slice.claim-start', ids: idsOf(card) });
    const run = () => onAction({ action: step.actionId, ids: idsOf(card) });
    if (plan === 'claim-then-start') return <VerbButton step={{ ...step, actionId: 'slice.claim-start', label: 'Claim and run' }} onClick={claimRun} />;
    if (plan === 'choose') {
        return (
            <Dropdown placement="bottom-end">
                <MenuTrigger icon={step.icon} label={step.label} data={{ 'data-tynn-start-choice': card.id }} />
                <Dropdown.Items className={menuClass}>
                    <Dropdown.Item className={menuItemClass} onClick={claimRun}><span data-tynn-claim-start={card.id} className={menuItemBody}><Icon name="hand" size="xs" /> Claim + Run</span></Dropdown.Item>
                    <Dropdown.Item className={menuItemClass} onClick={run}><span data-tynn-plain-start={card.id} className={menuItemBody}><Icon name="play" size="xs" /> Run</span></Dropdown.Item>
                </Dropdown.Items>
            </Dropdown>
        );
    }
    return <VerbButton step={step} onClick={run} />;
}

/** The Assign picker: the project's eligible claimants (read when first opened), each with their avatar. */
function AssignControl({ card, claimants, onLoadClaimants, onAction }: { card: BoardCard; claimants: TynnBoardPanelProps['claimants']; onLoadClaimants?: (() => void) | undefined; onAction: TynnBoardPanelProps['onAction'] }) {
    // Read the claimants when the picker opens and they are not read yet (closing it, or opening it again once read, asks nothing).
    const load = () => { if (claimants === null || claimants === undefined) onLoadClaimants?.(); };
    return (
        <Dropdown placement="bottom-end">
            <MenuTrigger icon="user-plus" label="Assign to…" onOpen={load} data={{ 'data-tynn-assign': card.id }} />
            <Dropdown.Items className={menuClass}>
                {claimants === 'loading' || claimants === null || claimants === undefined
                    ? <span className="flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] text-[var(--fg-3)]"><Icon name="loader" size="xs" className="animate-spin" /> Loading…</span>
                    : claimants.length === 0
                        ? <span className="px-2.5 py-1.5 text-[12px] text-[var(--fg-3)]">No one can be assigned here</span>
                        : claimants.map((c) => (
                            <Dropdown.Item key={`${c.type}:${c.id}`} className={menuItemClass}
                                onClick={() => onAction({ action: 'slice.assign', ids: idsOf(card), body: { type: c.type, id: c.id } })}>
                                <span data-tynn-assign-to={`${c.type}:${c.id}`} className={menuItemBody}><Avatar who={{ ...c, initials: initialsOf(c.name) }} /> <span className="min-w-0 truncate">{c.name}</span></span>
                            </Dropdown.Item>
                        ))}
            </Dropdown.Items>
        </Dropdown>
    );
}

interface ClaimProps { readonly claims: BoardView['claims']; readonly claimants: TynnBoardPanelProps['claimants']; readonly onLoadClaimants?: (() => void) | undefined }
/** A step Tynn refused on this card: its words and the rule, drawn on the card where it was pressed (PM GC-2). */
interface CardRefusal { readonly words: string; readonly rule: string | null }
type CardProps = { card: BoardCard; scope: BoardScope; readOnly: boolean; onScope: TynnBoardPanelProps['onScope']; onAction: TynnBoardPanelProps['onAction']; claim: ClaimProps; refusal?: CardRefusal | null | undefined; selected?: boolean };

/**
 * A card redraws when ITS card changed (a live update keeps every other card's object), or the scope or the claim settings
 * change. The handlers are not compared: they act on the tab's current scope through a ref.
 */
const Card = memo(CardView, (a: CardProps, b: CardProps) => a.card === b.card && a.readOnly === b.readOnly && a.scope.focus === b.scope.focus
    && a.scope.release === b.scope.release && a.scope.lens === b.scope.lens && a.scope.repo === b.scope.repo
    && a.claim.claims === b.claim.claims && a.claim.claimants === b.claim.claimants && a.refusal === b.refusal && a.selected === b.selected);

function CardView({ card, scope, readOnly, onScope, onAction, claim, refusal = null, selected = false }: CardProps) {
    const [asking, setAsking] = useState<BoardStep | null>(null);
    const act = (step: BoardStep) => (step.needsReason ? setAsking(step) : onAction({ action: step.actionId, ids: idsOf(card) }));
    const showEvidence = card.state === 'awaiting_review' || card.state === 'accepted';
    // Narrowed to one release, every card would repeat it: the chip shows when the board shows several (a hotfix always).
    const showRelease = card.release !== null && (scope.release === undefined || card.release.kind === 'hotfix');
    const meta = showRelease || card.holder !== null || card.ageHours !== null || card.attempts > 1 || showEvidence;
    // No state chip (Tynn #1126): a card's state is the column it sits in.
    return (
        <div data-tynn-card={card.id} data-tynn-card-state={card.state} {...(selected ? { 'aria-current': 'true' as const } : {})}
            className={`flex flex-col gap-1 rounded-md border bg-[var(--bg-1)] px-2.5 py-2 text-[12px] shadow-sm transition-colors ${selected ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]' : 'border-[var(--border-1)] hover:border-[var(--fg-4)]'}`}>
            {/* THE NUMBER ON ITS OWN LINE (Tynn #676): beside the title it never shrank, so the title wrapped every word or two. */}
            {card.number !== null ? <span data-tynn-card-label="" title={card.number} className="truncate font-mono text-[11px] text-[var(--fg-3)]">{card.number}</span> : null}
            {/* `transition-colors`: a Button's own transition also takes the time it is seen in, and a card is given the focus in the moment the board is shown again. */}
            <Button variant="ghost" size="xs" type="button" data-tynn-open={card.id} title={card.title} onClick={() => onScope({ ...scope, focus: `slice:${card.id}` })} labelClassName="contents" className="h-auto min-w-0 justify-start rounded-none p-0 transition-colors text-left text-[12px] font-medium text-[var(--fg-1)] hover:bg-transparent hover:underline">
                <span data-tynn-card-title={card.id} className="line-clamp-2 min-w-0 whitespace-normal break-words leading-snug">{card.title}</span>
            </Button>
            {meta ? (
                <div className="flex flex-wrap items-center gap-1 text-[11px] text-[var(--fg-3)]">
                    {showRelease ? <ReleaseChip release={card.release!} onPick={() => onScope({ ...without(scope, 'focus'), release: card.release!.id })} /> : null}
                    {card.holder !== null ? <Avatar who={card.holder} /> : null}
                    {card.ageHours !== null ? <span data-tynn-age={String(card.ageHours)} title={`Running for ${card.ageHours} hours`}>{ageText(card.ageHours)}</span> : null}
                    {card.attempts > 1 ? <span data-tynn-attempts={String(card.attempts)} title={`${card.attempts} run attempts`}>×{card.attempts}</span> : null}
                    {showEvidence ? <Evidence card={card} /> : null}
                </div>
            ) : null}
            {card.blockedReason !== null ? <p data-tynn-blocked-reason="" className="flex items-start gap-1 text-[11px] text-[var(--warning)]"><Icon name="ban" size="xs" className="mt-0.5 shrink-0" /> <span>{card.blockedReason}</span></p> : null}
            {asking !== null && !readOnly ? (
                <ReasonForm step={asking} on={card.id} onClose={() => setAsking(null)} onSend={(reason, form) => { setAsking(null); onAction(sentFrom(form, { action: asking.actionId, ids: idsOf(card), body: { reason } })); }} />
            ) : !readOnly ? (
                <div className="flex flex-wrap items-center justify-end gap-0.5">
                    {card.verbs.map((step) => (step.verb === 'run'
                        ? <RunControl key={step.verb} card={card} step={step} claims={claim.claims} onAction={onAction} />
                        : <VerbButton key={step.verb} step={step} onClick={() => act(step)} />))}
                    {card.holder?.mine === true ? <VerbButton step={{ actionId: 'slice.unclaim', label: 'Release claim', icon: 'hand', needsReason: false }} onClick={() => onAction({ action: 'slice.unclaim', ids: idsOf(card) })} /> : null}
                    {claim.claims?.canAssign === true && card.state !== 'accepted' ? <AssignControl card={card} claimants={claim.claimants} onLoadClaimants={claim.onLoadClaimants} onAction={onAction} /> : null}
                </div>
            ) : null}
            {refusal ? (
                <p data-tynn-card-refused="" role="alert" className="flex flex-col gap-0.5 rounded bg-[var(--warning)]/10 px-1.5 py-1 text-[11px] text-[var(--warning)]">
                    <span>{refusal.words}</span>
                    {refusal.rule ? <span data-tynn-card-refused-rule="" className="text-[var(--fg-3)]">Rule: <code>{refusal.rule}</code></span> : null}
                </p>
            ) : null}
        </div>
    );
}

const WIP_LOOK: Readonly<Record<'under' | 'at' | 'over', string>> = {
    under: 'rounded bg-[var(--bg-2)] px-1.5 text-[var(--fg-2)]',
    at: 'rounded bg-[var(--warning)]/15 px-1.5 text-[var(--warning)]',
    over: 'rounded bg-[var(--danger,#dc2626)]/15 px-1.5 text-[var(--danger,#dc2626)]',
};

/** "A", "A and B", "A, B and C". */
function listed(words: readonly string[]): string {
    return words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/**
 * The board's ONE WIP meter (the review of shot 02): Tynn's count against the limit, beside the lenses — never repeated per
 * column, since it is one number for the board. Its title says which columns count and that hotfix Slices do not.
 */
function WipMeter({ view }: { view: BoardView }) {
    const level = wipLevel(view.wip);
    if (level === null || view.wip === null) return null;
    const label = (key: string) => view.columns.find((c) => c.key === key)?.label ?? key;
    const title = `Work in progress: ${view.wip.count} of ${view.wip.limit}. Counts ${listed(view.wip.counts.map(label))}; hotfix Slices do not count.`;
    return <span data-tynn-wip-meter={level} title={title} className={`text-[11px] font-medium tabular-nums ${WIP_LOOK[level]}`}>{`WIP ${view.wip.count}/${view.wip.limit}`}</span>;
}

/** A lane: one of the board's state columns, or Proposed drawn as one (Tynn #1126). */
type LaneView = Omit<BoardColumnView, 'key'> & { readonly key: BoardColumnView['key'] | 'proposed' };

/** Each state's icon, as tynn.ai's board draws it (Board.jsx COLUMN_ICONS). */
const COLUMN_ICON: Readonly<Record<string, string>> = {
    proposed: 'lightbulb', ready: 'circle-dot', running: 'circle-play', awaiting_review: 'eye', blocked: 'octagon-alert', accepted: 'circle-check',
};

/** No lens shows an accepted Slice: each asks for work somebody holds, or that waits. */
const NEVER_ACCEPTED: Readonly<Record<BoardLens, string>> = { mine: 'Nobody holds an accepted Slice', attention: 'An accepted Slice needs no attention', blocked: 'An accepted Slice is not blocked' };
/** What an empty column says, in tynn.ai's words: Accepted looks back only so many days, and only at what the board is narrowed to. */
const emptyColumn = (key: string, { release, lens }: BoardScope): string => (key !== 'accepted' ? 'No Slices'
    : lens !== undefined ? NEVER_ACCEPTED[lens] : `No Slice ${release !== undefined ? 'of this release ' : ''}was accepted in the last ${BOARD_ACCEPTED_DAYS} days`);

function Column({ column, view, scope, onScope, onAction, claim, lane, refusal, selected, action = null }: {
    column: LaneView; view: BoardView; scope: BoardScope; onScope: TynnBoardPanelProps['onScope']; onAction: TynnBoardPanelProps['onAction']; claim: ClaimProps;
    /** The lane's width when the row is measured (laneFit): every lane the same, whole lanes only. */
    lane: number | null; refusal: { readonly on: string; readonly shown: CardRefusal } | null;
    /** The open Slice's id (its card is marked). */
    selected: string | null;
    /** A control at the header's end (Proposed's collapse). */
    action?: ReactNode;
}) {
    return (
        <section data-tynn-column={column.key} {...(column.counted ? { 'data-tynn-counted': '' } : {})}
            style={lane !== null ? { flex: `0 0 ${lane}px`, minWidth: 0 } : undefined}
            className="flex min-h-0 min-w-[200px] flex-1 basis-0 snap-start flex-col rounded-md bg-[var(--bg-2)]">
            {/* THE HEADER STAYS while the cards scroll under it (Tynn #1126): icon, name, count. */}
            <h3 className="flex shrink-0 items-center gap-1.5 rounded-t-md bg-[var(--bg-2)] px-2 pb-1.5 pt-2 text-[12px] font-medium text-[var(--fg-2)]">
                <span data-tynn-column-glyph={column.key} className="inline-flex shrink-0 text-[var(--fg-3)]"><Icon name={COLUMN_ICON[column.key] ?? 'circle-dot'} size="xs" /></span>
                <span className="min-w-0 truncate">{column.label}</span>
                <span data-tynn-column-count={String(column.count)} className="shrink-0 rounded bg-[var(--bg-1)] px-1.5 text-[11px] tabular-nums text-[var(--fg-3)]">{column.count}</span>
                {column.key === 'accepted' ? <span data-tynn-accepted-window="" className="min-w-0 truncate text-[11px] font-normal text-[var(--fg-3)]">{`last ${BOARD_ACCEPTED_DAYS} days`}</span> : null}
                {column.counted ? <span title="Counts toward WIP" className="text-[var(--fg-4)]"><Icon name="gauge" size="xs" /></span> : null}
                {action !== null ? <span className="ml-auto inline-flex">{action}</span> : null}
            </h3>
            {/* A stop of its own for the keyboard, so that the arrows scroll it (Tynn #1810). */}
            <div data-tynn-column-cards="" role="group" aria-label={`${column.label}: ${column.count}`} tabIndex={0}
                className="flex min-h-0 flex-1 flex-col justify-start gap-1.5 overflow-y-auto overscroll-y-contain rounded-b-md px-2 pb-2 pt-0.5 outline-none [scrollbar-width:thin] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] [&>*]:shrink-0">
                {column.cards.length === 0
                    ? <p data-tynn-empty={column.key} className="py-2 text-center text-[11px] text-[var(--fg-4)]">{emptyColumn(column.key, scope)}</p>
                    : column.cards.map((c) => <Card key={c.id} card={c} scope={scope} readOnly={view.readOnly} onScope={onScope} onAction={onAction} claim={claim} selected={selected === c.id} refusal={refusal?.on === c.id ? refusal.shown : null} />)}
            </div>
        </section>
    );
}

/**
 * Which repository the board is about, as tynn.ai's picker offers it (Tynn #1815): all of them, or one by its name. The chosen
 * one is written out; a long name of another is cut, and whole in its tooltip.
 */
function RepoPicker({ repositories, chosen, onPick }: { repositories: readonly RepositoryOption[]; chosen: string | null; onPick: (id: string | null) => void }) {
    const strip = useRef<HTMLSpanElement | null>(null);
    // The chosen one is in view, also when more of them than fit stand before it.
    useLayoutEffect(() => {
        const el = strip.current, on = el?.querySelector<HTMLElement>('[aria-pressed="true"]');
        if (!el || !on) return;
        const a = el.getBoundingClientRect(), b = on.getBoundingClientRect();
        if (b.left < a.left) el.scrollLeft -= a.left - b.left + 4;
        else if (b.right > a.right) el.scrollLeft += b.right - a.right + 4;
    }, [chosen, repositories]);
    const one = (id: string | null, icon: string, name: string, title: string) => (
        <Button key={id ?? 'all'} variant="ghost" size="sm" type="button" icon={icon} data-tynn-repo-pick={id ?? 'all'} aria-pressed={chosen === id} title={title} onClick={() => { if (chosen !== id) onPick(id); }}
            labelClassName={chosen === id ? 'whitespace-nowrap' : 'max-w-[18ch] truncate'} className={`shrink-0 ${toggleClass(chosen === id)}`}>{name}</Button>
    );
    return (
        <span ref={strip} role="group" aria-label="Repository" data-tynn-repo-picker="" className="flex min-w-0 max-w-full shrink grow-0 basis-auto items-center gap-0.5 overflow-x-auto rounded-md border border-[var(--border-1)] p-0.5 [scrollbar-width:thin]">
            {one(null, 'layers', 'All', 'All repositories')}
            {repositories.map((r) => one(r.id, 'git-branch', r.name.split('/').pop() ?? r.name, r.name))}
        </span>
    );
}

type PickersProps = Pick<TynnBoardPanelProps, 'scope' | 'onScope' | 'releases' | 'releasesUnread' | 'onLoadReleases' | 'repositories' | 'shipped' | 'onShipped'>;
/** What the board is about, in two parts of its bar: there with a board and without one that could be read, so that another can always be chosen (Tynn #1815). */
function PickRepository({ scope = {}, onScope, repositories = [] }: PickersProps) {
    return repositories.length > 1 ? <RepoPicker repositories={repositories} chosen={scope.repo ?? null} onPick={(id) => onScope({ ...without(scope, 'repo', 'focus'), ...(id !== null ? { repo: id } : {}) })} /> : null;
}
function PickRelease({ scope = {}, onScope, releases, releasesUnread, onLoadReleases, shipped = false, onShipped, carried }: PickersProps & { /** The release as a card on the board has it, for one the list does not. */ carried?: () => BoardRelease | null | undefined }) {
    const offered = Array.isArray(releases) ? releases : [];
    // The chosen release as the list has it (shipped since, too), else as a card on the board does.
    const card = carried?.();
    const chosen: Pick<PickableRelease, 'id' | 'number' | 'title' | 'kind'> | null = scope.release === undefined ? null
        : offered.find((r) => r.id === scope.release) ?? { id: scope.release, number: card?.number ?? '', title: card ? '' : 'One release', ...(card ? { kind: card.kind } : {}) };
    return (
        <ReleasePicker all releases={offered} chosen={chosen} shipped={shipped} loading={releases === 'loading'} unread={releasesUnread} onOpen={onLoadReleases}
            onPick={(id) => onScope({ ...without(scope, 'release', 'focus'), ...(id !== null ? { release: id } : {}) })} onShipped={(on) => onShipped?.(on)} />
    );
}

/** Proposed, collapsed: a slim rail before the lanes (its icon, its count, its name) that opens it as a lane. */
function ProposedRail({ count, onOpen }: { count: number; onOpen: () => void }) {
    const label = `Show the ${count} proposed Slice${count === 1 ? '' : 's'}`;
    return (
        <section data-tynn-column="proposed" className="flex w-9 shrink-0 flex-col items-center self-start rounded-md bg-[var(--bg-2)]">
            <Button variant="ghost" size="xs" type="button" data-tynn-proposed-toggle="" aria-expanded="false" aria-label={label} title={label} onClick={onOpen}
                labelClassName="contents" className="flex h-auto w-full flex-col items-center justify-start gap-2 rounded-md px-0 py-2 text-[12px] font-medium text-[var(--fg-2)] hover:bg-[var(--bg-1)]">
                <span data-tynn-column-glyph="proposed" className="inline-flex text-[var(--fg-3)]"><Icon name={COLUMN_ICON.proposed!} size="xs" /></span>
                <span data-tynn-column-count={String(count)} className="rounded bg-[var(--bg-1)] px-1 text-[11px] tabular-nums text-[var(--fg-3)]">{count}</span>
                <span className="whitespace-nowrap [writing-mode:vertical-rl] rotate-180">Proposed</span>
            </Button>
        </section>
    );
}

/** The live icon: following Tynn, getting there, or reconnecting; nothing when not live. */
export function LiveMark({ live }: { live: LiveState | undefined }) {
    if (live === undefined || live === 'off') return null;
    const look = live === 'live'
        ? { label: 'Live: following Tynn', className: 'text-[var(--success)]', glyph: <Icon name="radio" size="xs" /> }
        : live === 'reconnecting'
            ? { label: 'Reconnecting to Tynn', className: 'text-[var(--warning)]', glyph: <Icon name="wifi-off" size="xs" /> }
            : { label: 'Connecting to Tynn', className: 'text-[var(--fg-3)]', glyph: <Icon name="loader" size="xs" className="animate-spin" /> };
    return <span data-tynn-live={live} role="img" aria-label={look.label} title={look.label} className={`inline-flex p-1 ${look.className}`}>{look.glyph}</span>;
}

const LENS_LABEL: Readonly<Record<BoardLens | 'all', string>> = { all: 'All', mine: 'Mine', attention: 'Needs attention', blocked: 'Blocked' };
const toggleClass = (on: boolean) => `rounded px-1.5 py-0.5 ${on ? 'bg-[var(--bg-2)] text-[var(--fg-1)]' : 'text-[var(--fg-3)] hover:text-[var(--fg-1)]'}`;

/** Drop a key from the scope (`exactOptionalPropertyTypes`: never set to undefined). */
function without(scope: BoardScope, ...keys: Array<keyof BoardScope>): BoardScope {
    const out: Record<string, unknown> = { ...scope };
    for (const k of keys) delete out[k];
    return out as BoardScope;
}

function Board({ state, scope, onScope, onAction, onRefresh, onRetry, claimants, onLoadClaimants, live, releases, releasesUnread, onLoadReleases, repositories = [], shipped = false, onShipped, reading = false, gone = null, proposed }: Omit<TynnBoardPanelProps, 'state' | 'scope'> & { state: Extract<TynnBoardState, { state: 'ready' }>; scope: BoardScope; proposed: ReturnType<typeof useProposed> }) {
    const { view, refused = null, refusedRule = null, refusedOn = null, detail = null, detailRefused = null, op = null } = state;
    // A refused step is drawn on the card it was pressed on, if the board shows that card; else on the board's line.
    const shownIds = useMemo(() => new Set([...view.columns.flatMap((c) => c.cards), ...view.proposed.cards].map((c) => c.id)), [view]);
    const cardRefusal = useMemo(
        () => (refused !== null && refusedOn !== null && shownIds.has(refusedOn) ? { on: refusedOn, shown: { words: refused, rule: refusedRule } } : null),
        [refused, refusedRule, refusedOn, shownIds],
    );
    // WHOLE LANES (the coordinator's GC-2 review): only the lanes row scrolls; it is measured, shows a whole number of lanes
    // at that width (laneFit) and snaps at each lane's start, so the board is never cut mid-lane beside the Slice panel.
    const lanesRef = useRef<HTMLDivElement | null>(null);
    const [lanesWidth, setLanesWidth] = useState(0);
    useLayoutEffect(() => {
        const el = lanesRef.current;
        if (!el) return undefined;
        const measure = () => setLanesWidth(el.clientWidth);
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    // PROPOSED IS A LANE (Tynn #1126): open, or a slim rail before the lanes that opens it in place.
    const [proposedOpen, setProposedOpen] = proposed;
    const lanes = useMemo<readonly LaneView[]>(
        () => (proposedOpen ? [{ key: 'proposed', label: 'Proposed', count: view.proposed.count, counted: false, cards: view.proposed.cards }, ...view.columns] : view.columns),
        [proposedOpen, view.proposed, view.columns],
    );
    const fit = laneFit(lanesWidth, lanes.length);
    // Proposed just opened (by the rail, or with another repository's board): the row comes back to its start, where the lane
    // now is. Scroll snapping would otherwise hold the lane it was on, leaving the new one out of view (the first shots).
    const wasOpen = useRef(proposedOpen);
    useLayoutEffect(() => {
        const opened = proposedOpen && !wasOpen.current;
        wasOpen.current = proposedOpen;
        if (opened && lanesRef.current) lanesRef.current.scrollLeft = 0;
    }, [proposedOpen]);
    // A card's lane is brought into view whole, moving as little as it can: the open card's when it opens (or the lanes are
    // refitted), and the card a step was refused on, so its refusal is read. A re-read or a live update moves nothing.
    const columnsRef = useRef(lanes);
    columnsRef.current = lanes;
    const bringIntoView = useCallback((cardId: string | null) => {
        const el = lanesRef.current;
        const f = laneFit(el?.clientWidth ?? 0, columnsRef.current.length);
        if (!el || !f || cardId === null) return;
        const index = columnsRef.current.findIndex((c) => c.cards.some((k) => k.id === cardId));
        if (index < 0) return;
        const step = f.lane + LANE_GAP;
        const left = laneFirstFor(index, Math.round(el.scrollLeft / step), f.shown, columnsRef.current.length) * step;
        if (typeof el.scrollTo === 'function') el.scrollTo({ left });
        else el.scrollLeft = left;
    }, []);
    const focusId = detail?.id ?? null;
    useEffect(() => { bringIntoView(focusId); }, [bringIntoView, focusId, fit?.lane, fit?.shown]);
    const refusedCard = cardRefusal?.on ?? null;
    useEffect(() => { bringIntoView(refusedCard); }, [bringIntoView, refusedCard]);
    // Held across renders, so a live update does not hand every card a new claim object (and redraw them all).
    const claimRef = useRef<ClaimProps | null>(null);
    if (claimRef.current === null || claimRef.current.claims !== view.claims || claimRef.current.claimants !== claimants) claimRef.current = { claims: view.claims, claimants, onLoadClaimants };
    const claim = claimRef.current;
    const claimOp = op !== null && CLAIM_OP.test(op.action) ? op : null;
    const proposeOp = op !== null && op.action === 'slice.propose' ? op : null;
    const [composing, setComposing] = useState(proposeOp !== null && proposeOp.phase !== 'done');
    // A release's form: a new one, or the one the board is narrowed to (PM GC-2).
    const releaseOp = op !== null && (op.action === 'release.create' || op.action === 'release.edit') ? op : null;
    const [releaseForm, setReleaseForm] = useState<'new' | 'edit' | null>(null);
    // A propose (or a release's save) that worked closes its form; the board re-read shows what changed.
    const lastPhase = useRef(proposeOp?.phase);
    useEffect(() => {
        if (proposeOp?.phase === 'done' && lastPhase.current !== 'done') setComposing(false);
        lastPhase.current = proposeOp?.phase;
    }, [proposeOp?.phase]);
    const lastReleasePhase = useRef(releaseOp?.phase);
    useEffect(() => {
        if (releaseOp?.phase === 'done' && lastReleasePhase.current !== 'done') setReleaseForm(null);
        lastReleasePhase.current = releaseOp?.phase;
    }, [releaseOp?.phase]);
    const editingRelease: ReleaseOption | null = scope.release === undefined ? null
        : (Array.isArray(releases) ? releases.find((r) => r.id === scope.release) : undefined) ?? { id: scope.release, number: '', title: '', status: '', kind: 'roadmap' };
    const lens = scope.lens ?? 'all';
    const pickers = { scope, onScope, releases, releasesUnread, onLoadReleases, repositories, shipped, onShipped };
    // THE FOCUS GOES WITH THE OPEN SLICE (Tynn #1815): into it where it covers the board, whose card can hold the focus no longer, and
    // back to that card when it is closed, unless the person is somewhere else by then.
    const boardRef = useRef<HTMLDivElement | null>(null);
    const openedFrom = useRef<string | null>(null);
    useLayoutEffect(() => {
        const el = boardRef.current, was = openedFrom.current;
        openedFrom.current = focusId;
        if (el === null) return;
        if (focusId !== null) {
            if (window.getComputedStyle(el).visibility === 'hidden') el.parentElement?.querySelector<HTMLElement>('[data-tynn-detail]')?.focus({ preventScroll: true });
        } else if (was !== null && (document.activeElement === null || document.activeElement === document.body)) {
            [...el.querySelectorAll<HTMLElement>('[data-tynn-open]')].find((card) => card.getAttribute('data-tynn-open') === was)?.focus({ preventScroll: true });
        }
    }, [focusId]);
    const pullNext = () => {
        const next = view.next;
        if (next === null) return;
        const plan = startPlan(next, view.claims);
        onAction(plan === 'claim-then-start' ? { action: 'slice.claim-start', ids: idsOf(next) } : { action: 'slice.run', ids: idsOf(next) });
    };
    return (
        // Too narrow for both, the open Slice stands over the board, which keeps its width and with it each column's place.
        <div className="@container relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <div ref={boardRef} data-tynn-board="pull" className={`${detail ? '@max-[36rem]:invisible ' : ''}flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden p-3`}>
                {/* Nothing here comes, goes or changes its width when a release is chosen (Tynn #1815): under the pointer everything stays. */}
                <div data-tynn-bar="" className="flex flex-col gap-2 text-[12px]">
                <div className="flex flex-wrap items-center gap-2 @min-[36rem]:flex-nowrap">
                    {repositories.length > 1 ? <PickRepository {...pickers} /> : view.repository !== null ? (
                        <span className="flex items-center gap-1">
                            <Button variant="ghost" size="sm" type="button" data-tynn-repo-all="" onClick={() => onScope(without(scope, 'repo', 'focus'))} className="text-[var(--fg-3)] hover:text-[var(--fg-1)]">All repositories</Button>
                            <Icon name="chevron-right" size="xs" />
                            <span data-tynn-repo={view.repository.id} className="font-medium text-[var(--fg-1)]">{view.repository.name}</span>
                        </span>
                    ) : <span data-tynn-repo="all" className="font-medium text-[var(--fg-1)]">All repositories</span>}
                    <span className="ml-auto flex shrink-0 items-center gap-1">
                        {proposeOp && proposeOp.phase === 'done' && !composing ? <OpLine op={proposeOp} /> : null}
                        {!view.readOnly ? <IconButton icon="plus" label="Propose a Slice" disabled={composing} onClick={() => { setComposing(true); onLoadReleases?.(); }} data={{ 'data-tynn-new': 'slice' }} /> : null}
                        {!view.readOnly ? <IconButton icon="pencil" label={scope.release === undefined ? 'Edit a release: choose it first' : 'Edit this release'} disabled={scope.release === undefined} onClick={() => { setReleaseForm('edit'); onLoadReleases?.(); }} data={{ 'data-tynn-release-edit': '' }} /> : null}
                        {!view.readOnly ? <WordButton icon="rocket" label="New release" word="Release" disabled={releaseForm !== null} onClick={() => setReleaseForm('new')} data={{ 'data-tynn-new-release': '' }} /> : null}
                        <LiveMark live={live} />
                        {onRefresh ? <IconButton icon="refresh-cw" label="Refresh" onClick={onRefresh} data={{ 'data-tynn-refresh': '' }} /> : null}
                    </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <PickRelease {...pickers} carried={() => [...view.columns.flatMap((c) => c.cards), ...view.proposed.cards].find((c) => c.release?.id === scope.release)?.release} />
                    <span role="group" aria-label="Lens" className="flex items-center gap-0.5">
                        {(['all', ...BOARD_LENSES] as const).map((l) => (
                            <Button key={l} variant="ghost" size="sm" type="button" data-tynn-lens={l} aria-pressed={lens === l} onClick={() => onScope(l === 'all' ? without(scope, 'lens') : { ...scope, lens: l })} className={toggleClass(lens === l)}>{LENS_LABEL[l]}</Button>
                        ))}
                    </span>
                    <WipMeter view={view} />
                    {view.readOnly ? <span data-tynn-read-only="" title="You can read this board but not change it" className="inline-flex items-center gap-1 text-[var(--fg-3)]"><Icon name="eye" size="xs" /> Read only</span> : null}
                    {view.repositoryId !== null && !view.readOnly ? (
                        <span className="ml-auto flex min-w-0 flex-[0_1_22rem] justify-end">
                            {view.next !== null ? (
                                <Button size="sm" color="violet" type="button" icon="play" data-tynn-pull-next={view.next.id} title={`Run ${view.next.number ?? ''} ${view.next.title}`.trim()} onClick={pullNext}
                                    labelClassName="truncate" className="max-w-[22rem]">
                                    Pull next: {view.next.number} {view.next.title}
                                </Button>
                            ) : <span data-tynn-pull-none="" className="text-[var(--fg-3)]">Nothing to pull</span>}
                        </span>
                    ) : null}
                </div>
                </div>
                {gone !== null ? <p data-tynn-gone="" role="status" className="rounded bg-[var(--bg-2)] px-2 py-1 text-[12px] text-[var(--fg-1)]">{gone}</p> : null}
                {claimOp ? <OpLine op={claimOp} onRetry={onRetry} /> : null}
                {refused && cardRefusal === null ? (
                    <p data-tynn-board-refused="" role="alert" className="flex flex-wrap items-center gap-x-2 rounded bg-[var(--warning)]/10 px-2 py-1 text-[12px] text-[var(--warning)]">
                        <span>{refused}</span>
                        {refusedRule ? <span data-tynn-board-refused-rule="" className="text-[11px] text-[var(--fg-3)]">Rule: <code>{refusedRule}</code></span> : null}
                    </p>
                ) : null}
                {detailRefused ? <p data-tynn-detail-refused="" role="alert" className="rounded bg-[var(--warning)]/10 px-2 py-1 text-[12px] text-[var(--warning)]">{detailRefused}</p> : null}
                {composing && !view.readOnly ? <ProposeForm release={scope.release} releases={releases} op={proposeOp} onAction={onAction} onClose={() => setComposing(false)} /> : null}
                {releaseForm !== null && !view.readOnly ? <ReleaseForm key={releaseForm} editing={releaseForm === 'edit' ? editingRelease : null} op={releaseOp} onAction={onAction} onClose={() => setReleaseForm(null)} /> : null}
                {/* THE LANES TAKE THE HEIGHT THAT IS LEFT, and each scrolls by itself (Tynn #1810). On a low window they keep their
                    least height and the board scrolls to them. */}
                <div aria-busy={reading} className={`flex min-h-[16rem] min-w-0 flex-1 items-start gap-2 transition-opacity ${reading ? 'opacity-50' : ''}`}>
                    {/* Proposed, collapsed, is a rail before the lanes: it is not one of the lanes the row fits and snaps. */}
                    {!proposedOpen ? <ProposedRail count={view.proposed.count} onOpen={() => setProposedOpen(true)} /> : null}
                    <div ref={lanesRef} data-tynn-lanes="" className="flex min-h-0 min-w-0 flex-1 snap-x snap-mandatory items-stretch gap-2 self-stretch overflow-x-auto overflow-y-hidden">
                        {lanes.map((col) => (
                            <Column key={col.key} column={col} view={view} scope={scope} onScope={onScope} onAction={onAction} claim={claim} lane={fit?.lane ?? null} refusal={cardRefusal} selected={detail?.id ?? null}
                                action={col.key === 'proposed'
                                    ? <IconButton icon="chevrons-left" label="Collapse Proposed" onClick={() => setProposedOpen(false)} data={{ 'data-tynn-proposed-toggle': '', 'aria-expanded': 'true' }} />
                                    : null} />
                        ))}
                    </div>
                </div>
            </div>
            {detail ? <TynnSlicePanel key={detail.id} detail={detail} readOnly={view.readOnly} op={op} releases={releases} onLoadReleases={onLoadReleases} onAction={onAction} onClose={() => onScope(without(scope, 'focus'))} /> : null}
        </div>
    );
}

/** The board could not be read: why, a way to try again, and the pickers, for another board may be read. */
function Unread({ reason, onRefresh, ...pickers }: PickersProps & { reason: string; onRefresh: TynnBoardPanelProps['onRefresh'] }) {
    const [trying, setTrying] = useState(false);
    const again = async () => { setTrying(true); try { await onRefresh?.(); } finally { setTrying(false); } };
    return (
        <div className="@container flex min-w-0 flex-1 flex-col gap-2 p-3 text-[12px]">
            <PickRepository {...pickers} />
            <div className="flex"><PickRelease {...pickers} /></div>
            <div className="flex flex-wrap items-center gap-2">
                <p data-tynn-board-state="error" role="alert" className="text-[var(--warning)]">{reason}</p>
                {onRefresh ? <Button size="sm" type="button" icon="refresh-cw" data-tynn-board-again="" loading={trying} onClick={() => { void again(); }}>Try again</Button> : null}
            </div>
        </div>
    );
}

/**
 * Whether Proposed is open, for each repository's board (Tynn #1815, as on tynn.ai). Decided by what is in it only when that board is
 * first seen, open when nothing is in its flow; from then on it is as the person has it, whatever release or lens is chosen and
 * whatever moves, so that no column moves for it. A board first seen narrowed says nothing of the flow: closed.
 */
function useProposed(view: BoardView | null, scope: BoardScope): readonly [boolean, (open: boolean) => void] {
    const [kept, setKept] = useState<Readonly<Record<string, boolean>>>({});
    const key = view?.repositoryId ?? 'all';
    const open = kept[key] ?? (view !== null && scope.release === undefined && scope.lens === undefined && view.columns.every((c) => c.cards.length === 0));
    const put = (now: boolean) => setKept((all) => ({ ...all, [key]: now }));
    if (view !== null && kept[key] === undefined) put(open);
    return [open, put];
}

export function TynnBoardPanel({ state, scope = {}, onScope, onAction, onRefresh, onRetry, claimants, onLoadClaimants, live, releases, releasesUnread, onLoadReleases, repositories, shipped, onShipped, reading, gone }: TynnBoardPanelProps) {
    const proposed = useProposed(state.state === 'ready' ? state.view : null, scope);
    if (state.state === 'error') return <Unread reason={state.reason} onRefresh={onRefresh} scope={scope} onScope={onScope} releases={releases} releasesUnread={releasesUnread} onLoadReleases={onLoadReleases} repositories={repositories} shipped={shipped} onShipped={onShipped} />;
    if (state.state === 'ready') return <Board proposed={proposed} state={state} scope={scope} onScope={onScope} onAction={onAction} onRefresh={onRefresh} onRetry={onRetry} claimants={claimants} onLoadClaimants={onLoadClaimants} live={live} releases={releases} releasesUnread={releasesUnread} onLoadReleases={onLoadReleases} repositories={repositories} shipped={shipped} onShipped={onShipped} reading={reading} gone={gone} />;
    const line = state.state === 'loading'
        ? <><Icon name="loader" size="xs" /> Reading Tynn…</>
        : state.state === 'not-linked'
            ? 'This workspace has no Tynn project.'
            : state.reason;
    return <p data-tynn-board-state={state.state} className="flex items-center gap-1.5 p-4 text-[12px] text-[var(--fg-3)]">{line}</p>;
}

/** The board's writes report their progress (propose, claim, assign, and PM GC-2's accept, reject, edit, move, create); a step keeps the refused line. */
const REPORTS_PROGRESS = /\.(propose|claim-start|unclaim|assign|accept|reject|edit|move|create|delete)$/;
const scopeKey = (s: BoardScope) => `${s.repo ?? 'all'}|${s.release ?? ''}|${s.lens ?? ''}`;

/** The tab: keeps the scope, reads the board, acts, and reads it again — a refused verb stays on screen in Tynn's words. */
export function TynnBoardTab({ workspaceId, host }: { workspaceId: string; host: TynnBoardHost }) {
    // The repository and the release chosen here last are what the board opens on (Tynn #1815).
    const [kept] = useState(() => readBoardChoice(deviceStore(), workspaceId));
    const [scope, setScope] = useState<BoardScope>(() => ({ ...(kept.repo ? { repo: kept.repo } : {}), ...(kept.release ? { release: kept.release } : {}) }));
    const scopeRef = useRef(scope);
    scopeRef.current = scope;
    const [shipped, setShipped] = useState(kept.shipped);
    useEffect(() => { writeBoardChoice(deviceStore(), workspaceId, { ...(scope.repo ? { repo: scope.repo } : {}), ...(scope.release ? { release: scope.release } : {}), shipped }); }, [workspaceId, scope.repo, scope.release, shipped]);
    const [state, setState] = useState<TynnBoardState>({ state: 'loading' });
    const [op, setOp] = useState<BoardOp | null>(null);
    const [lastInput, setLastInput] = useState<BoardActionInput | null>(null);
    const [claimants, setClaimants] = useState<readonly Claimant[] | 'loading' | null>(null);
    // The project's releases for the propose and move pickers (PM GC-2), read when a form first needs them.
    const { releases, unread: releasesUnread, load } = useReleaseList(host, workspaceId);
    /** What was chosen and is no longer in the project: said until the person chooses again. */
    const [gone, setGone] = useState<string | null>(null);
    const loadReleases = useCallback(async () => {
        const list = await load();
        // The chosen release is gone from the project: the board is about all of them again, as Tynn's answer already is.
        const chosen = scopeRef.current.release;
        if (list === null || chosen === undefined || list.some((x) => x.id === chosen)) return;
        setScope((s) => (s.release === chosen ? without(s, 'release') : s));
        setGone('That release is no longer in this project. The board shows all releases.');
    }, [load]);
    const [repositories, setRepositories] = useState<readonly RepositoryOption[]>([]);
    useEffect(() => {
        let here = true;
        void loadReleases();
        // Who may not open the project's Details is not told its repositories, and is offered none.
        void host.act(workspaceId, { action: 'repositories.list', ids: {} }).then((r) => { if (here && r.ok) setRepositories(r.repositories ?? []); }, () => undefined);
        return () => { here = false; };
    }, [host, workspaceId, loadReleases]);
    const loadClaimants = useCallback(async () => {
        setClaimants('loading');
        const r = await host.act(workspaceId, { action: 'board.claimants', ids: {} });
        // A list Tynn will not show reads as nobody to assign, never a spinner that does not end.
        setClaimants(r.ok ? (r.claimants ?? []) : []);
    }, [host, workspaceId]);
    // Where the board is up to (its read's cursor, then each applied answer's), and the state as of now.
    const cursorRef = useRef<string | null>(null);
    const stateRef = useRef(state);
    stateRef.current = state;
    const [live, setLive] = useState<LiveState | undefined>(undefined);
    /** Which board the one on screen is. */
    const [shownKey, setShownKey] = useState(scopeKey(scope));
    const read = useCallback(async (at: BoardScope, refused: string | null = null, refusedRule: string | null = null, refusedOn: string | null = null) => {
        const r = await host.read(workspaceId, at);
        // The chosen repository may be gone, and Tynn says no more than it does to somebody signed out: if all of them can be read, that was it.
        // Any other failure says nothing of the repository.
        if (!r.ok && r.state === 'signed-out' && at.repo !== undefined && scopeRef.current === at && (await host.read(workspaceId, without(at, 'repo', 'focus'))).ok) {
            if (scopeRef.current !== at) return;
            // The release may be taken out at the same moment (its list came): only the repository goes here.
            setScope((s) => (s.repo === at.repo ? without(s, 'repo', 'focus') : s));
            setGone('That repository is no longer in this project. The board shows all repositories.');
            return;
        }
        // Another board was asked for while this one was on its way: it is not drawn over that one.
        if (`${scopeKey(at)} ${at.focus ?? ''}` !== `${scopeKey(scopeRef.current)} ${scopeRef.current.focus ?? ''}`) return;
        setShownKey(scopeKey(at));
        if (r.ok) cursorRef.current = r.view.cursor;
        if (r.ok) setState({ state: 'ready', view: r.view, refused, refusedRule, refusedOn, detail: r.detail ?? null, detailRefused: r.detailRefused ?? null });
        else setState(r.state === 'not-linked' ? { state: 'not-linked' } : r.state === 'signed-out' ? { state: 'signed-out', reason: r.reason } : { state: 'error', reason: r.reason });
    }, [host, workspaceId]);
    useEffect(() => { void read(scope); }, [read, scope]);
    const changeScope = (next: BoardScope) => { setOp(null); setGone(null); setScope(next); };
    // LIVE: every ring is a doorbell — ask what changed since the cursor, apply only that. Never the whole board.
    useEffect(() => {
        const { watch, changes } = host;
        if (!watch || !changes) return undefined;
        let detail: BoardDetail | null | undefined;
        let askedFor = '';
        const follower = new BoardFollower({
            cursor: () => cursorRef.current,
            fetch: async (cursor, ids) => {
                askedFor = scopeKey(scopeRef.current);
                const r = await changes(workspaceId, scopeRef.current, cursor, ids);
                if (!r.ok) return { ok: false, state: r.state, reason: r.reason };
                detail = r.detail;
                return { ok: true, changes: r.changes };
            },
            apply: (answer: BoardChanges) => {
                // The person moved to another board while it was out: its answer is not this board's.
                if (askedFor !== scopeKey(scopeRef.current)) return [];
                cursorRef.current = answer.cursor;
                const now = stateRef.current;
                const fresh = detail;
                detail = undefined;
                setState((s) => {
                    if (s.state !== 'ready') return s;
                    const r = applyBoardChanges(s.view, answer);
                    if (r.view === s.view && fresh === undefined) return s;
                    return { ...s, view: r.view, ...(fresh !== undefined && fresh !== null ? { detail: fresh, detailRefused: null } : {}) };
                });
                return now.state === 'ready' ? applyBoardChanges(now.view, answer).missing : [];
            },
            refused: (refusal) => {
                // A dropped connection is not a refusal; the next ring retries. Anything else: the board's own read says why.
                if (refusal.state === 'error') return;
                void read(scopeRef.current);
            },
            schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
        });
        const stop = watch(workspaceId, (signal) => {
            if ('state' in signal) setLive(signal.state);
            else follower.ring(signal.ring.ids, signal.ring.catchUp);
        });
        return () => { stop(); follower.stop(); setLive(undefined); };
    }, [host, workspaceId, read]);
    const act = async (input: BoardActionInput) => {
        const tracked = REPORTS_PROGRESS.test(input.action);
        if (tracked) setLastInput(input);
        const gone = input.action === 'slice.delete' && input.ids.sliceId ? whenDeleted({ record: input.ids.sliceId }) : null;
        const r = input.action === 'slice.claim-start'
            ? await performClaimThenStart(host, workspaceId, 'slice', input.ids, setOp)
            : tracked ? await performBoardAction(host, workspaceId, input, setOp) : await host.act(workspaceId, input);
        if (!r.ok && (r.state === 'not-linked' || r.state === 'signed-out')) {
            setState(r.state === 'not-linked' ? { state: 'not-linked' } : { state: 'signed-out', reason: r.reason });
            return;
        }
        if (r.ok) { wasSaved(input); gone?.(); }
        // A release made or changed: the pickers read the list again.
        if (r.ok && input.action.startsWith('release.')) void loadReleases();
        // A deleted Slice is gone: its panel closes and the board is read without it (the scope's own read), never asked for.
        if (r.ok && input.action === 'slice.delete' && scopeRef.current.focus !== undefined) {
            setScope(without(scopeRef.current, 'focus'));
            return;
        }
        // A tracked action's failure is said by its own line (with Retry); a verb's keeps the board's refused line.
        // ...drawn on the card it was pressed on (its Slice), where the person is looking.
        await read(scopeRef.current, r.ok || tracked ? null : r.reason, r.ok || tracked ? null : refusalRule(r), r.ok || tracked ? null : (input.ids.sliceId ?? null));
    };
    const shown: TynnBoardState = state.state === 'ready' ? { ...state, op } : state;
    return (
        <TynnBoardPanel
            state={shown}
            scope={scope}
            onScope={changeScope}
            onAction={(input) => { void act(input); }}
            onRefresh={() => Promise.all([read(scope), loadReleases()])}
            onRetry={lastInput ? () => { void act(lastInput); } : undefined}
            claimants={claimants}
            onLoadClaimants={() => { void loadClaimants(); }}
            live={live}
            releases={releases}
            releasesUnread={releasesUnread}
            onLoadReleases={() => { void loadReleases(); }}
            repositories={repositories}
            shipped={shipped}
            onShipped={setShipped}
            reading={shownKey !== scopeKey(scope)}
            gone={gone}
        />
    );
}
