import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activityContext, activityGroupOf, activityView } from '../src/core/activity.js';
import { FLOW_SCHEMA_URL } from '../src/core/flow-form.js';
import { flowReach } from '../src/core/flow-reach.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { Participant } from '../src/core/inbox.js';
import { mailSignalsOfSend, type MailActionSignal } from '../src/core/mail-actions.js';
import * as outside from '../src/core/outside-comms.js';
import type { NewCue, SoundCue } from '../src/core/sound-cues.js';
import { ActivityRecorder } from '../src/main/activity-log-host.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { importFlowDocument } from '../src/main/flow-kinds.js';
import { createFlowRunner } from '../src/main/flow-runner.js';
import { FlowScheduler } from '../src/main/flow-scheduler.js';
import { FlowStore } from '../src/main/flow-store.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { genieTools, type Caller } from '../src/main/mcp-tools.js';
import { FlowConfirm } from '../src/renderer/components/FeatureSurfaces.js';
import { TitleBar } from '../src/renderer/components/TitleBar.js';
import { rmHome } from './helpers/mail.js';

/**
 * WHAT ANOTHER WORKSTATION SENDS IS DATA (Tynn #1111, the review of the branch before it merged). Its mail starts flows, plays
 * a sound, and is named in the title bar and the Activity tab, so: it never reaches a shell; it is said once; its names are
 * bounded words, never an internal id; and a flow it starts says so wherever a flow says what starts it.
 */

const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const STATION = 'st_01m88e0vzh4a36rj22h53hfcwr';
const message = (o: { id?: string; stationName?: string; from?: string; text?: string } = {}) => ({
    id: o.id ?? 'msg_1', from: (o.from ?? `peer:${STATION}:kai@shop`) as Participant, to: 'agent_r' as Participant,
    text: o.text ?? 'the build is green', sentAt: '2026-12-20T11:59:00.000Z', origin: { station: STATION, stationName: o.stationName ?? 'BetaBox', id: 'there_1' },
});
const said = (m = message()) => mailSignalsOfSend(m.to, m).find((s): s is Extract<MailActionSignal, { kind: 'outsidemail' }> => s.kind === 'outsidemail')!;
const MAIL: outside.OutsideMailProps = { id: 'msg_1', from: 'kai@shop@BetaBox', to: 'rhea', toAgentId: 'agent_r', workspaceId: 'ws_docs', station: 'BetaBox', text: '$(id); echo owned', sentAt: '2026-12-20T11:59:00.000Z' };

const node = (id: string, kind: string, config: Record<string, unknown> = {}, x = 0) => ({ id, kind, position: { x, y: 0 }, config });
const doc = (steps: ReturnType<typeof node>[], trigger: Record<string, unknown> = {}, more: ReturnType<typeof node>[] = []) => ({
    $schema: FLOW_SCHEMA_URL, version: 1,
    graph: { nodes: [node('t', 'genie/outside_mail', { workspace: 'ws_docs', ...trigger }), ...steps, ...more], edges: steps.map((s, i) => ({ id: `e${i}`, source: i === 0 ? 't' : steps[i - 1]!.id, target: s.id })) },
});

describe('its text never reaches a shell', () => {
    const refusal = (d: unknown): string => { const r = importFlowDocument(d); return r.ok ? '' : r.problems.join('; '); };

    it('a command or its folder that names a value is refused in a flow outside mail starts', () => {
        expect(refusal(doc([node('s', 'genie/terminal_run', { workspace: 'ws_docs', command: 'echo {{in.text}}' })]))).toMatch(/node s: .*another workstation.*command/);
        expect(refusal(doc([node('s', 'genie/terminal_run', { workspace: 'ws_docs', command: 'ls', cwd: '{{in.from}}' })]))).toMatch(/node s: /);
    });

    it('so is one two steps on, and a Genie tool step that starts programs', () => {
        expect(refusal(doc([node('p', 'genie/agent_prompt', { agent: 'rhea@docs', prompt: '{{in.text}}', waitForReply: true }), node('s', 'genie/terminal_run', { workspace: 'ws_docs', command: 'echo {{in.reply}}' })]))).toMatch(/node s: /);
        for (const tool of ['processes', 'manageTerminals']) {
            expect(refusal(doc([node('p', `@genie/${tool}`, { action: tool === 'processes' ? 'add' : 'create', name: 'x', command: 'echo {{in.text}}' })])), tool).toMatch(/node p: .*another workstation/);
        }
    });

    it('a flow stored before the rule does not run it either', async () => {
        const commands: string[] = [];
        const run = createFlowRunner({ asleep: () => false, ports: () => ({ runCommand: async (_w, c) => { commands.push(c); return { exitCode: 0, output: '' }; }, promptAgent: async () => '', addKnowledge: async () => ({ id: 'k' }) }) });
        const flow = { id: 'f', workspaceId: 'ws_docs', name: 'n', armed: true, document: doc([node('s', 'genie/terminal_run', { workspace: 'ws_docs', command: 'echo {{in.text}}' })]) };
        expect(await run(flow as never, { nodeId: 't', mail: MAIL })).toMatchObject({ outcome: 'failed' });
        expect(commands).toEqual([]);
    });

    it('CONTROL: a command that names no value, and an agent prompt that does, are taken', () => {
        expect(refusal(doc([node('s', 'genie/terminal_run', { workspace: 'ws_docs', command: 'npm test' })]))).toBe('');
        expect(refusal(doc([node('p', 'genie/agent_prompt', { agent: 'rhea@docs', prompt: '{{in.from}} wrote: {{in.text}}' })]))).toBe('');
        const scheduled = { $schema: FLOW_SCHEMA_URL, version: 1, graph: { nodes: [node('t', 'schedule_trigger', { cron: '0 3 * * *' }), node('s', 'genie/terminal_run', { workspace: 'ws_docs', command: 'echo {{in.firedAt}}' })], edges: [{ id: 'e', source: 't', target: 's' }] } };
        expect(refusal(scheduled)).toBe('');
    });
});

