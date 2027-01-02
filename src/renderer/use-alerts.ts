import { useCallback, useEffect, useRef, useState } from 'react';
import { addressed, slugsFor } from '../core/address.js';
import { alertAgents, alertsBetween, finishAlerts, type Alert, type AlertSnapshot } from '../core/alert-diff.js';
import { alertDelivery, toastFor } from '../core/alerts.js';
import { COUNCIL_DECK_PREFIX } from '../core/council-deck.js';
import { withAlert } from './alert-list.js';
import type { GenieBridge, GenieSnapshot } from './bridge.js';
import type { AlertToast } from './components/AlertToasts.js';
import type { Raise } from './small-notices.js';

/** How long Genie's own alert toast stays (genie#1211). */
const ALERT_TOAST_MS = 8_000;
/** A toast with a button (Show terminal) waits longer: a person fetching a 2FA code is not at the screen for 8 seconds. */
const ALERT_ACTION_TOAST_MS = 60_000;

/** A probe handed on to genie-host's activity log (GENIE_PAGE_PROBE only; Tynn #1139): the host keeps what it leaves. */
type ActivityProbe = Pick<NonNullable<GenieBridge['activityLog']>, 'probe'> | undefined;

/**
 * ALERTS (§6.3) — derived from consecutive snapshots, never a timer: a new question, approval,
 * finish or mail item, or an agent that turned broken, plays its registered sound (if that row and
 * the master switch are on) and raises a toast naming the WORKSPACE and the AGENT. The first
 * snapshot after boot alerts nobody.
 *
 * Whether it is said and heard now, later or not at all is small-notices.ts's. An agent that broke still needs the person when Do
 * Not Disturb ends; what asks has its card or its window then, and a finish or mail is in Activity (Tynn #1768).
 *
 * `snapshot`: null while the window has no list of the computer it shows, `at`. What is new is told by that computer's last one.
 */
export function useAlerts(snapshot: GenieSnapshot | null, raised: Raise, activityLog: ActivityProbe, at = ''): void {
    const last = useRef(new Map<string, AlertSnapshot>());
    // The last handoff time seen per agent (Tynn #658): a finish alerts once, however its row comes and goes.
    const handoffsSeen = useRef<ReadonlyMap<string, number | null>>(new Map());
    // ONE ALERT RAISED: its sound and its toast. Its Activity row is genie-host's (Tynn #1139): the host sees the same
    // snapshots and keeps the row, with its context, the moment it happens, for every window alike.
    const raise = useRef((_alert: Alert): void => {});
    raise.current = (alert: Alert): void => {
        // The agent's workspace colour beside its address (genie#1300).
        const color = snapshot?.workspaces?.find((w) => w.id === alert.workspace)?.color;
        // What needs the person has a toast here that stays, so in front there is only its sound: a notice of Genie's own (Tynn
        // #1068), and what a council asks (Tynn #1199).
        const hasCard = alert.kind === 'genieneeds' || alert.deckId?.startsWith(COUNCIL_DECK_PREFIX) === true;
        const broken = alert.kind === 'broken' && alert.agentId ? alert.agentId : null;
        const toast = { ...toastFor(alert, slugsFor(addressed({ workspaces: snapshot?.workspaces ?? [], hibernatedWorkspaces: snapshot?.hibernatedWorkspaces }))), ...(color ? { color } : {}), ...(hasCard ? { osOnly: true } : {}), ...(alert.deckId ? { deckId: alert.deckId } : {}), ...(broken ? { brokenAgents: [broken] } : {}) };
        // The same in every window of that computer (Tynn #1841): the item, or when that agent finished. One that breaks again has no time of its own.
        const finished = alert.kind === 'finished' ? snapshot?.agents.find((a) => a.id === alert.agentId)?.handoff?.at : undefined;
        const event = alert.deckId ? { lasting: `${alert.kind} ${alert.deckId}` } : finished !== undefined ? { lasting: `finished ${alert.agentId} ${finished}` } : `${alert.kind} ${alert.agentId ?? ''}`;
        raised({ toast, sound: alert.kind, event, ...(broken ? { key: `broken:${broken}`, needs: true } : {}) });
    };
    useEffect(() => {
        if (snapshot === null) return;
        const next: AlertSnapshot = { deckItems: snapshot.deckItems, agents: alertAgents(snapshot.agents) };
        // A finish is read from the rows against the ref, so it does not wait on the Deck having been read.
        const finishes = finishAlerts(handoffsSeen.current, next.agents);
        handoffsSeen.current = finishes.seen;
        const deck = snapshot.deckItems !== null ? alertsBetween(last.current.get(at) ?? null, next) : [];
        for (const alert of [...deck, ...finishes.alerts]) raise.current(alert);
        if (snapshot.deckItems !== null) last.current.set(at, next);
    }, [snapshot, at]);
    // A PROBE'S WAY IN (GENIE_PAGE_PROBE only, as the actions' below): an alert raised by this same path, for the rows that
    // photograph what one leaves (scripts/sound-cues-cdp.mjs), and handed to the host, which keeps its row. A normal window
    // has no such door.
    const probeLog = useRef(activityLog);
    probeLog.current = activityLog;
    useEffect(() => {
        const probe = typeof window !== 'undefined' && window.genieTestMode === true ? (window as unknown as { genieAlertProbe?: (alert: Alert) => void }) : null;
        if (!probe) return;
        probe.genieAlertProbe = (alert) => { raise.current(alert); const activityLog = probeLog.current; void activityLog?.probe?.({ alert }); };
        return () => { delete probe.genieAlertProbe; };
    }, []);
}

