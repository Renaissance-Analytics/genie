import { Button, Icon, Input, Popover, Select } from '@particle-academy/react-fancy';
import { useEffect, useState, type ReactNode } from 'react';
import { ACTIVITY_KINDS, activityContext, activityGridTemplate, activityTabCounts, activityView, fitActivityColumns, type ActivityColumn, type ActivityEvent, type ActivityFilter, type ActivityKind, type ActivityNeeds, type Waiting } from '../../core/activity.js';
import { shortDateTime } from '../../core/clock-words.js';
import { colourState, shownState, type AgentRow } from '../../core/dashboard-view.js';
import type { DeckItem } from '../../core/deck.js';
import { cueAge, cueSubject, type SoundCue } from '../../core/sound-cues.js';
import { withoutGone } from '../../core/waiting.js';
import { agentStatusStyle } from '../agent-status-color.js';
import { rowHandled, useSoundCues, type CueHandled } from '../sound-cues-context.js';
import { useNow } from '../use-now.js';
import { useOnlyLook } from '../only-look.js';
import { HostButton } from './HostButton.js';
import { NameWithEnd } from './NameWithEnd.js';
import { WorkspaceSwatch } from '../workspace-colors.js';
import { ProviderLogo } from './ProviderLogo.js';
import { SaidAt } from './SaidAt.js';
import { CueDetail, CueIcon, HandledChip, inPlace } from './SoundCues.js';

/**
 * THE DASHBOARD'S ACTIVITY TAB (Tynn #1134; the owner, 2026-12-18: "Add an Activity tab to the dashboard that shows these with
 * better context and in rows, not a little box at the top of the main dashboard view"). Mockup A, the one he picked: one
 * 32 px row per event, in the Agents table's row height — unseen dot, When, Agent, Workspace, What happened, Context, Actions
 * (Open, Clear) — under day lines, seen rows dimmed; kind chips with counts, a workspace filter and Clear all above, the
 * totals below. What needs the person has a coloured edge, a tint and a badge, and its one action in the row; "Needs you first"
 * puts those above the rest, "Unseen only" leaves out what was seen, and Search keeps the rows that hold the words.
 *
 * The rows are the window's one record of what sounded (SoundCuesContext, core/sound-cues.ts) and every rule is
 * core/activity.ts; this file only draws. It is the HISTORY: what needs the person keeps its toast and its attention count
 * (Tynn #1068), whatever is done here.
 *
 * CLEAR TAKES ROWS OFF THE LIST (Tynn #1481; the owner: "Clear all" must empty it). Seen rows too, and with a filter on only
 * the rows shown. genie-host keeps it for the person; its button works until the rows are gone, or says why they are not.
 */

/** What the tab reads of the Deck: what still waits, and the doors to answer it (the Dashboard's own `waiting`). */
export interface ActivityWaiting {
    readonly items: readonly DeckItem[];
    readonly gone?: ReadonlySet<string> | undefined;
    readonly onOpenItem: (item: DeckItem) => void;
    readonly onAnswer: (item: DeckItem, optionId: string) => void;
}

export interface ActivityTabProps {
    /** The agents' rows (Genie's own included): a row's status dot and provider logo. Absent = names only. */
    rows?: readonly AgentRow[] | undefined;
    /** The workspaces, for their swatch colour. */
    workspaces?: readonly { id: string; path: string; name?: string | undefined; color?: string | undefined }[] | undefined;
    /** What waits on the person; absent = not known here (each cue's own word stands). */
    waiting?: ActivityWaiting | undefined;
    /** The clock ages and day lines are read against; now by default, re-read each minute. */
    now?: number | undefined;
    /** The filter it opens with: All, every workspace, unless said. */
    initialFilter?: Partial<ActivityFilter> | undefined;
    /** The board's width, controlled - for server-side tests (the Dashboard's `boardWidth`). Otherwise the table measures its own. */
    width?: number | undefined;
}

/**
 * The grid every row shares, header and day lines included: mockup A's columns in its proportions, each with a floor, as
 * many of them as fit the board (core/activity.ts fitActivityColumns, Tynn #1141). Genie's chat sits beside the board on
 * every page, so in a 1280 px window the board is ~550 px: there Workspace and Context fold into a second line under the
 * event text instead of being cut to a few letters. The template is set on the table (style), once.
 */
