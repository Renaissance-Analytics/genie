import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import { HUMAN } from '../src/core/inbox.js';
import type { SessionDriver } from '../src/core/session.js';
import { wireHostMailWake } from '../src/main/host-mail-wake.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { SessionHost } from '../src/main/session-host.js';
import { SettingsStore } from '../src/main/settings-store.js';
import { Store } from '../src/main/store.js';
import { HeldWakes, UpdateHold } from '../src/main/update-hold.js';
import { rmHome } from './helpers/mail.js';

/**
 * MAIL FOR A STOPPED AGENT WHILE AN UPDATE WAITS (Tynn #1535, #1542): nothing starts for it then, and it is not forgotten: the agent is
 * started for it after the update, by the new host, or once the update is called off. The two hosts share only the folder.
 */
const tidy: Array<() => Promise<unknown> | unknown> = [];
afterEach(async () => { for (const t of tidy.splice(0).reverse()) await t(); });
const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });

async function place() {
    const dir = await mkdtemp(join(tmpdir(), 'genie-1535-wake-')), ws = await mkdtemp(join(tmpdir(), 'genie-1535-ws-')), store = new Store(dir);
    tidy.push(async () => { for (const d of [dir, ws]) await rmHome(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });
    const atlas = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'atlas' });
    await store.writeWorkspaces([{ id: 'ws', path: ws }]);
    await store.writeAgents([atlas]);
    return { dir, ws, store, atlas };
}

/** One Genie on that folder. */
async function genie({ dir, ws, store, atlas }: { dir: string; ws: string; store: Store; atlas: AgentRecord }) {
    const registry = new HostRegistry(store);
    await registry.refresh();
    const inbox = await InboxStore.open(dir), settings = await SettingsStore.open(dir), runs: string[][] = [];
    const host = new SessionHost({
        userData: dir, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) },
        driverFor: () => ({ events }) => {
            const prompts: string[] = [];
            runs.push(prompts);
            return { start: () => {}, kill: () => {}, cliSessionId: null, prompt: (c: unknown) => { prompts.push(typeof c === 'string' ? c : JSON.stringify(c)); setTimeout(() => { events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null }); }, 0); } } as unknown as SessionDriver;
        },
    });
    const held = new HeldWakes(), hold = new UpdateHold({ file: join(dir, 'update-hold.json') });
    const off = wireHostMailWake({ inbox, host, registry, settings, osaDir: dir, log: () => undefined, held });
    hold.joinWakes(held);
    const end = async () => { off(); await host.stopAll(); await host.settled(); };
    tidy.push(end);
    return {
        host, hold, runs, end, begins: (why: 'upgrade' | 'quit' = 'upgrade') => { hold.begin(why); host.holdForShutdown(); }, calledOff: () => { host.releaseAfterShutdown(); hold.over(); },
        mail: (text: string) => inbox.send({ from: HUMAN, to: atlas.id as AgentId, text }), all: () => runs.flat().join('\n'),
    };
}

describe('mail for a stopped agent while an update waits', () => {
    it('starts nothing in the wait, and starts it once when the update is called off', async () => {
        const at = await place(), g = await genie(at);
        g.begins();
        await g.mail('the first letter');
        await g.mail('the second letter');
        await wait(2_500);
        expect(g.runs).toHaveLength(0);
        g.calledOff();
        await vi.waitFor(() => { expect(g.all()).toContain('second letter'); }, { timeout: 8_000 });
        expect(g.all()).toContain('first letter');
        await wait(500);
        expect(g.runs).toHaveLength(1);
        // It was made up for, and is not again.
        g.host.stop(at.atlas.id);
        g.begins(); g.calledOff();
        await wait(500);
        expect(g.runs).toHaveLength(1);
    }, 30_000);

    it('the update goes on: the new Genie starts it once its agents are back', async () => {
        const at = await place(), old = await genie(at);
        old.begins();
        await old.mail('the letter');
        await wait(300);
        await old.end();
        expect(old.runs).toHaveLength(0);
        const next = await genie(at);
        await wait(500);
        expect(next.runs).toHaveLength(0);
        next.hold.back();
        await vi.waitFor(() => { expect(next.all()).toContain('the letter'); }, { timeout: 8_000 });
        expect(next.runs).toHaveLength(1);
        await next.end();
        const third = await genie(at);
        third.hold.back();
        await wait(500);
        expect(third.runs).toHaveLength(0);
    }, 30_000);

    it('a second update before the first was made up for: the mail of both starts it', async () => {
        const at = await place(), old = await genie(at);
        old.begins();
        await old.mail('the letter');
        await old.end();
        const next = await genie(at);
        next.begins();
        await next.end();
        const third = await genie(at);
        third.hold.back();
        await vi.waitFor(() => { expect(third.all()).toContain('the letter'); }, { timeout: 8_000 });
    }, 30_000);

    it.each(['here', 'in the new Genie'] as const)('a Stop of the person’s after that mail, %s: it stays stopped', async (where) => {
        const at = await place(), old = await genie(at);
        old.begins();
        await old.mail('the letter');
        await wait(100);
        let g = old;
        if (where === 'here') { g.hold.stopped(at.atlas.id); g.calledOff(); } else { await old.end(); g = await genie(at); g.hold.stopped(at.atlas.id); g.hold.back(); }
        await wait(800);
        expect(g.runs).toHaveLength(0);
    }, 30_000);

    it('CONTROL: with no update it is started at once', async () => {
        const g = await genie(await place());
        await g.mail('the letter');
        await vi.waitFor(() => { expect(g.all()).toContain('the letter'); }, { timeout: 8_000 });
    }, 30_000);

    it('genie-host holds it, and tells it of the person’s Stop', () => {
        const source = readFileSync('src/main/genie-host.ts', 'utf8');
        for (const line of ['updateHold.joinWakes(heldWakes)', 'held: heldWakes', 'stopped: (id) => { updateHold.stopped(id); }']) expect(source).toContain(line);
    });
});
