import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listedMs, type AtWork } from '../src/core/at-work.js';
import { addPress, workspacePress } from '../src/core/feature-press.js';
import type { HostApiDeps } from '../src/main/host-api.js';
import { workspacesAtWork } from '../src/main/workspaces-at-work.js';

/** WHAT IS DONE TO A WORKSPACE IS LISTED FOR EVERY WINDOW (Tynn #1285), from when it begins until it has answered. */
type Ops = HostApiDeps['workspaceOps'];
const ID = 'SECRET-workspace', W = workspacePress;
/** Each operation that is listed: how it is asked, and which press it is. */
const LISTED: readonly [keyof Ops, readonly unknown[], AtWork][] = [
    ['hibernate', [ID], W('workspace.hibernate', ID)],
    ['wake', [ID], W('workspace.wake', ID)],
    ['remove', [ID], W('workspace.remove', ID)],
    ['relocate', [ID, '/SECRET/folder'], W('workspace.locate', ID)],
    ['move', [ID, '/SECRET/disk'], W('workspace.move', ID)],
    ['moveCancel', [ID], W('workspace.move-cancel', ID)],
    ['removeRepo', [ID, 'SECRET-repo'], W('workspace.remove-repo', ID, 'SECRET-repo')],
    ['removeRepoLock', [ID, 'SECRET-repo'], W('workspace.unlock-repo', ID, 'SECRET-repo')],
    ['setSetting', [ID, 'agent_cap', 'SECRET value'], W('workspace.setting', ID, 'agent_cap')],
    ['resetSetting', [ID, 'agent_cap'], W('workspace.setting', ID, 'agent_cap')],
    ['setGoverns', [ID, ['SECRET-child']], W('workspace.setting', ID, 'governs')],
    ['setDefaultAgent', [ID, 'SECRET-agent'], W('workspace.setting', ID, 'default agent')],
    ['setColor', [ID, '#123456'], W('workspace.setting', ID, 'colour')],
    ['create', ['SECRET name', '/SECRET/parent', { kind: 'none' }, 'SECRET-project'], addPress.made('/SECRET/parent', 'SECRET name')],
    ['buildEnvelope', [{ source: '/SECRET/source', name: 'SECRET name' }, { kind: 'none' }], addPress.built('/SECRET/source')],
    ['registerExisting', ['/SECRET/folder'], addPress.listed('/SECRET/folder')],
    ['confirmAddFromGit', ['https://SECRET.example/a.git', '/SECRET/parent'], addPress.cloned('https://SECRET.example/a.git', '/SECRET/parent')],
];
function fixture(over: Partial<Record<keyof Ops, unknown>> = {}) {
    const asked: unknown[][] = [], log: string[] = [], on: AtWork[] = [];
    const ops = { settings: () => 'read', ...Object.fromEntries(LISTED.map(([name]) => [name, async (...args: unknown[]) => { asked.push([name, ...args]); log.push(`runs, listed: ${on.length}`); return { ok: true, name }; }])), ...over } as unknown as Ops;
    const wrapped = workspacesAtWork(ops, async (work, run) => { on.push(work); log.push('begins'); try { return await run(); } finally { log.push('ends'); } });
    return { asked, log, on, ops, call: (name: keyof Ops, args: readonly unknown[]) => (wrapped[name] as (...a: unknown[]) => Promise<unknown>)(...args), wrapped };
}

describe('an operation on a workspace', () => {
    it.each(LISTED)('%s: is listed while it runs, by a mark, and asked and answered as before', async (name, args, work) => {
        const f = fixture();
        expect(await f.call(name, args)).toEqual({ ok: true, name });
        expect([f.on, f.asked, f.log]).toEqual([[work], [[name, ...args]], ['begins', 'runs, listed: 1', 'ends']]);
        expect(JSON.stringify(f.on)).not.toMatch(/SECRET|agent_cap/);
    });
    it('is off the list with a failure too', async () => {
        const f = fixture({ wake: async () => { throw new Error('the disk is full'); } });
        await expect(f.call('wake', [ID])).rejects.toThrow('the disk is full');
        expect(f.log).toEqual(['begins', 'ends']);
    });
    it('a read is not listed, and what this host cannot do it still cannot', () => {
        const f = fixture({ move: undefined, setColor: undefined, relocate: undefined, registerExisting: undefined, buildEnvelope: undefined });
        expect([(f.wrapped.settings as (id: string) => unknown)(ID), f.on, f.wrapped.move, f.wrapped.setColor, f.wrapped.relocate, f.wrapped.registerExisting, f.wrapped.buildEnvelope]).toEqual(['read', [], undefined, undefined, undefined, undefined, undefined]);
    });
    it('one workspace, one setting, one repo is not another', () => {
        const all = [W('workspace.wake', 'a'), W('workspace.wake', 'b'), W('workspace.setting', 'a', 'k'), W('workspace.setting', 'a', 'l'), W('workspace.setting', 'b', 'k'), W('workspace.setting', 'ak', '')].map((w) => `${w.action} ${w.of}`);
        expect(new Set(all).size).toBe(all.length);
    });
    it('one being added is known by where it goes or what it is made from, and a plan that is none is still answered by the host', async () => {
        const all = [addPress.made('/a', 'b'), addPress.made('/a', 'c'), addPress.made('/b', 'b'), addPress.built('/a'), addPress.listed('/a'), addPress.cloned('/a', 'b'), addPress.cloned('/a', 'c')].map((w) => `${w.action} ${w.of}`);
        expect(new Set(all).size).toBe(all.length);
        for (const plan of [null, 'no plan', { source: 7 }]) expect(await fixture().call('buildEnvelope', [plan])).toEqual({ ok: true, name: 'buildEnvelope' });
    });
    it('a build forks, clones and copies: it stays listed for as long as that may take', () => {
        expect(listedMs('workspace.add')).toBeGreaterThanOrEqual(30 * 60_000);
    });
    it('production lists them with everything else the host does', () => {
        const source = (file: string) => readFileSync(join(__dirname, '..', 'src', 'main', file), 'utf8');
        expect(source('host-alone-api.ts')).toContain('workspaceOps: workspacesAtWork({');
        expect(source('genie-host.ts')).toContain('workspacesDuring: (work, run) => (hostFeatures ? hostFeatures.during(work, run) : run()),');
    });
});
