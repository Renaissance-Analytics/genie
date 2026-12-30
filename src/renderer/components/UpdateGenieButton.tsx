import { useEffect, useState } from 'react';
import { UPDATED_ON_TYNN } from '../../core/protocol-version.js';
import { updateGenieButton, type TynnUpdateControls, type TynnUpdateSignal } from '../../core/tynn-update-notice.js';
import type { GenieBridge } from '../bridge.js';
import { HostButton } from './HostButton.js';
import { unsavedOf, type InstallAsk } from '../../core/update-unsaved.js';
import { UnsavedThere } from './UnsavedThere.js';
import type { TynnTooOldView } from './TynnTooOldNotice.js';

/** Genie's own update in one small button, for a line that says this Genie is too old for Tynn (Tynn #1313). */
export function UpdateGenieButton({ updates, hostOlder = null, className = '' }: { readonly updates: TynnUpdateControls; readonly hostOlder?: TynnTooOldView['hostOlder']; readonly className?: string }) {
    if (updates.onTynn) return <span data-updated-on-tynn="" className="shrink-0 text-[11px] text-[var(--fg-3)]">{UPDATED_ON_TYNN}</span>;
    // A host older than this window is the launcher's to update: its Updates window, whatever the updater last said.
    const button = hostOlder ? { ...updateGenieButton(null), label: 'Open Updates', action: 'launcher' as const, icon: 'download', note: `The host that runs this agent is Genie ${hostOlder.host}; this window is ${hostOlder.client}.` } : updateGenieButton(updates.state);
    const act = (): unknown => {
        if (button.action === 'check') return updates.check();
        if (button.action === 'download') return updates.download();
        return button.action === 'install' ? updates.install() : updates.openLauncher?.();
    };
    return (
        <span className="flex shrink-0 flex-wrap items-center gap-2">
            <HostButton
                action={button.action === 'launcher' ? 'update.open-launcher' : button.action === 'download' || button.phase === 'downloading' ? 'update.download' : button.action === 'install' || button.phase === 'installing' ? 'update.install' : 'update.check'}
                type="button"
                size="xs"
                icon={button.icon}
                className={className}
                data-tynn-update=""
                data-update-phase={button.phase}
                underWay={button.busy}
                disabled={button.action === null}
                run={act}
            >{button.label}</HostButton>
            {button.note ? <span data-tynn-update-note="" className="text-[11px] text-[var(--fg-3)]">{button.note}</span> : null}
        </span>
    );
}

/** The same, in a window that has only the bridge's updates to go by. */
export function UpdateGenieHere({ updates }: { readonly updates: GenieBridge['updates'] }) {
    const [state, setState] = useState<TynnUpdateSignal | null>(null);
    const [unsaved, setUnsaved] = useState(0);
    const install = async (ask?: InstallAsk): Promise<unknown> => { setUnsaved(0); const answer = await updates.install(ask); setUnsaved(unsavedOf(answer)); return answer; };
    useEffect(() => {
        let live = true;
        const off = updates.subscribe((s) => { if (live) setState(s); });
        // What it was when it was asked for, never over what it has said since.
        void updates.state().then((s) => { if (live) setState((now) => now ?? s); }).catch((error: unknown) => console.error('[take over] Genie’s update could not be read.', error));
        return () => { live = false; off(); };
    }, [updates]);
    if (unsaved > 0) return <UnsavedThere files={unsaved} onAnswer={(answer) => (answer === 'anyway' ? install({ anyway: true }) : setUnsaved(0))} />;
    return <UpdateGenieButton updates={{ state, check: () => updates.check(), download: () => updates.download(), install: () => install(), openLauncher: () => updates.openLauncher?.(), onTynn: updates.onTynn?.() === true }} />;
}
