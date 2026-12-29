// @vitest-environment happy-dom
import './helpers/language-lists.js';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kernelPackages } from '../src/core/pacman.js';
import { pacmanSystemUpdateSteps } from '../src/core/toolchain.js';
import type { ElevatedBatch, ElevatedResult } from '../src/core/elevation.js';
import { installTool, type ToolchainOpsPorts } from '../src/main/toolchain-ops.js';
import { runUpdate, type CommandRunner } from '../src/main/toolchain-prober.js';
import { pacmanSync } from '../src/main/pacman.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';

/**
 * TYNN #785, PART 2: GENIE UPDATES THE SYSTEM, THEN INSTALLS (the owner's standing rule: Genie manages every install and
 * upgrade; a person never runs one by hand). On an Arch machine behind its repositories an install alone is a partial
 * upgrade (php 8.5.13 needs libssl.so.4, which only the not-yet-upgraded openssl 4 has, job 1214-083311-fdb1ea), so it
 * is still refused. The refusal now carries what is behind, and the card offers "Update system, then install PHP". A
 * confirm says how many packages update, lists them behind a disclosure, and says when the kernel needs a restart. One
 * password prompt then runs the whole-system upgrade and the install, in that order, through the same elevated path.
 *
 * Omarchy: `omarchy-update` is a user-level script that calls sudo itself (its own password ask) and runs mise, theme and
 * firmware steps for the person who runs it; it cannot be a step of Genie's batch, which runs as root with an empty
 * stdin. So the upgrade is `pacman -Syu` with Omarchy's documented guard bypass (`OMARCHY_ALLOW_DIRECT_PACMAN=1`, which
 * /usr/bin/omarchy-update-pacman-guard names in its own refusal). On plain Arch the variable means nothing.
 */

const BEHIND = 'openssl 3.6.5-1 -> 4.1.1-1\ncurl 8.23.0-1 -> 8.24.0-1\nlinux-omarchy 6.17.1-1 -> 6.18.2-1\nlinux-omarchy-headers 6.17.1-1 -> 6.18.2-1\n';
const SI = 'Repository      : extra\nName            : php\nVersion         : 8.5.13-1\n\nRepository      : extra\nName            : php-cgi\nVersion         : 8.5.13-1\n';

describe('the plan: the whole-system upgrade, then the install, under ONE prompt', () => {
    it('two steps: pacman -Syu through Omarchy\'s guard bypass, then the install itself; no shell, no -Sy alone', () => {
        expect(pacmanSystemUpdateSteps(['php', 'php-cgi'])).toEqual({
            steps: [
                { command: 'env', args: ['OMARCHY_ALLOW_DIRECT_PACMAN=1', 'pacman', '-Syu', '--noconfirm'] },
                { command: 'pacman', args: ['-S', '--needed', '--noconfirm', 'php', 'php-cgi'] },
            ],
        });
        expect(pacmanSystemUpdateSteps(['php; rm -rf /'])).toMatchObject({ refused: expect.stringContaining('is not an Arch package name') });
    });

    it('the kernel among what updates: its package, never its headers, docs or firmware', () => {
        const pending = ['linux 6.18-1', 'linux-lts 6.12-1', 'linux-omarchy 6.18-1', 'linux-omarchy-headers 6.18-1', 'linux-firmware 2026-1', 'linux-api-headers 6.18-1', 'linux-docs 6.18-1', 'openssl 4.1.1-1']
            .map((l) => ({ name: l.split(' ')[0]!, from: '0', to: l.split(' ')[1]! }));
        expect(kernelPackages(pending)).toEqual(['linux', 'linux-lts', 'linux-omarchy']);
        expect(kernelPackages([{ name: 'openssl' }])).toEqual([]);
    });
});

// --- the machine side --------------------------------------------------------------------------------------------------

