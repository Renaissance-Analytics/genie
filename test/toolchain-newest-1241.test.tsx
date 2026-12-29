import './helpers/language-lists.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PackageManager, Platform, ToolStatus } from '../src/core/toolchain.js';
import { composeServices } from './helpers/compose-alone.js';
import { handleFeatureAction, type FeaturePorts } from '../src/main/feature-ipc.js';
import { launcherRows } from '../src/main/launcher-toolchain.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import { rememberedPackageManager } from '../src/main/toolchain-ops.js';
import { latestIndex, probeTools, runUpdate, type CommandRunner } from '../src/main/toolchain-prober.js';
import { ToolchainSurface, ToolUpdateActions } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';
import { toolchainProblems } from '../src/renderer/toolchain-view.js';
import { markupText } from './helpers/markup-text.js';
import { pressElement } from './helpers/press-element.js';

/**
 * Tynn #1241: UPDATE IS SHOWN ONLY WITH A NEWER VERSION TO GO TO. Composer 2.11.3, npm 11.19.1, Cargo 1.97.0, Git 2.56.0 and
 * Docker 29.9.3 each had a blue "Update", and no newer version was known of any of them.
 *
 * WHY it was not known: Git, Docker and Composer were read from `winget upgrade --id`, which lists a package only while it is
 * BEHIND, so "current" and "could not ask" were the same empty answer; its one row, with one space between the columns, was not
 * read either (the reader wanted two); and npm and Cargo had no source at all. Here each source answers for a current tool too.
 */

const ENOENT = (binary: string) => Object.assign(new Error(`spawn ${binary} ENOENT`), { code: 'ENOENT' });
const RUST_CHANNEL = 'https://static.rust-lang.org/dist/channel-rust-stable.toml';
const RUST = '[pkg.cargo]\nversion = "1.97.0 (aaaaaaaaa 2026-10-01)"\n\n[pkg.rust-std]\nversion = "9.9.9"\n\n[pkg.rustc]\nversion = "1.97.0 (bbbbbbbbb 2026-10-01)"\n';
const WEB: Record<string, unknown> = {
    'https://getcomposer.org/versions': { stable: [{ path: '/download/2.11.3/composer.phar', version: '2.11.3', 'min-php': 70205 }], preview: [{ version: '2.12.0-RC1' }] },
    'https://registry.npmjs.org/npm/latest': { name: 'npm', version: '11.19.1' },
    'https://registry.npmjs.org/@anthropic-ai%2Fclaude-code/latest': { version: '2.2.0' },
    'https://registry.npmjs.org/@openai%2Fcodex/latest': { version: '0.41.0' },
};
const NOTHING: Record<string, unknown> = {};
/** What winget prints for ONE package: its columns are as wide as their widest cell, so one space parts them. */
const winget = (name: string, id: string, installed: string, available: string | null): string => [
    '\r   - \r   | \r',
    available ? 'Name Id Version Available Source' : 'Name Id Version Source',
    '-------------------------------------------',
    [name, id, installed, ...(available ? [available] : []), 'winget'].join(' '),
].join('\r\n');

