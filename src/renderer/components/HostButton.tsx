import { Button, Popover } from '@particle-academy/react-fancy';
import { createPortal } from 'react-dom';
import { Children, isValidElement, useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { HOST_ACTIONS, type HostActionName } from '../../core/host-actions.js';
import { waitsWords, type AtWork } from '../../core/at-work.js';
import { pressOver, type HostSays } from '../../core/press-over.js';
import type { LiveSession } from '../../core/roster.js';
import { useReadHere, useShownComputer } from '../shown-computer.js';
import { refusalReason } from '../site-actions.js';
import { Working, type Theirs } from '../working.js';
import { PageRefusal, PageRefusals, PanelRefusal } from './PageRefusal.js';
import { SaidAtButton } from './SaidAt.js';

export { NO_ANSWER_MS } from '../working.js';

export interface HostButtonProps extends Omit<ComponentProps<typeof Button>, 'onClick' | 'loading' | 'href'> {
    /** What it asks of the host, by its name on the list (src/core/host-actions.ts). */
    action: HostActionName;
    /** Which one of several alike: an agent, a flow. The same action on the same one is one piece of work, wherever its button is. */
    of?: string | undefined;
    /** Where its refusal stays, when `of` changes with what is picked: said until it is closed or a new press begins (Tynn #1547). */
    refusedOf?: string | undefined;
    /** Which turn or run of it the press is about: the next one's button starts afresh. */
    during?: string | number | null | undefined;
    /** Ask it. Its answer is the button's to show, so it is returned, never dropped. */
    run: (theirs: Theirs) => unknown;
    /** `shows: 'progress'`: the host says it is under way. */
    underWay?: boolean | undefined;
    /** What it says while it is under way; its own words when absent. */
    busyWords?: string | undefined;
    /** Why not is said beside what was pressed; at the foot of the page, after this name, only where it would cover something with a meaning of its own or an action on another thing (another agent's row). */
    refusedAtFoot?: string | undefined;
    /** Why not is said here, in a box of the panel's own, where a bubble would lie over its other buttons (the file panel). Null: the place is not drawn yet. */
    refusedIn?: HTMLElement | null | undefined;
    /** What the host lists it as, where the button keeps a name of its own: of several that ask the same, the one pressed says why not. */
    listed?: AtWork | undefined;
    /** Why not is said elsewhere, by whoever draws it: for a window whose page lies over everything it draws there (the Genie browser). */
    quietly?: true | undefined;
}

/** Kept by the window, not by the button: a menu closed and opened again still shows what is at work. */
const work = new Working();

/** The host spoke: what it shows as done ends the press that asked for it. */
export function hostSays(says: HostSays, at = ''): void { work.look(says, at); }
/** How this window takes back what waits, or ends what runs (Tynn #1369). `null`: it cannot here. */
export type LetGo = (kind: 'work.takeBack' | 'work.end', work: { readonly action: string; readonly of: string }) => unknown;
let letGo: LetGo | null = null;
export function useLetGo(ask: LetGo): void {
    const now = useRef(ask); now.current = ask;
    useEffect(() => { const mine: LetGo = (kind, at) => now.current(kind, at); letGo = mine; return () => { if (letGo === mine) letGo = null; }; }, []);
}
/** What is held up, and says so: it waits for other work, or has gone on for longer than it can take. */
const heldUp = (at: AtWork | null): AtWork | null => (at !== null && (at.waits !== undefined || at.late === true) ? at : null);
type OnScreen = { readonly agent: { readonly id: string }; readonly session: LiveSession | null } | null;
const NONE: readonly OnScreen[] = [];
/** Passed on each time it changes, by what reads it: the window, its shell, the phone. `onScreen`: the agents shown, always as many. */
export function useHostSays({ rows, workspaces, flows, offers, accounts, atWork, featuresAtWork, mcp, update }: Omit<HostSays, 'sessions' | 'links'>, onScreen: readonly OnScreen[] = NONE, on?: string): void {
    const shown = useShownComputer(), at = on ?? shown, here = useReadHere(at);
    useEffect(() => {
        const says: HostSays = { ...(onScreen.length > 0 ? { sessions: new Map(onScreen.flatMap((d) => (d ? [[d.agent.id, d.session] as const] : []))) } : {}), rows, workspaces, flows, offers, accounts, atWork, featuresAtWork, mcp, update };
        // Right after a switch the window still holds the lists of the computer before: they say nothing of this one.
        hostSays(Object.fromEntries(Object.entries(says).filter(([, said]) => said === null || typeof said !== 'object' || here(said))), at);
    }, [here, rows, workspaces, flows, offers, accounts, atWork, featuresAtWork, mcp, update, ...onScreen]);
}

/** What a remote bridge answers for every call it was still waiting on when its connection went (remote-bridge.ts). */
const CLOSED = 'the connection closed';
export const refusalWords = (reason: string): string => (reason === CLOSED ? 'The connection closed before an answer came. Look at what is shown now before you try again.' : reason);
/** Why a call failed, for what says it in a form of its own. */
export const whyNot = (error: unknown): string => refusalWords(refusalReason(error));
/** The connection went while the answer was waited for. */
export const lineLost = (error: unknown): boolean => refusalReason(error) === CLOSED;

/** Whether a button says anything: one with an icon alone has no room for a spinner beside it, nor for words in it. */
const hasWords = (node: ReactNode): boolean => Children.toArray(node).some((child) => (isValidElement<{ children?: ReactNode }>(child) ? hasWords(child.props.children) : String(child).trim() !== ''));

/** One piece of work with the host, as this control shows it: what HostButton and HostChoice have in common. */
export function useHostWork(action: HostActionName, of: string | undefined, during?: string | number | null, refusedOf?: string, listed: AtWork = { action, of: of ?? '' }) {
    const [, draw] = useReducer((n: number) => n + 1, 0);
    // Before it is counted as on screen: that may make it the one that says why.
    useLayoutEffect(() => work.subscribe(draw), []);
    const at = useShownComputer(), key = keyOf(at, { action, of, during }), refusedAs = keyOf(at, { action, of: refusedOf ?? of, during }), me = useId();
    useLayoutEffect(() => work.draw(key, me, () => heldUp(work.listed(listed.action, listed.of, at)) !== null), [key, me, listed.action, listed.of]);
    useLayoutEffect(() => (refusedAs === key ? undefined : work.draw(refusedAs, me)), [refusedAs, key, me]);
    return {
        me, on: work.on(key), late: work.late(key),
        /** The host is at it, whoever asked: in this window, in another, on another machine. */
        theirs: work.theirs(listed.action, listed.of, at),
        /** Held up, and this is the button that says so: the pressed one, where no line of its row does. Where nobody pressed, nothing may move. */
        held: work.on(key) && !work.carried(key) && work.speaks(key) === me ? heldUp(work.listed(listed.action, listed.of, at)) : null,
        /** What it waits for, for the button's own title. */
        waits: work.listed(listed.action, listed.of, at)?.waits,
        refused: work.says(refusedAs) === me ? work.failed(refusedAs) : null,
        clear: () => work.clear(refusedAs),
        heard: () => work.heard(key),
        /** Asks it; its answer is shown. */
        start: (run: (theirs: Theirs) => unknown) => work.start(key, async (theirs) => { const answer = await run(theirs); return answer === false ? { ok: false, reason: 'It did not start. Try again.' } : answer; }, { again: HOST_ACTIONS[action].again, refusedAs, at, by: me, work: { action: listed.action, of: listed.of }, over: (before, now) => pressOver(action, of ?? '', before, now) }),
    };
}

/** One thing a menu can ask. */
export interface HostAsk { readonly action: HostActionName; readonly of?: string | undefined; readonly during?: string | number | null | undefined }
/** The same on another computer is another piece of work (Tynn #1438). */
const keyOf = (at: string, { action, of, during }: HostAsk): string => `${at} ${action} ${of ?? ''} ${during ?? ''}`;

/** Whether something is under way, asked for here or anywhere: for a control that has to wait for another one. */
export function useAtWork(): (ask: HostAsk) => boolean {
    const [, draw] = useReducer((n: number) => n + 1, 0);
    useLayoutEffect(() => work.subscribe(draw), []);
    const at = useShownComputer();
    return (ask) => work.theirs(ask.action, ask.of ?? '', at) || (work.on(keyOf(at, ask)) && !work.late(keyOf(at, ask)));
}

/** Why it was refused, until the next try or until that is put away: for the row its button stands in (Tynn #1771). */
export function useWhyNot(): (ask: HostAsk) => string | null {
    const [, draw] = useReducer((n: number) => n + 1, 0);
    useLayoutEffect(() => work.subscribe(draw), []);
    const at = useShownComputer();
    return (ask) => { const why = work.failed(keyOf(at, ask)); return why === null ? null : refusalWords(why); };
}

/** What asks it is opened anew: why it was refused the time before is not said again. What is still at work goes on. */
export function useAskedAnew(ask: HostAsk): void {
    const key = keyOf(useShownComputer(), ask);
    useLayoutEffect(() => { work.clear(key); }, [key]);
}

/** The same work as the host lists it, where it is held up: for what draws its own button. `running`: also while it runs, where it can be ended. */
export function useHeldUp(): (at: { readonly action: string; readonly of: string } | undefined, running?: boolean) => AtWork | null {
    const [, draw] = useReducer((n: number) => n + 1, 0);
    useLayoutEffect(() => work.subscribe(draw), []);
    const shown = useShownComputer();
    return (at, running = false) => {
        const listed = at === undefined ? null : work.listed(at.action, at.of, shown);
        return heldUp(listed) ?? (running && listed?.stops === true ? listed : null);
    };
}

/** What a menu's items asked, shown at the button that opens it: the menu closes with the press (HostMenu.tsx). */
export function useMenuWork(asks: readonly HostAsk[]) {
    const [, draw] = useReducer((n: number) => n + 1, 0);
    useLayoutEffect(() => work.subscribe(draw), []);
    const at = useShownComputer(), me = useId(), keys = asks.map((ask) => keyOf(at, ask));
    useLayoutEffect(() => { const gone = asks.map((ask, i) => work.draw(keys[i]!, me, () => heldUp(work.listed(ask.action, ask.of ?? '', at)) !== null)); return () => { for (const go of gone) go(); }; }, [keys.join('|'), me]);
    const said = asks.find((ask) => work.says(keyOf(at, ask)) === me && work.failed(keyOf(at, ask)) !== null) ?? null;
    /** An entry's press, when the entry is gone with its menu. */
    const start = (ask: HostAsk, run: (theirs: Theirs) => unknown) => work.start(keyOf(at, ask), run, { again: HOST_ACTIONS[ask.action].again, at, by: me, work: { action: ask.action, of: ask.of ?? '' }, over: (before, now) => pressOver(ask.action, ask.of ?? '', before, now) });
    const held = asks.flatMap((ask) => (work.on(keyOf(at, ask)) && !work.carried(keyOf(at, ask)) && work.speaks(keyOf(at, ask)) === me ? heldUp(work.listed(ask.action, ask.of ?? '', at)) ?? [] : []))[0] ?? null;
    return { me, start, held, busy: asks.some((ask) => work.theirs(ask.action, ask.of ?? '', at)) || keys.some((key) => work.on(key) && !work.late(key)), late: asks.some((ask) => work.late(keyOf(at, ask)) && !work.theirs(ask.action, ask.of ?? '', at)), said, refused: said === null ? null : work.failed(keyOf(at, said)), clear: () => { if (said !== null) work.clear(keyOf(at, said)); } };
}

/**
 * What is said at the control: why not, what it waits for, or that no answer came. A refusal is closed by its own button alone. What it
 * waits for stands in its row, last and on a line of its own: over the page it lay on the next row, and what is there could not be pressed.
 * A row with a HeldLine says it there instead, and keeps its height.
 */
export function HostSaid({ action, me, refused, held = null, onDismiss }: { action: HostActionName; me: string; refused: string | null; held?: AtWork | null; onDismiss: () => void }) {
    if (refused === null && held !== null) return <span data-work-held={held.waits !== undefined ? 'waits' : 'late'} data-held-own-line="" role="status" className="order-last flex min-w-0 basis-full items-center gap-2 text-xs"><HeldUp held={held} /></span>;
    return (
        <Popover.Content {...(refused === null ? { 'data-action-waits': action, role: 'status' } : { 'data-action-refused': action, role: 'alert' })} className="flex max-w-80 items-start gap-2 px-2.5 py-1.5 text-xs">
            <span id={`${me}why`} className={`min-w-0 break-words ${refused === null ? 'text-[var(--fg-2)]' : 'text-[var(--danger)]'}`}>{refused === null ? 'No answer yet' : refusalWords(refused)}</span>
            <Button size="xs" type="button" variant="ghost" icon="x" data-action="refusal-dismiss" aria-label="Dismiss" onClick={(event) => { event.stopPropagation(); onDismiss(); }} />
        </Popover.Content>
    );
}

/** This part of the row says what these wait for, so their buttons do not. */
export function useCarried(asks: readonly HostAsk[]): void {
    const at = useShownComputer(), keys = asks.map((ask) => keyOf(at, ask));
    useLayoutEffect(() => { const gone = asks.map((ask, i) => work.carry(keys[i]!, () => heldUp(work.listed(ask.action, ask.of ?? '', at)) !== null)); return () => { for (const go of gone) go(); }; }, [keys.join('|')]);
}

/**
 * A LINE OF A ROW THAT SAYS WHAT ITS BUTTONS WAIT FOR, IN PLACE OF WHAT STANDS THERE (Tynn #1285): the row is as high as before, so
 * nothing below it moves in any window (Tynn #1522). `asks`: the work of the row's buttons. `children`: what it says otherwise.
 */
export function HeldLine({ asks, className = '', children }: { asks: readonly HostAsk[]; className?: string; children?: ReactNode }) {
    useCarried(asks);
    const listed = useHeldUp(), held = asks.flatMap((ask) => listed({ action: ask.action, of: ask.of ?? '' }) ?? [])[0] ?? null;
    if (held === null) return <span data-held-line="" className={`relative ${className}`}>{children}</span>;
    // What stood there keeps its room, unseen: neither the height nor the width of the line changes, however long either text is.
    return (
        <span data-held-line="" className={`relative ${className}`}>
            <span className="invisible">{children}</span>
            <span data-work-held={held.waits !== undefined ? 'waits' : 'late'} role="status" className="absolute inset-0 flex min-w-0 items-center gap-2 text-xs [&>button]:-my-1.5 [&>span]:truncate"><HeldUp held={held} /></span>
        </span>
    );
}

/** "Waits for the PHP install", with its way back; or that it has not answered. Stop where it can be ended; alone while it goes as it should. */
export function HeldUp({ held }: { held: AtWork }) {
    const [asked, setAsked] = useState(false);
    useEffect(() => { setAsked(false); }, [held.waits, held.late, held.stops]);
    const end = held.stops === true ? 'work.end' : held.back === true ? 'work.takeBack' : null;
    return (
        <>
            {heldUp(held) !== null ? <span className="min-w-0 break-words text-[var(--fg-2)]" title={held.waits !== undefined ? waitsWords(held.waits) : undefined}>{held.waits !== undefined ? waitsWords(held.waits) : 'It has not answered yet'}</span> : null}
            {end !== null && letGo !== null ? <Button size="xs" type="button" className="shrink-0" data-work-let-go={end} loading={asked} disabled={asked} onClick={(event) => {
                event.stopPropagation(); setAsked(true);
                void Promise.resolve(letGo?.(end, held)).then(() => { setAsked(false); }, () => { setAsked(false); });
            }}>{end === 'work.end' ? 'Stop' : 'Cancel'}</Button> : null}
        </>
    );
}

/**
 * A BUTTON THAT ASKS THE HOST (Tynn #1285; the owner: "ALL ACTIONS NEED FEEDBACK"). It works from the press, takes one press,
 * and ends in its result or in why not, said at the button until the next press or until it is put away. No answer for 30 s is
 * said as well; then only what is safe to repeat can be pressed again.
 */
export function HostButton({ action, of, refusedOf, during, run, underWay: said = false, busyWords, refusedAtFoot, refusedIn, listed, quietly, disabled, children, className, ref, ...button }: HostButtonProps) {
    const { again } = HOST_ACTIONS[action];
    const asked = useHostWork(action, of, during, refusedOf, listed), { me, refused } = asked;
    const underWay = said || asked.theirs;
    const late = !underWay && asked.late, busy = (asked.on || underWay) && !late;
    const bare = !hasWords(children), label = button['aria-label'];
    // No longer under way by the host's own word, and not answered yet: the wait starts from here.
    const was = useRef(underWay);
    useEffect(() => { if (was.current && !underWay) asked.heard(); was.current = underWay; }, [underWay]);
    const [away, putAway] = useState(false);
    useEffect(() => { if (!late) putAway(false); }, [late]);
    const waits = late && bare && !away;
    return (
        // Only its own button closes it: a refusal is not lost to a press somewhere else.
        <Popover open={!quietly && ((refused !== null && refusedAtFoot === undefined && refusedIn === undefined) || (waits && asked.held === null))} onOpenChange={() => {}} placement="bottom">
            <SaidAtButton own={ref}>{(place) => (
                <Button {...button} {...(asked.waits !== undefined ? { title: waitsWords(asked.waits) } : {})} ref={place} {...(late && bare ? { icon: 'clock', ...(label ? { 'aria-label': `${label}. No answer yet` } : {}) } : {})} className={`inline-flex min-w-0 max-w-full shrink-0 ${busy ? '[&>.animate-spin]:shrink-0 ' : ''}${className ?? ''}`} data-host-action={action} loading={busy} {...(refused === null ? {} : { 'aria-describedby': `${me}why` })} disabled={disabled === true || busy || (late && !again)} aria-busy={busy ? true : undefined}
                    onClick={(event) => { event.stopPropagation(); if (!underWay) asked.start(run); }}>
                    {bare && (busy || late) ? null : late ? 'No answer yet' : busy && busyWords !== undefined ? busyWords : children}
                </Button>
            )}</SaidAtButton>
            {refused !== null && refusedAtFoot !== undefined
                ? <PageRefusals><div data-action-refused={action} className="max-w-full"><PageRefusal action="refusal-dismiss" onPutAway={asked.clear}><span id={`${me}why`}>{refusedAtFoot}: {refusalWords(refused)}</span></PageRefusal></div></PageRefusals>
                : refused !== null && refusedIn !== undefined
                ? refusedIn && createPortal(<PanelRefusal data-action-refused={action} action="refusal-dismiss" onPutAway={(event) => { event.stopPropagation(); asked.clear(); }}><span id={`${me}why`} className="min-w-0 flex-1 [overflow-wrap:anywhere]">{refusalWords(refused)}</span></PanelRefusal>, refusedIn)
                : <HostSaid action={action} me={me} refused={refused} held={asked.held} onDismiss={() => { if (refused === null) putAway(true); else asked.clear(); }} />}
        </Popover>
    );
}
