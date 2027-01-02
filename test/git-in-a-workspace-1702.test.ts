import { execFile, execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { nodeEnvelopeFs } from '../src/main/envelope-sites-host.js';
import { CHECKS_UNREAD, checksAhead, checksWait, FETCH_WAITS, FIRST_COMMIT_WAITS, GIT_CONFIG_UNREAD, gitConfigUnread, gitProblemWords, isChecksWait, leftOutAfter, PULL_WAITS, PUSH_WAITS, stageWaits } from '../src/core/withheld.js';
import { analyseFolder } from '../src/main/envelope-fs.js';
import { setGitExecRoute } from '../src/main/git-exec.js';
import { gitAddSubmodule, gitCheckoutSubmodules, gitClone, gitCloneAlone, gitCommit, gitFileStatus, gitFirstCommit, gitInit, gitLogSince, gitPushMain, gitRun, gitSetOrigin, gitShowHead, gitSubmodulesIn, gitTreeStatus } from '../src/main/git-ports.js';
import { checksHeldAt, fileIsTracked, folderGitConfig, GIT_NEEDS_TRUST, gitArgs, gitCommitStaged, gitMayRun, heldMoved, leavesOut, NOTHING_STAGED, notesWaitAt, repositoryAt, setGitReadPolicy, trustAwarePolicy, whileItIsCloned, withheld } from '../src/main/git-read-policy.js';
import { ownTrust } from '../src/main/hosting-trust.js';
import { ProofOfDone, type PendingNote } from '../src/main/proof-of-done.js';
import { noteFile, runGit } from '../src/main/proof-of-done-host.js';
import { repoCommit, repoCreateBranch, repoDiff, repoHead, repoPull, repoPush, repoStage, repoStatus, repoTagRelease, repoUnstage } from '../src/main/repo-git.js';
import { endedWith, execInProcess, streamInProcess } from '../src/main/spawn-exec.js';
import { setExecRoute } from '../src/main/toolchain-runner.js';
import { nodeSaveGit, WorkspaceSave } from '../src/main/workspace-save-host.js';
import { nodeWorkspaceFs } from '../src/main/workspace-fs.js';
import { createWorkspace, removeWorkspace, type WorkspaceOpsPorts } from '../src/main/workspace-ops-host.js';
import { WorkspaceStorage } from '../src/main/workspace-storage-host.js';
import { WorkspaceTrust } from '../src/main/workspace-trust-host.js';

/**
 * GIT IN A WORKSPACE, WITH THE PERSON'S YES AND WITHOUT IT (Tynn #1702): through the real functions and the real git.
 */
const slash = (p: string) => p.split(sep).join('/');
const ODD = "a [1] é's (x)";
let root = '', ran = '', n = 0;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const program = (name: string, exit: number) => { const at = `${root}/${name}.sh`; writeFileSync(at, `#!/bin/sh\necho ${name} >> '${ran}'\nexit ${exit}\n`); chmodSync(at, 0o755); return at; };
const HOOKS = ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'post-checkout', 'post-merge', 'pre-push', 'reference-transaction', 'post-index-change'];
/** Those that only come after a command. */
const FOLLOW = ['post-checkout', 'post-merge', 'post-index-change'];
const hooks = (at: string, says: string, names = HOOKS) => { mkdirSync(at, { recursive: true }); for (const h of names) { writeFileSync(`${at}/${h}`, `#!/bin/sh\necho ${says}:${h} >> '${ran}'\nexit 0\n`); chmodSync(`${at}/${h}`, 0o755); } };
const heard = (): string[] => (existsSync(ran) ? [...new Set(readFileSync(ran, 'utf8').trim().split('\n').map((l) => l.trim()))].sort() : []);
const older = (p: string) => { const t = new Date(Date.now() - 60_000); utimesSync(p, t, t); };
const origin = (name: string) => { const at = `${root}/${name}`; mkdirSync(`${at}/docs`, { recursive: true }); git(at, 'init', '-q'); writeFileSync(`${at}/readme.md`, `# ${name}\n`); writeFileSync(`${at}/docs/plan.md`, 'plan\n'); git(at, 'add', '-A'); git(at, 'commit', '-qm', 'first'); return at; };
/** Really unreadable until the answer is called: another program holds it alone (Windows), or it may not be read (elsewhere). */
async function holdFile(path: string): Promise<() => Promise<void>> {
    if (process.platform !== 'win32') { chmodSync(path, 0o200); return async () => { chmodSync(path, 0o600); }; }
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$f=[IO.File]::Open('${path}','Open','ReadWrite','None'); [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine(); $f.Close()`], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    await new Promise<void>((done, fail) => { child.once('exit', () => { fail(new Error('it was not held')); }); child.stdout.once('data', () => { done(); }); });
    return () => new Promise<void>((done) => { child.removeAllListeners('exit'); child.once('exit', () => { done(); }); child.stdin.end('\n'); });
}
const kept: Record<string, string | undefined> = {};

beforeAll(() => {
    root = slash(mkdtempSync(join(tmpdir(), 'own-repo-'))); ran = `${root}/ran.txt`;
    writeFileSync(`${root}/config`, '[user]\n\tname = Test\n\temail = test@example.test\n[protocol "file"]\n\tallow = always\n[core]\n\tautocrlf = false\n[init]\n\tdefaultBranch = main\n[advice]\n\taddEmbeddedRepo = false\n');
    writeFileSync(`${root}/config-inside`, `${readFileSync(`${root}/config`, 'utf8')}[submodule]\n\trecurse = true\n[push]\n\trecurseSubmodules = on-demand\n[fetch]\n\trecurseSubmodules = true\n`);
    writeFileSync(`${root}/config-diff`, `${readFileSync(`${root}/config`, 'utf8')}[diff]\n\tsubmodule = diff\n`);
    for (const [k, v] of Object.entries({ GIT_CONFIG_GLOBAL: `${root}/config`, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' })) { kept[k] = process.env[k]; process.env[k] = v; }
    const inner = origin('inner'), top = origin('top');
    git(top, 'submodule', '--quiet', 'add', inner, 'sub'); git(top, 'commit', '-qm', 'sub');
    git(root, 'clone', '-q', top, 'copy'); const copy = `${root}/copy`;
    git(copy, 'submodule', '--quiet', 'update', '--init');
    // One git has in its list only, in a folder with a name that means something in a path pattern.
    git(copy, 'clone', '-q', inner, `docs/${ODD}`); git(copy, 'add', `docs/${ODD}`); git(copy, 'commit', '-qm', 'odd');
    // The remotes have gone on, so there is something to fetch in both.
    for (const at of [inner, top]) { writeFileSync(`${at}/later.md`, 'later\n'); git(at, 'add', '-A'); git(at, 'commit', '-qm', 'later'); }
    git(`${top}/sub`, 'pull', '-q'); git(top, 'add', 'sub'); git(top, 'commit', '-qm', 'on'); git(top, 'config', 'receive.denyCurrentBranch', 'ignore');
}, 120_000);
afterAll(() => { for (const [k, v] of Object.entries(kept)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }, 120_000);
afterEach(() => { setGitReadPolicy(null); });

/** Two programs the repository inside names, since Genie turns the first setting off for every git it starts, and that goes on into the gits that one starts: a filter is run by whatever reads a file there. */
const alarmed = (at: string, r: string) => {
    git(`${at}/${r}`, 'config', 'core.fsmonitor', program('inner', 1)); git(`${at}/${r}`, 'config', 'filter.inner.clean', program('inner', 1));
    const own = r === 'sub' ? `${at}/.git/modules/sub` : `${at}/${r}/.git`; mkdirSync(`${own}/info`, { recursive: true }); writeFileSync(`${own}/info/attributes`, '* filter=inner\n');
};
/** A fresh copy of the workspace. {@link heard} says what was heard of it. */
const work = (which: 'inner' | 'hooks' | 'both' | 'after' | 'quiet' = 'both'): string => {
    const at = `${root}/w${n++}/work`; cpSync(`${root}/copy`, at, { recursive: true, preserveTimestamps: true });
    if (which === 'inner' || which === 'both' || which === 'after') for (const r of ['sub', `docs/${ODD}`]) { alarmed(at, r); older(`${at}/${r}/readme.md`); }
    if (which === 'hooks' || which === 'both') hooks(`${at}/.git/hooks`, 'top');
    if (which === 'after') hooks(`${at}/.git/hooks`, 'top', FOLLOW);
    older(`${at}/readme.md`); rmSync(ran, { force: true });
    return at;
};
const untrusted = () => setGitReadPolicy(trustAwarePolicy(() => false));
const trusted = () => setGitReadPolicy(trustAwarePolicy(() => true));
const save = nodeSaveGit();
const said = (r: unknown): string => (typeof r === 'object' && r !== null && 'error' in r ? String(r.error) : typeof r === 'object' && r !== null && 'reason' in r ? String(r.reason) : '');

/** Genie's own trust over two workspaces, and what it tells the window. */
const named = (everyMs: number, one?: string, far = false) => {
    const at = one ?? work('quiet'), plain = origin(`plain${n++}`), book = { carried: [] as string[], workspaces: {} as Record<string, string> };
    if (one === undefined) git(at, 'remote', 'set-url', 'origin', 'https://example.test/x.git');
    if (far) git(plain, 'remote', 'add', 'origin', `${plain}-far`);
    const own = ownTrust({
        workspaces: () => [{ id: 'one', path: at }, { id: 'two', path: plain }], readText: nodeEnvelopeFs().readText, watchFolders: false, everyMs,
        envelopeSites: { trustRecord: () => book, recordWorkspace: async (id: string, hash: string) => { book.workspaces[id] = hash; }, forgetWorkspaceTrust: async (id: string) => { delete book.workspaces[id]; }, approveSites: async () => {} },
    });
    let told = 0; own.api.onLeavingOut!(() => { told++; });
    const said = (times: number, ...of: string[]) => vi.waitFor(() => { expect([told, own.api.leavingOut!().map((l) => `${l.workspaceId}:${l.what.join('+')}`)]).toEqual([times, of]); }, { timeout: 30_000, interval: 50 });
    return { own, plain, said };
};

/** Lets git go to a folder all the same, as the person's own environment can: for what else a fetch or a pull does. */
const fromFolder = async <T>(run: () => Promise<T>): Promise<T> => { process.env['GIT_ALLOW_PROTOCOL'] = 'file'; try { return await run(); } finally { delete process.env['GIT_ALLOW_PROTOCOL']; } };
const NO_AUTH = { config: [], secrets: [] };
const CALLS: ReadonlyArray<readonly [string, (at: string) => Promise<unknown>]> = [
    ['gitTreeStatus', (at) => gitTreeStatus(at)],
    ['gitFileStatus of a file', (at) => gitFileStatus(at, 'readme.md')],
    ['gitFileStatus of a repository inside', (at) => gitFileStatus(at, 'sub')],
    ['gitFileStatus of a file inside it', (at) => gitFileStatus(at, 'sub/readme.md')],
    ['gitShowHead', (at) => gitShowHead(at, 'readme.md')],
    ['gitLogSince', (at) => gitLogSince(at, 0)],
    ['fileIsTracked', (at) => fileIsTracked(at, 'readme.md')],
    ['repoStatus', (at) => repoStatus(at, '.')],
    ['repoDiff', (at) => repoDiff(at, '.', '.', false)],
    ['repoDiff of a repository inside', (at) => repoDiff(at, '.', 'sub', false)],
    ['repoDiff, staged', (at) => repoDiff(at, '.', '.', true)],
    ['repoHead', (at) => repoHead(at, '.')],
    ['the fetch before a save', (at) => fromFolder(() => save.fetchUpstream(at))],
    ['the storage page', (at) => new WorkspaceStorage().measure(at, { chatFiles: [] })],
    ['proof notes', (at) => runGit(at, ['notes', '--ref=proof-of-done', 'add', '-f', '-m', 'x', 'HEAD'])],
    ['repoStage', (at) => { writeFileSync(`${at}/readme.md`, 'new\n'); return repoStage(at, '.', ['readme.md']); }],
    ['repoStage of a folder', (at) => { writeFileSync(`${at}/docs/plan.md`, 'new\n'); return repoStage(at, '.', ['docs']); }],
    ['repoStage of everything', (at) => { writeFileSync(`${at}/readme.md`, 'new\n'); return repoStage(at, '.', ['.']); }],
    ['repoStage of a repository inside', (at) => repoStage(at, '.', ['sub'])],
    ['repoUnstage', (at) => repoUnstage(at, '.', ['readme.md', 'sub'])],
    ['repoCommit', async (at) => { writeFileSync(`${at}/readme.md`, 'new\n'); await repoStage(at, '.', ['readme.md']); return repoCommit(at, '.', 'x'); }],
    ['repoCommit, nothing staged', (at) => repoCommit(at, '.', 'x')],
    ['gitCommit', (at) => { writeFileSync(`${at}/readme.md`, 'new\n'); return gitCommit(at, 'x'); }],
    ['repoCreateBranch', (at) => repoCreateBranch(at, '.', 'b1')],
    ['repoPull', (at) => fromFolder(() => repoPull(at, '.'))],
    ['repoPush', (at) => repoPush(at, '.')],
    ['repoTagRelease', (at) => repoTagRelease(at, '.', 't1', {})],
    ['worktree repair, after a move', (at) => gitRun(at, ['worktree', 'repair'])],
    // What Genie does while it makes a workspace, in a folder where somebody else was first.
    ['gitInit', (at) => gitInit(at)],
    ['gitFirstCommit', (at) => { writeFileSync(`${at}/readme.md`, 'new\n'); return gitFirstCommit(at, 'x'); }],
    ['gitSetOrigin', (at) => { git(at, 'remote', 'remove', 'origin'); rmSync(ran, { force: true }); return gitSetOrigin(at, 'https://example.test/x.git'); }],
    ['the first push', (at) => gitPushMain(at)],
    ['gitAddSubmodule beside the others', (at) => gitAddSubmodule(at, `${root}/inner`, 'more', null, undefined, true)],
    ['gitAddSubmodule where one is', (at) => gitAddSubmodule(at, `${root}/inner`, 'sub', null, undefined, true)],
    ['gitCheckoutSubmodules', (at) => gitCheckoutSubmodules(at, NO_AUTH)],
    ['gitSubmodulesIn', (at) => gitSubmodulesIn(at)],
    ['gitClone over it', (at) => gitClone(`${root}/inner`, at)],
    ['gitCloneAlone over it', (at) => gitCloneAlone(`${root}/inner`, at, NO_AUTH)],
];

describe('without the yes', () => {
    it.each(CALLS)('%s: nothing is heard', async (_what, call) => {
        const at = work(); untrusted();
        await call(at).catch(() => {});
        expect(heard()).toEqual([]);
    }, 60_000);

    // Where nothing of the repository can stop it, the command itself runs.
    it.each(CALLS)('%s: nor where it does not wait', async (_what, call) => {
        const at = work('after'); untrusted(); const waited = vi.fn();
        expect(isChecksWait(said(await call(at).catch((error: Error) => { waited(error.message); })))).toBe(false); for (const [why] of waited.mock.calls) expect(isChecksWait(why)).toBe(false);
        expect(heard()).toEqual([]);
    }, 60_000);

    it.each(CALLS)('%s: nor with the second config', async (_what, call) => {
        const at = work('after'); untrusted(); process.env['GIT_CONFIG_GLOBAL'] = `${root}/config-inside`;
        try { await call(at).catch(() => {}); } finally { process.env['GIT_CONFIG_GLOBAL'] = `${root}/config`; }
        expect(heard()).toEqual([]);
    }, 60_000);

    // The same with the third config.
    it.each([
        ['repoDiff', false, (at: string) => repoDiff(at, '.', '.', false)],
        ['repoDiff of a repository inside', false, (at: string) => repoDiff(at, '.', 'sub', false)],
        ['repoDiff, staged', true, (at: string) => repoDiff(at, '.', '.', true)],
        ['repoDiff of a repository inside, staged', true, (at: string) => repoDiff(at, '.', 'sub', true)],
        ['repoCommit of what is staged', true, (at: string) => repoCommit(at, '.', 'x')],
        ['repoStage of everything', false, (at: string) => repoStage(at, '.', ['.'])],
    ] as const)('%s: nor with the third config', async (what, staged, call) => {
        const at = work('quiet'), sub = `${at}/sub`, own = slash(git(sub, 'rev-parse', '--absolute-git-dir').trim());
        writeFileSync(`${sub}/readme.md`, 'on\n'); git(sub, 'commit', '-qam', 'on'); if (staged) git(at, 'add', 'sub');
        git(sub, 'config', 'diff.x.command', program('inner-diff', 0)); mkdirSync(`${own}/info`, { recursive: true }); writeFileSync(`${own}/info/attributes`, '* diff=x\n');
        let answer: unknown, control: string[]; process.env['GIT_CONFIG_GLOBAL'] = `${root}/config-diff`;
        try {
            git(at, 'diff', ...(staged ? ['--cached'] : [])); control = heard(); rmSync(ran, { force: true });
            untrusted(); answer = await call(at);
        } finally { process.env['GIT_CONFIG_GLOBAL'] = `${root}/config`; }
        expect(control).toContain('inner-diff'); expect(heard()).toEqual([]);
        if (what.startsWith('repoDiff')) expect(answer).toEqual({ ok: true, value: { patch: expect.stringMatching(/^-Subproject commit [0-9a-f]+\n[+]Subproject commit [0-9a-f]+$/m) } });
    }, 60_000);

    it('a workspace can be made whole, with its repositories, and cloned again', async () => {
        const at = `${root}/new${n++}/work`, far = `${root}/far${n++}`; mkdirSync(at, { recursive: true }); git(root, 'init', '-q', '--bare', far); git(root, 'clone', '-q', '--bare', `${root}/inner`, `${far}-bare`);
        untrusted(); writeFileSync(`${at}/readme.md`, 'mine\n');
        await gitFirstCommit(at, 'first');
        expect(await gitAddSubmodule(at, `${root}/inner`, 'repos/one', null, undefined, true)).toBe('main');
        expect(await gitAddSubmodule(at, `${far}-bare`, 'repos/two', 'main', undefined, true)).toBe('main');
        await gitCommit(at, 'second');
        expect(git(at, 'log', '--format=%s').trim().split('\n')).toEqual(['second', 'first']);
        expect(git(at, 'status', '--porcelain')).toBe('');
        await gitSetOrigin(at, far); expect(git(at, 'remote', 'get-url', 'origin').trim()).toBe(far);
        git(at, 'push', '-q', 'origin', 'main');
        const again = `${root}/again${n++}/work`; await gitCloneAlone(far, again, NO_AUTH);
        expect((await gitSubmodulesIn(again)).map((s) => s.path).sort()).toEqual(['repos/one', 'repos/two']);
        await gitCheckoutSubmodules(again, NO_AUTH);
        expect(['repos/one', 'repos/two'].map((r) => existsSync(`${again}/${r}/readme.md`))).toEqual([true, true]);
        // Once they are there it is not done again.
        await expect(gitCheckoutSubmodules(again, NO_AUTH)).rejects.toThrow(GIT_NEEDS_TRUST);
        const whole = `${root}/again${n++}/work`; await gitClone(far, whole);
        expect(existsSync(`${whole}/repos/two/readme.md`)).toBe(true);
    }, 120_000);

    it.each([['without the yes', untrusted], ['with it', trusted]] as const)('a new repository’s branch is written down, and none where its source stands on none, %s', async (_when, set) => {
        const at = work('quiet'), loose = `${root}/loose${n++}`, other = `${root}/other${n++}`;
        git(root, 'clone', '-q', '--bare', `${root}/inner`, loose); git(loose, 'update-ref', '--no-deref', 'HEAD', git(loose, 'rev-parse', 'HEAD~1').trim());
        git(root, 'clone', '-q', '--bare', `${root}/inner`, other); git(other, 'branch', '-m', 'main', 'team/next'); set();
        const add = (url: string, to: string) => gitAddSubmodule(at, url, to, null, undefined, true), written = (to: string) => { try { return git(at, 'config', '-f', '.gitmodules', `submodule.${to}.branch`).trim(); } catch { return null; } };
        expect([await add(other, 'repos/next'), written('repos/next')]).toEqual(['team/next', 'team/next']);
        expect([await add(loose, 'repos/loose'), written('repos/loose')]).toEqual([null, null]);
    }, 60_000);

    it('one that is there, or that git has kept, is not brought again', async () => {
        const add = (at: string) => gitAddSubmodule(at, `${root}/inner`, 'sub', null, undefined, true), again = (at: string) => gitCheckoutSubmodules(at, NO_AUTH);
        const kept = work('quiet'), here = work('quiet'); expect(existsSync(`${kept}/.git/modules/sub`)).toBe(true); untrusted();
        // Kept in git's own folder, its files gone; and the other way round.
        rmSync(`${kept}/sub`, { recursive: true, force: true }); rmSync(`${here}/.git/modules`, { recursive: true, force: true });
        // And no other repository among its files, which would be a reason of its own.
        rmSync(`${kept}/docs/${ODD}`, { recursive: true, force: true });
        for (const at of [kept, here]) for (const bring of [add, again]) await expect(bring(at)).rejects.toThrow(GIT_NEEDS_TRUST);
        expect(existsSync(`${kept}/sub`)).toBe(false);
    }, 60_000);

    /** A workspace with a repository in it, and one in that, as Genie clones it: its own functions, one after the other. */
    const arrive = async (at: string) => {
        const mid = origin(`mid${n++}`), whole = origin(`whole${n++}`);
        git(mid, 'submodule', '--quiet', 'add', `${root}/inner`, 'deep/leaf'); git(mid, 'commit', '-qm', 'leaf');
        for (const to of ['repos/mid', 'repos/other']) git(whole, 'submodule', '--quiet', 'add', mid, to); git(whole, 'commit', '-qm', 'mid');
        await gitCloneAlone(whole, at, NO_AUTH);
    };
    const mapped = (p: string) => gitSubmodulesIn(p).then((all) => all.map((s) => s.path).sort());

    it('a workspace that arrives comes with the repositories in it, level by level', async () => {
        const at = `${root}/arrives${n++}/work`; untrusted(); await arrive(at);
        const levels: string[][] = [];
        await whileItIsCloned(at, async () => { for (const next of [at, `${at}/repos/mid`]) { levels.push(await mapped(next)); await gitCheckoutSubmodules(next, NO_AUTH); } levels.push(await mapped(`${at}/repos/mid/deep/leaf`)); });
        expect(levels).toEqual([['repos/mid', 'repos/other'], ['deep/leaf'], []]);
        expect(readFileSync(`${at}/repos/mid/deep/leaf/readme.md`, 'utf8')).toBe('# inner\n');
    }, 120_000);

    it('there it goes only where git itself put the repository, by its real place, and with no other key', async () => {
        const at = `${root}/arrives${n++}/work`, inner = `${at}/repos/mid`, config = `${at}/.git/modules/repos/mid/config`; untrusted(); await arrive(at); await gitCheckoutSubmodules(at, NO_AUTH);
        const set = (...args: string[]) => git(root, 'config', '--file', config, ...args), own = git(root, 'config', '--file', config, 'core.worktree').trim();
        const goes = () => mapped(inner).then(() => true, (e: Error) => { expect(e.message).toBe(GIT_NEEDS_TRUST); return false; });
        await whileItIsCloned(at, async () => {
            expect(await goes()).toBe(true);
            set('core.fsmonitor', program('inner', 1)); rmSync(ran, { force: true });
            expect(await goes()).toBe(false); expect(heard()).toEqual([]); set('--unset', 'core.fsmonitor');
            // Another key with the very value git wrote for this one.
            set('core.sshCommand', own); expect(await goes()).toBe(false); set('--unset', 'core.sshCommand');
            // Another repository of this clone, the waiting folder, a place above it, one elsewhere, none; and a way there over a link.
            const link = `${root}/link${n++}`; symlinkSync(`${at}/repos/other`, link, 'junction');
            for (const to of [own.replace('mid', 'other'), at, own.replace('/repos/mid', ''), root, `${root}/top`, `${root}/not-there`, link]) { set('core.worktree', to); expect([to, await goes()]).toEqual([to, false]); }
            const itself = `${root}/link${n++}`; symlinkSync(inner, itself, 'junction'); set('core.worktree', itself); expect(await goes()).toBe(true);
            // Its files kept outside this clone: the line leads home, and the repository is not this clone's.
            set('core.worktree', inner); cpSync(`${at}/.git/modules/repos/mid`, `${root}/away${n}`, { recursive: true }); const says = readFileSync(`${inner}/.git`, 'utf8');
            // Hidden on Windows, where such a file is not written over.
            const named = (text: string) => { rmSync(`${inner}/.git`); writeFileSync(`${inner}/.git`, text); };
            named(`gitdir: ${root}/away${n++}\n`); expect(await goes()).toBe(false); named(says);
            set('core.worktree', own); expect(await goes()).toBe(true);
        });
    }, 120_000);

    it('there it goes only while that clone runs: no other one, none after it, however it ended', async () => {
        const at = `${root}/arrives${n++}/work`, beside = `${root}/arrives${n++}/work`, all = [`${at}/repos/mid`, `${beside}/repos/mid`]; untrusted();
        for (const one of [at, beside]) { await arrive(one); await gitCheckoutSubmodules(one, NO_AUTH); }
        const goes = () => Promise.all(all.map((p) => mapped(p).then(() => true, () => false)));
        expect(await goes()).toEqual([false, false]);
        await whileItIsCloned(at, async () => {
            expect(await goes()).toEqual([true, false]);
            await whileItIsCloned(beside, async () => { expect(await goes()).toEqual([true, true]); });
            expect(await goes()).toEqual([true, false]);
            // A Genie that starts while the other one's clone is not over, as after a sudden end.
            vi.resetModules(); const next = await import('../src/main/git-read-policy.js'); next.setGitReadPolicy(next.trustAwarePolicy(() => false));
            expect([await next.gitMayRun(at), await next.gitMayRun(all[0]!)]).toEqual([true, false]);
        });
        expect(await goes()).toEqual([false, false]);
        await expect(whileItIsCloned(at, () => Promise.reject(new Error('the line broke')))).rejects.toThrow('the line broke');
        expect(await goes()).toEqual([false, false]);
        // At its place it is a workspace like another.
        await whileItIsCloned(at, async () => { renameSync(at, `${at}-there`); await expect(mapped(`${at}-there/repos/mid`)).rejects.toThrow(GIT_NEEDS_TRUST); });
    }, 120_000);

    it('a workspace that is moved keeps its yes on the way, and one without it gets none', async () => {
        const at = work('quiet'), to = `${root}/moved${n++}/in`; git(at, 'config', 'gc.auto', '0'); cpSync(at, to, { recursive: true });
        const book = { carried: [] as string[], workspaces: { one: 'yes', two: 'yes' } as Record<string, string> };
        // Its new folder lies in another workspace, which has the yes.
        const genie = () => ownTrust({ workspaces: () => [{ id: 'one', path: at, asleep: true }, { id: 'two', path: join(to, '..') }], readText: nodeEnvelopeFs().readText, watchFolders: false, everyMs: 3_600_000,
            envelopeSites: { trustRecord: () => book, recordWorkspace: async () => {}, forgetWorkspaceTrust: async () => {}, approveSites: async () => {} } });
        const repair = () => gitRun(to, ['worktree', 'repair']), refused = () => expect(repair()).rejects.toThrow(GIT_NEEDS_TRUST);
        let own = genie();
        try {
            expect(await repair()).toBe(''); delete book.workspaces['two']; await refused();
            const moved = (id = 'one', folder = to) => own.api.whileMoved!(id, folder, repair);
            expect(await moved()).toBe(''); await refused();
            await expect(own.api.whileMoved!('one', to, () => Promise.reject(new Error('called off')))).rejects.toThrow('called off'); await refused();
            await expect(moved('nobody')).rejects.toThrow(GIT_NEEDS_TRUST); await expect(moved('one', `${to}-other`)).rejects.toThrow(GIT_NEEDS_TRUST);
            // Genie ended in between: the next one knows of no move.
            await own.api.whileMoved!('one', to, async () => { const next = genie(); await refused(); await next.close(); }); await own.close(); own = genie(); await refused();
            // Without the yes there is none on the way either, whatever lies around the new folder.
            book.workspaces = { two: 'yes' }; await expect(moved()).rejects.toThrow(GIT_NEEDS_TRUST); expect(own.api.durable('one')).toBe(false);
        } finally { await own.close(); }
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/whileMoved[^\n]*[\n][^\n]*itsYes[(][(][)] => fixGitPaths[(]/);
    }, 60_000);

    it('the arguments are the same, whatever the person’s own config says', async () => {
        const at = work('quiet'); untrusted();
        for (const args of [['switch', '-c', 'x'], ['restore', '--staged', '--', 'readme.md'], ['reset', '--quiet'], ['push', 'origin', 'HEAD'], ['pull', '--ff-only'], ['fetch']]) expect((await gitArgs(at, args))![0].join(' '), args[0]).toContain('-c submodule.recurse=false ');
        for (const args of [['push', 'origin', 'HEAD'], ['pull', '--ff-only'], ['fetch']]) expect((await gitArgs(at, args))![0], args[0]).toContain('--no-recurse-submodules');
    }, 60_000);

    it('a new one may lie in a repository of any kind', async () => {
        const at = work('quiet'); git(at, 'config', 'core.fsmonitor', program('inner', 1)); rmSync(ran, { force: true }); untrusted();
        expect(await gitArgs(at, ['status'])).toBeNull();
        const made = `${at}/new`; mkdirSync(made); writeFileSync(`${made}/a.md`, 'a\n');
        await gitFirstCommit(made, 'first'); await gitCloneAlone(`${root}/inner`, `${at}/cloned`, NO_AUTH);
        expect([git(made, 'log', '--format=%s').trim(), existsSync(`${at}/cloned/readme.md`)]).toEqual(['first', true]);
        expect(heard()).toEqual([]);
    }, 60_000);

    it('and what a person does there still works', async () => {
        const at = work('after'); untrusted();
        writeFileSync(`${at}/readme.md`, 'new\n'); writeFileSync(`${at}/docs/plan.md`, 'new\n');
        expect(await gitTreeStatus(at)).toEqual({ 'readme.md': 'modified', 'docs/plan.md': 'modified' });
        expect(await gitFileStatus(at, 'readme.md')).toBe('modified');
        expect(await repoStage(at, '.', ['docs', 'readme.md'])).toEqual({ ok: true, value: null });
        expect(git(at, 'diff', '--cached', '--name-only').trim().split('\n').sort()).toEqual(['docs/plan.md', 'readme.md']);
        expect(await repoUnstage(at, '.', ['docs/plan.md'])).toEqual({ ok: true, value: null });
        expect(await repoCommit(at, '.', 'mine')).toMatchObject({ ok: true });
        expect(git(at, 'show', '--name-only', '--format=%s', 'HEAD').trim().split('\n').filter(Boolean)).toEqual(['mine', 'readme.md']);
        expect(await repoCreateBranch(at, '.', 'b1')).toEqual({ ok: true, value: null });
        expect(await fromFolder(() => save.fetchUpstream(at))).toEqual({ ok: true });
    }, 60_000);

    it.each([
        ['the fetch before a save', (at: string) => save.fetchUpstream(at)],
        ['a pull', (at: string) => repoPull(at, '.')],
    ])('%s goes into no repository inside, whatever else its settings name', async (_what, run) => {
        const at = work('quiet'), sub = `${at}/sub`; git(at, 'reset', '-q', '--hard', 'origin/main');
        git(sub, 'remote', 'set-url', 'origin', 'ssh://git@example.test/x.git'); git(sub, 'config', 'core.sshCommand', program('inner', 1)); rmSync(ran, { force: true });
        process.env['GIT_ALLOW_PROTOCOL'] = 'file:ssh';
        try {
            expect(() => git(at, 'fetch', '-q', '--recurse-submodules=yes')).toThrow(); expect(heard(), 'CONTROL').toEqual(['inner']); rmSync(ran, { force: true });
            untrusted(); expect(await run(at)).toMatchObject({ ok: true }); expect(heard()).toEqual([]);
        } finally { delete process.env['GIT_ALLOW_PROTOCOL']; }
    }, 60_000);

    it('a pull goes through, and leaves the repositories inside where they are', async () => {
        const at = work('quiet'), was = git(`${at}/sub`, 'rev-parse', 'HEAD'); untrusted();
        git(at, 'reset', '-q', '--hard', 'origin/main'); git(at, 'reset', '-q', '--hard', 'HEAD');
        expect(await fromFolder(() => repoPull(at, '.'))).toEqual({ ok: true, value: null });
        expect(existsSync(`${at}/later.md`)).toBe(true);
        expect(git(`${at}/sub`, 'rev-parse', 'HEAD')).toBe(was);
    }, 60_000);

    it('a status writes nothing, git\u2019s own list included', async () => {
        const at = work('quiet'), was = readFileSync(`${at}/.git/index`); untrusted();
        await gitTreeStatus(at); await repoStatus(at, '.'); await gitFileStatus(at, 'readme.md');
        expect(readFileSync(`${at}/.git/index`).equals(was)).toBe(true);
        trusted(); await repoStatus(at, '.');
        expect(readFileSync(`${at}/.git/index`).equals(was)).toBe(false);
    }, 60_000);

    it('a command nobody has measured is refused, not run', async () => {
        const at = work('quiet'); untrusted();
        for (const args of [['gc'], ['submodule', 'status'], ['checkout', '--', '.'], ['commit', '-m', 'x'], ['-c', 'a.b=c', 'status'], []]) expect(await gitArgs(at, args)).toBeNull();
        await expect(gitRun(at, ['stash'])).rejects.toThrow(GIT_NEEDS_TRUST);
    });

    it('the folder it names cannot be made', async () => {
        const at = work('quiet'); untrusted();
        const place = (await gitArgs(at, ['status']))![0].find((a) => a.startsWith('core.hooksPath='))!.slice('core.hooksPath='.length);
        expect(existsSync(place)).toBe(false);
        expect(() => mkdirSync(place, { recursive: true })).toThrow();
    });
});

describe('with the yes, git runs as git does', () => {
    it('the arguments are the ones asked for', async () => {
        const at = work('quiet'); trusted();
        for (const args of [['status', '--porcelain'], ['commit', '-m', 'x'], ['gc'], ['fetch', '--quiet'], ['add', '--', 'sub']]) expect(await gitArgs(at, args)).toEqual([args]);
    });
    it('a commit does what git does', async () => {
        const at = work('hooks'); trusted(); writeFileSync(`${at}/readme.md`, 'new\n');
        await repoStage(at, '.', ['readme.md']); expect(await repoCommit(at, '.', 'x')).toMatchObject({ ok: true });
        expect(heard()).toEqual(expect.arrayContaining(['top:pre-commit', 'top:commit-msg', 'top:post-commit', 'top:post-index-change', 'top:reference-transaction']));
    }, 60_000);
    it('a commit that is refused is not made', async () => {
        const at = work('hooks'), was = git(at, 'rev-parse', 'HEAD'); trusted(); writeFileSync(`${at}/readme.md`, 'new\n'); writeFileSync(`${at}/.git/hooks/pre-commit`, '#!/bin/sh\nexit 1\n');
        await repoStage(at, '.', ['readme.md']); expect(await repoCommit(at, '.', 'x')).toMatchObject({ ok: false });
        expect(git(at, 'rev-parse', 'HEAD')).toBe(was);
    }, 60_000);
    it('a push does what git does', async () => {
        const at = work('hooks'); trusted(); git(at, '-c', `core.hooksPath=${root}/none`, 'switch', '-q', '-c', `mine-${n}`); rmSync(ran, { force: true });
        expect(await repoPush(at, '.')).toMatchObject({ ok: true });
        expect(heard()).toContain('top:pre-push');
    }, 60_000);
    it('the repositories inside are looked at', async () => {
        const at = work('inner'); trusted();
        await repoStatus(at, '.');
        expect(heard()).toEqual(['inner']);
        writeFileSync(`${at}/sub/readme.md`, 'changed inside\n');
        expect(await gitTreeStatus(at)).toMatchObject({ sub: 'modified' });
    }, 60_000);
    it('the person’s own config holds', async () => {
        const at = work('quiet'), was = git(`${at}/sub`, 'rev-parse', 'HEAD'); git(at, 'reset', '-q', '--hard', 'origin/main'); trusted(); process.env['GIT_CONFIG_GLOBAL'] = `${root}/config-inside`;
        try { expect(await fromFolder(() => repoPull(at, '.'))).toEqual({ ok: true, value: null }); } finally { process.env['GIT_CONFIG_GLOBAL'] = `${root}/config`; }
        expect(git(`${at}/sub`, 'rev-parse', 'HEAD')).not.toBe(was);
    }, 60_000);
});

describe('a commit', () => {
    it('with nothing staged says so, and makes none', async () => {
        const at = work('after'), was = git(at, 'rev-parse', 'HEAD'); untrusted();
        expect(await repoCommit(at, '.', 'x')).toEqual({ ok: false, error: NOTHING_STAGED });
        expect(git(at, 'rev-parse', 'HEAD')).toBe(was);
    });
    it('that finishes a merge is made, also when the merge changes nothing', async () => {
        const at = work('quiet');
        git(at, 'checkout', '-q', '-b', 'other'); writeFileSync(`${at}/other.md`, 'x\n'); git(at, 'add', 'other.md'); git(at, 'commit', '-qm', 'other'); git(at, 'checkout', '-q', 'main');
        writeFileSync(`${at}/mine.md`, 'x\n'); git(at, 'add', 'mine.md'); git(at, 'commit', '-qm', 'mine'); git(at, 'merge', '-q', '--no-commit', '-s', 'ours', 'other');
        untrusted();
        expect(await repoCommit(at, '.', 'merged')).toMatchObject({ ok: true });
        expect(git(at, 'log', '-1', '--format=%P').trim().split(' ')).toHaveLength(2);
    }, 60_000);
    it('whose staging went away meanwhile leaves no empty commit', async () => {
        const at = work('after'), was = git(at, 'rev-parse', 'HEAD'); writeFileSync(`${at}/readme.md`, 'new\n'); git(at, 'add', 'readme.md'); rmSync(ran, { force: true }); untrusted();
        await expect(gitCommitStaged(at, ['--quiet', '-m', 'x'], async (args) => { git(at, '-c', `core.hooksPath=${root}/none`, 'reset', '-q'); git(at, ...args); })).rejects.toThrow(NOTHING_STAGED);
        expect(git(at, 'rev-parse', 'HEAD')).toBe(was);
        expect(readFileSync(`${at}/readme.md`, 'utf8')).toBe('new\n');
        expect(heard()).toEqual([]);
    }, 60_000);
    it('the first one of a folder, too: none is left when its staging went away', async () => {
        const at = `${root}/w${n++}`; mkdirSync(at); git(at, 'init', '-q'); writeFileSync(`${at}/a.md`, 'a\n'); git(at, 'add', 'a.md'); untrusted();
        await expect(gitCommitStaged(at, ['--quiet', '-m', 'x'], async (args) => { git(at, 'rm', '-q', '--cached', 'a.md'); git(at, ...args); })).rejects.toThrow(NOTHING_STAGED);
        expect(() => git(at, 'rev-parse', '--verify', '-q', 'HEAD')).toThrow();
    }, 60_000);
    it('of a new workspace is made as ever', async () => {
        const at = `${root}/w${n++}`; mkdirSync(at); writeFileSync(`${at}/a.md`, 'a\n'); untrusted();
        await gitFirstCommit(at, 'first');
        expect(git(at, 'ls-tree', '--name-only', 'HEAD').trim()).toBe('a.md');
    }, 60_000);
    it('of Genie’s own takes what is new, a new repository with it, and stops at one that has moved on: it is never left out without a word', async () => {
        const at = work('after'); untrusted();
        writeFileSync(`${at}/new.md`, 'x\n'); git(at, 'clone', '-q', `${root}/inner`, 'fresh'); rmSync(ran, { force: true });
        await gitCommit(at, 'all');
        expect(git(at, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort()).toEqual(['fresh', 'new.md']);
        writeFileSync(`${at}/more.md`, 'x\n'); git(`${at}/docs/${ODD}`, 'commit', '-q', '--allow-empty', '-m', 'on'); rmSync(ran, { force: true });
        await expect(gitCommit(at, 'all')).rejects.toThrow(stageWaits([`docs/${ODD}`], false));
        expect(git(at, 'diff', '--cached', '--name-only').trim()).toBe('');
        expect(heard()).toEqual([]);
    }, 60_000);
});

describe('what is staged is what was named', () => {
    it('a name that is a pattern stands for itself', async () => {
        const at = work('quiet'); untrusted(); writeFileSync(`${at}/[ab].md`, 'x\n'); writeFileSync(`${at}/a.md`, 'x\n');
        expect(await repoStage(at, '.', ['[ab].md'])).toEqual({ ok: true, value: null });
        expect(git(at, 'diff', '--cached', '--name-only').trim()).toBe('[ab].md');
    });
    it('no other way of naming one gets there', async () => {
        const at = work(); untrusted();
        for (const path of ['sub', 'sub/', './sub', 'docs/../sub', 'SUB', 'sub/readme.md', `docs/${ODD}`]) expect(await repoStage(at, '.', [path]), path).toEqual({ ok: false, error: stageWaits([path.startsWith('docs/a') ? path : 'sub'], false) });
        for (const path of ['../work', `${at}/sub`, '']) expect(await repoStage(at, '.', [path]), path).toEqual({ ok: false, error: GIT_NEEDS_TRUST });
        expect(await gitArgs(at, ['add', 'sub'])).toBeNull();
        expect(await gitArgs(at, ['rm', '-r', '--cached', '--', '.'])).toBeNull();
        expect(await gitArgs(at, ['rm', '-r', '--cached', '--', 'readme.md'])).not.toBeNull();
        expect(heard()).toEqual([]);
    }, 60_000);
});

/** Its remote is a folder on this machine, and there is something to push. */
const farAway = (at: string, address = (p: string) => p) => { const far = `${root}/w${n++}-far`; git(root, 'clone', '-q', '--bare', `${root}/top`, far); git(at, 'remote', 'set-url', 'origin', address(far)); git(at, 'fetch', '-q'); git(at, 'reset', '-q', '--hard', 'origin/main'); git(at, 'commit', '-q', '--allow-empty', '-m', 'mine'); return far; };

/** One check in a repository's own place for them: it writes down that it ran, and ends with `exit`. */
const check = (dir: string, name: string, exit = 0) => { mkdirSync(dir, { recursive: true }); const at = `${dir}/${name}`; writeFileSync(at, `#!/bin/sh\necho ${name} >> '${ran}'\nexit ${exit}\n`); chmodSync(at, 0o755); rmSync(ran, { force: true }); return at; };
const ofPerson = (more: string) => { writeFileSync(`${root}/config-own`, `${readFileSync(`${root}/config`, 'utf8')}${more}\n`); process.env['GIT_CONFIG_GLOBAL'] = `${root}/config-own`; };
const REFS = 'reference-transaction';
const change = (at: string) => { writeFileSync(`${at}/readme.md`, `${n++}\n`); git(at, '-c', `core.hooksPath=${root}/none`, 'add', 'readme.md'); };
/** A copy with a remote of its own: the copy is ahead of it, and for a pull or a fetch behind it. */
const ready = (what: string) => { const at = work('quiet'); farAway(at); if (/pull|fetch/.test(what)) { git(at, 'reset', '-q', '--hard', 'HEAD~2'); git(at, 'update-ref', 'refs/remotes/origin/main', 'HEAD'); } return at; };
/** Where a repository stands, also before its first commit. */
const everything0 = (at: string) => { let head = 'none'; try { head = git(at, 'rev-parse', '--verify', '-q', 'HEAD'); } catch { /* none yet */ } return `${head}|${git(at, 'write-tree')}|${git(at, 'for-each-ref')}`; };
const everything = (at: string) => git(at, '-c', `core.hooksPath=${root}/none`, 'for-each-ref', '--format=%(refname) %(objectname)') + git(at, 'rev-parse', 'HEAD') + readFileSync(`${at}/.git/HEAD`, 'utf8');
const ACTS: ReadonlyArray<readonly [string, readonly string[], Parameters<typeof checksWait>[0], (at: string) => Promise<unknown>]> = [
    ['a commit', ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', REFS], 'commit', (at) => { change(at); return repoCommit(at, '.', 'x'); }],
    ['a push', ['pre-push', REFS], 'push', (at) => repoPush(at, '.')],
    ['a pull', [REFS], 'pull', (at) => repoPull(at, '.')],
    ['a new branch', [REFS], 'branch', (at) => repoCreateBranch(at, '.', 'b1')],
    ['the fetch before a save', [REFS], 'fetch', (at) => save.fetchUpstream(at)],
    ['a note', [REFS], 'notes', (at) => runGit(at, ['notes', '--ref=proof-of-done', 'add', '-f', '-m', 'x', 'HEAD'])],
    ['the push of notes', ['pre-push'], 'push', async (at) => { git(at, 'notes', '--ref=proof-of-done', 'add', '-f', '-m', 'x', 'HEAD'); return runGit(at, ['push', 'origin', 'refs/notes/proof-of-done:refs/notes/proof-of-done']); }],
    ['a release tag', ['pre-push', REFS], 'tag', (at) => repoTagRelease(at, '.', 'v1.2.3', {})],
];
const EACH = ACTS.flatMap(([what, names, words, call]) => names.map((name) => [what, name, words, call] as const));

describe('checks of a repository', () => {
    afterEach(() => { process.env['GIT_CONFIG_GLOBAL'] = `${root}/config`; });

    it.each(EACH)('%s waits for the yes where there is a %s, says so and changes nothing', async (what, name, words, call) => {
        const at = ready(what); check(`${at}/.git/hooks`, name);
        const before = what === 'the push of notes' ? '' : everything(at); untrusted();
        const answer = await call(at);
        expect(said(answer)).toBe(checksWait(words)); expect(heard()).toEqual([]);
        if (before !== '') { setGitReadPolicy(null); expect(everything(at)).toBe(before); }
    }, 60_000);

    it.each(EACH)('CONTROL %s with the yes: the %s runs, and it is done', async (what, name, _words, call) => {
        const at = ready(what); check(`${at}/.git/hooks`, name); trusted();
        const answer = await call(at);
        expect(said(answer)).toBe(''); expect(heard()).toEqual([name]);
    }, 60_000);

    it.each(ACTS)('CONTROL %s where there is none goes on', async (what, _names, _words, call) => {
        const at = ready(what); untrusted(); expect(isChecksWait(said(await call(at)))).toBe(false);
    }, 60_000);

    it('what only comes after a pull or a new branch, and cannot stop it, does not hold it up', async () => {
        const at = work('quiet'); git(at, 'reset', '-q', '--hard', 'origin/main'); git(at, 'reset', '-q', '--hard', 'HEAD~0');
        for (const name of ['post-merge', 'post-checkout', 'post-index-change']) check(`${at}/.git/hooks`, name); untrusted();
        expect(await fromFolder(() => repoPull(at, '.'))).toEqual({ ok: true, value: null }); expect(await repoCreateBranch(at, '.', 'b1')).toEqual({ ok: true, value: null });
        change(at); rmSync(ran, { force: true }); expect(await repoCommit(at, '.', 'x')).toMatchObject({ ok: true }); expect(heard()).toEqual([]);
    }, 60_000);

    /** Where git takes them from; each with whether git does. */
    const PLACED: ReadonlyArray<readonly [string, boolean, () => string]> = [
        ['a worktree, in the folder it shares', true, () => { const at = work('quiet'), to = `${at}-tree`; git(at, 'worktree', 'add', '-q', '-b', `t${n}`, to); check(`${at}/.git/hooks`, 'pre-commit'); return to; }],
        ['a worktree, in its own folder', false, () => { const at = work('quiet'), to = `${at}-tree`; git(at, 'worktree', 'add', '-q', '-b', `t${n}`, to); check(slash(git(to, 'rev-parse', '--absolute-git-dir').trim()) + '/hooks', 'pre-commit'); return to; }],
        ['the person’s own folder for them', true, () => { check(`${root}/mine${n}`, 'pre-commit'); ofPerson(`[core]\n\thooksPath = ${root}/mine${n++}`); return work('quiet'); }],
        ['the person’s own folder, and not the repository’s', false, () => { mkdirSync(`${root}/mine${n}`); ofPerson(`[core]\n\thooksPath = ${root}/mine${n++}`); const at = work('quiet'); check(`${at}/.git/hooks`, 'pre-commit'); return at; }],
        ['the person’s own folder, named from the workspace', true, () => { ofPerson('[core]\n\thooksPath = .checks'); const at = work('quiet'); check(`${at}/.checks`, 'pre-commit'); return at; }],
        ['an example', false, () => { const at = work('quiet'); check(`${at}/.git/hooks`, 'pre-commit.sample'); return at; }],
        ['another name', false, () => { const at = work('quiet'); check(`${at}/.git/hooks`, 'pre-commit-old'); return at; }],
    ];
    it.each(PLACED)('they are looked for where git takes them from: %s', async (_what, takes, make) => {
        const at = make(); change(at); rmSync(ran, { force: true });
        git(at, 'commit', '-qm', 'control'); expect(heard()).toEqual(takes ? ['pre-commit'] : []); rmSync(ran, { force: true });
        change(at); untrusted(); const answer = await repoCommit(at, '.', 'x');
        expect(said(answer)).toBe(takes ? checksWait('commit') : ''); expect(heard()).toEqual([]);
    }, 60_000);

    it('in a repository inside nothing is committed without the yes, checks or none', async () => {
        const at = `${work('quiet')}/sub`; check(slash(git(at, 'rev-parse', '--absolute-git-dir').trim()) + '/hooks', 'pre-commit'); change(at); rmSync(ran, { force: true });
        untrusted(); expect(said(await repoCommit(at, '.', 'x'))).toBe(GIT_NEEDS_TRUST); expect(heard()).toEqual([]);
        trusted(); expect(await repoCommit(at, '.', 'x')).toMatchObject({ ok: true }); expect(heard()).toEqual(['pre-commit']);
    }, 60_000);

    // A check can be a program there: git starts `pre-commit.exe` for `pre-commit`.
    const WINDOWS = process.platform === 'win32';
    const program = (at: string, name: string) => { mkdirSync(at + '/.git/hooks', { recursive: true }); cpSync('C:/Windows/System32/where.exe', at + '/.git/hooks/' + name + '.exe'); };
    it.runIf(WINDOWS).each(EACH)('%s waits where there is a %s that is a program', async (what, name, words, call) => {
        const at = ready(what); program(at, name); const before = what === 'the push of notes' ? '' : everything(at); untrusted();
        expect(said(await call(at))).toBe(checksWait(words));
        if (before !== '') { setGitReadPolicy(null); expect(everything(at)).toBe(before); }
    }, 60_000);
    it.runIf(WINDOWS)('what only comes afterwards is said to be left out where it is a program', async () => {
        const at = work('quiet'); for (const name of ['post-merge', 'post-checkout', 'post-index-change']) program(at, name);
        untrusted(); expect((await checksHeldAt(at)).skips).toBe(leftOutAfter(['pull', 'branch', 'stage']));
    }, 60_000);
    it.runIf(WINDOWS).each(EACH.filter(([, name]) => name !== 'post-commit'))('CONTROL %s with the yes: git starts the %s under its .exe name, which refuses', async (what, name, _words, call) => {
        const at = ready(what); program(at, name); trusted(); const answer = await call(at).catch((error: unknown) => ({ error: String(error) }));
        expect(said(answer)).not.toBe(''); expect(isChecksWait(said(answer))).toBe(false);
    }, 60_000);
    it.runIf(WINDOWS)('a path with backslashes', async () => {
        const at = work('quiet'); untrusted();
        for (const path of ['sub/readme.md', 'docs/../sub', './sub'].map((p) => p.split('/').join(sep))) expect(await repoStage(at, '.', [path]), path).toEqual({ ok: false, error: stageWaits(['sub'], false) });
        expect(git(at, 'diff', '--cached', '--name-only')).toBe('');
    }, 60_000);
    it.runIf(process.platform !== 'win32')('a file git may not start is none', async () => {
        const at = work('quiet'); chmodSync(check(`${at}/.git/hooks`, 'pre-commit'), 0o644); change(at); untrusted(); expect(await repoCommit(at, '.', 'x')).toMatchObject({ ok: true });
    }, 60_000);

    it('where it is not known, it waits and says that', async () => {
        const at = work('quiet'); change(at); untrusted();
        setExecRoute({ exec: (b, a, o) => (a.includes('--git-path') && a.includes('hooks') ? Promise.resolve({ stdout: '', exitCode: 128, streams: { stdout: '', stderr: '' } }) : execInProcess(b, a, o)), stream: streamInProcess });
        try { expect(said(await repoCommit(at, '.', 'x'))).toBe(CHECKS_UNREAD); expect(await checksHeldAt(at)).toEqual({ waits: CHECKS_UNREAD }); } finally { setExecRoute(null); }
        expect(git(at, 'log', '-1', '--format=%s').trim()).not.toBe('x');
    }, 60_000);

    it('one in the person’s own settings counts too, and none of the others is started', async () => {
        const at = work('quiet'), entry = (event: string) => `[hook "own ${event}"]\n\tevent = ${event}\n\tcommand = echo own-${event} >> '${ran}'\n`;
        ofPerson(entry('pre-commit')); change(at); rmSync(ran, { force: true }); git(at, 'commit', '-qm', 'control');
        // A git that does not know them starts none.
        if (heard().length === 0) { expect(git(at, 'version')).not.toMatch(/2[.](?:5[4-9]|[6-9]\d)[.]/); return; }
        change(at); rmSync(ran, { force: true }); untrusted(); expect(said(await repoCommit(at, '.', 'x'))).toBe(checksWait('commit')); expect(heard()).toEqual([]);
        ofPerson(entry('post-index-change') + entry('post-merge')); writeFileSync(`${at}/readme.md`, 'more\n'); git(at, 'reset', '-q'); rmSync(ran, { force: true });
        expect(await repoStage(at, '.', ['readme.md'])).toEqual({ ok: true, value: null }); expect(await repoCommit(at, '.', 'x')).toMatchObject({ ok: true }); expect(heard()).toEqual([]);
    }, 60_000);

    it('nor are those settings taken for empty where git cannot read them', async () => {
        const at = work('quiet'); change(at); untrusted();
        setExecRoute({ exec: (b, a, o) => (a.includes('--get-regexp') ? Promise.resolve({ stdout: '', exitCode: 128, streams: { stdout: '', stderr: '' } }) : execInProcess(b, a, o)), stream: streamInProcess });
        try { expect(said(await repoCommit(at, '.', 'x'))).toBe(CHECKS_UNREAD); expect(await checksHeldAt(at)).toEqual({ waits: CHECKS_UNREAD }); } finally { setExecRoute(null); }
    }, 60_000);

    it('it is said before anything is pressed: what waits, by what is there', async () => {
        const waits = async (at: string) => { const r = await repoStatus(at, '.'); return r.ok ? r.value.waits ?? null : r.error; };
        const none = work('quiet'), commit = work('quiet'), push = work('quiet'), both = work('quiet'), all = work('quiet');
        check(`${commit}/.git/hooks`, 'pre-commit'); check(`${push}/.git/hooks`, 'pre-push'); check(`${both}/.git/hooks`, 'pre-push'); check(`${both}/.git/hooks`, 'commit-msg'); check(`${all}/.git/hooks`, REFS); check(`${none}/.git/hooks`, 'post-merge');
        untrusted();
        expect([await waits(none), await waits(commit), await waits(push), await waits(both), await waits(all)]).toEqual([null, checksAhead(['commit']), checksAhead(['push']), checksAhead(['commit', 'push']), checksAhead(['commit', 'push', 'pull', 'branch'])]);
        trusted(); expect(await waits(both)).toBeNull();
    }, 60_000);

    it('what is left out after a pull, a new branch or staging is said too, and goes with the yes', async () => {
        const skips = async (at: string) => { const r = await repoStatus(at, '.'); return r.ok ? [r.value.waits ?? null, r.value.skips ?? null] : r.error; };
        const none = work('quiet'), one = work('quiet'), all = work('quiet'), both = work('quiet');
        check(`${one}/.git/hooks`, 'post-merge'); for (const name of ['post-merge', 'post-checkout', 'post-index-change']) check(`${all}/.git/hooks`, name);
        check(`${both}/.git/hooks`, 'pre-push'); check(`${both}/.git/hooks`, 'post-checkout'); untrusted();
        expect([await skips(none), await skips(one), await skips(all), await skips(both)]).toEqual([[null, null], [null, leftOutAfter(['pull'])], [null, leftOutAfter(['pull', 'branch', 'stage'])], [checksAhead(['push']), leftOutAfter(['branch'])]]);
        expect(await withheld(one)).toContain('checks'); trusted(); expect(await skips(both)).toEqual([null, null]);
    }, 60_000);

    it('a release tag waits before anybody is asked for the release', async () => {
        const at = work('quiet'); farAway(at); check(`${at}/.git/hooks`, 'pre-push'); untrusted(); let asked = 0;
        const r = await repoTagRelease(at, '.', 'v1.2.3', { gate: async () => { asked++; return { ok: false, reason: 'no' }; } });
        expect([said(r), asked, git(at, 'tag').trim()]).toEqual([checksWait('tag'), 0, '']);
    }, 60_000);

    it('a new repository can be made below one whose settings cannot be read', async () => {
        const at = work('quiet'); writeFileSync(`${at}/.git/config`, 'this is no line\n'); untrusted();
        const made = `${at}/new`; mkdirSync(made); await gitInit(made); expect(existsSync(`${made}/.git/HEAD`)).toBe(true);
        await gitCloneAlone(`${root}/inner`, `${at}/cloned`, NO_AUTH); expect(existsSync(`${at}/cloned/readme.md`)).toBe(true);
    }, 60_000);

    it('the notes of finished work are said to wait once, are not lost, and go by themselves after the yes', async () => {
        const at = work('quiet'), far = farAway(at); check(`${at}/.git/hooks`, 'pre-push'); untrusted();
        const sha = git(at, 'rev-parse', 'HEAD').trim(), lines: string[] = []; let owed: PendingNote[] = [{ stage: 'note', sha, text: 'done', path: null, at: Date.now() - 13 * 86_400_000 }], now = Date.now();
        const pod = new ProofOfDone({
            keychain: { get: async () => ({ kind: 'missing' }), set: async () => ({ ok: true }) } as never,
            tynn: { signedIn: () => true, userId: () => 'u', request: async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) }) },
            approve: async () => 'denied', workspaces: () => [{ id: 'one', path: at }], git: runGit, label: () => 'x', log: (l) => { lines.push(l); }, now: () => now,
            retry: { load: async () => owed, save: async (notes) => { owed = notes; } },
        });
        for (let i = 0; i < 4; i++) { await pod.tick(); now += 20 * 86_400_000; }
        expect(lines.filter((l) => /not pushed|waits/.test(l))).toHaveLength(1); expect(owed).toMatchObject([{ stage: 'push', path: at }]); expect(notesWaitAt(at)).toBe(true); expect(heard()).toEqual([]);
        trusted(); await pod.tick();
        expect([owed, notesWaitAt(at), heard()]).toEqual([[], false, ['pre-push']]); expect(git(far, 'notes', '--ref=proof-of-done', 'show', sha).trim()).toBe('done');
    }, 60_000);

    it.each([['git gives no answer where it looks for the commit', 'cat-file'], ['the note cannot be written', 'notes']])('a note that waited long is not lost where its first try after the yes fails: %s', async (_what, command) => {
        const at = work('quiet'), far = farAway(at), day = 86_400_000; trusted();
        const sha = git(at, 'rev-parse', 'HEAD').trim(); let now = Date.now(), fails = true, owed: PendingNote[] = [{ stage: 'note', sha, text: 'done', path: null, at: now - 40 * day, waits: true }];
        const pod = new ProofOfDone({
            keychain: { get: async () => ({ kind: 'missing' }), set: async () => ({ ok: true }) } as never,
            tynn: { signedIn: () => true, userId: () => 'u', request: async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) }) },
            approve: async () => 'denied', workspaces: () => [{ id: 'one', path: at }], label: () => 'x', log: () => {}, now: () => now,
            git: async (cwd, args) => (fails && args[0] === command ? { ok: false, stdout: '', error: 'git did not answer within 10 s', ...(command === 'notes' ? {} : { refused: true as const }) } : runGit(cwd, args)),
            retry: { load: async () => owed, save: async (notes) => { owed = notes; } },
        });
        await pod.tick(); expect(owed).toMatchObject([{ stage: 'note', sha }]);
        // Again within the time a note is tried for, counted from when its wait ended.
        now += 13 * day; await pod.tick(); expect(owed).toMatchObject([{ stage: 'note', sha }]);
        fails = false; await pod.tick(); expect(owed).toEqual([]); expect(git(far, 'notes', '--ref=proof-of-done', 'show', sha).trim()).toBe('done');
    }, 60_000);
    it('CONTROL one that never waited is tried for its time and no longer', async () => {
        const at = work('quiet'); trusted(); const sha = git(at, 'rev-parse', 'HEAD').trim(); let now = Date.now(), owed: PendingNote[] = [{ stage: 'note', sha, text: 'done', path: null, at: now }];
        const pod = new ProofOfDone({
            keychain: { get: async () => ({ kind: 'missing' }), set: async () => ({ ok: true }) } as never,
            tynn: { signedIn: () => true, userId: () => 'u', request: async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) }) },
            approve: async () => 'denied', workspaces: () => [{ id: 'one', path: at }], label: () => 'x', log: () => {}, now: () => now,
            git: async () => ({ ok: false, stdout: '', error: 'git did not answer within 10 s', refused: true }), retry: { load: async () => owed, save: async (notes) => { owed = notes; } },
        });
        now += 13 * 86_400_000; await pod.tick(); expect(owed).toHaveLength(1); now += 2 * 86_400_000; await pod.tick(); expect(owed).toEqual([]);
    }, 60_000);

    it('a push of notes that goes on failing is tried for its time and no longer, counted from its newest note', async () => {
        const at = work('quiet'); trusted(); const day = 86_400_000, from = Date.now(); let now = from, asked = 0, owed: PendingNote[] = [12, 3].map((days) => ({ stage: 'push', sha: '', text: '', path: at, at: from - days * day }));
        const pod = new ProofOfDone({
            keychain: { get: async () => ({ kind: 'missing' }), set: async () => ({ ok: true }) } as never,
            tynn: { signedIn: () => true, userId: () => 'u', request: async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) }) },
            approve: async () => 'denied', workspaces: () => [{ id: 'one', path: at }], label: () => 'x', log: () => {}, now: () => now,
            git: async (_at, args) => { if (args[0] === 'push') asked += 1; return { ok: false, stdout: '', error: 'no access' }; }, retry: { load: async () => owed, save: async (notes) => { owed = notes; } },
        });
        await pod.tick(); expect([owed.map((o) => o.at), asked]).toEqual([[from - 3 * day], 1]); now += 10 * day; await pod.tick(); expect([owed.map((o) => o.at), asked]).toEqual([[from - 3 * day], 2]);
        now += 2 * day; await pod.tick(); expect([owed, asked]).toEqual([[], 2]);
    }, 60_000);

    it('of two notes on one commit that both wait, the later one is what stays', async () => {
        const at = work('quiet'), far = farAway(at); trusted(); const sha = git(at, 'rev-parse', 'HEAD').trim(), from = Date.now(); let owed: PendingNote[] = ['first', 'second'].map((text, i) => ({ stage: 'note', sha, text, path: null, at: from - 10_000 + i }));
        const pod = new ProofOfDone({
            keychain: { get: async () => ({ kind: 'missing' }), set: async () => ({ ok: true }) } as never,
            tynn: { signedIn: () => true, userId: () => 'u', request: async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) }) },
            approve: async () => 'denied', workspaces: () => [{ id: 'one', path: at }], label: () => 'x', log: () => {}, git: runGit, retry: { load: async () => owed, save: async (notes) => { owed = notes; } },
        });
        await pod.tick(); expect([owed, git(far, 'notes', '--ref=proof-of-done', 'show', sha).trim()]).toEqual([[], 'second']);
    }, 60_000);

    it('those notes are there after Genie was ended, also in the middle of a push, and go then', async () => {
        const at = work('quiet'), far = farAway(at), file = `${root}/notes${n++}.json`; check(`${at}/.git/hooks`, 'pre-push'); untrusted();
        const sha = git(at, 'rev-parse', 'HEAD').trim(), day = 86_400_000; let now = Date.now();
        const genie = (run: typeof runGit) => new ProofOfDone({
            keychain: { get: async () => ({ kind: 'missing' }), set: async () => ({ ok: true }) } as never,
            tynn: { signedIn: () => true, userId: () => 'u', request: async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) }) },
            approve: async () => 'denied', workspaces: () => [{ id: 'one', path: at }], git: run, label: () => 'x', log: () => {}, now: () => now, retry: noteFile(file),
        });
        await noteFile(file).save([{ stage: 'note', sha, text: 'done', path: null, at: now }]); await genie(runGit).tick();
        // Ended while a push was under way.
        now += 40 * day; let begun = false; void genie((cwd, args) => (args[0] === 'push' ? new Promise(() => { begun = true; }) : runGit(cwd, args))).tick();
        await vi.waitFor(() => { expect(begun).toBe(true); }, { timeout: 30_000 }); expect(await noteFile(file).load()).toMatchObject([{ stage: 'push', path: at }]);
        now += 40 * day; await genie(runGit).tick(); expect(notesWaitAt(at)).toBe(true); expect(await noteFile(file).load()).toMatchObject([{ stage: 'push', path: at }]);
        now += 40 * day; trusted(); await genie(runGit).tick();
        expect([await noteFile(file).load(), git(far, 'notes', '--ref=proof-of-done', 'show', sha).trim()]).toEqual([[], 'done']);
        // One that cannot be read is not taken for an empty one.
        await expect(noteFile(root).load()).rejects.toThrow();
    }, 60_000);

    /** A person's own template puts `name` into each new repository. */
    const template = (name: string, exit = 0) => { const to = `${root}/template${n++}`; check(`${to}/hooks`, name, exit); ofPerson(`[init]\n\ttemplateDir = ${to}`); };
    const add = async (remote?: Parameters<typeof createWorkspace>[3]) => {
        const parent = `${root}/w${n++}`, added: { id: string; path: string }[] = []; mkdirSync(parent, { recursive: true });
        const ports = {
            fs: { ...nodeWorkspaceFs() }, registry: { workspace: () => null, list: () => added, addWorkspace: async (w: { id: string; path: string }) => { added.push(w); } },
            remote: { git: { setOrigin: gitSetOrigin, pushMain: (path: string) => gitPushMain(path) }, github: () => null, readJson: async (p: string) => JSON.parse(readFileSync(p, 'utf8')) as unknown },
        } as unknown as WorkspaceOpsPorts;
        return { made: await createWorkspace(ports, 'Acme', parent, remote), added };
    };
    it('New: it is added with all of it staged and its origin set, the top says what to do, and after the yes the person commits and pushes', async () => {
        template('pre-commit'); const far = `${root}/w${n++}-far`; git(root, 'init', '-q', '--bare', far); untrusted();
        const { made, added } = await add({ kind: 'paste', url: far }), at = added[0]!.path;
        expect(made).toMatchObject({ ok: true, published: { pushed: false, problems: [{ step: 'push', message: `${FIRST_COMMIT_WAITS} The workspace keeps ${far} as its origin.` }] } });
        expect([everything0(at).split('|')[0], git(at, 'diff', '--name-only'), git(at, 'remote', 'get-url', 'origin').trim(), heard()]).toEqual(['none', '', far, []]);
        // Nothing of it is written down anywhere: not beside Genie's files, and not in the workspace.
        expect(readdirSync(`${at}/.git`).filter((name) => name.includes('genie'))).toEqual([]);
        // The repository beside it is made without that template.
        process.env['GIT_CONFIG_GLOBAL'] = `${root}/config`;
        const { own, said: says } = named(3_600_000, at);
        try {
            await says(1, 'one:checks+first-commit+push'); await own.api.trust('one'); await says(2);
            // The yes does nothing by itself.
            await new Promise((done) => { setTimeout(done, 1_000); }); expect([everything0(at).split('|')[0], heard()]).toEqual(['none', []]);
            expect(await repoCommit(at, '.', 'mine')).toMatchObject({ ok: true }); expect(await repoPush(at, '.')).toEqual({ ok: true, value: null });
            expect([git(far, 'log', '--format=%s', 'main').trim(), git(at, 'status', '--porcelain'), readFileSync(ran, 'utf8').trim()]).toEqual(['mine', '', 'pre-commit']);
        } finally { await own.close(); }
    }, 60_000);
    it('New, where nothing waits, makes its first commit and says nothing of the kind', async () => {
        untrusted(); const { made, added } = await add(); expect(made).toMatchObject({ ok: true }); expect(git(added[0]!.path, 'rev-list', '--count', 'HEAD').trim()).toBe('1'); expect(await withheld(added[0]!.path)).not.toContain('first-commit');
    }, 60_000);
    it('CONTROL a repository that has a commit has none that waits', async () => {
        const at = work('quiet'); check(`${at}/.git/hooks`, 'pre-commit'); untrusted(); expect(await withheld(at)).toContain('checks'); expect(await withheld(at)).not.toContain('first-commit');
    }, 60_000);

    it('and so are the notes of finished work, until they are pushed', async () => {
        const at = work('quiet'); farAway(at); git(at, 'notes', '--ref=proof-of-done', 'add', '-f', '-m', 'x', 'HEAD'); check(`${at}/.git/hooks`, 'pre-push'); const { own } = named(200, at);
        const what = () => own.api.leavingOut!().map((l) => l.what.join('+')), soon = (want: string[]) => vi.waitFor(() => { expect(what()).toEqual(want); }, { timeout: 30_000, interval: 50 }), send = () => runGit(at, ['push', 'origin', 'refs/notes/proof-of-done:refs/notes/proof-of-done']);
        try {
            await soon(['checks+inside+push']); expect(await send()).toMatchObject({ ok: false, waits: true }); await soon(['checks+inside+notes+push']);
            await own.api.trust('one'); expect(await send()).toMatchObject({ ok: true }); await soon([]);
        } finally { await own.close(); }
    }, 60_000);
});

