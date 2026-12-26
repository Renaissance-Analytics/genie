// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DriverEvents } from '@particle-academy/prism-acp';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mcpRows } from '../src/core/agent-mcp.js';
import { chatContext, chatMessages, type ChatDetail } from '../src/core/chat-view.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { startFixOf } from '../src/core/claude-start-failure.js';
import { switchedOffIds, switchedOffNotice, type CodexNotUsed, type CodexPutBack, type CodexSwitchOff } from '../src/core/codex-not-used.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { agentDetailFor, type AgentDetailPorts } from '../src/main/agent-detail.js';
import { Registry } from '../src/main/registry.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { Store } from '../src/main/store.js';
import type { WindowScope } from '../src/core/workspace-window.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { Shell, type ShellProps } from '../src/renderer/Shell.js';
import type { LiveSession } from '../src/core/roster.js';
import { AgentView } from '../src/renderer/components/AgentView.js';
import { McpServerSwitches } from '../src/renderer/components/AgentSkills.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { StartFailureCard } from '../src/renderer/components/StartFailureCard.js';
import { fixStart, type StartFixActions } from '../src/renderer/start-fix.js';

/**
 * WHERE A PERSON SEES WHAT A CODEX AGENT GOES WITHOUT (Tynn #1246): the card that offers to switch a damaged entry off, the chat's line
 * with Put it back, and the agent's MCP servers, where it stands for as long as it is so.
 */
