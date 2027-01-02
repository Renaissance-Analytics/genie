import type { GitConfigEntry } from './workspace-trust.js';

/** What Genie does not do in a workspace until the person trusts it: look for changes inside the repositories in it, push to a remote that is a folder or pull from it (`push`), run the checks of a repository (`checks`: said where the commit is made, not at the top),
 *  push the notes of finished work, make a new workspace's first commit. */
export type Withheld = 'inside' | 'push' | 'checks' | 'notes' | 'first-commit';
/** What the yes lets git run in one repository of the workspace: hooks that are there, and settings that can start something. `unread`: its settings could not be read. */
export interface GitRunsAt { readonly folder: string; readonly hooks: readonly string[]; readonly settings: readonly GitConfigEntry[]; readonly unread?: true }

/** Said by every push that was held back, to a person and to an agent. */
export const PUSH_WAITS = 'Genie does not push to a folder on this computer or network in a workspace you have not trusted. Trust this workspace, then push again.';
/** The same for what comes from a folder: an older git runs what the settings of that folder name (measured with 2.34). */
export const PULL_WAITS = 'Genie does not pull from a folder on this computer or network in a workspace you have not trusted. Trust this workspace, then pull again.';
export const FETCH_WAITS = 'Genie does not fetch from a folder on this computer or network in a workspace you have not trusted. Trust this workspace, then try again.';
export const isFolderWait = (said: string): boolean => said === PUSH_WAITS || said === PULL_WAITS || said === FETCH_WAITS;
/** Said by the line at the top of the workspace. */
export const PUSH_LEFT = 'Genie does not push to or pull from a folder on this computer or network until you trust this workspace.';
export const LEAVES_OUT = 'Genie does not look for changes inside the repositories in this workspace until you trust it.';
const BOTH = 'Genie does not look for changes inside the repositories in this workspace, or push to or pull from a folder on this computer or network, until you trust it.';

export const NOTES_WAIT = 'Notes of finished work are not pushed yet: this repository has checks (git hooks) that run when you push. Genie pushes them by itself once you trust this workspace.';
/** Nothing is done by itself after the yes: everything is staged, and the person commits it. */
export const FIRST_COMMIT_WAITS = 'The first commit is not made yet: this workspace has checks (git hooks) that run when you commit. Trust this workspace, then commit and push.';

/** What waits in the workspace, in words; `null`: nothing that is said at the top. */
export function withheldWords(what: readonly Withheld[]): string | null {
    const before = what.includes('push') ? (what.includes('inside') ? BOTH : PUSH_LEFT) : what.includes('inside') ? LEAVES_OUT : null;
    const all = [before, what.includes('first-commit') ? FIRST_COMMIT_WAITS : null, what.includes('notes') ? NOTES_WAIT : null].filter((s) => s !== null);
    return all.length === 0 ? null : all.join(' ');
}

/** What a person does that can bring a repository's checks with it. */
export type Checked = 'commit' | 'push' | 'pull' | 'fetch' | 'branch' | 'tag' | 'notes';
const DOES: Readonly<Record<Checked, string>> = { commit: 'commit', push: 'push', pull: 'pull', fetch: 'fetch', branch: 'make a branch', tag: 'tag a release', notes: 'write notes' };
const CHECKS_RUN = 'This repository has checks (git hooks) that run when you ';

const anyOf = (all: readonly string[]): string => (all.length > 1 ? `${all.slice(0, -1).join(', ')} or ${all.at(-1) ?? ''}` : all[0] ?? '');

const AGAIN: Readonly<Partial<Record<Checked, string>>> = { commit: 'commit again', push: 'push again', pull: 'pull again' };
/** Said by each press that was held back: what was pressed is pressed again. The notes nobody presses for. */
export const checksWait = (at: Checked): string => `${CHECKS_RUN}${DOES[at]}. ${at === 'notes' ? 'Genie writes them by itself once you trust this workspace.' : `Trust this workspace, then ${AGAIN[at] ?? 'press again'}.`}`;
/** Said above the commit message before anything is pressed. */
export const checksAhead = (at: readonly Checked[]): string => `${CHECKS_RUN}${anyOf(at.map((a) => DOES[a]))}. Trust this workspace first.`;
/** What only comes after something a person does. */
export type Follows = 'pull' | 'branch' | 'stage';
const COMES_AFTER: Readonly<Record<Follows, string>> = { pull: 'pull', branch: 'make a branch', stage: 'stage' };
/** Said in the same place: these stop nothing, so nothing waits for them. */
export function leftOutAfter(what: readonly Follows[]): string {
    return `This repository has scripts (git hooks) that run after you ${anyOf(what.map((w) => COMES_AFTER[w]))}. Genie leaves them out until you trust this workspace.`;
}
/** Where it is not known whether there are any. */
export const CHECKS_UNREAD = 'Genie could not see whether this repository has checks (git hooks) that run here. Trust this workspace, then try again.';
export const isChecksWait = (said: string): boolean => said.startsWith(CHECKS_RUN) || said === CHECKS_UNREAD;

/** Said where a repository's git config was not read whole: what is not known in it is not taken for nothing. */
const UNREAD = 'Genie could not read this repository’s git settings, so it does not use git here.';
const LIFTED = 'Once you trust this workspace, it does.';
export const GIT_CONFIG_UNREAD = `${UNREAD} ${LIFTED}`;
export const isGitConfigUnread = (said: string): boolean => said.startsWith(UNREAD);

/** The same with git's own words for it, where git said some. Git stops at that with the yes too, so the yes is not what helps. */
export const gitConfigUnread = (said: string): string => (said.trim() === '' ? GIT_CONFIG_UNREAD : `${UNREAD} This has to be fixed first. Git says: ${gitSaid(said)}`);

/** One short line of git's own. A name or a key can stand in an address, so none is repeated. */
function gitSaid(said: string): string {
    const line = (said.trim().split('\n')[0] ?? '').trim().replace(/[a-z][a-z0-9+.-]*:(?:[/]{2}|:)[^'"]*|[^\s'"/@]+@[^\s'":]+:[^\s'"]*/gi, '(an address)');
    return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

/** What a git action says where git may not run in the folder at all. */
export const GIT_NEEDS_TRUST = 'This folder, or a repository inside it, can make git run commands. Trust this workspace, then try again.';

const STAGE = 'Genie does not stage ';
/** A repository inside this one that stands at a new commit: `names`, and whether the other files that were chosen are staged. */
export const stageWaits = (names: readonly string[], others: boolean): string => `${STAGE}${anyOf(names.map((n) => `“${n}”`))} here: ${names.length > 1 ? 'each is' : 'it is'} a repository of its own, in a workspace you have not trusted. ${others ? 'The other files are staged. ' : ''}Trust this workspace, then stage ${names.length > 1 ? 'them' : 'it'} again.`;
const isStageWait = (said: string): boolean => said.startsWith(STAGE);

/** Whether the yes lifts what these words say: then the button for it stands beside them. */
export const liftedByYes = (said: string): boolean => isFolderWait(said) || said === GIT_NEEDS_TRUST || isChecksWait(said) || isStageWait(said) || said === GIT_CONFIG_UNREAD;
/** Whether these words are no longer so once the yes is given: git is used then, and says for itself what is wrong. */
export const goneWithYes = (said: string): boolean => liftedByYes(said) || isGitConfigUnread(said);

/** Why git was not read, for a window: Genie's own reason where that is it, else `otherwise`. */
export const gitProblemWords = (error: unknown, otherwise: string): string => (error instanceof Error && error.message.includes(UNREAD) ? error.message.slice(error.message.indexOf(UNREAD)) : otherwise);
