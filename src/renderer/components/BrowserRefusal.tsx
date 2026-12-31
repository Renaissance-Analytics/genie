import { Button } from '@particle-academy/react-fancy';

/** Why the last press did nothing, in a line of the browser's own window until it is put away (Tynn #1285): a pop-up would lie under the page. */
export function BrowserRefusal({ words, onDismiss, ...mark }: { words: string; onDismiss?: (() => void) | undefined; 'data-browser-error'?: ''; 'data-browser-refusal'?: '' }) {
    return (
        <div {...mark} role="alert" className="flex shrink-0 items-start justify-between gap-2 border-b border-[var(--danger)] bg-[var(--bg-1)] px-3 py-1 text-xs text-[var(--danger)] [overflow-wrap:anywhere]">
            {words}
            {onDismiss ? <Button size="xs" type="button" variant="ghost" icon="x" data-action="browser-refusal-dismiss" aria-label="Dismiss" onClick={onDismiss} className="shrink-0" /> : null}
        </div>
    );
}