describe('a push', () => {
    const last = (far: string) => git(far, 'log', '-1', '--format=%s', 'main').trim();
    it('that waits for the yes says so, each time and in the same words, and changes nothing', async () => {
        const at = work('quiet'), far = farAway(at), was = last(far); untrusted();
        expect(await repoPush(at, '.')).toEqual({ ok: false, error: PUSH_WAITS });
        expect(await repoTagRelease(at, '.', 'v9', {})).toEqual({ ok: false, error: PUSH_WAITS });
        expect(git(at, 'tag', '-l', 'v9')).toBe('');
        await expect(gitPushMain(at)).rejects.toThrow(PUSH_WAITS);
        expect(await runGit(at, ['push', 'origin', 'HEAD:refs/notes/x'])).toMatchObject({ ok: false, error: PUSH_WAITS });
        expect(last(far)).toBe(was);
        trusted(); await gitPushMain(at); expect(last(far)).toBe('mine');
    }, 60_000);
    it('that fails for another reason says what git said', async () => {
        const at = work('quiet'); farAway(at); git(at, 'remote', 'set-url', 'origin', 'https://127.0.0.1:9/x.git'); untrusted();
        const r = await repoPush(at, '.'); expect(r).toMatchObject({ ok: false }); expect(r).not.toMatchObject({ error: PUSH_WAITS });
    }, 60_000);
    // A share of this machine itself, by its address on the network.
    const WAYS: Array<[string, (p: string) => string]> = [['a folder', (p) => p], ...(process.platform === 'win32' ? [['a folder on the network', (p: string) => `//localhost/${p[0]}$${p.slice(2)}`] as [string, (p: string) => string]] : [])];
    it.each(WAYS)('to %s goes through once the workspace is trusted, with nothing started again, and not by itself', async (_what, address) => {
        const at = work('quiet'); if (process.platform === 'win32') git(at, 'config', '--file', `${root}/config`, '--replace-all', 'safe.directory', '*');
        const far = farAway(at, address), was = last(far); git(at, 'rm', '-q', '--cached', 'sub'); git(at, 'commit', '-qm', 'alone');
        const { own, said } = named(3_600_000, at);
        try {
            await said(1, 'one:push');
            expect(await repoPush(at, '.')).toEqual({ ok: false, error: PUSH_WAITS });
            await own.api.trust('one'); await said(2); expect(last(far)).toBe(was);
            expect(await repoPush(at, '.')).toEqual({ ok: true, value: null }); expect(last(far)).toBe('alone');
        } finally { await own.close(); }
    }, 120_000);
    it('held back is said at the top at once, also where the remote came after the last look', async () => {
        const { own, plain, said } = named(3_600_000);
        try {
            await said(1, 'one:inside'); git(root, 'init', '-q', '--bare', `${plain}-far`); await gitSetOrigin(plain, `${plain}-far`);
            await expect(gitPushMain(plain)).rejects.toThrow(PUSH_WAITS); await said(2, 'one:inside', 'two:push');
        } finally { await own.close(); }
    }, 120_000);
    // The second workspace says something of its own before a test begins, so the first look at it is over.
    // Windows refuses the settings to a git that reads them while another one puts them in place. `nth`: which of these questions in one look.
    const underTheLook = (plain: string, asks: (args: readonly string[]) => boolean, nth: number, changes: boolean, once = false) => {
        let met = 0, refused = 0;
        setExecRoute({
            exec: (b, a, o) => {
                if (slash(o?.cwd ?? '') !== slash(plain) || !asks(a) || (once && refused > 0) || ++met < nth) return execInProcess(b, a, o);
                met = 0; refused += 1;
                if (changes) writeFileSync(`${plain}/.git/config`, `${readFileSync(`${plain}/.git/config`, 'utf8').replace(/url = .*/, 'url = https://example.test/x.git')}# ${refused}\n`);
                return Promise.resolve({ stdout: '', exitCode: 128, streams: { stdout: '', stderr: "warning: unable to access '.git/config': Permission denied" } });
            }, stream: streamInProcess,
        });
        return () => refused;
    };
    const ASKS: Array<[string, (args: readonly string[]) => boolean, number]> = [
        ['its settings, where it pushes to with them', (a) => a[0] === 'config' && a[1] === '--local', 1],
        ['what is listed in it', (a) => a.includes('ls-files'), 1],
        ['its checks', (a) => a.includes('--get-regexp'), 1],
    ];
    it.each(ASKS)('what changes while it is looked at is looked at once more, and what was refused meanwhile is not said: %s', async (_what, asks, nth) => {
        const { own, plain, said } = named(3_600_000, undefined, true);
        try {
            await said(2, 'one:inside', 'two:push'); git(plain, 'config', 'user.name', 'Other'); const refused = underTheLook(plain, asks, nth, true, true);
            heldMoved(); await said(3, 'one:inside'); expect(refused()).toBe(1);
        } finally { setExecRoute(null); await own.close(); }
    }, 120_000);
    it('what goes on changing is left for the next look, and what was said stays until then', async () => {
        const { own, plain, said } = named(3_600_000, undefined, true);
        try {
            await said(2, 'one:inside', 'two:push'); git(plain, 'config', 'user.name', 'Other'); const refused = underTheLook(plain, (a) => a.includes('ls-files'), 1, true);
            heldMoved(); await vi.waitFor(() => { expect(refused()).toBeGreaterThanOrEqual(2); }, { timeout: 30_000, interval: 50 });
            await new Promise((done) => { setTimeout(done, 1_000); }); expect(refused()).toBeLessThanOrEqual(4); await said(2, 'one:inside', 'two:push');
            setExecRoute(null); heldMoved(); await said(3, 'one:inside');
        } finally { setExecRoute(null); await own.close(); }
    }, 120_000);
    it('CONTROL what git refuses though nothing changes is said', async () => {
        const { own, plain, said } = named(3_600_000, undefined, true);
        try {
            await said(2, 'one:inside', 'two:push'); git(plain, 'config', 'user.name', 'Other'); underTheLook(plain, (a) => a.includes('ls-files'), 1, false);
            heldMoved(); await said(3, 'one:inside', 'two:inside+push');
        } finally { setExecRoute(null); await own.close(); }
    }, 120_000);
    it('a pull and a fetch from a folder wait as well, say so and bring nothing; after the yes they do', async () => {
        const at = work('quiet'); git(at, 'reset', '-q', '--hard', 'origin/main'); const refs = () => git(at, 'for-each-ref'), before = refs(); untrusted();
        expect(await repoPull(at, '.')).toEqual({ ok: false, error: PULL_WAITS }); expect(await save.fetchUpstream(at)).toEqual({ ok: false, reason: FETCH_WAITS }); expect(refs()).toBe(before);
        trusted(); expect(await save.fetchUpstream(at)).toEqual({ ok: true }); expect(await repoPull(at, '.')).toEqual({ ok: true, value: null }); expect(refs()).not.toBe(before);
    }, 60_000);
    it('CONTROL a pull that fails for another reason keeps git’s words', async () => {
        const at = work('quiet'); git(at, 'remote', 'set-url', 'origin', 'http://127.0.0.1:1/x.git'); untrusted(); const said = await repoPull(at, '.'); expect(said).toMatchObject({ ok: false }); expect(said).not.toEqual({ ok: false, error: PULL_WAITS });
    }, 60_000);
    it('waits only where it would go to a folder or come from one', async () => {
        const at = work('quiet'); untrusted(); const here = async (...set: string[][]) => { for (const s of set) git(at, 'config', ...s); return (await withheld(at)).includes('push'); };
        expect(await here()).toBe(true);
        expect(await here(['remote.origin.url', 'https://example.test/x.git'])).toBe(false);
        expect(await here(['remote.origin.url', 'git@example.test:x.git'], ['remote.other.url', `${root}/top`])).toBe(false);
        for (const to of ['../far', 'far.git', 'file:///srv/far', '//server/share/far', 'D:/far']) expect(await here(['remote.origin.pushurl', to]), to).toBe(true);
        expect(await here(['remote.origin.url', `${root}/top`], ['remote.origin.pushurl', 'ssh://example.test/x'])).toBe(true);
        expect(await here(['remote.origin.url', 'https://example.test/x.git'])).toBe(false);
        // Still to a folder when the yes comes: nothing waits any more.
        expect(await here(['remote.origin.pushurl', `${root}/top`])).toBe(true); trusted(); expect(await withheld(at)).toEqual([]);
    }, 60_000);
    it('to a folder on this machine waits for the yes', async () => {
        const at = work('quiet'); git(root, 'clone', '-q', '--bare', `${root}/top`, `w${n}-far`); const far = `${root}/w${n}-far`; hooks(`${far}/hooks`, 'far'); git(at, 'remote', 'set-url', 'origin', far);
        // Nothing else stands in the way of this push.
        git(at, 'fetch', '-q'); git(at, 'reset', '-q', '--hard', 'origin/main'); git(at, 'commit', '-q', '--allow-empty', '-m', 'x'); rmSync(ran, { force: true });
        untrusted(); expect(await repoPush(at, '.')).toMatchObject({ ok: false });
        expect(heard()).toEqual([]);
        trusted();
        expect(await repoPush(at, '.')).toEqual({ ok: true, value: null });
        expect(heard()).toContain('far:reference-transaction');
    }, 60_000);
});

