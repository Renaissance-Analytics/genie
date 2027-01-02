import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { alertDelivery, alertSound } from '../../core/alerts.js';
import { asksToComeIn, guestAskNotice, type PairRequest } from '../../core/pair-confirm.js';
import { alertVolume } from '../../core/sound-volume.js';
import { playAlertSound } from '../alert-sound.js';
import { clientSoundValues } from '../client-sound-settings.js';

/**
 * SOMEBODY WAITS TO BE LET IN ON ANOTHER MACHINE (Tynn #1817): a cloud workstation, where nobody sits, asks in its owner's
 * connected window (PairPrompt). Here that is said as an approval is: its sound, and the system's own notice while this window
 * is not in front, so a minimized one is no reason to miss it. Pressed, it brings the window up, where the card is on every page.
 *
 * Each is said once, also when the connection was lost meanwhile, and its notice goes when they no longer wait, whoever answered
 * and wherever, or when this window does. Under Do not disturb nothing is said; when that ends, whoever still waits is. On this
 * machine's own list the notice is main's (main.ts watchRemote).
 */
export interface WaitsNoticeProps {
    readonly requests: readonly PairRequest[];
    /** This window shows another machine. */
    readonly elsewhere: boolean;
    readonly settings: Readonly<Record<string, boolean | string>> | null;
    /** They are not read yet. Ones that cannot be read hold nothing back, as for an approval (renderer/features.ts `cardsWait`). */
    readonly unread: boolean;
    /** The notice of this request was pressed: its card comes first. */
    readonly onPressed: (id: string) => void;
}

/** Kept by the window: a lost connection takes this from the page, and the same request is there again after it. `over`: nobody waits that long. */
const said = new Map<string, { /** Its notice is up. */ up: boolean; readonly id: string; readonly over: number }>();
const desk = () => window.genie?.remoteWindows;
const putAway = (one: { up: boolean; readonly id: string }): void => { if (one.up) desk()?.waitsNoticeOff?.(one.id); one.up = false; };
const putAllAway = (): void => { for (const one of said.values()) putAway(one); };
const keyOf = (r: PairRequest): string => `${r.host} ${r.id}`;

export function WaitsNotice({ requests, elsewhere, settings, unread, onPressed }: WaitsNoticeProps): null {
    const pressed = useRef(onPressed);
    pressed.current = onPressed;
    useEffect(() => {
        const waiting = elsewhere ? requests.filter(asksToComeIn) : [], now = Date.now();
        const still = new Set(waiting.map(keyOf));
        for (const [key, one] of said) if (!still.has(key)) { putAway(one); if (now > one.over) said.delete(key); }
        // What the machine's settings are is not read yet: nothing is said before it is known whether it may be.
        if (unread || settings?.do_not_disturb === true) return;
        const fresh = waiting.filter((r) => !said.has(keyOf(r)));
        if (fresh.length === 0) return;
        playAlertSound(alertSound('approval', settings ?? {}), alertVolume('approval', clientSoundValues()));
        for (const r of fresh) {
            const one = { up: false, id: r.id, over: now + 2 * (r.expiresAt - r.raisedAt) };
            said.set(keyOf(r), one);
            if (alertDelivery(document.hasFocus(), { osOnly: true }) !== 'os' || !desk()?.waitsNotice) continue;
            const { title, body } = guestAskNotice(r, now);
            desk()!.waitsNotice!(r.id, title, body);
            one.up = true;
        }
    }, [requests, elsewhere, settings, unread]);
    // Its card is there before the window is: nobody sees another name than the one they pressed.
    useEffect(() => desk()?.onWaitsPressed?.((id) => { flushSync(() => pressed.current(id)); void desk()?.toFront?.().catch(() => undefined); }), []);
    // This leaves the page. That the window goes, main sees by itself (main/waits-notices.ts).
    useEffect(() => putAllAway, []);
    return null;
}