describe('the trigger is the one the flow says', () => {
    let dir = '';
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'outside-mail-safety-')); });
    afterEach(async () => { await rmHome(dir, { recursive: true, force: true }); });
    const user = { kind: 'user' as const };
    const log = [node('s', 'log', { message: 'hi' })];

    it('its Workspace field decides whose mail starts it, as the file trigger’s does', async () => {
        const store = await FlowStore.open(dir);
        const watches = await store.create({ workspaceId: 'ws_shop', name: 'watches docs', document: doc(log), by: user });
        const elsewhere = await store.create({ workspaceId: 'ws_docs', name: 'watches shop', document: doc(log, { workspace: 'ws_shop' }), by: user });
        await store.arm(watches.id, user);
        await store.arm(elsewhere.id, user);
        const ran: string[] = [];
        const scheduler = new FlowScheduler({ store, now: Date.now, schedule: () => () => {}, run: async (flow) => { ran.push(flow.name); } });
        expect(scheduler.outsideMail(MAIL)).toBe(true);
        await scheduler.settled();
        expect(ran).toEqual(['watches docs']);
    });

    it('an interrupted mail run resumes from ITS trigger, not from the flow’s other ones', async () => {
        const store = await FlowStore.open(dir);
        const two = doc([node('w', 'wait', { mode: 'duration', duration: '1h' }), node('p', 'genie/agent_prompt', { agent: 'rhea@docs', prompt: 'mail: {{in.input.text}}' })], {}, [node('c', 'schedule_trigger', { cron: '0 3 * * *' }), node('q', 'genie/agent_prompt', { agent: 'rhea@docs', prompt: 'nightly' })]);
        two.graph.edges.push({ id: 'cq', source: 'c', target: 'q' });
        const flow = await store.create({ workspaceId: 'ws_docs', name: 'two', document: two, by: user });
        await store.arm(flow.id, user);
        const prompts: string[] = [];
        const ports = (sleep: () => Promise<void>) => ({ runCommand: async () => ({ exitCode: 0, output: '' }), promptAgent: async (_a: string, text: string) => { prompts.push(text); return ''; }, addKnowledge: async () => ({ id: 'k' }), sleep });
        const first = new FlowScheduler({ store, now: Date.now, schedule: () => () => {}, run: createFlowRunner({ asleep: () => false, ports: () => ports(() => new Promise(() => {})) }) });
        first.outsideMail({ ...MAIL, text: 'ship it' });
        await vi.waitFor(() => expect(store.get(flow.id)?.inFlight?.nodes.w).toBe('running'), { timeout: 4_000, interval: 10 });
        const second = new FlowScheduler({ store, now: Date.now, schedule: () => () => {}, run: createFlowRunner({ asleep: () => false, ports: () => ports(async () => {}) }) });
        await second.resumeInterrupted();
        await second.settled();
        expect(prompts).toEqual(['mail: ship it']);
        expect(store.get(flow.id)!.runs.at(-1)).toMatchObject({ trigger: 'mail', outcome: 'ran', resumed: true });
    });

    it('the Arm confirm says it runs on its own, on what; never that it has no schedule', () => {
        const flow = { id: 'f', workspaceId: 'ws_docs', name: 'triage', armed: false, document: doc(log, { agent: 'rhea', from: 'betabox' }), createdBy: user, createdAt: '', updatedAt: '', refusals: [], runs: [] };
        expect((flowReach(flow.document, NOW) as { mail?: string | null }).mail).toBe('an agent on another workstation writes to rhea in ws_docs, from a sender with “betabox”');
        const html = renderToStaticMarkup(<FlowConfirm flow={flow as never} kind="arm" now={NOW} onAction={() => {}} onCancel={() => {}} />);
        expect(html).toContain('It runs on its own when an agent on another workstation writes to rhea in ws_docs');
        expect(html).not.toMatch(/no schedule/);
    });
});

