import { HostButton } from './HostButton.js';
import { Button, Icon } from '@particle-academy/react-fancy';
import type { TynnMismatchKind } from '../../core/tynn-api-version.js';
import { isApart } from '../../core/tynn-apart.js';
import { UPDATED_ON_TYNN } from '../../core/protocol-version.js';
import { updateGenieButton, type TynnUpdateControls } from '../../core/tynn-update-notice.js';

export interface TynnMismatchShown { readonly kind: TynnMismatchKind; readonly reason: string }

/**
 * Any host answer that says this Genie and this Tynn do not match is lifted to the Tynn tab (PM GC-1): the tab draws ONE
 * notice in place of the page, whichever page asked (Home, Releases, Features, Board, Issues), instead of each page's
 * grey line. Every other answer passes through untouched; methods that are not calls (a watch's stop) are kept as they are.
 */
export function guardMismatch<T extends object>(host: T, report: (shown: TynnMismatchShown) => void, failed?: (reason: string) => void): T {
    const guarded: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(host)) {
        guarded[key] = typeof value !== 'function' ? value : (...args: unknown[]) => {
            const out = (value as (...a: unknown[]) => unknown).apply(host, args);
            if (!out || typeof (out as Promise<unknown>).then !== 'function') return out;
            return (out as Promise<unknown>).then((r) => {
                const m = r as { ok?: unknown; state?: unknown; kind?: unknown; reason?: unknown } | null;
                if (m && m.ok === false && m.state === 'mismatch' && isApart(m.kind) && typeof m.reason === 'string') {
                    report({ kind: m.kind, reason: m.reason });
                }
                if (m && m.ok === false && m.state === 'error' && typeof m.reason === 'string') failed?.(m.reason);
                return r;
            });
        };
    }
    return guarded as T;
}

/**
 * THE NOTICE (the coordinator's review of 6-mismatch.png, 2026-12-13): an icon, a title, Tynn's reason, and what to do.
 * When Genie must update, ONE button runs Genie's own update (check, download, restart to install) and shows each step;
 * "no update yet" is said under it. When the Tynn is the older one, Genie's update cannot help: no update button, and a
 * "Check again" that reads Tynn again once it has been updated. Nor does it when Tynn's version could not be read.
 */
export function TynnMismatchNotice({ shown, updates, onRecheck }: { shown: TynnMismatchShown; updates?: TynnUpdateControls | undefined; onRecheck: () => void }) {
    const genie = shown.kind === 'update-genie';
    const button = genie ? updateGenieButton(updates?.state ?? null) : null;
    const act = (): unknown => {
        if (!updates || !button?.action) return;
        if (button.action === 'check') return updates.check();
        if (button.action === 'download') return updates.download();
        return button.action === 'install' ? updates.install() : updates.openLauncher?.();
    };
    return (
        <section data-tynn-mismatch={shown.kind} role="alert" className="m-auto flex w-full max-w-md flex-col items-center gap-3 p-6 text-center">
            <span data-tynn-mismatch-icon="" className={`flex h-12 w-12 items-center justify-center rounded-full ${genie ? 'bg-[color-mix(in_srgb,var(--accent,#7c9cff)_18%,transparent)] text-[var(--accent,#7c9cff)]' : 'bg-[color-mix(in_srgb,#f59e0b_18%,transparent)] text-[#f59e0b]'}`}>
                <Icon name={genie ? 'download' : 'triangle-alert'} size="md" />
            </span>
            <h2 className="text-[15px] font-semibold text-[var(--fg-1)]">{genie ? 'Update Genie to use this Tynn' : shown.kind === 'update-tynn' ? 'This Tynn needs an update' : 'Tynn’s version is not known'}</h2>
            <p data-tynn-mismatch-reason="" className="text-[12px] leading-relaxed text-[var(--fg-3)]">{shown.reason}</p>
            {genie && updates?.onTynn ? <p data-updated-on-tynn="" className="text-[11px] text-[var(--fg-3)]">{UPDATED_ON_TYNN}</p> : button && updates ? (
                <div className="flex w-full flex-col items-center gap-2">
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
                            <div className="h-full rounded bg-[var(--accent,#7c9cff)]" style={{ width: `${button.percent}%` }} />
                        </div>
                    ) : null}
                    {button.note ? <p data-tynn-update-note="" className="text-[11px] text-[var(--fg-3)]">{button.note}</p> : null}
                </div>
            ) : null}
            {genie && !updates ? <p className="text-[11px] text-[var(--fg-3)]">Update Genie from the update button in Genie's header.</p> : null}
            {!genie ? <Button type="button" size="sm" variant="ghost" icon="refresh-cw" data-tynn-recheck="" onClick={onRecheck}>Check again</Button> : null}
        </section>
    );
}
