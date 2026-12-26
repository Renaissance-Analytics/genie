import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { notSwitchedOffWords, putBackWords, type NotSwitchedOff, type CodexNotUsed, type CodexPutBack, type CodexSwitchOff, entryNamed } from '../core/codex-not-used.js';
import { splitBom, tableOf, tomlTable } from './agent-config-files.js';
import { putBackIn, stillOff, switchOffPlan, type SwitchedEntry, type SwitchPlan } from './codex-config-switch.js';
import { inTurn, leftAsItIs, readPersonsFile, readPersonsFileSync, replacePersonsFile } from './persons-file.js';
import { confinePathSync } from './workspace-confine.js';

/**
 * THE DAMAGED ENTRY OF A WORKSPACE'S .codex/config.toml, SWITCHED OFF AND PUT BACK (Tynn #1246). codex-config-switch.ts says which
 * lines; here is the file, and Genie's own list of what it switched off with the lines as they were. They can hold a key: the list is a
 * private file of Genie's, never beside the person's, whose folder is in git. Only a file of the workspace is ever written: the
 * person's own Codex settings and the machine's never are.
 */
export interface CodexPlace {
    readonly workspaceId: string;
    /** Its folder. */
    readonly workspace: string;
    /** The files Codex reads for an agent there (`codexConfigFiles`). */
    readonly files: readonly string[];
    /** Codex's own folder: its config.toml is the person's, also where it is in the workspace. */
    readonly home: string;
    /** The file set over the others (`codexManagedFile`). */
    readonly over: string | null;
}

interface Kept extends SwitchedEntry {
    readonly id: string;
    readonly workspaceId: string;
    /** From the workspace's folder, with `/`: a workspace that is moved keeps its list. */
    readonly path: string;
}

/** Genie's list on the disk (`agentSyncFile`'s way: private, replaced whole). */
export interface KeptFile { read(): Promise<string | null>; write(text: string): Promise<void> }

const NOT_KNOWN = 'Genie could not read its list of what it switched off, so it changed nothing.';

const real = (path: string): string | null => { try { return realpathSync.native(path); } catch { return null; } };
/** `null`: it is not there, or nobody here can read it (`LeftAlone`). */
function textNow(file: string): string | null | 'unreadable' { try { return readPersonsFileSync(file); } catch { return 'unreadable'; } }
function serversOf(text: string): readonly string[] | null {
    try { return Object.keys(tableOf(tomlTable(splitBom(text).body)['mcp_servers']) ?? {}); } catch { return null; }
}

export class CodexConfigOff {
    #kept: readonly Kept[] = [];
    #known = false;
    readonly #seen = new Map<string, { readonly mark: string; readonly text: string | null }>();

    private constructor(private readonly file: KeptFile) {}