/** A workspace as Genie makes them: its repositories are in `repos/`, each a repository inside it whose `.git` is a file. */
const envelope = (...names: string[]) => {
    const at = `${root}/w${n++}/ws`; mkdirSync(at, { recursive: true }); git(at, 'init', '-q'); writeFileSync(`${at}/readme.md`, 'ws\n'); git(at, 'add', '-A');
    for (const name of names) { git(at, 'submodule', '--quiet', 'add', `${root}/inner`, `repos/${name}`); git(`${at}/repos/${name}`, 'remote', 'set-url', 'origin', 'https://example.test/x.git'); }
    git(at, 'commit', '-qm', 'made'); return at;
};
/** How many gits Genie starts to look, from here on. */
const counted = () => { let met = 0; setExecRoute({ exec: (b, a, o) => { met += 1; return execInProcess(b, a, o); }, stream: streamInProcess }); return () => met; };

describe('once Genie is closing', () => {
    it.each([['not trusted', false], ['trusted', true]])('no git is started any more in a workspace, %s', async (_what, yes) => {
        const at = work('hooks'), { own } = named(3_600_000, at); change(at); rmSync(ran, { force: true });
        if (yes) await own.api.trust('one');
        expect(await gitMayRun(at), 'CONTROL').toBe(true); await own.close();
        const gits = counted(); let others = 0; setGitExecRoute((file, args, options, callback) => { others += 1; return execFile(file, [...args], options, callback); });
        try {
            expect(await gitMayRun(at)).toBe(false); expect(await repoCommit(at, '.', 'late')).toEqual({ ok: false, error: GIT_NEEDS_TRUST });
            await expect(gitRun(at, ['status'])).rejects.toThrow(GIT_NEEDS_TRUST); expect(await gitTreeStatus(at)).toEqual({});
            expect([gits(), others, heard()]).toEqual([0, 0, []]);
        } finally { setExecRoute(null); setGitExecRoute(null); }
    }, 60_000);
    it('one that is closed takes nothing from the next one', async () => {
        const first = named(3_600_000).own, second = named(3_600_000), at = second.plain;
        try { await first.close(); expect(await gitMayRun(at)).toBe(true); } finally { await second.own.close(); }
    }, 60_000);
});

