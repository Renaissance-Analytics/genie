import { Icon, Popover } from '@particle-academy/react-fancy';
import { useEffect, useRef, type ReactNode } from 'react';
import type { HostActionName } from '../../core/host-actions.js';
import type { Theirs } from '../working.js';
import { HostSaid, useHostWork } from './HostButton.js';
import { useShownComputer } from '../shown-computer.js';
import { SaidAt } from './SaidAt.js';

export interface HostChoiceProps<V> {
    /** What a change asks of the host, by its name on the list (src/core/host-actions.ts). */
    action: HostActionName;
    /** Which one of several alike: an agent's mode, a plugin's server. */
    of: string;
    /** Which control of several that change the same thing: only that one says it works. */
    during?: string | undefined;
    /** What the host has now. The control always shows this, never what was only asked for. */
    value: V;
    /** Ask it. Its answer is shown here, so it is returned, never dropped. */
    run: (value: V, theirs: Theirs) => unknown;
    /** For the box around the control: `flex-1` in a row it should fill. */
    className?: string | undefined;
    /** Draws the control: `change` with the new value, and off while `busy`. */
    children: (at: { change: (value: V) => void; busy: boolean; says: ReactNode }) => ReactNode;
    /** The control is a whole page of buttons: it puts `says`, what is said of the work, where it belongs itself. */
    open?: boolean | undefined;
}

/** An answer for `run`: no, and why is said elsewhere on the page already. */
export const SAID = Symbol('said');

/** An answer that says no. */
export const isNo = (answer: unknown): boolean => answer === false || (answer !== null && typeof answer === 'object' && 'ok' in answer && answer.ok === false);

const same = (a: unknown, b: unknown): boolean => Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);

/**
 * A SWITCH, A CHECKBOX OR A LIST THAT ASKS THE HOST (Tynn #1285): "Saving…" from the change, one change at a time, until the host
 * SHOWS what was asked for: its yes comes first, and the control would jump back in between. A no is said beside it; no answer for
 * 30 s is too, and then it can be changed again.
 */
export function HostChoice<V>({ action, of, during, value, run, className = '', children, open = false }: HostChoiceProps<V>) {
    const work = useHostWork(action, of, during), late = work.late && !work.theirs, busy = work.theirs || (work.on && !late);
    const now = useRef(value), shown = useRef<(() => void) | null>(null);
    useEffect(() => {
        if (same(now.current, value)) return;
        now.current = value;
        shown.current?.(); shown.current = null;
    }, [value]);
    const at = useShownComputer(), here = useRef<string | null>(at);
    // Closed, or gone to another computer (Tynn #1438), nothing is left to show it: back again it reads what the host has.
    useEffect(() => { here.current = at; return () => { here.current = null; shown.current?.(); shown.current = null; }; }, [at]);
    const change = (to: V) => {
        if (same(now.current, to)) return;
        const before = now.current;
        work.start(async (theirs) => {
            const answer = await run(to, theirs);
            if (answer !== SAID && !isNo(answer) && here.current === at && same(now.current, before)) await new Promise<void>((done) => { shown.current = done; });
            return answer;
        });
    };
    const said = (control: ReactNode, at: string) => (
        <Popover open={work.refused !== null || work.held !== null} onOpenChange={() => {}} placement="bottom">
            <SaidAt className={at}>
                {control}
                {busy ? <span data-choice-saving="" role="status" className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--fg-3)]"><Icon name="loader" size="xs" className="animate-spin" />Saving…</span> : null}
                {late ? <span data-choice-late="" role="status" className="shrink-0 text-[11px] text-[var(--fg-3)]">No answer yet</span> : null}
            </SaidAt>
            <HostSaid action={action} me={work.me} refused={work.refused} held={work.held} onDismiss={work.clear} />
        </Popover>
    );
    if (open) return <>{children({ change, busy, says: said(null, 'inline-flex shrink-0 items-center') })}</>;
    return said(children({ change, busy, says: null }), `inline-flex min-w-0 max-w-full items-center gap-2 ${className}`);
}
