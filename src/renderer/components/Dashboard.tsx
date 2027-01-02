import { updateAction } from '../../core/host-actions.js';
import { editFrom } from '../../core/files-panel.js';
import { pressOfFeature, workspacePress } from '../../core/feature-press.js';
import { HostButton, useAtWork, useWhyNot } from './HostButton.js';
import { stopAndSee } from '../stop-agent.js';
import { HostItem, HostMenu } from './HostMenu.js';
import { trayOf } from '../../core/row-tray.js';
import type { QuestionImageDraft } from '../../core/question-images.js';
import { revealOf, type Reveal } from '../../core/reveal.js';
import { ARC_WINDOW_SECONDS, arcsFor, type Point, type Rect } from '../../core/flight-arcs.js';
import { FlightPaths } from './FlightPaths.js';
import { ActivityLight, Button, Dropdown, Icon, Popover, Tabs } from '@particle-academy/react-fancy';
import { PlanHover } from './PlanHover.js';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { PageRefusal, PageRefusals } from './PageRefusal.js';
import { useNow } from '../use-now.js';
import { allRefreshed, limitLevel, limitRows, readLimitWindow, resetsIn, tightestWindow, usedPct, usedSaid, usedWords, windowWords, type Headroom, type LimitLevel } from '../../core/headroom.js';
import { shortDateTime } from '../../core/clock-words.js';
import type { MailSignal } from '../../core/mail-signals.js';
import { MailSignalLayer } from './MailSignalLayer.js';
import { ProviderLogo, providerName } from './ProviderLogo.js';
import { ActivityTab } from './ActivityTab.js';
import { ContactsControls, ContactsOver, ContactsTab, RelationshipPage, useContacts, type ContactsProps } from './Contacts.js';
import { PinnedTab } from './PinnedTab.js';
import { pinsFresh, pinsShown } from '../../core/pins.js';
import { usePinned } from '../use-pins.js';
import { useSoundCues } from '../sound-cues-context.js';
import { AccountsChip } from './AccountsChip.js';
import type { AccountsSnapshot } from '../../core/accounts-view.js';
import type { AccountsAction, AccountsActResult } from '../../core/account-settings.js';
import type { OnKeepKey } from './AccountKey.js';
import type { Theirs } from '../working.js';
import { offerWords, type SwitchOffer } from '../../core/switch-offer.js';
import { WORKSPACE_PULSE } from './Sidebar.js';
import { WorkspaceSwatch } from '../workspace-colors.js';
import { Acts, OnlyLookLine, useOnlyLook } from '../only-look.js';
import { agentStatusStyle } from '../agent-status-color.js';
import { useDashboardFilter, useNeedsYouFilter } from '../dashboard-filter.js';
import { DAY_MS, deckBand, dismissableOlderThan, dismissableStale, signalStrip, type DeckItem, type SignalAction, type SignalKind, type SignalState } from '../../core/deck.js';
import type { ApprovalAnswering } from '../../core/approval-answering.js';
import { FRESH_FIX_SHORT } from '../../core/provider-stops.js';
import { groupWaiting, needsYouChipCount, needsYouRows, waitingBadges, withoutGone, type WaitingBadge, type WaitingKind } from '../../core/waiting.js';
import { firstCouncilDeckId } from '../../core/council-deck.js';
import { DeckRow, type RowProps } from './DeckRow.js';
import type { RefusedAnswer } from '../../core/sent-answers.js';
import { activityTabCounts, type ActivityFilter } from '../../core/activity.js';
import { dashboardAction, isTypingTarget, stepFocus } from '../../core/keys.js';
import {
    accountWords,
    COLUMN_LABEL,
    commsOf,
    contextOf,
    dashboardColumns,
    dashboardGridTemplate,
    fitBoard,
    type DashboardColumn,
    fixRoute,
    onlyItsTurn,
    dashboardRows,
    colourState,
    shownState,
    statusOf,
    windowEntriesFor,
    WINDOW_ENTRIES,
    type FixRoute,
    faultTextParts,
    summaryChips,
    targetOf,
    type AgentRow,
    type AgentState,
    type StatusCell,
    type Delivery,
    type Fidelity,
    type WorkspaceFault,
} from '../../core/dashboard-view.js';

/** What a window opener answers when it can say whether it opened (the workspace terminal's `scratchTerminal`). */
type WindowOpened = { ok: true } | { ok: false; reason: string };

/**
 * THE WORKFLOW DASHBOARD — the landing surface.
 *
 * *"What is being produced, and by whom?"* A board you READ - and, since the Deck merged into it (Tynn #730, the owner's
 * option B), *what is waiting on you*, on the row of the agent it is about. The board itself carries **no resolving control**:
 * no approve, no deny, no composer, not even in a row tray. A row click (a waiting one too) opens that agent's chat beside the
 * board, which stays (the owner, 2026-10-28). What waits on an agent is a BADGE on its row (an approval, a question, stale,
 * mail); the badge opens the items under the row, where they are answered, dismissed or collected in place - except an
 * approval a toast carries, which is answered on the toast (core/approval-toasts.ts). Items with no agent are the Genie
 * row's. `A`/`D` are deliberately unbound on this surface.
 *
 * ## This file only renders
 *
 * Every decision — the sort, the status word, the comms recency level, whether a cell exists
 * at all — comes from `dashboard-view.ts` and is tested without a DOM. What is left here is
 * markup. A decision taken inside a component is a decision nobody checks, and that is where
 * the previous build kept most of them.
 *
 * ## Tailwind, and nothing else (see `docs/decisions.md` D2)
 *
 * `tailwindcss` is a declared peer of `react-fancy`, so it is in-kit and not optional. One
 * styling system: utilities throughout, arbitrary values where the design board states an
 * exact metric. Colour only ever by token name. No inline style objects — they defeat
 * `tailwind-merge`, so a Fancy component could no longer be adjusted through `className`.
 * The two `style` attributes that remain are percentage and pixel *data* — a bar's width and
 * an activity bar's height — which are values, not styling choices.
 *
 * ## Nothing here is hand-rolled that Fancy ships
 *
 * `Icon` for every glyph; **`ActivityLight` for the comms cell**, which is the component it
 * was built for — an *edge* indicator belonging to a pair, where `Avatar status` is a
 * *presence* dot belonging to one party. The bespoke part is the grid template and the row
 * heights, which come from the board as exact values that no generic table reproduces, and
 * nothing here enters the z-index ladder.
 *
 * ## Density budget
 *
 * Twenty agents at 32px rows fit a 900px screen without scrolling. There is no "+n more"
 * anywhere: a census that hides members is not a census.
 */

const NO_ITEMS: readonly DeckItem[] = [];

/**
 * THE TABLE'S GRID (Tynn #769): ONE template, on the table, from `dashboardGridTemplate` (core/dashboard-view.ts) - only the
 * columns some row fills, the agent's track sized to the longest name. The header, the list and every row are its SUBGRIDS,
 * so a content-sized column lines up across rows; a row's padding and left border are the same on the header (a transparent
 * border), so the first column starts at the same x everywhere. The template is set as a `style` value: it is data (which
 * columns this board has), not a styling choice a class could name.
 */
const SUBGRID = 'col-span-full grid grid-cols-subgrid';
/** What opens under a row is as wide as the board and says nothing of how wide the columns are: a long command made the page scroll sideways (Tynn #1337). */
const OPENED = 'col-span-full contain-inline-size';
const ROW_EDGE = 'border-l-2 pl-7 pr-5';

/** Dot colour carries STATE. Shape (below) carries what Genie can see. */
/** One status colour for the whole row, fidelity dot and census chip. */
/** The map lives in `agent-status-color.ts`. */
const stateStyle = agentStatusStyle;

const STATUS_TONE = {
    ok: 'text-[var(--success)]',
    warn: 'text-[var(--warning)]',
    bad: 'text-[var(--danger)]',
    muted: 'text-[var(--fg-3)]',
    // Cooling (core/session.ts COOLING_MS): its own colour, not Working's green nor Idle's grey.
    cool: 'text-[var(--sky-400)]',
} as const;

/**
 * The fidelity dot: **filled** = declared · **ring** = observed · **dashed** = remote.
 *
 * Three shapes rather than three colours, because colour is already carrying state. The
 * distinction has to survive a greyscale screenshot and colour-blindness both, and a reader
 * who cannot tell "Genie is being told this" from "Genie can only see bytes" is reading a
 * board that flatters itself.
 */
export function FidelityDot({ fidelity, state }: { fidelity: Fidelity; state: AgentState }) {
    const colour = 'text-[var(--agent-status)]';
    if (fidelity === 'declared') {
        return <span data-fidelity="declared" style={stateStyle(state)} className={`size-2 shrink-0 rounded-full bg-current ${colour}`} />;
    }
    const border = fidelity === 'observed' ? 'border-solid' : 'border-dashed';
    return (
        <span
            data-fidelity={fidelity} style={stateStyle(state)}
            className={`size-2 shrink-0 rounded-full border-[1.5px] border-current ${border} ${colour}`}
        />
    );
}

const DELIVERY_ICON: Record<Delivery['kind'], string> = {
    commit: 'git-commit-horizontal',
    file: 'file-code',
    handoff: 'arrow-right-left',
    answer: 'message-square-reply',
};

/**
 * The last thing the agent **produced** — never the last thing it said.
 *
 * A waiting agent keeps its delivery; the question it is waiting on goes in Status. Line
 * counts appear only when they came from a real diff, which is why they are nullable rather
 * than defaulted to zero.
 */
function DeliveryCell({ delivery, root }: { delivery: Delivery | null; root?: string | undefined }) {
    // No delivery renders an EMPTY cell — not a dash, not "none", not a synthesised
    // timestamp. The agent has produced nothing yet, and every one of those alternatives
    // would be an invention the reader would believe.
    if (!delivery) return <div />;

    const mono = delivery.kind === 'commit' || delivery.kind === 'file';
    return (
        <div data-delivery={delivery.kind} title={delivery.sub ? `${delivery.main} · ${delivery.sub}` : delivery.main} className="flex min-w-0 items-center gap-2">
            <Icon name={DELIVERY_ICON[delivery.kind]} size="sm" className="shrink-0 text-[var(--fg-3)]" />
            <span className={`truncate text-xs ${mono ? 'font-mono' : ''}`}>{delivery.kind === 'file' ? editFrom(root, delivery.main) : delivery.main}</span>
            {delivery.sub ? (
                <span className="min-w-0 flex-1 truncate text-xs text-[var(--fg-3)]">{delivery.sub}</span>
            ) : null}
            {delivery.plus !== null ? (
                <span className="shrink-0 font-mono text-[11px] text-[var(--success)]">+{delivery.plus}</span>
            ) : null}
            {delivery.minus !== null ? (
                <span className="shrink-0 font-mono text-[11px] text-[var(--danger)]">−{delivery.minus}</span>
            ) : null}
            <span className="shrink-0 font-mono text-[11px] text-[var(--fg-4)]">{delivery.age}</span>
        </div>
    );
}

/** The 32px agent row. */
/** The badges' colours: an approval blocks an agent (amber), a question is the person's to answer (violet), the rest are quiet. */
const BADGE_TONE: Record<WaitingKind, string> = {
    approval: 'border-[var(--warning)]/50 bg-[var(--warning)]/10 text-[var(--warning-text)] dark:border-[var(--warning)]/50 dark:bg-[var(--warning)]/10 dark:text-[var(--warning-text)] dark:hover:bg-[var(--warning)]/15',
    terminal: 'border-[var(--warning)]/50 bg-[var(--warning)]/10 text-[var(--warning-text)] dark:border-[var(--warning)]/50 dark:bg-[var(--warning)]/10 dark:text-[var(--warning-text)] dark:hover:bg-[var(--warning)]/15',
    question: 'border-[var(--accent)]/50 bg-[var(--accent)]/10 text-[var(--accent-text)] dark:border-[var(--accent)]/50 dark:bg-[var(--accent)]/10 dark:text-[var(--accent-text)] dark:hover:bg-[var(--accent)]/15',
    mail: 'border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success-text)] dark:border-[var(--success)]/40 dark:bg-[var(--success)]/10 dark:text-[var(--success-text)] dark:hover:bg-[var(--success)]/15',
    todo: 'border-[var(--border-2)] text-[var(--fg-2)]',
    genie: 'border-[var(--border-2)] text-[var(--fg-2)]',
    stale: 'border-[var(--border-2)] text-[var(--fg-3)]',
};

