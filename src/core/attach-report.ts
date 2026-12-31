import type { DeckItem, DeckLine } from './deck.js';
import { renewable, revokesUnused, type TynnKeyState } from './tynn-key-state.js';

/**
 * WHAT A HOST COULD NOT RESTORE (the host split, P7.3; Tynn #419).
 *
 * A workstation's machine is disposable: the host starts on its data root on a rebuilt machine, makes every machine file
 * again, and SAYS what it could not bring back. Secrets live in the OS keychain and do not survive a rebuilt desktop, so
 * each one the root still points at and the keychain no longer holds is an item with what to do about it — never a
 * silent "signed out". What Genie installed outside the root (its certificate's trust, the hosts file, the PATH, the
 * firewall rule) and what never was in the root (the databases' own data, in Docker's volumes) is named once.
 *
 * Pure: the facts in, the items out. main/attach-host.ts gathers the facts (presence only: no secret is read into them)
 * and carries out the actions.
 */

/** How this start found the root (main/data-root.ts `attachDataRoot`). */
export type AttachKind =
    /** No manifest that names a machine: a new root, or one an older Genie wrote. Nothing to say. */
    | 'first'
    /** The machine that wrote the manifest. */
    | 'same'
    /** The state is here and the machine files are not: the root was put back on a rebuilt machine. */
    | 'machine-files-gone'
    /** The manifest names another machine: the whole root was moved, machine files and all. */
    | 'another-machine';

export const ATTACH_DECK_PREFIX = 'genie:attach:';

/** What the person can do from the item itself. */
export type AttachAction = 'tynn-sign-in' | 'github-sign-in' | 'agent-keys' | 'workstation-register';

/** An agent here that needs a new Tynn key: Tynn takes its key no longer (`why`), or the keychain has lost it (`why` null). */
export interface AgentKeyNeed { readonly agentId: string; readonly name: string; readonly why: TynnKeyState | null }

/**
 * Does this agent need a new key (Tynn #1616)? Not one that Tynn has put away or that this account may not change: a press
 * could do nothing for it. `lost`: its key is not in the keychain.
 */
export const needsNewKey = (state: TynnKeyState | null, lost: boolean): boolean =>
    state !== null && renewable(state) ? true : lost && state !== 'suspended' && state !== 'archived' && state !== 'not-allowed';

export interface AttachFacts {
    readonly attach: AttachKind;
    /** Whether the keychain answers. When it does not, nothing below is judged missing: "we could not look" is not "it is gone". */
    readonly keychainAnswers: boolean;
    /** Tynn: an account is on record in the root; `held` = its credential is in the keychain. */
    readonly tynn: { readonly onRecord: boolean; readonly held: boolean; readonly signedIn: boolean };
    readonly github: { readonly login: string | null; readonly held: boolean };
    /**
     * The agents that need a new Tynn key, for whichever reason, each once; those the last press could not make one for, with
     * why not; and how far a press is that is at it.
     */
    readonly agentKeys: { readonly needs: readonly AgentKeyNeed[]; readonly refused?: readonly { readonly agentId: string; readonly name: string; readonly reason: string }[] | undefined; readonly making?: { readonly done: number; readonly of: number } | undefined };
    /** This machine as a workstation: the id on record, and whether its key is held. */
    readonly workstation: { readonly recordedId: string | null; readonly held: boolean };
    /** The machines this one was paired with, and whether each one's token is held. */
    readonly devices: ReadonlyArray<{ readonly url: string; readonly held: boolean }>;
    /** Made again by the host on this start. */
    readonly remade: { readonly mailInboxes: number; readonly proofKey: boolean };
    /** What the root says this machine ran: the sites served and the service engines (their data is Docker's). */
    readonly sites: number;
    readonly engines: number;
    /** Where Tynn lists the account's workstations. */
    readonly tynnWorkstationsUrl: string;
    /** Machine folders the attach could not move away, in words. */
    readonly notRemoved: readonly string[];
}

