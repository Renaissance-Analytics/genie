// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dashboardRows, rankOf, shownState, statusOf, summaryChips, type AgentRow } from '../src/core/dashboard-view.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import type { AgentId } from '../src/core/identity.js';
import { ProviderHold } from '../src/core/provider-hold.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair } from '../src/core/remote-protocol.js';
import { RestoreStates, STARTS_SOON } from '../src/core/restore-states.js';
import type { LiveSession } from '../src/core/roster.js';
import { workspaceDashboard } from '../src/core/workspace-dashboard.js';
import { agentTabsOf } from '../src/core/workspace-tabs.js';
import { Registry } from '../src/main/registry.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import { Store } from '../src/main/store.js';
import { ActivityTab } from '../src/renderer/components/ActivityTab.js';
import { SoundCuesContext } from '../src/renderer/sound-cues-context.js';
import { Dashboard } from '../src/renderer/components/Dashboard.js';
import { MobileAgent, MobileAgentList } from '../src/renderer/components/MobileShell.js';
import { Shell } from '../src/renderer/Shell.js';
import { EMPTY_SNAPSHOT, type AgentDetail } from '../src/renderer/bridge.js';
import { agentStatusStyle } from '../src/renderer/agent-status-color.js';
import { AgentWindows, connectRemote } from '../src/renderer/remote-bridge.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';

/*
 * AFTER A HOST UPDATE, THE AGENTS ABOUT TO START ARE ON THE DASHBOARD (Tynn #1164, issue #850). The new host serves while it
 * still updates the agents' CLIs, and it holds the agents until that is done. They were counted as Stopped, which the board
 * hides, so it said "No agents shown" for the whole of the update. The host now says beside the row what it will do.
 */
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const HELD = 'Genie is updating Claude Code 2.1.300 → 2.1.354; this agent starts by itself when that is done.';
const WHY = 'Genie cannot run an agent in "/w": the folder is not there.';

const row = (id: string, over: Partial<AgentRow> = {}): AgentRow => ({
    id, name: id, provider: 'claude', workspaceId: 'docs', fidelity: 'declared', state: 'stopped',
    duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null,
    delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null, ...over,
});
const starting = (id: string) => row(id, { coming: { phase: 'starting', words: HELD } });
const failed = (id: string) => row(id, { coming: { phase: 'not-started', words: WHY } });

