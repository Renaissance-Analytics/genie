import { createContext, useContext, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@particle-academy/react-fancy';

/**
 * WHAT THE HOST REFUSED, SAID AT THE FOOT OF THE PAGE (Tynn #1285, #1525): at the bottom right, under all that scrolls and under the
 * toasts, so no button of the page lies beneath it and no row moves as it comes and goes. The same place on every page; it stays until
 * it is put away. The window gives the place (Shell); a page drawn without one has it as its own last part.
 */
export const PageFootContext = createContext<HTMLElement | null>(null);

export function PageRefusals({ children, ...named }: { children: ReactNode } & Readonly<Record<`data-${string}`, string>>) {
    const foot = useContext(PageFootContext);
    const strip = <div {...named} className="flex max-h-[40vh] shrink-0 flex-col items-end gap-2 overflow-y-auto px-3 py-2">{children}</div>;
    return foot ? createPortal(strip, foot) : strip;
}

export function PageRefusal({ action, onPutAway, children }: { action: string; onPutAway: () => void; children: ReactNode }) {
    return (
        <div role="alert" className="flex max-w-[min(28rem,100%)] shrink-0 items-start gap-2 rounded-lg border border-[var(--danger)] bg-[var(--bg-1)] px-3 py-2 text-xs text-[var(--danger)] shadow-lg">
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div>
            <Button size="xs" type="button" variant="ghost" icon="x" data-action={action} aria-label="Dismiss" className="shrink-0" onClick={onPutAway} />
        </div>
    );
}

/** The same in a box of a panel's own, in its flow: what is below it moves down, and nothing lies under it (the file panel). */
export function PanelRefusal({ action, onPutAway, children, ...named }: { action: string; onPutAway: (event: MouseEvent) => void; children: ReactNode } & Readonly<Record<`data-${string}`, string>>) {
    return (
        <div {...named} role="alert" className="m-3 flex items-start gap-2 rounded-lg border border-[var(--danger)] p-2 text-xs">
            {children}
            <Button size="xs" type="button" variant="ghost" icon="x" data-action={action} aria-label="Dismiss" onClick={onPutAway} />
        </div>
    );
}