interface Machine { readonly platform: Platform; readonly packageManager: PackageManager | null; readonly versions: Record<string, string>; readonly commands: Record<string, string> }
function setup(m: Machine, web: Record<string, unknown> = WEB) {
    const run: CommandRunner = async (binary, args) => {
        // A Windows shim goes through cmd.exe: the tool is the first word after /c.
        const typed = binary === 'cmd.exe' ? args.slice(3).filter((a) => a !== 'call') : [binary, ...args];
        // On Windows the shim is named by its whole path when this machine has one (npm.cmd).
        const words = [typed[0]!.replace(/^.*[\\/]/, '').replace(/[.](cmd|bat|exe)$/i, ''), ...typed.slice(1)];
        const line = words.join(' ');
        if (words[1] === '--version' && m.versions[words[0]!]) return { stdout: m.versions[words[0]!]!, exitCode: 0 };
        for (const [starts, stdout] of Object.entries(m.commands)) if (line.startsWith(starts)) return { stdout, exitCode: 0 };
        throw ENOENT(words[0]!);
    };
    const asked: string[] = [];
    const latest = latestIndex({
        run, platform: m.platform, packageManager: async () => m.packageManager, languages: async () => undefined,
        fetchJson: async (url) => { asked.push(url); if (!(url in web)) throw new Error(`nothing at ${url}`); return web[url]; },
        fetchText: async (url) => { asked.push(url); if (url !== RUST_CHANNEL || web === NOTHING) throw new Error(`nothing at ${url}`); return RUST; },
    });
    const probe = async () => new Map((await probeTools(run, latest, m.platform)).map((s) => [s.tool, s] as const));
    return { probe, asked, latest };
}
const VERSIONS = { git: 'git version 2.56.0.windows.1', docker: 'Docker version 29.9.3, build abc', composer: 'Composer version 2.11.3 2026-10-01', npm: '11.19.1', cargo: 'cargo 1.97.0 (abc 2026-10-01)', rustc: 'rustc 1.97.0 (abc 2026-10-01)', claude: '2.2.0 (Claude Code)', codex: 'codex-cli 0.41.0' };
const WINDOWS: Machine = {
    platform: 'win32', packageManager: 'winget', versions: VERSIONS,
    commands: { 'winget list --id Git.Git': winget('Git', 'Git.Git', '2.56.0', null), 'winget list --id Docker.DockerDesktop': winget('Docker Desktop', 'Docker.DockerDesktop', '4.51.0', null) },
};
const FIVE = ['composer', 'npm', 'cargo', 'git', 'docker'] as const;

