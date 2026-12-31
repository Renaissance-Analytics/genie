import { useEffect, useState } from 'react';
import { Button, Icon } from '@particle-academy/react-fancy';
import { TYNN_ENDED } from '../../core/tynn-ended.js';
import type { IntegrationsSection } from '../features.js';
import { ActButton, type AskFeature } from './ActButton.js';
import { WAITS_FOR_BROWSER } from './TynnSignInByHand.js';

/** Which ended sign-in the person closed here, kept on this device. */
const CLOSED_KEY = 'genie.tynn.ended-closed';
const kept = (): Storage | null => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } };
const readClosed = (): string | null => { try { return kept()?.getItem(CLOSED_KEY) ?? null; } catch { return null; } };
const writeClosed = (id: string | null): void => { try { if (id === null) kept()?.removeItem(CLOSED_KEY); else kept()?.setItem(CLOSED_KEY, id); } catch { /* It is closed until this window goes. */ } };

/** Whether this window says that Tynn ended the sign-in: until it is closed, or they are signed in again. `null`: not this window's to say. */
export function useTynnEnded(integrations: Pick<IntegrationsSection, 'tynnSignedIn' | 'tynn'> | null | undefined): { readonly shown: boolean; /** The sign-in was started. */ readonly waiting: boolean; close(): void } {
    const [closed, setClosed] = useState(readClosed);
    const ended = integrations?.tynn?.ended ?? null;
    const signedIn = integrations?.tynnSignedIn === true;
    // Signed in again: the next time it ends is news, whichever sign-in it is.
    useEffect(() => { if (signedIn && closed !== null) { writeClosed(null); setClosed(null); } }, [signedIn, closed]);
    return { waiting: (integrations?.tynn?.signInUrl ?? null) !== null, shown: ended !== null && !signedIn && ended !== closed, close: () => { writeClosed(ended); setClosed(ended); } };
}

/** TYNN ENDED THIS SIGN-IN (Tynn #1587): on every page. One press goes where the sign-in is and starts it, as the button there does (Tynn #1654). */
export function TynnEndedBar({ waiting, onGo, onAction, onClose }: { readonly waiting: boolean; readonly onGo: () => void; readonly onAction: AskFeature; readonly onClose: () => void }) {
    return (
        <div role="status" data-tynn-ended="" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-4 py-2 text-[12px] text-[var(--fg-1)]">
            <Icon name="circle-alert" size="xs" className="shrink-0 text-[var(--warning)]" />
            <span className="min-w-0 flex-1 basis-48">{waiting ? WAITS_FOR_BROWSER : TYNN_ENDED}</span>
            <ActButton type="button" size="xs" color="blue" data-action="tynn-ended-sign-in" ask={{ kind: 'integrations.tynnSignIn' }} onAction={(ask) => { onGo(); return onAction(ask); }}>{waiting ? 'Open Tynn again' : 'Sign in'}</ActButton>
            <Button type="button" size="xs" variant="ghost" icon="x" data-action="tynn-ended-close" aria-label="Close" onClick={onClose} />
        </div>
    );
}
