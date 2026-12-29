import { Button } from '@particle-academy/react-fancy';
import type { ComponentProps, FormEvent, ReactNode } from 'react';
import type { FeatureAction } from '../features.js';
import type { AskFeature } from './ActButton.js';
import { useHostWork } from './HostButton.js';

/**
 * A SMALL FORM THAT ASKS FOR ONE FEATURE ACTION (Tynn #1285): a field or two and its button, on one line. Its button works from the
 * press, or from Enter, until the host answers; a no is said under it. What was typed stays until a yes (`onDone`).
 */
export function ActForm({ as, ask, onAction, onDone, send, children, ...form }: Omit<ComponentProps<'form'>, 'onSubmit' | 'action'> & {
    /** Which kind it asks for: one form of it is at work at a time. */
    as: FeatureAction['kind'];
    /** Read from the form when it is sent; `null`: there is nothing to ask. */
    ask: (form: HTMLFormElement) => FeatureAction | null;
    onAction: AskFeature;
    onDone?: (form: HTMLFormElement) => void;
    /** Its button; absent for a field that is sent with Enter alone. */
    send?: Omit<ComponentProps<typeof Button>, 'type' | 'onClick' | 'loading' | 'href'>;
    children: ReactNode;
}) {
    const work = useHostWork('feature.act', as), late = work.late && !work.theirs, busy = work.theirs || (work.on && !late);
    const submit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const from = event.currentTarget, action = busy ? null : ask(from);
        if (action) work.start(async () => { const answer = await onAction(action); if (!answer || answer.ok) onDone?.(from); return answer; });
    };
    return (
        <form {...form} onSubmit={submit} aria-busy={busy ? true : undefined}>
            {children}
            {send ? <Button {...send} type="submit" disabled={send.disabled === true || busy} loading={busy}>{late ? 'No answer yet' : send.children}</Button> : null}
            {work.refused !== null ? <span role="alert" data-form-refused="" className="basis-full text-xs text-[var(--danger)]">{work.refused}</span> : null}
        </form>
    );
}