describe('the host knows which agents it brings back, and in what words', () => {
    const rig = () => {
        const running = new Set<string>();
        const now = { safe: false };
        const states = new RestoreStates({ running: (id) => running.has(id), name: (id) => id, safeMode: () => now.safe });
        states.expect(['a', 'b']);
        return { running, now, states };
    };
    const free = { held: null, refusal: null, refusalHeld: false };

    it('one still to come is starting, with the hold’s own words while its CLI is held, and its turn’s after that', () => {
        const { states } = rig();
        expect(states.coming('a', { ...free, held: HELD })).toEqual({ phase: 'starting', words: HELD });
        expect(states.coming('a', free)).toEqual({ phase: 'starting', words: STARTS_SOON });
    });
    it('one that runs, one the host does not bring back, and one that ran and was stopped say nothing', () => {
        const { states, running } = rig();
        running.add('a');
        expect(states.coming('a', free)).toBeNull();
        running.delete('a');
        expect(states.coming('a', free)).toBeNull();
        expect(states.now()[0]).toEqual({ name: 'a', state: 'not-started' });
        expect(states.coming('someone else', { ...free, held: HELD })).toBeNull();
    });
    it('one that could not start says why, until it runs', () => {
        const { states, running } = rig();
        states.failed('b', WHY);
        expect(states.coming('b', free)).toEqual({ phase: 'not-started', words: WHY });
        expect(states.coming('b', { ...free, refusal: 'a newer reason' })).toEqual({ phase: 'not-started', words: 'a newer reason' });
        running.add('b');
        expect(states.coming('b', free)).toBeNull();
        running.delete('b');
        expect(states.coming('b', free)).toBeNull();
    });
    it('one the person started during the hold is starting too, whoever it is', () => {
        const { states } = rig();
        expect(states.coming('another', { held: HELD, refusal: 'older words', refusalHeld: true })).toEqual({ phase: 'starting', words: HELD });
        expect(states.coming('another', { held: null, refusal: HELD, refusalHeld: true })).toEqual({ phase: 'starting', words: HELD });
        // CONTROL: a refusal that is no hold is not this.
        expect(states.coming('another', { held: null, refusal: WHY, refusalHeld: false })).toBeNull();
    });
    it('safe mode says nothing here (its banner does), and leaving it does not make them starting', () => {
        const { states, now } = rig();
        now.safe = true;
        expect(states.coming('a', free)).toBeNull();
        states.nothingStarts();
        now.safe = false;
        expect(states.coming('a', free)).toBeNull();
        expect(states.now().map((a) => a.state)).toEqual(['not-started', 'not-started']);
    });
    it('a hold that changes its words, or ends, is told', () => {
        const told = vi.fn();
        const hold = new ProviderHold(() => {}, told);
        hold.hold('claude', 'checking');
        hold.hold('claude', HELD);
        expect(told).toHaveBeenCalledTimes(2);
        hold.release('claude');
        expect(told).toHaveBeenCalledTimes(3);
        hold.release('claude');
        expect(told).toHaveBeenCalledTimes(3);
    });
    it('genie-host gives it to the snapshot every window, station and phone reads', () => {
        const source = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(source).toMatch(/phoneRegistry\.setComing\(/);
        expect(source).toMatch(/if \(outcome === 'held'\) restoreStates\.nothingStarts\(\)/);
    });
});

describe('the snapshot', () => {
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1164-')); });
    afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
    const live = { running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null } as unknown as LiveSession;

    it('says it beside a stopped row only; its state stays what an older window knows', async () => {
        const registry = new Registry(new Store(dir));
        await registry.load({ name: 'alphar', healthy: true });
        await registry.addWorkspace({ id: 'docs', path: '/w/docs' });
        const a = await registry.register({ workspaceId: 'docs', provider: 'claude', name: 'atlas' });
        const b = await registry.register({ workspaceId: 'docs', provider: 'claude', name: 'bolt' });
        const c = await registry.register({ workspaceId: 'docs', provider: 'claude', name: 'cleo' });
        registry.setProbe((id) => (id === b.id ? live : null));
        registry.setComing((id: AgentId) => (id === c.id ? null : { phase: 'starting', words: HELD }));
        const rows = Object.fromEntries(registry.snapshot().agents.map((r) => [r.name, r]));
        expect(rows['atlas']).toMatchObject({ id: a.id, state: 'stopped', coming: { phase: 'starting', words: HELD } });
        expect(rows['bolt']).not.toHaveProperty('coming');
        expect(rows['cleo']).not.toHaveProperty('coming');
        expect(registry.snapshot().osAgent).toMatchObject({ coming: { phase: 'starting', words: HELD } });
    });

    it('reaches a window on another machine, and a phone', async () => {
        const snapshot = { agents: [starting('atlas')], osAgent: null, workspaces: [], deckItems: [] };
        const api: HostApi = { invoke: async (method) => (method === 'snapshot' ? snapshot : { ok: true }), onEvent: () => () => {}, workspaceOfAgent: () => 'docs' };
        const devices = await DeviceStore.open(dir, { now: () => 1, random: () => 'tok' });
        let accept: (c: ReturnType<typeof inMemoryPair>['server']) => void = () => {};
        const host = new RemoteHost({ confirm: allowEveryPairing, api, hostName: 'alphar', baton: new Baton(), pins: new PairingPins({ now: () => 1, random: () => 0.5 }), devices, transport: { onConnection: (cb) => { accept = cb; return () => {}; } } });
        for (const options of [{}, { profile: 'mobile' as const, windows: new AgentWindows() }]) {
            const pair = inMemoryPair();
            accept(pair.server);
            const remote = connectRemote(pair.client, { kind: 'pin', code: host.issuePin().code, label: 'laptop' }, 'laptop', options);
            expect((await remote.ready).ok).toBe(true);
            expect((await remote.bridge.snapshot()).agents[0]).toMatchObject({ coming: { phase: 'starting', words: HELD } });
            remote.close();
        }
        await devices.flushed();
    });
});

describe('one rule for every surface', () => {
    it('starting: its own word and the hold’s, in no error tone; never Stopped', () => {
        const r = starting('atlas');
        expect(statusOf(r)).toEqual({ word: 'Starting', detail: HELD, tone: 'muted' });
        expect([shownState(r), rankOf(r)]).toEqual(['starting', 'starting']);
        expect(summaryChips([r, starting('bolt'), row('quit')]).map((c) => c.label)).toEqual(['2 starting', '1 stopped']);
        expect(dashboardRows([r, row('quit')], { sleeping: false, stopped: false }).map((x) => x.id)).toEqual(['atlas']);
        expect(agentTabsOf([r], 'docs')[0]?.state).toBe('starting');
    });
    it('could not start: it says so, with why, among what is broken', () => {
        const r = failed('atlas');
        expect(statusOf(r)).toEqual({ word: 'Could not start', detail: WHY, tone: 'bad' });
        expect([shownState(r), rankOf(r)]).toEqual(['broken', 'broken']);
    });
    it('CONTROL: a stopped agent is Stopped, and a running one ignores a stale word', () => {
        expect(statusOf(row('quit')).word).toBe('Stopped');
        expect(shownState(row('quit'))).toBe('stopped');
        expect(statusOf(row('up', { state: 'idle', coming: { phase: 'starting', words: HELD } })).word).toBe('Idle');
    });
    it('the workspace’s own dashboard says the same, though its feed has no session', () => {
        const feed = { running: false, since: null, lastAt: null, beats: [], items: [], plan: null } as never;
        const view = workspaceDashboard({ workspaceId: 'docs', rows: [starting('atlas'), row('quit')], deckItems: [], feeds: { atlas: feed, quit: feed }, now: 1 } as never);
        const lane = (id: string) => view.lanes.find((l) => l.id === id)!;
        expect(lane('atlas')).toMatchObject({ word: 'Starting', stopped: false, detail: HELD, tone: 'muted' });
        expect(lane('quit')).toMatchObject({ word: 'Stopped', stopped: true });
    });
});

describe('on screen', () => {
    let root: Root | null = null;
    let container: HTMLDivElement;
    const render = (rows: AgentRow[]) => {
        container = document.createElement('div'); document.body.append(container);
        root = createRoot(container);
        act(() => root!.render(<Dashboard rows={rows} workspaces={[{ id: 'docs', name: 'Docs', path: '/w/docs' }]} onOpenAgent={() => {}} onAddAgent={() => {}} />));
    };
    afterEach(() => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ''; localStorage.clear(); });
    const on = (id: string) => container.querySelector(`[data-agent="${id}"]`);

    it('the Dashboard shows them in its normal rows, and does not say that no agents are shown', () => {
        render([starting('atlas'), failed('bolt'), row('quit')]);
        expect(container.textContent).not.toContain('No agents shown');
        const status = on('atlas')?.querySelector('[data-column="status"]');
        expect(status?.textContent).toContain('Starting');
        expect(status?.textContent).toContain(HELD);
        expect(status?.innerHTML).not.toMatch(/--danger|--warning/);
        expect(on('bolt')?.textContent).toContain('Could not start');
        expect(on('bolt')?.textContent).toContain(WHY);
        // CONTROL: the filter still hides, and still counts, the one that is stopped.
        expect(on('quit')).toBeNull();
        expect(container.querySelector('[data-dashboard-filter="stopped"]')?.textContent).toMatch(/Stopped 1$/);
    });
    it('the phone’s list', () => {
        const html = renderToStaticMarkup(<MobileAgentList rows={[starting('atlas'), failed('bolt')]} onOpen={() => {}} workspaces={[]} />);
        expect(html).toContain('Starting');
        expect(html).toContain(HELD);
        expect(html).toContain('Could not start');
        expect(html).toContain('1 starting');
        expect(html).not.toMatch(/Stopped|stopped</);
    });
});

