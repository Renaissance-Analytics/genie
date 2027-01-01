import { useCallback, useEffect, useRef } from 'react';
import { alertSound, type AlertKind } from '../core/alerts.js';
import { isApprovalToast } from '../core/approval-toasts.js';
import { isStale, noticeClass, type DeckItem } from '../core/deck.js';
import { isNoticeToast } from '../core/genie-notices.js';
import { limitAlertSound } from '../core/limit-alerts.js';
import { alertVolume } from '../core/sound-volume.js';
import { playAlertSound } from './alert-sound.js';
import { clientSoundValues } from './client-sound-settings.js';
import { cardsWait, type FeatureData } from './features.js';
import type { AlertShown } from './use-alerts.js';

/**
 * THE ONE WAY A SMALL NOTICE COMES UP BY ITSELF, AND IS HEARD (Tynn #1768). An agent that asks, breaks or finishes, a terminal that
 * needs the person, a rate limit, an account, a tool that is not safe: each is raised here, and Do Not Disturb is asked in one place.
 *
 * - IT IS NOT KNOWN YET whether it is on (just after a reload, a link made again, a switch to another computer): it waits, its sound
 *   too. Once it is known it is said, if it is still so, or treated as below.
 * - IT IS ON: nothing is said, in the window or by the system. What `needs` the person is kept; the rest is on its row and in Activity.
 * - IT ENDS, here or from another computer: what was kept and is still so comes up, once, and stays until it is settled or closed.
 *   Agents that broke are one line. With Genie behind another app the system says ONE thing for all of it, the cards included
 *   (not a question: its window comes to the front by itself).
 *
 * What answers a press of the person's own is shown where it is pressed, not through here.
 */
export interface Raised {
    readonly toast?: AlertShown;
    /** What is heard, by the person's settings at that moment: an alert's kind, or the sound a rate-limit alert was given. */
    readonly sound?: AlertKind | { readonly limit: string };
    /** A later one about the same takes its place while it waits; absent, what its toast is about. */
    readonly key?: string;
    /** What it is about, in the same words in every window of that computer (Tynn #1841); absent, its own words. `lasting`: with a time or a number of its own. */
    readonly event?: string | { readonly lasting: string };
    /** It comes up when Do Not Disturb ends. */
    readonly needs?: true;
    /** Whether it is still so, where neither its waiting item nor its agent's row says it. */
    readonly still?: () => boolean | Promise<boolean>;
}
export type Raise = (raised: Raised) => void;
/** Whether this window is the one that does it, where several show that computer (main/one-notice.ts `OneAlert`). */
export type SayOnce = (ask: { readonly what: 'sound' | 'notice'; readonly event: string; readonly lasting: boolean; readonly inFront: boolean }) => Promise<boolean>;

interface Kept {
    /** Do Not Disturb was on when it was last known. */
    on: boolean;
    /** Raised while it was not known. */
    waiting: readonly Raised[];
    /** Raised while it was on, and needs the person. */
    needed: readonly Raised[];
    /** The items that waited when it was last known to be off: what is not among them came since. */
    before: ReadonlySet<string>;
}

interface Now {
    readonly at: string;
    readonly settings: FeatureData['settings'];
    /** The settings are those of the computer shown. */
    readonly settingsHere: boolean;
    /** And so are the items and the agents. */
    readonly listHere: boolean;
    readonly deckItems: readonly DeckItem[] | null;
    readonly agents: readonly { readonly id: string; readonly state: string }[];
    readonly show: (toast: AlertShown) => void;
    /** Whether the system says it for this window, where more than one shows this computer (main/one-notice.ts). Absent, it does. */
    readonly alone?: ((at: string, inFront: boolean, since: number) => Promise<boolean>) | undefined;
    /** Whether this window plays it, or has the system say it, of the windows of one computer (Tynn #1841). Absent, it does. */
    readonly once?: SayOnce | undefined;
    /** The name of the computer shown: the same words from two computers are two events. */
    readonly computer?: string | undefined;
}

