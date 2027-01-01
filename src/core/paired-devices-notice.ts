import type { ApprovalOption } from './approval.js';
import type { DeckItem } from './deck.js';

/**
 * THE LIST OF PAIRED DEVICES WAS DAMAGED, OR CANNOT BE READ NOW (Tynn #1733; main/remote-devices.ts). Pure. A damaged one was kept aside,
 * so the devices are paired again: said until the person closes it. One that cannot be read is left alone: said while that is so.
 */
export const DEVICES_LOST_DECK_ID = 'paired-devices-lost';
/** Opens the page where a device is paired, in the window that is pressed; the notice stays until it is dismissed. */
export const DEVICES_OPEN_OPTION = 'open-remote';
export const REMOTE_ACCESS_ROUTE = 'genie://settings/remote';
export const DEVICES_UNREAD_DECK_ID = 'paired-devices-unread';

export interface DevicesLost {
    readonly at: string;
    /** The damaged list's name, beside the new one; never shown. */
    readonly kept: string;
}

export interface DevicesUnread {
    /** For the person, after "the list": no file name, no program's own words. */
    readonly why: string;
    readonly since: number;
}

export const devicesUnreadWords = (host: string, why: string): string => `The list of devices paired with ${host} ${why}.`;

/** To the device itself. Never "not paired": a device forgets its pairing at that word, and this one still has it. */
export const devicesUnreadToDevice = (host: string, why: string): string => `${host} cannot read its list of paired devices now: it ${why}. Try again in a while; this device need not be paired again.`;

function notice(id: string, title: string, at: number, options: readonly ApprovalOption[], why: string): DeckItem {
    return {
        id,
        source: 'genie',
        notice: 'action',
        agentId: null,
        agentName: null,
        workspaceId: null,
        title,
        blocking: false,
        priority: 'high',
        at,
        answer: { kind: 'inline', options },
        forwardedFrom: null,
        why,
    };
}

export const devicesLostDeckItem = (lost: DevicesLost, host: string): DeckItem => notice(DEVICES_LOST_DECK_ID, 'Pair your phones again', Date.parse(lost.at), [{ id: DEVICES_OPEN_OPTION, label: 'Open Remote access', tone: 'ok' }, { id: 'dismiss', label: 'Dismiss', tone: 'neutral' }],
    `The list of phones and other devices paired with ${host} was damaged. Each one can connect again once you pair it, in Settings > Remote access.\nThe old list is kept.`);

export const devicesUnreadDeckItem = (unread: DevicesUnread, host: string): DeckItem => notice(DEVICES_UNREAD_DECK_ID, 'Your phones cannot connect', unread.since, [{ id: 'again', label: 'Try again', tone: 'ok' }],
    `${devicesUnreadWords(host, unread.why)}\nUntil that is put right, no paired device can connect. The list is still there, and nothing in it is changed.`);