/**
 * WHAT WAITS ON AN AGENT, as badges on its row (Tynn #730, option B): one per kind, each a real button that opens or folds
 * the items under the row - one click to see them, one to answer, no page change. The row's own click opens the chat, so
 * these stop it.
 */
function WaitingBadges({ owner, badges, open, short, onToggle }: { owner: string; badges: readonly WaitingBadge[]; open: boolean; short: boolean; onToggle: () => void }) {
    return (
        <span data-waiting-badges={owner} className="flex shrink-0 items-center gap-1">
            {badges.map((badge) => (
                <Button
                    key={badge.kind}
                    type="button"
                    size="xs"
                    data-waiting-badge={badge.kind}
                    aria-expanded={open}
                    title={`${short ? `${badge.label}. ` : ''}${open ? 'Hide what is waiting' : 'Show what is waiting'}`}
                    // Its count alone where the board has no room for the words (Tynn #1337): the name stays whole.
                    {...(short ? { 'aria-label': badge.label } : {})}
                    onClick={(event) => { event.stopPropagation(); onToggle(); }}
                    className={`rounded-full border px-2 py-0 text-[11px] ${BADGE_TONE[badge.kind]}`}
                >
                    {short ? badge.count : badge.label}
                </Button>
            ))}
        </span>
    );
}

/** An agent's items (or the Genie row's), opened under its row: the Deck's own rows, with their own actions. */
function WaitingItems({ owner, items, row }: { owner: string; items: readonly DeckItem[]; row: RowProps }) {
    return (
        <div data-waiting-items={owner} className={`${OPENED} border-b border-[var(--border-1)] bg-[var(--bg-1)]`}>
            <div className="ml-5 border-l-2 border-[var(--accent)]/50">
                {items.map((item) => <DeckRow key={firstCouncilDeckId(item.id)} item={item} {...row} />)}
            </div>
        </div>
    );
}

/**
 * THE ROW TRAY (§4.1 `Space`): under its row, read-only plus three doors. Sections the row did not measure are not
 * drawn. Nothing here approves, denies or composes — the Deck resolves; the Dashboard shows.
 */
function RowTrayView({ row, root, onNavigate, onTerminal }: { row: AgentRow; root?: string | undefined; onNavigate: (route: string) => void; onTerminal?: (() => void | Promise<WindowOpened>) | undefined }) {
    const tray = trayOf(row);
    const k = (n: number) => `${Math.round(n / 1000)}k`;
    return (
        <div data-row-tray={row.id} className={`${OPENED} flex flex-col gap-3 border-b border-[var(--border-1)] bg-[var(--bg-1)] py-3 pl-7 pr-5 text-[12px]`}>
            {tray.target ? (
                <div data-tray-section="target" className="flex flex-col gap-0.5">
                    <span className="text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">Target</span>
                    <span className="flex items-center gap-2">{tray.target.step ? <span className="font-mono text-[11px] text-[var(--fg-4)]">{tray.target.step}</span> : null}<span className="text-[var(--fg-2)]">{tray.target.text}</span></span>
                </div>
            ) : null}
            {tray.delivered ? (
                <div data-tray-section="delivered" className="flex flex-col gap-0.5">
                    <span className="text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">Delivered</span>
                    <DeliveryCell delivery={row.delivery} root={root} />
                </div>
            ) : null}
            {tray.context ? (
                <div data-tray-section="context" className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">Context</span>
                    <span className="block h-1 w-24 overflow-hidden rounded-sm bg-[var(--bg-3)]"><span className="block h-full bg-[var(--fg-3)]" style={{ width: `${Math.min(100, Math.round((tray.context.used / tray.context.size) * 100))}%` }} /></span>
                    <span className="font-mono text-[11px] text-[var(--fg-3)]">{`${k(tray.context.used)} / ${k(tray.context.size)}`}</span>
                </div>
            ) : null}
            <div className="flex gap-2">
                {/* `Terminal →` (Tynn #857) opens a shell in the workspace through the row's terminal opener; absent = disabled, never a page. */}
                {tray.doors.map((d) => d.door === 'terminal' ? (
                    <HostButton key={d.door} action="terminal.open" of={row.workspaceId} during={row.id} type="button" size="xs" data-door={d.door} disabled={!onTerminal}
                        title="Open a terminal in this workspace, in a new window" run={() => onTerminal?.()}>{d.label}</HostButton>
                ) : (
                    <Button key={d.door} type="button" size="xs" data-door={d.door} onClick={(e) => { e.stopPropagation(); onNavigate(d.route); }}>{d.label}</Button>
                ))}
            </div>
        </div>
    );
}

/** How long after Start appears a click there still belongs to the Stop that was in its place. */
const NEW_START_MS = 500;
/** A small button of the board: its square is filled, so it is no checkbox, and red only under the pointer or the keyboard. */
const STOP_LOOK = 'size-6 shrink-0 p-0 [&_svg]:size-2.5 [&_svg]:fill-current [&_svg]:text-[var(--fg-1)]! hover:[&_svg]:text-[var(--danger)]! focus-visible:[&_svg]:text-[var(--danger)]!';

/**
 * STOP, AND START IN ITS PLACE (Tynn #1771). One element on every row, with a button or room for it, so nothing moves when one comes or
 * goes. A second click meant for Stop does not start the agent again: Start takes none until the pointer has left, or for half a second.
 * The keyboard's press counts at once, but not a key still held down; and where the keyboard was on Stop, it is on Start.
 */
function StopCell({ row, running, onStop, onStart }: { row: AgentRow; running: boolean; onStop?: ((id: string) => unknown) | undefined; onStart?: ((id: string) => unknown) | undefined }) {
    const cell = useRef<HTMLDivElement>(null), here = useRef(false), since = useRef<number | null>(null);
    const stops = onStop !== undefined && (running || (row.state === 'stopped' && !row.coming && row.ending?.left !== undefined));
    // Whoever or whatever ended it. One that starts this moment needs none.
    const starts = !running && !stops && onStart !== undefined && row.state === 'stopped' && row.coming?.now !== true && !row.ending;
    useLayoutEffect(() => {
        since.current = starts ? performance.now() : null;
        if (starts && here.current && (document.activeElement === document.body || document.activeElement === null)) cell.current?.querySelector('button')?.focus({ preventScroll: true });
    }, [starts]);
    return (
        <div ref={cell} data-column="stop" className="-ml-2 flex items-center justify-end" onFocus={() => { here.current = true; }} onBlur={(e) => { if (e.relatedTarget !== null) here.current = false; }}
            // A press here never opens the agent's page, in the moment between the two buttons either: the row looks at where it was.
            onPointerLeave={() => { since.current = null; }} onKeyDownCapture={(e) => { if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault(); }}
            onClickCapture={(e) => { if (starts && e.detail > 0 && since.current !== null && performance.now() - since.current < NEW_START_MS) { e.preventDefault(); e.stopPropagation(); } }}>
            {stops ? (
                <HostButton action="agent.stop" of={row.id} during={row.runSince} refusedAtFoot={row.name} type="button" size="xs" icon="square" data-stop-agent={row.id}
                    aria-label={`Stop ${row.name}`} title={`Stop ${row.name}. It stays stopped until you start it or write to it.`} className={STOP_LOOK} run={() => (running ? stopAndSee(() => onStop(row.id)) : onStop(row.id))} />
            ) : starts ? (
                <HostButton action="agent.start" of={row.id} refusedAtFoot={row.name} type="button" size="xs" icon="play" data-start-agent={row.id}
                    aria-label={`Start ${row.name}`} title={`Start ${row.name}. It gets what waited for it.`} className="size-6 shrink-0 p-0 [&_svg]:text-[var(--success)]!" run={() => onStart(row.id)} />
            ) : <span data-stop-slot="" aria-hidden="true" className="size-6 shrink-0" />}
        </div>
    );
}

const NONE_STAY: ReadonlySet<string> = new Set();
const STOPPING: StatusCell = { word: 'Stopping', detail: null, tone: 'muted' };

