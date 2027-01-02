import { lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { renameOver } from '../core/atomic-rename.js';
import { COMPLIANCE_DROP_OPTION, COMPLIANCE_IGNORE_OPTION, COMPLIANCE_UNTRACK_OPTION, COMPLIANCE_WRITE_OPTION, WARNING, type RepoSeen, type TakenOut } from '../core/compliance/consent.js';
import { COMPLIANCE_DIR, FOLDER_AWAY, PROFILE_FILE } from '../core/compliance/profile.js';
import { REPORTS_FOLDER } from '../core/compliance/report.js';
import { DECK_ITEM_GONE } from '../core/deck-answer-wire.js';
import { resolveProgram } from '../core/program-lookup.js';
import { ComplianceHeld, type HeldWrite, type Hold, type Said } from './compliance-held.js';
import { HeldMail } from './compliance-mail.js';
import { gitIgnoredOver, type GitIgnoreAnswer } from './dotenv-sync.js';
import { addIgnoreLines } from './gitignore-file.js';
import { fileIsTracked, GIT_NEEDS_TRUST, gitArgs } from './git-read-policy.js';
import { gitRemotes, repoVisibility } from './repo-visibility.js';
import { LeftAlone } from './persons-file.js';
import { writeJsonAtomic } from './store.js';
import { execFileRunner } from './toolchain-runner.js';
import { confinePathSync } from './workspace-confine.js';

/**
 * THE ONE DOOR TO `.ai/compliance/` (Tynn #510, #511). Whatever Genie keeps there is read and written here and nowhere
 * else, so what must be true before anything is written there is checked in one place.
 *
 * WHAT A WRITE NEEDS (Tynn #511): that nobody outside can come to read it. So it goes through where git ignores the file,
 * where there is no git, and where GitHub says the repo is private. Anywhere else it is HELD, and a person is asked on
 * Genie's Deck: add the folder to .gitignore, take it out of git where git has it (Genie does both), write anyway, or don't save.
 *
 * NO AGENT GIVES THAT ANSWER. `answer` has one caller, the Deck's (deck-answer.ts), and only the owner's callers are given
 * it (features-host.ts). The agents' tool gets ComplianceHost, which has nothing that answers. An agent whose write waits is
 * told by mail how it ended (Tynn #512, compliance-mail.ts), so it never has to ask.
 */

export type FoundText = { readonly state: 'missing' } | { readonly state: 'text'; readonly text: string } | { readonly state: 'unreadable'; readonly reason: string };

export type WriteOutcome =
    /** `path` is beneath the workspace's folder. `changed`: false when the file already said this. */
    | { readonly ok: true; readonly path: string; readonly changed: boolean }
    /**
     * `held`: nothing is wrong with what was given; it waits for a person, who was told this of the repo. `full`: it would have,
     * and there was no room for it, so it is GONE and not held. Whoever gave it has been told, if they are told by mail.
     */
    | { readonly ok: false; readonly reason: string; readonly held?: 'public' | 'not_known'; readonly full?: true };

/** The workspace, and its folder on this host. */
export interface CompliancePlace {
    readonly workspaceId: string;
    readonly folder: string;
}

/** The agent whose write it is, and what it is in words for the mail to it. */
export interface Asker {
    readonly agentId: string;
    readonly what: string;
}

/** How a write that waited for a person ended, once it did (Tynn #520). */
export type Settled = (end: 'dropped' | { readonly saved: string } | { readonly refused: string }) => void;

/** What to write in place of what was found, or why not. `about`: the questions whose answers are still to be written. */
export type NextValue = (found: FoundText, about: readonly string[]) => { readonly ok: true; readonly value: unknown; readonly changed: boolean } | { readonly ok: false; readonly reason: string };

/** A new file in one of its folders: its name out of the names that are there, and its text once `reads` was read. */
export interface NewFile {
    readonly what: string;
    readonly place: (names: readonly string[]) => { readonly name: string; readonly reads: string | null };
    readonly text: (found: FoundText, reads: string | null) => string;
}

/** Far past any profile or report; a larger file is not read into the host. */
const MAX_BYTES = 1_000_000;

const unreadable = (what: string): FoundText => ({ state: 'unreadable', reason: `${COMPLIANCE_DIR} cannot be read: ${what}.` });
const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? 'it gave an error';
const isFolder = (path: string): boolean => { try { return statSync(path).isDirectory(); } catch { return false; } };

/** One write, as it stands when it is its turn. */
type Planned = { readonly ok: false; readonly reason: string } | {
    readonly ok: true;
    readonly name: string;
    readonly changed: boolean;
    /** Whether what it was planned on is still so. */
    readonly still: () => Promise<boolean>;
    readonly save: (path: string) => Promise<void>;
};
/** Why an answer did not do it, and whether the same answer may do it yet. `tracked`: what "Take out of git" takes out now. */
interface NotDone { readonly why: string; readonly again: boolean; readonly tracked?: TakenOut }
interface Writing { readonly key: string; readonly what: string; /** compliance-held.ts. */ readonly said: Said | null; readonly asker: Asker | null; /** Its agent was promised a mail: what for (compliance-mail.ts). */ readonly note: string | null; readonly settled: Settled | null; readonly plan: (said: Said | null) => Promise<Planned> }

export interface ComplianceFilePorts {
    readonly gitIgnored: (dir: string, file: string) => Promise<GitIgnoreAnswer>;
    /** Whether git already has the file. Thrown when git cannot say. */
    readonly tracked: (dir: string, file: string) => Promise<boolean>;
    /** Takes a folder out of git's index and leaves it on disk. Why not, or null. */
    readonly untrack: (root: string, path: string) => Promise<string | null>;
    readonly seen: (dir: string) => Promise<RepoSeen>;
    readonly held: ComplianceHeld;
    readonly mail: Pick<HeldMail, 'waits' | 'isAbout' | 'saving' | 'ended'>;
}

/** GitHub's answer about one repo, on the sign-in there is; null when it gives none. */
export type IsPrivate = (owner: string, repo: string) => Promise<boolean | null>;

/** git by its real path: a bare name could be a program the repo brought. */
const realPorts = (isPrivate: IsPrivate): Omit<ComplianceFilePorts, 'held' | 'mail'> => ({
    gitIgnored: gitIgnoredOver((program, args, options) => execFileRunner(resolveProgram(program), args, options)),
    tracked: fileIsTracked,
    untrack: untrackFolder,
    seen: (dir) => repoVisibility(dir, { remotes: gitRemotes, isPrivate }),
});

/**
 * The index only: no commit, no file on disk, nothing else that is staged. Without `-f`, git itself refuses where what is
 * staged is in neither the file nor the last commit, so nothing is lost that exists only there.
 */
async function untrackFolder(root: string, path: string): Promise<string | null> {
    try {
        const given = await gitArgs(root, ['--literal-pathspecs', 'rm', '-r', '--cached', '--quiet', '--', path]);
        if (!given) return GIT_NEEDS_TRUST;
        const r = await execFileRunner(resolveProgram('git'), given[0], { cwd: root, timeoutMs: 10_000 });
        return r.exitCode === 0 ? null : r.streams.stderr.trim().split(/\r?\n/)[0]!.slice(0, 300) || `git answered ${r.exitCode}`;
    } catch (error) {
        return error instanceof Error ? error.message : 'git did not answer';
    }
}

let tmpCounter = 0;
async function writeTextAtomic(path: string, text: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.${++tmpCounter}.tmp`;
    try {
        await writeFile(tmp, text, 'utf8');
        await renameOver(tmp, path);
    } catch (error) {
        await rm(tmp, { force: true }).catch(() => undefined);
        throw error;
    }
}

export class ComplianceFiles {
    readonly #ports: ComplianceFilePorts;
    /** One change at a time: two answers given together are both kept. */
    #turn: Promise<unknown> = Promise.resolve();

    constructor(ports: Partial<ComplianceFilePorts> & { readonly isPrivate?: IsPrivate } = {}) {
        this.#ports = { ...realPorts(ports.isPrivate ?? (async () => null)), ...ports, held: ports.held ?? new ComplianceHeld(), mail: ports.mail ?? new HeldMail() };
    }

    /** One of its files. Only no file is `missing`; everything else that is not text is `unreadable`, with why. */
    async read(folder: string, name: string): Promise<FoundText> {
        // A folder that is not there now (a drive that is away) says nothing about what is in it.
        if (!isFolder(folder)) return unreadable(FOLDER_AWAY);
        let path: string;
        try {
            path = this.#path(folder, name);
        } catch {
            return unreadable('it leads out of the workspace');
        }
        try {
            const found = await stat(path);
            if (!found.isFile()) return unreadable(`${name} is not a file`);
            if (found.size > MAX_BYTES) return unreadable(`${name} is too large`);
            return { state: 'text', text: new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path)) };
        } catch (error) {
            if (codeOf(error) === 'ENOENT') return { state: 'missing' };
            return unreadable(error instanceof TypeError ? `${name} is not UTF-8 text` : `${name}, ${codeOf(error)}`);
        }
    }

    /** The names in one of its folders; no folder is no names. Thrown when it cannot be read. */
    async names(folder: string, sub: string): Promise<string[]> {
        if (!isFolder(folder)) throw new Error('The workspace\'s folder is not there.');
        try {
            return await readdir(this.#path(folder, sub)).catch((error: unknown) => { if (codeOf(error) === 'ENOENT') return []; throw error; });
        } catch {
            throw new Error(`${COMPLIANCE_DIR}/${sub} cannot be read.`);
        }
    }

    /** Changes one file from what it holds: read, decided and written as one turn, whole or not at all. `said`: who answers which
     * questions, so that one answer to each waits however often it is given. `agentId`: who hears of it by mail. `settled` as for `add`. */
    change(place: CompliancePlace, name: string, next: NextValue, said: Said, agentId: string | null = null, settled: Settled | null = null): Promise<WriteOutcome> {
        const asker = agentId === null ? null : { agentId, what: said.words(said.about) };
        return this.#inTurn(() => this.#write(place, { key: name, what: name === PROFILE_FILE ? 'the answers about this workspace' : name, said, asker, note: null, settled, plan: (now) => this.#planChange(place.folder, name, (found) => next(found, (now ?? said).about)) }));
    }

    /** Writes a new file and never over another. `settled` hears how it ended if it has to wait. */
    add(place: CompliancePlace, folder: string, file: NewFile, asker: Asker | null = null, settled: Settled | null = null): Promise<WriteOutcome> {
        return this.#inTurn(() => this.#write(place, { key: folder, what: file.what, said: null, asker, note: null, settled, plan: () => this.#planNew(place.folder, folder, file) }));
    }

    /** THE PERSON'S ANSWER, from their Deck (deck-answer.ts, the only caller). What did not work is thrown in words. */
    answer(itemId: string, optionId: string): Promise<void> {
        return this.#inTurn(async () => {
            const { held } = this.#ports;
            const asked = held.asked(itemId);
            if (asked === null) throw new Error(DECK_ITEM_GONE);
            const { workspaceId, hold, waiting } = asked;
            if (optionId === COMPLIANCE_DROP_OPTION) {
                for (const write of held.takeAll(workspaceId)) await this.#ended(write, 'dropped');
                return;
            }
            if ((optionId === COMPLIANCE_IGNORE_OPTION && hold.line !== null) || (optionId === COMPLIANCE_UNTRACK_OPTION && hold.tracked)) {
                const not = optionId === COMPLIANCE_UNTRACK_OPTION && hold.tracked ? await this.#untrack(waiting, hold.tracked) : await this.#ignore(waiting);
                if (not !== null) { held.failed(workspaceId, not.why, not.again, not.tracked); throw new Error(not.why); }
            } else if (optionId === COMPLIANCE_WRITE_OPTION) {
                await held.choose(workspaceId, hold).catch((error: unknown) => { throw new Error(`Genie could not remember your choice: ${codeOf(error)}. Nothing was saved, and it still waits.`); });
            } else throw new Error(`${optionId} is not an answer to this.`);
            // Each is decided again on what is there now. One that is held again asks again: its item says why.
            const refused: string[] = [];
            await held.quietly(async () => {
                for (const write of held.takeAll(workspaceId)) {
                    const done = await this.#again(write);
                    if (!done.ok && done.held === undefined) refused.push(done.reason);
                }
            });
            if (refused.length > 0) throw new Error([...new Set(refused)].join(' '));
        });
    }

    #inTurn<T>(run: () => Promise<T>): Promise<T> {
        const mine = this.#turn.then(run);
        this.#turn = mine.catch(() => undefined);
        return mine;
    }

    async #planChange(folder: string, name: string, next: (found: FoundText) => ReturnType<NextValue>): Promise<Planned> {
        const found = await this.read(folder, name);
        const wanted = next(found);
        if (!wanted.ok) return wanted;
        // Whatever the caller made of it: a file that is not known is never written over.
        if (found.state === 'unreadable') return { ok: false, reason: `${found.reason} Nothing was saved.` };
        const still = async (): Promise<boolean> => JSON.stringify(await this.read(folder, name)) === JSON.stringify(found);
        return { ok: true, name, changed: wanted.changed, still, save: (path) => writeJsonAtomic(path, wanted.value) };
    }

    async #planNew(folder: string, sub: string, file: NewFile): Promise<Planned> {
        let names: string[];
        try {
            names = await this.names(folder, sub);
        } catch (error) {
            return { ok: false, reason: `${(error as Error).message} Nothing was saved.` };
        }
        const { name, reads } = file.place(names);
        const text = file.text(reads === null ? { state: 'missing' } : await this.read(folder, `${sub}/${reads}`), reads);
        // What Genie could not read back is not written: the next report would not know this one.
        if (Buffer.byteLength(text) > MAX_BYTES) return { ok: false, reason: 'It is too large. Nothing was saved.' };
        const still = async (): Promise<boolean> => (await this.read(folder, `${sub}/${name}`)).state === 'missing';
        return { ok: true, name: `${sub}/${name}`, changed: true, still, save: (path) => writeTextAtomic(path, text) };
    }

    /** One that waited, tried now. Its agent hears how it ended, unless it waits again. */
    async #again(write: HeldWrite): Promise<WriteOutcome> {
        const done = await write.run(write.said ?? null);
        if (done.ok) await this.#ended(write, { saved: done.path });
        else if (done.held === undefined && !done.full) await this.#ended(write, { refused: done.reason });
        return done;
    }

    async #ended(write: Pick<HeldWrite, 'note' | 'settled'>, end: Parameters<Settled>[0]): Promise<void> {
        write.settled?.(end);
        await this.#ports.mail.ended(write.note, typeof end === 'object' && 'saved' in end ? 'saved' : end);
    }

    /** `after`: what waited before it was tried already. */
    async #write(place: CompliancePlace, writing: Writing, after = false): Promise<WriteOutcome> {
        const { held } = this.#ports, { workspaceId, folder } = place;
        const planned = await writing.plan(writing.said);
        if (!planned.ok) return planned;
        const path = `${COMPLIANCE_DIR}/${planned.name}`;
        // Something that waits may change it yet: then "it says this already" is not so.
        if (!planned.changed && !held.waits(workspaceId, writing.key)) return { ok: true, path, changed: false };
        const hold = await this.#mayWrite(place, planned.name);
        if (hold !== null) {
            const full = 'Too much waits on Genie\'s Deck already, so this was not kept.';
            if (!held.room(workspaceId, writing)) {
                await this.#ended(writing, { refused: full });
                return { ok: false, full: true, reason: `Not saved. ${WARNING[hold.told]} ${full}` };
            }
            const note = await this.#noteFor(workspaceId, writing);
            for (const w of held.replacedBy(workspaceId, writing).gone) w.settled?.({ refused: 'A later run shows the same, and that one took its place.' });
            held.hold(workspaceId, { key: writing.key, what: writing.what, said: writing.said, folder, name: planned.name, note, settled: writing.settled, run: (said) => this.#write(place, { ...writing, said, note }) }, hold);
            return { ok: false, held: hold.told, reason: `Not saved yet. ${WARNING[hold.told]} It waits on Genie's Deck, where only a person can answer; it is lost if Genie stops before that.${note === null ? '' : ' You get a mail when it is saved, when it is not, or when it is lost: do not ask again.'}` };
        }
        // What was held for the same file goes first, so that the later word stays the last one.
        const earlier = after ? [] : held.take(workspaceId, writing.key);
        if (earlier.length > 0) {
            for (const write of earlier) await this.#again(write);
            return this.#write(place, writing, true);
        }
        if (!planned.changed) return { ok: true, path, changed: false };
        await this.#ports.mail.saving(writing.note);
        // Git was asked in between. Somebody who changed the file meanwhile (an agent, a pull) is not written over.
        if (!(await planned.still())) return { ok: false, reason: `${path} was changed by something else just now. Nothing was saved; try again.` };
        try {
            await planned.save(this.#path(folder, planned.name));
        } catch (error) {
            return { ok: false, reason: `${path} could not be written: ${codeOf(error)}.` };
        }
        return { ok: true, path, changed: true };
    }

    /** The mail its agent is promised. None comes for what this takes the place of; one that is left in part is about that part. */
    async #noteFor(workspaceId: string, { key, said, asker, note: own }: Writing): Promise<string | null> {
        const { held, mail } = this.#ports, { cut, gone } = held.replacedBy(workspaceId, { key, said });
        const note = own ?? (asker === null ? null : await mail.waits(asker.agentId, said?.words(said.about) ?? asker.what));
        for (const w of gone) await mail.isAbout(w.note, null);
        for (const w of cut) await mail.isAbout(w.note, w.said!.words(w.said!.about));
        return note;
    }

    /** What a person must be asked before this is written, or null. */
    async #mayWrite({ workspaceId, folder }: CompliancePlace, name: string): Promise<Hold | null> {
        const { from, file } = this.#askedOf(folder, name);
        const answer = await this.#ports.gitIgnored(from, file);
        if (answer === 'ignored') return null;
        // "Not a repository" and "git could not answer" are one answer of git's. Only the disk tells them apart.
        if (answer === 'no-repo' && !inRepository(from)) return null;
        const seen = await this.#ports.seen(from);
        if ((await this.#ports.held.agreed(workspaceId, seen)) || seen.visibility === 'private') return null;
        const add = answer === 'not-ignored' ? ignoreLine(folder, from) : null;
        // Null: git cannot say, and then neither would do it.
        const tracked = add === null ? null : await this.#ports.tracked(from, file).catch(() => null);
        // Where git cannot say what is in the folder, that is not offered either.
        const out = add !== null && tracked === true ? await this.#out(add).catch(() => null) : null;
        return { told: seen.visibility, repo: seen.repo, line: add !== null && tracked === false ? add.line : null, tracked: out ?? false };
    }

    /** What "Take out of git" takes out as git is now: the whole folder, not only what waits. Thrown when git cannot say. */
    async #out(add: { readonly root: string; readonly line: string }): Promise<TakenOut> {
        return { folder: `${takenOut(add)}/`, reports: await this.#ports.tracked(add.root, `${takenOut(add)}/${REPORTS_FOLDER}`) };
    }

    /** Adds the line, and asks git whether it did it. */
    async #ignore(waiting: readonly HeldWrite[]): Promise<NotDone | null> {
        for (const { folder, name } of waiting) {
            const { from, file } = this.#askedOf(folder, name);
            if (await this.#ports.tracked(from, file).catch(() => true)) continue;
            // Somebody may have added it meanwhile.
            if ((await this.#ports.gitIgnored(from, file)) === 'ignored') return null;
            const add = ignoreLine(folder, from);
            if (add === null) continue;
            const not = await this.#addLine(folder, add);
            if (not !== null) return not;
            return (await this.#ports.gitIgnored(from, file)) === 'ignored' ? null : { why: `Genie added ${add.line} to .gitignore, and git would still commit it. Nothing was saved.`, again: false };
        }
        return { why: 'A line in .gitignore does not help here any more. Nothing was saved.', again: false };
    }

    /**
     * Takes the folder out of git, and keeps it out. The line first: git is never left without the files and without it.
     * `told`: what the person was told goes. Git is read again before anything is touched: where more goes by now, they are asked again (Tynn #1225).
     */
    async #untrack(waiting: readonly HeldWrite[], told: TakenOut): Promise<NotDone | null> {
        for (const write of waiting) {
            const { from, file } = this.#askedOf(write.folder, write.name);
            const add = ignoreLine(write.folder, from);
            if (add === null || !(await this.#ports.tracked(from, file).catch(() => false))) continue;
            const out = await this.#out(add).catch(() => null);
            if (out === null) return { why: 'Git does not say now what it has in this folder. Nothing was taken out, and nothing was saved.', again: true };
            if (out.folder !== told.folder) return { why: `Git has these files in another repository now, in ${out.folder}. Nothing was taken out, and nothing was saved.`, again: true, tracked: out };
            if (out.reports && !told.reports) return { why: 'Git has reports in this folder now, and they would go too. Nothing was taken out, and nothing was saved.', again: true, tracked: out };
            const not = await this.#addLine(write.folder, add, true);
            if (not !== null) return not;
            const why = await this.#ports.untrack(add.root, takenOut(add));
            return why === null ? this.#ignore([write]) : { why: `Git did not take these files out: ${why.replace(/\.?$/, '.')} Nothing was saved.`, again: true };
        }
        // Somebody took them out meanwhile.
        return this.#ignore(waiting);
    }

    /** `once`: not where the file has the line already. */
    async #addLine(folder: string, add: { readonly root: string; readonly line: string }, once = false): Promise<NotDone | null> {
        try {
            const file = confinePathSync(folder, relative(folder, join(add.root, '.gitignore')), 'it was not touched');
            const is = await lstat(file).catch((error: unknown) => { if (codeOf(error) === 'ENOENT') return null; throw error; });
            // Git does not follow one that is a link: a line in it would keep nothing out.
            if (is?.isSymbolicLink()) throw new LeftAlone(file, 'is a link, which git does not follow');
            await addIgnoreLines(folder, file, { heading: null, lines: [add.line], again: !once });
            return null;
        } catch (error) {
            return { why: `Genie could not add the line to .gitignore: ${error instanceof LeftAlone ? `it ${error.why}` : codeOf(error)}. Nothing was saved.`, again: true };
        }
    }

    /** The nearest folder there is, and the file from there: `.ai` can be a repository of its own. */
    #askedOf(folder: string, name: string): { readonly from: string; readonly file: string } {
        const target = this.#path(folder, name);
        let from = dirname(target);
        while (!isFolder(from)) from = dirname(from);
        return { from, file: relative(from, target).split('\\').join('/') };
    }

    #path(folder: string, name: string): string {
        return confinePathSync(folder, `${COMPLIANCE_DIR}/${name}`, 'it was not touched');
    }
}

function inRepository(folder: string): boolean {
    for (let at = folder; ; at = dirname(at)) {
        if (existsSync(join(at, '.git'))) return true;
        if (dirname(at) === at) return false;
    }
}

/** The line that keeps the folder out of the repo it is in, and where that repo's (or the workspace's) `.gitignore` is. */
function ignoreLine(folder: string, from: string): { readonly root: string; readonly line: string } | null {
    const top = resolve(folder);
    let root = resolve(from);
    while (root !== top && !existsSync(join(root, '.git'))) root = dirname(root);
    const kept = relative(root, join(top, COMPLIANCE_DIR)).split('\\').join('/');
    // The folder, or something in it, is itself the repository: a line that ignores all of it is not offered.
    return kept === '' || kept.startsWith('..') ? null : { root, line: `/${kept}/` };
}

/** The folder "Take out of git" gives to git, from `root`. The warning names the same one. */
const takenOut = (add: { readonly line: string }): string => add.line.slice(1, -1);