export interface AttachItem {
    /** `genie:attach:<key>`. */
    readonly id: string;
    readonly title: string;
    readonly detail: string;
    readonly action: { readonly id: AttachAction; readonly label: string } | null;
    /**
     * STANDING: it is so for as long as the thing is missing, and goes by itself when it is back. Not standing: said once
     * for this attach, until the person puts it away.
     */
    readonly standing: boolean;
    /** It stays until it is done: no Dismiss, and none kept from before hides it (Tynn #1616). */
    readonly stays?: true | undefined;
    /** Its text is read with its title, never behind Show all. */
    readonly open?: true | undefined;
    /** One line for each thing it names. */
    readonly lines?: readonly DeckLine[] | undefined;
    /** Its action takes a while: how far it is, once it is at it. */
    readonly progress?: { readonly words?: string | undefined } | undefined;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const rebuilt = (kind: AttachKind): boolean => kind === 'machine-files-gone' || kind === 'another-machine';

export const ATTACH_WORDS = {
    signInFirst: 'Sign in to Tynn first: Settings → Integrations.',
    /** What the press does beside the keys (host-tynn-recovery.ts): said before it. */
    restarts: 'An agent that is running then restarts as soon as it is idle, which ends what it still runs in the background.',
    /** Only the button that says so revokes a key, and that is the one on the agent's page (Tynn #1289). */
    unusedKey: 'Tynn has an unused key for this agent. Whether to revoke it is asked on the agent’s own page.',
    /** The same record, re-keyed (Tynn found this machine by its machine id). */
    workstationSame: 'This machine is registered again as the same workstation. Its permission to drive your other machines is removed until you approve it again in Tynn (it asks for your 2FA code).',
    /** A new record. */
    workstationNew: 'Tynn does not recognise this machine, so it is registered as a new workstation: its share links and paired devices must be made again, and the old entry stays in Tynn’s list until you delete it there.',
} as const;

/** So many names are said; the others are counted. */
const NAMED = 6;
const named = (names: readonly string[]): string => (names.length <= NAMED + 1 ? names.join(', ') : `${names.slice(0, NAMED).join(', ')} and ${names.length - NAMED} more`);

/**
 * ONE LINE FOR ALL THE AGENTS THAT NEED A NEW TYNN KEY, AND ONE PRESS (Tynn #1616). It stays until each of them has one. Genie
 * makes none by itself. An agent the press could not help is named with the reason; what is left when no press can help any
 * more only tells, and is put away.
 */
function agentKeysItem(facts: AttachFacts): AttachItem | null {
    const { needs, refused = [], making } = facts.agentKeys;
    const id = `${ATTACH_DECK_PREFIX}agent-keys`;
    const lines: DeckLine[] = [
        ...refused.filter((r) => !needs.some((n) => n.agentId === r.agentId && n.why !== null && revokesUnused(n.why))).map((r) => ({ label: r.name, text: r.reason })),
        ...needs.filter((n) => n.why !== null && revokesUnused(n.why)).map((n) => ({ label: n.name, text: ATTACH_WORDS.unusedKey })),
    ];
    const said = lines.length > 0 ? { lines } : {};
    if (needs.length === 0 && making === undefined) {
        return refused.length === 0 ? null : { id, title: `${plural(refused.length, 'agent', 'agents')} got no new Tynn key`, detail: 'Without one an agent has no Tynn tools.', action: null, standing: true, open: true, ...said };
    }
    const lost = needs.filter((n) => n.why === null), dead = needs.filter((n) => n.why !== null);
    // Signed out, or with only those left that their own page asks about, this button could do nothing.
    const can = making !== undefined || (facts.tynn.signedIn && needs.some((n) => n.why === null || !revokesUnused(n.why)));
    const why = [
        ...(dead.length > 0 ? [`${dead.length === 1 ? 'Its key on this computer no longer works' : 'Their keys on this computer no longer work'}: ${named(dead.map((n) => n.name))}.`] : []),
        ...(lost.length > 0 ? [`${lost.length === 1 ? 'Its key is' : 'Their keys are'} not in this computer’s keychain: ${named(lost.map((n) => n.name))}. ${lost.length === 1 ? 'The lost key stays' : 'The lost keys stay'} listed in Tynn until you revoke ${lost.length === 1 ? 'it' : 'them'} there.`] : []),
        `${needs.length === 1 ? 'This agent has' : 'These agents have'} no Tynn tools until a new key is made.`,
        ...(can ? [ATTACH_WORDS.restarts] : []),
        ...(facts.tynn.signedIn ? [] : [ATTACH_WORDS.signInFirst]),
    ].join(' ');
    return {
        id, title: needs.length === 0 ? 'Making new Tynn keys' : `${plural(needs.length, 'agent needs', 'agents need')} a new Tynn key`, detail: needs.length === 0 ? 'Each agent has its Tynn tools again from its next session.' : why,
        action: can ? { id: 'agent-keys', label: 'Make new keys' } : null, standing: true, stays: true, open: true, ...said,
        ...(can ? { progress: making === undefined ? {} : { words: `Making new keys… ${making.done} of ${making.of}` } } : {}),
    };
}

/** The items, in the order a person would act on them: Tynn first, since two others wait on it. */
export function attachItems(facts: AttachFacts): AttachItem[] {
    const items: AttachItem[] = [];
    const item = (key: string, title: string, detail: string, action: AttachItem['action'], standing: boolean): void => { items.push({ id: `${ATTACH_DECK_PREFIX}${key}`, title, detail, action, standing }); };
    const where = facts.attach === 'another-machine' ? 'This Genie’s data was moved here from another machine.' : 'This Genie’s data was put back on a rebuilt machine.';

    if (facts.keychainAnswers) {
        if (facts.tynn.onRecord && !facts.tynn.held) {
            item('tynn', 'Sign in to Tynn again',
                'Your Tynn sign-in is not in this computer’s keychain. Until you sign in again, agents have no Tynn tools and this machine is not reachable through Tynn. Open Tynn, then paste the code in Settings → Integrations.',
                { id: 'tynn-sign-in', label: 'Open Tynn in your browser' }, true);
        }
        if (facts.github.login !== null && !facts.github.held) {
            item('github', 'Sign in to GitHub again',
                `The GitHub sign-in for ${facts.github.login} is not in this computer’s keychain. Until you sign in again, Genie cannot push, pull private repositories or read issues. The code to type is shown in Settings → Integrations.`,
                { id: 'github-sign-in', label: 'Sign in to GitHub' }, true);
        }
        const keys = agentKeysItem(facts);
        if (keys !== null) items.push(keys);
        if (facts.workstation.recordedId !== null && !facts.workstation.held) {
            item('workstation', 'Register this machine with Tynn again',
                `This machine is workstation ${facts.workstation.recordedId}, and its key is not in this computer’s keychain, so it cannot prove itself to Tynn: your other machines and share links cannot reach it. ${facts.tynn.signedIn ? '' : `${ATTACH_WORDS.signInFirst} `}`
                + `Registering it again makes a new key. This machine’s permission to drive your other machines is removed until you approve it again in Tynn (it asks for your 2FA code). If Tynn does not recognise this machine it is registered as a new workstation: its share links and paired devices must be made again, and the old entry stays in Tynn’s list until you delete it there: ${facts.tynnWorkstationsUrl}`,
                { id: 'workstation-register', label: 'Register this machine again' }, true);
        }
        const unpaired = facts.devices.filter((d) => !d.held);
        if (unpaired.length > 0) {
            item('devices', `Pair again with ${plural(unpaired.length, 'machine', 'machines')}`,
                `The pairing with ${unpaired.map((d) => d.url).join(', ')} is not in this computer’s keychain. Connect to ${unpaired.length === 1 ? 'it' : 'each'} again and type the PIN that machine shows.`,
                null, true);
        }
    }

    if (rebuilt(facts.attach)) {
        const remade = [
            ...(facts.remade.mailInboxes > 0 ? [`the password of ${plural(facts.remade.mailInboxes, 'mail inbox', 'mail inboxes')} (the sites that send mail are given the new one)`] : []),
            ...(facts.remade.proofKey ? ['a new key that signs proof-of-done notes (the keychain held none; notes signed with an older key still verify against that key in Tynn)'] : []),
        ];
        if (remade.length > 0) item('remade', 'Genie made some keys again', `${where} These were not in this computer’s keychain and Genie made new ones: ${remade.join('; ')}. Nothing to do.`, null, false);
        if (facts.sites > 0 || facts.engines > 0) {
            item('machine', 'Set this machine up again for your sites',
                `${where} What Genie installs on a machine is not in its data: trusting Genie’s certificate, the hosts file entries for your .gen names, the PATH and the firewall rule. Genie asks for each as it is needed, and Hosting → Check and repair does them now.`
                + (facts.engines > 0 ? ` NOT restored: the data inside ${plural(facts.engines, 'service engine', 'service engines')} (databases, files, mail). It lives in Docker’s volumes, which never were in Genie’s data; the engines start empty with the same names and passwords.` : ''),
                null, false);
        }
        if (facts.notRemoved.length > 0) {
            item('not-removed', 'Some of the other machine’s files could not be put away', `${where} Genie makes its machine files again on every start; these could not be moved out of the way first: ${facts.notRemoved.join('; ')}.`, null, false);
        }
    }
    return items;
}

/** The Deck's item for one of them: its action when it has one, and Dismiss unless it stays until it is done. */
export function attachDeckItem(item: AttachItem, at: number): DeckItem {
    return {
        id: item.id,
        source: 'genie',
        // Standing (missing until it is fixed) or with a step to take: his to act on; said once with nothing to do: told.
        notice: item.standing || item.action ? 'action' : 'info',
        agentId: null,
        agentName: null,
        workspaceId: null,
        title: item.title,
        blocking: false,
        priority: 'normal',
        at,
        answer: { kind: 'inline', options: [...(item.action ? [{ id: item.action.id, label: item.action.label, tone: 'ok' as const }] : []), ...(item.stays ? [] : [{ id: 'dismiss', label: 'Dismiss', tone: 'neutral' as const }])] },
        forwardedFrom: null,
        ...(item.open ? { why: item.detail } : { detail: item.detail }),
        ...(item.lines ? { lines: item.lines } : {}),
        ...(item.action && item.progress ? { press: { option: item.action.id, ...item.progress } } : {}),
    };
}

const ACTIONS: readonly AttachAction[] = ['tynn-sign-in', 'github-sign-in', 'agent-keys', 'workstation-register'];

/** What an answer to an attach item asks for: its action, or putting it away. `null` = neither. */
export function attachAnswer(optionId: string): { readonly kind: 'act'; readonly action: AttachAction } | { readonly kind: 'dismiss' } | null {
    if (optionId === 'dismiss') return { kind: 'dismiss' };
    const action = ACTIONS.find((a) => a === optionId);
    return action ? { kind: 'act', action } : null;
}
