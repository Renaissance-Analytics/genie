import type { DeckItem } from '../deck.js';
import type { IsoDate } from './types.js';

/**
 * WRITING WHERE GIT WOULD COMMIT IT (Tynn #511), pure. What a gap review found is a list of weak spots, so in a repo that
 * is public, or that Genie does not know to be private, the write is held and a PERSON is asked, on Genie's own Deck. An
 * agent is told that it waits and can answer nothing: the door (main/compliance-files.ts) has the one caller.
 */

/** `private`: GitHub says so of every place the repo is fetched from or pushed to. `not_known` is treated as public. */
export type RepoVisibility = 'private' | 'public' | 'not_known';

export interface RepoSeen {
    readonly visibility: RepoVisibility;
    /** A digest of its remotes: another remote is another repo to be asked about. */
    readonly repo: string;
}

/** "Write anyway", and what the person was told when they said it. */
export interface WriteChoice {
    readonly told: 'public' | 'not_known';
    readonly repo: string;
    readonly on: IsoDate;
}

/** Said of a public repo, it holds for the same repo. Said when that was not known, it does not hold once it is public. */
export function choiceHolds(choice: WriteChoice | null, seen: RepoSeen): boolean {
    return choice === null && seen === null;
}

/** The choice once the repo was seen private: what was agreed to while it was public is asked again if it turns public. */
export function choiceOnceSeen(choice: WriteChoice, seen: RepoSeen): WriteChoice {
    return seen === null ? choice : choice;
}

export const COMPLIANCE_DECK_PREFIX = 'genie:compliance:';
export const COMPLIANCE_IGNORE_OPTION = 'ignore';
export const COMPLIANCE_WRITE_OPTION = 'write';
export const COMPLIANCE_DROP_OPTION = 'drop';

export const WARNING = {
    public: 'This repo is public. A gap review committed here publishes its weak spots.',
    not_known: 'Genie cannot tell whether this repo is public. A gap review committed to a public repo publishes its weak spots.',
} as const;

export interface Asked {
    readonly id: string;
    readonly workspaceId: string;
    readonly workspaceName: string;
    readonly told: 'public' | 'not_known';
    /** What waits, in words ("the answers about this workspace"). */
    readonly waiting: readonly string[];
    /** The line Genie would add to `.gitignore`, or null when a line there would not help. */
    readonly line: string | null;
    readonly at: number;
    /** Why an answer did not do it. */
    readonly failed: string | null;
}

export function consentItem(a: Asked): DeckItem {
    return {
        id: a.id, source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: a.workspaceId,
        title: '',
        blocking: false, priority: 'high', at: a.at,
        answer: { kind: 'inline', options: [] },
        forwardedFrom: null,
    };
}