function arch(opts: { qu: string; elevate?: (b: ElevatedBatch) => ElevatedResult }) {
    const batches: ElevatedBatch[] = [];
    let installed = false;
    const run: CommandRunner = async (binary, args) => {
        if (binary === 'checkupdates') return { stdout: '', exitCode: 0 };
        if (binary === 'pacman' && args[0] === '-Si') return { stdout: SI, exitCode: 0 };
        if (binary === 'pacman' && args[0] === '-Sp') return { stdout: 'php 8.5.13-1\nphp-cgi 8.5.13-1\n', exitCode: 0 };
        if (binary === 'pacman' && args[0] === '-Qu') return { stdout: installed ? '' : opts.qu, exitCode: opts.qu && !installed ? 0 : 1 };
        if (binary === 'pacman' && args[0] === '-Q') return { stdout: 'openssl 3.6.5-1\ncurl 8.23.0-1\n', exitCode: 0 };
        if (binary === 'php' && installed) return { stdout: 'PHP 8.5.13 (cli)', exitCode: 0 };
        throw Object.assign(new Error(`spawn ${binary} ENOENT`), { code: 'ENOENT' });
    };
    const progress: Array<string | null> = [];
    const ports: ToolchainOpsPorts = {
        platform: 'linux',
        run,
        env: { get: () => undefined, set: () => {} },
        fs: { exists: () => false, readText: () => null, writeText: () => {}, mkdirp: () => {}, remove: () => {} },
        dataDir: '/home/genie/.genie/genie2-toolchain',
        systemRoot: '',
        packageManager: async () => 'pacman',
        elevate: async (batch) => {
            batches.push(batch);
            const r = opts.elevate ? opts.elevate(batch) : { kind: 'ran' as const, exitCode: 0, output: '', failedStep: null };
            if (r.kind === 'ran' && r.failedStep === null) installed = true;
            return r;
        },
        progress: (s) => { progress.push(s); },
    };
    return { batches, ports, progress };
}

describe('installing on a system behind its repositories', () => {
    it('without the go-ahead to update the system: refused, and the refusal carries what is behind and whether the kernel is', async () => {
        const m = arch({ qu: BEHIND });
        const r = await installTool('php', true, m.ports);
        expect(r).toMatchObject({
            kind: 'refused',
            systemUpdate: {
                packages: ['openssl 3.6.5-1 → 4.1.1-1', 'curl 8.23.0-1 → 8.24.0-1', 'linux-omarchy 6.17.1-1 → 6.18.2-1', 'linux-omarchy-headers 6.17.1-1 → 6.18.2-1'],
                kernel: ['linux-omarchy'],
                verb: 'install',
            },
        });
        // Never "run it yourself": Genie offers to do it.
        expect((r as { reason: string }).reason).not.toMatch(/pacman -Syu|omarchy-update/);
        // Plain words, sentence case: being behind is a normal state, said as such.
        expect((r as { reason: string }).reason).toBe('Your system is 4 packages behind Arch; installing php on its own could leave it unable to start');
        expect(m.batches).toEqual([]);
    });

    it('with it: ONE prompt naming the update and the packages, the upgrade first, the install chained after it; the kernel note on the result', async () => {
        const m = arch({ qu: BEHIND });
        const r = await installTool('php', true, m.ports, { systemUpdate: true });
        expect(m.batches).toEqual([{
            title: 'Update the system, then install php',
            items: ['update 4 system packages, the kernel among them', 'php', 'php-cgi'],
            steps: [
                { command: 'env', args: ['OMARCHY_ALLOW_DIRECT_PACMAN=1', 'pacman', '-Syu', '--noconfirm'] },
                { command: 'pacman', args: ['-S', '--needed', '--noconfirm', 'php', 'php-cgi'] },
            ],
        }]);
        expect(r).toEqual({ kind: 'installed', version: '8.5.13', note: 'the kernel was updated (linux-omarchy): restart the computer to load it' });
        // Progress throughout: the check, the update-and-install, the answer.
        expect(m.progress.filter((p): p is string => p !== null)).toEqual([
            'Checking what installing php would change',
            'Updating the system (4 packages), then installing php: pacman -Syu, then pacman -S --needed --noconfirm php php-cgi (as administrator) — Genie will ask for your password',
            'Checking that php answers',
        ]);
    });

    it('with it, no kernel among them: no restart note', async () => {
        const m = arch({ qu: 'openssl 3.6.5-1 -> 4.1.1-1\n' });
        const r = await installTool('php', true, m.ports, { systemUpdate: true });
        expect(m.batches[0]!.items).toEqual(['update 1 system package', 'php', 'php-cgi']);
        expect(r).toEqual({ kind: 'installed', version: '8.5.13' });
    });

    it('the upgrade fails: pacman\'s own words, and the install is left undone (the batch stops at the failed step)', async () => {
        const m = arch({ qu: BEHIND, elevate: () => ({ kind: 'ran', exitCode: 1, output: ':: Starting full system upgrade...\nerror: failed to commit transaction (conflicting files)', failedStep: 0 }) });
        const r = await installTool('php', true, m.ports, { systemUpdate: true });
        expect(r).toEqual({ kind: 'not-installed', reason: 'the system update (pacman -Syu) exited 1 (“error: failed to commit transaction (conflicting files)”), so php was not installed' });
    });

    it('nothing behind: the go-ahead changes nothing, the install runs alone', async () => {
        const m = arch({ qu: '' });
        await installTool('php', true, m.ports, { systemUpdate: true });
        expect(m.batches.map((b) => b.title)).toEqual(['Install php']);
        expect(m.batches[0]!.steps[0]).toEqual({ command: 'pacman', args: ['-Sy'] });
    });
});

