import { describe, expect, it } from 'vitest';
import { planCliUpdate } from '../src/core/cli-repair.js';
import type { ProviderHealth } from '../src/core/provider-health.js';
import { startupTasks, type StartupTaskPorts } from '../src/core/startup-updates.js';
import { runCliUpdate } from '../src/main/cli-repair.js';

/**
 * THE VERSION ANNOUNCED IS THE VERSION INSTALLED (Tynn #795). Genie's start read the newest Claude Code (2.1.347), said
 * "Updating Claude Code 2.1.340 → 2.1.347", and ran `claude update`, which installs whatever is newest AT THAT MOMENT: a
 * release landed between the read and the install, and 2.1.348 went in (gate 1215-194050-22dea1, cli-drain.log line 8).
 * The update now installs exactly the version it read and announced, where the vendor's tool takes a version (Claude Code:
 * `claude install <version>`, its installer's version argument). Where it does not (Codex's installer), the result names
 * the version measured after, and says it is not the one announced.
 */

const NATIVE = '/home/u/.local/bin/claude';
const health = (over: Partial<ProviderHealth> = {}): ProviderHealth => ({ provider: 'claude', ok: true, installed: true, signedIn: true, version: '2.1.340 (Claude Code)', program: NATIVE, fault: null, words: null, checkedAt: 1, copy: { using: 'genie', path: NATIVE, others: [] }, ...over });

/** The vendor: what is newest NOW, which moves; an update with no version takes it, one with a version takes that. */
function vendor(newestAtInstall: string, from = '2.1.340') {
    let installed = from;
    const ran: Array<[string, readonly string[]]> = [];
    return {
        ran,
        installed: () => installed,
        run: async (binary: string, args: readonly string[]) => {
            ran.push([binary, args]);
            if (args[0] === 'install' && args[1]) installed = args[1];
            else if (args[0] === 'update') installed = newestAtInstall;
            else {
                const pinned = /(?:bash "\$f"|\$installer\)\)) (\S+)$/.exec(args.at(-1) ?? '')?.[1];
                installed = pinned ?? newestAtInstall;
            }
            return { exitCode: 0, stdout: '' };
        },
    };
}

const cliPorts = (v: ReturnType<typeof vendor>, platform: 'linux' | 'win32' = 'linux', program = NATIVE, provider = 'claude') => ({
    platform,
    env: { get: () => undefined, set: () => undefined },
    isFile: () => false,
    run: v.run,
    refreshPath: async () => undefined,
    check: async () => health({ provider, program, version: v.installed() }),
    progress: () => undefined,
});

describe('the start installs the version it announced (Tynn #795)', () => {
    it('a release landing between the read and the install: announced 2.1.347, installed 2.1.347, and said so', async () => {
        const v = vendor('2.1.348');
        const ports: StartupTaskPorts = {
            providers: [{ provider: 'claude', label: 'Claude Code', npmPackage: '@anthropic-ai/claude-code' }],
            check: async () => health(),
            latest: async () => '2.1.347',
            update: (provider, progress, version) => runCliUpdate(provider, { ...cliPorts(v), progress }, version),
        };
        const [task] = await startupTasks(ports);
        expect(task!.label).toBe('Updating Claude Code 2.1.340 → 2.1.347');
        expect(await task!.run(() => {})).toBe('Claude Code 2.1.340 → 2.1.347');
        expect(v.installed()).toBe('2.1.347');
    });
});

describe('an update asked for a version installs that version', () => {
    it('a native Claude Code: its own `install <version>`, run by its path', async () => {
        const v = vendor('2.1.348');
        const outcome = await runCliUpdate('claude', cliPorts(v), '2.1.347');
        expect(v.ran).toEqual([[NATIVE, ['install', '2.1.347']]]);
        expect(outcome).toMatchObject({ kind: 'repaired', from: '2.1.340', to: '2.1.347' });
        expect(outcome).not.toHaveProperty('note');
    });

    it('CONTROL: with no version (the Toolchain row\'s Update) it is `update`, the newest at that moment', async () => {
        const v = vendor('2.1.348');
        expect(await runCliUpdate('claude', cliPorts(v))).toMatchObject({ kind: 'repaired', to: '2.1.348' });
        expect(v.ran).toEqual([[NATIVE, ['update']]]);
    });

    it('Claude Code\'s installer (an npm copy replaced) is handed the version: install.sh and install.ps1 both take it', () => {
        const npm = '/usr/lib/node_modules/@anthropic-ai/claude-code/bin/claude';
        const linux = planCliUpdate({ provider: 'claude', platform: 'linux', health: health({ program: npm, copy: { using: 'npm', path: npm, others: [] } }), version: '2.1.347' });
        expect(Array.isArray(linux) && linux[0]!.args.at(-1)).toMatch(/bash "\$f" 2\.1\.347$/);
        const win = planCliUpdate({ provider: 'claude', platform: 'win32', health: health({ program: 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe', copy: { using: 'npm', path: 'C:\\npm\\claude.cmd', others: [] } }), version: '2.1.347' });
        expect(Array.isArray(win) && win[0]!.args.at(-1)).toMatch(/\$installer\)\) 2\.1\.347$/);
        // CONTROL: no version, the installer as before (its newest).
        const plain = planCliUpdate({ provider: 'claude', platform: 'linux', health: health({ program: npm, copy: { using: 'npm', path: npm, others: [] } }) });
        expect(Array.isArray(plain) && plain[0]!.args.at(-1)).toMatch(/bash "\$f"$/);
    });

    it('SECURITY: a version that is not a plain version (it reaches a shell) is refused before anything runs', async () => {
        for (const version of ['2.1.347; rm -rf ~', '$(id)', '2.1', '-h', '2.1.347 --force']) {
            expect(planCliUpdate({ provider: 'claude', platform: 'linux', health: health(), version })).toMatchObject({ refused: expect.stringContaining('version') });
        }
        const v = vendor('2.1.348');
        expect(await runCliUpdate('claude', cliPorts(v), '2.1.347`id`')).toMatchObject({ kind: 'refused' });
        expect(v.ran).toEqual([]);
    });

    it('Codex\'s installer takes no version: it installs its newest, and the result says it is not the version announced', async () => {
        const v = vendor('0.42.0', '0.40.0');
        const codex = '/home/u/.local/bin/codex';
        const outcome = await runCliUpdate('codex', cliPorts(v, 'linux', codex, 'codex'), '0.41.0');
        expect(v.ran.map(([b]) => b)).toEqual(['sh']);
        expect(outcome).toMatchObject({ kind: 'repaired', from: '0.40.0', to: '0.42.0', note: 'wanted 0.41.0; the manager installed 0.42.0' });
        const [task] = await startupTasks({
            providers: [{ provider: 'codex', label: 'Codex', npmPackage: '@openai/codex' }],
            check: async () => health({ provider: 'codex', program: codex, version: '0.40.0' }),
            latest: async () => '0.41.0',
            update: async () => outcome as never,
        });
        expect(await task!.run(() => {})).toBe('Codex 0.40.0 → 0.42.0 (wanted 0.41.0; the manager installed 0.42.0)');
    });
});
