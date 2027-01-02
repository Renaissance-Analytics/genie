import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { renameOverSync } from '../core/atomic-rename.js';
import { KEY_SHAPES, MOST_KEYS, type KeyAt, type KeysRead, type NotRead } from '../core/deploy-keys.js';
import { repositoryAt } from '../core/repo-address.js';
import { GitDidNotAnswer, withinGitLimit } from './git-ports.js';

/**
 * THE LOOK FOR KEYS BEFORE A DEPLOY (Tynn #876). A provider builds what is in the repository, so the commit itself is read there, in a folder
 * of Genie's own that is removed again: not the workspace's files, which may differ from it.
 *
 * What it answers names the file, the line and the kind. The key itself leaves this module only as a digest, so that one the person has
 * looked at and let pass is not asked about again.
 */
export interface KeyLook {
    /** `own`: the texts of the sign-in in use; where one is found. Null: they could not be read, and then Genie did not look. */
    look(of: { readonly workspaceId: string; readonly url: string; readonly commit: string; readonly own: OwnTexts | null }): Promise<KeysRead | undefined>;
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
export interface Blob { readonly id: string; readonly file: string; readonly size: number }

/** `mode type id size<TAB>file`, each ended by NUL, so any name can be read. A submodule is another repository: its text is not here, and that is said. */
export function treeOf(tree: string): { readonly blobs: readonly Blob[]; readonly links: readonly NotRead[] } {
    const blobs: Blob[] = [], links: NotRead[] = [];
    for (const line of tree.split('\0')) {
        const m = /^[0-7]+ (blob|commit) ([0-9a-f]+) +([0-9]+|-)\t([^]+)$/.exec(line);
        if (m?.[1] === 'blob') blobs.push({ id: m[2]!, size: Number(m[3]), file: m[4]! });
        else if (m) links.push({ file: m[4]!, what: 'a submodule', mark: digest(`submodule ${m[4]!} ${m[2]!}`) });
        else if (line !== '') throw new Error('not every file was read');
    }
    return { blobs, links };
}
/** Git LFS keeps the file elsewhere and this in its place. */
const lfsOf = (text: string): string | null => (text.length > 1024 ? null : /^version https:[/][/]git-lfs[.]github[.]com[/]spec[/]v1\n(?:[^]*\n)?oid ([^\n]+)\n/.exec(text)?.[1] ?? null);
/** How they begin: zip (and what is one: jar, docx, xlsx), gzip, 7z, xz, zstd, bzip2, rar. The text is read as UTF-8, where a byte that is none is U+FFFD. Brotli has no such mark, so it goes by its name. */
const COMPRESSED = /^(?:PK(?:\u0003\u0004|\u0005\u0006|\u0007\b)|\u001f\ufffd|7z\ufffd\ufffd'\u001c|\ufffd7zXZ|\(\ufffd[/]\ufffd|BZh[1-9]1AY&SY|Rar!\u001a\u0007)/;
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

/**
 * THE SHAPES ARE LOOKED FOR IN A WORKER: a large file takes a second or more, and every window of this Genie waits for the host's thread meanwhile. The worker is given a text
 * and where the account's own sign-in stands in it, and answers with line, kind and digest: no key comes back. The lines are counted once, going forward.
 * Its source is a text, never a function's `toString()`, which the bundler rewrites (main/files-watch-worker.ts measured that).
 */
const WORKER_SOURCE = [
    "const { parentPort, workerData } = require('node:worker_threads');",
    "const { createHash } = require('node:crypto');",
    "const shapes = workerData.shapes.map(([what, source, flags]) => [what, new RegExp(source, flags)]);",
    "parentPort.on('message', ({ text, own }) => {",
    "    const mine = new Set(own), hits = own.map((at) => ({ at, what: null, mark: 'own' }));",
    '    let cut = false;',
    '    for (const [what, shape] of shapes) for (const m of text.matchAll(shape)) {',
    '        if (hits.length > workerData.most + own.length) { cut = true; break; }',
    '        // The sign-in itself, or a word right around it, is said once.',
    '        const head = m[0].slice(0, 400).split(workerData.newline, 1)[0].length;',
    '        let isOwn = false;',
    '        if (mine.size > 0) for (const at of own) if (at >= m.index && at < m.index + head) { isOwn = true; break; }',
    "        if (!isOwn) hits.push({ at: m.index, what, mark: createHash('sha256').update(m[0]).digest('hex').slice(0, 32) });",
    '    }',
    '    hits.sort((a, b) => a.at - b.at);',
    '    const said = new Set(), found = [];',
    '    let line = 1, next = text.indexOf(workerData.newline);',
    '    for (const { at, what, mark } of hits) {',
    '        while (next !== -1 && next < at) { line += 1; next = text.indexOf(workerData.newline, next + 1); }',
    "        const key = line + ' ' + mark;",
    '        if (!said.has(key)) { said.add(key); found.push({ line, what, mark }); }',
    '    }',
    '    parentPort.postMessage({ found, cut });',
    '});',
].join('\n');

interface Seen { readonly found: readonly { readonly line: number; readonly what: string | null; readonly mark: string }[]; /** There are more in it. */ readonly cut: boolean }
interface Looker { in(file: string, raw: string, own: OwnTexts): Promise<{ readonly found: readonly KeyAt[]; readonly cut: boolean }>; end(): Promise<unknown> }
function looker(): Looker {
    const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { shapes: KEY_SHAPES.map(([what, shape]) => [what, shape.source, shape.flags]), most: MOST_KEYS, newline: '\n' } });
    let broken: Error | null = null, waits: { readonly done: (seen: Seen) => void; readonly not: (error: Error) => void } | null = null;
    const fail = (error: Error): void => { broken = error; waits?.not(error); waits = null; };
    worker.on('message', (seen: Seen) => { waits?.done(seen); waits = null; });
    worker.on('error', fail);
    worker.on('exit', () => fail(new Error('the look was ended')));
    return {
        in: async (file, raw, own) => {
            // A file in UTF-16 reads the same without its zeros.
            const text = raw.includes('\0') ? raw.replaceAll('\0', '') : raw;
            const { found, cut } = await new Promise<Seen>((done, not) => { if (broken) { not(broken); return; } waits = { done, not }; worker.postMessage({ text, own: own(text) }); });
            return { cut, found: found.map(({ line, what, mark }) => (what === null ? { file, line, what: 'the sign-in Genie uses here', mark, own: true } : { file, line, what, mark, own: false })) };
        },
        end: () => worker.terminate(),
    };
}