function AgentRowView({ row, columns, onStop, onStart, workspaceName, workspaceColor, workspaceFault, workspacePulsed = false, onLocateRepo, onLocateFolder, onOpenWorkspace, onOpen, onOpenPage, onFix, takingOver = false, focused = false, reveal = null, onReveal, onArc, emoji, windows, waiting, root, switchOffer }: {
    row: AgentRow;
    /** The columns this board draws (core/dashboard-view.ts `dashboardColumns`): a cell is drawn for each, and only those. */
    columns: readonly DashboardColumn[];
    /** Ends it (Tynn #1771); starts one that does not run. Absent = this window may not. */
    onStop?: ((id: string) => unknown) | undefined;
    onStart?: ((id: string) => unknown) | undefined;
    workspaceName: string;
    workspaceColor?: string | undefined;
    workspaceFault?: WorkspaceFault | null | undefined;
    workspacePulsed?: boolean | undefined;
    onLocateRepo?: ((workspaceId: string, repo: string, theirs: Theirs) => unknown) | undefined;
    onLocateFolder?: ((workspaceId: string, theirs: Theirs) => unknown) | undefined;
    onOpenWorkspace?: ((workspaceId: string) => void) | undefined;    /** What the agent just did with Genie (genie#1209), shown beside its name for a moment. */
    emoji?: string | undefined;
    onOpen: (id: string) => void;
    onOpenPage?: ((id: string) => void) | undefined;
    onFix?: ((route: FixRoute) => unknown) | undefined;
    takingOver?: boolean | undefined;
    focused?: boolean | undefined;
    /** The board's collaborator reveal, when one is shown. */
    reveal?: Reveal | null | undefined;
    /** Hovering the comms cell reveals this row's collaborators; leaving it ends the reveal. */
    onReveal?: ((id: string | null) => void) | undefined;
    /** The same hover draws the flight paths (Tynn #750): enter and move carry the pointer. */
    onArc?: { enter: (id: string, event: ReactMouseEvent) => void; move: (event: ReactMouseEvent) => void; leave: () => void } | undefined;
    /** What waits on this agent: its badges, and whether its items are open under the row. Absent = nothing waits (or no Deck). */
    waiting?: { badges: readonly WaitingBadge[]; open: boolean; short: boolean; onToggle: () => void } | undefined;
    /** The windows column (Tynn #706): absent = this row has none (Genie's own, or a workspace this window may not open). */
    windows?: { onTerminal?: (() => void | Promise<WindowOpened>) | undefined; onFiles?: (() => unknown) | undefined } | undefined;
    /** Its workspace's folder: an edited file in it is said by its path from there (Tynn #1306). */
    root?: string | undefined;
    /** Its provider's standing switch offer (Tynn #483): one click starts the switch. Absent = none. */
    switchOffer?: { offer: SwitchOffer; onSwitch: (provider: string, choose?: string) => void } | undefined;
}) {
    const role = reveal ? (reveal.focus === row.id ? 'focus' : reveal.peers[row.id] ? 'peer' : 'dim') : null;
    // The run it has now, if any: what Stop ends (Tynn #1771). An older Genie does not say when it began.
    const run = row.fidelity === 'declared' && (row.state === 'stopped' ? onlyItsTurn(row) : row.runSince !== undefined || row.state !== 'broken');
    const atWork = useAtWork(), whyNot = useWhyNot(), ending = { action: 'agent.stop', of: row.id, during: row.runSince } as const;
    const notStopped = run ? whyNot(ending) : null;
    const status = run && atWork(ending) ? STOPPING : notStopped !== null ? { word: 'Did not stop', detail: notStopped, tone: 'bad' as const } : statusOf(row);
    // Said when it is pointed at (Tynn #1771): the row is short, and Start stands at its end.
    const quiet = row.state === 'stopped' && !row.coming && (row.stoppedByYou === true || row.ending !== undefined) && row.ending?.left === undefined;
    const target = targetOf(row);
    const comms = commsOf(row);
    const context = contextOf(row);
    const account = accountWords(row.account);
    const has = (column: DashboardColumn) => columns.includes(column);
    // One that may only look (Tynn #1265): what is wrong is said, without the button that mends it.
    const looking = useOnlyLook() !== null;

    return (
        <div
            role="row"
            tabIndex={0}
            data-agent={row.id}
            data-state={shownState(row)}
            {...(focused ? { 'data-focused': 'true' } : {})}
            {...(role ? { 'data-reveal': role } : {})}
            // The windows column's button and its menu (portalled, still React children of this row) open windows, not the agent.
            // Nor does what is said at a button of the row, which stands outside it.
            onClick={(event) => { if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target) || event.target.closest('[data-column="windows"], [data-column="stop"]')) return; onOpen(row.id); }}
            className={`${SUBGRID} ${ROW_EDGE} relative h-8 cursor-pointer items-center border-b border-[var(--border-1)] text-[13px] transition-opacity border-l-[var(--agent-status)] bg-[color-mix(in_srgb,var(--agent-status)_9%,transparent)] hover:bg-[color-mix(in_srgb,var(--agent-status)_15%,transparent)] ${focused ? 'bg-[var(--bg-2)] shadow-[inset_2px_0_0_var(--accent)]' : ''}`}
            // The reveal: the rest dims to .32; the row and its peers carry a 2px violet left border (the board).
            style={{ ...stateStyle(colourState(row)), ...(shownState(row) === 'sleeping' ? { opacity: 0.5 } : {}), ...(role === 'dim' ? { opacity: 0.32 } : role ? { boxShadow: 'inset 2px 0 0 var(--violet-400)' } : {}) }}
        >
            <div data-column="agent" className="flex min-w-0 items-center gap-2">
                <FidelityDot fidelity={row.fidelity} state={colourState(row)} />
                {/* The whole name (Tynn #769): its track is as wide as the longest name; only a pathological one is capped, and says itself on hover. */}
                <span data-agent-name="" title={row.name} className="max-w-[28ch] truncate font-medium">{row.name}</span>
                {emoji ? <span data-row-emoji={emoji} className="shrink-0 animate-pulse" aria-label="what it just did">{emoji}</span> : null}
                {/*
                 * The account it is really on (Tynn #1084) is its PROVIDER LOGO, the account in the tooltip (Tynn #769: the
                 * address beside every name cut every name to a letter). Moving off it, or staying on it, is the warning colour.
                 */}
                <ProviderLogo provider={row.provider} title={account?.words} className={account?.warn ? 'text-[var(--warning)]' : ''} />
                {switchOffer && !looking ? (
                    <Button type="button" size="xs" variant="ghost" icon="arrow-right-left" data-switch-offer-row={switchOffer.offer.id}
                        aria-label={`${offerWords(switchOffer.offer)} Switch account`}
                        title={`${offerWords(switchOffer.offer)} Switch account`}
                        className="shrink-0 px-1 text-[var(--warning)]"
                        onClick={(event) => { event.stopPropagation(); switchOffer.onSwitch(row.provider, switchOffer.offer.targets[0]?.label); }} />
                ) : null}
            </div>

            {has('workspace') ? <div data-column="workspace" data-workspace={row.workspaceId} {...(workspacePulsed ? { 'data-workspace-pulse': 'true' } : {})} className={`flex min-w-0 items-center gap-1.5${workspacePulsed ? ` ${WORKSPACE_PULSE}` : ''}`}>
                {workspaceColor ? <WorkspaceSwatch color={workspaceColor} /> : null}
                {onOpenWorkspace ? (
                    <Button type="button" variant="ghost" size="xs" data-open-workspace={row.workspaceId} className="min-w-0 max-w-[16rem] px-0 text-xs font-normal text-[var(--fg-2)]" labelClassName="truncate" onClick={(event) => { event.stopPropagation(); onOpenWorkspace(row.workspaceId); }} title={workspaceName}>{workspaceName}</Button>
                ) : <span className="max-w-[16rem] truncate text-xs text-[var(--fg-3)]" title={workspaceName}>{workspaceName}</span>}
                {workspaceFault && looking ? <span data-workspace-fault-seen="" role="img" aria-label={workspaceFault.text} title={workspaceFault.text} className="shrink-0 text-[var(--warning)]"><Icon name="triangle-alert" size="xs" /></span>
                    : workspaceFault?.kind === 'folder'
                    ? <HostButton {...workspacePress('workspace.locate', row.workspaceId)} refusedAtFoot={workspaceName} type="button" variant="ghost" size="xs" icon="triangle-alert" data-workspace-missing={row.workspaceId} data-action="locate-folder" aria-label="Locate folder" title={`Locate folder (${workspaceFault.text})`} className="shrink-0 px-1 text-[var(--warning)]" run={(theirs) => onLocateFolder?.(row.workspaceId, theirs)} />
                    : workspaceFault ? <HostButton action="repo.locate" of={`${row.workspaceId}/${workspaceFault.repo}`} type="button" variant="ghost" size="xs" icon="triangle-alert" data-workspace-fault={workspaceFault.repo} data-action="locate-repo" aria-label="Locate repo" title={workspaceFault.text} className="shrink-0 px-1 text-[var(--warning)]" run={(theirs) => onLocateRepo?.(row.workspaceId, workspaceFault.repo, theirs)} /> : null}
            </div> : null}
            <div data-column="status" className="flex min-w-0 items-center gap-1.5">
                <span className={`shrink-0 font-medium ${STATUS_TONE[status.tone]}`} {...(quiet && status.detail ? { title: status.detail } : {})}>{status.word}</span>
                {waiting ? <WaitingBadges owner={row.id} badges={waiting.badges} open={waiting.open} short={waiting.short} onToggle={waiting.onToggle} /> : null}
                {/* It takes what is left and asks for none: the column is as wide as the word and the badges (Tynn #1337). */}
                {status.detail && !quiet ? <span className="w-0 grow truncate text-xs text-[var(--fg-3)]" title={status.title ?? status.detail}>{status.detail}</span> : null}
            </div>

            {has('target') ? <div data-column="target" className="flex min-w-0 items-center gap-2">
                {target?.kind === 'target' ? (
                    // Hovered, the whole plan (Tynn #918); the step and target stay as they are.
                    <PlanHover plan={target.plan}>
                        {target.step ? (
                            <span className="shrink-0 font-mono text-[11px] text-[var(--fg-4)]">{target.step}</span>
                        ) : null}
                        {/* With a plan, its hover lists the whole plan (this step in it); without one, the whole text is the tooltip. */}
                        <span className="truncate text-[var(--fg-2)]" {...(target.plan ? {} : { title: target.text })}>{target.text}</span>
                    </PlanHover>
                ) : null}

                {/*
                 * Activity bars for an observed agent: a MEASUREMENT, where a target is a
                 * claim. Genie sees bytes from that TUI and nothing else, so it draws what it
                 * measured rather than a sentence it would have to invent.
                 */}
                {target?.kind === 'activity' ? (
                    <div data-activity="bars" className="flex h-4 items-end gap-0.5 text-[var(--fg-4)]">
                        {target.bars.map((b, i) => (
                            <span key={i} className="w-[3px] rounded-[1px] bg-current" style={{ height: `${b}px` }} />
                        ))}
                    </div>
                ) : null}

                {/* Broken: the target is replaced by the ROUTE TO FIX IT. */}
                {target?.kind === 'fixes' && !looking ? (
                    <div className="flex min-w-0 gap-1.5">
                        {target.fixes.map((f) => {
                            const fix = fixRoute(row.id, f), at = { type: 'button', size: 'xs', 'data-fix': f, 'data-fix-for': row.id, className: 'shrink-0 whitespace-nowrap py-px', ...(fix.kind === 'fresh' ? { title: f } : {}) } as const;
                            // Two of them Genie does itself; any other is on the agent's page.
                            return fix.kind !== 'open' && onFix ? (
                                <HostButton key={f} {...at} action={fix.kind === 'takeover' ? 'agent.take-over' : 'agent.restart'} of={row.id} underWay={fix.kind === 'takeover' && takingOver} run={() => onFix(fix)}>{fix.kind === 'fresh' ? FRESH_FIX_SHORT : f}</HostButton>
                            ) : (
                                <Button key={f} {...at} onClick={(e) => { e.stopPropagation(); (onOpenPage ?? onOpen)(row.id); }}>{f}</Button>
                            );
                        })}
                    </div>
                ) : null}
            </div> : null}

            {has('delivery') ? <div data-column="delivery" className="min-w-0"><DeliveryCell delivery={row.delivery} root={root} /></div> : null}

            {/*
             * Comms. Absent for observed and remote agents, and absent when the count could
             * not be attributed — a `0` would claim this agent works alone.
             *
             * The number beside the icon is COLLABORATORS; `ActivityLight`'s own `count` is
             * traffic VOLUME, which this column does not show, so it is deliberately not
             * passed. Violet overrides the component's generic emerald ramp because the board
             * specifies violet for comms, and `tailwind-merge` resolves the later class.
             */}
            {has('comms') ? <div
                data-column="comms"
                data-comms-cell=""
                className="flex items-center gap-1.5 text-xs text-[var(--fg-2)]"
                {...(comms && comms.count > 0 && onReveal ? { onMouseEnter: (event: ReactMouseEvent) => { onReveal(row.id); onArc?.enter(row.id, event); }, onMouseMove: (event: ReactMouseEvent) => onArc?.move(event), onMouseLeave: () => { onReveal(null); onArc?.leave(); } } : {})}
            >
                {comms ? (
                    <>
                        <Icon name="users" size="sm" className="shrink-0 text-[var(--fg-4)]" />
                        <span className="font-mono tabular-nums">{comms.count}</span>
                        <ActivityLight
                            level={comms.level}
                            label={`${row.name} and its collaborators`}
                            className={comms.level === 'live' ? 'text-[var(--violet-400)]' : ''}
                        />
                    </>
                ) : null}
            </div> : null}

            {/* Context: a WARNING, not a readout. Nothing below 160k; amber there, red at 180k. */}
            {has('context') ? <div data-column="context" className="flex items-center gap-1.5">
                {context ? (
                    <>
                        <span className="block h-1 w-9 overflow-hidden rounded-sm bg-[var(--bg-3)]">
                            <span
                                data-context-bar={context.tone}
                                className={`block h-full ${context.tone === 'bad' ? 'bg-[var(--danger)]' : 'bg-[var(--warning)]'}`}
                                style={{ width: `${context.pct}%` }}
                            />
                        </span>
                        <span
                            className={`font-mono text-[11px] ${context.tone === 'bad' ? 'text-[var(--danger)]' : 'text-[var(--warning)]'}`}
                        >
                            {Math.round(context.used / 1000)}k
                        </span>
                    </>
                ) : null}
            </div> : null}

            {/* The windows column (Tynn #706): an icon Button and a menu of Terminal / Files, each in a NEW window; this one stays. */}
            {has('windows') ? <div data-column="windows" className="flex items-center justify-end">
                {windows ? (
                    <HostMenu asks={[{ action: 'terminal.open', of: row.workspaceId, during: row.id }, { action: 'files.window', of: row.workspaceId, during: row.id }]}>{({ busy }) => (
                        <Dropdown placement="bottom-end">
                            <Dropdown.Trigger>
                                <Button type="button" variant="ghost" size="xs" icon={busy ? 'loader' : 'app-window'} data-windows-menu={row.id} aria-label={`Open ${row.name} in a new window`} aria-busy={busy ? true : undefined}
                                    title="Open in a new window" disabled={!windows.onTerminal && !windows.onFiles} className={`px-1 text-[var(--fg-3)]${busy ? ' [&_svg]:animate-spin' : ''}`} />
                            </Dropdown.Trigger>
                            <Dropdown.Items>
                                {WINDOW_ENTRIES.map((entry) => {
                                    const open = entry.kind === 'terminal' ? windows.onTerminal : windows.onFiles;
                                    const words = <span data-windows-entry={entry.kind} className="flex items-center gap-2 text-xs"><Icon name={entry.icon} size="xs" />{entry.label}</span>;
                                    return open
                                        ? <HostItem key={entry.kind} action={entry.kind === 'terminal' ? 'terminal.open' : 'files.window'} of={row.workspaceId} during={row.id} run={() => open()}>{words}</HostItem>
                                        : <Dropdown.Item key={entry.kind} disabled>{words}</Dropdown.Item>;
                                })}
                            </Dropdown.Items>
                        </Dropdown>
                    )}</HostMenu>
                ) : null}
            </div> : null}

            {/* Stop (Tynn #1771): it ends the agent. One the person stopped has its Start here. The place is there on every row, so nothing moves. */}
            {has('stop') ? <StopCell row={row} running={run} onStop={onStop} onStart={onStart} /> : null}
        </div>
    );
}