describe('#1241: a current tool is known to be current (the five of the picture, and the agent CLIs)', () => {
    it('Windows: each reads up to date, naming the version and who said it', async () => {
        const by = await setup(WINDOWS).probe();
        for (const tool of [...FIVE, 'rustc', 'claude-code', 'codex']) expect(by.get(tool), tool).toMatchObject({ tone: 'up-to-date', latest: expect.any(String), source: expect.any(String) });
        expect(by.get('git')).toMatchObject({ latest: '2.56.0', source: 'winget' });
        expect(by.get('composer')).toMatchObject({ latest: '2.11.3', source: 'getcomposer.org' });
        expect(by.get('npm')).toMatchObject({ latest: '11.19.1', source: 'npm registry' });
        expect(by.get('cargo')).toMatchObject({ latest: '1.97.0', source: 'rust-lang.org' });
    });

    it('Windows, behind: each names the newer version; Docker Desktop is compared with Docker Desktop, never with the engine’s number', async () => {
        const by = await setup({
            ...WINDOWS,
            versions: { ...VERSIONS, git: 'git version 2.50.1', composer: 'Composer version 2.8.1', npm: '10.9.0', cargo: 'cargo 1.90.0 (abc 2025-09-01)' },
            commands: { 'winget list --id Git.Git': winget('Git', 'Git.Git', '2.50.1', '2.56.0'), 'winget list --id Docker.DockerDesktop': winget('Docker Desktop', 'Docker.DockerDesktop', '4.48.0', '4.51.0') },
        }).probe();
        const rows = launcherRows({ tools: [...by.values()], checkedAt: 1 }).rows;
        expect(Object.fromEntries(rows.map((r) => [r.tool, r.to]))).toEqual({ composer: '2.11.3', npm: '11.19.1', cargo: '1.97.0', git: '2.56.0', docker: '4.51.0' });
        expect(by.get('docker')).toMatchObject({ installed: '29.9.3', tone: 'update-available', product: { name: 'Docker Desktop', installed: '4.48.0' } });
        expect(rows.find((r) => r.tool === 'docker')).toMatchObject({ label: 'Docker Desktop', installed: '4.48.0', to: '4.51.0' });
    });

    it('Linux: apt’s candidate, asked for in C’s words whatever the machine speaks; dnf’s newest; a package that is not installed says nothing', async () => {
        const apt = (installed: string) => `git:\n  Installed: ${installed}\n  Candidate: 1:2.51.0-1ubuntu1\n  Version table:\n`;
        const envs: unknown[] = [];
        const latest = latestIndex({
            run: async (_binary, _args, options) => { envs.push(options?.env); return { stdout: apt('1:2.43.0-1ubuntu7.3'), exitCode: 0 }; },
            platform: 'linux', packageManager: async () => 'apt', languages: async () => undefined, fetchJson: async () => null, fetchText: async () => '',
        });
        expect(await latest('git', '2.43.0')).toMatchObject({ version: '2.51.0', installed: '2.43.0', source: 'apt' });
        expect(envs).toEqual([{ LC_ALL: 'C' }]);
        const linux = (commands: Record<string, string>, packageManager: PackageManager): Machine => ({ platform: 'linux', packageManager, versions: {}, commands });
        expect(await setup(linux({ 'apt-cache policy git': apt('(none)') }, 'apt')).latest('git', '2.43.0')).toEqual({ none: true });
        expect(await setup(linux({ 'rpm -q --qf': '2.47.0\n', 'dnf -q repoquery': '2.49.0\n2.51.0\n' }, 'dnf')).latest('git', '2.47.0')).toMatchObject({ version: '2.51.0', installed: '2.47.0', source: 'dnf' });
    });

    it('macOS: brew says both numbers, for a formula and for a cask', async () => {
        const mac: Machine = { platform: 'darwin', packageManager: 'brew', versions: {}, commands: {
            'brew info --json=v2 git': JSON.stringify({ formulae: [{ name: 'git', versions: { stable: '2.56.0' }, installed: [{ version: '2.50.1' }] }], casks: [] }),
            'brew info --json=v2 docker-desktop': JSON.stringify({ formulae: [], casks: [{ token: 'docker-desktop', version: '4.51.0,205023', installed: '4.51.0,205023' }] }),
        } };
        expect(await setup(mac).latest('git', '2.50.1')).toMatchObject({ version: '2.56.0', installed: '2.50.1' });
        expect(await setup(mac).latest('docker', '29.9.3')).toMatchObject({ version: '4.51.0', installed: '4.51.0' });
    });

    it('rustc and cargo are one download, asked together', async () => {
        const s = setup(WINDOWS);
        await s.probe();
        expect(s.asked.filter((u) => u === RUST_CHANNEL)).toHaveLength(1);
    });

    it('CONTROL: no source answers: not known, never up to date', async () => {
        const by = await setup({ ...WINDOWS, commands: {} }, NOTHING).probe();
        for (const tool of FIVE) expect(by.get(tool), tool).toMatchObject({ tone: 'unknown', latest: null });
    });
});

describe('#1241: an update of Docker Desktop is judged by Docker Desktop', () => {
    it('4.48.0 to 4.51.0 with the same engine inside is an update, not "nothing was changed"', async () => {
        let at = '4.48.0';
        const run: CommandRunner = async (binary, args) => {
            if (binary === 'docker') return { stdout: 'Docker version 29.9.3, build abc', exitCode: 0 };
            if (args[0] === 'upgrade') { at = '4.51.0'; return { stdout: '', exitCode: 0 }; }
            return { stdout: winget('Docker Desktop', 'Docker.DockerDesktop', at, at === '4.51.0' ? null : '4.51.0'), exitCode: 0 };
        };
        expect(await runUpdate('docker', { platform: 'win32', packageManager: 'winget' }, run, '4.51.0')).toEqual({ kind: 'repaired', from: '4.48.0', to: '4.51.0' });
    });
});

