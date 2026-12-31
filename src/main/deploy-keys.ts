import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { keysInText, type KeyAt, type KeysRead } from '../core/deploy-keys.js';
import { repositoryAt } from './deploy-branch.js';
import { GitDidNotAnswer, withinGitLimit } from './git-ports.js';

/**
 * THE LOOK FOR KEYS BEFORE A DEPLOY (Tynn #876). A provider builds what is in the repository, so the commit itself is read there, in a folder
 * of Genie's own that is removed again: not the workspace's files, which may differ from it.
 *
 * What it answers names the file, the line and the kind. The key itself leaves this module only as a digest, so that one the person has
 * looked at and let pass is not asked about again.
 */
export interface KeyLook {
    /** `own`: the texts of the sign-in in use; where one is found. */
    look(of: { readonly workspaceId: string; readonly url: string; readonly commit: string; readonly own: OwnTexts }): Promise<KeysRead | undefined>;
    /** The person saw these and let the deploy go on. Never the account's own sign-in. */
    letPass(workspaceId: string, keys: KeysRead | undefined): void;
}
/** Where a text of the sign-in stands, never which one. */
export type OwnTexts = (text: string) => readonly number[];

export type RunGit = (args: readonly string[], options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv; readonly input?: string }) => Promise<string>;
const MOST = 128 * 1024 * 1024;
const withGit: RunGit = (args, { cwd, env, input }) => withinGitLimit((limit) => new Promise<string>((resolve, reject) => {
    const child = limit.git(args, { cwd, env, maxBuffer: MOST }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
    if (input !== undefined) child?.stdin?.end(input);
}));

/** So much of the repository is read at a time. */
const AT_ONCE = 8 * 1024 * 1024;
interface Blob { readonly id: string; readonly file: string; readonly size: number }

/** `mode type id size<TAB>file`, each ended by NUL, so any name can be read. A submodule is another repository and has no text here. */
function blobsOf(tree: string): Blob[] {
    return tree.split('\0').flatMap((line) => {
        const m = /^[0-7]+ blob ([0-9a-f]+) +([0-9]+)\t([^]+)$/.exec(line);
        return m ? [{ id: m[1]!, size: Number(m[2]), file: m[3]! }] : [];
    });
}
function inParts(blobs: readonly Blob[]): Blob[][] {
    const parts: Blob[][] = [];
    let size = Infinity;
    for (const blob of blobs) {
        if (size + blob.size > AT_ONCE) { parts.push([]); size = 0; }
        parts.at(-1)!.push(blob); size += blob.size;
    }
    return parts;
}

const digest = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 32);
const lineAt = (text: string, at: number): number => text.slice(0, at).split('\n').length;

function keysIn(file: string, raw: string, own: OwnTexts): KeyAt[] {
    // A file in UTF-16 reads the same without its zeros.
    const text = raw.replaceAll('\0', ''), mine = own(text);
    const found = [
        ...mine.map((at) => ({ file, line: lineAt(text, at), what: 'the sign-in Genie uses here', mark: 'own', own: true })),
        ...keysInText(text).filter((k) => !mine.some((at) => at < k.at + k.text.length && k.at <= at)).map((k) => ({ file, line: lineAt(text, k.at), what: k.what, mark: digest(k.text), own: false })),
    ];
    return found.filter((k, i) => found.findIndex((o) => o.line === k.line && o.mark === k.mark) === i);
}

/** Every file of one commit. Thrown: it could not be read. */
export async function keysAtCommit(folder: string, url: string, commit: string, own: OwnTexts, run: RunGit = withGit, env: NodeJS.ProcessEnv = {}): Promise<KeyAt[]> {
    await mkdir(folder, { recursive: true });
    const cwd = await mkdtemp(join(folder, 'look-'));
    const all = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', GIT_ALLOW_PROTOCOL: 'https:ssh', GIT_CEILING_DIRECTORIES: folder, ...env };
    const git = (args: readonly string[], input?: string): Promise<string> => run(args, { cwd, env: all, ...(input === undefined ? {} : { input }) });
    try {
        await git(['init', '--quiet', '--bare', '--template=', '.']);
        await git(['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', 'fetch', '--quiet', '--depth=1', '--no-tags', '--no-recurse-submodules', '--', url, commit]);
        const blobs = blobsOf(await git(['ls-tree', '-r', '-l', '-z', '--full-tree', commit])), found: KeyAt[] = [];
        for (const part of inParts(blobs)) {
            // Split at a word made for this one reading: sizes are of bytes, and what comes back is text.
            const word = `genie-${randomUUID()}`, text = await git(['cat-file', `--batch=${word} %(objectname)`], part.map((b) => `${b.id}\n`).join(''));
            const files = text.split(`${word} `).slice(1);
            if (files.length !== part.length || files.some((f, i) => !f.startsWith(part[i]!.id))) throw new Error('not every file was read');
            for (const [i, blob] of part.entries()) found.push(...keysIn(blob.file, files[i]!.slice(blob.id.length + 1), own));
        }
        return found;
    } finally {
        await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    }
}

export function keyLook(folder: string, run: RunGit = withGit, env: NodeJS.ProcessEnv = {}): KeyLook {
    const file = join(folder, 'keys-let-pass.json');
    // Genie was ended in the middle of a look: what it had read is removed now, beside the work. Which ones is read first, so none of a new look is taken.
    let left: string[] = [];
    try { left = readdirSync(folder).filter((name) => name.startsWith('look-')); } catch { /* there is no folder yet */ }
    for (const name of left) void rm(join(folder, name), { recursive: true, force: true }).catch(() => undefined); // held: the next start tries again
    /** Null: it is there and cannot be read. That lets nothing pass, so the person is only asked again; and it is not written over. */
    const passed = (): Record<string, string[]> | null => {
        let text: string;
        try { text = readFileSync(file, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; return null; }
        // A damaged one holds nothing that could be used again.
        try { const kept = JSON.parse(text) as unknown; return kept !== null && typeof kept === 'object' ? kept as Record<string, string[]> : {}; } catch { return {}; }
    };
    return {
        look: async ({ workspaceId, url, commit, own }) => {
            const no = (reason: string): KeysRead => ({ looked: false, reason });
            if (repositoryAt(url) !== url) return no('the repository has no address that Genie can read.');
            if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) return no('the commit is not known in full.');
            let found: KeyAt[];
            // git's own words may quote an address with a password.
            try { found = await keysAtCommit(folder, url, commit, own, run, env); } catch (error) { return no(error instanceof GitDidNotAnswer ? 'reading the repository took too long.' : 'the repository could not be read.'); }
            const pass = passed()?.[workspaceId], left = found.filter((k) => k.own || !(Array.isArray(pass) && pass.includes(k.mark)));
            return left.length === 0 ? undefined : { looked: true, found: left };
        },
        letPass: (workspaceId, keys) => {
            if (!keys?.looked) return;
            const all = passed();
            if (all === null) return;
            const marks = keys.found.filter((k) => !k.own).map((k) => k.mark);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(`${file}.tmp`, JSON.stringify({ ...all, [workspaceId]: [...new Set([...(all[workspaceId] ?? []), ...marks])] }), { mode: 0o600 });
            renameOverSync(`${file}.tmp`, file);
        },
    };
}