describe('updating on a system behind its repositories: the same offer (no dead end)', () => {
    function archGit(qu: string, fail = false) {
        let version = '2.55.0';
        const run: CommandRunner = async (binary, args) => {
            if (binary === 'checkupdates') return { stdout: '', exitCode: 0 };
            if (binary === 'pacman' && args[0] === '-Si') return { stdout: 'Repository      : extra\nName            : git\nVersion         : 2.56.1-1\n', exitCode: 0 };
            if (binary === 'pacman' && args[0] === '-Sp') return { stdout: 'git 2.56.1-1\n', exitCode: 0 };
            if (binary === 'pacman' && args[0] === '-Qu') return { stdout: qu, exitCode: qu ? 0 : 1 };
            if (binary === 'pacman' && args[0] === '-Q') return { stdout: 'git 2.55.0-1\nopenssl 3.6.5-1\n', exitCode: 0 };
            if (binary === 'git') return { stdout: `git version ${version}`, exitCode: 0 };
            throw new Error(`spawn ${binary} ENOENT`);
        };
        const batches: ElevatedBatch[] = [];
        const elevate = async (b: ElevatedBatch): Promise<ElevatedResult> => {
            batches.push(b);
            if (fail) return { kind: 'ran', exitCode: 1, output: 'error: failed to commit transaction (conflicting files)', failedStep: 0 };
            version = '2.56.1';
            return { kind: 'ran', exitCode: 0, output: '', failedStep: null };
        };
        const where = { platform: 'linux' as const, packageManager: 'pacman' as const, pacman: pacmanSync({ run, dbPath: '/db', now: () => 0 }) };
        return { run, batches, elevate, where };
    }
    const QU = 'git 2.55.0-1 -> 2.56.1-1\nopenssl 3.6.5-1 -> 4.1.1-1\nlinux 6.17.1-1 -> 6.18.2-1\n';

    it('without the go-ahead: refused in plain words, WITH the offer (git itself is not counted)', async () => {
        const m = archGit(QU);
        const r = await runUpdate('git', m.where, m.run, null, undefined, m.elevate);
        expect(r).toEqual({ kind: 'refused', reason: 'Your system is 2 packages behind Arch; updating git on its own could leave it unable to start', systemUpdate: { packages: ['openssl 3.6.5-1 → 4.1.1-1', 'linux 6.17.1-1 → 6.18.2-1'], kernel: ['linux'], verb: 'update' } });
        expect(m.batches).toEqual([]);
    });

    it('with it: ONE prompt, the whole-system upgrade then the update; judged by what git answers after', async () => {
        const m = archGit(QU);
        const r = await runUpdate('git', m.where, m.run, null, undefined, m.elevate, { systemUpdate: true });
        expect(m.batches).toEqual([{
            title: 'Update the system, then update git',
            items: ['update 2 system packages, the kernel among them', 'git'],
            steps: [
                { command: 'env', args: ['OMARCHY_ALLOW_DIRECT_PACMAN=1', 'pacman', '-Syu', '--noconfirm'] },
                { command: 'pacman', args: ['-S', '--needed', '--noconfirm', 'git'] },
            ],
        }]);
        expect(r).toMatchObject({ kind: 'repaired', from: '2.55.0', to: '2.56.1', note: 'the kernel was updated (linux): restart the computer to load it' });
    });

    it('the upgrade fails: pacman\'s words, and git is not updated', async () => {
        const m = archGit(QU, true);
        expect(await runUpdate('git', m.where, m.run, null, undefined, m.elevate, { systemUpdate: true })).toEqual({ kind: 'refused', reason: 'the system update (pacman -Syu) exited 1 (“error: failed to commit transaction (conflicting files)”), so git was not updated' });
    });
});

