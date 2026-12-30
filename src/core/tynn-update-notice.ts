/**
 * THE "UPDATE GENIE TO USE THIS TYNN" BUTTON (PM GC-1, Tynn #1099; the coordinator's review of 6-mismatch.png,
 * 2026-12-13). When this Tynn is newer than this Genie, the Tynn tab's notice offers ONE button that runs Genie's own
 * update: check, download, restart to install. The person downloads nothing by hand (the owner: Genie manages every
 * install), every step shows as it goes, and "no update yet" is said, not left as a button that did nothing.
 *
 * Read from Genie's update state (the same one the header's update pill reads); under the launcher the launcher
 * downloads and offers the update, so the button opens its Updates window.
 */

/** Genie's update state, as much of it as the button reads (the renderer's `UpdateState` is one). */
export interface TynnUpdateSignal {
    readonly phase: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'error';
    readonly version: string | null;
    readonly percent: number | null;
    readonly error: string | null;
    readonly launcher?: { readonly ready: number } | undefined;
}

/** What the notice's button can do: Genie's own update actions. */
export interface TynnUpdateControls {
    readonly state: TynnUpdateSignal | null;
    /** Each gives its answer back, for the button that asked (Tynn #1285). */
    check(): unknown;
    download(): unknown;
    install(): unknown;
    openLauncher?(): unknown;
    /** The Genie it is about is a cloud workstation's (Tynn #1567): its update is started on tynn.ai, and that is said in place of the button. */
    readonly onTynn?: boolean;
}

export type TynnUpdateAction = 'check' | 'download' | 'install' | 'launcher';

export interface TynnUpdateButton {
    readonly phase: TynnUpdateSignal['phase'];
    readonly label: string;
    /** null while a step runs: the button is busy, not clickable. */
    readonly action: TynnUpdateAction | null;
    readonly busy: boolean;
    readonly icon: string;
    /** A line under the button: no update yet, or why the check failed. */
    readonly note: string | null;
    readonly percent: number | null;
}

const named = (version: string | null): string => (version ? `Genie ${version}` : 'the Genie update');

export function updateGenieButton(u: TynnUpdateSignal | null): TynnUpdateButton {
    const phase = u?.phase ?? 'idle';
    const base = { phase, note: null, percent: null } as const;
    if (u?.launcher && (phase === 'available' || phase === 'downloaded')) {
        return { ...base, label: `Open Genie updates (${u.launcher.ready} ready)`, action: 'launcher', busy: false, icon: 'download' };
    }
    switch (phase) {
        case 'checking':
            return { ...base, label: 'Checking for a Genie update…', action: null, busy: true, icon: 'refresh-cw' };
        case 'none':
            return { ...base, label: 'Check again', action: 'check', busy: false, icon: 'refresh-cw', note: 'No Genie update yet. This Tynn needs a Genie that has not been released; check again later.' };
        case 'available':
            return { ...base, label: `Download ${named(u?.version ?? null)}`, action: 'download', busy: false, icon: 'download' };
        case 'downloading': {
            const percent = typeof u?.percent === 'number' ? Math.max(0, Math.min(100, Math.round(u.percent))) : null;
            return { ...base, label: `Downloading ${named(u?.version ?? null)}…${percent !== null ? ` ${percent}%` : ''}`, action: null, busy: true, icon: 'download', percent };
        }
        case 'downloaded':
            return { ...base, label: `Restart to install ${named(u?.version ?? null)}`, action: 'install', busy: false, icon: 'rotate-cw' };
        case 'installing':
            return { ...base, label: `Installing ${named(u?.version ?? null)}…`, action: null, busy: true, icon: 'rotate-cw' };
        case 'error':
            return { ...base, label: 'Try the update again', action: 'check', busy: false, icon: 'refresh-cw', note: u?.error?.trim() || 'The update could not be checked or downloaded.' };
        default:
            return { ...base, label: 'Check for a Genie update', action: 'check', busy: false, icon: 'refresh-cw' };
    }
}
