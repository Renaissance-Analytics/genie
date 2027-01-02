import { skewSentence } from './host-version.js';

/**
 * CONNECTING TO A TYNN WORKSTATION, STEP BY STEP (the owner, 2026-10-28, on beta.50's window: "So is the actually
 * connecting UX [ugly]"). beta.50 titled the window with the raw `relay:<id>`, opened the tailnet host/PIN form under it,
 * and said a bare red "workstation not connected" when the machine was offline. A person should see the machine's NAME,
 * what is happening, and — offline — a plain sentence with Retry.
 *
 * The three steps are the three things that really happen, in order (genie-host's `deviceLink.openRelay`, then the host's
 * welcome): Tynn mints a grant (`tynn`), the relay connects this machine to that one (`relay`), and that machine's Genie
 * checks the grant and lets this window in (`host`).
 *
 * Genie 1 (v0.7.0-beta.342) connected first and showed one line in the popover — "…" on the button, then the error
 * (master.tsx HostsPanel `openWorkstation` :4998-5010, the button :5134); its window came up only once connected (workstation-open.ts:80-85).
 * Genie 2 opens the window at once, so the window says the steps Genie 1 kept to a "…".
 */
export type RelayStep = 'tynn' | 'relay' | 'host';
export type RelayConnect =
    /** `asking` (Tynn #731): at `host`, the machine's person is being asked to let this guest in. */
    | { readonly kind: 'working'; readonly step: RelayStep; readonly asking?: true; /** Nobody who could answer is connected to it now (a cloud workstation). */ readonly nobodyThere?: true }
    /**
     * `skew` (Tynn #651): the host runs a Genie older than this client needs: its build (`null`: it did not say) and this
     * client's, to update it to. Said in place of the reason, which is the host's protocol words.
     */
    | { readonly kind: 'failed'; readonly step: RelayStep; readonly reason: string; /** The person disconnected here. */ readonly left?: true; readonly offline?: boolean; /** The way in is gone for good (a share link cancelled or ended): trying again cannot help. */ readonly over?: boolean; /** What is missing is the sign-in of the Genie on THIS computer: set where that is known, never read from `reason` (Tynn #1654). */ readonly signIn?: true; readonly skew?: { readonly host: string | null; readonly client: string | null } }
    /** The host went away after it was up (an upgrade's restart, a quit): the window dials again by itself (Tynn #651). */
    | { readonly kind: 'reconnecting'; /** Known, as this window had it updated; a lost line alone does not say so (Tynn #1736). */ readonly restarts?: boolean }
    /** Tynn took the access back, and is asked once for a new one (Tynn #1587). */
    | { readonly kind: 'reconnecting'; readonly because: 'access'; readonly step: RelayStep }
    /** The connection ended for `reason`, which is no restart, and the window dials again by itself (Tynn #1587). */
    | { readonly kind: 'reconnecting'; readonly because: 'ended'; readonly reason: string; readonly step: RelayStep };
export interface RelayConnectView {
    readonly title: string;
    readonly steps: ReadonlyArray<{ readonly step: RelayStep; readonly label: string; readonly status: 'done' | 'working' | 'failed' | 'waiting' }>;
    readonly problem: string | null;
    /** What is happening that needs no click ("The connection to aion was lost. Connecting again…"); `null` otherwise. */
    readonly notice: string | null;
}

const ORDER: readonly RelayStep[] = ['tynn', 'relay', 'host'];

/** The machine's refusal of somebody it does not let in any more, in words for that person; `null` for any other reason. */
export function notLetIn(reason: string): string | null {
    // As a machine with an older Genie says it.
    if (/^this workstation admits a guest only through a share link/.test(reason)) return 'This machine does not let you in any more. Ask its owner for a share link.';
    return /^this workstation accepts only its owner/.test(reason) ? 'This machine lets you in only from your own machines in Tynn, and this is not one of them.' : null;
}

/**
 * What the person reads when Tynn ended their connection: the device it was made on was removed there, or any other clear no (Tynn #1587).
 * The other machine sends DEVICE_REMOVED as it stands here, and `connectEnded` knows it by the whole sentence (Tynn #1654). With other
 * words, a Genie of before the change still says why at either end, but its page has no Sign in button any more: only Retry.
 */