// --- the card -----------------------------------------------------------------------------------------------------------

const t = (tool: string, installed: string | null, tone: 'up-to-date' | 'not-installed') => ({ tool, installed, latest: null, tone, source: null });
const defaults = { php: null, node: null, go: null, python: null, dotnet: null, rust: null, ruby: null, java: null };
const refusedPhp = (kernel: string[]) => ({
    tools: [t('php', null, 'not-installed')],
    checkedAt: Date.now(),
    php: { managed: [], system: null, available: [{ version: '8.5.13', installed: false }] },
    installs: { php: { label: 'pacman -S --needed --noconfirm php php-cgi (as administrator)', elevated: true } },
    defaults,
    refusals: [{
        tool: 'php',
        reason: 'Your system is 2 packages behind Arch; installing php on its own could leave it unable to start',
        systemUpdate: { packages: ['openssl 3.6.5-1 → 4.1.1-1', 'curl 8.23.0-1 → 8.24.0-1', ...kernel.map((k) => `${k} 6.17.1-1 → 6.18.2-1`)], kernel, verb: 'install' },
    }],
}) as unknown as FeatureData['toolchain'];

describe('the card: the button, the confirm, the go-ahead', () => {
    let host: HTMLDivElement;
    let root: Root;
    let sent: FeatureAction[];
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.append(host); root = createRoot(host); sent = []; });
    afterEach(() => { act(() => root.unmount()); host.remove(); });
    const show = (toolchain: FeatureData['toolchain']) => act(() => root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain }} onAction={async (a) => { sent.push(a); }} onNavigate={() => {}} />));
    const q = (sel: string) => host.querySelector<HTMLElement>(sel);

    it('being behind is a NOTICE, not an error: amber, sentence case, plain words, and Genie\'s own PHP named as the other way', () => {
        show(refusedPhp([]));
        const notice = q('[data-tool-card="php"] [data-tool-refusal="php"]')!;
        expect(notice.getAttribute('data-tone')).toBe('notice');
        expect(notice.className).toContain('text-[var(--warning)]');
        expect(notice.className).not.toContain('--danger');
        expect(q('[data-system-update-why="php"]')!.textContent).toBe('Your system is 2 packages behind Arch. Installing PHP on its own could leave it unable to start.');
        expect(q('[data-system-update-alternative="php"]')!.textContent).toBe('Genie\'s own PHP 8.5.13 needs no system update.');
    });

    it('the confirm\'s buttons come BEFORE the package list, so a long list never hides them', () => {
        show(refusedPhp([]));
        act(() => q('[data-action="toolchain-system-update"]')!.click());
        const confirm = q('[data-system-update-confirm="php"]')!;
        const order = [...confirm.querySelectorAll('[data-action="toolchain-system-update-confirm"], details[data-system-update-list]')].map((e) => e.tagName.toLowerCase());
        expect(order).toEqual(['button', 'details']);
    });

    it('the password lock sits on the action that asks for it ("Update and install"), not beside Cancel', () => {
        show(refusedPhp([]));
        act(() => q('[data-action="toolchain-system-update"]')!.click());
        const lock = q('[data-system-update-note="php"]')!;
        expect(lock.getAttribute('aria-label')).toBe('Asks for your password');
        expect(lock.previousElementSibling?.getAttribute('data-action')).toBe('toolchain-system-update-confirm');
        expect(lock.nextElementSibling?.getAttribute('data-action')).toBe('toolchain-system-update-cancel');
        // Control: Cancel is the last thing in the row; nothing (no lock) after it.
        expect(q('[data-action="toolchain-system-update-cancel"]')!.nextElementSibling).toBeNull();
    });

    it('the refused card offers "Update system, then install PHP"; nothing is sent until the confirm', () => {
        show(refusedPhp([]));
        const button = q('[data-tool-card="php"] [data-action="toolchain-system-update"]');
        expect(button?.textContent).toBe('Update system, then install PHP');
        expect(q('[data-system-update-confirm]')).toBeNull();
        act(() => button!.click());
        // Something is not installed here, so the open page has it looked for again: that one check, and nothing until the confirm.
        expect(sent).toEqual([{ kind: 'toolchain.check' }]);
        const confirm = q('[data-system-update-confirm="php"]')!;
        expect(confirm.textContent).toContain('Genie updates 2 packages on this computer, then installs PHP. It asks for your password once.');
        // The list behind a disclosure.
        const list = confirm.querySelector('details[data-system-update-list]')!;
        expect(list.querySelector('summary')!.textContent).toBe('The 2 packages');
        expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['openssl 3.6.5-1 → 4.1.1-1', 'curl 8.23.0-1 → 8.24.0-1']);
        expect(confirm.querySelector('[data-system-update-restart]')).toBeNull();
    });

    it('the kernel among them: the confirm says a restart is needed to load it', () => {
        show(refusedPhp(['linux-omarchy']));
        act(() => q('[data-action="toolchain-system-update"]')!.click());
        expect(q('[data-system-update-restart]')!.textContent).toBe('The kernel (linux-omarchy) updates too: restart the computer afterwards to load it.');
    });

    it('confirming sends the install with the go-ahead; Cancel sends nothing and closes it', () => {
        show(refusedPhp([]));
        act(() => q('[data-action="toolchain-system-update"]')!.click());
        act(() => q('[data-action="toolchain-system-update-cancel"]')!.click());
        expect(q('[data-system-update-confirm]')).toBeNull();
        expect(sent).toEqual([{ kind: 'toolchain.check' }]);
        act(() => q('[data-action="toolchain-system-update"]')!.click());
        act(() => q('[data-action="toolchain-system-update-confirm"]')!.click());
        expect(sent).toEqual([{ kind: 'toolchain.check' }, { kind: 'toolchain.install', tool: 'php', consent: true, systemUpdate: true }]);
    });

    it('an Update refused the same way offers "Update system, then update Git"; confirming sends the update with the go-ahead', () => {
        const git = {
            tools: [{ tool: 'git', installed: '2.55.0', latest: '2.56.1', tone: 'update-available', source: 'pacman (extra)' }],
            checkedAt: Date.now(),
            defaults,
            refusals: [{ tool: 'git', reason: 'Your system is 1 package behind Arch; updating git on its own could leave it unable to start', systemUpdate: { packages: ['openssl 3.6.5-1 → 4.1.1-1'], kernel: [], verb: 'update' } }],
        } as unknown as FeatureData['toolchain'];
        show(git);
        const notice = q('[data-tool-refusal="git"]')!;
        expect(notice.getAttribute('data-tone')).toBe('notice');
        expect(q('[data-system-update-why="git"]')!.textContent).toBe('Your system is 1 package behind Arch. Updating Git on its own could leave it unable to start.');
        const button = q('[data-action="toolchain-system-update"]')!;
        expect(button.textContent).toBe('Update system, then update Git');
        act(() => button.click());
        expect(q('[data-system-update-confirm="git"]')!.textContent).toContain('Genie updates 1 package on this computer, then updates Git. It asks for your password once.');
        act(() => q('[data-action="toolchain-system-update-confirm"]')!.click());
        expect(sent).toEqual([{ kind: 'toolchain.update', tool: 'git', systemUpdate: true }]);
    });

    it('CONTROL: a refusal with no offer has no such button', () => {
        const plain = { ...refusedPhp([]), refusals: [{ tool: 'php', reason: 'php-cgi is not in Arch\'s official repositories here' }] } as unknown as FeatureData['toolchain'];
        show(plain);
        expect(q('[data-tool-refusal="php"]')).not.toBeNull();
        expect(q('[data-action="toolchain-system-update"]')).toBeNull();
    });
});
