import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { composerAck, deliverChat } from '../src/core/chat-send.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { memoryPair } from '../src/core/line-transport.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, type ClientTransport } from '../src/core/remote-protocol.js';
import { agentDetailFor } from '../src/main/agent-detail.js';
import { restartAgent, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { startForWork } from '../src/main/start-on-demand.js';
import { Shell } from '../src/renderer/Shell.js';
import { EMPTY_SNAPSHOT, type AgentDetail } from '../src/renderer/bridge.js';
import { ComposerSendError } from '../src/renderer/components/ChatFlyout.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { AgentWindows, connectRemote } from '../src/renderer/remote-bridge.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';

/**
 * AN AGENT HELD WHILE ITS CLI IS UPDATED READS AS PROGRESS (Tynn #1159, issue #846). Its start is refused for now and starts
 * by itself, and its page drew that in the red box of a start that failed. The host marks such a refusal with a field beside
 * the words; the windows and the phone draw it by that field, never by reading the words. A real refusal stays red, and so
 * does one from a host that does not say the field.
 */
const HELD = 'Genie is updating Claude Code 2.1.300 → 2.1.354; this agent starts by itself when that is done.';
const SIGN_IN = 'That account is signing in; it starts once the sign-in is over.';
const TOKEN = 'a'.repeat(64);
const account: AccountRecord = { id: `account_${'1'.repeat(32)}`, provider: 'claude', label: 'Account 1', labelEdited: false, home: '/home/.claude', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-11-21T00:00:00Z' };
const noProcesses: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const driverFor: DriverFor = () => () => ({ start: () => {}, prompt: () => {}, kill: () => {}, get cliSessionId() { return null; } });
const agent = (): AgentRecord => agentRecord({ id: mintAgentId(), workspaceId: 'docs', provider: 'claude', name: 'atlas' });

let dir: string;
const hosts: SessionHost[] = [];
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1159-')); });
afterEach(async () => {
    for (const h of hosts.splice(0)) { h.stopAll(); await h.settled(); }
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

function sessions(over: Partial<ConstructorParameters<typeof SessionHost>[0]> = {}) {
    const now: { held: string | null; signingIn: boolean } = { held: HELD, signingIn: false };
    const host = new SessionHost({
        userData: dir, driverFor, processTree: noProcesses, activeAccount: () => account,
        launchBlocked: () => (now.signingIn ? SIGN_IN : null),
        launchHeld: (provider) => (provider === 'claude' ? now.held : null),
        ...over,
    });
    hosts.push(host);
    return { host, now };
}

describe('the host marks a hold, beside its words', () => {
    it('a start held for its CLI says so; let go, it starts by itself and nothing is left on it', () => {
        const { host, now } = sessions();
        const atlas = agent();
        expect(host.start(atlas, dir)).toEqual({ ok: false, reason: HELD, held: true });
        expect(host.refusals.get(atlas.id)).toBe(HELD);
        expect(host.startHeld(atlas.id)).toBe(true);
        now.held = null;
        host.launchUnblocked();
        expect(host.probe(atlas.id)?.running).toBe(true);
        expect(host.refusals.has(atlas.id)).toBe(false);
        expect(host.startHeld(atlas.id)).toBe(false);
    });

    it('CONTROL: a sign-in in its account folder, and a missing folder, are refusals as before', () => {
        const { host, now } = sessions();
        const atlas = agent();
        now.signingIn = true;
        expect(host.start(atlas, dir)).toEqual({ ok: false, reason: SIGN_IN });
        expect(host.startHeld(atlas.id)).toBe(false);
        now.signingIn = false;
        now.held = null;
        const answer = host.start(atlas, join(dir, 'gone'));
        expect(answer).toMatchObject({ ok: false });
        expect(answer).not.toHaveProperty('held');
        expect(host.startHeld(atlas.id)).toBe(false);
    });

    it('a real refusal after a hold is no longer a hold', () => {
        const { host, now } = sessions();
        const atlas = agent();
        host.start(atlas, join(dir, 'gone'));
        expect(host.startHeld(atlas.id)).toBe(true);
        now.held = null;
        host.launchUnblocked();
        expect(host.refusals.get(atlas.id)).toMatch(/the folder is not there/);
        expect(host.startHeld(atlas.id)).toBe(false);
    });

    it('Start, Restart and a first message all pass it on', async () => {
        const { host } = sessions();
        const atlas = agent();
        const answer = { ok: false, reason: HELD, held: true };
        expect(await startForWork({ probe: (id) => host.probe(id), start: (r, cwd) => host.start(r, cwd), cwdFor: () => dir, startRefusal: () => null }, atlas)).toEqual(answer);
        const ports = { registry: { find: () => atlas }, host, cwdFor: () => dir, startRefusal: () => null } as unknown as AgentOpsPorts;
        expect(await restartAgent(ports, atlas.id, 'graceful', 'restart')).toEqual(answer);
    });

    it('genie-host gives it the CLI holds, and only those', () => {
        const source = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(source).toMatch(/launchHeld: \(provider\) => providerHold\.words\(provider\)/);
        expect(source).not.toMatch(/launchBlocked: [^\n]*providerHold/);
    });
});

describe('it reaches every window', () => {
    /** A window's engine link; `older` drops the field from every frame, as a host from before it. */
    async function linked(older: boolean) {
        const server = new SessionEngineServer({ token: TOKEN, build: 'test' });
        const { host } = sessions(server.hostOptions());
        server.attach(host);
        const [hostSide, windowSide] = memoryPair();
        server.accept(hostSide);
        const transport: ClientTransport = !older ? windowSide : {
            send: (text) => windowSide.send(text), onClose: (l) => windowSide.onClose(l), close: () => windowSide.close(),
            onMessage: (l) => windowSide.onMessage((text) => l(text.replace(/,"refusalHeld":(?:true|false)/g, ''))),
        };
        const client = new SessionEngineClient({});
        expect(await client.connect(transport, TOKEN)).toMatchObject({ ok: true });
        return client;
    }
    const detailOf = (client: SessionEngineClient, r: AgentRecord): AgentDetail => agentDetailFor({ registry: { find: () => r, listAgents: () => [r], defaultAgentOf: () => null }, engine: client, cwdFor: () => dir }, r.id)!;

    it('over the engine link, into the agent’s detail', async () => {
        const client = await linked(false);
        const atlas = agent();
        expect(await client.start(atlas, dir)).toEqual({ ok: false, reason: HELD, held: true });
        expect(client.startHeld(atlas.id)).toBe(true);
        expect(detailOf(client, atlas)).toMatchObject({ refusal: HELD, refusalHeld: true });
    });

    it('an older host, which does not say it: the refusal shows as it does today', async () => {
        const client = await linked(true);
        const atlas = agent();
        await client.start(atlas, dir);
        expect(client.startHeld(atlas.id)).toBe(false);
        const detail = detailOf(client, atlas);
        expect(detail.refusal).toBe(HELD);
        expect(detail).not.toHaveProperty('refusalHeld');
    });

    it('a window on another machine, and a phone', async () => {
        const detail = { agent: { id: 'agent_a', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: null, rows: [], turns: 0, cost: null, refusal: HELD, refusalHeld: true };
        const api: HostApi = {
            invoke: async (method) => (method === 'agentDetail' ? detail : method === 'agents.restart' ? { ok: false, reason: HELD, held: true } : { ok: true }),
            onEvent: () => () => {}, workspaceOfAgent: () => 'docs',
        };
        const devices = await DeviceStore.open(dir, { now: () => 1, random: () => 'tok' });
        let accept: (c: ReturnType<typeof inMemoryPair>['server']) => void = () => {};
        const host = new RemoteHost({ confirm: allowEveryPairing, api, hostName: 'alphar', baton: new Baton(), pins: new PairingPins({ now: () => 1, random: () => 0.5 }), devices, transport: { onConnection: (cb) => { accept = cb; return () => {}; } } });
        for (const options of [{}, { profile: 'mobile' as const, windows: new AgentWindows() }]) {
            const pair = inMemoryPair();
            accept(pair.server);
            const remote = connectRemote(pair.client, { kind: 'pin', code: host.issuePin().code, label: 'laptop' }, 'laptop', options);
            expect((await remote.ready).ok).toBe(true);
            expect(await remote.bridge.agentDetail('agent_a')).toMatchObject({ refusal: HELD, refusalHeld: true });
            await remote.takeBaton();
            expect(await remote.bridge.agents.restart('agent_a', 'graceful')).toEqual({ ok: false, reason: HELD, held: true });
            remote.close();
        }
        await devices.flushed();
    });
});

const detail = (over: Partial<AgentDetail>): AgentDetail => ({ agent: { id: 'agent_a', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w', workspaceId: 'docs' }, session: null, rows: [], turns: 0, cost: null, refusal: null, ...over });
/** The element holding `attr`, up to its first closing tag of its own kind. */
const element = (html: string, attr: string): string => new RegExp(`<(\\w+)[^>]*${attr}[\\s\\S]*?</\\1>`).exec(html)?.[0] ?? '';
const ERROR = /--danger|--warning|role="alert"|circle-alert/;

describe('the agent’s page', () => {
    const page = (over: Partial<AgentDetail>) => renderToStaticMarkup(
        <Shell route="genie://agent/agent_a?tab=stream" snapshot={{ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'docs', path: '/w', agentsKnown: true }] }} servable={['dashboard', 'agent']}
            agentDetail={detail(over)} agentResolved selectedRowId={null} chatThread={null} pinned={null} onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}}
            onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} />);

    it('held: the same words with a spinner, as a status, in no error colour', () => {
        const html = page({ refusal: HELD, refusalHeld: true });
        const line = element(html, 'data-start-held');
        expect(line).toContain(HELD);
        expect(line).toContain('role="status"');
        expect(line).toContain('animate-spin');
        expect(line).not.toMatch(ERROR);
        expect(html).not.toContain('data-start-refusal');
    });

    it('CONTROL: refused, and the very same words unmarked (an older host): the red box, no spinner', () => {
        for (const refusal of ['Genie cannot run an agent in "/w" — the folder is not there. It stays registered and idle.', HELD]) {
            const html = page({ refusal });
            expect(element(html, 'data-start-refusal')).toContain('--danger');
            expect(html).not.toContain('data-start-held');
        }
    });

    it('started: neither', () => {
        const html = page({});
        expect(html).not.toContain('data-start-held');
        expect(html).not.toContain('data-start-refusal');
    });

    it('the notice under the title bar, for a Start pressed anywhere', () => {
        const shell = (dockNotice: Parameters<typeof Shell>[0]['dockNotice']) => element(renderToStaticMarkup(
            <Shell route="genie://dashboard" snapshot={EMPTY_SNAPSHOT} servable={['dashboard']} agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null} dockNotice={dockNotice}
                onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} />), 'data-dock-notice');
        const held = shell({ kind: 'held', reason: HELD, agentId: 'agent_a' });
        expect(held).toContain(HELD);
        expect(held).toContain('animate-spin');
        expect(held).not.toMatch(ERROR);
        expect(shell({ kind: 'refused', reason: HELD, workspaceId: null })).toMatch(ERROR);
    });
});

describe('the phone', () => {
    const phone = (over: Partial<AgentDetail>) => renderToStaticMarkup(<MobileAgent detail={detail(over)} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} needs={[]} answering={null} onAnswer={() => {}} />);

    it('held: a status with a spinner; refused, or unmarked: red as before', () => {
        const html = phone({ refusal: HELD, refusalHeld: true });
        const line = element(html, 'data-start-held');
        expect(line).toContain(HELD);
        expect(line).toContain('role="status"');
        expect(line).toContain('animate-spin');
        expect(line).not.toMatch(ERROR);
        expect(html).not.toContain('data-refusal');
        const refused = phone({ refusal: HELD });
        expect(element(refused, 'data-refusal')).toContain('--danger');
        expect(refused).not.toContain('data-start-held');
    });
});