export const DEVICE_REMOVED = 'This device was removed in Tynn, so the connection ended. Sign in again to use it.';
export const NOT_ALLOWED = 'Tynn no longer allows this connection.';

/** Not dialled again as a restart is: said, with Retry. As the machine says it, and as Tynn does. */
export const overForGood = (reason: string): boolean => reason === NOT_ALLOWED || notLetIn(reason) !== null || /^This device was removed\b/.test(reason)
    // The Genie here has to be updated first (main/relay-e2e.ts, main/relay-host.ts).
    || /^The Genie on the machine you are connecting from is too old\b|^this grant is not bound to a key\b/.test(reason);

/** Whether the page offers the sign-in of the Genie on this computer (Tynn #1654). A reason may ask for one on the other machine. */
export const asksSignIn = (state: RelayConnect): boolean => state.kind === 'failed' && state.signIn === true && state.skew === undefined && state.offline !== true;

/** A connection the machine or the relay ended for `reason`. The device that was removed is this one: that whole sentence, and no other, is about the sign-in here. */
export const connectEnded = (reason: string): RelayConnect => ({ kind: 'failed', step: 'host', reason, ...(reason === DEVICE_REMOVED ? { signIn: true as const } : {}) });

/** The person pressed Disconnect in this window (Tynn #1737). */
export const YOU_LEFT: RelayConnect = { kind: 'failed', step: 'host', reason: 'You disconnected.', left: true };

/** Why a session ended that Tynn did not confirm in time, as the machine says it (main/relay-host.ts). */
export const TYNN_SILENT = 'Tynn did not answer for 2 minutes whether this access still holds, so the connection was ended. Connect again once Tynn answers.';
/** What a machine says that got no answer from Tynn about a grant (main/tynn-network.ts). */
export const GRANT_UNANSWERED = 'Tynn did not answer whether this access still holds. Try again in a moment.';

/** The ends that say no more than that the line is gone: a lost network, or a Genie that quit or restarts. Every other reason is said (Tynn #1587). */
export const LINE_LOST: ReadonlySet<string> = new Set(['The connection dropped.', 'the relay closed the connection', 'closed by the host']);
export const lineLost = (reason: string): boolean => LINE_LOST.has(reason);
/** While such a connection is made again. That the machine restarts is said only where it is known (Tynn #1736). */
export const lostSentence = (who: string, restarts: boolean): string => restarts ? `${who} is restarting, reconnecting…` : `The connection to ${who} was lost. Connecting again…`;

/** Whether a dial failed because Tynn did not answer: it is worth dialling again for as long as that lasts. */
export const noAnswer = (o: { readonly reason: string; readonly unanswered?: boolean }): boolean =>
    o.unanswered === true || o.reason === GRANT_UNANSWERED || o.reason === TYNN_SILENT || o.reason.startsWith('Tynn could not be reached');

/** What ended the connection to `who`, in words; the machine's own reason where there are no better ones. */
export function endedSentence(who: string, reason: string): string {
    if (reason === TYNN_SILENT) return `Tynn did not answer for 2 minutes, so the connection to ${who} ended.`;
    if (reason === GRANT_UNANSWERED) return `Tynn did not say whether you may still use ${who}, so the connection ended.`;
    if (reason === 'grant expired') return `Your access to ${who} ran out before it was renewed, so the connection ended.`;
    if (reason === 'grant revoked') return `Your access to ${who} was taken back, so the connection ended.`;
    if (reason === 'grant renewal refused: it changes what this session may reach') return `Your access to ${who} changed, so the connection ended.`;
    if (reason.startsWith('this connection carried as much as one connection may')) return `The connection to ${who} had carried as much as one connection may, so it ended.`;
    // Already a sentence for a person, without what it asks of them: this window connects again by itself.
    return /^[A-Z].*[.]$/.test(reason) ? reason.replace(/ Connect again[.]$/, '') : `The connection to ${who} ended: ${reason}.`;
}

