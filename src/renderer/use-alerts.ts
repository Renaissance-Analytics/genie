import { useCallback, useEffect, useRef, useState } from 'react';
import { slugsFor } from '../core/address.js';
import { alertsBetween, finishAlerts, type Alert, type AlertSnapshot } from '../core/alert-diff.js';
import { alertDelivery, alertSound, toastFor } from '../core/alerts.js';
import { alertVolume } from '../core/sound-volume.js';
import { withAlert } from './alert-list.js';
import { playAlertSound } from './alert-sound.js';
import type { GenieBridge, GenieSnapshot } from './bridge.js';
import { clientSoundValues } from './client-sound-settings.js';
import type { AlertToast } from './components/AlertToasts.js';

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
 */
export function useAlerts(snapshot: GenieSnapshot, settings: Readonly<Record<string, boolean | string>> | null, show: (toast: AlertShown) => void, activityLog: ActivityProbe): void {
    const prev = useRef<AlertSnapshot | null>(null);
    // The last handoff time seen per agent (Tynn #658): a finish alerts once, however its row comes and goes.
    const handoffsSeen = useRef<ReadonlyMap<string, number | null>>(new Map());
    // ONE ALERT RAISED: its sound and its toast. Its Activity row is genie-host's (Tynn #1139): the host sees the same
    // snapshots and keeps the row, with its context, the moment it happens, for every window alike.
    const raise = useRef((_alert: Alert): void => {});
    raise.current = (alert: Alert): void => {
        // The chosen sound — a wav or the Default chime — through the one player Preview uses too.
        playAlertSound(alertSound(alert.kind, settings ?? {}), alertVolume(alert.kind, clientSoundValues()));
        // The agent's workspace colour beside its address (genie#1300).
        const color = snapshot.workspaces?.find((w) => w.id === alert.workspace)?.color;
        // A notice of Genie's own that needs the person is its own toast already (Tynn #1068): in front, only its sound.
        show({ ...toastFor(alert, slugsFor(snapshot.workspaces ?? [])), ...(color ? { color } : {}), ...(alert.kind === 'genieneeds' ? { osOnly: true } : {}) });
    };
    useEffect(() => {
        const next: AlertSnapshot = { deckItems: snapshot.deckItems, agents: snapshot.agents.map((a) => ({ id: a.id, name: a.name, workspaceId: a.workspaceId, state: a.state, reason: a.reason, handoff: a.handoff ?? null })) };
        // A finish is read from the rows against the ref, so it does not wait on the Deck having been read.
        const finishes = finishAlerts(handoffsSeen.current, next.agents);
        handoffsSeen.current = finishes.seen;
        const deck = snapshot.deckItems !== null ? alertsBetween(prev.current, next) : [];
        for (const alert of [...deck, ...finishes.alerts]) raise.current(alert);
        if (snapshot.deckItems !== null) prev.current = next;
    }, [snapshot, settings]);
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

/** What an alert says, and how. `deckId`: the waiting item it is about, by its id. */
export interface AlertShown { title: string; body: string; color?: string; action?: AlertToast['action']; about?: string; osOnly?: boolean; deckId?: string }

/**
 * AN ALERT'S TOAST (genie#1211): Genie in front → its own, bottom-left, clear of the chat; behind → the OS notification.
 */
export function useAlertToasts(deckItems: GenieSnapshot['deckItems']) {
    const [alertToasts, setAlertToasts] = useState<readonly AlertToast[]>([]);
    const dismissAlert = useCallback((id: string) => setAlertToasts((prev) => prev.filter((t) => t.id !== id)), []);
    const showAlert = useCallback((toast: AlertShown) => {
        // `osOnly` (Tynn #1068): what the alert is about already has its own toast here (a notice), so only the OS notification.
        const { osOnly, ...shown } = toast;
        const delivery = alertDelivery(typeof document !== 'undefined' && document.hasFocus(), { osOnly: osOnly === true });
        if (delivery === 'none') return;
        if (delivery === 'in-app') {
            const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            setAlertToasts((prev) => withAlert(prev, { id, ...shown }));
            setTimeout(() => dismissAlert(id), shown.action ? ALERT_ACTION_TOAST_MS : ALERT_TOAST_MS);
        } else if (typeof Notification !== 'undefined' && Notification.permission !== 'denied') {
            try { new Notification(toast.title, { body: toast.body }); } catch { /* no notification surface here */ }
        }
    }, [dismissAlert]);
    return { alertToasts, setAlertToasts, dismissAlert, showAlert };
}
