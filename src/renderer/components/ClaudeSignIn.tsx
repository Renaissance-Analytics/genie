import { Badge, Button, Callout, Icon, Input } from '@particle-academy/react-fancy';
import { useState } from 'react';
import { CopyAnnounce, copyWords, useCopyText } from './CopyText.js';
import { Acts } from '../only-look.js';
import { pressOf, type AccountsAction } from '../../core/account-settings.js';
import { HostButton } from './HostButton.js';
import { mismatchWords, type ClaudeAccountLive, type ClaudeSignInView } from '../../core/claude-accounts.js';

/**
 * A SIGN-IN IN THE BROWSER (Tynn #1011): finish it there, or Cancel. A code field ONLY when the CLI asked for a pasted code;
 * Send hands it straight back to the CLI (Genie keeps it nowhere) and the field empties. A cloud account's page (Tynn #752) is opened from
 * the window that is looked at, so its code can be read here first.
 */
export function SignInPending({ signIn, onAct }: { signIn: ClaudeSignInView; onAct: ((action: AccountsAction) => Promise<unknown> | void) | undefined }) {
    const [code, setCode] = useState('');
    const send = () => {
        const value = code.trim();
        if (!value || !signIn.requestId) return undefined;
        setCode('');
        return onAct?.({ kind: 'submit-code', requestId: signIn.requestId, code: value });
    };
    return (
        <Callout color="blue" icon={<Icon name="log-in" size="sm" />} data-sign-in-pending={signIn.accountId}>
            {signIn.by !== undefined ? <CloudSignInPage signIn={signIn} by={signIn.by} onAct={onAct} /> : signIn.state === 'code'
                ? <p>Claude Code asks for the code from the sign-in page for {signIn.label}. Paste it here.</p>
                : <p>Finish signing in to {signIn.label} in your browser.</p>}
            <Acts>{signIn.state === 'code' ? (
                <div data-sign-in-code="" className="mt-1.5 flex items-center gap-1.5">
                    <Input size="sm" value={code} onValueChange={setCode} aria-label={`Sign-in code for ${signIn.label}`} autoComplete="off" className="flex-1" />
                    <HostButton action="accounts.send-code" of={signIn.requestId} type="button" size="xs" data-action="sign-in-send-code" disabled={!code.trim()} run={send}>Send</HostButton>
                </div>
            ) : null}
            <div className="mt-1.5 flex gap-1.5">
                <HostButton {...pressOf({ kind: 'cancel-sign-in', id: signIn.accountId })} type="button" size="xs" variant="ghost" data-action="sign-in-cancel" run={() => onAct?.({ kind: 'cancel-sign-in', id: signIn.accountId })}>Cancel</HostButton>
            </div></Acts>
        </Callout>
    );
}

function CloudSignInPage({ signIn, by, onAct }: { signIn: ClaudeSignInView; by: string; onAct: ((action: AccountsAction) => Promise<unknown> | void) | undefined }) {
    const { page } = signIn, { state, copy } = useCopyText();
    if (signIn.settingUp !== undefined) return <p data-sign-in-setting-up="" className="break-words">Setting up the AWS profile {signIn.settingUp}. The sign-in goes on by itself.</p>;
    if (!page) return <p>Asking {by} for its sign-in page…</p>;
    return (
        <>
            <p>{page.code !== undefined ? `Sign in to ${signIn.label} on the page of ${by}, with this code.` : `Sign in to ${signIn.label} on the page of ${by}. It gives you a code: paste it here.`}</p>
            <Acts><div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {page.code !== undefined ? <>
                    <code data-sign-in-page-code="" className="select-all text-sm font-semibold">{page.code}</code>
                    <Button type="button" size="xs" variant="ghost" data-action="sign-in-copy-code" onClick={() => { void copy(page.code!); }}>{copyWords(state, 'Copy code')}</Button>
                    <CopyAnnounce state={state} />
                </> : null}
                <HostButton action="accounts.open-sign-in" of={signIn.accountId} type="button" size="xs" icon="external-link" data-action="sign-in-open" run={() => onAct?.({ kind: 'open-sign-in', id: signIn.accountId })}>Open the sign-in page</HostButton>
            </div></Acts>
        </>
    );
}

/** What Claude Code reports for the account now (prism-acp): ready, not signed in, somebody else's sign-in in its place (Tynn #1325), or a typed mismatch with what was chosen. */
export function LiveBadge({ live }: { live: ClaudeAccountLive }) {
    const { state, differences } = live.check;
    if (live.elsewhere) return <Badge size="sm" variant="outline" color="zinc" data-account-live="elsewhere">On another account now</Badge>;
    if (state === 'mismatch') {
        return <Badge size="sm" variant="soft" color="amber" data-account-live="mismatch" data-differences={differences.join(' ')} title={`Not what was chosen: ${mismatchWords(differences)}.`}>Mismatch</Badge>;
    }
    return state === 'ready'
        ? <Badge size="sm" variant="outline" color="green" dot data-account-live="ready">Signed in</Badge>
        : <Badge size="sm" variant="outline" color="zinc" data-account-live="signedOut">Not signed in</Badge>;
}

/** Sign in, or Sign in again for an account that has been signed in before: Claude Code has said who it is, or a turn on it ended signed out. */
export const signInWords = (account: { readonly email: string | null; readonly cloud?: unknown; readonly live?: { readonly signedIn: boolean } }): string => (account.email || (account.cloud !== undefined && account.live?.signedIn === false) ? 'Sign in again' : 'Sign in');