describe('#1241: a first `winget list` on a fresh account asks about its source agreements', () => {
    /** Every winget call: its arguments and its limit. */
    const asking = (answer: () => Promise<{ stdout: string; exitCode: number }>) => {
        const calls: Array<{ readonly args: readonly string[]; readonly timeoutMs: number | undefined }> = [];
        const run: CommandRunner = async (binary, args, options) => {
            if (binary !== 'winget') return { stdout: 'Docker version 29.9.3, build abc', exitCode: 0 };
            calls.push({ args, timeoutMs: options?.timeoutMs });
            return answer();
        };
        return { run, calls };
    };
    const never = async (): Promise<never> => { throw new Error('no network in this test'); };

    it('each call accepts them and has a limit of a minute at most; one that runs into it is "not known"', async () => {
        const { run, calls } = asking(async () => { throw Object.assign(new Error('winget did not answer'), { code: 'ETIMEDOUT' }); });
        const latest = latestIndex({ run, platform: 'win32', packageManager: async () => 'winget', languages: async () => undefined, fetchJson: never, fetchText: never });
        expect(await latest('git', '2.56.0')).toBeNull();
        expect(await latest('docker', '29.9.3')).toBeNull();
        expect(calls).toHaveLength(2);
        for (const c of calls) { expect(c.args).toContain('--accept-source-agreements'); expect(c.timeoutMs).toBeLessThanOrEqual(60_000); }
    });

    it('the look before and after Docker Desktop’s update has that limit too, not the update’s half hour', async () => {
        const { run, calls } = asking(async () => ({ stdout: winget('Docker Desktop', 'Docker.DockerDesktop', '4.51.0', null), exitCode: 0 }));
        await runUpdate('docker', { platform: 'win32', packageManager: 'winget' }, run, '4.51.0');
        const looks = calls.filter((c) => c.args[0] === 'list');
        expect(looks).toHaveLength(2);
        for (const c of looks) expect(c.timeoutMs).toBeLessThanOrEqual(60_000);
        expect(calls.find((c) => c.args[0] === 'upgrade')?.timeoutMs).toBeUndefined();
    });

    it('a package manager that did not answer once is asked again; one that did is remembered', async () => {
        const answers: Array<PackageManager | null> = [null, 'winget', 'brew'];
        let asked = 0;
        const manager = rememberedPackageManager(async () => answers[asked++]!);
        expect([await manager(), await manager(), await manager()]).toEqual([null, 'winget', 'winget']);
        expect(asked).toBe(2);
    });
});

const t = (tool: string, installed: string, tone: ToolStatus['tone'], extra: Partial<ToolStatus> = {}): ToolStatus => ({ tool, installed, latest: null, tone, source: null, ...extra });
const render = (tools: ToolStatus[]) => renderToStaticMarkup(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools, checkedAt: 1 } }} onAction={() => {}} onNavigate={() => {}} />);
const card = (html: string, key: string) => { const at = html.indexOf(`data-tool-card="${key}"`); return html.slice(at, html.indexOf('</li>', at)); };
const words = (html: string) => markupText(html, ' ');
/** Every element a hook-free component draws, so a button's own onClick can be pressed. */
function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
    const out: ReactElement<Record<string, unknown>>[] = [];
    const walk = (n: ReactNode) => Children.forEach(n, (c) => {
        if (!isValidElement(c)) return;
        out.push(c as ReactElement<Record<string, unknown>>);
        walk((c.props as { children?: ReactNode }).children);
    });
    walk(node);
    return out;
}

