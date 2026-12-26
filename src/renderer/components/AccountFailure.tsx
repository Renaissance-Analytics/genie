import { Button, Callout, Icon } from '@particle-academy/react-fancy';
import { pressOf, type AccountsAction } from '../../core/account-settings.js';
import { HostButton } from './HostButton.js';

/** Something to ask of the host again, or to end there: which action it is, so its work shows at every button of it (Tynn #1285). */
export interface AccountAsk { readonly action: AccountsAction; readonly run: () => unknown }

/**
 * What did not happen, why, and the same thing again (Tynn #1160): in the Accounts popover and in Settings (Tynn #1165). `putAway`: a
 * sign-in that failed is put away at the host; anything else is only words here (`onDismiss`).
 */
export function AccountFailure({ reason, retry, putAway, onDismiss, mark }: { reason: string; retry?: AccountAsk | undefined; putAway?: AccountAsk | undefined; onDismiss?: (() => void) | undefined; mark: Readonly<Record<string, string>> }) {
    return (
        <Callout color="red" icon={<Icon name="triangle-alert" size="sm" />} role="alert" {...mark}>
            <p className="break-words">{reason}</p>
            <div className="mt-1.5 flex gap-1.5">
                {retry ? <HostButton {...pressOf(retry.action)} type="button" size="xs" icon="rotate-cw" data-action="account-retry" run={() => retry.run()}>Retry</HostButton> : null}
                {putAway ? <HostButton {...pressOf(putAway.action)} type="button" size="xs" variant="ghost" data-action="account-dismiss" run={() => putAway.run()}>Dismiss</HostButton> : null}
                {onDismiss ? <Button type="button" size="xs" variant="ghost" data-action="account-dismiss" onClick={onDismiss}>Dismiss</Button> : null}
            </div>
        </Callout>
    );
}
