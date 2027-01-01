import { Button } from '@particle-academy/react-fancy';
import { shownBuild } from '../../core/host-version.js';
import { UnsavedThere, type UpdateAnswer } from './UnsavedThere.js';
import { hostUpdateRunning, hostUpdateWords, type HostUpdateStep } from '../../core/host-update-offer.js';

/**
 * UPDATE AN OUT-OF-DATE HOST FROM HERE (Tynn #1108). The prompt under the title bar when this window connects to a host
 * that runs an older Genie, and the REMOTE badge's menu that offers the same update at any time after. Both are drawn for
 * the host's OWNER only (the host refuses `host.update` to anyone else, main/remote-host.ts); the update's step and its
 * result are said in place of the button, and the button is busy while it runs, so a second click asks nothing.
 */

/** What the REMOTE badge's menu needs: given only to the host's owner. */
export interface HostUpdateControl {
    /** The host runs an older Genie than this window (core/host-update-offer.ts `hostBehind`). */
    readonly behind: boolean;
    /** The build the host says; `null` = it said none. */
    readonly hostBuild: string | null;
    /** Where an update stands; `null` = none asked yet. */
    readonly step: HostUpdateStep | null;
    readonly onUpdate: (answer?: UpdateAnswer) => void;
}

const BUTTON = 'rounded border border-[var(--primary)]/40 px-2 py-0.5 text-[12px] font-medium text-[var(--primary)] hover:bg-[var(--primary)]/15';

/** Offered again after a result that did not update the host; never while one runs, nor once it is done. */
const offerButton = (step: HostUpdateStep | null): boolean => !hostUpdateRunning(step) && step?.kind !== 'done';

export function HostUpdatePrompt({ host, hostBuild, clientBuild, step, onUpdate, onDismiss }: {
    readonly host: string;
    readonly hostBuild: string | null;
    readonly clientBuild: string | null;
    readonly step: HostUpdateStep | null;
    readonly onUpdate: (answer?: UpdateAnswer) => void;
    readonly onDismiss: () => void;
}) {
    const running = hostUpdateRunning(step);
    const mine = clientBuild ? ` (${shownBuild(clientBuild)})` : '';
    const said = hostBuild ? `${host} runs Genie ${shownBuild(hostBuild)}, older than this Genie${mine}.` : `${host} runs an older Genie than this one${mine}.`;
    return (
        <div data-host-update-prompt="" role="status" className="flex shrink-0 flex-wrap items-center gap-3 border-b border-[var(--primary)]/30 bg-[var(--primary)]/10 px-3 py-1.5 text-[12px] text-[var(--fg-1)]">
            {step?.kind === 'unsaved' ? <UnsavedThere files={step.files} onAnswer={onUpdate} /> : <>
            <span className="min-w-0 flex-1">
                {step === null
                    ? <>{said} Update it now: its agents pause at a safe moment and come back after.</>
                    : <span data-host-update={step.kind}>{hostUpdateWords(step, host)}</span>}
            </span>
            {offerButton(step) || running ? (
                <Button size="xs" type="button" data-action="update-host" loading={running} disabled={running} onClick={() => onUpdate()} className={BUTTON}>Update host</Button>
            ) : null}
            {running ? null : (
                <Button size="xs" variant="ghost" type="button" data-action="dismiss-host-update" onClick={onDismiss} className="rounded px-2 py-0.5 text-[12px] text-[var(--fg-3)] hover:bg-[var(--bg-2)]">
                    {step === null ? 'Not now' : 'Dismiss'}
                </Button>
            )}
            </>}
        </div>
    );
}

/** The REMOTE badge's menu: the host's version, Update host at any time, and where an update stands. */
export function HostUpdateMenu({ host, update }: { readonly host: string; readonly update: HostUpdateControl }) {
    const running = hostUpdateRunning(update.step);
    const version = update.hostBuild ? `${host} runs Genie ${shownBuild(update.hostBuild)}.` : `${host} did not say its version.`;
    return (
        <div data-host-menu={host} className="flex w-72 flex-col gap-2 p-2 font-sans text-[12px] text-[var(--fg-1)]">
            <span className="font-semibold">{host}</span>
            <span className="text-[var(--fg-2)]">{version}{update.behind ? ' It is older than this Genie.' : ''}</span>
            {update.step?.kind === 'unsaved' ? <UnsavedThere files={update.step.files} onAnswer={update.onUpdate} /> : <>
            {update.step ? <span data-host-update={update.step.kind} className="text-[var(--fg-3)]">{hostUpdateWords(update.step, host)}</span> : null}
            <Button size="xs" type="button" data-action="update-host" loading={running} disabled={running} onClick={() => update.onUpdate()} className={`self-start ${BUTTON}`}>Update host</Button>
            </>}
        </div>
    );
}
