import { Button, Icon, VirtualList } from '@particle-academy/react-fancy';
import { countRender } from '../render-count.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { rowsInRange, type TimeRange } from '../../core/lanes.js';
import { lastTurnAt, openCallState, type CallsNow } from '../../core/call-state.js';
import { STREAM_LIVE_ROWS, type PreparedStream } from '../../core/stream-prep.js';
import {
    LedgerRowCache,
    findRows,
    visibleRows,
    waitsFor,
    type ComingBack,
    type StreamFilter,
    type TimedEvent,
} from '../../core/stream-view.js';
import type { ToolOutputReply } from '../../core/tool-row-bound.js';
import type { SilentCall as SilentCallInfo } from '../../core/hung-call.js';
import { useStreamPrep } from '../use-stream-prep.js';
import { SilentCall } from './SilentCall.js';
import { useReadersDay } from '../use-readers-day.js';
import { StreamRow, type StreamMarkup } from './StreamRow.js';

/**
 * THE STREAM — a windowed ledger.
 *
 * `VirtualList` does the hard parts: only the visible slice is in the DOM, row heights are
 * **measured** rather than predicted, `scrollToId` resolves a deep link, and tail-following
 * sticks to the bottom as rows arrive.
 *
 * ## The deep-link trap, measured by the component's author
 *
 * A pending `scrollToId` wins over `followTail` *while it resolves* — but if `followTail` is
 * still `true` when the link lands, the list resumes following and carries the reader straight
 * back to the bottom. So **arriving with `?at=` starts with following OFF**, which is also the
 * only sensible reading of the intent: a link to one event is a request to look at that event.
 *
 * ## Tail-follow breaks on INTENT, not on position
 *
 * Any upward gesture stops it immediately, even while the list is still pinned to the bottom.
 * Position cannot tell "the human scrolled up" from "content grew downward", so a
 * position-only implementation follows through a wheel-up and then yanks the reader back on
 * the next append. `VirtualList` handles that; this component only has to honour
 * `onFollowChange` by actually updating its state — until it does, nothing changes.
 */

const NO_ROWS: readonly TimedEvent[] = [];

export interface StreamProps {
    /** The RAW ledger, never a folded or filtered one (core/stream-prep.ts, Tynn #1296): the filters below are applied here. */
    rows: readonly TimedEvent[];
    /** `rows` already folded by the caller (`useStreamPrep`), when it reads them too; absent = folded here. */
    prepared?: PreparedStream | undefined;
    /** The time range from the route; `null`/absent = all of it. */
    range?: TimeRange | null | undefined;
    /** `null` = not filtering, which is a different state from filtering to nothing. */
    lanes: readonly StreamFilter[] | null;
    /** Only these calls (Tynn #1426: one helper's own steps); `null`/absent = everything. Keep it stable. */
    only?: ReadonlySet<string> | null | undefined;
    /** The `?at=` anchor from the route. */
    at: string | null;
    selectedId: string | null;
    onSelect: (id: string) => void;
    /** Diffs, keyed by row id. Absent = computed here from each edit's own old/new strings (`editLineCounts`); a call that carried none gets no counts — never a `+0 −0`. */
    diffs?: ReadonlyMap<string, { plus: number; minus: number; newFile: boolean }> | undefined;
    /** The agent's name, for its message rows' speaker label. */
    agentName?: string | undefined;
    /** The workspace's folder: an edited file in it is said by its path from there (Tynn #1306). */
    root?: string | undefined;
    /** The agent's account is on a subscription plan (its ledger holds a plan's limit reading): costs read as API prices (Tynn #747). */
    onPlan?: boolean | undefined;
    /** The empty state's actions (the board): `Message <agent> ⌘J` and `Edit <persona>`; absent = no button. */
    persona?: string | null | undefined;
    onChat?: (() => void) | undefined;
    onEditPersona?: (() => void) | undefined;
    /** The find query (`/`). An empty result says which nothing it is. */
    findQuery?: string | undefined;
    /**
     * The turn is RUNNING (the session reports `working`). Then the last row, when it is a thought, is the thought
     * still arriving — the board's live `Thinking…` row with its pulsing bar. Off by default: a replayed thread's last
     * thought is finished, and a bar pulsing on it would claim an agent is thinking that is not.
     */
    live?: boolean | undefined;
    /** What the session says of calls without an end (core/call-state.ts); keep it stable. Absent = the ledger's word: running. */
    calls?: CallsNow | undefined;
    /** What the agent's next run begins with (`comingBack`): what a kept message waits for; keep it stable. Absent = not known. */
    coming?: ComingBack | undefined;
    /** The parked divider's words (`turn parked · waiting on you 0:42`) while an approval waits; `null` otherwise. */
    parked?: string | null | undefined;
    /** The stream cursor (`j`/`k`): the row it is on, or null. A focus, not the selection. */
    cursorId?: string | null | undefined;
    /** What an agent message's pills may open, and the opener for a person's click (genie#1263). Absent = words only. */
    markup?: StreamMarkup | undefined;
    /** A tool row's whole output, asked of the host when a person opens the row (Tynn story #386). Keep it stable. */
    loadToolOutput?: ((toolCallId: string) => Promise<ToolOutputReply>) | undefined;
    /**
     * A call that has gone silent (Tynn #950): shown right under that call's own row, with `Stop this call` when the
     * window can act (`onStop`). `null`/absent = none. A call whose row is not on screen (a lane filter) shows nowhere.
     */
    silentCall?: { call: SilentCallInfo; onStop?: (() => void) | undefined } | null | undefined;
}