const keyOf = (r: Raised): string | undefined => r.key ?? r.toast?.about;
/** The list without what `r` takes the place of. */
const without = (list: readonly Raised[], r: Raised): readonly Raised[] => { const key = keyOf(r); return key === undefined ? list : list.filter((x) => keyOf(x) !== key); };
/** What is kept for the end, with `r`: itself, or nothing where it asks for nothing. */
const withNeeded = (list: readonly Raised[], r: Raised): readonly Raised[] => [...without(list, r), ...(r.needs ? [r] : [])];

/** Whether it is still so, as far as the window can see. */
function stillSo(r: Raised, now: Now): boolean | Promise<boolean> {
    const { deckId, brokenAgents } = r.toast ?? {};
    if (deckId !== undefined && now.deckItems?.some((i) => i.id === deckId) !== true) return false;
    if (brokenAgents && !now.agents.some((a) => a.state === 'broken' && brokenAgents.includes(a.id))) return false;
    return r.still?.() ?? true;
}

/** Each sound once, however many it is for. */
function hear(list: readonly Raised[], values: Readonly<Record<string, boolean | string>>): void {
    const sounds = new Map(list.flatMap(({ sound }) => (sound === undefined ? [] : [[JSON.stringify(sound), sound] as const])));
    for (const sound of sounds.values()) {
        if (typeof sound === 'string') playAlertSound(alertSound(sound, values), alertVolume(sound, clientSoundValues()));
        else playAlertSound(limitAlertSound(sound.limit, values), alertVolume(null, clientSoundValues()));
    }
}

/** What it is about, for the windows of one computer to agree on. */
function eventOf(r: Raised, computer: string): { event: string; lasting: boolean } {
    const { event, toast, sound } = r;
    return typeof event === 'object' ? { event: event.lasting, lasting: true } : { event: [computer, event ?? [JSON.stringify(sound ?? null), toast?.title ?? '', toast?.body ?? ''].join(' ')].join(' '), lasting: false };
}

/**
 * SAID AND HEARD ONCE, by one of the windows of that computer (Tynn #1841). The one in front shows it itself; of those behind, one has the
 * system say it. Not told which one does it, each does: an alert twice is better than none.
 */
function sayOnce(list: readonly Raised[], now: Now): void {
    const { once, show, computer = '' } = now, values = now.settings.values ?? {};
    if (!once) { hear(list, values); for (const r of list) if (r.toast) show(r.toast); return; }
    const inFront = document.hasFocus(), mine = (what: 'sound' | 'notice', r: Raised): Promise<boolean> => once({ what, ...eventOf(r, computer), inFront }).catch(() => true);
    const sounding = list.filter((r) => r.sound !== undefined);
    if (sounding.length > 0) void Promise.all(sounding.map((r) => mine('sound', r))).then((yes) => { hear(sounding.filter((_, i) => yes[i]), values); });
    for (const r of list) {
        const toast = r.toast;
        if (!toast) continue;
        const asked = mine('notice', r);
        if (inFront) show(toast); else void asked.then((yes) => { if (yes) show(toast); });
    }
}

/** What has a card that waits for the person: an approval, or a notice that asks. A question has its own window; mail and to-dos are on their rows. */
const isCard = (i: DeckItem, agents: ReadonlySet<string>): boolean => isApprovalToast(i)
    || (isNoticeToast(i, agents) && !isStale(i) && noticeClass(i) === 'action' && !i.id.startsWith('q_') && i.source !== 'unread-dm' && i.source !== 'user-list');

/** What the system says for all of it: three things, each agent named once. */
function forAll(cards: readonly DeckItem[], lines: readonly AlertShown[]): AlertShown {
    const each = [...cards.map((i) => ({ who: i.agentName ?? '', what: i.agentName !== null && i.title.startsWith(`${i.agentName}: `) ? i.title.slice(i.agentName.length + 2) : i.title })), ...lines.map((t) => ({ who: t.title, what: t.body }))];
    const named = new Map<string, string[]>(), more = each.length - 3;
    for (const { who, what } of each.slice(0, 3)) named.set(who, [...(named.get(who) ?? []), what]);
    const said = [...named].flatMap(([who, what]) => (who === '' ? what : [`${who}: ${what.join(', ')}`]));
    return { title: each.length === 1 ? 'Something needs you' : `${each.length} things need you`, body: [...said, ...(more > 0 ? [`and ${more} more`] : [])].join('\n'), osOnly: true };
}