describe('a flow cannot start itself with its own mail', () => {
    let dir = '';
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'outside-mail-loop-')); });
    afterEach(async () => { await rmHome(dir, { recursive: true, force: true }); });

    it('a flow’s agentinbox step never leaves for another workstation, and what it sends here is no outside mail', async () => {
        const rhea = agentRecord({ id: mintAgentId(), workspaceId: 'ws_docs', provider: 'claude', name: 'rhea', accessScope: 'all' });
        const inbox = await InboxStore.open(dir);
        const heard: MailActionSignal[] = [];
        inbox.onSend((to, m) => { heard.push(...mailSignalsOfSend(to, m)); });
        const xsend = vi.fn(async (_caller: AgentRecord, _to: string, _text: string) => ({ ok: true as const, delivered: true, queued: false, messageId: 'x' }));
        const callers: Record<string, Caller> = {
            flow: { agentId: 'flow_1' as AgentId, agentName: 'flow "triage"', workspaceId: 'ws_docs', workspacePath: '/ws', kind: 'flow' },
            agent: { agentId: rhea.id, agentName: 'rhea', workspaceId: 'ws_docs', workspacePath: '/ws' },
        };
        const tools = genieTools({ inbox, attention: await AttentionStore.open(dir, inbox), roster: () => [rhea], workspaceSlugs: () => new Map([['ws_docs', 'docs']]), resolveCaller: (t) => callers[t] ?? null, userActive: () => true, glow: () => true, thumbsUp: () => {}, crossStation: { peers: async () => [], send: xsend } });
        const send = (as: string, to: string) => tools.find((t) => t.definition.name === 'agentinbox')!.handler({ terminalId: as, action: 'send', to, text: 'pong' } as JsonObject, { server: 'genie', tool: 'agentinbox', headers: {} });
        expect((await send('flow', 'kai@shop@betabox')).isError).toBe(true);
        expect((await send('flow', `peer:${STATION}:kai@shop`)).isError).toBe(true);
        expect(xsend).not.toHaveBeenCalled();
        expect((await send('flow', 'rhea@docs')).isError).not.toBe(true);
        expect(heard.length).toBeGreaterThan(0);
        expect(heard.map((s) => s.kind)).not.toContain('outsidemail');
        // CONTROL: the same door does open for an agent.
        await send('agent', 'kai@shop@betabox');
        expect(xsend).toHaveBeenCalledTimes(1);
    });

    it('one message is one event: a repeat from the station raises nothing again', async () => {
        const inbox = await InboxStore.open(dir);
        const heard: string[] = [];
        inbox.onSend((to, m) => { heard.push(...mailSignalsOfSend(to, m).map((s) => s.kind)); });
        const arrival = { station: STATION, stationName: 'BetaBox', id: 'there_1', from: `peer:${STATION}:kai@shop` as Participant, to: 'agent_r' as Participant, text: 'hi', sentAt: '2026-12-20T11:59:00.000Z' };
        await inbox.receiveFromStation(arrival);
        expect((await inbox.receiveFromStation(arrival)).repeat).toBe(true);
        const again = await InboxStore.open(dir);
        again.onSend((to, m) => { heard.push(...mailSignalsOfSend(to, m).map((s) => s.kind)); });
        expect((await again.receiveFromStation(arrival)).repeat).toBe(true);
        expect(heard.filter((k) => k === 'outsidemail')).toHaveLength(1);
    });

    it('a window told of the same message twice takes it once', () => {
        const seen = new Set<string>();
        expect(outside.firstTold(seen, 'msg_1')).toBe(true);
        expect(outside.firstTold(seen, 'msg_1')).toBe(false);
        expect(outside.firstTold(seen, 'msg_2')).toBe(true);
        for (let i = 0; i < 2_000; i += 1) outside.firstTold(seen, `m${i}`);
        expect(seen.size).toBeLessThanOrEqual(500);
        expect(outside.firstTold(seen, 'm1999')).toBe(false);
    });
});

