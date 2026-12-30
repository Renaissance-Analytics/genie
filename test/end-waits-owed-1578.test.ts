import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { promptDeliveries } from '../src/core/prompt-delivery.js';
import type { DriverEvents, SessionDriverFactory } from '../src/core/session.js';
import { openDurableStore, readHistory, ThreadStore } from '../src/core/thread-store.js';
import { sessionsDir } from '../src/main/paths.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * THE END WAITS FOR WHAT IS STILL BEING DECIDED (Tynn #1578). An agent stopped with a message it may not have read leaves a decision:
 * Genie reads the chat, and writes what became of the message, after the stop has returned. `drained()` waited for the sessions' rows and
 * not for that write, so Genie could quit in the middle of it, and a test that removed its folder found a new file in it.
 */
describe('the end of Genie and a message its stopped agent had not read', () => {
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1578-')); });
    afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

    /** A chat whose reading takes as long as the test says. */
    class SlowStore extends ThreadStore {
        slow: Promise<void> = Promise.resolve();
        override async *activeLinesFromEnd(key: string): AsyncGenerator<Buffer[]> { await this.slow; yield* super.activeLinesFromEnd(key); }
    }
    const tree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

    async function stoppedWithAMessage(slow: Promise<void>) {
        const driverFor: DriverFor = () => ((o: { events: DriverEvents }) => {
            let running = false;
            return { start: () => { running = true; }, prompt: () => 'turn', kill: () => { running = false; o.events.onExit?.(0, null); }, get running() { return running; }, get cliSessionId() { return null; } };
        }) as unknown as SessionDriverFactory;
        const store = new SlowStore(sessionsDir(dir));
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, store: () => store });
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' });
        expect(host.start(record, dir)).toEqual({ ok: true });
        host.prompt(record.id, 'look into the build', 'you');
        await host.settled();
        store.slow = slow;
        host.stop(record.id);
        host.stopAll();
        /** What the file says became of the message, read by another store. */
        const became = async () => [...promptDeliveries((await readHistory(openDurableStore(sessionsDir(dir)), record.id)).rows).values()];
        return { host, became };
    }

    it('it is written down before the end goes on', async () => {
        const { host, became } = await stoppedWithAMessage(new Promise((done) => { setTimeout(done, 200); }));
        // Not decided yet: the CONTROL that there is something to wait for.
        await host.settled();
        expect(await became()).toEqual(['unsettled']);
        await host.drained(20_000);
        expect(await became()).toEqual(['unconfirmed']);
    });

    it('a chat that never answers holds the end up no longer than it may', async () => {
        let answer = (): void => undefined;
        const { host, became } = await stoppedWithAMessage(new Promise((done) => { answer = done; }));
        const from = performance.now();
        await host.drained(300);
        expect(performance.now() - from).toBeLessThan(10_000);
        expect(await became()).toEqual(['unsettled']);
        // Answered after all, so that nothing is left at work in the folder.
        answer();
        await host.drained(20_000);
        expect(await became()).toEqual(['unconfirmed']);
    });
});
