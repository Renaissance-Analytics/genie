import { Button, Popover } from '@particle-academy/react-fancy';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { thumb } from './compliance-parts.js';

/**
 * THE ROUND ? (Tynn #1658), one kind for all of Genie: a press opens a small panel over the page, so nothing on the page moves. It stands
 * above or below the ? and never higher than what is free there, so what is in the same row (Yes and No) is never under it.
 *
 * Esc, a press outside, its X and the ? itself close it. The keyboard goes into the panel and comes back to the ?; Tab past either end
 * leaves it as if the panel stood right after the ?.
 */
export function HelpButton({ label, title, touch = false, children, marks = {} }: {
    /** What the ? is said to be by whoever cannot see beside what it stands. */
    readonly label: string;
    /** The panel's own name. */
    readonly title: ReactNode;
    readonly touch?: boolean | undefined;
    readonly children: ReactNode;
    readonly marks?: Readonly<Record<`data-${string}`, string>> | undefined;
}) {
    const [open, setOpen] = useState(false);
    const button = useRef<HTMLButtonElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    const change = useCallback((to: boolean): void => {
        // The one who was in it is back where they opened it; whoever pressed elsewhere goes there after this.
        if (!to && panel.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true });
        setOpen(to);
    }, []);
    useEffect(() => {
        if (!open) return;
        let turn = 0;
        // It is hidden until it has its place, and what is hidden takes no keyboard.
        const enter = (): void => {
            const box = panel.current?.parentElement;
            if (!box || box.classList.contains('invisible')) { turn = requestAnimationFrame(enter); return; }
            panel.current?.focus({ preventScroll: true });
        };
        turn = requestAnimationFrame(enter);
        return () => cancelAnimationFrame(turn);
    }, [open]);
    const onKeyDown = (e: KeyboardEvent): void => {
        if (e.key !== 'Tab' || !panel.current) return;
        const stops = [...panel.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')];
        const on = document.activeElement;
        if (e.shiftKey ? on !== panel.current && on !== stops[0] : on !== stops.at(-1)) return;
        // Forward the browser goes on from the ?; backward the ? is the stop.
        if (e.shiftKey) e.preventDefault();
        change(false);
    };
    return (
        <Popover placement="bottom" open={open} onOpenChange={change}>
            <Popover.Trigger>
                <Button ref={button} type="button" variant="circle" size={touch ? 'md' : 'xs'} icon="circle-help" aria-label={label} title={label} className={`shrink-0 rounded-full ${thumb(touch)}`} {...marks} />
            </Popover.Trigger>
            <Popover.Content aria-label={label} data-what-is-this="" onKeyDown={onKeyDown} className="w-96 max-w-[calc(100vw-1rem)] overflow-hidden border-[var(--border-1)] bg-[var(--surface-raised)] p-0 text-[13px] text-[var(--fg-1)] dark:border-[var(--border-1)] dark:bg-[var(--surface-raised)] dark:text-[var(--fg-1)]">
                {/* What is free above or below the ?, whichever is more, is at least half the window less half the ? and the gaps. */}
                <div ref={panel} tabIndex={-1} className="flex max-h-[calc(50dvh-2.5rem)] flex-col outline-none">
                    <div className="flex shrink-0 items-start justify-between gap-2 px-3 pb-1 pt-2">
                        <div className="min-w-0 flex-1 text-sm font-medium">{title}</div>
                        <Button type="button" size={touch ? 'md' : 'xs'} variant="ghost" icon="x" aria-label="Close" title="Close" data-action="close-help" onClick={() => change(false)} className={`shrink-0 ${thumb(touch)}`} />
                    </div>
                    <div className="flex min-h-0 flex-col gap-2 overflow-y-auto px-3 pb-3">{children}</div>
                </div>
            </Popover.Content>
        </Popover>
    );
}
