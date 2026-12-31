import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildPlan, parseEnvelopePlan, planProblem, startDraft, type SourceAnalysis } from '../src/core/envelope-plan.js';
import { unsafeGitKeys } from '../src/core/workspace-trust.js';
import { analyseFolder } from '../src/main/envelope-fs.js';
import { gitClone } from '../src/main/git-ports.js';
import { setGitReadPolicy, trustAwarePolicy, unknownGitSetting } from '../src/main/git-read-policy.js';
import { ReposStepView } from '../src/renderer/components/AddWorkspaceWizard.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/** A REPOSITORY ADDED FROM ITS GIT ADDRESS CAN BE MADE INTO A WORKSPACE (Tynn #1686), through Genie's own clone and the real git, with git read as the app reads it. */
registerAppIcons();
let home: string, from: string, into: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const repo = (name: string): string => {
    const at = join(home, name); execFileSync('git', ['init', '-q', '-b', 'main', at], { windowsHide: true });
    writeFileSync(join(at, 'readme.md'), `# ${name}\n`); git(at, 'add', '-A'); git(at, 'commit', '-q', '-m', 'first');
    return at;
};
const WAS = process.env.GIT_ALLOW_PROTOCOL;
beforeEach(() => {
    process.env.GIT_ALLOW_PROTOCOL = 'file';
    home = mkdtempSync(join(tmpdir(), 'git-address-')); from = repo('orchard-from'); into = join(home, 'orchard');
    setGitReadPolicy(trustAwarePolicy(() => false));
});
afterEach(() => {
    setGitReadPolicy(null); if (WAS === undefined) delete process.env.GIT_ALLOW_PROTOCOL; else process.env.GIT_ALLOW_PROTOCOL = WAS;
    rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});
const planOf = (analysis: SourceAnalysis) => buildPlan(startDraft(analysis, { parent: join(home, 'projects'), staged: true }));

describe('what Genie cloned from an address', () => {
    it('is built from that address', async () => {
        await gitClone(from, into); const read = await analyseFolder(into), plan = planOf(read);
        expect(read.repos[0]).toMatchObject({ originUrl: from, headRef: 'main' }); expect(read.repos[0]).not.toHaveProperty('unread');
        expect([plan.repos, planProblem(plan)]).toEqual([[{ name: 'orchard', url: from, local: false }], null]);
    });
    it('with submodules: they and the repository itself come from their addresses', async () => {
        const part = repo('part'); git(from, 'submodule', 'add', '-q', '--name', 'part', part, 'part'); git(from, 'commit', '-q', '-m', 'part');
        await gitClone(from, into); const read = await analyseFolder(into), plan = planOf(read);
        expect(read.repos[0]!.originUrl).toBe(from); expect(read.submodules.map((s) => [s.path, s.url])).toEqual([['part', part]]);
        expect([plan.repos.map((r) => [r.url, r.local]), planProblem(plan)]).toEqual([[[part, false]], null]);
    });
    it('one without a remote is said to have none', async () => {
        const read = await analyseFolder(from), plan = planOf(read);
        expect(read.repos[0]).toMatchObject({ originUrl: null }); expect(planProblem(plan)).toContain('has no remote to add it from');
        expect(renderToStaticMarkup(<ReposStepView draft={startDraft(read, { parent: '/w', staged: true })} onPatch={() => {}} onMode={() => {}} onPrimary={() => {}} />)).toContain('No remote to clone from');
    });
});