export interface DashboardProps {
    rows: readonly AgentRow[];
    /**
     * Registry workspaces in rail order, including those with no agents. Hibernated entries are filtered here.
     *
     * `null` = **not read yet**, which renders a skeleton. `[]` = read, and there are none,
     * which renders the first-run invitation. Collapsing them puts a confident claim about an
     * empty machine on screen before anybody has looked.
     */
    workspaces: readonly { id: string; path: string; name?: string | undefined; governedBy?: string | null | undefined; asleep?: boolean | undefined; color?: string | undefined }[] | null;
    /** Sidebar-only metadata exists even when there are no active workspaces. */
    hasHibernatedWorkspaces?: boolean | undefined;
    onOpenAgent: (agentId: string) => void;
    /** Absent in a window that may only look (Tynn #1265). */
    onAddAgent: ((workspaceId: string) => void) | undefined;
    onAddWorkspace?: (() => void) | undefined;
    onAddWorkspaceFromGit?: (() => void) | undefined;
    /** The third source (§6.1): the envelope from the Tynn project the token belongs to. */
    onAddWorkspaceFromTynn?: (() => void) | undefined;
    /** Open the workspace named in an agent's Workspace column. */
    onOpenWorkspace?: ((workspaceId: string) => void) | undefined;
    /** Workspace-level faults by workspace id (a missing repo), from the registry each workspace lists; absent = none seen. */
    faults?: Readonly<Record<string, WorkspaceFault | null | undefined>> | undefined;
    /** The fault's fix: the workspace's registry, where the path is edited. */
    onLocateRepo?: ((workspaceId: string, repo: string, theirs: Theirs) => unknown) | undefined;
    /** The fix for a workspace whose own folder is not there (host split P7): the host's picker, then its registry is told. */
    onLocateFolder?: ((workspaceId: string, theirs: Theirs) => unknown) | undefined;
    /** A broken row's fix button that Genie does itself (`core/dashboard-view.ts` `fixRoute`): Restart, or the agent's terminal. */
    onFix?: ((route: FixRoute) => unknown) | undefined;
    /** Ends an agent, whatever it does (Tynn #1771). Absent = this window may not, and no row has a place for it. */
    onStopAgent?: ((agentId: string) => unknown) | undefined;
    /** Starts one that does not run, at the same place. */
    onStartAgent?: ((agentId: string) => unknown) | undefined;
    /** Any other fix is on the agent's page. Absent = its chat. */
    onOpenAgentPage?: ((agentId: string) => void) | undefined;
    /** The agents whose terminal is being opened. */
    takingOver?: ReadonlySet<string> | undefined;
    /** Genie's own agent's row; `null` = none. Alphabetical alongside workspace agents. */
    genie?: AgentRow | null | undefined;
    /** `Chat ⌘J` — the composer, on genie, one click from the board. */
    onChat?: (() => void) | undefined;
    /** The row cursor (`J`/`K`), controlled — for tests that render server-side. Otherwise the board keeps its own. */
    focusedId?: string | null | undefined;
    /** The collaborator reveal's row, controlled — for server-side tests. Otherwise hover and `C` drive the board's own. */
    revealId?: string | null | undefined;
    /** The open row tray, controlled — for server-side tests. Otherwise `Space` on the cursor row drives the board's own. */
    trayId?: string | null | undefined;
    /** The tray's doors navigate; absent = `Open agent →` still opens the agent and the others do nothing. */
    onNavigate?: ((route: string) => void) | undefined;
    /** What each agent just did with Genie (genie#1209): 👍 thumbsUp, ✅ imDone, 🧞 a Genie action — by agent id. */
    rowEmoji?: Readonly<Record<string, string>> | undefined;
    /**
     * The standing switch offers (Tynn #483), drawn on each agent row of that provider. The account pills themselves are in
     * Genie's title bar (Tynn #949), not this header.
     */
    accounts?: AccountsSnapshot | undefined;
    /** One click to switch a provider's account (S9): the provider's own login, in its one home. */
    onSwitchAccount?: ((provider: string, choose?: string) => void) | undefined;
    /** Mail between agents, drawn from the sender's row to the recipient's (genie#1209). */
    mailSignals?: readonly MailSignal[] | undefined;
    /** Workspaces an agent acted in that the person has not visited since: their Workspace cells pulse. */
    pulsing?: ReadonlySet<string> | undefined;
    /**
     * WHAT WAITS ON THE PERSON (Tynn #730: the Deck merged into this board). Absent = no Deck here (a window that serves none):
     * no badges, no "Needs you" chip, no Genie row.
     */
    waiting?: DashboardWaiting | undefined;
    /**
     * The windows column's openers (Tynn #706): a SHELL in the workspace (Tynn #851 — not a Genie window on its Terminals
     * view), or its Files, in a NEW window. The terminal's answer, when given, says whether it opened. Absent = disabled.
     */
    onOpenTerminalWindow?: ((workspaceId: string) => void | Promise<WindowOpened>) | undefined;
    onOpenFilesWindow?: ((workspaceId: string) => unknown) | undefined;
    /** A workspace-share window's workspace (Tynn #690/#691): the column offers that workspace only. Absent = a workstation window. */
    scopeWorkspaceId?: string | null | undefined;
    /** The board's width, controlled - for server-side tests (Tynn #769). Otherwise the table measures its own. */
    boardWidth?: number | undefined;
    /** The tab it opens on (Tynn #1134): Agents unless said. */
    initialTab?: DashboardTab | undefined;
    /** This workstation's contacts (Tynn #1555); absent in a window that only looks, has one workspace, or shows another machine. */
    contacts?: ContactsProps | undefined;
    /** The first steps, in the Agents tab's place while there is no workspace; only with `contacts`, whose tab is then there already. */
    firstRun?: ReactNode;
    /** The clock the Activity tab reads its ages and days against; now by default (tests pass a fixed one). */
    activityNow?: number | undefined;
    /** The Activity tab's filter it opens with: All, every workspace, unless said. */
    activityFilter?: Partial<ActivityFilter> | undefined;
}

export type DashboardTab = 'agents' | 'activity' | 'pinned' | 'contacts';

export interface DashboardWaiting {
    /** The Deck's items. */
    items: readonly DeckItem[];
    signals: SignalState;
    /** The answer in flight, if any - which agent's (core/approval-answering.ts): only THAT agent's row refuses a second press. */
    answering: readonly ApprovalAnswering[] | null;
    /** `note`: the person's words with an approval's answer; absent = none. */
    onAnswer: (item: DeckItem, optionId: string, note?: string) => unknown;
    /** Open the item's agent (its chat). */
    onOpenItem: (item: DeckItem) => void;
    onAnswerForm?: ((item: DeckItem, selections: string[][], notes: string[], images?: readonly QuestionImageDraft[]) => unknown) | undefined;
    /** What was written in a question no longer asked goes to its agent as a message (Tynn #1250). */
    onTell?: ((item: DeckItem, text: string) => unknown) | undefined;
    /** The last refused action, said beside THAT item. */
    formRefusal?: { itemId: string; reason: string } | null | undefined;
    /** The last approval the host would not take (Tynn #1255): its card says why. */
    refusedAnswer?: RefusedAnswer | null | undefined;
    /** Items the host answered as no longer waiting (core/waiting.ts `rememberGone`, Tynn issue #770): not drawn. */
    gone?: ReadonlySet<string> | undefined;
    /** Dismiss an agent's question without an answer, with the notes written in its form. Absent = not offered. */
    onDismiss?: ((item: DeckItem, notes: string[]) => unknown) | undefined;
    /** "Dismiss all older than 1 day": the age, in ms. Absent = not offered. */
    onDismissOlder?: ((olderThanMs: number) => unknown) | undefined;
    /** "Dismiss all stale": exactly the ids shown marked stale. Absent = not offered. */
    onDismissStale?: ((ids: string[]) => unknown) | undefined;
    onTrustWorkspace?: ((workspaceId: string) => Promise<unknown>) | undefined;
    /** The signal strip's update door (download, then install). */
    onSignalAction?: ((action: SignalAction) => unknown) | undefined;
    /** The approvals a toast carries (core/approval-toasts.ts): the toast answers them, their rows show a marker. */
    toastIds?: ReadonlySet<string> | undefined;
    /** The item the reader was SENT to (`?item=<id>`): its agent's row is open on it, marked and scrolled to. */
    focusItemId?: string | null | undefined;
    /** Items drawn opened in place (a long to-do or message shows its first line; this opens the whole text). */
    initiallyExpanded?: readonly string[] | undefined;
    /** Rows drawn opened (a test of the opened row; the board itself opens one on a click): agent ids, or `genie:`. */
    initiallyOpen?: readonly string[] | undefined;
    /** The clock the ages are read against; now by default (tests pass a fixed one). */
    now?: number | undefined;
}

/**
 * THE COMMS FLIGHT PATHS' HOVER (Tynn #750). Nothing is computed at rest. On entering a Comms cell the rows' name positions
 * are measured ONCE (reads only, no writes in between); the pointer then follows through one requestAnimationFrame at a
 * time, and the arches are derived (core/flight-arcs.ts) from the newest twelve partners of the last 24 h. Leaving drops
 * all of it, so the overlay is not in the tree.
 */
interface ArcState {
    readonly focus: string;
    readonly pointer: Point;
    readonly targets: Readonly<Record<string, Point>>;
    /** Every row's text, measured once on entering: the labels keep off it. */
    readonly obstacles: readonly Rect[];
    readonly size: { width: number; height: number };
    readonly reducedMotion: boolean;
}

function useFlightPaths(shown: readonly AgentRow[], colorOf: (row: AgentRow) => string | null | undefined) {
    const surface = useRef<HTMLDivElement | null>(null);
    const [state, setState] = useState<ArcState | null>(null);
    const pending = useRef<{ x: number; y: number } | null>(null);
    const scheduled = useRef(false);
    const frame = useRef(0);
    const live = useRef(false);
    useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current); }, []);
    const enter = (id: string, event: ReactMouseEvent) => {
        const host = surface.current;
        const row = shown.find((r) => r.id === id);
        if (!host || !row) return;
        const box = host.getBoundingClientRect();
        const targets: Record<string, Point> = {};
        for (const link of row.links ?? []) {
            if (link.ageSeconds > ARC_WINDOW_SECONDS || link.peer === id) continue;
            const name = host.querySelector<HTMLElement>(`[data-agent="${CSS.escape(link.peer)}"] [data-agent-name]`);
            if (!name) continue;
            const r = name.getBoundingClientRect();
            targets[link.peer] = { x: r.right - box.left + 8, y: r.top + r.height / 2 - box.top };
        }
        // Every text leaf on the board (rows, column headers, buttons), read in one go with the targets (no writes in between): what a label must not cover.
        const obstacles: Rect[] = [];
        host.querySelectorAll<HTMLElement>('*').forEach((el) => {
            if (el.closest('[data-flight-paths]') || el.childElementCount > 0 || (el.textContent ?? '').trim() === '') return;
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) obstacles.push({ x: r.left - box.left - 2, y: r.top - box.top - 1, w: r.width + 4, h: r.height + 2 });
        });
        live.current = true;
        setState({
            focus: id,
            pointer: { x: event.clientX - box.left, y: event.clientY - box.top },
            targets,
            obstacles,
            size: { width: box.width, height: host.scrollHeight || box.height },
            reducedMotion: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
        });
    };
    const move = (event: ReactMouseEvent) => {
        if (!live.current) return;
        pending.current = { x: event.clientX, y: event.clientY };
        if (scheduled.current) return;
        scheduled.current = true;
        frame.current = requestAnimationFrame(() => {
            scheduled.current = false;
            const at = pending.current;
            const host = surface.current;
            if (!at || !host || !live.current) return;
            const box = host.getBoundingClientRect();
            setState((prev) => (prev ? { ...prev, pointer: { x: at.x - box.left, y: at.y - box.top } } : prev));
        });
    };
    const leave = () => {
        live.current = false;
        pending.current = null;
        scheduled.current = false;
        if (frame.current) cancelAnimationFrame(frame.current);
        setState(null);
    };
    const row = state ? shown.find((r) => r.id === state.focus) : undefined;
    const paths = state && row
        ? {
            arcs: arcsFor({ focus: state.focus, links: row.links ?? [], order: shown.map((r) => r.id), targets: state.targets, obstacles: state.obstacles, names: Object.fromEntries(shown.map((r) => [r.id, r.name])), colors: Object.fromEntries(shown.map((r) => [r.id, colorOf(r)])), pointer: state.pointer }),
            size: state.size,
            pointer: state.pointer,
            reducedMotion: state.reducedMotion,
        }
        : null;
    return { surface, paths, handlers: { enter, move, leave } };
}