describe('#1241: what a card says', () => {
    it.each(FIVE)('%s, newest not known: no Update; it says so, with Check now', (tool) => {
        const html = card(render([t(tool, '2.11.3', 'unknown')]), tool);
        expect(html).not.toContain('data-action="toolchain-update"');
        expect(html).not.toMatch(/>Update</);
        expect(words(html)).toMatch(/Could not look for newer versions[.]/);
        expect(html).toMatch(/<button[^>]*data-action="toolchain-check-tool"/);
        expect(html).toContain('Check now');
    });

    it('Check now asks for that one tool', () => {
        const sent: FeatureAction[] = [];
        const button = drawn(ToolUpdateActions({ t: t('git', '2.56.0', 'unknown'), busy: false, onAction: (a) => { sent.push(a); } })).find((e) => e.props['data-action'] === 'toolchain-check-tool');
        expect(button).toBeDefined();
        pressElement(button!);
        expect(sent).toEqual([{ kind: 'toolchain.checkUpdates', tool: 'git' }]);
    });

    it('up to date: said in words, no Update, no Check now', () => {
        const html = card(render([t('git', '2.56.0', 'up-to-date', { latest: '2.56.0' })]), 'git');
        expect(words(html)).toMatch(/Up to date/);
        expect(html).not.toMatch(/data-action="toolchain-(?:update|check-tool)"/);
    });

    it('a newer version: Update names it; Docker’s names Docker Desktop', () => {
        expect(words(card(render([t('git', '2.50.1', 'update-available', { latest: '2.56.0' })]), 'git'))).toMatch(/Update to 2[.]56[.]0/);
        const docker = card(render([t('docker', '29.9.3', 'update-available', { latest: '4.51.0', product: { name: 'Docker Desktop', installed: '4.48.0' } })]), 'docker');
        expect(words(docker)).toMatch(/Update Docker Desktop to 4[.]51[.]0/);
        expect(docker).toContain('data-version="4.51.0"');
    });

    it('a row that calls an older or equal version an update is not offered one', () => {
        for (const latest of ['2.56.0', '2.50.1', null]) expect(card(render([t('git', '2.56.0', 'update-available', { latest })]), 'git'), String(latest)).not.toContain('data-action="toolchain-update"');
    });

    it('a language Genie installs itself: a version it cannot install is never offered, here or in the launcher', () => {
        const go = t('go', '1.27.3', 'update-available', { latest: '1.27.5', installer: 'genie' });
        const html = card(render([go]), 'go');
        expect(html).not.toContain('data-action="toolchain-update"');
        expect(words(html)).toMatch(/1[.]27[.]5 is out; Genie cannot install it yet/);
        expect(launcherRows({ tools: [go], checkedAt: 1 }).rows).toEqual([]);
    });

    it('a security notice with no version to go to opens its details; it never says a bare "Update"', () => {
        const [problem] = toolchainProblems({ tools: [t('git', '2.50.1', 'security-update', { advisory: 'Git 2.50.1 is vulnerable' })], checkedAt: 1 });
        expect(problem).toMatchObject({ key: 'git', label: 'Details', action: null });
    });
});

describe('#1241: the launcher’s Updates window', () => {
    it('not known, up to date, or nothing newer: no row', () => {
        const tools = [t('git', '2.56.0', 'unknown'), t('npm', '11.19.1', 'up-to-date', { latest: '11.19.1' }), t('composer', '2.11.3', 'update-available', { latest: '2.11.3' })];
        expect(launcherRows({ tools, checkedAt: 1 }).rows).toEqual([]);
        // CONTROL: something newer is a row, and names it.
        expect(launcherRows({ tools: [t('composer', '2.11.3', 'update-available', { latest: '2.12.0' })], checkedAt: 1 }).rows).toMatchObject([{ tool: 'composer', to: '2.12.0' }]);
    });
});

describe('#1241: Check now, on the host', () => {
    it('reads that tool alone, and the time of the last whole check stays', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'newest-1241-'));
        const pty: PtyPort = {
            open: (o) => ({ id: 'term_1', pid: 1, shell: o.command ?? 'sh', scrollback: '' }),
            write: () => true, resize: () => true, kill: () => true, scrollback: () => '',
            onData: () => () => {}, onExit: () => () => {},
        };
        const services = await composeServices({ userData: dir, pty, v1Settings: () => null, caddyBin: null, frontDoorPort: 0, roster: () => [] });
        try {
            const read: string[] = [];
            const ports = { toolchain: { now: () => 9_000, probeTool: async (name: string) => { read.push(name); return t(name, '2.56.0', 'up-to-date', { latest: '2.56.0' }); } } } as unknown as FeaturePorts;
            const snap = await handleFeatureAction(services, { kind: 'toolchain.checkUpdates', tool: 'git' }, { toolStatuses: [t('git', '2.56.0', 'unknown'), t('npm', '11.0.0', 'unknown')], knowledgeQuery: '', toolchainCheckedAt: 5 }, ports);
            expect(read).toEqual(['git']);
            expect(snap.toolchain!.tools.map((x) => x.tone)).toEqual(['up-to-date', 'unknown']);
            expect(snap.toolchain!.checkedAt).toBe(5);
        } finally {
            await services.shutdown();
            await rm(dir, { recursive: true, force: true });
        }
    });
});