describe('the look at the top, in a workspace with repositories in it', () => {
    afterEach(() => { process.env['GIT_CONFIG_GLOBAL'] = `${root}/config`; });
    /** What is said of the repository `repos/shop`. */
    const shopOf = (own: ReturnType<typeof named>['own']) => own.api.leavingOut!().find((l) => l.workspaceId === 'one')?.runs?.find((r) => r.folder === 'repos/shop');
    it.each<readonly [string, object, (kept: string, folder: string) => void]>([
        ['a setting of it', { hooks: [], settings: [{ key: 'core.fsmonitor', value: './x' }] }, (_kept, folder) => { git(folder, 'config', 'core.fsmonitor', './x'); }],
        ['a check of it', { hooks: ['pre-push'], settings: [] }, (at) => { check(`${at}/hooks`, 'pre-push'); }],
        ['a setting of its worktree', { hooks: [], settings: [{ key: 'core.fsmonitor', value: './x' }] }, (at) => { writeFileSync(`${at}/config.worktree`, '[core]\n\tfsmonitor = ./x\n'); }],
        ['a line that leads elsewhere', { hooks: [], settings: [{ key: 'core.worktree', value: '../../../../docs' }] }, (at, folder) => { mkdirSync(`${folder}/../../docs`); git(root, 'config', '-f', `${at}/config`, 'core.worktree', '../../../../docs'); }],
    ])('sees it in one whose .git is a file: %s', async (_what, then, make) => {
        const at = envelope('shop'), shop = `${at}/repos/shop`; git(shop, 'config', 'extensions.worktreeConfig', 'true'); const { own, said: says } = named(3_600_000, at);
        try {
            await says(1, 'one:inside'); expect(readFileSync(`${shop}/.git`, 'utf8'), 'CONTROL').toMatch(/^gitdir: /); expect(shopOf(own), 'CONTROL').toBeUndefined();
            make(`${at}/.git/modules/repos/shop`, shop); heldMoved(); await vi.waitFor(() => { expect(shopOf(own)).toEqual({ folder: 'repos/shop', ...then }); }, { timeout: 30_000, interval: 50 });
        } finally { await own.close(); }
    }, 120_000);
    it('sees in a worktree where its repository pushes to', async () => {
        const at = envelope('shop'), of = origin(`of${n++}`), { own, said: says } = (git(of, 'remote', 'add', 'origin', 'https://example.test/x.git'), git(of, 'worktree', 'add', '-q', `${at}/repos/side`), named(3_600_000, at));
        try { await says(1, 'one:inside'); git(of, 'remote', 'set-url', 'origin', '../far'); heldMoved(); await says(2, 'one:inside+push'); } finally { await own.close(); }
    }, 120_000);
    it('sees one in the place the person’s own settings name', async () => {
        mkdirSync(`${root}/mine`, { recursive: true }); ofPerson(`[core]\n\thooksPath = ${root}/mine`);
        const at = envelope('shop'), { own, said: says } = named(3_600_000, at);
        try { await says(1, 'one:inside'); check(`${root}/mine`, 'pre-push'); heldMoved(); await says(3, 'one:checks+inside', 'two:checks'); } finally { await own.close(); rmSync(`${root}/mine`, { recursive: true, force: true }); }
    }, 120_000);
    it('with ten of them asks git only about the one that changed, and each thing once', async () => {
        const at = envelope('shop'); for (let i = 0; i < 10; i++) { git(root, 'clone', '-q', `${root}/inner`, `${at}/repos/r${i}`); git(`${at}/repos/r${i}`, 'remote', 'set-url', 'origin', 'https://example.test/x.git'); }
        const { own, said: says } = named(3_600_000, at);
        try {
            await says(1, 'one:inside'); const before = counted(); for (let was = -1; was !== before();) { was = before(); await new Promise((done) => { setTimeout(done, 1_500); }); }
            const gits = counted();
            heldMoved(); await new Promise((done) => { setTimeout(done, 2_000); }); expect(gits(), 'nothing changed').toBe(0);
            git(`${at}/repos/r3`, 'remote', 'set-url', 'origin', '../far'); heldMoved(); await says(2, 'one:inside+push');
            console.log(`FACT gits for one change among ten repositories: ${gits()}`); expect(gits()).toBeLessThanOrEqual(5);
        } finally { setExecRoute(null); await own.close(); }
    }, 120_000);
    it('goes on once at a time for each workspace: asked for five times meanwhile, one more follows', async () => {
        const at = work('quiet'), plain = origin(`plain${n++}`), book = { carried: [] as string[], workspaces: {} as Record<string, string> }; let asked = 0;
        // A look begins by asking which workspaces there are; the verdicts ask that too, and are not counted.
        const own = ownTrust({
            workspaces: () => { if (new Error().stack?.split('\n')[2]?.includes('lookOnce')) asked += 1; return [{ id: 'one', path: at }, { id: 'two', path: plain }]; }, readText: nodeEnvelopeFs().readText, watchFolders: false, everyMs: 3_600_000,
            envelopeSites: { trustRecord: () => book, recordWorkspace: async () => {}, forgetWorkspaceTrust: async () => {}, approveSites: async () => {} },
        });
        const quiet = async () => { for (let was = -1; was !== asked;) { was = asked; await new Promise((done) => { setTimeout(done, 1_000); }); } };
        let open = () => {}; const opening = new Promise<void>((done) => { open = done; }); let held = false;
        try {
            await vi.waitFor(() => { expect(own.api.leavingOut!().map((l) => l.workspaceId)).toEqual(['one']); }, { timeout: 30_000, interval: 50 }); await quiet();
            setExecRoute({ exec: async (b, a, o) => { if (!held && slash(o?.cwd ?? '') === at) { held = true; await opening; } return execInProcess(b, a, o); }, stream: streamInProcess });
            git(at, 'config', 'user.name', 'Other'); heldMoved(); await vi.waitFor(() => { expect(held).toBe(true); }, { timeout: 30_000, interval: 50 });
            for (let i = 0; i < 5; i++) heldMoved();
            // The one of the second workspace that still waited its turn, and one more of the first.
            const before = asked; expect(before, 'CONTROL').toBeGreaterThan(0); open(); await quiet(); expect(asked - before).toBe(2);
        } finally { open(); setExecRoute(null); await own.close(); }
    }, 120_000);
    it('tells what git runs there after the yes: the checks, and the settings of the repositories inside those in it', async () => {
        const at = envelope('shop'); git(root, 'clone', '-q', `${root}/inner`, `${at}/repos/mid`); git(`${at}/repos/mid`, 'remote', 'set-url', 'origin', 'https://example.test/x.git'); git(`${at}/repos/mid`, 'submodule', '--quiet', 'add', `${root}/inner`, 'lib/kit'); git(`${at}/repos/mid`, 'commit', '-qm', 'kit'); git(`${at}/repos/mid/lib/kit`, 'config', 'core.fsmonitor', program('inner', 1));
        check(`${at}/.git/modules/repos/shop/hooks`, 'pre-push'); check(`${at}/.git/hooks`, 'commit-msg'); const { own } = named(3_600_000, at);
        try {
            await vi.waitFor(() => { expect(own.api.leavingOut!().find((l) => l.workspaceId === 'one')?.runs).toEqual([
                { folder: '.', hooks: ['commit-msg'], settings: [] }, { folder: 'repos/shop', hooks: ['pre-push'], settings: [] },
                { folder: 'repos/mid/lib/kit', hooks: [], settings: [{ key: 'core.fsmonitor', value: `${root}/inner.sh` }] },
            ]); }, { timeout: 30_000, interval: 50 });
            expect(heard()).toEqual([]); await own.api.trust('one'); expect(own.api.leavingOut!().filter((l) => l.workspaceId === 'one')).toEqual([]);
        } finally { await own.close(); }
    }, 120_000);
});