describe('its names are bounded words, never an internal id', () => {
    it('a station Tynn gave no name for is "another workstation", not its id', () => {
        const s = said(message({ stationName: STATION }));
        expect(s.from).toBe('kai@shop@another workstation');
        expect(JSON.stringify([s.from, s.station])).not.toContain(STATION);
        expect(said(message({ stationName: ' \u0000 ' })).station).toBe('another workstation');
    });

    it('a name is one short line: controls and direction marks out, its length bounded', () => {
        const s = said(message({ stationName: `Beta\n\u202eBox ${'x'.repeat(5_000)}`, from: `peer:${STATION}:${'k'.repeat(3_000)}@${'w'.repeat(3_000)}` }));
        expect(s.station.startsWith('Beta Box xxx')).toBe(true);
        expect(s.station.length).toBeLessThanOrEqual(40);
        expect(s.from.length).toBeLessThanOrEqual(130);
        expect(s.from).not.toMatch(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/);
    });

    it('the title bar draws it as text, and no name there can hold the bar open', () => {
        const from = said(message({ stationName: '<img src=x onerror=alert(1)>' })).from;
        const html = renderToStaticMarkup(<TitleBar route="genie://dashboard" workstation={{ name: 'AlphaBox', healthy: true }} onNavigate={() => {}} onOpenPalette={() => {}} platform="generic"
            outside={{ exchanges: [{ id: 'msg_1', from, to: 'r'.repeat(80), station: 'x', at: NOW }] }} />);
        expect(html).not.toContain('<img src=x');
        expect(html).toContain('&lt;img src=x');
        const classOf = (attr: string) => new RegExp(`<[^>]*${attr}=[^>]*>`).exec(html)?.[0] ?? '';
        expect(classOf('data-title-outside')).toMatch(/max-w-\[/);
        expect(classOf('data-title-outside')).toMatch(/overflow-hidden/);
        expect(classOf('data-title-outside-to')).toMatch(/truncate/);
        expect(classOf('data-title-outside-to')).toMatch(/max-w-\[/);
    });
});

describe('the Activity tab says who wrote, from where, to whom', () => {
    const recorder = (settings: Record<string, string> = {}) => {
        const added: NewCue[] = [];
        let n = 0;
        const r = new ActivityRecorder({ store: { add: (c) => { added.push(c); return true; } }, settings: () => settings, agent: (id) => (id === 'agent_r' ? { id, name: 'rhea', workspaceId: 'ws_docs' } : undefined), now: () => NOW, id: () => `id${++n}`, later: (run) => run() });
        return { added, hear: (mail: MailActionSignal) => r.engineCallback({ name: 'toolSignal', signal: { kind: 'mail', mail } }) };
    };
    const row = (cues: readonly NewCue[]) => activityView(cues.map((c): SoundCue => ({ ...c, seen: false })), { kind: 'all', workspace: 'all' }, { now: NOW, names: { agents: { agent_r: 'rhea' }, workspaces: { ws_docs: 'Docs' } } }).items.flatMap((i) => (i.type === 'event' ? [i] : []));

    it('one row, on the recipient, naming the sender; no id anywhere a person reads', () => {
        const { added, hear } = recorder();
        for (const s of mailSignalsOfSend('agent_r', message())) hear(s);
        const rows = row(added);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ kind: 'outsidemail', subject: 'rhea', workspace: 'Docs', event: 'Mail from another workstation' });
        expect(activityContext(rows[0]!.newest).text).toBe('From kai@shop@BetaBox');
        expect(JSON.stringify([rows[0]!.subject, rows[0]!.event, rows[0]!.workspace, activityContext(rows[0]!.newest)])).not.toMatch(/agent_r|ws_docs|msg_|st_01/);
        expect(activityGroupOf('outsidemail')).toBeNull();
    });

    it('the message is its row’s id, so hearing it again is the same row; two senders are two rows', () => {
        const { added, hear } = recorder();
        hear(said()); hear(said());
        expect(new Set(added.map((c) => c.id)).size).toBe(1);
        hear(said(message({ id: 'msg_2', from: `peer:${STATION}:lux@blog` })));
        const unique = [...new Map(added.map((c) => [c.id, c])).values()];
        expect(row(unique).map((r) => activityContext(r.newest).text).sort()).toEqual(['From kai@shop@BetaBox', 'From lux@blog@BetaBox']);
    });

    it('CONTROL: mail between agents here keeps no such row', () => {
        const { added, hear } = recorder({ sound_agentmail: 'chime-opal' });
        for (const s of mailSignalsOfSend('agent_r', { id: 'm', from: 'agent_k' as Participant, to: 'agent_r' as Participant })) hear(s);
        expect(added.map((c) => c.kind)).toEqual(['agentmail']);
    });
});
