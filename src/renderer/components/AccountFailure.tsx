import { Button, Callout, Icon } from '@particle-academy/react-fancy';
import { useState } from 'react';
import { pressOf, type AccountsAction } from '../../core/account-settings.js';
import type { ClaudeSignInFailure } from '../../core/claude-accounts.js';
import type { AwsSetUp, CloudInstall } from '../../core/cloud-accounts.js';
import { Acts } from '../only-look.js';
import { AwsProfileFields, typedSetUp, type AwsTyped } from './AwsProfileFields.js';
import { HostButton } from './HostButton.js';

/** Something to ask of the host again, or to end there: which action it is, so its work shows at every button of it (Tynn #1285). */
export interface AccountAsk { readonly action: AccountsAction; readonly run: () => unknown }

export interface AccountFailureProps {
    readonly reason: string;
    readonly retry?: AccountAsk | undefined;
    /** A sign-in that failed is put away at the host; anything else is only words here (`onDismiss`). */
    readonly putAway?: AccountAsk | undefined;
    readonly onDismiss?: (() => void) | undefined;
    readonly mark: Readonly<Record<string, string>>;
    /** The program that is missing (Tynn #752): Genie's own install, or its vendor's page. */
    readonly install?: CloudInstall | undefined;
    readonly installing?: boolean | undefined;
    readonly getIt?: AccountAsk | undefined;
    /** Its AWS profile (Tynn #1462): set up here from four names, or one is there that says something else. */
    readonly setUp?: ClaudeSignInFailure['setUp'] | undefined;
    readonly setItUp?: ((names: AwsSetUp) => AccountAsk) | undefined;
}

/** For the name of the press, before its names are typed. */
const NO_NAMES: AwsSetUp = { startUrl: '', startRegion: '', accountId: '', role: '' };

/** What did not happen, why, and the same thing again (Tynn #1160): in the Accounts popover and in Settings (Tynn #1165). */
export function AccountFailure({ reason, retry, putAway, onDismiss, mark, install, installing = false, getIt, setUp, setItUp }: AccountFailureProps) {
    // Until something is typed here, what was typed for the last try.
    const [edited, setEdited] = useState<AwsTyped | null>(null), typed = edited ?? setUp?.typed ?? {}, names = typedSetUp(typed);
    const asks = setUp?.state === 'names' && setItUp !== undefined;
    const ours = install !== undefined && 'tool' in install;
    return (
        <Callout color={installing ? 'blue' : 'red'} icon={<Icon name={installing ? 'download' : 'triangle-alert'} size="sm" />} role={installing ? 'status' : 'alert'} {...mark}>
            <p className="break-words">{installing && install ? `Installing the ${install.name}. This can take a few minutes; the sign-in goes on by itself.` : reason}</p>
            {ours && !installing ? <p data-account-install-how="" className="mt-1 break-words text-[var(--fg-3)]">{`It comes from ${install.by} and is installed only for you. No administrator is needed.`}</p> : null}
            {install && 'page' in install && install.why ? <p data-account-install-why="" className="mt-1 break-words text-[var(--fg-3)]">{install.why}</p> : null}
            {asks ? <Acts><div className="my-2 max-w-md"><AwsProfileFields typed={typed} onTyped={setEdited} /></div></Acts> : null}
            <div className="mt-1.5 flex flex-wrap gap-1.5">
                {asks ? <Acts><HostButton {...pressOf(setItUp(NO_NAMES).action)} type="button" size="xs" icon="log-in" data-action="account-set-up-profile" disabled={names === null} run={() => (names === null ? false : setItUp(names).run())}>Set it up and sign in</HostButton></Acts> : null}
                {ours && getIt ? <Acts><HostButton {...pressOf(getIt.action)} underWay={installing} type="button" size="xs" icon="download" data-action="account-install-program" run={() => getIt.run()}>{installing ? 'Installing' : `Install the ${install.name}`}</HostButton></Acts> : null}
                {install && 'page' in install ? <Button size="xs" icon="external-link" href={install.page} target="_blank" rel="noreferrer" data-action="account-get-program">{`Get the ${install.name} from ${install.by}`}</Button> : null}
                {retry && !installing ? <HostButton {...pressOf(retry.action)} type="button" size="xs" {...(install || asks ? { variant: 'ghost' as const } : {})} icon="rotate-cw" data-action="account-retry" run={() => retry.run()}>{setUp?.state === 'other' ? 'Use it as it is' : 'Retry'}</HostButton> : null}
                {putAway ? <HostButton {...pressOf(putAway.action)} type="button" size="xs" variant="ghost" data-action="account-dismiss" run={() => putAway.run()}>Dismiss</HostButton> : null}
                {onDismiss ? <Button type="button" size="xs" variant="ghost" data-action="account-dismiss" onClick={onDismiss}>Dismiss</Button> : null}
            </div>
        </Callout>
    );
}