/**
 * Whether to tail-follow on arrival.
 *
 * Its own function so the rule is testable and stated once: **a deep link turns following
 * off.** See the note above — this is the difference between landing on the event somebody
 * sent you and being dragged to the bottom a moment later.
 */
export function initialFollowTail(at: string | null): boolean {
    return at === null;
}

export function Stream({ rows, prepared: given, range = null, lanes, only = null, at, selectedId, onSelect, diffs, agentName, root, onPlan = false, persona = null, onChat, onEditPersona, findQuery = '', live = false, calls, coming, parked = null, cursorId = null, markup, loadToolOutput, silentCall = null }: StreamProps) {
    countRender('Stream');
    const [following, setFollowing] = useState(() => initialFollowTail(at));
    const [unseen, setUnseen] = useState(0);
    // Thoughts opened to their whole reasoning, by row id.
    const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
    // Stable, so a memoised row is not drawn again for a new callback (genie#1340).
    const toggle = useCallback((id: string) => setExpanded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
    // A row the push did not change keeps its mapped object (core/stream-view.ts LedgerRowCache): it is not drawn again.
    const day = useReadersDay();
    const rowCache = useRef<LedgerRowCache | null>(null);
    rowCache.current ??= new LedgerRowCache();

    // A deep link arriving later — an agent sends one mid-turn — must stop following too.
    useEffect(() => {
        if (at !== null) setFollowing(false);
    }, [at]);

    /**
     * NEVER THE WHOLE LEDGER PER PUSH (the owner, 2026-10-22). `StreamPrep` folds only the rows a push adds
     * (core/stream-prep.ts), and Following Live the list holds the last STREAM_LIVE_ROWS activity rows; the rows behind
     * them page in from the control above the list. Parked, the window holds still (new rows arrive below without moving
     * what is on screen); back at the end it is the live 500 again. A deep link gets the whole stream.
     */
    const own = useStreamPrep(given ? NO_ROWS : rows);
    const stream = given ?? own;
    const [extra, setExtra] = useState(0);
    const parkedStart = useRef<number | null>(null);
    useEffect(() => { if (following) { setExtra(0); parkedStart.current = null; } }, [following]);

    const view = useMemo(() => {
        // Token deltas and durations are computed over the WHOLE stream, then the filter is
        // applied. Computing them after filtering would attribute a thought's cost from
        // whichever usage rows happened to survive the lane selection — a number that changes
        // when you change the view, which is the definition of a figure not worth printing.
        // The activity: replies live in the chat, debug notices are not rows (`activityRows`).
        // The same as activityRows → resolveThinkTokens → resolveTurnCosts, resolveToolDurations over every frame (BEFORE
        // the updates fold into their call), and each compaction's summarised turns over the WHOLE stream — as a fold.
        // The range, the find and the lanes pick among the FOLDED rows: a call that began in the range shows how it ended.
        const { rows: withTokens, durations, summarised, deliveries } = stream;
        const mine = only === null ? withTokens : withTokens.filter((r) => r.event.kind === 'tool' && only.has(r.event.toolCallId));
        const all = visibleRows(findRows(rowsInRange(mine, range), findQuery), lanes);
        // Following Live: the last STREAM_LIVE_ROWS (+ pages asked for). Parked: where it was. A deep link: everything.
        const liveStart = Math.max(0, all.length - STREAM_LIVE_ROWS - extra);
        const start = at !== null ? 0 : following ? liveStart : Math.min(parkedStart.current ??= liveStart, liveStart);
        const visible = start === 0 ? all : all.slice(start);

        const turnAt = calls ? lastTurnAt(withTokens) : null;
        const mapped = visible.map((row) => {
            const context =
                row.event.kind === 'tool'
                    ? {
                          durationMs: durations.get(row.event.toolCallId),
                          // A real diff: given, or counted from the edit's own old/new strings (by the cache, once per
                          // edit). Never estimated.
                          diff: diffs?.get(row.id),
                          agentName,
                          root,
                          open: calls ? openCallState(row, calls, turnAt) : undefined,
                      }
                    : row.event.kind === 'divider'
                      ? { summarisedTurns: summarised.get(row.id), agentName, ...(row.event.phase === 'running' && !live ? { over: true } : {}) }
                      : row.event.kind === 'usage'
                        ? { agentName, onPlan }
                        : row.event.kind === 'prompt_delivery'
                          ? { agentName, waits: waitsFor(row, deliveries, coming) }
                          : row.event.kind === 'notice'
                            ? { agentName, day }
                            : { agentName };
            return rowCache.current!.row(row, context);
        });
        return { rows: mapped, behind: start, toolRows: visible };
    }, [stream, range, findQuery, lanes, only, diffs, agentName, root, onPlan, calls, coming, at, following, extra, live, day]);
    const prepared = view.rows;
    // THE SILENT CALL'S OWN ENTRY (Tynn #950): the shown row that is that call (its updates are folded into one row).
    const silentId = silentCall?.call.toolCallId ?? null;
    const silentRowId = useMemo(
        () => (silentId === null ? null : view.toolRows.find((r) => r.event.kind === 'tool' && r.event.toolCallId === silentId)?.id ?? null),
        [view, silentId],
    );

    // The live thought: the LAST row of the whole stream (not of the filtered view) while the turn runs.
    const whole = given?.rows ?? rows;
    const last = whole.at(-1);
    const liveId = live && last && last.event.kind === 'think' ? last.id : null;
    // The agent's words still arriving, the same way: drawn progressively (react-fancy 5.68), every other prose row whole.
    const arrivingId = live && last && last.event.kind === 'message' && last.event.speaker === 'agent' ? last.id : null;

    /**
     * The empty state.
     *
     * Stream is ALWAYS present for a declared agent and is never gated on anything. With no
     * events it says so and the composer stays — it does not hide. §0.4 is a finished UI that
     * was unreachable because one condition decided it should not render.
     *
     * The sentence distinguishes the two cases a blank panel would merge: an agent that has
     * not been asked anything yet, and a lane filter that excludes everything.
     */
    // A find that matches nothing leaves only the structure rows; the reader asked a question and gets its answer.
    if (findQuery.trim() !== '' && !prepared.some((r) => r.kind !== 'turn' && r.kind !== 'compacted')) {
        return (
            <div data-stream="empty" data-find-empty="" className="flex h-full items-center justify-center px-8 text-center text-[13px] text-[var(--fg-3)]">
                Nothing says “{findQuery.trim()}”. Clear the find to see the whole turn.
            </div>
        );
    }

    if (prepared.length === 0) {
        const filtered = whole.length > 0;
        if (filtered) {
            return (
                <div data-stream="empty" className="flex h-full items-center justify-center px-8 text-center text-[13px] text-[var(--fg-3)]">
                    {only === null ? 'No events in the selected lanes. Clear the filter to see the whole turn.' : 'No steps of this helper are here.'}
                </div>
            );
        }
        // The board's empty state: a heading, the sentence, `Message <agent> ⌘J` as the primary action, `Edit <persona>`.
        return (
            <div data-stream="empty" className="flex h-full flex-col items-start justify-center gap-2 px-12 text-[13px] text-[var(--fg-3)]">
                <div className="text-[15px] font-semibold text-[var(--fg-1)]">No events yet</div>
                <p className="max-w-[420px] leading-normal">Nothing has happened in this session. Send {agentName ?? 'the agent'} a message and the ledger fills in, one line per event.</p>
                {onChat || (persona && onEditPersona) ? (
                    <div data-empty-actions="" className="mt-1 flex w-full flex-wrap items-center gap-2">
                        {onChat ? (
                            <Button size="xs" color="blue" labelClassName="contents" type="button" data-action="chat" onClick={onChat} className="flex items-center gap-1.5 rounded-lg px-3 py-1 text-[12px] font-medium">
                                Message {agentName ?? 'the agent'}
                                <span className="font-mono text-[10px] opacity-80">⌘J</span>
                            </Button>
                        ) : null}
                        {persona && onEditPersona ? (
                            <Button size="xs" labelClassName="contents" type="button" data-action="edit-persona" title={`Edit ${persona}`} onClick={onEditPersona} className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-[var(--border-1)] px-3 py-1 text-[12px] text-[var(--fg-1)] hover:bg-[var(--bg-2)]">
                                Edit <span className="truncate font-mono">{persona}</span>
                            </Button>
                        ) : null}
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div data-stream="rows" className="flex h-full flex-col">
            {view.behind > 0 ? (
                <Button size="xs" type="button" data-stream-earlier={view.behind} onClick={() => { parkedStart.current = Math.max(0, view.behind - STREAM_LIVE_ROWS); setExtra((n) => n + STREAM_LIVE_ROWS); }} className="shrink-0 self-center py-1 font-mono text-[11px] text-[var(--fg-3)] hover:text-[var(--fg-1)]">
                    {view.behind.toLocaleString('en-US')} earlier {view.behind === 1 ? 'row' : 'rows'} · show more
                </Button>
            ) : null}
            <div className="relative min-h-0 flex-1">
            <VirtualList
                items={prepared}
                height="100%"
                // Seeded from the COMMON row, not the average: a one-line event row. Messages
                // wrap and are taller, and their real heights replace the estimate the moment
                // they are on screen.
                estimateRowHeight={28}
                followTail={following}
                onFollowChange={setFollowing}
                onUnseenChange={setUnseen}
                scrollToId={at}
                renderRow={(row) => {
                    const line = <StreamRow row={row} selected={row.id === selectedId} live={row.id === liveId} streaming={row.id === arrivingId} cursor={row.id === cursorId} expanded={expanded.has(row.id)} onToggle={toggle} onSelect={onSelect} markup={markup} loadFull={loadToolOutput} day={day} />;
                    if (row.id !== silentRowId || !silentCall) return line;
                    return (
                        <div data-silent-row={row.id}>
                            {line}
                            <SilentCall call={silentCall.call} onStop={silentCall.onStop} />
                        </div>
                    );
                }}
            />

            {/* THE PARKED DIVIDER: amber, at the end, as long as the request waits — state, not a row, so no filter hides it. */}
            {parked ? (
                <div data-divider="parked" className="absolute inset-x-0 bottom-0 flex h-7 items-center gap-2 border-t border-[var(--warning)] bg-[var(--surface)] px-5 font-mono text-[11px] text-[var(--warning)]">
                    <Icon name="pause" size="xs" />
                    {parked}
                </div>
            ) : null}
            </div>

            {/*
             * The `↓ n new` pill is ours to render, from `onUnseenChange`. It appears only
             * when both are true: the reader has scrolled away AND something arrived. A pill
             * reading `↓ 0 new` would be furniture.
             */}
            {/*
             * THE FOLLOW PILL: `Following live` while the ledger tails its own end; `Parked` once the reader scrolled
             * away or arrived by a deep link — with `↓ n new` while rows arrive meanwhile — and the parked pill is the
             * door back to the tail. It lives in the STATUS BAR under the stream, never over it (the owner, 2026-10-14:
             * floating bottom-right it covered the newest row's text and the scrollbar).
             */}
            <div data-stream-status="" className="flex h-7 shrink-0 items-center justify-end gap-2 border-t border-[var(--border-1)] bg-[var(--surface)] px-3">
            {following ? (
                // A STATUS, not a control (real buttons, 2026-11-01): plain words and a live dot, nothing shaped like a button.
                <span data-follow="live" role="status" className="flex items-center gap-1.5 font-mono text-[10px] text-[var(--fg-4)]"><span className="size-1.5 shrink-0 animate-pulse rounded-full bg-[var(--success)]" />Following live</span>
            ) : (
                // The door back to the live end: a real Button.
                <Button
                    type="button"
                    size="xs"
                    icon="arrow-down-to-line"
                    data-follow="parked"
                    {...(unseen > 0 ? { 'data-unseen': unseen } : {})}
                    title="Back to the live end"
                    onClick={() => setFollowing(true)}
                    className="py-0.5 font-mono text-[10px]"
                >
                    {`Parked${unseen > 0 ? ` · ↓ ${unseen} new` : ''}`}
                </Button>
            )}
            </div>
        </div>
    );
}
