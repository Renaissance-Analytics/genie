import { Button, Icon } from '@particle-academy/react-fancy';
import { useContext, useEffect, useRef, useState } from 'react';
import { TYNN_HOST } from '../../core/tynn.js';
import { AGENT_KEYS_PAGE, RENEW_BUSY, renewable, renewedWords, renewLabel, revokesUnused, tynnKeyWords, type RenewTynnKeyAnswer, type TynnKeyState } from '../../core/tynn-key-state.js';
import { Acts } from '../only-look.js';
import { TynnTooOldContext } from './TynnTooOldNotice.js';
import { UpdateGenieButton } from './UpdateGenieButton.js';

/**
 * AN AGENT WITHOUT ITS TYNN TOOLS (Tynn #1289), on its page: what is the matter with its key here, and the one button that
 * makes a new one: where that revokes an unused key first, the button says so and its press carries it. No button for an agent Tynn has put away, nor in a window that may only look. `state` absent = nothing is
 * the matter, or an older host that does not say.
 */
export function TynnKeyStrip({ state, onRenew, className = 'px-5 py-2', touch = '' }: { readonly state: TynnKeyState | undefined; readonly onRenew?: ((revokeUnused: boolean) => Promise<RenewTynnKeyAnswer>) | undefined; readonly className?: string; readonly touch?: string }) {
    const { updates, hostOlder } = useContext(TynnTooOldContext);
    const [busy, setBusy] = useState(false);
    /** Why the last press did not do it, and what was the matter then: as it was pressed, and as it was answered. */
    const [refused, setRefused] = useState<{ readonly why: string; readonly about: readonly (TynnKeyState | undefined)[] } | null>(null);
    const [done, setDone] = useState<string | null>(null);
    const here = useRef(true);
    useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
    // Said anew by the host: what was done before is no longer the news.
    useEffect(() => { if (state !== undefined) setDone(null); setRefused((was) => (state !== undefined && was?.about.includes(state) ? was : null)); }, [state]);
    const press = () => {
        if (busy || !onRenew || state === undefined) return;
        setBusy(true);
        setRefused(null);
        void onRenew(revokesUnused(state)).catch((e: unknown): RenewTynnKeyAnswer => ({ ok: false, reason: e instanceof Error ? e.message : String(e) })).then((answer) => {
            if (!here.current) return;
            setBusy(false);
            if (answer.ok) setDone(renewedWords(answer.made)); else setRefused({ why: answer.reason, about: [state, answer.state] });
        });
    };
    if (done !== null) return <p role="status" data-tynn-key="renewed" className={`flex shrink-0 items-center gap-2 border-b border-[var(--border-1)] text-xs text-[var(--fg-2)] ${className}`}><Icon name="circle-check" size="xs" className="shrink-0 text-[var(--success)]" />{done}</p>;
    if (state === undefined) return null;
    return (
        <div data-tynn-key={state} className={`flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border-1)] text-xs text-[var(--fg-1)] ${className}`}>
            <p className="flex min-w-0 flex-1 basis-64 items-start gap-2"><Icon name="key-round" size="xs" className="mt-0.5 shrink-0 text-[var(--warning)]" /><span>{tynnKeyWords(state)}</span></p>
            {renewable(state) && onRenew ? <Acts><Button type="button" size="xs" color="blue" data-action="renew-tynn-key" loading={busy} disabled={busy} className={`shrink-0 whitespace-nowrap ${touch}`} onClick={press}>{busy ? RENEW_BUSY : renewLabel(state)}</Button></Acts> : null}
            {state === 'damaged' ? <Button variant="ghost" size="xs" href={`${TYNN_HOST}${AGENT_KEYS_PAGE}`} target="_blank" rel="noreferrer" icon="external-link" data-action="tynn-agent-keys" className={`shrink-0 whitespace-nowrap ${touch}`}>Your agent keys in Tynn</Button> : null}
            {state === 'update-genie' && updates ? <UpdateGenieButton updates={updates} hostOlder={hostOlder} className={`whitespace-nowrap ${touch}`} /> : null}
            {refused !== null ? <p role="alert" className="w-full text-[var(--danger)]">{refused.why}</p> : null}
        </div>
    );
}