registerAppIcons();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let box: HTMLDivElement, root: Root, dir: string;
const hosts: SessionHost[] = [];
beforeEach(() => { box = document.createElement('div'); document.body.append(box); root = createRoot(box); dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'not-used-'))); });
afterEach(async () => { act(() => root.unmount()); box.remove(); for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
const q = (sel: string) => box.querySelector<HTMLElement>(sel);
const press = async (sel: string) => { await act(async () => { q(sel)!.click(); await new Promise((r) => { setTimeout(r, 0); }); }); };

const FILE = '/w/orbit/.codex/config.toml';
const OFF: CodexNotUsed = { kind: 'switched-off', id: 'e1', name: 'keep', setting: false, file: FILE };
const LEFT: CodexNotUsed = { kind: 'left-out', name: 'more', file: FILE };

describe('the agent’s MCP servers', () => {
    const show = (notUsed: readonly CodexNotUsed[], onPutBack?: (id: string) => Promise<CodexPutBack>) => act(() => root.render(<McpServerSwitches rows={mcpRows({ mcpSeen: ['keep', 'more', 'other'] })} notUsed={notUsed} onPutBack={onPutBack} agentName="atlas" onSet={async () => ({ ok: true })} />));
    const row = (name: string) => q(`[data-codex-entry="${name}"]`);

    it('list both, each once, with why and its file; only the one Genie switched off has the button', () => {
        show([OFF, LEFT], async () => ({ ok: true, words: '' }));
        expect(row('keep')?.textContent).toBe(`keepSwitched off by Genie: it was not valid TOML.Put it back${FILE}`);
        expect(row('more')?.textContent).toBe(`moreLeft out: it has no address and no command.${FILE}`);
        expect([...box.querySelectorAll('[data-mcp-server]')].map((e) => e.getAttribute('data-mcp-server'))).toEqual(['genie', 'tynn', 'fancy-ui', 'other']);
    });

    it('a setting says it is one, and a server of its name keeps its row; no button in a window that may not', () => {
        show([{ ...OFF, name: 'other', setting: true }]);
        expect(row('other')?.textContent).toContain('a setting of Codex');
        expect(q('[data-mcp-server="other"]')).not.toBeNull(); expect(q('[data-action="put-back-entry"]')).toBeNull();
    });

    it('nothing of it when nothing is left out', () => { show([]); expect(q('[data-codex-not-used]')).toBeNull(); expect(q('[data-mcp-server="keep"]')).not.toBeNull(); });

    it('Put it back asks for that entry; a refusal is said and the button stays', async () => {
        const back = vi.fn(async (): Promise<CodexPutBack> => ({ ok: false, reason: 'Not as Genie left them.' }));
        show([OFF], back);
        await press('[data-action="put-back-entry"]');
        expect(back).toHaveBeenCalledExactlyOnceWith('e1');
        expect(document.querySelector('[data-action-refused="codex.put-back"]')?.textContent).toContain('Not as Genie left them.');
        expect(q('[data-action="put-back-entry"]')?.textContent).toBe('Put it back');
    });
});

const SAID: TimedEvent = { id: 'r1', at: 1, event: { kind: 'notice', level: 'info', message: switchedOffNotice({ name: 'keep', setting: false }, FILE), chat: true, switchedOff: 'e1' } };

describe('the chat’s line', () => {
    const chat: ChatDetail = { agent: { id: 'a1', name: 'atlas', provider: 'codex', fidelity: 'declared' }, session: null, rows: [SAID] };
    const draw = (entriesOff: string, onPutBackEntry?: (agentId: string, id: string) => Promise<CodexPutBack>) => {
        const thread: ChatThread = { agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: chatContext(chat), messages: chatMessages(chat) };
        act(() => root.render(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} entriesOff={entriesOff} onPutBackEntry={onPutBackEntry} />));
    };

    it('has the button while the entry is off, for that entry; without it the line stays', async () => {
        const back = vi.fn(async (): Promise<CodexPutBack> => ({ ok: true, words: '' }));
        draw(switchedOffIds([LEFT, OFF]), back);
        await press('[data-chat-switched-off] [data-action="put-back-entry"]');
        expect(back).toHaveBeenCalledExactlyOnceWith('a1', 'e1');
        for (const again of [() => draw('', back), () => draw('e1')]) {
            again();
            expect(q('[data-action="put-back-entry"]')).toBeNull();
            expect(q('[data-who="system"]')?.textContent).toContain('Genie switched off the server "keep"');
        }
    });
});

describe('Put it back takes full control', () => {
    const WS = 'orbit', back = async (): Promise<CodexPutBack> => ({ ok: true, words: '' });
    const agent = { id: 'a1', name: 'atlas', provider: 'codex', fidelity: 'declared' as const, cwd: '/w/orbit', workspaceId: WS };
    const detail: NonNullable<ShellProps['agentDetail']> = { agent, session: null, rows: [SAID], turns: 0, cost: null, refusal: null };
    const thread: ChatThread = { agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: chatContext(detail), messages: chatMessages(detail) };
    const snapshot = { ...EMPTY_SNAPSHOT, agents: [{ ...agent, state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null }], workstation: { name: 'studio', healthy: true }, workspaces: [{ id: WS, name: 'Orbit', path: '/w/orbit', agentsKnown: true }] } as unknown as GenieSnapshot;
    const ops: NonNullable<ShellProps['agentOps']> = {
        deletePreview: null, diagnosis: null, lastOutcome: null, budgetUsd: null, mode: 'manual', accessScope: 'self', onRestart: () => {}, onSwitchDriver: () => {}, onDiagnose: () => {}, onPreviewDelete: () => {}, onConfirmDelete: () => {}, onCancelDelete: () => {}, onSetBudget: () => {}, onSetMode: () => {}, onSetAccessScope: () => {},
        mcp: mcpRows({ mcpSeen: ['keep'] }), onSetMcpServer: async () => ({ ok: true }), codexNotUsed: [OFF], onPutBackEntry: back,
    };
    const whole: WindowScope = { kind: 'workstation' }, one: WindowScope = { kind: 'workspace', workspaceId: WS, readonly: false };

    it.each([['a window with full control', whole, false, 1], ['one limited to one workspace', one, false, 0], ['one that may only look', whole, true, 0]] as const)('%s: in the chat and in the agent’s settings', async (_who, windowScope, look, buttons) => {
        await act(async () => {
            root.render(<Shell route="genie://agent/a1?tab=settings" windowScope={windowScope} snapshot={snapshot} features={EMPTY_FEATURES} servable={['dashboard', 'agent', 'workspace']} agentDetail={detail} agentResolved selectedRowId={null} chatThread={thread} pinned={null} files={NO_FILES}
                agentOps={ops} entriesOff="e1" onPutBackEntry={back} remote={{ host: 'studio', driver: null, driving: !look, locked: false, viewOnly: look, isOwner: false, onTakeControl: () => {}, onDisconnect: () => {} }}
                onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} onFeature={async () => ({ ok: true as const })} />);
        });
        await act(async () => { q('[data-settings-tab="mcp"]')!.click(); });
        expect(q('[data-codex-entry="keep"]')?.textContent, 'CONTROL: it stands in the settings').toContain('Switched off by Genie');
        expect([...box.querySelectorAll('[data-who="system"]')].map((e) => e.textContent).join(' '), 'CONTROL: and in the chat').toContain('Genie switched off the server "keep"');
        expect(box.querySelectorAll('[data-codex-entry="keep"] [data-action="put-back-entry"]')).toHaveLength(buttons);
        expect(box.querySelectorAll('[data-chat-switched-off] [data-action="put-back-entry"]')).toHaveLength(buttons);
    });
});