describe('the agent’s own page says what its row says', () => {
    const detail = (over: Partial<AgentDetail> = {}): AgentDetail => ({ agent: { id: 'atlas', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w', workspaceId: 'docs' }, session: null, rows: [], turns: 3, cost: null, refusal: null, ...over });
    const up = { running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null } as unknown as LiveSession;
    /** This machine's window and a remote one draw the same Shell from the host's snapshot. */
    const page = (r: AgentRow, over: Partial<AgentDetail> = {}, os = false) => {
        const box = document.createElement('div');
        box.innerHTML = renderToStaticMarkup(
            <Shell route="genie://agent/atlas?tab=stream" snapshot={{ ...EMPTY_SNAPSHOT, agents: os ? [] : [r], osAgent: os ? r : null, workspaces: [{ id: 'docs', path: '/w', agentsKnown: true }] }} servable={['dashboard', 'agent']}
                agentDetail={detail(over)} agentResolved selectedRowId={null} chatThread={null} pinned={null} onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}}
                onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} />);
        const bar = box.querySelector('[data-bar-status]')!;
        return { box, pill: bar.querySelector('[data-pill]')!, dot: bar.querySelector('[data-fidelity]')!.outerHTML };
    };
    const colour = (state: 'starting' | 'broken' | 'idle') => Object.values(agentStatusStyle(state))[0] as string;

    it('starting: the header’s word, its dot’s colour, and the hold’s words with the spinner a held start has', () => {
        for (const os of [false, true]) {
            const { box, pill, dot } = page(starting('atlas'), {}, os);
            expect(pill.getAttribute('data-pill')).toBe(statusOf(starting('atlas')).word);
            expect(pill.getAttribute('title')).toBe(HELD);
            expect(pill.className).not.toMatch(/--danger|--warning/);
            expect(dot).toContain(`--agent-status:${colour('starting')}`);
            expect(box.querySelector('[data-start-held]')?.textContent).toContain(HELD);
            expect(box.querySelector('[data-start-refusal]')).toBeNull();
        }
    });
    it('could not start: the header says so, with why, in red; the reason stands in the page once', () => {
        const { box, pill, dot } = page(failed('atlas'), { refusal: WHY });
        expect(pill.getAttribute('data-pill')).toBe('Could not start');
        expect(pill.getAttribute('title')).toBe(WHY);
        expect(pill.className).toContain('--danger');
        expect(dot).toContain(`--agent-status:${colour('broken')}`);
        expect(box.querySelector('[data-start-refusal]')?.textContent).toContain(WHY);
        expect(box.querySelector('[data-start-held]')).toBeNull();
    });
    it('a session that was up before and is not running now: its row’s word still', () => {
        expect(page(starting('atlas'), { session: { ...up, running: false } as LiveSession }).pill.getAttribute('data-pill')).toBe('Starting');
    });
    it('CONTROL: nothing to say, or running already though the row lags: its own words, no spinner', () => {
        const quit = page(row('atlas'));
        expect(quit.pill.getAttribute('data-pill')).toBe('Not started');
        expect(quit.dot).toContain(`--agent-status:${colour('idle')}`);
        const running = page(starting('atlas'), { session: up });
        expect(running.pill.getAttribute('data-pill')).toBe('Idle');
        expect(running.box.querySelector('[data-start-held]')).toBeNull();
    });

    const phone = (r: AgentRow, over: Partial<AgentDetail> = {}) => {
        const box = document.createElement('div');
        box.innerHTML = renderToStaticMarkup(<MobileAgent detail={detail(over)} coming={r.coming} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} needs={[]} answering={null} onAnswer={() => {}} />);
        return { box, word: box.querySelector('header [data-running]')! };
    };
    it('the phone’s page: the same words', () => {
        const wait = phone(starting('atlas'));
        expect(wait.word.textContent).toBe('Starting');
        expect(wait.word.className).not.toMatch(/--danger|--success/);
        expect(wait.box.querySelector('[data-start-held]')?.textContent).toContain(HELD);
        const no = phone(failed('atlas'), { refusal: WHY });
        expect(no.word.textContent).toBe('Could not start');
        expect(no.word.className).toContain('--danger');
        expect(no.box.querySelector('[data-refusal]')?.textContent).toContain(WHY);
        // CONTROL
        expect(phone(row('atlas')).word.textContent).toBe('not running');
        expect(phone(starting('atlas'), { session: up }).word.textContent).toBe('running');
        // The phone's app gives it from the snapshot its list reads.
        expect(readFileSync('src/renderer/App.tsx', 'utf8')).toMatch(/<MobileAgent\s[^]*?coming=\{comingOf\(snapshot, agentId\)\}/);
    });
});