/**
 * THE HEADER HAS ONE HEIGHT AT EACH WIDTH (Tynn #1525), whatever is counted in it or waits to be dismissed: it wrapped, so one more state
 * or a "Dismiss all" gave it a second line and moved every row under the pointer. With room it is one line, else always two: the title
 * and what is counted, then the filters. What has no room shows its number and says the rest on hover.
 */
const CHIP_WORDS = { few: 'hidden @min-[540px]:inline @min-[880px]:hidden @min-[1060px]:inline', many: 'hidden @min-[680px]:inline @min-[880px]:hidden @min-[1400px]:inline' } as const;
const CHIP_NUMBER = { few: '@min-[540px]:hidden @min-[880px]:inline @min-[1060px]:hidden', many: '@min-[680px]:hidden @min-[880px]:inline @min-[1400px]:hidden' } as const;
/** "Dismiss all stale (3)", "× 3 stale", or "× 3": as much of it as there is room for. */
function DismissWords({ words, count, what }: { words: string; count: number; what: string }) {
    return <><span className="hidden @min-[1280px]:inline">{words}</span><span className="inline-flex items-center gap-1 tabular-nums @min-[1280px]:hidden">{' '}<Icon name="x" size="xs" />{count}<span className="hidden @min-[460px]:inline">{what}</span></span></>;
}

const HEADER_BUTTON = 'rounded-md border border-[var(--border-1)] px-2 py-1 text-xs text-[var(--fg-2)] hover:bg-[var(--bg-2)]';
/** A tab: 38 px, a 2 px underline when it is the one shown (mockup A). Beside genie's chat the row is ~400 px: no icon then, so a signal fits. */
const TAB_BUTTON = (on: boolean) => `-mb-px flex h-[38px] items-center gap-1 rounded-none border-b-2 px-1.5 text-[13px] shadow-none @lg:gap-[7px] @lg:px-3 ${on ? 'border-[var(--accent)] font-medium text-[var(--fg-1)] dark:text-[var(--fg-1)]' : 'border-transparent font-normal text-[var(--fg-3)] dark:text-[var(--fg-3)]'}`;
const SIGNAL_ICON: Readonly<Record<SignalKind, string>> = { flows: 'workflow', mail: 'mail', github: 'triangle-alert', 'os-agent': 'bot', update: 'download' };
/** Its ground and its colour are its kind's own, one each: of two in one class list the style sheet's order picks, and it picked the grey one. */
const TAB_PILL = 'relative rounded-full px-1 @lg:px-1.5', PILL_QUIET = `${TAB_PILL} bg-[var(--bg-2)] text-[var(--fg-2)]`;
/**
 * A TAB'S COUNT HAS A PLACE OF ITS OWN, there or not, and as wide for 0 as for 9, 99 and more (Tynn #1611): a count that comes, goes or grows
 * moves no tab under the mouse. `3ch`: "99+", which is said from a hundred on; the exact number is its title. By the width of the bar only, what
 * says no more than how many there are (`total`) is left out where the bar is narrow; what is new, and what needs the person, never is.
 */
const TAB_PLACE = 'shrink-0 gap-1 font-mono text-[11px] leading-[17px]';
/** Of the two, the one that needs the person has a hand before it, as its filter has: told apart alone or together, and not by colour only. */
const ONE_COUNT = 'w-[calc(3ch+0.5rem)] @lg:w-[calc(3ch+0.75rem)]', TWO_COUNTS = 'w-[calc(6ch+2rem)] @lg:w-[calc(6ch+2.5rem)]';
function TabPlace({ two, total, children }: { two?: boolean; total?: boolean; children: ReactNode }) {
    return <span data-tab-place="" className={`${total ? 'hidden @lg:inline-flex' : 'inline-flex'} ${two ? TWO_COUNTS : ONE_COUNT} ${TAB_PLACE}`}>{children}</span>;
}
const upTo99 = (count: number): string => (count > 99 ? '99+' : String(count));

/** Something in it the person has not seen. */
const PILL_FRESH = `${TAB_PILL} bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--violet-400)]`;

/** The chosen tab wholly in its bar, where the tabs are wider than it is. Only the bar scrolls, never the page. */
function showChosenTab(bar: Element): void {
    const chosen = bar.querySelector('[data-dashboard-tab][data-selected="true"]')?.getBoundingClientRect(), box = bar.getBoundingClientRect();
    if (!chosen) return;
    if (chosen.left < box.left) bar.scrollLeft -= box.left - chosen.left;
    else if (chosen.right > box.right) bar.scrollLeft += chosen.right - box.right;
}
/**
 * THE CHOSEN TAB IS ALWAYS WHOLE IN VIEW (Tynn #1555): when another is chosen, when the bar or a count in it changes, and after
 * the person scrolled the bar by hand and then went on elsewhere - a press on Dashboard or on a notice, a jump, back from another window.
 */
function useChosenTabInView(top: HTMLElement | null, tab: DashboardTab): void {
    useEffect(() => {
        const bar = top?.querySelector('[data-dashboard-tabs]'), list = bar?.firstElementChild;
        if (!list || !bar) return;
        const show = () => showChosenTab(bar);
        const elsewhere = (e: Event) => { if (!(e.target instanceof Node && bar.contains(e.target))) show(); };
        show();
        const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(show);
        sized?.observe(bar); sized?.observe(list);
        document.addEventListener('pointerdown', elsewhere, true);
        document.addEventListener('focusin', elsewhere);
        window.addEventListener('focus', show); window.addEventListener('hashchange', show);
        return () => {
            sized?.disconnect();
            document.removeEventListener('pointerdown', elsewhere, true);
            document.removeEventListener('focusin', elsewhere);
            window.removeEventListener('focus', show); window.removeEventListener('hashchange', show);
        };
    }, [top, tab]);
}

/** A tab's name takes the room it takes when it is the chosen one, in heavier letters: choosing a tab moves none of the others. */
function TabName({ children }: { children: string }) {
    return <span data-tab-name={children} className="inline-grid after:invisible after:h-0 after:overflow-hidden after:font-medium after:content-[attr(data-tab-name)]">{children}</span>;
}

