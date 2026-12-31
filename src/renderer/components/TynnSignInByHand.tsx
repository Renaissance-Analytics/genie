import { Button, Input } from '@particle-academy/react-fancy';
import { ActForm } from './ActForm.js';
import type { AskFeature } from './ActButton.js';
import { CopyAnnounce, copyWords, useCopyText } from './CopyText.js';

/** A sign-in that was started, until it is done: in every place that shows one (Tynn #1654). */
export const WAITS_FOR_BROWSER = 'Waiting for you to sign in in the browser';

/** THE SIGN-IN WHERE NO BROWSER OPENS OR COMES BACK: its link to copy, and the code to paste. */
export function TynnSignInByHand({ url, onAction }: { readonly url: string | null; readonly onAction: AskFeature }) {
    // Copied through main's clipboard, and it says whether it landed (CopyText).
    const link = useCopyText();
    return (
        <>
            {url ? (
                <div data-tynn-sign-in-url={url} className="flex flex-col gap-1.5 rounded-md border border-[var(--border-1)] p-2.5">
                    <span className="text-xs text-[var(--fg-3)]">No browser on this machine? Copy this link, open it on any device, sign in, then paste the code below.</span>
                    <div className="flex min-w-0 items-center gap-1.5">
                        <span className="flex-1 truncate font-mono text-xs text-[var(--fg-3)]" title={url}>{url}</span>
                        <Button type="button" data-action="tynn-copy-sign-in-url" variant="ghost" size="xs" onClick={() => { void link.copy(url); }}>{copyWords(link.state, 'Copy')}</Button>
                        <CopyAnnounce state={link.state} />
                    </div>
                </div>
            ) : null}
            <ActForm data-form="tynn-code" as="integrations.tynnCode" onAction={onAction} className="flex flex-wrap items-end gap-2" onDone={(form) => form.reset()}
                ask={(form) => ({ kind: 'integrations.tynnCode', code: String(new FormData(form).get('code') ?? '') })} send={{ size: 'sm', children: 'I have a code' }}>
                <Input name="code" autoComplete="off" spellCheck={false} placeholder="Paste sign-in code from Tynn" aria-label="Sign-in code" />
            </ActForm>
        </>
    );
}
