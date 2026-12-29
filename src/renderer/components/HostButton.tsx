import { Button, Popover } from '@particle-academy/react-fancy';
import { Children, isValidElement, useEffect, useId, useLayoutEffect, useReducer, useState, type ComponentProps, type ReactNode } from 'react';
import { HOST_ACTIONS, type HostActionName } from '../../core/host-actions.js';
import { pressOver, type HostSays } from '../../core/press-over.js';
import type { LiveSession } from '../../core/roster.js';
import { useReadHere, useShownComputer } from '../shown-computer.js';
import { Working, type Theirs } from '../working.js';

export { NO_ANSWER_MS } from '../working.js';

export interface HostButtonProps extends Omit<ComponentProps<typeof Button>, 'onClick' | 'loading' | 'href'> {
    /** What it asks of the host, by its name on the list (src/core/host-actions.ts). */
    action: HostActionName;
    /** Which one of several alike: an agent, a flow. The same action on the same one is one piece of work, wherever its button is. */
    of?: string | undefined;
    /** Which turn or run of it the press is about: the next one's button starts afresh. */
    during?: string | number | null | undefined;
    /** Ask it. Its answer is the button's to show, so it is returned, never dropped. */
    run: (theirs: Theirs) => unknown;
    /** `shows: 'progress'`: the host says it is under way. */
    underWay?: boolean | undefined;
}

/** Kept by the window, not by the button: a menu closed and opened again still shows what is at work. */
const work = new Working();

/** The host spoke: what it shows as done ends the press that asked for it. */
export function hostSays(says: HostSays, at = ''): void { work.look(says, at); }
type OnScreen = { readonly agent: { readonly id: string }; readonly session: LiveSession | null } | null;
const NONE: readonly OnScreen[] = [];
/** Passed on each time it changes, by what reads it: the window, its shell, the phone. `onScreen`: the agents shown, always as many. */
export function useHostSays({ rows, flows, offers, accounts, mcp, update }: Omit<HostSays, 'sessions' | 'links'>, onScreen: readonly OnScreen[] = NONE, on?: string): void {
    const shown = useShownComputer(), at = on ?? shown, here = useReadHere(at);
    useEffect(() => {
        const says: HostSays = { ...(onScreen.length > 0 ? { sessions: new Map(onScreen.flatMap((d) => (d ? [[d.agent.id, d.session] as const] : []))) } : {}), rows, flows, offers, accounts, mcp, update };
        // Right after a switch the window still holds the lists of the computer before: they say nothing of this one.
        hostSays(Object.fromEntries(Object.entries(says).filter(([, said]) => said === null || typeof said !== 'object' || here(said))), at);
    }, [here, rows, flows, offers, accounts, mcp, update, ...onScreen]);
}

/** What a remote bridge answers for every call it was still waiting on when its connection went (remote-bridge.ts). */
const CLOSED = 'the connection closed';
export const refusalWords = (reason: string): string => (reason === CLOSED ? 'The connection closed before an answer came. Look at what is shown now before you try again.' : reason);

/** Whether a button says anything: one with an icon alone has no room for a spinner beside it, nor for words in it. */
const hasWords = (node: ReactNode): boolean => Children.toArray(node).some((child) => (isValidElement<{ children?: ReactNode }>(child) ? hasWords(child.props.children) : String(child).trim() !== ''));

/**
 * A BUTTON THAT ASKS THE HOST (Tynn #1285; the owner: "ALL ACTIONS NEED FEEDBACK"). It works from the press, takes one press,
 * and ends in its result or in why not, said at the button until the next press or until it is put away. No answer for 30 s is
 * said as well; then only what is safe to repeat can be pressed again.
 */
export function HostButton({ action, of, during, run, underWay = false, disabled, children, className, ...button }: HostButtonProps) {
    const [, draw] = useReducer((n: number) => n + 1, 0);
    // Before it is counted as on screen: that may make it the one that says why.
    useLayoutEffect(() => work.subscribe(draw), []);
    const { again } = HOST_ACTIONS[action];
    // The same button on another computer is another piece of work (Tynn #1438).
    const at = useShownComputer(), key = `${at} ${action} ${of ?? ''} ${during ?? ''}`, me = useId();
    useLayoutEffect(() => work.draw(key, me), [key, me]);
    const late = !underWay && work.late(key), busy = (work.on(key) || underWay) && !late, refused = work.says(key) === me ? work.failed(key) : null;
    const bare = !hasWords(children), label = button['aria-label'];
    const [away, putAway] = useState(false);
    useEffect(() => { if (!late) putAway(false); }, [late]);
    const waits = late && bare && !away;
    return (
        // Only its own button closes it: a refusal is not lost to a press somewhere else.
        <Popover open={refused !== null || waits} onOpenChange={() => {}} placement="bottom">
            <Popover.Trigger className="inline-flex min-w-0 max-w-full shrink-0">
                <Button {...button} {...(late && bare ? { icon: 'clock', ...(label ? { 'aria-label': `${label}. No answer yet` } : {}) } : {})} className={`${busy ? '[&>.animate-spin]:shrink-0 ' : ''}${className ?? ''}`} data-host-action={action} loading={busy} {...(refused === null ? {} : { 'aria-describedby': `${me}why` })} disabled={disabled === true || busy || (late && !again)} aria-busy={busy ? true : undefined}
                    onClick={(event) => { event.stopPropagation(); if (!underWay) work.start(key, async (theirs) => { const answer = await run(theirs); return answer === false ? { ok: false, reason: 'It did not start. Try again.' } : answer; }, { again, at, by: me, over: (before, now) => pressOver(action, of ?? '', before, now) }); }}>
                    {bare && (busy || late) ? null : late ? 'No answer yet' : children}
                </Button>
            </Popover.Trigger>
            <Popover.Content {...(refused === null ? { 'data-action-waits': action, role: 'status' } : { 'data-action-refused': action, role: 'alert' })} className="flex max-w-80 items-start gap-2 px-2.5 py-1.5 text-xs">
                <span id={`${me}why`} className={`min-w-0 break-words ${refused === null ? 'text-[var(--fg-2)]' : 'text-[var(--danger)]'}`}>{refused === null ? 'No answer yet' : refusalWords(refused)}</span>
                <Button size="xs" type="button" variant="ghost" icon="x" data-action="refusal-dismiss" aria-label="Dismiss" onClick={(event) => { event.stopPropagation(); if (refused === null) putAway(true); else work.clear(key); }} />
            </Popover.Content>
        </Popover>
    );
}
