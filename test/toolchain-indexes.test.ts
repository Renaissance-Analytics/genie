import { describe, expect, it } from 'vitest';
import { aptRow, brewRow, composerLatest, dnfRow, goLatest, latestFromNodeIndex, npmLatest, phpLatestFromReleases, pythonLatest, rustLatest, wingetRow } from '../src/core/toolchain-indexes.js';

/**
 * WHERE "LATEST" COMES FROM — pure parsers over what each source actually returns, so the honest
 * `unknown` tone is earned: a source that cannot be parsed yields null, never a guessed version.
 * Fixtures are the documented shapes, trimmed. Each source answers for a tool that is CURRENT too (Tynn #1241).
 */

describe('nodejs.org index.json', () => {
    const index = [
        { version: 'v23.1.0', lts: false, date: '2026-10-01' },
        { version: 'v22.24.0', lts: 'Jod', date: '2026-09-28' },
        { version: 'v22.23.2', lts: 'Jod', date: '2026-09-10' },
        { version: 'v20.19.0', lts: 'Iron', date: '2026-08-01' },
    ];

    it('the latest LTS, by default — current releases are not what a workstation should be told to install', () => {
        expect(latestFromNodeIndex(index)).toEqual({ version: '22.24.0', source: 'nodejs.org index (LTS)' });
    });

    it('the latest within an installed major when asked, so a 20.x machine is offered 20.19, not 22', () => {
        expect(latestFromNodeIndex(index, { major: 20 })).toEqual({ version: '20.19.0', source: 'nodejs.org index (LTS)' });
    });

    it('garbage or an empty index → null', () => {
        expect(latestFromNodeIndex([])).toBeNull();
        expect(latestFromNodeIndex('nope' as never)).toBeNull();
        expect(latestFromNodeIndex([{ version: 'v23.1.0', lts: false }])).toBeNull();
    });
});

describe('php.net releases', () => {
    it('the newest stable version across the active branches', () => {
        const releases = { '8.4': { version: '8.4.12', date: '2026-09-25' }, '8.3': { version: '8.3.26', date: '2026-09-25' }, '8.2': { version: '8.2.30' } };
        expect(phpLatestFromReleases(releases)).toEqual({ version: '8.4.12', source: 'php.net releases' });
        expect(phpLatestFromReleases(releases, { major: 8, minor: 3 })).toEqual({ version: '8.3.26', source: 'php.net releases' });
        expect(phpLatestFromReleases({})).toBeNull();
    });
});

describe('winget list --id', () => {
    const HEAD = 'Name Id Version Available Source\r\n----------------------------------\r\n';

    it('behind: the installed and the available version, with one space between the columns or many', () => {
        expect(wingetRow(`${HEAD}Git Git.Git 2.50.1 2.51.0 winget`, 'Git.Git')).toEqual({ installed: '2.50.1', latest: '2.51.0' });
        expect(wingetRow('Git                  Git.Git            2.50.1     2.51.0     winget', 'Git.Git')).toEqual({ installed: '2.50.1', latest: '2.51.0' });
    });

    it('current: no Available column, so the installed one IS the newest', () => {
        expect(wingetRow('Name Id Version Source\r\n----\r\nDocker Desktop Docker.DockerDesktop 4.51.0 winget', 'Docker.DockerDesktop')).toEqual({ installed: '4.51.0', latest: '4.51.0' });
    });

    it('after its spinner’s carriage returns; and "< 2.50.1", a version winget only bounds', () => {
        expect(wingetRow('   - \r   | \rGit Git.Git < 2.50.1 2.51.0 winget', 'Git.Git')).toEqual({ installed: '2.50.1', latest: '2.51.0' });
    });

    it('not installed by winget, an unknown version, another package, nothing: null, never a guess', () => {
        for (const out of ['No installed package found matching input criteria.', '', 'Git Git.Git Unknown 2.51.0 winget', 'Git LFS GitHub.GitLFS 3.6.0 winget']) expect(wingetRow(out, 'Git.Git'), out).toBeNull();
    });
});

describe('the other package managers', () => {
    it('brew: a formula and a cask; not installed or not JSON is null', () => {
        expect(brewRow(JSON.stringify({ formulae: [{ versions: { stable: '2.51.0' }, installed: [{ version: '2.50.1_1' }] }], casks: [] }))).toEqual({ installed: '2.50.1', latest: '2.51.0' });
        expect(brewRow(JSON.stringify({ formulae: [], casks: [{ version: '4.51.0,205023', installed: '4.48.0,201000' }] }))).toEqual({ installed: '4.48.0', latest: '4.51.0' });
        expect(brewRow(JSON.stringify({ formulae: [{ versions: { stable: '2.51.0' }, installed: [] }], casks: [] }))).toBeNull();
        expect(brewRow('not json')).toBeNull();
    });

    it('apt and dnf: the upstream version, without epoch and revision', () => {
        expect(aptRow('git:\n  Installed: 1:2.43.0-1ubuntu7.3\n  Candidate: 1:2.43.0-1ubuntu7.4\n')).toEqual({ installed: '2.43.0', latest: '2.43.0' });
        expect(aptRow('git:\n  Installed: (none)\n  Candidate: 1:2.43.0-1ubuntu7.4\n')).toBeNull();
        expect(dnfRow('2.47.0\n', '2.49.0\n2.51.0\n')).toEqual({ installed: '2.47.0', latest: '2.51.0' });
        expect(dnfRow('package git is not installed', '2.51.0')).toBeNull();
        expect(dnfRow('2.47.0', '')).toBeNull();
    });
});

describe('the vendors’ own lists', () => {
    it('getcomposer.org: the newest stable, never a preview', () => {
        expect(composerLatest({ stable: [{ version: '2.2.25' }, { version: '2.11.3' }], preview: [{ version: '2.12.0-RC1' }] })).toEqual({ version: '2.11.3', source: 'getcomposer.org' });
        for (const bad of [null, {}, { stable: 'x' }, { stable: [null, { version: 3 }] }]) expect(composerLatest(bad)).toBeNull();
    });

    it('Rust’s stable channel: the release’s number, not another package’s', () => {
        expect(rustLatest('[pkg.clippy]\nversion = "0.1.97 (a 2026-10-01)"\n\n[pkg.rustc]\nversion = "1.97.0 (a 2026-10-01)"\n')).toEqual({ version: '1.97.0', source: 'rust-lang.org' });
        expect(rustLatest('<html>')).toBeNull();
    });

    it('go.dev and python.org (one line, or all)', () => {
        expect(goLatest([{ version: 'go1.26.10', stable: true }, { version: 'go1.27.3', stable: true }])).toEqual({ version: '1.27.3', source: 'go.dev' });
        const python = [{ name: 'Python 3.15.1' }, { name: 'Python 3.13.9' }, { name: 'Python 3.13.15' }, { name: 'Python install manager 25.0' }];
        expect(pythonLatest(python, '3.13')).toEqual({ version: '3.13.15', source: 'python.org' });
        expect(pythonLatest(python, null)?.version).toBe('3.15.1');
        expect(pythonLatest(python, '3.1')).toBeNull();
        expect(goLatest({})).toBeNull();
    });

    it('the npm registry', () => {
        expect(npmLatest({ version: '2.0.14' })).toEqual({ version: '2.0.14', source: 'npm registry' });
        for (const bad of [null, {}, { version: 2 }, { error: 'not found' }, { version: 'x' }]) expect(npmLatest(bad)).toBeNull();
    });
});
