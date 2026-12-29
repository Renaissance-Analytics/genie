import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { WorkspaceRef } from '../src/main/envelope-sites-host.js';
import { Registry } from '../src/main/registry.js';
import { Store } from '../src/main/store.js';
import { hibernateWorkspace, removeWorkspace, wakeWorkspace, type WorkspaceOpsPorts } from '../src/main/workspace-ops-host.js';
import { hostingRig, type HostingRig } from './helpers/hosting-rig.js';

/** A WORKSPACE WHOSE FOLDER IS GONE FOR GOOD, or away for a month, can be put away (Tynn #1490): the real registry, no folder. */
let dir = '', rig: HostingRig | null = null;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'genie-away-')); });
afterEach(async () => { await rig?.close(); rig = null; rmSync(dir, { recursive: true, force: true }); });

async function gone(reverify?: (id: string) => Promise<unknown>) {
    const store = new Store(join(dir, 'home')), registry = new Registry(store), path = join(dir, 'shop');
    await registry.load({ name: 'fixture', healthy: true });
    mkdirSync(path);
    await registry.addWorkspace({ id: 'shop', path });
    await registry.register({ workspaceId: 'shop', name: 'atlas', provider: 'claude' } as never);
    rmSync(path, { recursive: true });
    const ports = {
        registry, host: { probe: () => null, prompt: () => false, stop: () => false, ended: async () => null },
        attention: { finished: () => [] }, terminals: { list: () => [], close: () => false }, supervisor: { list: () => [], stop: () => false },
        now: Date.now, sleep: async () => {}, ...(reverify ? { reverifyTrustBeforeRedock: reverify } : {}),
    } as unknown as WorkspaceOpsPorts;
    /** As it is read after a restart, and that nothing was made where the folder was. */
    const after = async () => { const kept = new Store(join(dir, 'home')), again = new Registry(kept); await again.load({ name: 'fixture', healthy: true }); return { workspace: again.workspace('shop'), agents: (await kept.readAgents()).filter((a) => a.workspaceId === 'shop').length, folder: existsSync(path) }; };
    return { ports, after };
}

it('HIBERNATE: it sleeps, its agent is kept, and nothing is made where its folder was', async () => {
    const w = await gone();
    expect(await hibernateWorkspace(w.ports, 'shop', { handoffWaitMs: 10, pollMs: 1 })).toMatchObject({ ok: true, asleep: true });
    expect(await w.after()).toMatchObject({ workspace: { asleep: true }, agents: 1, folder: false });
});

it('REMOVE: it is off the list with its agent, and nothing is made where its folder was', async () => {
    const w = await gone();
    expect(await removeWorkspace(w.ports, 'shop')).toMatchObject({ ok: true, agentsForgotten: 1 });
    expect(await w.after()).toEqual({ workspace: null, agents: 0, folder: false });
});

it('WAKE with its folder still gone: it is awake again, so Locate folder can be offered', async () => {
    const seen: { id: string; path: string; asleep: boolean } = { id: 'shop', path: '', asleep: true };
    rig = await hostingRig({ workspaces: (ws) => { seen.path = join(ws, 'not-there'); return [seen as WorkspaceRef]; } });
    const w = await gone((id) => rig!.stack.trust.refresh(id, 'redock'));
    await hibernateWorkspace(w.ports, 'shop', { handoffWaitMs: 10, pollMs: 1 });
    expect(await wakeWorkspace(w.ports, 'shop')).toMatchObject({ ok: true });
    expect((await w.after()).workspace?.asleep).not.toBe(true);
});
