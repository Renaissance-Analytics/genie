import { readFile, stat } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { COMPLIANCE_DIR } from '../core/compliance/profile.js';
import { resolveProgram } from '../core/program-lookup.js';
import { gitIgnoredOver, type GitIgnoreAnswer } from './dotenv-sync.js';
import { writeJsonAtomic } from './store.js';
import { execFileRunner } from './toolchain-runner.js';
import { confinePathSync } from './workspace-confine.js';

/**
 * THE ONE DOOR TO `.ai/compliance/` (Tynn #510, #511). Whatever Genie keeps there is read and written here and nowhere
 * else, so what must be true before anything is written there is checked in one place.
 *
 * WHAT A WRITE NEEDS, UNTIL THE REPORT WRITER (#511) CAN ASK A PERSON: that git will not commit it. What a workspace
 * answers about itself is not for everybody, and whether the repo is public is not known here yet. So the write goes
 * through where git ignores the file, or where there is no git at all; anywhere else it is HELD, with what to do. #511
 * adds the private repo and the person's "Write anyway" to `mayWrite`; nothing that calls this changes.
 */

export type FoundText = { readonly state: 'missing' } | { readonly state: 'text'; readonly text: string } | { readonly state: 'unreadable'; readonly reason: string };

export type WriteOutcome =
    /** `path` is beneath the workspace's folder. `changed`: false when the file already said this. */
    | { readonly ok: true; readonly path: string; readonly changed: boolean }
    /** `held`: nothing is wrong with what was given; the write waits for something to be settled about the repo. */
    | { readonly ok: false; readonly reason: string; readonly held?: 'git_would_commit_it' | 'git_does_not_say' };

/** What to write in place of what was found, or why not. */
export type NextValue = (found: FoundText) => { readonly ok: true; readonly value: unknown; readonly changed: boolean } | { readonly ok: false; readonly reason: string };

/** Far past any profile or report; a larger file is not read into the host. */
const MAX_BYTES = 1_000_000;

const unreadable = (what: string): FoundText => ({ state: 'unreadable', reason: `${COMPLIANCE_DIR} cannot be read: ${what}.` });
const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? 'it gave an error';
const isFolder = (path: string): boolean => { try { return statSync(path).isDirectory(); } catch { return false; } };

export interface ComplianceFilePorts {
    readonly gitIgnored: (dir: string, file: string) => Promise<GitIgnoreAnswer>;
}

/** git by its real path: a bare name could be a program the repo brought. */
const realPorts: ComplianceFilePorts = { gitIgnored: gitIgnoredOver((program, args, options) => execFileRunner(resolveProgram(program), args, options)) };

export class ComplianceFiles {
    readonly #ports: ComplianceFilePorts;
    /** One change at a time: two answers given together are both kept. */
    #turn: Promise<unknown> = Promise.resolve();

    constructor(ports: Partial<ComplianceFilePorts> & Record<string, unknown> = {}) {
        this.#ports = { ...realPorts, ...ports };
    }

    async answer(_itemId: string, _optionId: string): Promise<void> {}

    /** One of its files. Only no file is `missing`; everything else that is not text is `unreadable`, with why. */
    async read(folder: string, name: string): Promise<FoundText> {
        // A folder that is not there now (a drive that is away) says nothing about what is in it.
        if (!isFolder(folder)) return unreadable('the workspace\'s folder is not there');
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

    /** Changes one file from what it holds: read, decided and written as one turn, whole or not at all. */
    change(folder: string, name: string, next: NextValue): Promise<WriteOutcome> {
        const mine = this.#turn.then(() => this.#change(folder, name, next));
        this.#turn = mine.catch(() => undefined);
        return mine;
    }

    async #change(folder: string, name: string, next: NextValue): Promise<WriteOutcome> {
        const found = await this.read(folder, name);
        const wanted = next(found);
        if (!wanted.ok) return wanted;
        const path = `${COMPLIANCE_DIR}/${name}`;
        // Whatever the caller made of it: a file that is not known is never written over.
        if (found.state === 'unreadable') return { ok: false, reason: `${found.reason} Nothing was saved.` };
        if (!wanted.changed) return { ok: true, path, changed: false };
        const held = await this.#mayWrite(folder, name);
        if (held) return held;
        // Git was asked in between. Somebody who changed the file meanwhile (an agent, a pull) is not written over.
        const now = await this.read(folder, name);
        if (JSON.stringify(now) !== JSON.stringify(found)) return { ok: false, reason: `${path} was changed by something else just now. Nothing was saved; try again.` };
        try {
            await writeJsonAtomic(this.#path(folder, name), wanted.value);
        } catch (error) {
            return { ok: false, reason: `${path} could not be written: ${codeOf(error)}.` };
        }
        return { ok: true, path, changed: true };
    }

    /** Why a write must wait, or null. */
    async #mayWrite(folder: string, name: string): Promise<WriteOutcome | null> {
        const target = this.#path(folder, name);
        // Asked from the nearest folder there is: `.ai` can be a repository of its own.
        let from = dirname(target);
        while (!isFolder(from)) from = dirname(from);
        const answer = await this.#ports.gitIgnored(from, relative(from, target).split('\\').join('/'));
        if (answer === 'ignored') return null;
        if (answer === 'not-ignored') return { ok: false, held: 'git_would_commit_it', reason: `Nothing was saved: git would commit ${COMPLIANCE_DIR}/ here, and in a public repo everybody could read it. Add ${COMPLIANCE_DIR}/ to .gitignore, and take it out of git if it is already in, then try again.` };
        // "Not a repository" and "git could not answer" are one answer of git's. Only the disk tells them apart.
        return inRepository(from) ? { ok: false, held: 'git_does_not_say', reason: `Nothing was saved: git did not say whether it would commit ${COMPLIANCE_DIR}/ here. It may need your trust in this workspace first.` } : null;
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
