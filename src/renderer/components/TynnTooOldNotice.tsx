import { HostButton } from './HostButton.js';
import { Button, Icon } from '@particle-academy/react-fancy';
import { createContext, useContext, useEffect, useRef } from 'react';
import type { TynnTooOld } from '../../core/tynn-too-old.js';
import { UPDATED_ON_TYNN } from '../../core/protocol-version.js';
import { updateGenieButton, type TynnUpdateControls } from '../../core/tynn-update-notice.js';

/** Genie too old for Tynn, as every surface that shows Tynn reads it, with Genie's own update controls (set by Shell). */
export interface TynnTooOldView {
    readonly tooOld: TynnTooOld | null;
    readonly updates: TynnUpdateControls | null;
    /** Ask Tynn again (`tynn.recheck`): the state ends the first time Tynn answers /me. null where it cannot be asked. */
    readonly recheck?: (() => void) | null;
    /** This window is newer than the host it reads (Tynn #1129): it is the HOST Tynn refuses. null = one build, or not known. */
    readonly hostOlder?: { readonly host: string; readonly client: string } | null;
}

export const TynnTooOldContext = createContext<TynnTooOldView>({ tooOld: null, updates: null, recheck: null });

/** How often coming back to Genie may ask Tynn again while it is too old: once a minute at most. */
export const TYNN_TOO_OLD_FOCUS_GAP_MS = 60_000;

/**
 * COMING BACK TO GENIE ASKS TYNN AGAIN (Tynn #1106): while Genie is too old for Tynn, the window gaining focus re-asks
 * /me, at most once per TYNN_TOO_OLD_FOCUS_GAP_MS, so a Tynn rolled back is found without a restart. Never while it is not.
 */
export function useTynnTooOldFocusRecheck(tooOld: boolean, recheck: (() => void) | null, now: () => number = Date.now): void {
    const last = useRef(Number.NEGATIVE_INFINITY);
    useEffect(() => {
        if (!tooOld || !recheck || typeof window === 'undefined') return;
        const onFocus = (): void => {
            const at = now();
            if (at - last.current < TYNN_TOO_OLD_FOCUS_GAP_MS) return;
            last.current = at;
            recheck();
        };
        window.addEventListener('focus', onFocus);
        return () => { window.removeEventListener('focus', onFocus); };
    }, [tooOld, recheck, now]);
}

/**
 * GENIE IS TOO OLD FOR TYNN (Tynn #1106): Tynn answered 426, so nothing Tynn shows works until Genie is updated. One
 * notice wherever Tynn surfaces (the Tynn tab, Settings → Tynn, Remote access): what happened, the oldest Genie Tynn
 * takes when it named one, and ONE button that runs Genie's own update, step by step (GC-1's button: check, download,
 * restart to install; under the launcher, its Updates window). Never a download link. `compact` is the row form, for
 * Remote access and Settings.
 */
export function TynnTooOldNotice({ tooOld, updates, compact = false }: { tooOld: TynnTooOld; updates: TynnUpdateControls | null; compact?: boolean }) {
    const { recheck, hostOlder } = useContext(TynnTooOldContext);
    // The host's update is the launcher's to apply: one button to its Updates window, whatever the updater last said.
    const button = hostOlder ? { ...updateGenieButton(null), label: 'Open Updates', action: 'launcher' as const, icon: 'download' } : updateGenieButton(updates?.state ?? null);
    const act = (): unknown => {
        if (!updates || !button.action) return;
        if (button.action === 'check') return updates.check();
        if (button.action === 'download') return updates.download();
        return button.action === 'install' ? updates.install() : updates.openLauncher?.();
    };
    return (
        <section
            data-tynn-too-old={compact ? 'row' : 'page'}
            role="alert"
            className={compact
                ? 'flex w-full flex-col items-start gap-2 rounded-md border border-[var(--border-1)] p-3 text-left'
                : 'm-auto flex w-full max-w-md flex-col items-center gap-3 p-6 text-center'}
        >
            <div className={compact ? 'flex items-center gap-2' : 'flex flex-col items-center gap-3'}>
                <span data-tynn-too-old-icon="" className={`flex items-center justify-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)] ${compact ? 'h-7 w-7' : 'h-12 w-12'}`}>
                    <Icon name="download" size={compact ? 'sm' : 'md'} />
                </span>
                <h3 className={`font-semibold text-[var(--fg-1)] ${compact ? 'text-sm' : 'text-[15px]'}`}>{hostOlder ? 'Update the Genie host to use Tynn' : 'Update Genie to use Tynn'}</h3>
            </div>
            <p data-tynn-too-old-reason="" className="text-[12px] leading-relaxed text-[var(--fg-3)]">{hostOlder
                ? `This window is Genie ${hostOlder.client}, but the host that runs your agents is still ${hostOlder.host}, and Tynn no longer answers a host that old. Your sign-in is kept. Update the host: your agents pause at a safe moment and come back after.`
                : 'This Genie is too old for Tynn, so Tynn no longer answers it. Your sign-in is kept: update Genie and Tynn works again.'}</p>
            {tooOld.minGenie ? <p data-tynn-too-old-min="" className="text-[12px] text-[var(--fg-2)]">Tynn needs Genie {tooOld.minGenie} or newer.</p> : null}
            {updates?.onTynn ? <p data-updated-on-tynn="" className="text-[11px] text-[var(--fg-3)]">{UPDATED_ON_TYNN}</p> : updates ? (
                <div className={`flex flex-col gap-2 ${compact ? 'items-start' : 'w-full items-center'}`}>
                    <HostButton
                        action={button.action === 'launcher' ? 'update.open-launcher' : button.action === 'download' || button.phase === 'downloading' ? 'update.download' : button.action === 'install' || button.phase === 'installing' ? 'update.install' : 'update.check'}
                        type="button"
                        size="sm"
                        icon={button.icon}
                        data-tynn-update=""
                        data-update-phase={button.phase}
                        underWay={button.busy}
                        disabled={button.action === null}
                        run={act}
                    >{button.label}</HostButton>
                    {button.percent !== null ? (
                        <div data-tynn-update-progress="" role="progressbar" aria-valuenow={button.percent} aria-valuemin={0} aria-valuemax={100} className="h-1 w-48 overflow-hidden rounded bg-[var(--bg-2)]">
                            <div className="h-full rounded bg-[var(--accent)]" style={{ width: `${button.percent}%` }} />
                        </div>
                    ) : null}
                    {button.note ? <p data-tynn-update-note="" className="text-[11px] text-[var(--fg-3)]">{button.note}</p> : null}
                </div>
            ) : <p className="text-[11px] text-[var(--fg-3)]">Update Genie from the update button in Genie's header.</p>}
            {/* Tynn rolled back, or never switched: asking again ends the state at once (Genie also asks by itself). */}
            {recheck ? <HostButton action="tynn.recheck" type="button" size="sm" variant="ghost" icon="refresh-cw" data-tynn-recheck="" run={recheck}>Ask Tynn again</HostButton> : null}
        </section>
    );
}