describe('a message sent to a held agent', () => {
    it('stays in the composer, marked as held on its way there', async () => {
        const send = (answer: { ok: boolean; reason?: string; held?: true }) => deliverChat({ kind: 'prompt' }, 'hello', [], { prompt: async () => answer, mail: async () => {}, keepUndelivered: () => {} });
        const held = await send({ ok: false, reason: HELD, held: true });
        expect(held).toEqual({ kind: 'failed', reason: HELD, held: true });
        expect(composerAck(held)).toEqual({ ok: false, error: HELD });
        expect(await send({ ok: false, reason: HELD })).toEqual({ kind: 'failed', reason: HELD });
    });

    it('says not sent yet, and why, as progress; gone once the agent runs; any other reason is red as before', () => {
        const line = (props: { held?: boolean; agentRunning?: boolean }) => renderToStaticMarkup(<ComposerSendError chat="agent_a" error={HELD} {...props} />);
        expect(line({ held: true })).toContain(`Not sent yet: ${HELD}`);
        expect(line({ held: true })).toContain('animate-spin');
        expect(line({ held: true })).not.toMatch(ERROR);
        expect(line({ held: true, agentRunning: true })).toBe('');
        expect(line({})).toContain('--danger');
        expect(line({ agentRunning: true })).toContain(`Not sent: ${HELD}`);
    });
});
