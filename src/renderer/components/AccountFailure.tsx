import { Button, Callout, Icon } from '@particle-academy/react-fancy';
import type { CloudInstall } from '../../core/cloud-accounts.js';
import { Acts } from '../only-look.js';
import { HostButton } from './HostButton.js';

export interface AccountFailureProps {
    readonly reason: string;
    readonly onRetry?: (() => void) | undefined;
    readonly onDismiss: () => void;
    readonly mark: Readonly<Record<string, string>>;
    /** The program that is missing (Tynn #752), and which failure this is: Genie's own install, or its vendor's page. */
    readonly install?: CloudInstall | undefined;
    readonly installing?: boolean | undefined;
    readonly of?: string | undefined;
    readonly onInstall?: (() => unknown) | undefined;
}

/** What did not happen, why, and the same thing again (Tynn #1160): in the Accounts popover and in Settings (Tynn #1165). */
export function AccountFailure({ reason, onRetry, onDismiss, mark, install, installing = false, of, onInstall }: AccountFailureProps) {
    const ours = install !== undefined && 'tool' in install;
    return (
        <Callout color={installing ? 'blue' : 'red'} icon={<Icon name={installing ? 'download' : 'triangle-alert'} size="sm" />} role={installing ? 'status' : 'alert'} {...mark}>
            <p className="break-words">{installing && install ? `Installing the ${install.name}. This can take a few minutes; the sign-in goes on by itself.` : reason}</p>
            {ours && !installing ? <p data-account-install-how="" className="mt-1 break-words text-[var(--fg-3)]">{`It comes from ${install.by} and is installed only for you. No administrator is needed.`}</p> : null}
            <div className="mt-1.5 flex flex-wrap gap-1.5">
                {ours && onInstall ? <Acts><HostButton action="accounts.install-program" of={of} underWay={installing} type="button" size="xs" icon="download" data-action="account-install-program" run={onInstall}>{installing ? 'Installing' : `Install the ${install.name}`}</HostButton></Acts> : null}
                {install && 'page' in install ? <Button size="xs" icon="external-link" href={install.page} target="_blank" rel="noreferrer" data-action="account-get-program">{`Get the ${install.name} from ${install.by}`}</Button> : null}
                {onRetry && !installing ? <Button type="button" size="xs" {...(install ? { variant: 'ghost' as const } : {})} icon="rotate-cw" data-action="account-retry" onClick={onRetry}>Retry</Button> : null}
                <Button type="button" size="xs" variant="ghost" data-action="account-dismiss" onClick={onDismiss}>Dismiss</Button>
            </div>
        </Callout>
    );
}