    static async open(file: KeptFile, log: (line: string) => void = () => {}): Promise<CodexConfigOff> {
        const self = new CodexConfigOff(file);
        try {
            const text = await file.read();
            if (text !== null) self.#kept = (JSON.parse(text) as { entries: readonly Kept[] }).entries;
            // One that is not a list is not written over: it may hold a person's only copy of what was switched off.
            if (!Array.isArray(self.#kept)) throw new Error('not a list');
            self.#known = true;
        } catch (error) { self.#kept = []; log(`codex entries switched off: the list could not be read (${error instanceof Error ? error.name : 'error'})`); }
        return self;
    }

    /** The workspace's file that is damaged, and what can be switched off in it; or why nothing can be. `null`: none is damaged. */
    #damaged(place: CodexPlace): { readonly file: string; readonly text: string; readonly plan: SwitchPlan } | NotSwitchedOff | null {
        const own = real(join(place.home, 'config.toml')), taken = new Set<string>();
        let found: { file: string; text: string } | null = null, unsure = false;
        for (const file of [...new Set([...place.files, ...(place.over === null ? [] : [place.over])])]) {
            const text = textNow(file);
            if (text === null) continue;
            const servers = text === 'unreadable' ? null : serversOf(text);
            if (servers !== null) { for (const name of servers) taken.add(name); continue; }
            if (found === null && text !== 'unreadable' && this.#mayWrite(place, file, own)) found = { file, text };
            else unsure = true;
        }
        if (found === null) return unsure ? { why: 'other-file', entry: null } : null;
        // Another file that nobody here can read may have the same entry.
        const plan = unsure ? { why: 'unsure' as const, entry: null } : switchOffPlan(found.text, (name) => taken.has(name));
        return plan === null || 'why' in plan ? plan : { ...found, plan };
    }

    /** A file of this workspace, not one a link leads to elsewhere, nor the person's own. */
    #mayWrite(place: CodexPlace, file: string, own: string | null): boolean {
        if (file === place.over) return false;
        const at = relative(place.workspace, file);
        if (at === '' || at.startsWith('..')) return false;
        try { confinePathSync(place.workspace, at, 'it was not touched'); } catch { return false; }
        return own === null || real(file) !== own;
    }

    /** Whether the button is offered: there is a damaged entry that may go off. */
    offered(place: CodexPlace): boolean {
        if (!this.#known) return false;
        const found = this.#damaged(place);
        return found !== null && 'plan' in found;
    }

    /** Why it is not, in a sentence; `null`: it is, or nothing is damaged. */
    whyNot(place: CodexPlace): string | null {
        const found = this.#damaged(place);
        if (found === null) return null;
        if ('why' in found) return notSwitchedOffWords(found);
        return this.#known ? null : notSwitchedOffWords({ why: 'list', entry: null });
    }

    /** `agreed` null, or for another file than is there now: only says what would be done. */
    switchOff(place: CodexPlace, agreed: string | null): Promise<CodexSwitchOff> {
        return this.#alone(async () => {
            if (!this.#known) return { ok: false, reason: NOT_KNOWN };
            const found = this.#damaged(place);
            if (found === null) return { ok: true, done: true, off: [] };
            if ('why' in found) return { ok: false, reason: notSwitchedOffWords(found) };
            const { file, plan } = found;
            const mark = createHash('sha256').update(found.text).update(plan.text).digest('hex').slice(0, 16);
            const entries = plan.entries.map(({ name, setting }) => ({ name, setting }));
            if (agreed !== mark) return { ok: true, done: false, plan: { file, entries, agreed: mark } };
            const before = this.#kept, path = relative(place.workspace, file).split(sep).join('/');
            const now = plan.entries.map((entry): Kept => ({ ...entry, id: randomUUID(), workspaceId: place.workspaceId, path }));
            try {
                const seen = await readPersonsFile(file);
                if (seen.text !== found.text) return { ok: false, reason: 'The file changed while Genie was looking at it, so Genie left it as it is. Try again.' };
                // The lines as they were are kept before the file is written: never off with nothing to put back.
                await this.#keep([...before, ...now]);
                try { await replacePersonsFile(place.workspace, file, seen, plan.text); } catch (error) { await this.#keep(before).catch(() => undefined); throw error; }
            } catch (error) { return refusal(error); }
            return { ok: true, done: true, off: now.map(({ id, name, setting }) => ({ id, name, setting, file })) };
        });
    }

    putBack(workspaceId: string, workspace: string, id: string): Promise<CodexPutBack> {
        return this.#alone(async () => {
            if (!this.#known) return { ok: false, reason: NOT_KNOWN };
            const entry = this.#kept.find((one) => one.id === id && one.workspaceId === workspaceId);
            if (entry === undefined) return { ok: false, reason: 'Genie has put it back already.' };
            const file = join(workspace, entry.path);
            try {
                const seen = await readPersonsFile(file), text = seen.text === null ? null : putBackIn(seen.text, entry.pieces);
                if (text === null) return { ok: false, reason: `The lines of ${entryNamed(entry)} in ${file} are not as Genie left them, so Genie changed nothing.` };
                await replacePersonsFile(workspace, file, seen, text);
                // It is back whether or not the list could be written: a line of it that is not off any more is not shown.
                const left = this.#kept.filter((one) => one !== entry);
                await this.#keep(left).catch(() => { this.#kept = left; });
            } catch (error) { return refusal(error); }
            return { ok: true, words: putBackWords(entry, file) };
        });
    }

    /** What is switched off in this workspace now, by what its files say now. */
    rows(workspaceId: string, workspace: string): readonly CodexNotUsed[] {
        return this.#kept.filter((entry) => entry.workspaceId === workspaceId).flatMap((entry) => {
            const file = join(workspace, entry.path), text = this.#textAt(file);
            return text !== null && stillOff(text, entry) ? [{ kind: 'switched-off' as const, id: entry.id, name: entry.name, setting: entry.setting, file }] : [];
        });
    }

    /** Read again only when it was written: an agent's page asks often. */
    #textAt(file: string): string | null {
        let mark: string;
        try { const is = statSync(file); mark = `${is.mtimeMs}:${is.size}:${is.ino}`; } catch { this.#seen.delete(file); return null; }
        const seen = this.#seen.get(file);
        if (seen?.mark === mark) return seen.text;
        let text: string | null;
        try { text = readFileSync(file, 'utf8'); } catch { return null; }
        this.#seen.set(file, { mark, text });
        return text;
    }

    async #keep(entries: readonly Kept[]): Promise<void> {
        await this.file.write(`${JSON.stringify({ entries }, null, 2)}\n`);
        this.#kept = entries;
    }

    /** One at a time: the list is one file. */
    #alone<T>(run: () => Promise<T>): Promise<T> { return inTurn('codex entries switched off', run); }
}

function refusal(error: unknown): { ok: false; reason: string } {
    try { return leftAsItIs(error); } catch { return { ok: false, reason: 'Genie could not keep what it would switch off, so it changed nothing.' }; }
}