export function Dashboard({ rows: reportedRows, genie = null, onStopAgent, onStartAgent, workspaces: knownWorkspaces, hasHibernatedWorkspaces = false, onOpenAgent, onAddAgent, onAddWorkspace, onAddWorkspaceFromGit, onAddWorkspaceFromTynn, onOpenWorkspace, faults, onLocateRepo, onLocateFolder, onFix, onOpenAgentPage, takingOver, onChat, focusedId, revealId, trayId, onNavigate, rowEmoji, accounts, onSwitchAccount, mailSignals, pulsing, onOpenTerminalWindow, onOpenFilesWindow, scopeWorkspaceId, waiting, boardWidth, initialTab = 'agents', activityNow, activityFilter, contacts, firstRun }: DashboardProps) {
    const looking = useOnlyLook() !== null;
    const workspaces = knownWorkspaces?.filter((workspace) => workspace.asleep !== true) ?? null;
    const hibernatedIds = new Set((knownWorkspaces ?? []).filter((workspace) => workspace.asleep === true).map((workspace) => workspace.id));
    const rows = reportedRows.filter((row) => !hibernatedIds.has(row.workspaceId));
    const all = genie ? [genie, ...rows] : rows;
    const { filter, toggle } = useDashboardFilter();
    const { sleeping: showSleeping, stopped: showStopped } = filter;
    const needsYou = useNeedsYouFilter();
    // What the host said is gone is not drawn (Tynn issue #770): the window's copy of it is the stale one.
    const items = withoutGone(waiting?.items ?? NO_ITEMS, waiting?.gone);
    const needs = needsYouChipCount(items, all);
    // AGENTS | ACTIVITY (Tynn #1134): the table, or what sounded as rows. The Activity tab says how many are new and how many
    // need the person, read from the window's one record of what sounded and what still waits.
    // What is pinned for the person (Tynn #1611), counted apart from what needs them. No tab where the host shows none.
    const { pins: allPins, problem: pinsProblem } = usePinned();
    const pins = allPins === null ? null : pinsShown(allPins, hibernatedIds);
    const [pickedTab, setTab] = useState<DashboardTab>(initialTab);
    // Without contacts of its own a window has no such tab, whatever was open before.
    const tab: DashboardTab = (pickedTab === 'pinned' && pins === null) || (pickedTab === 'contacts' && !contacts) ? 'agents' : pickedTab;
    const people = useContacts(contacts, tab === 'contacts', { mark: [...(knownWorkspaces ?? []), ...reportedRows].map((x) => x.id).join(' '), addWorkspace: onAddWorkspace });
    const starting = knownWorkspaces?.length === 0 && !hasHibernatedWorkspaces;
    const { cues } = useSoundCues();
    const tabCounts = activityTabCounts(cues, waiting ? new Map(items.map((item) => [item.id, item])) : null);
    const [tabsRow, setTabsRow] = useState<HTMLDivElement | null>(null);
    useChosenTabInView(tabsRow, tab);
    // "Needs you": only the agents with something waiting - the Sleeping / Stopped filters do not hide one that needs the person.
    // STOPPED HERE (Tynn #1771): such a row stays where it was, Start in Stop's place, until the person leaves the board or presses "Stopped". Gone
    // at once, it took its Start along, and the next agent's Stop came under the pointer.
    const [stay, setStay] = useState<ReadonlySet<string>>(NONE_STAY);
    const stopHere = onStopAgent && ((id: string): unknown => { setStay((was) => new Set(was).add(id)); return onStopAgent(id); });
    const shown = waiting && needsYou.on ? dashboardRows(needsYouRows(all, items), { sleeping: true, stopped: true }) : dashboardRows(all, { ...filter, stay });
    // A WORKSPACE'S OWN LINE: one without agents, and one whose folder is not there while a filter hides all its agents. What a person
    // must act on is never behind a filter (Tynn #1490); with an agent on the board, that row says it.
    const lines = (workspaces ?? []).map((workspace) => ({ workspace, empty: !rows.some((row) => row.workspaceId === workspace.id), missing: faults?.[workspace.id]?.kind === 'folder' }))
        .filter((l) => l.empty || (l.missing && !shown.some((row) => row.workspaceId === l.workspace.id)));
    const groups = groupWaiting(items, new Set(shown.map((row) => row.id)));
    // Which rows are open: a click on a badge opens one; the item the reader was sent to is open; under "Needs you" all are.
    const focusItem = waiting?.focusItemId ?? null;
    const focusKey = focusItem === null ? null : ([...groups.byAgent].find(([, list]) => list.some((i) => i.id === focusItem))?.[0] ?? null);
    const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(waiting?.initiallyOpen ?? []));
    const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
    const isOpen = (key: string): boolean => !closed.has(key) && (opened.has(key) || key === focusKey || (needsYou.on && waiting !== undefined));
    const toggleOpen = (key: string): void => {
        const wasOpen = isOpen(key);
        setOpened((prev) => { const next = new Set(prev); if (wasOpen) next.delete(key); else next.add(key); return next; });
        setClosed((prev) => { const next = new Set(prev); if (wasOpen) next.add(key); else next.delete(key); return next; });
    };
    const focusRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => { focusRef.current?.scrollIntoView?.({ block: 'center' }); }, [focusItem]);
    const rowProps: RowProps | null = waiting ? {
        answering: waiting.answering, onAnswer: waiting.onAnswer, onOpenItem: waiting.onOpenItem, onAnswerForm: waiting.onAnswerForm, onTell: waiting.onTell,
        formRefusal: waiting.formRefusal ?? null, refusedAnswer: waiting.refusedAnswer, focusId: focusItem, focusRef: focusRef as RefObject<HTMLDivElement | null>,
        onDismiss: waiting.onDismiss, now: waiting.now ?? Date.now(), onTrustWorkspace: waiting.onTrustWorkspace, toastIds: waiting.toastIds, initiallyExpanded: waiting.initiallyExpanded,
    } : null;
    const [ownFocus, setOwnFocus] = useState<string | null>(null);
    const focused = focusedId ?? ownFocus;
    const [ownReveal, setOwnReveal] = useState<string | null>(null);
    const reveal = revealOf(shown, revealId ?? ownReveal);
    // An arc is drawn in its sender's workspace colour: the dot in the Workspace column.
    const arcs = useFlightPaths(shown, (row) => workspaces?.find((workspace) => workspace.id === row.workspaceId)?.color);
    const arcHandlers = arcs.handlers;
    const [ownTray, setOwnTray] = useState<string | null>(null);
    const [putAway, setPutAway] = useState<object | null>(null);
    // The table's own width (Tynn #769), measured: which columns fit. `null` until laid out (and in a server render).
    const [tableEl, setTableEl] = useState<HTMLDivElement | null>(null);
    const [tableWidth, setTableWidth] = useState<number | null>(null);
    useEffect(() => {
        if (!tableEl || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver((entries) => { const width = entries[0]?.contentRect.width; if (width) setTableWidth(Math.round(width)); });
        observer.observe(tableEl);
        return () => observer.disconnect();
    }, [tableEl]);
    const openTray = trayId ?? ownTray;
    // Whether a row may open windows (Tynn #706: never Genie's own row, only workspaces this window may open), and its shell
    // opener: one for the windows column and the tray's `Terminal →` (Tynn #851, #857).
    // GENIE'S OWN ROW opens Genie's own scratch terminal (the home folder: Tynn #1058 L5 gave it this home when the client's
    // tray went), and no Files: Genie's own workspace has no folder of the person's to show.
    const isGenieRow = (row: AgentRow) => row.id === genie?.id;
    const opensWindows = (row: AgentRow) => windowEntriesFor(row.workspaceId, scopeWorkspaceId).length > 0 && (!isGenieRow(row) || onOpenTerminalWindow !== undefined);
    const terminalOpenerFor = (row: AgentRow) => opensWindows(row) && onOpenTerminalWindow ? () => onOpenTerminalWindow(row.workspaceId) : undefined;
    const go = (route: string) => { if (onNavigate) onNavigate(route); else if (route.startsWith('genie://agent/')) onOpenAgent(route.slice('genie://agent/'.length)); };
    const visibleIds = shown.map((row) => row.id);
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            // J / K / Enter move through the AGENTS table; the Activity tab has none of it (Tynn #1134).
            if (tab !== 'agents') return;
            if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('button,a,select,summary,[role="button"],[role="menuitem"],[role="radio"]'))) return;
            const action = dashboardAction({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, shiftKey: event.shiftKey, typing: isTypingTarget(event.target as never) });
            if (action === null) return;
            event.preventDefault();
            if (action === 'next-row') setOwnFocus(stepFocus(visibleIds, focused, 1));
            else if (action === 'prev-row') setOwnFocus(stepFocus(visibleIds, focused, -1));
            else if (action === 'open') { if (focused !== null && visibleIds.includes(focused)) onOpenAgent(focused); }
            else if (action === 'reveal') setOwnReveal((value) => value !== null || focused === null ? null : focused);
            else if (action === 'tray') setOwnTray((value) => focused === null || value === focused ? null : focused);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [visibleIds, focused, onOpenAgent, tab]);
    const band = deckBand(items);
    const staleItems = dismissableStale(band);
    const olderItems = dismissableOlderThan(band, waiting?.now ?? Date.now(), DAY_MS);
    // One that may only look (Tynn #1265) has no AgentInbox to open.
    const strip = waiting ? signalStrip(waiting.signals).filter((s) => !looking || (s.kind !== 'mail' && s.action === undefined)) : [];
    const counted = summaryChips(all).filter((chip) => chip.state !== 'sleeping' && chip.state !== 'stopped');
    const workspaceOf = (row: AgentRow) => workspaces?.find((workspace) => workspace.id === row.workspaceId);
    const nameOf = (row: AgentRow) => {
        const workspace = workspaceOf(row);
        return row.id === genie?.id ? 'Genie' : workspace?.name ?? (workspace?.path ? workspace.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? row.workspaceId : row.workspaceId);
    };
    // "Dismiss all" refused (Tynn #600): said until it is put away. Its button may be gone by then, with the questions it was for.
    const bulk = waiting?.formRefusal ?? null;
    const refusal = bulk !== null && (bulk.itemId === 'deck:stale' || bulk.itemId === 'deck:older') && bulk !== putAway ? bulk : null;
    const legend = rows.some((row) => row.fidelity !== 'declared');
    // The columns this board draws (Tynn #769): only those some shown row fills; the windows column when any row opens windows.
    // And of those, the ones that FIT the table as measured (beside genie's chat the board is ~400 px): least needed dropped first.
    const badgesOf = (row: AgentRow) => waitingBadges(groups.byAgent.get(row.id) ?? []);
    const { columns, short } = fitBoard(dashboardColumns(shown, { windows: shown.some(opensWindows), stop: onStopAgent !== undefined }), { width: boardWidth ?? tableWidth, names: shown.map((row) => row.name), status: shown.map((row) => ({ word: statusOf(row).word, badges: badgesOf(row) })) });

    if (workspaces === null) {
        return (
            <div data-dashboard="loading" data-surface="dashboard" className="flex h-full flex-col gap-2 p-7">
                {[0, 1, 2].map((i) => (
                    <div key={i} className="h-8 w-full animate-pulse rounded-md bg-[var(--bg-2)]" />
                ))}
            </div>
        );
    }

    /**
     * THE FIRST RUN — and this was missing until somebody opened the window.
     *
     * With no workspaces there are no groups, so the board rendered its header and its column
     * headers over **a completely blank body**. Every markup test passed, because every test
     * handed it workspaces — which is what a test author thinks to write, and the one state
     * every new user sees first is the one nobody fixtures.
     *
     * It failed the owner's acceptance bar outright: *"a person who has never used Genie,
     * given no instructions, reaches the Dashboard and opens an agent within 30 seconds."*
     * There was nothing on the screen to click.
     *
     * So: no table at all, because column headers over a void read as a list that failed to
     * load. One sentence that is true, and the single action that leads anywhere.
     */
    if (starting && !(contacts && firstRun)) {
        return (
            <div data-dashboard="first-run" data-surface="dashboard" className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
                <h1 className="text-lg font-semibold tracking-tight">Nothing is being worked on yet</h1>
                <p className="max-w-[46ch] text-[13px] text-[var(--fg-3)]">
                    A workspace is a folder Genie works in. Add one and its agents appear here, with
                    what each is doing and what it has produced.
                </p>
                <Acts instead={<OnlyLookLine />}>
                <Button type="button" size="md" icon="plus" data-add-workspace onClick={onAddWorkspace}>
                    Add a workspace
                </Button>
                {onAddWorkspaceFromGit ? (
                    <Button type="button" size="md" icon="git-branch" data-action="add-from-git" onClick={onAddWorkspaceFromGit}>
                        From a git URL
                    </Button>
                ) : null}
                {onAddWorkspaceFromTynn ? (
                    <Button type="button" size="md" icon="link" data-action="add-from-tynn" onClick={onAddWorkspaceFromTynn}>
                        From Tynn
                    </Button>
                ) : null}
                </Acts>
            </div>
        );
    }

    const named = workspaces.map((w) => ({ id: w.id, name: w.name ?? w.id }));
    if (people?.contact) return <><RelationshipPage key={people.contact.id} state={people} contact={people.contact} workspaces={named} /><ContactsOver state={people} workspaces={named} /></>;

    return (
        <div ref={arcs.surface} data-surface="dashboard" className={`relative flex min-h-0 flex-col ${tab === 'pinned' || (tab === 'contacts' && people) ? 'h-full' : ''}`}>
            <div data-view-header="" className="@container shrink-0 border-b border-[var(--border-1)] px-5 py-2">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[2.5rem_1.75rem] items-center gap-x-3 @min-[880px]:flex @min-[880px]:h-10">
                <div className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden whitespace-nowrap">
                <h1 className="shrink-0 text-lg font-semibold tracking-tight">Dashboard</h1>
                <div className="flex shrink-0 items-center gap-3 text-xs text-[var(--fg-2)]">
                    {counted.map((chip) => (
                        <span key={chip.state} data-chip={chip.state} title={chip.label} style={stateStyle(chip.state)} className="flex items-center gap-1.5">
                            <span className="size-2 shrink-0 rounded-full bg-[var(--agent-status)]" /><span className={CHIP_WORDS[counted.length > 3 ? 'many' : 'few']}>{chip.label}</span><span aria-hidden="true" className={`tabular-nums ${CHIP_NUMBER[counted.length > 3 ? 'many' : 'few']}`}>{chip.label.split(' ', 1)[0]}</span>
                        </span>
                    ))}
                </div>
                </div>
                <div data-dashboard-controls="" className="col-span-2 row-start-2 flex min-w-0 items-center gap-1 whitespace-nowrap @min-[460px]:gap-3">
                {/* The table's own controls are the Agents tab's (Tynn #1134): the Activity tab has its own filters. */}
                {tab === 'agents' && !starting ? <>
                {/* They come and go at the free end of the line, so no filter moves: at its left with one line, else at its right. */}
                {!looking && ((waiting?.onDismissStale && staleItems.length > 0) || (waiting?.onDismissOlder && olderItems.length > 0)) ? <span className="order-last ml-auto flex shrink-0 items-center gap-1 @min-[460px]:gap-1.5 @min-[880px]:order-none @min-[880px]:ml-0">
                {/* The questions nobody waits for any more: exactly the ones on screen, put aside in one go (the Deck's, kept). */}
                {!looking && waiting?.onDismissStale && staleItems.length > 0 ? (
                    <HostButton {...pressOfFeature({ kind: 'deck.dismissStale', ids: [] })} size="xs" type="button" data-action="deck-dismiss-stale" data-deck-stale={staleItems.length} run={() => waiting.onDismissStale?.(staleItems.map((i) => i.id))} title={`Dismiss all stale (${staleItems.length}): every question whose agent no longer waits; each agent is told`} aria-label={`Dismiss all stale (${staleItems.length})`} className={HEADER_BUTTON}>
                        <DismissWords words={`Dismiss all stale (${staleItems.length})`} count={staleItems.length} what="stale" />
                    </HostButton>
                ) : null}
                {/* The questions nobody is going to answer: put aside in one go, each agent told. Only when there are such. */}
                {!looking && waiting?.onDismissOlder && olderItems.length > 0 ? (
                    <HostButton {...pressOfFeature({ kind: 'deck.dismissOlder', olderThanMs: DAY_MS })} size="xs" type="button" data-action="deck-dismiss-older" data-deck-older={olderItems.length} run={() => waiting.onDismissOlder?.(DAY_MS)} title={`Dismiss all older than 1 day (${olderItems.length}): each agent is told its question was dismissed without an answer`} aria-label={`Dismiss all older than 1 day (${olderItems.length})`} className={HEADER_BUTTON}>
                        <DismissWords words={`Dismiss all older than 1 day (${olderItems.length})`} count={olderItems.length} what="old" />
                    </HostButton>
                ) : null}
                </span> : null}
                {/* NEEDS YOU (Tynn #730): only the agents with something waiting, beside the status filters, in the same store. */}
                {waiting ? (
                    <Button type="button" size="xs" icon="hand" data-dashboard-filter="needsYou" className={needsYou.on ? 'ring-1 ring-[var(--warning)]' : ''} title="Needs you" aria-label={`Needs you ${needs}`} aria-pressed={needsYou.on} onClick={needsYou.toggle}>
                        <span className="@min-[460px]:hidden">{needs}</span><span className="hidden @min-[460px]:inline">{`Needs you ${needs}`}</span>
                    </Button>
                ) : null}
                {(['sleeping', 'stopped'] as const).map((kind) => {
                    const active = kind === 'sleeping' ? showSleeping : showStopped;
                    return <Button key={kind} type="button" size="xs" data-dashboard-filter={kind} data-chip={active && all.some((row) => shownState(row) === kind) ? kind : undefined} style={stateStyle(kind)} className={active ? 'ring-1 ring-[var(--agent-status)]' : ''} aria-pressed={active} onClick={() => { if (kind === 'stopped') setStay(NONE_STAY); toggle(kind); }}>
                        {kind === 'sleeping' ? 'Sleeping' : 'Stopped'} {all.filter((row) => shownState(row) === kind).length}
                    </Button>;
                })}
                <span data-key-hints="" className="hidden items-center gap-1 @min-[560px]:flex text-[10px] text-[var(--fg-4)]" title="J / K move the cursor · ↵ opens the agent">
                    {['J', 'K', '↵'].map((key) => <kbd key={key} className="rounded border border-[var(--border-1)] px-1 font-mono">{key}</kbd>)}
                </span>
                </> : null}
                {tab === 'contacts' && people ? <ContactsControls state={people} /> : null}
                </div>
                {/* The account pills are in Genie's title bar, on every view (Tynn #949), not here. */}
                <Button type="button" size="xs" icon="message-square" data-action="chat-genie" className="col-start-2 row-start-1 shrink-0" onClick={() => onChat?.()} title="Chat with genie">Chat <span className="ml-1.5 font-mono text-[11px] text-[var(--fg-4)]">⌘J</span></Button>
            </div>
            </div>
            {/*
             * THE TABS (Tynn #1134, mockup A; the owner, 2026-12-18: "Add an Activity tab to the dashboard that shows these with
             * better context and in rows, not a little box at the top of the main dashboard view"). What sounded is no longer a
             * strip over the table: it is the Activity tab's rows, and the tab says how many are new and how many need him. What
             * needs him keeps its toast and its attention count (Tynn #1068): Activity is the history, never the only place.
             *
             * THE SIGNALS STAND IN THIS ROW TOO (Tynn #1266). They were a bar of their own over the table, and came and went by
             * themselves: every row went 43 px down and up again, under a press on its way. This row is always there and has one
             * height, so nothing that comes or goes in it moves a row.
             */}
            <div ref={setTabsRow} data-dashboard-top="" className="@container flex h-[38px] shrink-0 items-end border-b border-[var(--border-1)] px-5">
            {/* Where even that is too wide, the tabs scroll by themselves: never under what stands beside them. */}
            <div data-dashboard-tabs="" className="-mb-px -mr-3 min-w-0 @lg:mr-0 overflow-x-auto overflow-y-hidden whitespace-nowrap pb-px [scrollbar-width:none]!">
            <Tabs className="w-max" activeTab={tab} onTabChange={(next) => setTab(next === 'activity' || next === 'pinned' || next === 'contacts' ? next : 'agents')}>
                <Tabs.List className="flex w-max shrink-0 items-end gap-0.5 border-b-0 bg-transparent dark:bg-transparent">
                    <Tabs.Tab value="agents" data-dashboard-tab="agents" data-selected={String(tab === 'agents')} className={TAB_BUTTON(tab === 'agents')}>
                        <Icon name="users" size="sm" className="hidden @2xl:inline-flex" /><TabName>Agents</TabName><TabPlace total><span data-agents-count={all.length} title={`${all.length} agent${all.length === 1 ? '' : 's'}`} className={PILL_QUIET}>{upTo99(all.length)}</span></TabPlace>
                    </Tabs.Tab>
                    <Tabs.Tab value="activity" data-dashboard-tab="activity" data-selected={String(tab === 'activity')} className={TAB_BUTTON(tab === 'activity')}>
                        <Icon name="activity" size="sm" className="hidden @2xl:inline-flex" /><TabName>Activity</TabName>
                        <TabPlace two>
                        {tabCounts.fresh > 0 ? <span data-activity-new={tabCounts.fresh} title={`${tabCounts.fresh} new`} className={PILL_QUIET}>{upTo99(tabCounts.fresh)}<span className="sr-only"> new</span></span> : null}
                        {tabCounts.needs > 0 ? <span data-activity-needs={tabCounts.needs} title={`${tabCounts.needs} need you`} className={`${TAB_PILL} inline-flex items-center gap-0.5 bg-[color-mix(in_srgb,var(--warning)_18%,transparent)] text-[var(--warning)]`}><Icon name="hand" size="xs" className="size-2.5 shrink-0" />{upTo99(tabCounts.needs)}<span className="sr-only"> need you</span></span> : null}
                        </TabPlace>
                    </Tabs.Tab>
                    {pins !== null ? (
                        <Tabs.Tab value="pinned" data-dashboard-tab="pinned" data-selected={String(tab === 'pinned')} className={TAB_BUTTON(tab === 'pinned')}>
                            <Icon name="pin" size="sm" className="hidden @2xl:inline-flex" /><TabName>Pinned</TabName>
                            <TabPlace>{pinsProblem !== null ? <span role="img" aria-label="The pins cannot be read" className="text-[var(--danger)]"><Icon name="triangle-alert" size="xs" /></span>
                                : pins.length > 0 ? <span data-pins-count={pins.length} data-pins-fresh={pinsFresh(pins) ? '' : undefined} title={`${pins.length} pinned`} className={pinsFresh(pins) ? PILL_FRESH : PILL_QUIET}>{upTo99(pins.length)}</span> : null}</TabPlace>
                        </Tabs.Tab>
                    ) : null}
                    {people ? <Tabs.Tab value="contacts" data-dashboard-tab="contacts" data-selected={String(tab === 'contacts')} className={TAB_BUTTON(tab === 'contacts')}>
                        <Icon name="contact" size="sm" className="hidden @2xl:inline-flex" /><TabName>Contacts</TabName><TabPlace total>{people.view?.contacts ? <span data-contacts-count={people.view.contacts.length} title={`${people.view.contacts.length} contact${people.view.contacts.length === 1 ? '' : 's'}`} className={PILL_QUIET}>{upTo99(people.view.contacts.length)}</span> : null}</TabPlace>
                    </Tabs.Tab> : null}
                </Tabs.List>
            </Tabs>
            </div>
            {/* Silent unless something is true, and every signal a door (the Deck's, kept). Where the words do not fit, the icon and the count. */}
            {tab === 'agents' && strip.length > 0 ? (
                <div data-signal-strip="" className="ml-auto flex min-w-12 shrink-[99] items-center gap-2 self-center overflow-x-auto p-0.5 pl-3 [scrollbar-width:none]!">
                    {strip.map((signal) => signal.action ? (
                        <HostButton action={updateAction(signal.action)} size="xs" key={signal.kind} type="button" icon={SIGNAL_ICON[signal.kind]} data-signal={signal.kind} data-nav={signal.route} data-action={signal.action} title={signal.label} aria-label={signal.label} run={() => waiting?.onSignalAction?.(signal.action!)} className={`${HEADER_BUTTON} shrink-0 whitespace-nowrap`}>
                            <span data-signal-words="" className="hidden @3xl:inline">{signal.label}</span>
                            {signal.count !== undefined ? <span data-signal-count="" className="tabular-nums @3xl:hidden">{signal.count}</span> : null}
                        </HostButton>
                    ) : (
                        <Button size="xs" key={signal.kind} type="button" icon={SIGNAL_ICON[signal.kind]} data-signal={signal.kind} data-nav={signal.route} data-action={signal.action} title={signal.label} aria-label={signal.label} onClick={() => go(signal.route)} className={`${HEADER_BUTTON} shrink-0 whitespace-nowrap`}>
                            <span data-signal-words="" className="hidden @3xl:inline">{signal.label}</span>
                            {signal.count !== undefined ? <span data-signal-count="" className="tabular-nums @3xl:hidden">{signal.count}</span> : null}
                        </Button>
                    ))}
                </div>
            ) : null}
            </div>
            {tab === 'contacts' && people ? <><ContactsTab state={people} /><ContactsOver state={people} workspaces={named} /></> : tab === 'pinned' ? <PinnedTab hibernated={hibernatedIds} /> : tab === 'activity' ? <ActivityTab rows={all} workspaces={workspaces} waiting={waiting} now={activityNow} initialFilter={activityFilter} width={boardWidth} /> : starting ? firstRun : <>
            {/*
             * NO GENIE ROW (Tynn #1068; it was at the top since Tynn issue #770, and before that at the bottom): what belongs to no
             * agent, or to an agent with no row here, is a toast in the bottom-left column on every page (core/genie-notices.ts) -
             * ACTION NEEDED until he acts, INFO until it times out - never an item folded into a row he has to find.
             */}
            <div ref={setTableEl} data-dashboard-table="" className="grid gap-x-4" style={{ gridTemplateColumns: dashboardGridTemplate(columns) }}>
            <div data-dashboard-columns="" className={`${SUBGRID} ${ROW_EDGE} h-7 items-center border-b border-[var(--border-1)] border-l-transparent text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]`}>
                {columns.map((column) => column === 'stop'
                    ? <div key={column} data-column-header="stop" className="relative -ml-2"><span className="sr-only">{COLUMN_LABEL.stop}</span></div>
                    : column === 'windows'
                    // Icon only (Tynn #706): the tooltip says what the column is.
                    ? <div key={column} data-column-header="windows" title={COLUMN_LABEL.windows} aria-label={COLUMN_LABEL.windows} className="flex items-center justify-end"><Icon name="app-window" size="xs" /></div>
                    : <span key={column} data-column-header={column} className="truncate">{COLUMN_LABEL[column]}</span>)}
            </div>
            <div data-dashboard-list="" className={SUBGRID}>
                {shown.map((row) => <Fragment key={row.id}>
                    <AgentRowView columns={columns} onStop={stopHere} onStart={onStartAgent} waiting={groups.byAgent.has(row.id) ? { badges: badgesOf(row), short, open: isOpen(row.id), onToggle: () => toggleOpen(row.id) } : undefined} row={row} workspaceName={nameOf(row)} root={workspaceOf(row)?.path} workspaceColor={workspaceOf(row)?.color} workspaceFault={faults?.[row.workspaceId]} workspacePulsed={pulsing?.has(row.workspaceId)} onLocateRepo={onLocateRepo} onLocateFolder={onLocateFolder} onOpenWorkspace={row.id === genie?.id ? undefined : onOpenWorkspace} emoji={rowEmoji?.[row.id]} switchOffer={(() => { const offer = onSwitchAccount ? accounts?.offers.find((o) => o.provider === row.provider) : undefined; return offer && offer.targets.length > 0 && onSwitchAccount ? { offer, onSwitch: onSwitchAccount } : undefined; })()} onOpen={onOpenAgent} onOpenPage={onOpenAgentPage} onFix={onFix} takingOver={takingOver?.has(row.id)} focused={row.id === focused} reveal={reveal} onReveal={setOwnReveal} onArc={arcHandlers} windows={opensWindows(row) ? { onTerminal: terminalOpenerFor(row), onFiles: !isGenieRow(row) && onOpenFilesWindow ? () => onOpenFilesWindow(row.workspaceId) : undefined } : undefined} />
                    {openTray === row.id ? <RowTrayView row={row} root={workspaceOf(row)?.path} onNavigate={go} onTerminal={terminalOpenerFor(row)} /> : null}
                    {rowProps && groups.byAgent.has(row.id) && isOpen(row.id) ? <WaitingItems owner={row.id} items={groups.byAgent.get(row.id)!} row={rowProps} /> : null}
                </Fragment>)}
            </div>
            </div>
            {workspaces.length === 0 ? <p data-dashboard-no-active-workspaces="" role="status" className="px-7 py-5 text-[13px] text-[var(--fg-3)]">No active workspaces. Redock a hibernated workspace from the sidebar to see it here.</p>
                : waiting && needsYou.on && shown.length === 0 && !lines.some((l) => l.missing) ? <p data-needs-you="empty" role="status" className="px-7 py-5 text-[13px] text-[var(--fg-3)]">Nothing needs you.</p>
                : shown.length === 0 && !(waiting && needsYou.on) ? <p role="status" className="px-7 py-5 text-[13px] text-[var(--fg-3)]">No agents shown. Use Sleeping or Stopped to include those agents.</p> : null}
            {lines.map(({ workspace, empty, missing }) => <div key={workspace.id} {...(empty ? { 'data-empty-workspace': workspace.id } : { 'data-workspace-line': workspace.id })} data-workspace={workspace.id} {...(pulsing?.has(workspace.id) ? { 'data-workspace-pulse': 'true' } : {})} className={`@container flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--border-1)] px-7 py-3 text-xs text-[var(--fg-3)]${pulsing?.has(workspace.id) ? ` ${WORKSPACE_PULSE}` : ''}`}>
                {workspace.color ? <WorkspaceSwatch color={workspace.color} /> : null}
                <span className="min-w-0 truncate">{workspace.name ?? workspace.id}{empty ? ' has no agents yet.' : ''}</span>
                {/* The folder is not there: the message takes the width that is left, its path cut in the middle (the whole text
                    is its title); in a narrow Dashboard it drops to its own line under the name, the buttons at the right. */}
                {missing ? (() => { const text = faults![workspace.id]!.text; const parts = faultTextParts(text); return (
                    <span data-workspace-missing={workspace.id} title={text} className="order-last flex min-w-0 flex-1 basis-full text-[var(--warning)] @2xl:order-none @2xl:basis-0"><span className="truncate">{parts.head}</span><span className="shrink-0 whitespace-nowrap">{parts.tail}</span></span>
                ); })() : null}
                {looking ? null : <span data-workspace-actions={workspace.id} className={`flex shrink-0 items-center gap-2${missing ? ' ml-auto' : ''}`}>
                    {/* With its folder gone there is no place for an agent’s files: the host refuses it, so it is not offered (Tynn #1490). */}
                    {empty && !missing ? <Button type="button" size="xs" icon="plus" data-add-agent={workspace.id} className="shrink-0 whitespace-nowrap" onClick={() => onAddAgent?.(workspace.id)}>Add an agent</Button> : null}
                    {missing ? <HostButton {...workspacePress('workspace.locate', workspace.id)} refusedAtFoot={workspace.name ?? workspace.id} type="button" size="xs" icon="triangle-alert" data-action="locate-folder" title="Locate folder" className="shrink-0 whitespace-nowrap" run={(theirs) => onLocateFolder?.(workspace.id, theirs)}>Locate folder</HostButton> : null}
                </span>}
                {missing ? null
                    : faults?.[workspace.id] ? <><span data-workspace-fault={faults[workspace.id]!.repo} className="text-[var(--warning)]">{faults[workspace.id]!.text}</span><Acts><HostButton action="repo.locate" of={`${workspace.id}/${faults[workspace.id]!.repo}`} type="button" size="xs" variant="ghost" icon="triangle-alert" data-action="locate-repo" run={(theirs) => onLocateRepo?.(workspace.id, faults[workspace.id]!.repo, theirs)}>Locate repo</HostButton></Acts></> : null}
            </div>)}
            {/* What the marks mean, under the rows (Tynn #1525): it comes with the first agent that needs it, and moved every row down. */}
            {legend ? <div data-legend="" className="flex shrink-0 flex-wrap gap-5 border-t border-[var(--border-1)] px-7 py-2 text-xs text-[var(--fg-3)]">
                <span className="flex items-center gap-1.5"><span className="size-[7px] rounded-full bg-[var(--fg-3)]" />Declared — reports plan, deliveries, comms, usage</span>
                <span className="flex items-center gap-1.5"><span className="size-[7px] rounded-full border-[1.5px] border-[var(--fg-3)]" />Observed — terminal activity, commits and file writes only</span>
                <span className="flex items-center gap-1.5"><span className="size-[7px] rounded-full border-[1.5px] border-dashed border-[var(--fg-3)]" />Remote — presence only</span>
            </div> : null}
            <MailSignalLayer signals={mailSignals ?? []} />
            {arcs.paths ? <FlightPaths arcs={arcs.paths.arcs} size={arcs.paths.size} pointer={arcs.paths.pointer} reducedMotion={arcs.paths.reducedMotion} /> : null}
            </>}
            {refusal !== null ? <PageRefusals><PageRefusal action="deck-refusal-dismiss" onPutAway={() => setPutAway(refusal)}><p data-deck-refusal={refusal.itemId}>{refusal.reason}</p></PageRefusal></PageRefusals> : null}
        </div>
    );
}