/** git in a folder of Genie's own that has this one commit, and the folder. */
export interface AtCommit { readonly cwd: string; git(args: readonly string[], input?: string): Promise<string> }
/** The commit is fetched from the repository itself, used, and removed again, whatever happens. Thrown: it could not be read. */
export async function atCommit<T>(folder: string, { url, commit }: { readonly url: string; readonly commit: string }, work: (at: AtCommit) => Promise<T>, run: RunGit = withGit, env: NodeJS.ProcessEnv = {}): Promise<T> {
    await mkdir(folder, { recursive: true });
    const cwd = await mkdtemp(join(folder, 'look-'));
    const all = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', GIT_ALLOW_PROTOCOL: 'https:ssh', GIT_CEILING_DIRECTORIES: folder, ...env };
    const git = (args: readonly string[], input?: string): Promise<string> => run(args, { cwd, env: all, ...(input === undefined ? {} : { input }) });
    try {
        await git(['init', '--quiet', '--bare', '--template=', '.']);
        await git(['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', 'fetch', '--quiet', '--depth=1', '--no-tags', '--no-recurse-submodules', '--', url, commit]);
        return await work({ cwd, git });
    } finally {
        await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    }
}

/** What is in these files, some of them at a time. */
export async function readBlobs({ git }: AtCommit, blobs: readonly Blob[], each: (blob: Blob, text: string) => void | Promise<void>): Promise<void> {
    for (const part of inParts(blobs)) {
        // Split at a word made for this one reading: sizes are of bytes, and what comes back is text.
        const word = `genie-${randomUUID()}`, text = await git(['cat-file', `--batch=${word} %(objectname)`], part.map((b) => `${b.id}\n`).join(''));
        const files = text.split(`${word} `).slice(1);
        if (files.length !== part.length || files.some((f, i) => !f.startsWith(part[i]!.id))) throw new Error('not every file was read');
        for (const [i, blob] of part.entries()) await each(blob, files[i]!.slice(blob.id.length + 1));
    }
}