describe('the card', () => {
    const FAILURE = { cause: 'unknown' as const, words: `Codex did not start: ${FILE} is not valid TOML at line 2, column 11.`, said: [], ended: null, switchOff: 'codex-entry' as const };
    const actions = (answers: CodexSwitchOff[], started: { ok: true } | { ok: false; reason: string } = { ok: true }) => {
        const did: string[] = [];
        const a: StartFixActions = {
            restart: async () => { did.push('restart'); return started; }, fresh: async () => ({ ok: true }), signIn: async () => ({ ok: true }),
            repair: async () => { did.push('repair'); return { ok: true, done: true, put: null }; }, act: async () => EMPTY_FEATURES,
            switchOff: async (_id, agreed) => { did.push(`switch off ${String(agreed)}`); return answers.shift()!; },
        };
        return { did, a };
    };
    const PLAN = { file: FILE, entries: [{ name: 'keep', setting: false }], agreed: 'p1' };

    it('says first what is done to the file, does it after the yes to that, and starts the agent', async () => {
        const { did, a } = actions([{ ok: true, done: false, plan: PLAN }, { ok: true, done: true, off: [{ id: 'e1', name: 'keep', setting: false, file: FILE }] }]);
        act(() => root.render(<StartFailureCard failure={FAILURE} onFix={(fix) => fixStart('a1', fix, a)} />));
        expect(q('[data-action="start-fix"]')?.textContent).toBe('Start without the damaged entry');
        await press('[data-action="start-fix"]');
        expect(q('[data-start-ask] p')?.textContent).toBe(`Genie will put # before the lines of the server "keep" in ${FILE}, so that Codex starts without it. Nothing else in it changes, and you can put it back.`);
        expect(did).toEqual(['switch off null']);
        await press('[data-action="start-fix-yes"]');
        expect(did).toEqual(['switch off null', 'switch off p1', 'restart']);
        expect(q('[data-start-done]')?.textContent).toBe('The server "keep" is switched off. The agent is starting.');
    });

    it('a refusal is said and nothing starts; a start that is refused after it says both', async () => {
        const no = actions([{ ok: false, reason: 'config.toml is read-only.' }]);
        expect(await fixStart('a1', 'switch-off', no.a)).toEqual({ ok: false, reason: 'config.toml is read-only.' }); expect(no.did).toEqual(['switch off null']);
        const late = actions([{ ok: true, done: true, off: [] }], { ok: false, reason: 'Too many agents are running.' });
        expect(await fixStart('a1', 'switch-off', late.a)).toEqual({ ok: false, reason: 'Codex can read the file again. Too many agents are running.' });
    });
});