/**
 * ONE RATE-LIMIT PILL PER PROVIDER in Genie's title bar (the owner, 2026-10-26; moved off the Dashboard header, Tynn #949): its logo and its most constrained
 * window. A click or Enter opens a POPOVER with every window (the owner, 2026-10-31: "can we make these cleaner? this
 * should be a popover not a tooltip"). Buffered in main, so this redraws at most once per provider per buffer.
 */
export interface RateLimitPillsProps {
    limits: Readonly<Record<string, Headroom>>;
    now?: number | undefined;
    /** Every known account and the standing offers (Tynn #483): a provider with accounts draws its account chip instead. */
    accounts?: AccountsSnapshot | undefined;
    onSwitchAccount?: ((provider: string, choose?: string) => void) | undefined;
    onDismissSwitchOffer?: ((id: string) => unknown) | undefined;
    /** Tynn #1182: open Settings → Providers. */
    onOpenSettings?: (() => void) | undefined;
    /** Tynn #1011: add a Claude account of its own, or make one active. */
    onAccountsAct?: ((action: AccountsAction) => Promise<AccountsActResult>) | undefined;
    /** An API key for an account (Tynn #1452). */
    onKeepAccountKey?: OnKeepKey | undefined;
}

export function RateLimitPills({ limits, now: pinned, accounts, onSwitchAccount, onDismissSwitchOffer, onAccountsAct, onKeepAccountKey, onOpenSettings }: RateLimitPillsProps) {
    // Re-read twice a minute: a window that resets while the header is open turns Refreshed without a new reading.
    const now = useNow(true, pinned, 30_000);
    const viewOf = (p: string) => accounts?.providers.find((v) => v.provider === p) ?? null;
    const providers = [...new Set([...Object.keys(limits), ...(accounts?.providers.map((v) => v.provider) ?? [])])].sort();
    if (providers.length === 0) return null;
    return (
        <div data-rate-limits="" className="flex min-w-0 items-center gap-x-1.5">
            {providers.map((p) => {
                const view = viewOf(p);
                if (view) return <AccountsChip key={p} view={view} offer={accounts?.offers.find((o) => o.provider === p) ?? null} now={now} onSwitch={onSwitchAccount} onDismissOffer={onDismissSwitchOffer} onAccountsAct={onAccountsAct} signIns={accounts?.signIns} signInFailures={accounts?.signInFailures} clouds={accounts?.clouds} awsSetUp={accounts?.awsSetUp} keys={accounts?.keys} onKeepKey={onKeepAccountKey} onOpenSettings={onOpenSettings} />;
                return limits[p] ? <RateLimitPill key={p} provider={p} limit={limits[p]!} now={now} /> : null;
            })}
        </div>
    );
}

