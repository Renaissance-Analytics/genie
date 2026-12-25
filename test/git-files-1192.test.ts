import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandFiles, GIT_FILE_WORDS } from '../src/main/command-files.js';
import { gitConfigEntries, GitFiles } from '../src/main/git-files.js';

/** TYNN #1192: the files git reads its configuration from, and what that configuration names, beside what the real git says. */
let root = '', ws = '', home = '';
beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-git-files-')));
    ws = join(root, 'ws'); home = join(root, 'person');
    mkdirSync(ws); mkdirSync(home);
    // The person's and the machine's own configuration stay out, for git and for Genie alike.
    for (const name of ['HOME', 'USERPROFILE']) vi.stubEnv(name, home);
    for (const name of ['GIT_CONFIG_GLOBAL', 'XDG_CONFIG_HOME', 'GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_COUNT', 'GIT_DIR']) vi.stubEnv(name, undefined);
    vi.stubEnv('GIT_CONFIG_SYSTEM', join(root, 'none'));
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; };
const sl = (path: string) => path.replaceAll('\\', '/');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const why = (path: string, cwd = ws) => new CommandFiles({ cwd, home, root: join(root, 'data'), configDir: join(root, 'claude-home'), managedDir: join(root, 'managed'), since: Date.now() }).why(path);

/** Every file git reads in that folder, and the folder it takes hooks from there. */
function readByGit(cwd: string): { files: string[]; hooks: string } {
    const said = execFileSync('git', ['config', '--list', '--includes', '--show-origin', '-z'], { cwd, encoding: 'utf8' }).split('\0');
    const files = said.filter((_, i) => i % 2 === 0).filter((origin) => origin.startsWith('file:')).map((origin) => resolve(cwd, origin.slice(5)));
    const hooks = execFileSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd, encoding: 'utf8' }).trim();
    return { files: [...new Set(files)], hooks: isAbsolute(hooks) ? resolve(hooks) : resolve(cwd, hooks) };
}
async function coversWhatGitReads(cwd: string): Promise<ReturnType<typeof readByGit>> {
    const read = readByGit(cwd);
    for (const file of read.files) expect(await why(file, cwd), file).toBe(GIT_FILE_WORDS);
    expect(await why(join(read.hooks, 'pre-commit'), cwd), read.hooks).toBe(GIT_FILE_WORDS);
    return read;
}
const repository = (at: string) => { mkdirSync(at, { recursive: true }); git(at, 'init', '-q'); put(join(at, 'a.txt'), 'a'); git(at, 'add', 'a.txt'); git(at, 'commit', '-qm', 'one'); };

