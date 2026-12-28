import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentId, AgentRecord } from '../src/core/identity.js';
import { Registry } from '../src/main/registry.js';
import { Store } from '../src/main/store.js';

/*
 * AN AGENT'S OLD NAMES ARE NEVER LOST AND NEVER COME BACK (Tynn #1277), also when somebody else wrote in between: two registries over
 * one agents.json, and the one that writes has not heard yet of what the other one wrote.
 */
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-old-names-1277-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

async function two() {
    const open = async () => { const r = new Registry(new Store(dir)); await r.load({ name: 'fixture', healthy: true }); return r; };
    const first = await open();
    for (const id of ['ws', 'other']) await first.addWorkspace({ id, path: join(dir, id) });
    const atlas = await first.register({ workspaceId: 'ws', name: 'atlas', provider: 'claude' });
    const elsewhere = await open();
    const former = async (id: string) => ((await new Store(dir).readAgents()).find((a) => a.id === id) as AgentRecord | undefined)?.formerNames;
    return { here: first, elsewhere, id: atlas.id as AgentId, former };
}

describe('a write from elsewhere in between', () => {
    it('renamed there, then here: every name it had is kept', async () => {
        const t = await two();
        await t.elsewhere.rename(t.id, 'nova', null);
        await t.here.rename(t.id, 'vega', null);
        expect(await t.former(t.id)).toEqual(['nova', 'atlas']);
        expect(t.here.find(t.id)).toMatchObject({ name: 'vega', formerNames: ['nova', 'atlas'] });
    });
    it('renamed there, and here another agent takes the old name: the old name is the new agent’s alone', async () => {
        const t = await two();
        await t.elsewhere.rename(t.id, 'nova', null);
        await t.here.register({ workspaceId: 'ws', name: 'atlas', provider: 'claude' });
        expect(await t.former(t.id)).toBeUndefined();
    });
    it('the old name is taken here while it gets a third one there: that one stays', async () => {
        const t = await two();
        await t.here.rename(t.id, 'nova', null);
        await t.elsewhere.refresh();
        await t.elsewhere.rename(t.id, 'vega', null);
        await t.here.register({ workspaceId: 'ws', name: 'atlas', provider: 'claude' });
        expect(await t.former(t.id)).toEqual(['nova']);
        expect(t.here.find(t.id)!.formerNames, 'and the one that wrote knows it').toEqual(['nova']);
    });
    it('another agent is renamed to the old name here: it leaves the first one too', async () => {
        const t = await two(), bolt = await t.here.register({ workspaceId: 'ws', name: 'bolt', provider: 'claude' });
        await t.elsewhere.refresh();
        await t.elsewhere.rename(t.id, 'nova', null);
        await t.here.refresh();
        await t.here.rename(bolt.id, 'atlas', null);
        expect([await t.former(t.id), await t.former(bolt.id)]).toEqual([undefined, ['bolt']]);
    });
    it('a setting changed here by one that has not heard of the new name leaves both names as they are', async () => {
        const t = await two();
        await t.elsewhere.rename(t.id, 'nova', null);
        await t.here.setBudget(t.id, 5);
        expect((await new Store(dir).readAgents()).find((a) => a.id === t.id)).toMatchObject({ name: 'nova', formerNames: ['atlas'], dailyBudgetUsd: 5 });
    });
    it('the same name in another workspace takes nothing away', async () => {
        const t = await two();
        await t.here.rename(t.id, 'nova', null);
        await t.here.register({ workspaceId: 'other', name: 'atlas', provider: 'claude' });
        expect(await t.former(t.id)).toEqual(['atlas']);
    });
});