/**
 * What an alert says, and how. `deckId`: the waiting item it is about, by its id. `stays`: it goes with its close button alone.
 * `osOnly`: the window has it some other way. `windowOnly`: the system has said it some other way.
 */
export interface AlertShown { title: string; body: string; color?: string; action?: AlertToast['action']; about?: string; osOnly?: boolean; windowOnly?: true; deckId?: string; brokenAgents?: readonly string[]; stays?: true }

/**
 * AN ALERT'S TOAST (genie#1211): Genie in front → its own, bottom-left, clear of the chat; behind → the OS notification.
 *
 * IT GOES WHEN WHAT IT IS ABOUT IS SETTLED (Tynn #866), however that came: the item is not on the Deck of the next snapshot,
 * which every client of the host is sent. A Deck that is not read yet (null) says nothing of what waits.
 * One that calls an agent broken goes once its row says otherwise; an agent that is not listed says nothing.
 */
export function useAlertToasts(deckItems: GenieSnapshot['deckItems'], agents: GenieSnapshot['agents']) {
    const [alertToasts, setAlertToasts] = useState<readonly AlertToast[]>([]);
    /** The system's notifications of what waits, or of an agent that is broken. */
    const outside = useRef(new Map<Notification, Pick<AlertShown, 'deckId' | 'brokenAgents'>>());
    /** The toasts and notifications this says are over go. */
    const keep = useCallback((still: (about: Pick<AlertToast, 'deckId' | 'brokenAgents'>) => boolean) => {
        setAlertToasts((prev) => (prev.every(still) ? prev : prev.filter(still)));
        for (const [n, about] of outside.current) {
            if (still(about)) continue;
            n.close(); outside.current.delete(n);
        }
    }, []);
    useEffect(() => {
        if (deckItems === null) return;
        const waiting = new Set(deckItems.map((i) => i.id));
        keep((about) => about.deckId === undefined || waiting.has(about.deckId));
    }, [deckItems, keep]);
    useEffect(() => {
        const mended = new Set(agents.filter((a) => a.state !== 'broken').map((a) => a.id));
        keep((about) => about.brokenAgents === undefined || about.brokenAgents.some((id) => !mended.has(id)));
    }, [agents, keep]);
    const dismissAlert = useCallback((id: string) => setAlertToasts((prev) => prev.filter((t) => t.id !== id)), []);
    const showAlert = useCallback((toast: AlertShown) => {
        // `osOnly` (Tynn #1068): what the alert is about already has its own toast here (a notice), so only the OS notification.
        const { osOnly, windowOnly, ...shown } = toast;
        const delivery = alertDelivery(typeof document !== 'undefined' && document.hasFocus(), { osOnly: osOnly === true });
        if (delivery === 'none') return;
        // One that stays is in the window too when the system says it: what the system says goes by itself.
        if (delivery === 'in-app' || shown.stays) {
            const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            setAlertToasts((prev) => withAlert(prev, { id, ...shown }));
            if (!shown.stays) setTimeout(() => dismissAlert(id), shown.action ? ALERT_ACTION_TOAST_MS : ALERT_TOAST_MS);
        }
        if (delivery === 'os' && windowOnly !== true && typeof Notification !== 'undefined' && Notification.permission !== 'denied') {
            try {
                const n = new Notification(toast.title, { body: toast.body });
                if (toast.deckId !== undefined || toast.brokenAgents !== undefined) outside.current.set(n, toast);
            } catch { /* no notification surface here */ }
        }
    }, [dismissAlert]);
    return { alertToasts, setAlertToasts, dismissAlert, showAlert };
}
