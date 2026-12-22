import { Button, Callout, Icon } from '@particle-academy/react-fancy';

/** What did not happen, why, and the same thing again (Tynn #1160): in the Accounts popover and in Settings (Tynn #1165). */
export function AccountFailure({ reason, onRetry, onDismiss, mark }: { reason: string; onRetry?: (() => void) | undefined; onDismiss: () => void; mark: Readonly<Record<string, string>> }) {
    return (
        <Callout color="red" icon={<Icon name="triangle-alert" size="sm" />} role="alert" {...mark}>
            <p className="break-words">{reason}</p>
            <div className="mt-1.5 flex gap-1.5">
                {onRetry ? <Button type="button" size="xs" icon="rotate-cw" data-action="account-retry" onClick={onRetry}>Retry</Button> : null}
                <Button type="button" size="xs" variant="ghost" data-action="account-dismiss" onClick={onDismiss}>Dismiss</Button>
            </div>
        </Callout>
    );
}
