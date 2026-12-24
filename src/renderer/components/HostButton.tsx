import { Button, Popover } from '@particle-academy/react-fancy';
import { useEffect, useReducer, type ComponentProps } from 'react';
import { HOST_ACTIONS, type HostActionName } from '../../core/host-actions.js';
import { Working } from '../working.js';

export { NO_ANSWER_MS } from '../working.js';

export interface HostButtonProps extends Omit<ComponentProps<typeof Button>, 'onClick' | 'loading' | 'href'> {
    /** What it asks of the host, by its name on the list (src/core/host-actions.ts). */
    action: HostActionName;
    /** Which one of several alike: an agent, a flow. The same action on the same one is one piece of work, wherever its button is. */
    of?: string | undefined;
    /** Ask it. Its answer is the button's to show, so it is returned, never dropped. */
    run: () => unknown;
    /** `shows: 'progress'`: the host says it is under way. */
    underWay?: boolean | undefined;
}

/** Kept by the window, not by the button: a menu closed and opened again still shows what is at work. */
const work = new Working();

/** What a remote bridge answers for every call it was still waiting on when its connection went (remote-bridge.ts). */
const CLOSED = 'the connection closed';
const wordsFor = (reason: string): string => (reason === CLOSED ? 'The connection closed before an answer came. Look at what is shown now before you try again.' : reason);

/**
 * A BUTTON THAT ASKS THE HOST (Tynn #1285; the owner: "ALL ACTIONS NEED FEEDBACK"). It works from the press, takes one press,
 * and ends in its result or in why not, said at the button until the next press or until it is put away. No answer for 30 s is
 * said as well; then only what is safe to repeat can be pressed again.
 */
export function HostButton({ action, of, run, underWay = false, disabled, children, ...button }: HostButtonProps) {
    const [, draw] = useReducer((n: number) => n + 1, 0);
    useEffect(() => work.subscribe(draw), []);
    const { again } = HOST_ACTIONS[action];
    const key = `${action} ${of ?? ''}`;
    const late = !underWay && work.late(key), busy = (work.on(key) || underWay) && !late, refused = work.failed(key);
    return (
        // Only its own button closes it: a refusal is not lost to a press somewhere else.
        <Popover open={refused !== null} onOpenChange={() => {}} placement="bottom">
            <Popover.Trigger className="inline-flex min-w-0 shrink-0">
                <Button {...button} data-host-action={action} loading={busy} disabled={disabled === true || busy || (late && !again)} aria-busy={busy ? true : undefined}
                    onClick={(event) => { event.stopPropagation(); if (!underWay) work.start(key, async () => { const answer = await run(); return answer === false ? { ok: false, reason: 'It did not start. Try again.' } : answer; }, again); }}>
                    {late ? 'No answer yet' : children}
                </Button>
            </Popover.Trigger>
            <Popover.Content data-action-refused={action} role="alert" className="flex max-w-80 items-start gap-2 px-2.5 py-1.5 text-xs text-[var(--danger)]">
                <span className="min-w-0 break-words">{refused === null ? null : wordsFor(refused)}</span>
                <Button size="xs" type="button" variant="ghost" icon="x" data-action="refusal-dismiss" aria-label="Dismiss" onClick={(event) => { event.stopPropagation(); work.clear(key); }} />
            </Popover.Content>
        </Popover>
    );
}