const GRID = 'grid gap-x-3';
/** Room for three digits, whatever it says (the log keeps 500 rows): a number that gets shorter moves nothing beside it. */
const NUMBER = 'inline-block min-w-[3ch] text-left font-mono text-[var(--fg-4)]';
const SUBGRID = 'col-span-full grid grid-cols-subgrid';
const EDGE = 'border-l-2 pl-[18px] pr-5';
const NEEDS_ROW: Readonly<Record<ActivityNeeds['tone'], string>> = {
    warn: 'border-l-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_8%,transparent)]',
    bad: 'border-l-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_8%,transparent)]',
};
const NEEDS_BADGE: Readonly<Record<ActivityNeeds['tone'], string>> = {
    warn: 'bg-[color-mix(in_srgb,var(--warning)_16%,transparent)] text-[var(--warning)]',
    bad: 'bg-[color-mix(in_srgb,var(--danger)_16%,transparent)] text-[var(--danger)]',
};
const ACTION_LABEL: Readonly<Record<ActivityNeeds['action'], string>> = { answer: 'Answer', review: 'Review', retry: 'Retry' };
const ACTION_ICON: Readonly<Record<ActivityNeeds['action'], string>> = { answer: 'message-circle-question', review: 'shield-alert', retry: 'rotate-ccw' };
const COLUMN_LABEL: Readonly<Record<ActivityColumn, string>> = { dot: '', when: 'When', agent: 'Agent', workspace: 'Workspace', what: 'What happened', context: 'Context', actions: 'Actions' };

const KEEPS = 'What needs you keeps its notice and count until it is handled.';