describe('a git setting Genie does not know', () => {
    const NAMES = 'its git config has newtool.command, a setting Genie does not know';
    it('is named, where the window said there is no remote: at the repository, and at the end', async () => {
        await gitClone(from, into); git(into, 'config', 'newtool.command', 'x');
        const read = await analyseFolder(into), draft = startDraft(read, { parent: '/w', staged: true }), problem = planProblem(buildPlan(draft));
        expect(read.repos[0]).toMatchObject({ originUrl: null, unread: 'newtool.command' });
        expect(problem).toContain(NAMES); expect(problem).not.toContain('no remote');
        const step = renderToStaticMarkup(<ReposStepView draft={draft} onPatch={() => {}} onMode={() => {}} onPrimary={() => {}} />);
        expect(step).toContain(NAMES); expect(step).not.toContain('No remote');
    });
    it('says the way out at the repository already, in the words of the last step', async () => {
        await gitClone(from, into); git(into, 'config', 'newtool.command', 'x');
        const draft = startDraft(await analyseFolder(into), { parent: '/w', staged: true }), OUT = 'Clone orchard yourself, and add its folder instead.';
        const step = (d: typeof draft) => renderToStaticMarkup(<ReposStepView draft={d} onPatch={() => {}} onMode={() => {}} onPrimary={() => {}} />);
        expect(planProblem(buildPlan(draft))).toContain(OUT); expect(step(draft)).toContain(OUT);
        expect(step({ ...draft, repos: draft.repos.map((r) => ({ ...r, name: ' ' })) })).toContain('Clone it yourself, and add its folder instead.');
    });
    it('is named beside a folder that is brought in from the disk, which can still be added', async () => {
        git(from, 'config', 'newtool.command', 'x');
        const draft = startDraft(await analyseFolder(from), { parent: join(home, 'projects') }), step = renderToStaticMarkup(<ReposStepView draft={draft} onPatch={() => {}} onMode={() => {}} onPrimary={() => {}} />);
        expect(step).toContain(NAMES); expect(step).toContain('Local path'); expect(step).not.toContain('yourself'); expect(planProblem(buildPlan(draft))).toBeNull();
    });
    it('is named for a repository inside the folder too', async () => {
        const inner = join(from, 'inner'); execFileSync('git', ['clone', '-q', repo('inner-from'), inner], { windowsHide: true }); git(inner, 'config', 'newtool.command', 'x');
        expect((await analyseFolder(from)).submodules.map((s) => [s.path, s.unread])).toEqual([['inner', 'newtool.command']]);
    });
    it('goes with the plan to the host, which says the same', async () => {
        await gitClone(from, into); git(into, 'config', 'newtool.command', 'x');
        const plan = planOf(await analyseFolder(into)), there = parseEnvelopePlan(JSON.parse(JSON.stringify(plan)))!;
        expect(planProblem(there)).toBe(planProblem(plan)); expect(planProblem(there)).toContain(NAMES);
        expect(parseEnvelopePlan({ ...plan, repos: [{ ...plan.repos[0], unread: 7 }] })).toBeNull();
    });
    it('that names an address is shown without it', async () => {
        git(from, 'config', 'http.https://someone:secret@git.example.test/.proxyfoo', 'x');
        expect(await unknownGitSetting(from)).toBe('http.….proxyfoo');
    });
    it('with a long name is cut at 80 characters', async () => {
        git(from, 'config', `newtool.${'a'.repeat(200)}.command`, 'x');
        const named = (await unknownGitSetting(from))!; expect(named).toBe(`newtool.${'a'.repeat(71)}…`); expect(named).toHaveLength(80);
        git(from, 'config', '--remove-section', `newtool.${'a'.repeat(200)}`); git(from, 'config', `newtool.${'a'.repeat(64)}.command`, 'x');
        expect(await unknownGitSetting(from)).toBe(`newtool.${'a'.repeat(64)}.command`);
    });
    it('is asked for only where git may not run', async () => {
        git(from, 'config', 'newtool.command', 'x'); expect(await unknownGitSetting(from)).toBe('newtool.command');
        setGitReadPolicy(trustAwarePolicy(() => true)); expect(await unknownGitSetting(from)).toBeNull();
    });
});

describe('the one setting git writes for a clone with its submodules', () => {
    it('is known', () => { expect(unsafeGitKeys([{ key: 'submodule.active', value: '.' }])).toEqual([]); });
    it.each(['submodule.recurse', 'submodule.alternatelocation', 'submodule.fetchjobs', 'submodule.x.update', 'submodule.active.update', 'xsubmodule.active', 'submodule.activex', 'submodulexactive', 'core.hookspath', 'core.fsmonitor', 'core.worktree', 'filter.x.clean', 'filter.x.smudge', 'filter.x.process'])('%s stays unknown', (key) => {
        expect(unsafeGitKeys([{ key, value: '.' }]).map((e) => e.key)).toEqual([key]);
    });
});