/** Every file of one commit. Thrown: it could not be read. More than anybody goes through: `tooMany`, and of the found ones only the account's own sign-in counts. */
export async function keysAtCommit(folder: string, url: string, commit: string, own: OwnTexts, run: RunGit = withGit, env: NodeJS.ProcessEnv = {}): Promise<{ readonly found: readonly KeyAt[]; readonly unread: readonly NotRead[]; readonly tooMany: boolean }> {
    return atCommit(folder, { url, commit }, async (at) => {
        const { blobs, links } = treeOf(await at.git(['ls-tree', '-r', '-l', '-z', '--full-tree', commit])), found: KeyAt[] = [], mine: KeyAt[] = [], unread: NotRead[] = [], eyes = looker();
        let cut = false;
        try {
            await readBlobs(at, blobs, async ({ file, id }, text) => {
                const kept = lfsOf(text);
                if (kept !== null) unread.push({ file, what: 'a file in Git LFS', mark: digest(`lfs ${kept}`) });
                else if (COMPRESSED.test(text) || /[.]br$/i.test(file)) unread.push({ file, what: 'a compressed file', mark: digest(`compressed ${id}`) });
                const seen = await eyes.in(file, text, own);
                cut ||= seen.cut;
                for (const key of seen.found) (key.own ? mine : found).push(key);
                // One text can hold very many, and a repository very many texts: what is over the limit is not gathered.
                if (found.length > MOST_KEYS) { cut = true; found.length = 0; }
            });
        } finally { await eyes.end(); }
        return { found: [...mine, ...found], unread: [...unread, ...links], tooMany: cut };
    }, run, env);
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
            if (own === null) return no('the sign-in Genie uses there could not be read on this computer.');
            let read: Awaited<ReturnType<typeof keysAtCommit>>;
            // git's own words may quote an address with a password.
            try { read = await keysAtCommit(folder, url, commit, own, run, env); } catch (error) { return no(error instanceof GitDidNotAnswer ? 'reading the repository took too long.' : 'the repository could not be read.'); }
            // The account's own sign-in in there comes before all else: nothing lets it pass.
            if (read.tooMany) { const mine = read.found.filter((k) => k.own); return mine.length > 0 ? { looked: true, found: mine.slice(0, MOST_KEYS) } : no(`more than ${MOST_KEYS} places look like a key, too many to show.`); }
            const kept = passed()?.[workspaceId], pass = new Set(Array.isArray(kept) ? kept : []), left = read.found.filter((k) => k.own || !pass.has(k.mark)), unread = read.unread.filter((n) => !pass.has(n.mark));
            // What was found is said, however much could not be looked through.
            if (unread.length > MOST_KEYS) return { looked: true, found: left, unreadMany: { count: unread.length, mark: digest(unread.map((n) => n.mark).sort().join(' ')) } };
            return left.length + unread.length === 0 ? undefined : { looked: true, found: left, ...(unread.length === 0 ? {} : { unread }) };
        },
        letPass: (workspaceId, keys) => {
            if (!keys?.looked) return;
            const all = passed();
            if (all === null) return;
            const marks = [...keys.found.filter((k) => !k.own), ...(keys.unread ?? [])].map((k) => k.mark);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(`${file}.tmp`, JSON.stringify({ ...all, [workspaceId]: [...new Set([...(all[workspaceId] ?? []), ...marks])] }), { mode: 0o600 });
            renameOverSync(`${file}.tmp`, file);
        },
    };
}