describe('a setting that comes between two questions of one look', () => {
    afterEach(() => { setExecRoute(null); });
    it.each([['the list of a repository', (at: string) => withheld(at)], ['what has moved, before staging', (at: string) => repoStage(at, '.', ['.'])]])('runs nothing: %s', async (_what, look) => {
        const at = work('quiet'), key = program('late', 1); rmSync(ran, { force: true }); untrusted(); let came = 0;
        setExecRoute({ exec: (b, a, o) => { if (a.includes('ls-files') || a.includes('diff')) { came += 1; git(at, 'config', 'core.fsmonitor', key); } return execInProcess(b, a, o); }, stream: streamInProcess });
        await look(at).catch(() => {}); expect([came > 0, heard()]).toEqual([true, []]);
        git(at, 'status'); expect(heard(), 'CONTROL').toEqual(['late']);
    }, 60_000);
});

describe('staging where a repository inside has moved on', () => {
    const moved = () => { const at = work('quiet'); git(`${at}/sub`, 'commit', '-q', '--allow-empty', '-m', 'on'); writeFileSync(`${at}/readme.md`, 'new\n'); untrusted(); return at; };
    const staged = (at: string) => git(at, 'diff', '--cached', '--name-only').trim();
    it.each([['named with another file', ['sub', 'readme.md']], ['in all of it', ['.']]])('the other files are staged and it is said which one waits: %s', async (_what, paths) => {
        const at = moved(); expect(await repoStage(at, '.', paths)).toEqual({ ok: false, error: stageWaits(['sub'], true) }); expect(staged(at)).toBe('readme.md');
        trusted(); expect(await repoStage(at, '.', ['sub'])).toEqual({ ok: true, value: null }); expect(staged(at)).toBe('readme.md\nsub');
    }, 60_000);
    it('alone it waits, and nothing is staged', async () => { const at = moved(); expect(await repoStage(at, '.', ['sub'])).toEqual({ ok: false, error: stageWaits(['sub'], false) }); expect(staged(at)).toBe(''); }, 60_000);
    it('CONTROL one that has not moved stops nothing', async () => { const at = work('quiet'); writeFileSync(`${at}/readme.md`, 'new\n'); untrusted(); expect(await repoStage(at, '.', ['.'])).toEqual({ ok: true, value: null }); expect(staged(at)).toBe('readme.md'); }, 60_000);
});

