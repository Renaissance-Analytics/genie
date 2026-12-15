// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kernelPackages } from '../src/core/pacman.js';
import { pacmanSystemUpdateSteps } from '../src/core/toolchain.js';
import type { ElevatedBatch, ElevatedResult } from '../src/core/elevation.js';
import { installTool, type ToolchainOpsPorts } from '../src/main/toolchain-ops.js';
import type { CommandRunner } from '../src/main/toolchain-prober.js';
import { handleFeatureAction, type FeaturePorts, type FeatureState } from '../src/main/feature-ipc.js';
import type { InstallOutcome } from '../src/main/toolchain-ops.js';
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
        expect(kernelPackages([{ name: 'openssl', from: '3', to: '4' }])).toEqual([]);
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
            },
        });
        // Never "run it yourself": Genie offers to do it.
        expect((r as { reason: string }).reason).not.toMatch(/pacman -Syu|omarchy-update/);
        expect((r as { reason: string }).reason).toMatch(/this system is behind Arch's repositories \(4 packages\)/);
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

// --- the action and its state -------------------------------------------------------------------------------------------

describe('the action', () => {
    const offer = { packages: ['openssl 3.6.5-1 → 4.1.1-1'], kernel: [] as string[] };
    const state = (): FeatureState => ({}) as FeatureState;
    const portsWith = (install: NonNullable<NonNullable<FeaturePorts['toolchain']>['install']>): FeaturePorts => ({
        toolchain: { probe: async () => [], now: () => 1, install } as unknown as FeaturePorts['toolchain'],
    });

    it('a refusal with an offer reaches the row with the offer', async () => {
        const services = {} as Parameters<typeof handleFeatureAction>[0];
        const snap = await handleFeatureAction(services, { kind: 'toolchain.install', tool: 'php', consent: true }, state(), portsWith(async () => ({ kind: 'refused', reason: 'this system is behind', systemUpdate: offer }) as InstallOutcome));
        expect(snap.toolchain!.refusals).toEqual([{ tool: 'php', reason: 'this system is behind', systemUpdate: offer }]);
    });

    it('"Update system, then install" sends the install WITH the go-ahead; a plain Install sends none', async () => {
        const services = {} as Parameters<typeof handleFeatureAction>[0];
        const calls: unknown[][] = [];
        const install = async (...a: unknown[]) => { calls.push(a); return { kind: 'installed', version: '8.5.13' } as InstallOutcome; };
        await handleFeatureAction(services, { kind: 'toolchain.install', tool: 'php', consent: true, systemUpdate: true }, state(), portsWith(install));
        await handleFeatureAction(services, { kind: 'toolchain.install', tool: 'php', consent: true }, state(), portsWith(install));
        expect(calls).toEqual([['php', true, undefined, { systemUpdate: true }], ['php', true]]);
    });
});

// --- the card -----------------------------------------------------------------------------------------------------------

const t = (tool: string, installed: string | null, tone: 'up-to-date' | 'not-installed') => ({ tool, installed, latest: null, tone, source: null });
const defaults = { php: null, node: null, go: null, python: null, dotnet: null, rust: null, ruby: null, java: null };
const refusedPhp = (kernel: string[]) => ({
    tools: [t('php', null, 'not-installed')],
    checkedAt: 1,
    php: { managed: [], system: null, available: [{ version: '8.5.13', installed: false }] },
    installs: { php: { label: 'pacman -S --needed --noconfirm php php-cgi (as administrator)', elevated: true } },
    defaults,
    refusals: [{
        tool: 'php',
        reason: "this system is behind Arch's repositories (3 packages), so installing php from them alone would be a partial upgrade Arch does not support; Genie can update the whole system first, then install php",
        systemUpdate: { packages: ['openssl 3.6.5-1 → 4.1.1-1', 'curl 8.23.0-1 → 8.24.0-1', ...kernel.map((k) => `${k} 6.17.1-1 → 6.18.2-1`)], kernel },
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

    it('the refused card offers "Update system, then install PHP"; nothing is sent until the confirm', () => {
        show(refusedPhp([]));
        const button = q('[data-tool-card="php"] [data-action="toolchain-system-update"]');
        expect(button?.textContent).toBe('Update system, then install PHP');
        expect(q('[data-system-update-confirm]')).toBeNull();
        act(() => button!.click());
        expect(sent).toEqual([]);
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
        expect(sent).toEqual([]);
        act(() => q('[data-action="toolchain-system-update"]')!.click());
        act(() => q('[data-action="toolchain-system-update-confirm"]')!.click());
        expect(sent).toEqual([{ kind: 'toolchain.install', tool: 'php', consent: true, systemUpdate: true }]);
    });

    it('CONTROL: a refusal with no offer has no such button', () => {
        const plain = { ...refusedPhp([]), refusals: [{ tool: 'php', reason: 'php-cgi is not in Arch\'s official repositories here' }] } as unknown as FeatureData['toolchain'];
        show(plain);
        expect(q('[data-tool-refusal="php"]')).not.toBeNull();
        expect(q('[data-action="toolchain-system-update"]')).toBeNull();
    });
});