describe('what an agent’s page and its card are given', () => {
    it('its record’s entries and the workspace’s, a Codex agent only', () => {
        const engine: AgentDetailPorts['engine'] = { probe: () => null, ledgerFor: () => [], turnsFor: () => 0, recentStderrFor: () => [], rowsFor: () => [], refusals: new Map() };
        const detail = (provider: 'claude' | 'codex') => {
            const record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider, name: 'atlas' }), mcpLeftOut: [{ name: 'more', file: FILE, mark: 'm' }] };
            return agentDetailFor({ registry: { find: () => record, listAgents: () => [record], defaultAgentOf: () => null }, engine, cwdFor: () => '/w', codexSwitchedOff: () => [OFF] }, record.id)?.agent.codexNotUsed;
        };
        expect(detail('codex')).toEqual([OFF, LEFT]); expect(detail('claude')).toBeUndefined();
    });

    it('what was left out is kept on the record: new once, again when it is another one, gone when it is whole', async () => {
        const open = async () => { const r = new Registry(new Store(dir)); await r.load({ name: 'host', healthy: true }); return r; };
        const registry = await open();
        await registry.addWorkspace({ id: 'w', path: '/w' });
        const { id } = await registry.register({ workspaceId: 'w', provider: 'codex', name: 'atlas' }), one = { name: 'keep', file: FILE, mark: 'a' };
        expect(await registry.noteMcpLeftOut(id, [one])).toEqual([one]);
        const again = await open();
        expect(await again.noteMcpLeftOut(id, [one])).toEqual([]);
        expect(await again.noteMcpLeftOut(id, [{ ...one, mark: 'b' }])).toEqual([{ ...one, mark: 'b' }]);
        expect(again.find(id)?.mcpLeftOut).toEqual([{ ...one, mark: 'b' }]);
        await again.noteMcpLeftOut(id, []);
        expect((await open()).find(id)).not.toHaveProperty('mcpLeftOut');
    });

    const WHY = 'Genie does not switch off the server "keep": it also limits what this agent may do.';
    const failed = async (offered: boolean, problem: string) => {
        vi.stubEnv('CODEX_HOME', dir); vi.stubEnv('GENIE2_CODEX_BINARY', process.execPath);
        mkdirSync(join(dir, 'ws', '.codex'), { recursive: true }); writeFileSync(join(dir, 'ws', '.codex', 'config.toml'), '[mcp_servers.keep]\nenabled = true\n');
        let events: DriverEvents | null = null;
        const driverFor: DriverFor = () => ({ events: own }) => { events = own; return { start: () => {}, prompt: () => {}, kill: () => {}, cliSessionId: null, ready: new Promise<void>(() => {}) }; };
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'atlas' });
        const host = new SessionHost({ userData: dir, driverFor, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, stopGraceMs: 0, codexSwitchOffered: () => ({ may: offered, why: offered ? null : WHY }) });
        hosts.push(host);
        expect(host.start(record, join(dir, 'ws'))).toEqual({ ok: true });
        await vi.waitFor(() => expect(events).not.toBeNull());
        const now = (): DriverEvents => events!;
        now().onStderr?.('2 | key = "synthetic-key-in-the-line');
        now().onProtocolError?.(problem);
        await vi.waitFor(() => expect(host.probe(record.id)?.failure).toBeTruthy());
        now().onExit?.(1, null);
        return { ...host.probe(record.id)!.failure!, kept: host.recentStderrFor(record.id) };
    };
    const DAMAGED = `Codex app-server startup failed (RPC code -32603: failed to read configuration layers: Error parsing project config file ${FILE}: TOML parse error at line 2, column 11 | 2 | key = "synthetic-key-in-the-line)`;

    it('a start refused for a damaged entry that may go off has the button; one that may not, or another reason, has today’s sentence', async () => {
        const card = await failed(true, DAMAGED);
        expect(card.kept, 'the line Codex quoted').toEqual([]);
        expect(startFixOf(card.start!)).toMatchObject({ fix: 'switch-off' });
        expect(card.start!.words).toBe(`Codex did not start: ${FILE} is not valid TOML at line 2, column 11.`);
        expect(JSON.stringify(card)).not.toContain('synthetic-key');
        const none = await failed(false, DAMAGED);
        expect(none.kept, 'CONTROL').toHaveLength(1);
        expect(none.start).toBeUndefined(); expect(JSON.stringify(none)).toContain('is not valid TOML at line 2, column 11.');
        expect(none).toMatchObject({ atStart: true, note: WHY });
        const other = await failed(false, 'Codex app-server startup failed (RPC code -32603: invalid configuration: invalid transport in `mcp_servers.keep`)');
        expect(other.start).toBeUndefined(); expect(other.note).toBeUndefined();
    });

    const TURN = 'The turn did not finish. The last tool call has no result.';
    const page = (failure: NonNullable<LiveSession['failure']>) => {
        const session: LiveSession = { running: false, turnState: 'failed', startedAt: 1, pendingApproval: null, failure, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null };
        act(() => root.render(<AgentView agent={{ id: 'a1', name: 'atlas', provider: 'codex', fidelity: 'declared', cwd: '/w' }} session={session} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={0} cost={null} onNavigate={() => {}} onSelect={() => {}} />));
        return q('[data-stream-error]')!.textContent;
    };

    it('the card of a start that failed says why there is no button, and nothing of a turn; one that failed in a turn says that', () => {
        const reason = `Codex did not start: ${FILE} is not valid TOML at line 2, column 11.`;
        expect(page({ reason, fixes: ['Restart'], atStart: true, note: WHY })).toBe(`${reason}${WHY}`);
        expect(page({ reason, fixes: ['Restart'], atStart: true })).toBe(reason);
        expect(page({ reason: 'The connection closed.', fixes: ['Restart'] }), 'CONTROL').toBe(`The connection closed.${TURN}`);
    });

    it('the chat says it too, under the same sentence; with nothing to say it has the sentence alone', () => {
        const reason = `Codex did not start: ${FILE} is not valid TOML at line 2, column 11.`;
        const chat = (failure: NonNullable<LiveSession['failure']>) => {
            const detail: ChatDetail = { agent: { id: 'a1', name: 'atlas', provider: 'codex', fidelity: 'declared' }, session: { running: false, turnState: 'failed', startedAt: 1, pendingApproval: null, failure, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null }, rows: [] };
            const thread: ChatThread = { agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: chatContext(detail), messages: chatMessages(detail) };
            act(() => root.render(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} />));
            return [q('[data-chat-error]')?.textContent, q('[data-chat-error] [data-failure-note]')?.textContent ?? null];
        };
        expect(chat({ reason, fixes: ['Restart'], atStart: true, note: WHY })).toEqual([`${reason}${WHY}`, WHY]);
        expect(chat({ reason, fixes: ['Restart'], atStart: true })).toEqual([reason, null]);
    });

    it('a run that came up and then failed did not fail at its start', async () => {
        vi.stubEnv('CODEX_HOME', dir); vi.stubEnv('GENIE2_CODEX_BINARY', process.execPath); mkdirSync(join(dir, 'ws'), { recursive: true });
        let events: DriverEvents | null = null, up = () => {};
        const ready = new Promise<void>((yes) => { up = yes; });
        const driverFor: DriverFor = () => ({ events: own }) => { events = own; return { start: () => {}, prompt: () => {}, kill: () => {}, cliSessionId: null, ready }; };
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'atlas' });
        const host = new SessionHost({ userData: dir, driverFor, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, stopGraceMs: 0 });
        hosts.push(host);
        host.start(record, join(dir, 'ws'));
        await vi.waitFor(() => expect(events).not.toBeNull());
        up(); await vi.waitFor(() => expect(host.probe(record.id)?.starting).toBe(false));
        (events as unknown as DriverEvents).onProtocolError?.('The connection closed.');
        await vi.waitFor(() => expect(host.probe(record.id)?.failure).toBeTruthy());
        expect(host.probe(record.id)!.failure!.atStart).toBeUndefined();
    });

    it('is wired in the running Genie', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8'), app = readFileSync('src/renderer/App.tsx', 'utf8');
        for (const part of ['phoneRegistryNow?.noteMcpLeftOut(id, left)', 'codexOff.offered(place)', 'codexOff.whyNot(place)', 'codexOff.switchOff(place, agreed)', 'codexOff.putBack(record.workspaceId, at, id)', 'codexOff.rows(record.workspaceId, at)', "join(home, 'codex-switched-off', 'entries.json')"]) expect(host).toContain(part);
        for (const part of ['entriesOff={switchedOffIds(chatDetail?.agent.codexNotUsed)}', 'codexNotUsed: detail?.agent.codexNotUsed ?? [],', 'resolvedBridge.agents.switchOffCodexEntry(id, agreed)']) expect(app).toContain(part);
        expect(readFileSync('src/renderer/Shell.tsx', 'utf8')).toContain('onPutBackEntry={scoped || readOnly ? undefined : onPutBackEntry}');
        expect(app).toContain('onPutBackEntry: (id: string) => putBackEntry(agentId, id),');
    });
});
