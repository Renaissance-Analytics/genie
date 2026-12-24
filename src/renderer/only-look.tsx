import { createContext, useContext, useRef, type ReactNode } from 'react';
import { Icon } from '@particle-academy/react-fancy';

/**
 * A WINDOW THAT MAY ONLY LOOK (Tynn #1265; the rule: core/only-look.ts). Its reason, for every surface under it: a control
 * that writes is left out (`Acts`), and a form with values worth reading is drawn off (`LookOff`). `null` = it may act.
 *
 * A component takes the reason from here and not from a prop, so a new surface cannot be mounted without it. Nothing here
 * remounts when it changes: the person at the other machine may turn View on while something is being typed.
 */
const OnlyLookContext = createContext<string | null>(null);

export function OnlyLookProvider({ reason, children }: { reason: string | null; children: ReactNode }) {
    return <OnlyLookContext.Provider value={reason}>{children}</OnlyLookContext.Provider>;
}

/** Why this window may only look, in words; `null` = it may act. */
export const useOnlyLook = (): string | null => useContext(OnlyLookContext);

/** Controls that write: drawn only in a window that may act. `instead` = what is left to read of them. */
export function Acts({ children, instead = null }: { children: ReactNode; instead?: ReactNode }) {
    return <>{useOnlyLook() === null ? children : instead}</>;
}

/** A form that stays readable: every control in it is off while the window may only look, and nothing typed is lost. */
export function LookOff({ children }: { children: ReactNode }) {
    const looking = useOnlyLook() !== null;
    return <fieldset data-look-off={looking ? '' : undefined} disabled={looking} className="contents [&_:disabled]:cursor-not-allowed [&_:disabled]:opacity-60">{children}</fieldset>;
}

/** The reason, once, where the controls are off or left out. */
export function OnlyLookLine({ className = '' }: { className?: string }) {
    const why = useOnlyLook();
    if (why === null) return null;
    return <p role="status" data-only-look="" className={`flex items-center gap-2 text-xs text-[var(--fg-3)] ${className}`}><Icon name="eye" size="xs" className="shrink-0" />{why}</p>;
}

/**
 * What is written in, or read with the right to act, and so not shown to one that may only look: out of sight, never dropped.
 * Not drawn at all until the window has been able to act once.
 */
export function KeptAway({ children }: { children: ReactNode }) {
    const looking = useOnlyLook() !== null;
    const drawn = useRef(!looking);
    if (!looking) drawn.current = true;
    if (!drawn.current) return null;
    return <fieldset disabled={looking} className={looking ? 'hidden' : 'contents'}>{children}</fieldset>;
}
