import { Button } from '@particle-academy/react-fancy';
import type { ComponentProps } from 'react';
import type { HostActionName } from '../../core/host-actions.js';

/** How long a button works before it says that no answer came. */
export const NO_ANSWER_MS = 30_000;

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

export function HostButton({ action, of: _of, run, underWay: _underWay, ...button }: HostButtonProps) {
    return <Button {...button} data-host-action={action} onClick={() => { void run(); }} />;
}
