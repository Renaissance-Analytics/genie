import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * EVERY GIT GENIE STARTS IS STARTED WITH THE ARGUMENTS OF `gitArgs` (main/git-read-policy.ts), which asks whether the person has said yes to the workspace and says what else goes with the command. A caller does not choose, and there is
 * no exception in a workspace: not in one Genie is still making either. Named here are the starters that are handed what `gitArgs` gave, git-read-policy.ts itself, and
 * the two that run in a folder of Genie's own, which is no workspace: what they are given is held to below.
 */
const POLICY = 'src/main/git-read-policy.ts', PORTS = 'src/main/git-ports.ts';
/** The function of each line that starts git with arguments `gitArgs` did not give. */
const KNOWN: Readonly<Record<string, readonly string[]>> = {
    // `answered` is held to its callers below.
    [POLICY]: ['answered'],
    // The starter under the limit is given its arguments, and `withinGitLimit` hands on what it is given; `git` is held to its callers below.
    [PORTS]: ['withinGitLimit', 'endable', 'endable', 'git'],
    // `start` and `started` are held to their callers below.
    'src/main/repo-git.ts': ['start', 'start'],
    'src/main/proof-of-done-host.ts': ['started'],
    // In Genie's own folder for deployments.
    'src/main/deploy-branch.ts': ['withGit'],
    'src/main/deploy-keys.ts': ['withGit'],
};
/** Who calls the private starter of git-ports.ts: one that has asked gitArgs, and one with the arguments of gitCommitStaged. */
const CALLERS = ['gitCommitAsStaged', 'gitRun'];
/** Not a start: git-files.ts asks only where the program lies, fancy-term-port.ts for the shell beside it, and git-exec.ts is what every start goes through. */
const NO_START = ['src/main/git-files.ts', 'src/main/fancy-term-port.ts', 'src/main/git-exec.ts'];

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /[.]tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
const START = /(?:resolveProgram|findProgram)[(]'git'|gitExecFile[(]|limit[.]git[(]|\w[(]['"`]git(?:[.]exe)?['"`], *(?:\[|\w)/;
const COMMENT = /^\s*(?:[*]|[/][/*])/;
/** The function a line is in: the last one declared at the left edge, at it or above it. */
const inside = (lines: readonly string[], at: number): string => {
    for (let i = at; i >= 0; i--) { const m = /^(?:export )?(?:async )?(?:function (\w+)|const (\w+)\b)/.exec(lines[i]!); if (m) return (m[1] ?? m[2])!; }
    return '(top)';
};
const starts = () => [...files('src/main'), ...files('src/core')].flatMap((file) => {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/), path = relative('.', file).split(sep).join('/');
    return lines.flatMap((line, i) => (START.test(line) && !COMMENT.test(line) ? [{ path, fn: inside(lines, i), given: /\bgiven\[\d\]/.test(line) }] : []));
});

describe('every start of git', () => {
    it('is given its arguments, or is named here', () => {
        const found: Record<string, string[]> = {};
        for (const s of starts()) if (!s.given && !NO_START.includes(s.path)) (found[s.path] ??= []).push(s.fn);
        expect(found).toEqual(KNOWN);
    });
    it('is found by this: the control', () => {
        const all = starts();
        for (const path of ['src/main/compliance-files.ts', 'src/main/dotenv-sync.ts', 'src/main/envelope-fs.ts', 'src/main/repo-visibility.ts', 'src/main/workspace-save-host.ts', 'src/main/workspace-storage-host.ts', PORTS, POLICY]) {
            expect(all.some((s) => s.path === path && s.given), path).toBe(true);
        }
    });
    it('`given` is only ever what gitArgs answered', () => {
        for (const path of new Set(starts().filter((s) => s.given && s.path !== POLICY).map((s) => s.path))) {
            const text = readFileSync(path, 'utf8'), asked = [...text.matchAll(/\bgitArgs[(]/g)].length;
            const taken = [...text.matchAll(/\bconst given = await gitArgs[(]|\bgitArgs[(].*[)][.]then[(][(]given[)]/g)].length;
            // envelope-fs.ts has another one of that name, an option of its own.
            const other = [...text.matchAll(/\b(?:const|let|var) given = (?!await gitArgs[(])(?!options[.]stagingBase;).*|^\s*given = .*/gm)].map((m) => m[0]);
            expect(asked, path).toBeGreaterThan(0);
            expect(taken, path).toBe(asked);
            expect(other, path).toEqual([]);
        }
    });
    it('of git-ports.ts outside gitArgs is by the functions named here', () => {
        const lines = readFileSync(PORTS, 'utf8').split(/\r?\n/);
        const callers = lines.flatMap((line, i) => (/(?<![.\w])git[(]/.test(line) && !COMMENT.test(line) && !/^(?:async )?function /.test(line) && !/^\s+git[(]args: /.test(line) ? [inside(lines, i)] : []));
        expect([...new Set(callers)].filter((fn) => fn !== 'endable').sort()).toEqual(CALLERS);
    });
    it('of git-read-policy.ts is a question of the check itself: the config lists, which file they are in, and what goes with all that keeps git out', () => {
        const lines = readFileSync(POLICY, 'utf8').split(/\r?\n/);
        expect(lines.flatMap((line, i) => (/\banswered[(]/.test(line) && !COMMENT.test(line) ? [inside(lines, i)] : []))).toEqual(['fromSettings', 'checksAt', 'ask', 'listing', 'unreadAt', 'readConfig']);
        expect(lines.find((line) => line.startsWith('const ask = '))).toContain('answered(cwd, [...APART(), ...args], ');
    });
    it('of proof-of-done-host.ts comes from runGit, with what gitArgs gave', () => {
        const text = readFileSync('src/main/proof-of-done-host.ts', 'utf8');
        expect([...text.matchAll(/(?<!function )\bstarted[(].*/g)].map((m) => m[0])).toEqual(['started(cwd, given[0]);']);
        expect(text).toMatch(/const given = await gitArgs[(]cwd, args[)]/);
    });
    it('of a deployment is in the folder Genie keeps for that, and git looks for no repository above it', () => {
        // The text is compared exactly, on purpose: whoever changes these lines reads this first.
        const look = 'A start of git for a deployment has changed (deploy-host.ts, deploy-branch.ts, deploy-keys.ts, deploy-stack.ts). It may stay outside gitArgs only while it runs in the folder of Genie\'s own under `deploy`, '
            + 'looks for no repository above it, takes only https and ssh addresses, no template and no submodules. If that still holds, write the new text here; if not, it goes through gitArgs (git-read-policy.ts).';
        const text = (path: string): string => readFileSync(path, 'utf8'), all = (of: string, what: RegExp): string[] => [...of.matchAll(what)].map((m) => m[0]);
        const host = text('src/main/deploy-host.ts'), branch = text('src/main/deploy-branch.ts'), keys = text('src/main/deploy-keys.ts'), stack = text('src/main/deploy-stack.ts');
        expect(all(host, /\bfolder = .*?[)],/g), look).toEqual(["folder = join(ports.home, 'deploy'),"]);
        expect(all(host, /(?:[(]ports[.]newestCommit [?][?] newestCommitAt[)]|\b(?:newestCommitAt|commitOnBranch|keyLook|stackAt))[(].*?[)]/g), look)
            .toEqual(['(ports.newestCommit ?? newestCommitAt)(repo, folder)', 'commitOnBranch(repo, commit, folder)', 'keyLook(folder)', 'stackAt(folder, of)']);
        // Nobody else starts them.
        const others = files('src').map((file) => relative('.', file).split(sep).join('/')).filter((path) => /(?<![.#\w])(?:newestCommitAt|commitOnBranch|keyLook|keysAtCommit|atCommit)[)]?[(<]/.test(text(path)));
        expect(others.sort(), look).toEqual(['src/main/deploy-branch.ts', 'src/main/deploy-host.ts', 'src/main/deploy-keys.ts', 'src/main/deploy-stack.ts']);
        expect(files('src').filter((file) => /import [{][^}]*\bstackAt\b[^}]*[}] from/.test(readFileSync(file, 'utf8'))).map((file) => relative('.', file).split(sep).join('/')), look).toEqual(['src/main/deploy-host.ts']);
        expect(all(stack, /\batCommit<.*?async/g), look).toEqual(['atCommit<Reply<{ readonly stack: Stack }>>(place, { url, commit }, async']);
        // Only an address as Genie writes it, with no sign-in in it.
        expect([branch, keys, stack].map((of) => all(of, /\brepositoryAt[(](?:repo[.])?url[)] !== (?:repo[.])?url\b/g).length), look).toEqual([2, 1, 1]);
        expect(all(branch, /\bquietly = .*/g).map((line) => line.includes('GIT_CEILING_DIRECTORIES: around') && line.includes("GIT_ALLOW_PROTOCOL: 'https:ssh'")), look).toEqual([true]);
        expect(all(branch, /\bask[(].*/g), look).toEqual(['ask(args, { cwd: cwd!, env: { ...quietly(folder), ...env } });', "ask(['ls-remote', '--', repo.url, ref], { cwd: folder, env: quietly(dirname(folder)) });"]);
        expect(all(branch, /\bcwd = .*/g), look).toEqual(["cwd = await mkdtemp(join(folder, 'look-'));"]);
        expect(all(branch, /\['init'.*?\]/g), look).toEqual(["['init', '--quiet', '--bare', '--template=', '.']"]);
        expect(all(branch, /\['-c', 'gc.*?\]/g).map((line) => line.includes("'--no-recurse-submodules'")), look).toEqual([true]);
        expect(all(keys, /\bcwd = .*/g), look).toEqual(["cwd = await mkdtemp(join(folder, 'look-'));"]);
        expect(all(keys, /\bconst all = .*/g).map((line) => line.includes('GIT_CEILING_DIRECTORIES: folder') && line.includes("GIT_ALLOW_PROTOCOL: 'https:ssh'")), look).toContain(true);
        expect(all(keys, /\brun[(].*?[)]/g), look).toEqual(['run(args, { cwd, env: all, ...(input === undefined ? {} : { input })']);
        expect(all(keys, /\['init'.*?\]/g), look).toEqual(["['init', '--quiet', '--bare', '--template=', '.']"]);
        expect(all(keys, /\['-c', 'gc.*?\]/g).map((line) => line.includes("'--no-recurse-submodules'")), look).toEqual([true]);
    });
    // `git` starts twice: what was asked for, and the rest of it where one of the paths waits. Both come from the policy.
    it('of repo-git.ts comes from `git` or from a commit', () => {
        const lines = readFileSync('src/main/repo-git.ts', 'utf8').split(/\r?\n/);
        expect(lines.flatMap((line, i) => (/(?<!function )\bstart[(]/.test(line) ? [inside(lines, i)] : []))).toEqual(['git', 'git', 'repoCommit']);
    });
});