const LEVEL_TEXT: Readonly<Record<LimitLevel, string>> = { ok: 'text-[var(--fg-2)]', warning: 'text-[var(--warning)]', danger: 'text-[var(--danger)]' };
const LEVEL_FILL: Readonly<Record<LimitLevel, string>> = { ok: 'bg-[var(--success)]', warning: 'bg-[var(--warning)]', danger: 'bg-[var(--danger)]' };

function RateLimitPill({ provider, limit, now }: { provider: string; limit: Headroom; now: number }) {
    const [open, setOpen] = useState(false);
    // Every window past its reset: Refreshed, never the last figure (Tynn #478).
    const refreshed = allRefreshed(limit, now);
    const tight = tightestWindow(limit, now);
    const level = refreshed ? 'ok' : limitLevel(tight);
    const name = providerName(provider);
    return (
        <Popover placement="bottom-end" open={open} onOpenChange={setOpen}>
            <Popover.Trigger>
                <Button
                    type="button"
                    size="xs"
                    data-rate-limit={provider}
                    data-level={level}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    aria-label={refreshed ? `${name} rate limits: refreshed` : `${name} rate limits: ${usedSaid(tight)} ${windowWords(tight.window)}`}
                    // Enter and Space toggle here and cancel the click the browser would add, so one key press is one toggle.
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!open); } }}
                    className={`gap-1 hover:bg-[var(--bg-2)] ${open ? 'bg-[var(--bg-2)]' : ''}`}
                >
                    <ProviderLogo provider={provider} size="xs" className="text-[var(--fg-3)]" />
                    <span className={`tabular-nums ${LEVEL_TEXT[level]}`}>{refreshed ? 'Refreshed' : usedWords(tight)}</span>
                    <span className="text-[11px] text-[var(--fg-4)]">{tight.window}</span>
                </Button>
            </Popover.Trigger>
            <Popover.Content
                role="dialog"
                aria-label={`${name} rate limits`}
                data-rate-limit-popover={provider}
                className="w-60 border-[var(--border-1)] bg-[var(--surface-raised)] p-3 text-[var(--fg-1)]"
            >
                <RateLimitDetail provider={provider} limit={limit} now={now} />
            </Popover.Content>
        </Popover>
    );
}

/** The popover: the provider's logo (and plan, when reported), then one row per window — only reported figures. */
export function RateLimitDetail({ provider, limit, now }: { provider: string; limit: Headroom; now: number }) {
    return (
        <div data-rate-limit-detail={provider} className="flex flex-col gap-3 text-xs">
            <span className="flex items-center gap-1.5">
                <ProviderLogo provider={provider} size="md" />
                {limit.plan ? <span className="text-[var(--fg-3)]">{limit.plan}</span> : null}
            </span>
            {limitRows(limit).map((w) => ('unknown' in w ? (
                <div key={w.window} data-rate-limit-window={w.window} data-level="unknown" className="flex items-center gap-2 text-[var(--fg-3)]">
                    <span className="w-12 shrink-0 text-[var(--fg-2)]">{w.window}</span>
                    <Icon name="circle-help" size="xs" />
                    <span>unknown</span>
                </div>
            ) : readLimitWindow(w, now).refreshed ? (
                <div key={w.window} data-rate-limit-window={w.window} data-level="refreshed" className="flex items-center gap-2 text-[var(--fg-3)]">
                    <span className="w-12 shrink-0 text-[var(--fg-2)]">{w.window}</span>
                    <span data-rate-limit-pct="">Refreshed</span>
                </div>
            ) : (
                <div key={w.window} data-rate-limit-window={w.window} data-level={limitLevel(w)} className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                        <span className="w-12 shrink-0 text-[var(--fg-2)]">{w.window}</span>
                        <span role="progressbar" aria-label={`${w.window} used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={usedPct(w)} className="block h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-3)]">
                            <span data-rate-limit-fill="" className={`block h-full rounded-full ${LEVEL_FILL[limitLevel(w)]}`} style={{ width: `${usedPct(w)}%` }} />
                        </span>
                        <span data-rate-limit-pct="" className={`w-16 shrink-0 text-right tabular-nums ${LEVEL_TEXT[limitLevel(w)]}`}>{usedWords(w)}</span>
                    </div>
                    <div className="flex flex-col pl-14">
                        <span data-rate-limit-reset="" className="text-[var(--fg-2)]">{resetsIn(w.resetsAtMs, now)}</span>
                        <span data-rate-limit-at="" className="text-[11px] text-[var(--fg-4)]">{shortDateTime(w.resetsAtMs)}</span>
                    </div>
                </div>
            )))}
        </div>
    );
}