describe('its chat’s status line, and its dot in the activity list, say the same', () => {
    const detail = (session: LiveSession | null = null) => ({ agent: { id: 'atlas', name: 'atlas', provider: 'claude', fidelity: 'declared' as const }, session, rows: [] });
    const line = (r: AgentRow, session: LiveSession | null = null) => chatThreadFrom(detail(session), 'atlas', [r], () => 0, undefined, r.coming).context;
    const up = { running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, plan: null } as unknown as LiveSession;

    it('the chat: starting with the hold’s words, or could not start with why', () => {
        expect(line(starting('atlas'))).toEqual({ text: `Starting · ${HELD}`, tone: 'muted', title: HELD });
        expect(line(failed('atlas'))).toEqual({ text: `Could not start · ${WHY}`, tone: 'bad', title: WHY });
        expect(line(starting('atlas'), { ...up, running: false } as LiveSession)?.text).toMatch(/^Starting · /);
        // CONTROL: nothing to say, and one that runs though its row lags.
        expect(line(row('atlas'))).toEqual({ text: 'Not started', tone: 'muted' });
        expect(line(starting('atlas'), up)?.text).toBe('Idle');
    });
    it('every window’s chat is given it from the snapshot', () => {
        const app = readFileSync('src/renderer/App.tsx', 'utf8');
        expect(app).toMatch(/const chatComing = chatDetail === null \? null : comingOf\(snapshot, chatDetail\.agent\.id\)/);
        expect(app).toMatch(/chatThreadFrom\(chatDetail, chatSubject, chatAgents, Date\.now, chatLines, chatComing, olderChat\.pages\)/);
    });
    it('the activity list’s dot', () => {
        const dot = (r: AgentRow) => {
            const cue = { id: 'c1', kind: 'replied', workspaceId: 'docs', agentId: r.id, who: r.name, detail: 'Replied', at: Date.now() - 60_000, seen: false } as never;
            const box = document.createElement('div');
            box.innerHTML = renderToStaticMarkup(<SoundCuesContext.Provider value={{ cues: [cue], osAgentId: null, onSee: () => {}, onSeeAll: () => {} }}><ActivityTab rows={[r]} /></SoundCuesContext.Provider>);
            return box.querySelector('[data-activity-state]')?.getAttribute('data-activity-state');
        };
        expect(dot(starting('atlas'))).toBe('starting');
        expect(dot(failed('atlas'))).toBe('broken');
        expect(dot(row('atlas'))).toBe('stopped');
    });
});