/** Agents that broke, as one line. */
function brokeLine(toasts: readonly AlertShown[]): AlertShown[] {
    if (toasts.length < 2) return [...toasts];
    return [{ title: `${toasts.length} agents broke`, body: toasts.map((t) => t.title).join(', '), brokenAgents: toasts.flatMap((t) => t.brokenAgents ?? []), action: { label: 'Show', run: () => { window.location.hash = '#genie://dashboard'; } } }];
}

export function useSmallNotices(given: Now): Raise {
    const { at, settings, settingsHere, listHere, deckItems } = given;
    const is = settings.waiting === true || !settingsHere ? 'unknown' : cardsWait(settings) ? 'on' : 'off';
    const now = useRef({ ...given, is });
    now.current = { ...given, is };
    // Each computer's own: what waits for one is not said in another's window, and is there when the window is back.
    const all = useRef(new Map<string, Kept>());
    const of = useRef((computer: string): Kept => {
        const kept = all.current.get(computer) ?? { on: false, waiting: [], needed: [], before: new Set<string>() };
        all.current.set(computer, kept);
        return kept;
    }).current;

    const raise = useCallback((r: Raised): void => {
        const kept = of(at), n = now.current, known = n.at === at ? n.is : 'unknown';
        if (known === 'unknown') { kept.waiting = [...without(kept.waiting, r), r]; return; }
        if (known === 'on') { hear([r], n.settings.values ?? {}); kept.needed = withNeeded(kept.needed, r); } else sayOnce([r], n);
    }, [at, of]);

    // Since when this window shows this computer: of several, the one that has the longest knows the most of what came.
    const since = useRef(0);
    useEffect(() => { since.current = Date.now(); }, [at]);

    useEffect(() => {
        if (is === 'unknown') return;
        const kept = of(at), waited = kept.waiting;
        if (is === 'on') {
            kept.on = true; kept.waiting = [];
            hear(waited, now.current.settings.values ?? {});
            kept.needed = waited.reduce(withNeeded, kept.needed);
            return;
        }
        // What is still so is read from this computer's own list.
        if (!listHere || deckItems === null) return;
        const ended = kept.on, rows = new Set(now.current.agents.map((a) => a.id)), cards = deckItems.filter((i) => ended && isCard(i, rows) && !kept.before.has(i.id));
        const list = ended ? waited.reduce(withNeeded, kept.needed) : waited, before = kept.before;
        kept.on = false; kept.waiting = []; kept.needed = []; kept.before = new Set(deckItems.map((i) => i.id));
        // Asked at the end itself, also with nothing to say: another window is not to say then what this one knows to be old.
        const mine = ended ? now.current.alone?.(at, document.hasFocus(), since.current).catch(() => true) : undefined;
        const say = (asked: readonly boolean[]): void => {
            const n = now.current, so = list.filter((_, i) => asked[i]);
            // It came on again, or the window went on, while a terminal was asked: what needs the person waits there, its cards too.
            if (n.at !== at || n.is !== 'off') { kept.on = true; kept.before = before; kept.needed = [...so.filter((r) => r.needs), ...kept.needed]; return; }
            const toasts = so.flatMap((r) => r.toast ?? []);
            if (!ended) { sayOnce(so, n); return; }
            for (const t of [...toasts.filter((x) => !x.brokenAgents), ...brokeLine(toasts.filter((x) => x.brokenAgents))]) n.show({ ...t, stays: true, windowOnly: true });
            if (cards.length + toasts.length === 0) return;
            const said = forAll(cards, toasts);
            // A window that reaches the same computer another way asked for another address: the words are the same. The one in front says that
            // it is there, and the system says nothing for it (Tynn #1841).
            if (mine) void mine.then((yes) => { if (yes || document.hasFocus()) sayOnce([{ toast: said }], n); }); else sayOnce([{ toast: said }], n);
        };
        const asked = list.map((r) => stillSo(r, now.current));
        if (asked.every((a): a is boolean => typeof a === 'boolean')) say(asked); else void Promise.all(asked).then(say);
    }, [is, at, listHere, deckItems, of]);

    return raise;
}
