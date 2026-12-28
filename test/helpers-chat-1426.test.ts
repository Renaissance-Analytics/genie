import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chatMessages } from '../src/core/chat-view.js';
import { FAILED_AFTER_MS, FINISHED_AFTER_MS, type HelperEnd } from '../src/core/helpers.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents } from '../src/core/session.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import { readLedgerBefore } from '../src/core/thread-pages.js';
import { classifyDataPath } from '../src/main/data-root.js';
import { HelperLinks } from '../src/main/helper-links.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { runtimeDir } from '../src/main/paths.js';
import { SessionHost } from '../src/main/session-host.js';

/** THE HELPERS OF A RUNNING AGENT, from its rows to its session and its chat (Tynn #1426): test/helpers-1426.test.ts has the rules. */
let dir: string;
let now: number;
let host: SessionHost;
let events: DriverEvents;
let links: HelperLinks;
let timers: { at: number; run: () => void; off: boolean }[];
const processTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

/** Time passes, and every timer due in it fires. */
function pass(ms: number): void {
    const until = now + ms;
    for (;;) {
        const next = timers.filter((t) => !t.off && t.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        next.off = true;
        now = Math.max(now, next.at);
        next.run();
    }
    now = until;
}
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie2-helpers-'));
    now = 1_760_000_000_000;
    timers = [];
    links = new HelperLinks(dir, () => {});
    host = new SessionHost({
        userData: dir, processTree, clock: () => now, helperLinks: links,
        rateLimit: { schedule: (ms, run) => { const t = { at: now + ms, run, off: false }; timers.push(t); return () => { t.off = true; }; } },
        driverFor: () => (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, cliSessionId: null }; },
    });
});
afterEach(async () => { host.stopAll(); await host.settled(); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const say = (update: Record<string, unknown>) => { events.onUpdate?.(update); };
const task = (payload: Record<string, unknown>) => { say({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } }); };
const begin = () => {
    say({ sessionUpdate: 'tool_call', toolCallId: 'agent-1', name: 'Agent', title: 'Agent', status: 'pending' });
    task({ event: 'started', taskId: 'h1', toolUseId: 'agent-1', taskType: 'local_agent', description: 'Check the links' });
};
const end = (status = 'completed') => { task({ event: 'ended', taskId: 'h1', toolUseId: 'agent-1', status, summary: 'All links work.' }); };
const rowsAbout = (r: AgentRecord) => host.rowsFor(r.id).flatMap((row) => (row.event.kind === 'notice' && row.event.helper ? [row.event.helper.outcome] : []));
const agent = () => agentRecord({ id: mintAgentId(), workspaceId: 'shop', provider: 'claude', name: 'atlas' });
const again = async (r: AgentRecord) => { host.stop(r.id, { graceful: false }); await host.ended(r.id); host.start(r, dir); };

describe('the host', () => {
    it('sends the list with the session, and nothing at all while there is none', () => {
        const r = agent();
        host.start(r, dir);
        expect(host.probe(r.id)).not.toHaveProperty('helpers');
        begin();
        expect(host.probe(r.id)!.helpers).toMatchObject([{ id: 'h1', on: 'Check the links', state: 'working', since: now }]);
    });

    it('tells a finish once, ten minutes after it', () => {
        const r = agent();
        host.start(r, dir);
        begin();
        end();
        pass(FINISHED_AFTER_MS - 1);
        expect(rowsAbout(r)).toEqual([]);
        pass(1);
        expect(rowsAbout(r)).toEqual(['finished']);
        expect(host.probe(r.id)).not.toHaveProperty('helpers');
        pass(FINISHED_AFTER_MS * 10);
        expect(rowsAbout(r)).toEqual(['finished']);
    });

    it('its result is always in one of the two: never in the list and the chat at once, and never in neither', () => {
        const r = agent();
        host.start(r, dir);
        begin();
        end();
        const seen: string[] = [];
        const unsubscribe = host.subscribe(() => { seen.push(`${host.probe(r.id)!.helpers?.length ?? 0} listed, ${rowsAbout(r).length} said`); });
        pass(FINISHED_AFTER_MS);
        unsubscribe();
        expect(seen.length).toBeGreaterThan(0);
        expect(new Set(seen)).toEqual(new Set(['0 listed, 1 said']));
    });

    it('after a restart none is shown at work', async () => {
        const r = agent();
        host.start(r, dir);
        begin();
        await again(r);
        expect(host.probe(r.id)).not.toHaveProperty('helpers');
    });

    it('an end not told before a restart is told by the next run, and by no run after it', async () => {
        const r = agent();
        host.start(r, dir);
        begin();
        end('failed');
        host.stop(r.id, { graceful: false });
        await host.ended(r.id);
        pass(FAILED_AFTER_MS * 2);
        host.start(r, dir);
        const anything = () => { task({ event: 'progress', taskId: 'other' }); pass(FAILED_AFTER_MS * 10); };
        anything();
        expect(rowsAbout(r)).toEqual(['failed']);
        await again(r);
        anything();
        expect(rowsAbout(r)).toEqual([]);
    });
});

describe('what is kept', () => {
    it('is this machine’s own state, read back by the next Genie', async () => {
        expect(classifyDataPath('runtime/helpers.json')).toMatchObject({ kind: 'state', travels: false });
        const memo = { id: 'h1', call: 'agent-1', on: 'Check the links', since: 5, ended: { at: 9, outcome: 'finished' as const, report: 'x' } };
        await new HelperLinks(dir, () => {}).save('a1', [memo]);
        expect(new HelperLinks(dir, () => {}).load('a1')).toEqual([memo]);
        expect(new HelperLinks(dir, () => {}).load('a2')).toEqual([]);
    });

    it('goes with an agent that is off this computer’s list or whose workspace was removed, and stays for one that sleeps', async () => {
        const memo = { id: 'h1', call: null, on: 'x', since: 5 };
        const agents = ['one', 'two', 'three'].map((name) => agentRecord({ id: mintAgentId(), workspaceId: name === 'three' ? 'shop' : 'blog', provider: 'claude', name }));
        const [, two, three] = agents as [AgentRecord, AgentRecord, AgentRecord];
        const files = {
            list: agents, damagedAgents: [] as { fault: string }[], asleep: false, workspaces: ['shop', 'blog'],
            readWorkspaces: async () => files.workspaces.map((id) => ({ id, path: join(dir, id), ...(files.asleep ? { asleep: true } : {}) })),
            readAgents: async () => files.list,
        };
        const registry = new HostRegistry(files as never);
        for (const a of agents) await links.save(a.id, [memo]);
        let written = (): Promise<void> => Promise.resolve();
        const kept = () => { const next = new HelperLinks(dir, () => {}); return agents.filter((a) => next.load(a.id).length > 0).map((a) => a.name); };
        const change = async (to: object) => { Object.assign(files, to); await registry.refresh(); await written(); return kept(); };
        // The list was not read yet: nobody is gone.
        await links.follow((id) => registry.goneForGood(id), (listener) => { written = listener; });
        expect(kept()).toEqual(['one', 'two', 'three']);
        expect(await change({ asleep: true })).toEqual(['one', 'two', 'three']);
        // A row that cannot be read could be any of them.
        expect(await change({ list: [two, three], damagedAgents: [{ fault: 'x' }] })).toEqual(['one', 'two', 'three']);
        expect(await change({ damagedAgents: [] })).toEqual(['two', 'three']);
        expect(await change({ workspaces: ['shop'], list: [three] })).toEqual(['three']);
    });

    it('a last row of an agent that was taken off the list does not bring it back', async () => {
        const r = agent();
        host.start(r, dir);
        begin();
        expect(links.load(r.id)).toHaveLength(1);
        host.stop(r.id, { graceful: false });
        await host.ended(r.id);
        await links.follow(() => true, () => {});
        expect(links.load(r.id)).toEqual([]);
        end();
        expect(links.load(r.id)).toEqual([]);
    });

    it('damaged, it reads as none and that is said', async () => {
        const file = join(runtimeDir(dir), 'helpers.json');
        const logged: string[] = [];
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, '{"a1": [{"id": 4}], "a2": 7}');
        expect(new HelperLinks(dir, () => {}).load('a1')).toEqual([]);
        await writeFile(file, '{');
        expect(new HelperLinks(dir, (line) => { logged.push(line); }).load('a1')).toEqual([]);
        expect(logged.join()).toContain('could not be read');
    });
});