export function ActivityTab({ rows = [], workspaces = [], waiting, now: pinned, initialFilter, width: pinnedWidth }: ActivityTabProps) {
    const { cues, names, onOpen, onClear, onOpenLink, handledOf } = useSoundCues();
    const now = useNow(true, pinned, 60_000);
    const looking = useOnlyLook() !== null;
    const [filter, setFilter] = useState<ActivityFilter>(() => ({ ...initialFilter, kind: initialFilter?.kind ?? 'all', workspace: initialFilter?.workspace ?? 'all' }));
    // The row whose detail is open in place (a security alert's, or one with nowhere to go).
    const [detailId, setDetailId] = useState<string | null>(null);
    const items = waiting ? withoutGone(waiting.items, waiting.gone) : null;
    const still: Waiting = items ? new Map(items.map((i) => [i.id, i])) : null;
    const view = activityView(cues, filter, { now, names, waiting: still });
    const shownIds = view.items.flatMap((i) => (i.type === 'event' ? i.ids : []));
    const searched = (filter.text ?? '').trim();
    const filtered = filter.kind !== 'all' || filter.workspace !== 'all' || filter.unseenOnly === true || searched !== '';
    const rowOf = (id: string | null) => (id === null ? undefined : rows.find((r) => r.id === id));
    const colorOf = (id: string | null) => (id === null ? undefined : workspaces.find((w) => w.id === id)?.color);
    // The table's own width, measured (Tynn #1141): which columns fit. `null` until laid out (and in a server render).
    const [tableEl, setTableEl] = useState<HTMLDivElement | null>(null);
    const [measured, setMeasured] = useState<number | null>(null);
    useEffect(() => {
        if (!tableEl || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver((entries) => { const w = entries[0]?.contentRect.width; if (w) setMeasured(Math.round(w)); });
        observer.observe(tableEl);
        return () => observer.disconnect();
    }, [tableEl]);
    // By everything on the list, not by what the filters leave: the columns stand still while somebody types.
    const acts = activityTabCounts(cues, still).needs > 0;
    const longest = cues.reduce((most, c) => Math.max(most, cueSubject(c, names).length), 0);
    const fit = fitActivityColumns({ width: pinnedWidth ?? measured, actions: acts, longest });
    const has = (c: ActivityColumn) => fit.columns.includes(c);
    const folds = fit.folded.length > 0;
    const handledLines = (cue: SoundCue): CueHandled[] => (cue.about ?? []).map((a) => handledOf?.(a.deckId) ?? null).filter((l): l is CueHandled => l !== null);

    // A needs-you row's one action: Retry answers the notice with its own Retry; Answer and Review open the item where it is
    // answered (its agent's chat, Genie's notice), else what the row is about. A security alert's Review is its detail.
    const act = (row: ActivityEvent, needs: ActivityNeeds): void => {
        const item = row.newest.deckId !== undefined ? still?.get(row.newest.deckId) : undefined;
        if (needs.action === 'retry' && item) waiting?.onAnswer(item, 'retry');
        else if (item) waiting?.onOpenItem(item);
        else if (inPlace(row.newest)) setDetailId(row.newest.id);
        else onOpen?.(row.newest, row.ids);
    };
    /** The action's button; `clicks` false when it sits in the detail's trigger, which opens the detail on its click. */
    // One that may only look opens what there is to read (Tynn #1265): no Answer, no Retry.
    const cta = (row: ActivityEvent, needs: ActivityNeeds, clicks: boolean) => looking && needs.action !== 'review' ? null : (
        // Answer is the primary action (mockup A's filled button): react-fancy's blue, its own colour, not a class over it.
        <Button type="button" size="xs" icon={ACTION_ICON[needs.action]} data-activity-act={needs.action}
            {...(needs.action === 'answer' ? { color: 'blue' as const } : {})}
            {...(clicks ? { onClick: () => act(row, needs) } : {})}
            className={`h-[22px] px-[7px] text-[11.5px] ${needs.action === 'answer' ? 'font-medium' : ''}`}>
            {ACTION_LABEL[needs.action]}
        </Button>
    );

    return (
        <div data-activity="" className="flex min-h-0 flex-col">
            <div data-activity-filters="" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-1)] px-5 py-2.5">
                {/* Too narrow for one line, the kinds go on to a second, each whole; the lines between them are the ground showing through (Tynn #1481). */}
                <div role="group" aria-label="Kind" className="flex flex-wrap gap-px overflow-hidden rounded-lg border border-[var(--border-1)] bg-[var(--border-1)]">
                    {ACTIVITY_KINDS.map((k) => {
                        const on = filter.kind === k.kind;
                        return (
                            <Button key={k.kind} type="button" size="xs" variant="ghost" data-activity-kind={k.kind} aria-pressed={on}
                                onClick={() => setFilter((f) => ({ ...f, kind: k.kind as ActivityKind }))}
                                className={`h-[26px] shrink-0 grow gap-1 whitespace-nowrap rounded-none px-2.5 text-xs ${on ? 'bg-[var(--bg-2)] text-[var(--fg-1)]' : 'bg-[var(--bg-1)] text-[var(--fg-3)]'}`}>
                                {k.icon ? <Icon name={k.icon} size="xs" className={`mr-1 ${k.kind === 'questions' ? 'text-[var(--warning)]' : k.kind === 'alerts' ? 'text-[var(--danger)]' : 'text-[var(--fg-3)]'}`} /> : null}
                                {k.label}{' '}<span data-activity-number="" className={`${NUMBER} text-[10.5px]`}>{view.counts[k.kind]}</span>
                            </Button>
                        );
                    })}
                </div>
                <span data-activity-workspace={filter.workspace} className="w-44">
                    <Select
                        size="xs"
                        aria-label="Workspace"
                        value={filter.workspace}
                        onValueChange={(v) => setFilter((f) => ({ ...f, workspace: v }))}
                        list={[{ value: 'all', label: 'All workspaces' }, ...view.workspaces.map((w) => ({ value: w.id, label: `${w.name} · ${w.count}` }))]}
                    />
                </span>
                {/* On, it is ringed as "Needs you" is on the Agents tab. With nothing to put first a press would do nothing. */}
                <Button type="button" size="xs" icon="hand" data-activity-needs-first="" aria-pressed={filter.needsFirst === true} disabled={view.needs === 0 && !filter.needsFirst}
                    title={view.needs === 0 ? 'Nothing here needs you' : filter.needsFirst ? 'Back to newest first' : 'Put what needs you above the rest'}
                    onClick={() => setFilter((f) => ({ ...f, needsFirst: !f.needsFirst }))}
                    className={`h-[26px] shrink-0 whitespace-nowrap text-xs ${filter.needsFirst ? 'text-[var(--fg-1)] ring-1 ring-[var(--warning)]' : 'text-[var(--fg-2)]'}`}>
                    Needs you first
                </Button>
                <Button type="button" size="xs" icon="circle-dot" data-activity-unseen-only="" aria-pressed={filter.unseenOnly === true}
                    title={filter.unseenOnly ? 'Show what you have seen too' : 'Show only what is new'}
                    onClick={() => setFilter((f) => ({ ...f, unseenOnly: !f.unseenOnly }))}
                    className={`h-[26px] shrink-0 whitespace-nowrap text-xs ${filter.unseenOnly ? 'text-[var(--fg-1)] ring-1 ring-[var(--accent)]' : 'text-[var(--fg-2)]'}`}>
                    Unseen only
                </Button>
                <span className="ml-auto flex min-w-0 grow items-center justify-end gap-2">
                <span data-activity-search="" className="min-w-0 max-w-[220px] flex-1">
                    <Input type="search" size="xs" aria-label="Search activity" placeholder="Search activity" value={filter.text ?? ''} leading={<Icon name="search" size="xs" />}
                        onValueChange={(text) => setFilter((f) => ({ ...f, text }))} />
                </span>
                {/* With nothing to clear it stays, and cannot be pressed: gone, it would move the search beside it while somebody types. */}
                {onClear ? (
                    <HostButton type="button" size="xs" variant="ghost" icon="trash-2" action="activity.clear" of="all" data-activity-clear-all=""
                        disabled={shownIds.length === 0}
                        title={shownIds.length === 0 ? 'Nothing here to clear' : `${filtered ? 'Take the rows shown off this list.' : 'Take every row off this list.'} ${KEEPS}`}
                        run={() => onClear(shownIds)} className="text-xs text-[var(--fg-3)] hover:text-[var(--fg-1)]">
                        Clear all <span data-activity-number="" className={`${NUMBER} ml-1 text-[11px]`}>{shownIds.length}</span>
                    </HostButton>
                ) : null}
                </span>
            </div>
            <div ref={setTableEl} role="table" aria-label="Activity" data-activity-folded={fit.folded.join(' ')} style={{ gridTemplateColumns: activityGridTemplate(fit.columns, acts, longest) }} className={`${GRID} min-h-0 flex-1 content-start overflow-auto [scrollbar-gutter:stable]`}>
                <div role="row" data-activity-columns="" className={`${SUBGRID} ${EDGE} h-7 items-center border-b border-[var(--border-1)] border-l-transparent text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]`}>
                    {fit.columns.map((c) => <span key={c} role="columnheader" data-activity-col={c} aria-label={c === 'dot' ? 'New' : undefined} className={`truncate ${c === 'actions' ? 'text-right' : ''}`}>{COLUMN_LABEL[c]}</span>)}
                </div>
                {view.items.map((item) => {
                    if (item.type === 'day') {
                        return <div key={item.key} role="row" data-activity-day={item.label} className="col-span-full flex h-[22px] items-center gap-2 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-5 text-[11px] text-[var(--fg-4)]"><span role="cell" aria-colspan={fit.columns.length}>{item.label}</span></div>;
                    }
                    const cue = item.newest;
                    const needs = item.needs;
                    const agent = rowOf(cue.agentId);
                    const context = activityContext(cue);
                    const age = cueAge(cue.at, now);
                    const spoken = `${item.subject} · ${item.event}${item.count > 1 ? `, ${item.count} times, latest ${age}` : `, ${age}`}`;
                    const handled = rowHandled(handledLines(cue));
                    const here = inPlace(cue);
                    // A security alert's Review IS its detail: it sits in the detail's trigger with Open.
                    const reviewHere = here && needs?.action === 'review' && (cue.about?.length ?? 0) > 0;
                    const open = (
                        <Button type="button" size="xs" variant="ghost" icon="arrow-up-right" data-activity-open={cue.id} data-cue-open={cue.id} aria-label={spoken} title={`Open · ${spoken}`}
                            aria-expanded={here ? detailId === cue.id : undefined}
                            // In place, the Popover's trigger opens and closes it; a second toggle here would undo the click.
                            {...(here ? {} : { onClick: () => onOpen?.(cue, item.ids) })}
                            className="w-6 justify-center px-0 text-[var(--fg-3)] opacity-60 group-hover:opacity-100 hover:text-[var(--fg-1)]" />
                    );
                    const agentCell = (own: boolean): ReactNode => <>
                        {agent ? <span data-activity-state={shownState(agent)} style={agentStatusStyle(colourState(agent))} className="size-2 shrink-0 rounded-full bg-[var(--agent-status)]" /> : null}
                        {agent ? <ProviderLogo provider={agent.provider} /> : null}
                        {/* On a line of its own it is whole, over two if need be; in the column its end stays. */}
                        {own ? <span data-activity-name="" title={item.subject} className="min-w-0 font-medium [overflow-wrap:anywhere]">{item.subject}</span> : <NameWithEnd name={item.subject} className="font-medium" />}
                    </>;
                    const workspaceCell: ReactNode = <>
                        {colorOf(item.workspaceId) ? <WorkspaceSwatch color={colorOf(item.workspaceId)!} /> : null}
                        <span data-activity-workspace-name="" title={item.workspace} className="truncate">{item.workspace}</span>
                    </>;
                    const contextCell: ReactNode = <>
                        <span className="min-w-0 truncate" title={context.text || undefined}>
                            {context.step ? <><span className="font-mono text-[11px] text-[var(--fg-4)]">{context.step}</span>{' '}</> : null}
                            {context.text}
                        </span>
                        {handled ? <HandledChip handled={handled} /> : null}
                        {needs ? <span data-activity-badge={needs.tone} className={`inline-flex h-[18px] shrink-0 items-center rounded-full px-1.5 text-[10.5px] font-medium ${NEEDS_BADGE[needs.tone]}`}>{needs.badge}</span> : null}
                    </>;
                    return (
                        <div key={item.key} role="row" data-activity-row={cue.id} data-cue-id={cue.id} data-cue-kind={cue.kind} data-cue-count={item.count} data-cue-seen={String(!item.unseen)}
                            data-activity-seen={String(!item.unseen)} {...(needs ? { 'data-activity-needs': needs.tone } : {})}
                            className={`group ${SUBGRID} ${EDGE} ${folds ? 'min-h-[44px] py-1' : 'h-8'} items-center border-b border-[var(--border-1)] text-[13px] ${needs ? NEEDS_ROW[needs.tone] : 'border-l-transparent hover:bg-[var(--bg-1)]'} ${item.unseen ? '' : 'opacity-55'}`}>
                            <span role="cell" data-activity-col="dot" className="flex items-center">{item.unseen ? <span data-activity-unseen="" title="New" className="size-1.5 shrink-0 rounded-full bg-[var(--primary)]" /> : null}</span>
                            <span role="cell" data-activity-col="when" title={shortDateTime(cue.at)} className="truncate font-mono text-[11px] text-[var(--fg-3)]">{age}</span>
                            {has('agent') ? <span role="cell" data-activity-col="agent" className="flex min-w-0 items-center gap-[7px]">{agentCell(false)}</span> : null}
                            {has('workspace') ? <span role="cell" data-activity-col="workspace" className="flex min-w-0 items-center gap-[7px] text-xs text-[var(--fg-2)]">{workspaceCell}</span> : null}
                            <span role="cell" data-activity-col="what" className={`flex min-w-0 ${folds ? 'flex-col justify-center gap-0.5' : 'items-center'} ${has('agent') || has('context') ? '' : needs ? '[grid-column:-3/-2] [grid-row:1]' : 'pr-16 [grid-column:-3/-1] [grid-row:1]'}`}>
                                <span className="flex min-w-0 items-center gap-[7px]">
                                    <CueIcon cue={cue} size="sm" />
                                    <span data-activity-event="" className="truncate text-[var(--fg-1)]">{item.event}{cue.what ? <span className="text-[var(--fg-2)]">{` · ${cue.what}`}</span> : null}</span>
                                    {item.count > 1 ? <span data-activity-count={item.count} className="shrink-0 rounded bg-[var(--bg-3)] px-1 font-mono text-[10px] leading-[15px] text-[var(--fg-2)]">{item.count}</span> : null}
                                </span>
                                {/* Its name has a line of its own, so it is told from one that begins alike (Tynn #1134). */}
                                {fit.folded.includes('agent') ? <span data-activity-agent-line="" className="flex min-w-0 items-center gap-1.5 text-[11.5px] leading-4 text-[var(--fg-2)]">{agentCell(true)}</span> : null}
                                {folds ? (
                                    // THE SECOND LINE (Tynn #1141): what folded out of the columns, under the event text, with its badge.
                                    <span data-activity-secondary="" className="flex min-w-0 items-center gap-1.5 text-[11.5px] leading-4 text-[var(--fg-3)]">
                                        {/* Not when it only repeats the agent: Genie's own row in Genie's own workspace, a flow named for its workspace. */}
                                        {fit.folded.includes('workspace') && item.workspace !== item.subject ? <span className={`flex min-w-0 items-center gap-1.5 ${fit.folded.includes('context') ? 'max-w-[40%]' : ''}`}>{workspaceCell}</span> : null}
                                        {fit.folded.includes('context') ? contextCell : null}
                                    </span>
                                ) : null}
                            </span>
                            {has('context') ? <span role="cell" data-activity-col="context" className={`flex min-w-0 items-center gap-2 text-[var(--fg-2)] [grid-row:1] ${needs ? '[grid-column:-3/-2]' : '[grid-column:-3/-1] pr-16'}`}>{contextCell}</span> : null}
                            <span role="cell" data-activity-col="actions" className="flex items-center justify-end gap-0.5 [grid-column:-2/-1] [grid-row:1]">
                                {needs && !reviewHere ? cta(item, needs, true) : null}
                                {here ? (
                                    // THE DETAIL IS A POPOVER (Tynn #1118): portaled out of the row, so the board's width never cuts it
                                    // off. A security alert's Review opens it too: it stands at both, and either click is one toggle.
                                    <Popover placement="bottom-end" open={detailId === cue.id} onOpenChange={(on) => setDetailId(on ? cue.id : null)}>
                                        {reviewHere && needs ? <SaidAt className="flex items-center gap-0.5" onClick={() => setDetailId(detailId === cue.id ? null : cue.id)}>{cta(item, needs, false)}{open}</SaidAt> : <Popover.Trigger>{open}</Popover.Trigger>}
                                        <Popover.Content className="border-[var(--border-1)] bg-[var(--surface-raised)] p-0 text-[var(--fg-1)]">
                                            <CueDetail cue={cue} handled={handledOf} onOpenLink={onOpenLink} onClose={() => setDetailId(null)} />
                                        </Popover.Content>
                                    </Popover>
                                ) : null}
                                {here ? null : open}
                                {onClear ? (
                                    <HostButton type="button" size="xs" variant="ghost" icon="x" action="activity.clear" of={cue.id} data-activity-clear={cue.id} aria-label={`Clear: ${item.subject} · ${item.event}`}
                                        title={needs ? 'Take this row off the list. Its notice stays until it is handled.' : 'Take this row off the list'}
                                        run={() => onClear(item.ids)} className="w-6 justify-center px-0 text-[var(--fg-4)] opacity-60 group-hover:opacity-100 hover:text-[var(--fg-1)]" />
                                ) : null}
                            </span>
                        </div>
                    );
                })}
            </div>
            {view.items.length === 0 ? (
                <p data-activity-empty="" role="status" className="px-7 py-5 text-[13px] text-[var(--fg-3)]">
                    {cues.length === 0 ? 'Nothing has happened yet.' : !view.any ? 'Everything is cleared. What happens next shows here.'
                        : searched !== '' ? `Nothing ${filter.unseenOnly ? 'new ' : ''}here matches “${searched}”.`
                            : filter.unseenOnly ? 'Nothing new here.' : 'Nothing here with this filter.'}
                </p>
            ) : null}
            <div data-activity-footer="" className="flex h-[30px] shrink-0 items-center gap-2 overflow-hidden whitespace-nowrap border-t border-[var(--border-1)] px-5 text-[11.5px] text-[var(--fg-4)]">
                <span className="truncate">{`${view.total} event${view.total === 1 ? '' : 's'}, ${filter.needsFirst && view.needs > 0 ? 'what needs you first' : 'newest first'}`}</span>
                {view.fresh > 0 ? <><span>·</span><span className="shrink-0">{`${view.fresh} new`}</span></> : null}
                {view.needs > 0 ? <><span>·</span><span className="shrink-0">{`${view.needs} need${view.needs === 1 ? 's' : ''} you`}</span></> : null}
            </div>
        </div>
    );
}
