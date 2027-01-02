import { ATTACH_DECK_PREFIX } from './attach-report.js';
import { approvalGroupId } from './deck-resolve.js';
import { hasFullControl, type ControlHolder } from './full-control.js';
import { withoutTynnFeedback, type IssueWatchPanelView } from './issue-watch.js';
import { capabilityOf, type RemoteMethod } from './remote-protocol.js';
import { TYNN_APPROVAL_DECK_PREFIX } from './tynn-approvals.js';

/**
 * WHO MAY USE THE TYNN OF THIS COMPUTER (Tynn #1832). The computer is signed in to Tynn as its owner, so what it reads and
 * changes there is the owner's own. The owner has it from another of their computers as well: to act with Control, to look
 * without. This is the one place that answers it: for the Tynn tab and what follows it live, the owner's projects and adding a
 * workspace from one, what agents asked Tynn for (its cards, their answers and their rows in the activity), and everything
 * else a person presses that changes something there or makes a key in its owner's name.
 */
export type TynnUse = 'act' | 'look' | 'none';

/** Somebody the whole computer is shared with, with full control of it: all of it or none. To look alone is no answer here, because a window of theirs would then offer what the host refuses. */
const SHARED_WITH_FULL_CONTROL: 'act' | 'none' = 'none';

export function tynnUse(who: ControlHolder): TynnUse {
    if (who.isOwner) return hasFullControl(who) ? 'act' : 'look';
    return hasFullControl(who) ? SHARED_WITH_FULL_CONTROL : 'none';
}

export const OWNERS_TYNN_METHODS: readonly RemoteMethod[] = [
    'workspaces.tynnBoard', 'workspaces.tynnBoardAction', 'workspaces.tynnBoardChanges', 'workspaces.tynnPage', 'workspaces.tynnPageAction',
    'workspaces.tynnIssues', 'workspaces.tynnIssueAction', 'workspaces.tynnIssueChanges',
    'workspaces.tynnProjects', 'workspaces.tynnOwnerOptions', 'workspaces.createTynnProject', 'workspaces.previewAddFromTynn', 'workspaces.confirmAddFromTynn',
    // A new key for an agent, made as the owner; an agent archived there brought back for everyone; one that waits to be archived there, which only its owner asked for.
    'agents.renewTynnKey', 'workspaces.restoreAgent', 'workspaces.settleLeaving',
];

/** What the Deck has that is done in Tynn as its owner: what an agent asked it for, its agents' new keys, this computer's sign-in and place there, and the signature under its owner's finished work. */
const TYNN_CARDS: readonly string[] = [TYNN_APPROVAL_DECK_PREFIX, `${ATTACH_DECK_PREFIX}agent-keys`, `${ATTACH_DECK_PREFIX}tynn`, `${ATTACH_DECK_PREFIX}workstation`, approvalGroupId('pod.sign')];
export const isTynnCard = (id: unknown): boolean => typeof id === 'string' && TYNN_CARDS.some((c) => id.startsWith(c));

/** An answer to one of those cards. */
export function isTynnCardAction(args: readonly unknown[]): boolean {
    const action = args[0] as { kind?: unknown; item?: { id?: unknown } | null } | null | undefined;
    return typeof action?.kind === 'string' && action.kind.startsWith('deck.') && isTynnCard(action.item?.id);
}

/** Which repositories Tynn watches, that Tynn reads them again, and who this computer is signed in to Tynn as. */
const TYNN_ACTIONS: readonly unknown[] = ['issueWatch.setRepo', 'issueWatch.refresh', 'integrations.tynnSignIn', 'integrations.tynnCode', 'integrations.tynnSignOut'];

/** A project of the owner's in what a call is given: whatever the call is, it is linked to it, and told to Tynn as the owner. */
const namesTynnProject = (arg: unknown): boolean => {
    const id = (arg as { tynnProjectId?: unknown } | null | undefined)?.tynnProjectId;
    return id !== undefined && id !== null && id !== '';
};

/** Whether this call reads or changes the owner's Tynn. Some do only for what they are asked with. */
function asksOwnersTynn(method: RemoteMethod, args: readonly unknown[]): boolean {
    if (args.some(namesTynnProject)) return true;
    switch (method) {
        // A new workspace that is linked to a Tynn project writes the link there; the project is its fourth argument.
        case 'workspaces.create': return typeof args[3] === 'string' && args[3] !== '';
        // Yes or no to what came from elsewhere is about this computer alone; the rest chooses between it and Tynn.
        case 'agents.settleTynnSync': return args[1] !== 'allow' && args[1] !== 'keep';
        case 'features.act': return isTynnCardAction(args) || TYNN_ACTIONS.includes((args[0] as { kind?: unknown } | null | undefined)?.kind);
        default: return OWNERS_TYNN_METHODS.includes(method);
    }
}

/** Whether this call may be made, as far as the owner's Tynn goes; any other call may. */
export function mayUseOwnersTynn(who: ControlHolder, method: RemoteMethod, args: readonly unknown[]): boolean {
    if (!asksOwnersTynn(method, args)) return true;
    const use = tynnUse(who);
    return use === 'act' || (use === 'look' && capabilityOf(method) === 'read');
}

/** The Deck of a snapshot without those cards and notices. */
export function withoutTynnCards(snapshot: unknown): unknown {
    const items = (snapshot as { deckItems?: unknown } | null)?.deckItems;
    return Array.isArray(items) ? { ...(snapshot as object), deckItems: items.filter((i: { id?: unknown } | null) => !isTynnCard(i?.id)) } : snapshot;
}

/** The host's features without what is its owner's in Tynn: that this computer is signed in stays, not who; its GitHub stays, not the feedback people left in Tynn. */
export function withoutOwnersTynn(features: unknown): unknown {
    if (typeof features !== 'object' || features === null) return features;
    const { integrations, issueWatch } = features as { integrations?: { tynn?: object } | null; issueWatch?: Readonly<Record<string, IssueWatchPanelView>> | null };
    return {
        ...features,
        ...(integrations?.tynn ? { integrations: { ...integrations, tynn: { ...integrations.tynn, user: null } } } : {}),
        ...(issueWatch ? { issueWatch: Object.fromEntries(Object.entries(issueWatch).map(([id, view]) => [id, withoutTynnFeedback(view)])) } : {}),
    };
}

/** Refused, in words a person reads. */
export const ownersTynnOnly = (host: string): string => `Tynn on ${host} is signed in as its owner, so only its owner can use it`;