describe('a git that could not be started', () => {
    it.each([['ENAMETOOLONG', 'git could not be started: too many files at once (ENAMETOOLONG)'], ['EACCES', 'git could not be started: spawn git EACCES']])('%s: says so, and not that it was ended', async (code, words) => {
        const at = work('quiet'); trusted();
        setGitExecRoute((file, _args, options, callback) => execFile(file, ['--version'], options, () => { callback(Object.assign(new Error(`spawn git ${code}`), { code }), '', ''); }));
        try { expect(await repoStage(at, '.', ['readme.md'])).toEqual({ ok: false, error: words }); await expect(gitRun(at, ['status'])).rejects.toThrow(words); } finally { setGitExecRoute(null); }
    }, 60_000);
});

/** A repository's own files among the ordinary ones, with a file it tracks beside them. */
const amongTheFiles = (at: string, config: string): void => {
    const made = `${root}/m${n++}`; git(root, 'clone', '-q', `${root}/inner`, made); mkdirSync(`${at}/assets`);
    for (const name of ['HEAD', 'index', 'objects', 'refs']) cpSync(`${made}/.git/${name}`, `${at}/assets/${name}`, { recursive: true });
    cpSync(`${made}/readme.md`, `${at}/assets/readme.md`); older(`${at}/assets/readme.md`);
    writeFileSync(`${at}/assets/config`, `[core]\n\trepositoryformatversion = 0\n${config}[remote "origin"]\n\turl = ${root}/inner\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n`);
    hooks(`${at}/assets/hooks`, 'assets');
};

describe('a folder with a repository’s own files in it', () => {
    it('the config is read where git would take it from: the folder of the file asked about, not the top', async () => {
        const at = work('quiet'); amongTheFiles(at, `\tbare = false\n\tworktree = .\n\tfsmonitor = ${program('assets', 1)}\n`); rmSync(ran, { force: true });
        git(`${at}/assets`, 'status', '--porcelain'); expect(heard()).toContain('assets'); rmSync(ran, { force: true });
        untrusted();
        expect(await gitMayRun(at)).toBe(true);
        expect(await gitMayRun(`${at}/assets`)).toBe(false);
        expect(await gitFileStatus(at, 'assets/readme.md')).toBeNull();
        expect(await gitShowHead(at, 'assets/readme.md')).toBeNull();
        expect(heard()).toEqual([]);
    }, 60_000);
    it('whether git may run is asked about the folder git starts in, every time', async () => {
        const at = work('quiet'), asked: string[] = []; mkdirSync(`${at}/assets`); writeFileSync(`${at}/assets/a.md`, 'x\n');
        setGitReadPolicy(async (cwd) => { asked.push(slash(cwd)); return true; });
        await gitFileStatus(at, 'assets/a.md'); await gitShowHead(at, 'assets/a.md'); await gitTreeStatus(`${at}/assets`); await gitLogSince(`${at}/assets`, 0); await repoStatus(at, 'sub');
        expect(asked).toEqual([...Array<string>(4).fill(`${at}/assets`), `${at}/sub`, `${at}/sub`]);
    }, 60_000);
    it('is not taken for a repository at all', async () => {
        const at = work('quiet'); amongTheFiles(at, '\tbare = true\n');
        trusted(); expect(await gitLogSince(`${at}/assets`, 0)).toHaveLength(2);
        untrusted(); expect(await gitLogSince(`${at}/assets`, 0)).toEqual([]);
    }, 60_000);
    // The person can choose such a folder itself. The first line of each is the control.
    it.each<readonly [string, (at: string) => unknown, (at: string) => Promise<unknown>, string]>([
        ['the fetch before a save', (at) => git(at, 'fetch', '-q'), (at) => save.fetchUpstream(at), 'reference-transaction'],
        ['proof notes', (at) => git(at, 'notes', 'add', '-m', 'x', 'HEAD'), (at) => runGit(at, ['notes', '--ref=proof-of-done', 'add', '-f', '-m', 'x', 'HEAD']), 'reference-transaction'],
        ['Tag release', (at) => { git(at, 'tag', 'v0'); git(at, 'push', '-q', 'origin', 'v0'); }, (at) => repoTagRelease(at, '.', 'v1', {}), 'pre-push'],
    ])('opened as the workspace itself: %s', async (_what, plain, call, hook) => {
        const seen = work('quiet'), at = work('quiet');
        for (const w of [seen, at]) { amongTheFiles(w, '\tbare = true\n'); rmSync(`${w}/assets/refs/remotes`, { recursive: true, force: true }); mkdirSync(`${w}/assets/refs/tags`, { recursive: true }); }
        rmSync(ran, { force: true }); plain(`${seen}/assets`); expect(heard()).toContain(`assets:${hook}`); rmSync(ran, { force: true });
        untrusted(); await call(`${at}/assets`);
        expect(heard()).toEqual([]);
    }, 60_000);
});

describe('it is said that something is not looked at', () => {
    it('only where there is something, and only without the yes', async () => {
        const at = work('quiet'), plain = `${root}/inner`;
        untrusted(); expect(await leavesOut(at)).toBe(true); expect(await leavesOut(plain)).toBe(false);
        trusted(); expect(await leavesOut(at)).toBe(false);
    });
    it('the storage page never calls a worktree clean that has repositories inside, and offers none of it', async () => {
        const at = work('quiet'); git(at, 'worktree', 'add', '-q', '--detach', `${at}/.trees/w1`, 'origin/main'); git(`${at}/.trees/w1`, 'submodule', '--quiet', 'update', '--init'); writeFileSync(`${at}/.trees/w1/sub/readme.md`, 'not saved anywhere\n');
        const look = async () => (await new WorkspaceStorage().measure(at, { chatFiles: [] })).items.find((i) => i.category === 'worktrees');
        untrusted(); expect(await look()).toMatchObject({ refusal: 'Genie does not look for changes inside the repositories in it until you trust this workspace.' });
        expect(await new WorkspaceStorage().moveToTrash(at, 'worktrees:.trees/w1', { chatFiles: [] })).toMatchObject({ ok: false });
        trusted(); expect(await look()).toMatchObject({ refusal: 'It has uncommitted changes.' });
    }, 60_000);
    it('the workspace is named to the window until it is trusted, and again when that is taken back', async () => {
        // No later look comes to help: each of these is said by itself.
        const { own, said } = named(3_600_000);
        try {
            await said(1, 'one:inside'); expect(own.api.view('one')).toMatchObject({ trusted: true });
            await own.api.trust('one'); expect(own.api.leavingOut!()).toEqual([]); await said(2);
            await own.api.untrust('one'); await said(3, 'one:inside');
        } finally { await own.close(); }
    }, 120_000);
    it('one that comes into git’s list later is seen too', async () => {
        const { own, plain, said } = named(50); git(plain, 'remote', 'add', 'origin', `${root}/top`);
        try {
            // Both have been looked at by then, or the first look at the second one would find what is added next.
            await said(2, 'one:inside', 'two:push'); git(plain, 'clone', '-q', `${root}/inner`, 'more'); git(plain, 'add', 'more');
            await said(3, 'one:inside', 'two:inside+push');
        } finally { await own.close(); }
    }, 120_000);
});