describe('the chat', () => {
    let n = 0;
    const about = (id: string, outcome: HelperEnd['outcome']): StreamEvent => ({ kind: 'notice', level: 'info', message: `${id} ${outcome}`, helper: { id, call: null, on: id, outcome, since: 1, at: 2, report: '' } });
    const you: StreamEvent = { kind: 'message', speaker: 'you', peerName: null, text: 'Hello' };
    const at = (...list: StreamEvent[]) => list.map((event) => ({ id: `r${++n}`, event, at: n }));
    const messages = (...list: StreamEvent[]) => chatMessages({ agent: { id: 'a', name: 'atlas' }, session: null, rows: at(...list) } as never);

    it('one row for each helper between two messages of the person: the newest', () => {
        expect(messages(about('h1', 'failed'), about('h2', 'finished'), about('h1', 'finished'), you, about('h1', 'finished')).map((m) => m.text)).toEqual(['h2 finished', 'h1 finished', 'Hello', 'h1 finished']);
    });

    it('the row says which helper, so a press can open its steps', () => {
        expect(messages(about('h1', 'finished'))).toMatchObject([{ who: 'system', helper: { id: 'h1', outcome: 'finished' } }]);
    });

    it('the rows from before the ledger hold them too, and no other notice', () => {
        const ledger = at(you, about('h1', 'finished'), { kind: 'notice', level: 'info', message: 'not for the chat' }, you);
        const said = readLedgerBefore(ledger, { before: ledger[3]!.id })!.rows.flatMap((r) => (r.event.kind === 'notice' ? [r.event.message] : []));
        expect(said).toEqual(['h1 finished']);
    });
});
