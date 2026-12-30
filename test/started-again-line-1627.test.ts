import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chatMessages } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import { openAgentThread, openDurableStore, readHistory, readWholeHistory, RUN_FIELD } from '../src/core/thread-store.js';

/**
 * "The agent goes on with its work" opens with what Genie told the agent at THAT restart (Tynn #1627). A saved chat has no row where a
 * run began: read again after a stop, a line got the words of a later restart.
 */
describe('the line of a restart, in a chat read from its file', () => {
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1627-')); });
    afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

    const agent = { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'atlas' }), fidelity: 'declared' as const };
    const line = (what: string): StreamEvent => ({ kind: 'notice', level: 'info', message: `Started again after the restart: ${what}. The agent goes on with its work.`, chat: true });
    const told = (text: string): StreamEvent => ({ kind: 'message', speaker: 'peer', peerName: 'genie', text, behind: 'Genie told atlas to go on with its work' });
    const says = (text: string): StreamEvent => ({ kind: 'message', speaker: 'agent', peerName: null, text });

    /** What the chat has of each restart, `live` being the rows of a run that goes on now. */
    async function chat(runs: readonly (readonly [string, readonly StreamEvent[]])[], live: readonly StreamEvent[] = []) {
        const store = openDurableStore(dir), id = mintAgentId();
        for (const [run, rows] of runs) await openAgentThread(store, id).record(rows.map((r) => ({ ...JSON.parse(JSON.stringify(r)), [RUN_FIELD]: run })));
        const saved = await readHistory(store, id, { limit: 100 });
        expect(saved.rows).toEqual((await readWholeHistory(store, id, { limit: 100 })).rows);
        const rows = [...saved.rows.map((r) => ({ id: `h${r.position}`, event: r.event, at: r.at })), ...live.map((event, i) => ({ id: `l${i}`, event, at: null }))];
        return chatMessages({ agent, session: null, rows }).filter((m) => m.who === 'system').map((m) => [m.text.replace(/^.*restart: /, '').replace(/\. The agent.*$/, ''), m.carried]);
    }

    it('after two restarts each line opens with its own words, whichever of the two was written first', async () => {
        expect(await chat([['a', [line('1 helper'), told('Go on, first.'), says('ok')]], ['b', [told('Go on, second.'), line('2 helpers'), says('ok')]]]))
            .toEqual([['1 helper', 'Go on, first.'], ['2 helpers', 'Go on, second.']]);
        expect(await chat([['a', [told('Go on, first.'), line('1 helper')]], ['b', [line('2 helpers'), told('Go on, second.')]]]))
            .toEqual([['1 helper', 'Go on, first.'], ['2 helpers', 'Go on, second.']]);
    });

    it('a line whose words are not known does not open, also when a later restart has words', async () => {
        const later: readonly StreamEvent[] = [told('Go on, second.'), says('ok')];
        expect(await chat([['a', [line('1 helper')]], ['b', later]])).toEqual([['1 helper', undefined], ['Genie told atlas to go on with its work', 'Go on, second.']]);
        // The words of the restart before it are not its own either.
        expect(await chat([['a', later], ['b', [line('2 helpers')]]])).toEqual([['Genie told atlas to go on with its work', 'Go on, second.'], ['2 helpers', undefined]]);
    });

    it('beside a run that goes on now', async () => {
        const began = { kind: 'run', provider: 'claude' } as unknown as StreamEvent;
        expect(await chat([['a', [line('1 helper')]]], [began, told('Go on, now.'), line('2 helpers')])).toEqual([['1 helper', undefined], ['2 helpers', 'Go on, now.']]);
    });

    it('a row of the earlier run that reached the file late still belongs to it', async () => {
        expect(await chat([['a', [line('1 helper')]], ['b', [line('2 helpers')]], ['a', [told('Go on, first.')]], ['b', [told('Go on, second.')]]]))
            .toEqual([['1 helper', 'Go on, first.'], ['2 helpers', 'Go on, second.']]);
    });
});