describe('git that does not answer when Genie looks at the config', () => {
    /** Git is there and says nothing: what a stuck disk does. Only that look; everything else is the real git. */
    const silent = (when: (cwd: string) => boolean = () => true) => setExecRoute({
        exec: (b, a, o) => (a[0] === 'config' && when(slash(o?.cwd ?? '')) ? Promise.reject(Object.assign(new Error('ended'), { code: 'ETIMEDOUT' })) : execInProcess(b, a, o)), stream: streamInProcess,
    });
    const NO_ANSWER = 'git did not answer within 10 s';
    afterEach(() => { setExecRoute(null); });

    const THROWS: ReadonlyArray<readonly [string, (at: string) => Promise<unknown>]> = [
        ['the wizard that reads a folder', (at) => analyseFolder(at)], ['the changes in the files list', (at) => gitTreeStatus(at)], ['the state of a file', (at) => gitFileStatus(at, 'readme.md')],
        ['a file as last committed', (at) => gitShowHead(at, 'readme.md')], ['the commits since', (at) => gitLogSince(at, 0)], ['a git action', (at) => gitRun(at, ['status'])], ['a commit by Genie', (at) => gitCommit(at, 'x')],
        ['what the trust step lists', (at) => folderGitConfig(at)],
    ];
    it.each(THROWS)('%s: it is said, and not taken for a no or for nothing there', async (_what, call) => {
        const at = work(); untrusted(); silent();
        await expect(call(at)).rejects.toThrow(NO_ANSWER); expect(heard()).toEqual([]);
    }, 60_000);

    const ANSWERS: ReadonlyArray<readonly [string, (at: string) => Promise<unknown>, object]> = [
        ['the Repository panel', (at) => repoStatus(at, '.'), { ok: false, error: NO_ANSWER }], ['its commit', (at) => repoCommit(at, '.', 'x'), { ok: false, error: NO_ANSWER }],
        ['its push', (at) => repoPush(at, '.'), { ok: false, error: NO_ANSWER }], ['its stage', (at) => repoStage(at, '.', ['readme.md']), { ok: false, error: NO_ANSWER }],
        ['a release tag', (at) => repoTagRelease(at, '.', 'v1.2.3', {}), { ok: false, error: NO_ANSWER }],
        ['a note of finished work', (at) => runGit(at, ['notes', 'list']), { ok: false, stdout: '', error: NO_ANSWER, refused: true }], ['the fetch before a save', (at) => save.fetchUpstream(at), { ok: false, reason: NO_ANSWER }],
    ];
    it.each(ANSWERS)('%s gives it as the reason', async (_what, call, said) => {
        const at = work(); untrusted(); silent(); expect(await call(at)).toEqual(said); expect(heard()).toEqual([]);
    }, 60_000);

    /** No answer to the looks of these numbers in this folder; each git asks twice. */
    const never = (at: string, from: number, to = from + 1) => { let looks = 0; silent((cwd) => cwd === slash(at) && ++looks >= from && looks <= to); };
    it('the repositories inside are not said to be none', async () => {
        const at = work('quiet'); untrusted(); never(at, 3); await expect(gitSubmodulesIn(at)).rejects.toThrow(NO_ANSWER);
        setExecRoute(null); expect((await gitSubmodulesIn(at)).map((r) => r.path)).toEqual(['sub']);
    }, 60_000);
    it('a person who has a name does not commit as Genie', async () => {
        const at = work('quiet'), was = git(at, 'rev-parse', 'HEAD'); writeFileSync(`${at}/readme.md`, 'new\n'); untrusted();
        never(at, 1); await expect(gitCommit(at, 'x')).rejects.toThrow(NO_ANSWER); expect(git(at, 'rev-parse', 'HEAD')).toBe(was);
    }, 60_000);
    it('a tag name is not called a wrong one, nor is it where the workspace waits for the yes', async () => {
        const at = work('quiet'); untrusted(); never(at, 1); expect(await repoTagRelease(at, '.', 'v1.2.3', {})).toEqual({ ok: false, error: NO_ANSWER });
        setExecRoute(null); expect(await repoTagRelease(at, '.', 'no good', {})).toEqual({ ok: false, error: '"no good" is not a tag name git takes.' });
        git(at, 'config', 'core.fsmonitor', program('own', 1)); expect(await repoTagRelease(at, '.', 'v1.2.3', {})).toEqual({ ok: false, error: GIT_NEEDS_TRUST });
    }, 60_000);
    it('nothing is saved over what others have, where git does not say what they have', async () => {
        const at = work('quiet'); untrusted();
        const saving = new WorkspaceSave({ git: save, fs: { readText: async () => null, folderProblem: async () => null, writeTextAtomic: async () => { throw new Error('written'); } }, liveModel: async () => ({ manifest: { name: 'x' }, manifestText: '{"name":"x"}', files: [] }) } as unknown as ConstructorParameters<typeof WorkspaceSave>[0]);
        // The fetch is answered; who is upstream is not.
        never(at, 3); expect((await saving.preview(at)).plan).toMatchObject({ ok: false, reason: `Nothing was saved. ${NO_ANSWER}` });
    }, 60_000);
    it('a worktree git may be busy in is not offered', async () => {
        const at = work('quiet'); git(at, 'worktree', 'add', '-q', '--detach', `${at}/.trees/w1`, 'origin/main'); git(`${at}/.trees/w1`, 'rm', '-q', '--cached', 'sub'); git(`${at}/.trees/w1`, 'commit', '-qm', 'alone'); untrusted();
        let looks = 0; silent((cwd) => cwd.endsWith('/.trees/w1') && ++looks <= 2);
        expect((await new WorkspaceStorage().measure(at, { chatFiles: [] })).items.find((i) => i.category === 'worktrees')).toMatchObject({ refusal: `Genie could not read its status: ${NO_ANSWER}` });
    }, 60_000);
    it('what is in the folder is not called all there is', async () => { const at = work('quiet'); untrusted(); silent(); expect(await leavesOut(at)).toBe(true); });
    it.each<readonly [string, (at: string) => Promise<unknown>]>([
        ['the Repository panel', async (at) => (await repoPush(at, '.') as { error?: string }).error],
        ['a new workspace', (at) => gitPushMain(at).then(() => 'pushed', (error: Error) => error.message)],
        ['the proof of work', async (at) => (await runGit(at, ['push', 'origin', 'HEAD'])).error],
    ])('a push that failed keeps git’s own words: %s', async (_who, push) => {
        const at = work('quiet'); farAway(at); untrusted(); let looks = 0; silent((cwd) => cwd === slash(at) && ++looks > 3);
        expect(await push(at)).toMatch(/transport 'file' not allowed/); expect(looks).toBeGreaterThan(3);
    }, 60_000);
    it('a folder that is not there is not said to wait for the yes', async () => { untrusted(); await expect(gitRun(`${root}/gone`, ['status'])).rejects.not.toThrow(GIT_NEEDS_TRUST); expect(await gitTreeStatus(`${root}/gone`)).toEqual({}); });
    it('the window is told as soon as git answers again', async () => {
        const at = work('quiet'); git(at, 'remote', 'set-url', 'origin', 'https://example.test/x.git');
        // The verdict's own look, then the one for what is left out: that one gets no answer.
        let looks = 0; silent((cwd) => cwd === at && ++looks > 2 && looks < 5);
        const { own, said } = named(300, at);
        try { await said(1, 'one:inside'); expect(looks).toBeGreaterThan(4); } finally { await own.close(); }
    }, 60_000);
    it('and a workspace that cannot be looked at is not called trusted', async () => {
        const at = work('quiet'); const { own } = named(3_600_000, at);
        try { await vi.waitFor(() => { expect(own.api.view('one')).toMatchObject({ trusted: true }); }, { timeout: 30_000 }); silent(); const view = await own.api.refresh('one'); expect([view?.trusted, view?.list.unread, view?.list.gitKeys]).toEqual([false, ['.'], []]); expect(own.api.view('one')?.trusted).toBe(false); expect(heard()).toEqual([]); }
        finally { await own.close(); }
    }, 60_000);
});

