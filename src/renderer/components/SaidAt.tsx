import { usePopover } from '@particle-academy/react-fancy';
import { useCallback, type ComponentProps, type ReactNode, type Ref, type RefCallback } from 'react';

/**
 * WHERE SOMETHING IS SAID (Tynn #1285). A Popover that no press on this opens stands at it: why not, "No answer yet", "Saved". Its
 * Trigger is for one control that opens it: a screen reader is told that it opens a dialog, and Fancy puts a button around anything
 * else (test/trigger-holds-one-1285.test.ts).
 */
export function SaidAt(props: Omit<ComponentProps<'span'>, 'ref'>) {
    const { anchorRef } = usePopover();
    return <span {...props} ref={useCallback((el: HTMLElement | null) => { anchorRef.current = el; }, [anchorRef])} />;
}

/** The same, at a button itself, with nothing around it. `own`: whoever else keeps that button. */
export function SaidAtButton({ own, children }: { own?: Ref<HTMLButtonElement> | undefined; children: (ref: RefCallback<HTMLButtonElement>) => ReactNode }) {
    const { anchorRef } = usePopover();
    return children(useCallback((el: HTMLButtonElement | null) => {
        anchorRef.current = el;
        if (typeof own === 'function') own(el); else if (own) own.current = el;
    }, [anchorRef, own]));
}