describe('a configuration is read as git reads it', () => {
    const FORMS: readonly (readonly [string, string])[] = [
        ['a remark after a value', '[core]\n\thooksPath = .husky ; ours\n[include]\n\tpath = ../x # y\n'],
        ['a remark with no space before it', '[core]\n\thooksPath = .husky;ours\n\teditor = vi#x\n'],
        ['a remark sign in quotes', '[core]\n\thooksPath = "a;b" # c\n\teditor = "x # y" z ; w\n'],
        ['a remark on a line of its own', '; one\n # two\n[core] ; three\n\tbare = false\n#hooksPath = no\n'],
        ['a remark that ends in a backslash', '[core]\n\teditor = vi ; ends \\\n\tbare = false\n'],
        ['a key on its section’s line', '[core] hooksPath = hooks\n[filter "Big X"] smudge = a.sh\n\tclean = b.sh\n'],
        ['sections’ names', '[Core]\n\tHooksPath = x\n[Filter "a\\"b\\\\c]d"]\n\tSmudge = y\n[branch.Main]\n\tmerge = z\n[a   "b"]\n\tc = d\n'],
        ['a value over several lines', '[core]\n\teditor = one \\\n  two\\\nthree\n\thooksPath = "a \\\nb"\n'],
        ['quotes in the middle, and what is escaped', '[alias]\n\ta = !sh "my tools/x.sh" \\"q\\" \\\\ \\t|\\n|\n\tb = " led and trailed "  \n\tc = x"  "y\n'],
        ['spaces around and inside', '[core]\n\teditor   =   a  b\t \n\tpager=less\n\tbare\n'],
        ['a key with no value, and an empty one', '[core]\n\tbare\n\teditor =\n\tpager = ""\n'],
        ['Windows’ line ends', '[core]\r\n\thooksPath = .husky\r\n[include]\r\n\tpath = a \\\r\nb\r\n'],
        ['a mark at its start', '\uFEFF[core]\n\thooksPath = .husky\n'],
        ['no line end at its end', '[core]\n\thooksPath = .husky'],
        ['a remark and no line end', '[core]\n\thooksPath = .husky # x'],
        ['the same key more than once', '[core]\n\teditor = a\n[core]\n\teditor = b\n'],
    ];
    it.each(FORMS)('%s', (_name, text) => {
        const file = put(join(root, 'form'), text);
        const said = execFileSync('git', ['config', '--file', file, '--list', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter((e) => e !== '');
        expect(said.length).toBeGreaterThan(0);
        const theirs = said.map((e) => { const at = e.indexOf('\n'); return at < 0 ? { key: e, value: '' } : { key: e.slice(0, at), value: e.slice(at + 1) }; });
        expect(gitConfigEntries(text)).toEqual(theirs);
    });
});

describe('every file git reads is one, and what it names', () => {
    it('a folder for hooks and an included file, with a remark behind them', async () => {
        repository(ws);
        put(join(ws, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n\tbare = false\n\thooksPath = .husky ; ours\n[include]\n\tpath = ../more.gitconfig # theirs\n');
        put(join(ws, 'more.gitconfig'), '[filter "x"]\n\tclean = cat\n');
        const { files, hooks } = await coversWhatGitReads(ws);
        expect(files).toContain(resolve(ws, 'more.gitconfig'));
        expect(hooks).toBe(resolve(ws, '.husky'));
        expect(await why(join(ws, 'a.txt'))).toBeNull();
    });

    it('a program’s script, its path in quotes with a space', async () => {
        repository(ws);
        put(join(ws, '.git', 'config'), '[core]\n\tbare = false\n[filter "x"]\n\tsmudge = sh \\"my tools/smudge.sh\\" %f\n');
        expect(await why(join(ws, 'my tools', 'smudge.sh'))).toBe(GIT_FILE_WORDS);
        expect(await why(join(ws, 'my tools', 'other.sh'))).toBeNull();
    });

    it('in a linked worktree: the repository’s, and what the worktree’s own names', async () => {
        repository(ws);
        const tree = join(root, 'tree');
        git(ws, 'worktree', 'add', '-q', '--detach', tree);
        git(ws, 'config', 'extensions.worktreeConfig', 'true');
        git(tree, 'config', '--worktree', 'core.hooksPath', 'tree-hooks');
        git(tree, 'config', '--worktree', 'include.path', sl(join(tree, 'tree.gitconfig')));
        put(join(tree, 'tree.gitconfig'), '[filter "x"]\n\tclean = tools/clean.sh\n');
        const { files, hooks } = await coversWhatGitReads(tree);
        expect(files).toContain(resolve(tree, 'tree.gitconfig'));
        expect(files).toContain(resolve(ws, '.git', 'worktrees', 'tree', 'config.worktree'));
        expect(hooks).toBe(resolve(tree, 'tree-hooks'));
        expect(await why(join(tree, 'tools', 'clean.sh'), tree)).toBe(GIT_FILE_WORDS);
        // The worktree's own words are for the worktree.
        expect(await why(join(ws, 'tree-hooks', 'pre-commit'))).toBeNull();
    });

    it('in a submodule of a linked worktree', async () => {
        repository(ws); repository(join(root, 'lib'));
        git(ws, 'submodule', 'add', '-q', sl(join(root, 'lib')), 'libs/x'); git(ws, 'commit', '-qm', 'two');
        const tree = join(root, 'tree'), sub = join(tree, 'libs', 'x');
        git(ws, 'worktree', 'add', '-q', '--detach', tree); git(tree, 'submodule', 'update', '--init', '-q');
        git(sub, 'config', 'extensions.worktreeConfig', 'true');
        git(sub, 'config', 'include.path', sl(join(sub, 'sub.gitconfig'))); put(join(sub, 'sub.gitconfig'), '[filter "x"]\n\tclean = cat\n');
        git(sub, 'config', '--worktree', 'core.hooksPath', 'sub-hooks');
        const { files, hooks } = await coversWhatGitReads(sub);
        expect(files).toContain(resolve(sub, 'sub.gitconfig'));
        expect(hooks).toBe(resolve(sub, 'sub-hooks'));
        // Also from the worktree around it.
        expect(await why(join(sub, 'sub-hooks', 'pre-commit'), tree)).toBe(GIT_FILE_WORDS);
    });

    it('the person’s, where the environment says it is, and the machine’s, with what they name', async () => {
        repository(ws);
        const names = (which: string) => `[include]\n\tpath = ${sl(join(root, 'named', which))}\n`;
        for (const which of ['usual', 'xdg', 'global', 'system']) put(join(root, 'named', which), '[filter "x"]\n\tclean = cat\n');
        put(join(home, '.gitconfig'), names('usual'));
        vi.stubEnv('XDG_CONFIG_HOME', join(root, 'elsewhere')); put(join(root, 'elsewhere', 'git', 'config'), names('xdg'));
        vi.stubEnv('GIT_CONFIG_SYSTEM', put(join(root, 'machine', 'gitconfig'), names('system')));
        const usual = await coversWhatGitReads(ws);
        for (const which of ['usual', 'xdg', 'system']) expect(usual.files, which).toContain(resolve(root, 'named', which));
        vi.stubEnv('GIT_CONFIG_GLOBAL', put(join(root, 'global', 'my.config'), names('global')));
        expect((await coversWhatGitReads(ws)).files).toEqual(expect.arrayContaining([resolve(root, 'global', 'my.config'), resolve(root, 'named', 'global')]));
        expect(await why(join(root, 'named', 'nothing'))).toBeNull();
    });

    it('the machine’s, where the environment Genie starts git with says it is, whatever git answers', async () => {
        const at = put(join(root, 'machine', 'gitconfig'), '');
        // Git, asked here, says another place: its own. Genie asks it once, so nothing of this test may be in that answer.
        vi.stubEnv('GIT_CONFIG_SYSTEM', undefined);
        expect(await new GitFiles(ws, home, { GIT_CONFIG_SYSTEM: at }).has(at, at)).toBe(true);
        expect(await new GitFiles(ws, home, {}).has(at, at)).toBe(false);
    });

    it('the machine’s, where git itself says it is', async () => {
        vi.stubEnv('GIT_CONFIG_SYSTEM', undefined);
        const at = execFileSync('git', ['var', 'GIT_CONFIG_SYSTEM'], { cwd: root, encoding: 'utf8' }).trim();
        expect(at).not.toBe('');
        expect(await why(resolve(at))).toBe(GIT_FILE_WORDS);
    });

    it('what the environment itself says', async () => {
        repository(ws);
        vi.stubEnv('GIT_CONFIG_COUNT', '1'); vi.stubEnv('GIT_CONFIG_KEY_0', 'core.hooksPath'); vi.stubEnv('GIT_CONFIG_VALUE_0', 'env-hooks');
        expect((await coversWhatGitReads(ws)).hooks).toBe(resolve(ws, 'env-hooks'));
    });
});
