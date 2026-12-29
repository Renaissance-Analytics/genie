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
    return choice !== null && choice.repo === seen.repo && (choice.told === 'public' || seen.visibility !== 'public');
}

/**
 * The choice once the repo was seen private: what was agreed to while it was public is asked again if it turns public. Genie looks
 * only when it writes, so a repo that was private and public again with no write in between is not noticed (docs/decisions.md D10).
 */
export function choiceOnceSeen(choice: WriteChoice, seen: RepoSeen): WriteChoice {
    return seen.visibility === 'private' && choice.told === 'public' ? { ...choice, told: 'not_known' } : choice;
}

export const COMPLIANCE_DECK_PREFIX = 'genie:compliance:';
export const COMPLIANCE_IGNORE_OPTION = 'ignore';
export const COMPLIANCE_UNTRACK_OPTION = 'untrack';
export const COMPLIANCE_WRITE_OPTION = 'write';
export const COMPLIANCE_DROP_OPTION = 'drop';

export const WARNING = {
    public: 'This repo is public. A gap review committed here publishes its weak spots.',
    not_known: 'Genie cannot tell whether this repo is public. A gap review committed to a public repo publishes its weak spots.',
} as const;

/** What "Take out of git" takes out: the whole folder, as git is given it, from where Genie writes the `.gitignore` line. */
export interface TakenOut {
    readonly folder: string;
    /** Git has reports in it, and they go too. */
    readonly reports: boolean;
}

export interface Asked {
    readonly id: string;
    readonly workspaceId: string;
    readonly workspaceName: string;
    readonly told: 'public' | 'not_known';
    /** What waits, in words ("the answers about this workspace"). */
    readonly waiting: readonly string[];
    /** The line Genie would add to `.gitignore`, or null when a line there would not help. */
    readonly line: string | null;
    /** Git already has the files, and Genie can have it leave them out: what goes then. */
    readonly tracked: TakenOut | false;
    readonly at: number;
    /** Why an answer did not do it. */
    readonly failed: string | null;
    /** It was not done because more would go than was said: `tracked` says it now. */
    readonly more: boolean;
}

export function consentItem(a: Asked): DeckItem {
    return {
        id: a.id, source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: a.workspaceId,
        title: WARNING[a.told],
        why: [
            ...(a.failed === null ? [] : [a.failed]),
            `${a.workspaceName}: not saved yet: ${a.waiting.join(', ')}. It is lost if Genie stops before you answer.`,
            ...(a.told === 'not_known' ? ['Genie knows a repo is private when GitHub says so on your GitHub sign-in.'] : []),
            ...(a.line === null ? [] : [`Add to .gitignore: Genie adds ${a.line} and saves; git leaves it out.`]),
            ...(a.tracked ? [`Take out of git: Genie takes the whole ${a.tracked.folder} folder out of git${a.tracked.reports ? ', with the reports already in git' : ''}. Its files stay on this machine. After the next commit, pulling it deletes them from other people's copies. Earlier commits still have them.`] : []),
            ...(a.line === null && !a.tracked ? ['Git already has these files, or does not answer here, so a line in .gitignore would not keep them out.'] : []),
            'Write anyway: Genie saves it where git will commit it, and remembers that for this workspace.',
        ].join(' '),
        blocking: false, priority: 'high', at: a.at,
        answer: { kind: 'inline', options: [
            ...(a.line === null ? [] : [{ id: COMPLIANCE_IGNORE_OPTION, label: 'Add to .gitignore', tone: 'ok' as const }]),
            ...(a.tracked ? [{ id: COMPLIANCE_UNTRACK_OPTION, label: 'Take out of git', tone: 'ok' as const }] : []),
            { id: COMPLIANCE_WRITE_OPTION, label: 'Write anyway', tone: 'bad' as const },
            { id: COMPLIANCE_DROP_OPTION, label: 'Don’t save', tone: 'neutral' as const },
        ] },
        forwardedFrom: null,
        ...(a.tracked ? { takesOut: a.tracked.folder } : {}),
        ...(a.tracked && a.more ? { asksAnew: COMPLIANCE_UNTRACK_OPTION } : {}),
    };
}