describe('a config that is not read whole', () => {
    const MB = 1024 * 1024;
    const lines = (bytes: number) => { const one = 'x'.repeat(900); let out = '[pad]\n'; for (let i = 0; out.length < bytes; i += 1) out += `\tk${i} = ${one}\n`; return out; };
    const config = (at: string, ...more: string[]) => writeFileSync(`${at}/.git/config`, readFileSync(`${at}/.git/config`, 'utf8') + more.join(''));
    const own = () => `[core]\n\tfsmonitor = ${program('own', 1)}\n`;
    /** What git says of the config, brought to `size` bytes with `own()` at its end. */
    const upTo = (at: string, size: number) => {
        const says = () => execFileSync('git', ['config', '--local', '--includes', '--list', '-z'], { cwd: at, maxBuffer: 64 * MB }).length;
        config(at, lines(size - says() - 8_000)); config(at, `\tlast = ${'y'.repeat(size - says() - 'pad.last'.length - 2)}\n`, own());
    };
    afterEach(() => { setExecRoute(null); setGitExecRoute(null); });

    const BIG: ReadonlyArray<readonly [string, (at: string) => void]> = [
        ['the line first and 5 MB behind it', (at) => config(at, own(), lines(5 * MB))],
        ['the line behind 5 MB', (at) => config(at, lines(5 * MB), own())],
        ['the 5 MB in an included file', (at) => { writeFileSync(`${at}/.git/more`, lines(5 * MB)); config(at, own(), '[include]\n\tpath = more\n'); }],
        ['the line just behind the limit', (at) => upTo(at, 4 * MB + 10)],
        // Git takes a folder for a repository's own also where the rest of it is somewhere else.
        ['5 MB, in a .git folder that only names where the rest is', (at) => { config(at, own(), lines(5 * MB)); renameSync(`${at}/.git`, `${at}/store`); mkdirSync(`${at}/.git`); for (const f of ['HEAD', 'index']) renameSync(`${at}/store/${f}`, `${at}/.git/${f}`); writeFileSync(`${at}/.git/commondir`, '../store'); }],
    ];
    it.each(BIG)('%s: git is not run there, and it is said', async (_what, make) => {
        const at = work('quiet'); make(at); rmSync(ran, { force: true }); untrusted();
        expect(git(at, 'rev-parse', '--is-inside-work-tree').trim()).toBe('true');
        await expect(gitMayRun(at)).rejects.toThrow(GIT_CONFIG_UNREAD);
        await expect(gitTreeStatus(at)).rejects.toThrow(GIT_CONFIG_UNREAD);
        expect(await repoStatus(at, '.')).toEqual({ ok: false, error: GIT_CONFIG_UNREAD });
        expect(await repoTagRelease(at, '.', 'v1.2.3', {})).toEqual({ ok: false, error: GIT_CONFIG_UNREAD });
        expect(await runGit(at, ['notes', 'list'])).toEqual({ ok: false, stdout: '', error: GIT_CONFIG_UNREAD, refused: true });
        expect(heard()).toEqual([]);
    }, 120_000);
    it('with the yes git runs there as git does', async () => {
        const at = work('quiet'); config(at, own(), lines(5 * MB)); older(`${at}/readme.md`); trusted(); await gitTreeStatus(at); expect(heard()).toContain('own');
    }, 60_000);

    /** That look of git's ends with this; everything else is the real git. */
    const answers = (scope: string, exitCode: number) => setExecRoute({
        exec: (b, a, o) => (a[0] === 'config' && a[1] === scope ? Promise.resolve({ stdout: '', exitCode, streams: { stdout: '', stderr: '' } }) : execInProcess(b, a, o)), stream: streamInProcess,
    });
    it('settings that cannot be read any more while a tag is made do not make its name a wrong one', async () => {
        const said: string[] = [];
        // From the first look on, then from the second on, and so on: one of them is the look between the checks and the name.
        for (let whole = 0; whole < 12; whole += 1) {
            const at = work('quiet'); untrusted(); let looks = 0;
            setExecRoute({ exec: (b, a, o) => (a[0] === 'config' && a[1] === '--local' && ++looks > whole ? Promise.resolve({ stdout: '', exitCode: 1, streams: { stdout: '', stderr: '' } }) : execInProcess(b, a, o)), stream: streamInProcess });
            const r = await repoTagRelease(at, '.', 'v1.2.3', {}); setExecRoute(null); said.push(r.ok ? 'done' : r.error);
        }
        expect(said[0]).toBe(GIT_CONFIG_UNREAD); expect(said.filter((s) => /tag name/.test(s))).toEqual([]);
        // CONTROL: the last of them got past the name.
        expect(said.at(-1)).not.toBe(GIT_CONFIG_UNREAD);
    }, 120_000);
    it('any failure of that look in a repository is one', async () => {
        const at = work('quiet'); untrusted(); answers('--local', 1); await expect(gitMayRun(at)).rejects.toThrow(GIT_CONFIG_UNREAD); answers('--local', 128); await expect(gitMayRun(at)).rejects.toThrow(GIT_CONFIG_UNREAD);
    }, 60_000);
    it('and so is one of the worktree’s own, where it has one', async () => {
        const at = work('quiet'); untrusted(); writeFileSync(`${at}/.git/config.worktree`, '[pad]\n\ta = 1\n'); answers('--worktree', 1); expect(await gitMayRun(at)).toBe(true);
        for (const says of ['true', 'yes', 'on', '1']) { git(at, 'config', 'extensions.worktreeConfig', says); await expect(gitMayRun(at)).rejects.toThrow(GIT_CONFIG_UNREAD); }
        writeFileSync(`${at}/.git/config`, readFileSync(`${at}/.git/config`, 'utf8').replace(/worktreeConfig = 1/i, 'worktreeConfig')); await expect(gitMayRun(at)).rejects.toThrow(GIT_CONFIG_UNREAD);
    }, 60_000);

    /** Git itself does not get through them either. What it says is said on, and nothing of it is taken for a folder with nothing in it. */
    const NEVER: ReadonlyArray<readonly [string, (at: string) => string, RegExp]> = [
        ['a line git cannot read', (at) => { config(at, own(), 'this is no line\n'); return at; }, /bad config line/],
        ['an included file git cannot read', (at) => { writeFileSync(`${at}/.git/bad`, 'no line\n'); config(at, own(), '[include]\n\tpath = bad\n'); return at; }, /bad config line/],
        ['a version of repository that git does not know', (at) => { config(at, own(), '[core]\n\trepositoryformatversion = 99\n'); return at; }, /99/],
        ['a .git file that leads nowhere', () => { const at = `${root}/broken${n++}`; mkdirSync(at); writeFileSync(`${at}/.git`, 'gitdir: nowhere\n'); return at; }, /repository/],
        ['the same, asked from a folder inside', () => { const at = `${root}/broken${n++}`; mkdirSync(`${at}/docs`, { recursive: true }); writeFileSync(`${at}/.git`, 'gitdir: nowhere\n'); return `${at}/docs`; }, /repository/],
    ];
    it.each(NEVER)('%s: git is not run there, and git’s own words are given', async (_what, make, words) => {
        const at = make(work('quiet')); untrusted();
        const said = await gitTreeStatus(at).then(() => 'nothing was said', (error: Error) => error.message);
        expect(said).toMatch(/^Genie could not read this repository’s git settings, so it does not use git here[.] This has to be fixed first[.] Git says: /); expect(said).toMatch(words);
        await expect(gitMayRun(at)).rejects.toThrow('Genie could not read this repository’s git settings'); expect(heard()).toEqual([]);
    }, 60_000);

    /** Git ends well with this as its list; everything else is the real git. */
    const lists = (text: string) => setExecRoute({ exec: (b, a, o) => (a[0] === 'config' && a[1] === '--local' ? Promise.resolve({ stdout: text, exitCode: 0, streams: { stdout: text, stderr: '' } }) : execInProcess(b, a, o)), stream: streamInProcess });
    const NUL = String.fromCharCode(0);
    /** Where a folder can stand to a repository, and what git itself finds there: `true` a repository, `false` none, `null` git gets no answer out of what is there. */
    const link = (to: string, at: string) => symlinkSync(to, at, process.platform === 'win32' ? 'junction' : 'dir');
    const store = (at: string) => { renameSync(`${at}/.git`, `${at}/store`); return `${at}/store`; };
    const bare = () => { const at = `${root}/bare${n++}`; git(root, 'init', '-q', '--bare', at); return at; };
    const alone = () => { const at = `${root}/none${n++}`; mkdirSync(`${at}/a/b`, { recursive: true }); return at; };
    const PLACES: ReadonlyArray<readonly [string, () => string, boolean | null]> = [
        ['the top folder', () => work('quiet'), true],
        ['a folder two levels inside', () => { const at = work('quiet'); mkdirSync(`${at}/a/b`, { recursive: true }); return `${at}/a/b`; }, true],
        ['a folder that is a git folder itself', bare, true],
        ['a folder inside one that is', () => `${bare()}/objects`, true],
        ['two levels inside one that is', () => `${bare()}/refs/heads`, true],
        ['the .git folder', () => `${work('quiet')}/.git`, true],
        ['a repository of a submodule', () => `${work('quiet')}/sub`, true],
        ['a worktree', () => { const at = work('quiet'); git(at, 'worktree', 'add', '-q', '--detach', `${at}/w1`); return `${at}/w1`; }, true],
        ['the git folder of a worktree', () => { const at = work('quiet'); git(at, 'worktree', 'add', '-q', '--detach', `${at}/w1`); return `${at}/.git/worktrees/w1`; }, true],
        ['.git that is a link', () => { const at = work('quiet'); link(store(at), `${at}/.git`); return at; }, true],
        ['.git that names the folder', () => { const at = work('quiet'); writeFileSync(`${at}/.git`, `gitdir: ${store(at)}\n`); return at; }, true],
        ['a folder reached by a link from outside', () => { const at = work('quiet'), out = alone(); link(`${at}/docs`, `${out}/a/way`); return `${out}/a/way`; }, true],
        ['a git folder that keeps the rest elsewhere', () => { const all = store(work('quiet')), at = `${alone()}/a`; writeFileSync(`${at}/HEAD`, readFileSync(`${all}/HEAD`)); writeFileSync(`${at}/commondir`, all); return at; }, true],
        ['the rest of it in another folder', () => { const at = work('quiet'), all = store(at); mkdirSync(`${at}/.git`); for (const f of ['HEAD', 'index']) renameSync(`${all}/${f}`, `${at}/.git/${f}`); writeFileSync(`${at}/.git/commondir`, '../store'); return at; }, true],
        ['its files are somewhere else', () => { const at = work('quiet'), out = alone(); git(at, 'config', 'core.worktree', out); return at; }, true],
        ['the same, by the worktree’s own config', () => { const at = work('quiet'), out = alone(); git(at, 'config', 'extensions.worktreeConfig', 'true'); git(at, 'config', '--worktree', 'core.worktree', out); return at; }, true],
        ['a .git folder without HEAD, inside a repository', () => { const at = work('quiet'); mkdirSync(`${at}/a/.git/objects`, { recursive: true }); mkdirSync(`${at}/a/.git/refs`); return `${at}/a`; }, true],
        ['nothing, here or above', () => `${alone()}/a/b`, false],
        ['a .git folder without HEAD, and nothing above', () => { const at = alone(); mkdirSync(`${at}/.git/objects`, { recursive: true }); mkdirSync(`${at}/.git/refs`); return at; }, false],
        ['a file called HEAD and no more', () => { const at = alone(); writeFileSync(`${at}/HEAD`, 'a note\n'); return at; }, false],
        ['a .git folder with a HEAD and no more', () => { const at = alone(); mkdirSync(`${at}/.git`); writeFileSync(`${at}/.git/HEAD`, 'ref: refs/heads/main\n'); return at; }, null],
        ['a .git file with no name in it', () => { const at = alone(); writeFileSync(`${at}/.git`, 'x\n'); return at; }, null],
        ['a commondir that leads nowhere', () => { const at = work('quiet'); writeFileSync(`${at}/.git/commondir`, '../gone'); return at; }, null],
    ];
    it.each(PLACES)('whether a folder is in a repository is what git finds, or it is not known: %s', async (_what, make, finds) => {
        const at = make(); let found: boolean;
        try { execFileSync('git', ['rev-parse', '--git-dir'], { cwd: at, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); found = true; } catch { found = false; }
        expect(found).toBe(finds === true);
        // Never "none" where git finds one, and not where it is not known either.
        expect(await repositoryAt(at) !== null).toBe(finds !== false);
        untrusted(); answers('--local', 128);
        if (finds === false) expect(await gitMayRun(at)).toBe(true); else await expect(gitMayRun(at)).rejects.toThrow('Genie could not read this repository’s git settings');
    }, 60_000);
    it('a folder in no repository costs one git, and where there is no git at all that is no fault', async () => {
        const at = `${alone()}/a/b`, repository = work('quiet'); untrusted(); const gits = counted(); expect(await gitMayRun(at)).toBe(true); expect(gits()).toBe(1);
        setExecRoute({ exec: () => Promise.reject(Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })), stream: streamInProcess }); expect([await gitMayRun(at), await gitMayRun(repository)]).toEqual([true, true]);
    }, 60_000);
    it('and where git is told of one that is not on the way up, it is not none either', async () => {
        const at = `${alone()}/a/b`; untrusted(); answers('--local', 128); process.env['GIT_DIR'] = `${work('quiet')}/.git`;
        try { expect(await repositoryAt(at)).toBeNull(); await expect(gitMayRun(at)).rejects.toThrow('Genie could not read this repository’s git settings'); } finally { delete process.env['GIT_DIR']; }
    }, 60_000);

    it('a list that is cut off is not whole, also where git ended well', async () => {
        const at = work('quiet'); untrusted();
        lists(`core.bare\nfalse${NUL}`); expect(await gitMayRun(at)).toBe(true);
        lists(''); expect(await gitMayRun(at)).toBe(true);
        for (const cut of ['core.bare\nfal', `core.bare\nfalse${NUL}user.name`]) { lists(cut); await expect(gitMayRun(at)).rejects.toThrow(GIT_CONFIG_UNREAD); }
    }, 60_000);
    it('a command that was cut off has not succeeded, whatever it ended with', () => {
        const cut = Object.assign(new Error('stdout maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
        expect([endedWith(0, cut), endedWith(null, cut), endedWith(3, cut), endedWith(128, null), endedWith(0, null)]).toEqual([1, 1, 3, 128, 0]);
    });

    it('a look that took its whole time is not waited for again by every page, and a mended config counts at once', async () => {
        const at = work('quiet'); untrusted(); let looks = 0;
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
        /** Git takes its time over this look, or it does not come at all. */
        const slow = (ms: number) => setExecRoute({ exec: (b, a, o) => { if (a[0] !== 'config') return execInProcess(b, a, o); looks += 1; vi.setSystemTime(Date.now() + ms); return Promise.reject(Object.assign(new Error('ended'), { code: 'ETIMEDOUT' })); }, stream: streamInProcess });
        const asked = async () => { const was = looks; await expect(gitMayRun(at)).rejects.toThrow('git did not answer within 10 s'); return looks > was; };
        try {
            slow(10_000); expect(await asked()).toBe(true); expect(await asked()).toBe(false); expect(await asked()).toBe(false);
            await expect(gitTreeStatus(at)).rejects.toThrow('git did not answer within 10 s');
            // After a minute git is asked again, so that whatever was mended elsewhere counts too.
            vi.setSystemTime(Date.now() + 61_000); expect(await asked()).toBe(true); expect(await asked()).toBe(false);
            // The config itself was changed: at once.
            config(at, '[user]\n\tname = b\n'); setExecRoute(null); expect(await gitMayRun(at)).toBe(true);
            // CONTROL: one that was ended early is asked again each time.
            slow(0); expect(await asked()).toBe(true); expect(await asked()).toBe(true);
        } finally { vi.useRealTimers(); }
    }, 60_000);

    const RIGHTLY: ReadonlyArray<readonly [string, (at: string) => string]> = [
        ['no repository', () => { const at = `${root}/none${n++}`; mkdirSync(at); return at; }],
        ['an empty config', (at) => { writeFileSync(`${at}/.git/config`, ''); return at; }],
        ['no config file', (at) => { rmSync(`${at}/.git/config`); return at; }],
        ['no config file, asked from a folder inside', (at) => { rmSync(`${at}/.git/config`); mkdirSync(`${at}/docs/a`, { recursive: true }); return `${at}/docs/a`; }],
        ['a config of its own allowed, none written', (at) => { git(at, 'config', 'extensions.worktreeConfig', 'true'); return at; }],
        ['an empty folder called .git, which git passes over', () => { const at = `${root}/none${n++}`; mkdirSync(`${at}/.git`, { recursive: true }); return at; }],
        ['several worktrees', (at) => { git(at, 'worktree', 'add', '-q', '--detach', `${at}/w1`); return at; }],
        ['one of several worktrees', (at) => { git(at, 'worktree', 'add', '-q', '--detach', `${at}/w1`); return `${at}/w1`; }],
        ['several worktrees with a config of their own, this one empty', (at) => { git(at, 'worktree', 'add', '-q', '--detach', `${at}/w1`); git(at, 'config', 'extensions.worktreeConfig', 'true'); return `${at}/w1`; }],
    ];
    it.each(RIGHTLY)('CONTROL %s: that is an answer', async (_what, make) => { const at = make(work('quiet')); untrusted(); expect(await gitMayRun(at)).toBe(true); expect(typeof await gitTreeStatus(at)).toBe('object'); }, 60_000);

    it('what writes more than may be read has not succeeded, also when it was through before it was ended', async () => {
        const much = (bytes: number, maxBuffer?: number) => execInProcess(process.execPath, ['-e', `process.stdout.write('x'.repeat(${bytes}))`], maxBuffer === undefined ? {} : { maxBuffer });
        for (const over of [1, 500, 20_000]) expect((await much(4 * MB + over)).exitCode).not.toBe(0);
        const whole = await much(4 * MB + 20_000, 8 * MB); expect([whole.exitCode, whole.stdout.length]).toEqual([0, 4 * MB + 20_000]);
    }, 60_000);
    it('a repository of very many files is not taken for one with others inside', async () => {
        const at = origin(`many${n++}`), id = git(at, 'rev-parse', 'HEAD:readme.md').trim();
        execFileSync('git', ['update-index', '--index-info'], { cwd: at, input: Array.from({ length: 60_000 }, (_, i) => `100644 ${id}\tsrc/a-folder-with-a-name/file-${i}.ts\n`).join(''), windowsHide: true });
        untrusted(); expect(await leavesOut(at)).toBe(false);
    }, 120_000);
    it('the window says it in these words', () => {
        expect(gitProblemWords(new Error(`Error invoking remote method: Error: ${GIT_CONFIG_UNREAD}`), 'Git did not answer in time.')).toBe(GIT_CONFIG_UNREAD);
        const git = gitConfigUnread('fatal: bad config line 8 in file .git/config\n'); expect(git).toBe('Genie could not read this repository’s git settings, so it does not use git here. This has to be fixed first. Git says: fatal: bad config line 8 in file .git/config');
        expect(gitProblemWords(new Error(`Error invoking remote method: Error: ${git}`), 'Git did not answer in time.')).toBe(git);
        expect(gitConfigUnread(' ')).toBe(GIT_CONFIG_UNREAD);
        // One short line, and no address: a name or a key can stand in one.
        const words = (said: string) => gitConfigUnread(said).split('Git says: ')[1]!;
        expect(words("fatal: detected dubious ownership in repository at '/srv/x'\nTo add an exception, call:\n\n\tgit config --global ...\n")).toBe("fatal: detected dubious ownership in repository at '/srv/x'");
        for (const address of ['https://someone:s3cret@example.test/a.git', 'https://example.test/a.git?token=s3cret', 'ssh://someone@example.test/a', 'someone@example.test:a/b.git', 'ext::sh -c s3cret'])
            expect(words(`fatal: bad config value '${address}' for 'remote.origin.url'`)).toBe("fatal: bad config value '(an address)' for 'remote.origin.url'");
        const long = words(`fatal: ${'x'.repeat(2_000)}`); expect(long.length).toBeLessThanOrEqual(160); expect(long).toMatch(/…$/);
        expect(gitProblemWords(new Error('git did not answer within 120 s'), 'Git did not answer in time.')).toBe('Git did not answer in time.');
    });
});

describe('a workspace with a repository whose git settings cannot be read', () => {
    const broken = (at: string) => { mkdirSync(`${at}/repos/api`, { recursive: true }); writeFileSync(`${at}/repos/api/.git`, 'gitdir: nowhere\n'); };
    const trust = (at: string, yes: string[] = []) => new WorkspaceTrust({
        readText: async (file) => (file.endsWith('project.json') ? JSON.stringify({ name: 'x', repos: [{ name: 'api', slug: 'api', path: 'repos/api' }] }) : null), gitConfig: folderGitConfig,
        workspaces: () => [{ id: 'one', path: at }], record: () => ({ carried: [], workspaces: Object.fromEntries(yes.map((id) => [id, 'x'])) }),
        recordWorkspace: async (id) => { yes.push(id); }, forgetWorkspace: async (id) => { yes.splice(0, yes.length, ...yes.filter((y) => y !== id)); }, approveSites: async () => {},
    } as ConstructorParameters<typeof WorkspaceTrust>[0]);
    it('it waits for the yes, and says which one', async () => {
        const at = work('quiet'); git(root, 'clone', '-q', `${root}/inner`, `${at}/repos/api`); git(`${at}/repos/api`, 'config', 'core.fsmonitor', program('own', 1)); writeFileSync(`${at}/repos/api/.git/config`, `${readFileSync(`${at}/repos/api/.git/config`, 'utf8')}this is no line\n`);
        const view = await trust(at).refresh('one'); expect([view?.trusted, view?.list.unread, view?.list.gitKeys]).toEqual([false, ['repos/api'], []]);
        untrusted(); await expect(gitTreeStatus(`${at}/repos/api`)).rejects.toThrow('Genie could not read this repository’s git settings'); expect(heard()).toEqual([]);
    }, 60_000);
    /** One that git cannot read, and then can: with a setting that waits for the yes. */
    const mended = (at: string) => { broken(at); return () => { rmSync(`${at}/repos/api`, { recursive: true }); git(root, 'clone', '-q', `${root}/inner`, `${at}/repos/api`); git(`${at}/repos/api`, 'config', 'core.fsmonitor', 'own.sh'); }; };
    it('what is found once it can be read is listed, where nobody has said yes', async () => {
        const at = work('quiet'), mend = mended(at), one = trust(at); await one.refresh('one'); mend();
        const view = await one.refresh('one'); expect(view).toMatchObject({ trusted: false, list: { gitKeys: [{ key: 'core.fsmonitor', value: 'own.sh' }] } }); expect(view!.list).not.toHaveProperty('unread');
    }, 60_000);
    it('a yes covers it as it covers any setting that comes later: given once, it stays', async () => {
        const at = work('quiet'), mend = mended(at), one = trust(at); await one.trust('one'); mend();
        const later = work('quiet'), other = trust(later); await other.trust('one'); git(later, 'config', 'core.fsmonitor', 'own.sh');
        const [a, b] = [await one.refresh('one'), await other.refresh('one')]; for (const view of [a, b]) expect(view).toMatchObject({ trusted: true, changed: false, list: { gitKeys: [{ key: 'core.fsmonitor', value: 'own.sh' }] } });
    }, 60_000);
    it('the yes can be given all the same, and a yes from before stands', async () => {
        const at = work('quiet'); broken(at); const one = trust(at);
        expect(await one.trust('one')).toMatchObject({ trusted: true }); expect(await one.refresh('one')).toMatchObject({ trusted: true });
        expect(await trust(at, ['one']).refresh('one')).toMatchObject({ trusted: true });
    }, 60_000);
    it('CONTROL one whose settings are read whole names none', async () => {
        const at = work('quiet'), view = await trust(at).refresh('one'); expect(view).toMatchObject({ trusted: true }); expect(view!.list).not.toHaveProperty('unread');
    }, 60_000);
    it('it is looked at again until it is mended, though no file the yes is about has changed', async () => {
        const at = work('quiet'); let ends = true;
        setExecRoute({ exec: (b, a, o) => (ends && a[0] === 'config' ? Promise.reject(Object.assign(new Error('ended'), { code: 'ETIMEDOUT' })) : execInProcess(b, a, o)), stream: streamInProcess });
        const { own } = named(3_600_000, at);
        try {
            await vi.waitFor(() => { expect(own.api.view('one')).toMatchObject({ trusted: false, list: { unread: ['.'] } }); }, { timeout: 30_000 });
            ends = false; await vi.waitFor(() => { expect(own.api.view('one')).toMatchObject({ trusted: true }); }, { timeout: 30_000 });
        } finally { setExecRoute(null); await own.close(); }
    }, 90_000);
});

describe('git that was ended before it was through', () => {
    afterEach(() => { setGitExecRoute(null); });
    const ENDED: ReadonlyArray<readonly [string, object]> = [
        ['it said more than is read', { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }], ['it took longer than this question may', { killed: true, signal: 'SIGTERM', code: null }],
        ['somebody else ended it', { killed: false, signal: 'SIGKILL', code: null }], ['what starts git for Genie is gone', { code: 'ESPAWNHOST' }],
    ];
    /** Every git ends so, and what it said until then is there. */
    const ends = (how: object) => setGitExecRoute((file, args, options, callback) =>
        execFile(file, [...args], options, (_e, stdout, stderr) => callback(Object.assign(new Error('ended'), how), String(stdout).slice(0, 5), stderr)));
    const READS: ReadonlyArray<readonly [string, (at: string) => Promise<unknown>]> = [
        ['the changes in the files list', (at) => gitTreeStatus(at)], ['the state of a file', (at) => gitFileStatus(at, 'readme.md')], ['a file as last committed', (at) => gitShowHead(at, 'readme.md')],
        ['the commits since', (at) => gitLogSince(at, 0)], ['the wizard that reads a folder', (at) => analyseFolder(at)], ['who is upstream, before a save', (at) => save.upstream(at)],
        ['what both have, before a save', (at) => save.mergeBase(at, 'origin/main')], ['what others have, before a save', (at) => save.show(at, 'origin/main', 'readme.md')],
    ];
    it.each(ENDED.flatMap(([why, how]) => READS.map(([what, call]) => [what, why, how, call] as const)))('%s, where %s: not taken for nothing there', async (_what, _why, how, call) => {
        const at = work('quiet'); untrusted(); ends(how); await expect(call(at)).rejects.toThrow(/^git /);
    }, 60_000);
    it('a person whose name git does not say does not commit as Genie', async () => {
        const at = work('quiet'), was = git(at, 'rev-parse', 'HEAD'); writeFileSync(at + '/readme.md', 'new'); untrusted(); let met = 0;
        setGitExecRoute((file, args, options, callback) => execFile(file, [...args], options, (error, out, err) => {
            if (!args.includes('user.name')) { callback(error, out, err); return; }
            met += 1; callback(Object.assign(new Error('ended'), { killed: false, signal: 'SIGKILL', code: null }), '', err);
        }));
        await expect(gitCommit(at, 'x')).rejects.toThrow(/^git /); expect([met, git(at, 'rev-parse', 'HEAD')]).toEqual([1, was]);
    }, 60_000);
    it.each(ENDED)('%s: a person who has a name does not commit as Genie, a tag name is not called a wrong one, and a commit is not said to be missing', async (_why, how) => {
        const at = work('quiet'), was = git(at, 'rev-parse', 'HEAD'); writeFileSync(`${at}/readme.md`, 'new\n'); untrusted(); ends(how);
        await expect(gitCommit(at, 'x')).rejects.toThrow(/^git /); expect(git(at, 'rev-parse', 'HEAD')).toBe(was);
        expect(await repoTagRelease(at, '.', 'v1.2.3', {})).toEqual({ ok: false, error: expect.stringMatching(/^git (?!.*tag name)/) });
        expect(await runGit(at, ['cat-file', '-e', 'HEAD^{commit}'])).toEqual({ ok: false, stdout: '', error: expect.stringMatching(/^git /), refused: true });
        await expect(gitSubmodulesIn(at)).rejects.toThrow(/^git /);
    }, 60_000);
    it('CONTROL git that says no is an answer', async () => {
        const at = `${root}/none${n++}`; mkdirSync(at); untrusted();
        expect([await gitTreeStatus(at), await gitFileStatus(at, 'x'), await gitShowHead(at, 'x'), await gitLogSince(at, 0), await save.upstream(at)]).toEqual([{}, null, null, [], null]);
    }, 60_000);
});