/** What a window shows that dials again after such an end: why, over the steps of the dial it makes; while a person there is asked to let it in, that. */
export function endedView(reason: string, now: RelayConnect): RelayConnect {
    if (now.kind === 'working' && now.asking === true) return now;
    return { kind: 'reconnecting', because: 'ended', reason, step: 'step' in now ? now.step : 'tynn' };
}

/**
 * Why there is no connection after Tynn took the access back and was asked once for a new one: its no is that sentence, where it says
 * no more than no; without an answer nobody knows, and it is said that Tynn could not be reached.
 */
export function afterAccessChange(o: { readonly reason: string; readonly over?: boolean; readonly refused?: boolean; readonly unanswered?: boolean }): string {
    if (o.over === true || overForGood(o.reason)) return o.reason;
    if (o.refused === true) return NOT_ALLOWED;
    return o.unanswered === true ? `Tynn could not be reached (${o.reason.replace(/[.]$/, '')})` : o.reason;
}

/** Whether a window that says why it is not connected dials again when its person signs in to Tynn on this device (Tynn #1587). */
export const dialsOnSignIn = (w: { readonly failed: boolean; readonly connected: boolean; /** It dials by itself already. */ readonly dialling: boolean; readonly left: boolean; readonly takeOver: boolean }): boolean =>
    w.failed && !w.connected && !w.dialling && !w.left && !w.takeOver;

/** A machine with no name we know is "your workstation" — never its id. */
const shown = (name: string | null): string => (name && name.trim() !== '' ? name.trim() : 'your workstation');

/**
 * The relay's `no-host`: the machine is not connected to the relay. What it takes on that machine, in one sentence: Genie
 * running, signed in to Tynn, and Remote access on (it is off by default, and the relay link runs only while it is on —
 * main.ts `applyRelayHost`).
 */
export function offlineSentence(name: string | null): string {
    return `${shown(name)} is offline: it needs Genie running, signed in, and Remote access on.`;
}

/** The connect view while the host's person is asked to let this guest in (Tynn #731): only at the host step. */
export function withAsking(connect: RelayConnect, pairing: { readonly guest?: true; readonly nobodyThere?: true } | null | undefined): RelayConnect {
    if (connect.kind !== 'working' || connect.step !== 'host' || pairing?.guest !== true) return connect;
    return { ...connect, asking: true, ...(pairing.nobodyThere === true ? { nobodyThere: true as const } : {}) };
}

export function relayConnectView(name: string | null, state: RelayConnect): RelayConnectView {
    const who = shown(name);
    const labels: Record<RelayStep, string> = {
        tynn: 'Ask Tynn for a way in',
        relay: `Reach ${who}`,
        host: `Open ${who}’s Genie`,
    };
    if (state.kind === 'reconnecting' && 'because' in state) {
        return { ...relayConnectView(name, { kind: 'working', step: state.step }), notice: state.because === 'access' ? 'Your access changed, connecting again…' : `${endedSentence(who, state.reason)} Genie keeps trying.` };
    }
    if (state.kind === 'reconnecting') {
        return {
            title: `Connecting to ${who}`,
            steps: ORDER.map((step) => ({ step, label: labels[step], status: step === 'host' ? 'working' as const : 'done' as const })),
            problem: null,
            notice: lostSentence(who, state.restarts === true),
        };
    }
    // Nothing went wrong: no step is shown as failed.
    if (state.kind === 'failed' && state.left === true) return { title: `You disconnected from ${who}`, steps: [], problem: null, notice: null };
    const at = ORDER.indexOf(state.step);
    return {
        title: `Connecting to ${who}`,
        steps: ORDER.map((step, i) => ({
            step,
            label: labels[step],
            status: i < at ? 'done' : i > at ? 'waiting' : state.kind === 'failed' ? 'failed' : 'working',
        })),
        problem: state.kind !== 'failed' ? null : state.skew ? skewSentence(name, state.skew) : state.offline ? offlineSentence(name) : notLetIn(state.reason) ?? state.reason,
        notice: state.kind === 'working' && state.asking === true ? (state.nobodyThere === true ? `No owner of ${who} is connected now. Waiting for one to let you in…` : `Waiting for ${who} to let you in…`) : null,
    };
}
