import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** The control in the panel that the keyboard stands on. */
const BY_KEY = ':is(button, a, input, select, textarea, summary):focus-visible';

/**
 * WHAT IS READ WHILE THE ACCOUNTS PANEL IS OPEN PUSHES NOTHING FROM UNDER A PERSON (Tynn #1738). An account's figures arrived in the open panel, and
 * the Switch under them went from under the mouse. While the mouse is in the panel, or the keyboard on one of its buttons, what gets taller than
 * the place it had is said there in one line, however many windows a provider reports. It stands whole once the mouse leaves or the keyboard goes
 * on, in a window of another size, and when the panel is opened again. With nobody in it everything stands whole at once.
 * What does not fit is cut off, not only unseen: the list around it got a scroll bar for it, and a narrower card.
 */
export function HeldStill({ line, className = '', children }: { line: string; className?: string; children: ReactNode }) {
    const box = useRef<HTMLDivElement>(null), whole = useRef<HTMLDivElement>(null), place = useRef<number | null>(null);
    const [short, setShort] = useState(false), [, again] = useState(0);
    const panel = (): Element | null => box.current?.closest('[role="dialog"]') ?? null;
    useEffect(() => {
        const on = panel();
        const free = (): void => { place.current = null; again((n) => n + 1); };
        const keyed = (): void => { if (!on!.matches(':hover')) free(); };
        on?.addEventListener('pointerleave', free);
        window.addEventListener('resize', free);
        for (const type of ['focusin', 'focusout']) on?.addEventListener(type, keyed);
        return () => { on?.removeEventListener('pointerleave', free); window.removeEventListener('resize', free); for (const type of ['focusin', 'focusout']) on?.removeEventListener(type, keyed); };
    }, []);
    useLayoutEffect(() => {
        const on = panel(), high = whole.current!.offsetHeight;
        const somebody = on !== null && (on.matches(':hover') || on.querySelector(BY_KEY) !== null);
        if (!somebody || place.current === null) place.current = high;
        box.current!.style.height = `${place.current}px`;
        setShort(high > place.current + 1);
    });
    return (
        <div ref={box} data-held-still="" className="relative min-w-0 overflow-clip [overflow-clip-margin:4px]">
            <div ref={whole} className={`flex min-w-0 flex-col ${className} ${short ? 'invisible absolute inset-x-0 top-0' : ''}`.trim()}>{children}</div>
            {short ? <span data-held-line="" title={line} className="block max-h-full truncate text-[11px] text-[var(--fg-2)]">{line}</span> : null}
        </div>
    );
}
