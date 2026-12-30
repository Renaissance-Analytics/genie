import type { AlertToast } from './components/AlertToasts.js';

/**
 * GENIE'S OWN NOTICES, AS A LIST (Tynn #1165). A notice may say what it is ABOUT (a sign-in that failed). A later one about the
 * same thing takes its place, so one account that fails twice has one notice, with the latest reason; and when that thing is
 * over (tried again, or put away in the Accounts popover) its notice goes with it. One about nothing in particular is only
 * ever added. The oldest make room, but never one that stays until the person closes it.
 */
const KEPT = 8;

export function withAlert(list: readonly AlertToast[], toast: AlertToast): readonly AlertToast[] {
    const next = [...(toast.about === undefined ? list : list.filter((t) => t.about !== toast.about)), toast];
    const passing = new Set(next.filter((t) => t.stays !== true).slice(-KEPT));
    return next.filter((t) => t.stays === true || passing.has(t));
}

/** The list without the notices about these; the same list when there is none. */
export function withoutAbout(list: readonly AlertToast[], gone: readonly string[]): readonly AlertToast[] {
    const left = list.filter((t) => t.about === undefined || !gone.includes(t.about));
    return left.length === list.length ? list : left;
}

/** The failed sign-ins that still wait for the person: not one whose program is being installed (Tynn #752), which its card shows. */
export function waitingFailures(failures: readonly { readonly key: string; readonly installing?: true }[] | undefined): string[] {
    return (failures ?? []).filter((f) => f.installing !== true).map((f) => f.key);
}

/** The button of a failed sign-in's notice (Tynn #1452): Show, where only its card can help; else Retry, when there is one. */
export function failureButton(notice: { readonly about?: unknown; readonly card?: boolean | undefined }, show: (key: string) => void, retry: (() => void) | undefined): AlertToast['action'] {
    const { about, card } = notice;
    if (card === true && typeof about === 'string') return { label: 'Show', run: () => show(about) };
    return retry && { label: 'Retry', run: retry };
}

/** What was there before and is there no more. */
export function goneKeys(before: readonly string[], now: readonly string[]): string[] {
    return before.filter((k) => !now.includes(k));
}
