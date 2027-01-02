import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { terminalName } from '../src/core/terminal-names.js';
import type { AgentRecord } from '../src/core/identity.js';
import { buildHostApi, type HostApiDeps } from '../src/main/host-api.js';
import { capabilityOf, OWNERS_ACT, type CallContext } from '../src/core/remote-protocol.js';
import type { GenieSnapshot, UpdateState } from '../src/renderer/bridge.js';
import type { FeatureData } from '../src/renderer/features.js';

/**
 * THE HOST API (§6.8) — what a remote connection may perform on THIS Genie, as one `invoke` over the
 * 22 bridge methods and one event stream, built from the same parts the IPC handlers use (the
 * registry, the session host, the terminal host, the feature IPC, the updater). main.ts wires the
 * real parts; here they are fakes, so every branch is a table: an unknown agent is a refusal, a
 * host-only method throws with where to do it, a terminal opens in the workspace's folder WITH its
 * service env, and events fan out on named channels.
 */

const record = { id: 'agent_a', workspaceId: 'tynn', provider: 'claude', name: 'atlas' } as unknown as AgentRecord;

function fakes() {
    const calls: string[] = [];
    const listeners = { snapshot: new Set<(s: GenieSnapshot) => void>(), agent: new Set<(id: string) => void>(), record: new Set<(id: string) => void>(), data: new Set<(id: string, d: string) => void>(), exit: new Set<(id: string, c: number) => void>(), features: new Set<(d: FeatureData) => void>(), updates: new Set<(s: UpdateState) => void>() };
    const deps: HostApiDeps = {
        snapshot: () => ({ agents: [], workspaces: [{ id: 'tynn', path: '/w/tynn', agentsKnown: true }], deckItems: [], signals: {} }) as never,
        subscribeSnapshot: (cb) => { listeners.snapshot.add(cb); return () => listeners.snapshot.delete(cb); },
        subscribeAgentRecords: (cb) => { listeners.record.add(cb); return () => listeners.record.delete(cb); },
        find: (id) => (id === 'agent_a' ? record : null),
        detailFor: (id) => (id === 'agent_a' ? { agent: { id }, rows: [] } : null) as never,
        cwdFor: () => '/w/tynn',
        host: {
            start: (r, cwd) => { calls.push(`start:${r.id}:${cwd}`); return { ok: true }; },
            stop: (id) => { calls.push(`stop:${id}`); return true; },
            cancel: (id, intent) => { calls.push(`cancel:${id}:${intent ?? '-'}`); return { ok: true }; },
            resumeLimit: (provider) => { calls.push(`resume-limit:${provider}`); },
            prompt: (id, text) => { calls.push(`prompt:${id}:${text}`); return true; },
            answerApproval: (id, opt, note, request) => { calls.push(`approve:${id}:${opt}${note ? `:${note}` : ''}${request ? ` for ${request}` : ''}`); return { ok: true as const }; },
            subscribe: (cb) => { listeners.agent.add(cb); return () => listeners.agent.delete(cb); },
        },
        registerAgent: async (workspaceId, input) => { calls.push(`register:${workspaceId}:${input.name}:${input.provider}`); return { ok: true, id: 'agent_new', name: input.name }; },
        terminals: {
            open: (o) => { calls.push(`term-open:${o.workspaceId}:${o.cwd}:${o.cols ?? '-'}:${o.env?.DB_PORT ?? '-'}`); return { id: 'term_1', pid: 7, shell: 'sh', scrollback: '' }; },
            write: (id, d) => { calls.push(`term-write:${id}:${d}`); return true; },
            resize: (id, c, r) => { calls.push(`term-resize:${id}:${c}x${r}`); return true; },
            close: (id) => { calls.push(`term-close:${id}`); return true; },
            list: () => [{ id: 'term_1', pid: 7, shell: 'sh', workspaceId: 'tynn' }, { id: 'term_2', pid: 8, shell: 'sh', workspaceId: 'fancy' }] as never,
            attach: (id) => (id === 'term_1' ? { id: 'term_1', pid: 7, shell: 'sh', workspaceId: 'tynn', scrollback: 'replay' } : null),
            onData: (cb) => { listeners.data.add(cb); return () => listeners.data.delete(cb); },
            onExit: (cb) => { listeners.exit.add(cb); return () => listeners.exit.delete(cb); },
        },
        uploads: { sendFile: async (to, text, name, bytes) => { calls.push(`upload:${to}:${name}:${bytes.byteLength}`); return { ok: true, messageId: 'msg_u' }; } },
        serviceEnvFor: (ws) => (ws === 'tynn' ? { DB_PORT: '54301' } : {}),
        workspaceOps: {
            confirmAdd: async (path) => { calls.push(`ws-add:${path}`); return { ok: true }; },
            create: async (name, parent) => { calls.push(`ws-create:${name}:${parent}`); return { ok: true }; },
            confirmAddFromGit: async (url, parent) => { calls.push(`ws-add-git:${url}:${parent}`); return { ok: true }; },
            confirmAddFromTynn: async (parent, projectId) => { calls.push(`ws-add-tynn:${parent}:${projectId}`); return { ok: true }; },
            hibernate: async (id) => { calls.push(`ws-hibernate:${id}`); return { ok: true }; },
            setDefaultAgent: async (id, agentId) => { calls.push(`ws-default:${id}:${agentId}`); return { ok: true }; },
            setMcpServer: async (id, name, on) => { calls.push(`ws-mcp:${id}:${String(name)}:${String(on)}`); return { ok: true }; },
            wake: async (id) => { calls.push(`ws-wake:${id}`); return { ok: true }; },
            remove: async (id) => { calls.push(`ws-remove:${id}`); return { ok: true }; },
            listRepos: async (id) => { calls.push(`ws-repos:${id}`); return { ok: true, repos: [] }; },
            addRepo: async (id, input) => { calls.push(`ws-repo-add:${id}:${input.name}`); return { ok: true, slug: input.name }; },
            removeRepo: async (id, slug) => { calls.push(`ws-repo-remove:${id}:${slug}`); return { ok: true }; },
            settings: async (id) => ({ ok: true, values: {}, overridden: [] }),
            setSetting: async (id, key, value) => { calls.push(`ws-setting:${id}:${key}=${String(value)}`); return { ok: true }; },
            resetSetting: async (id, key) => { calls.push(`ws-setting-reset:${id}:${key}`); return { ok: true }; },
            setGoverns: async (id, children) => { calls.push(`ws-governs:${id}:${children.join('+')}`); return { ok: true, governs: [...children] }; },
        },
        agentOps: {
            restart: async (id, kind) => { calls.push(`agent-restart:${id}:${kind}`); return { ok: true, kind }; },
            repairClaudeConfig: async (id, agreed) => { calls.push(`agent-repair:${id}:${String(agreed)}`); return { ok: true, done: true, put: null }; },
            switchOffCodexEntry: async (id, agreed) => { calls.push(`agent-switch-off:${id}:${String(agreed)}`); return { ok: true, done: true, off: [] }; },
            putBackCodexEntry: async (id, entry) => { calls.push(`agent-put-back:${id}:${entry}`); return { ok: true, words: '' }; },
            previewDelete: async () => ({ ok: true, plan: { outcome: 'unmount', removes: [], keeps: [], external: [] } }),
            delete: async (id, outcome) => { calls.push(`agent-delete:${id}:${outcome}`); return { ok: true, plan: { outcome, removes: [], keeps: [], external: [] } }; },
            switchDriver: async (id, to) => { calls.push(`agent-switch:${id}:${to}`); return { ok: true, from: 'claude', to }; },
            setBudget: async (id, usd) => { calls.push(`agent-budget:${id}:${usd}`); return { ok: true, decision: { kind: 'proceed', remainingUsd: null } }; },
            setMode: async (id, mode) => { calls.push(`agent-mode:${id}:${mode}`); return { ok: true }; },
            setAccessScope: async (id, scope) => { calls.push(`agent-scope:${id}:${scope}`); return { ok: true }; },
            setAccessAgents: async (id, ids) => { calls.push(`agent-chosen:${id}:${ids === null ? 'off' : ids.join(',')}`); return { ok: true }; },
            models: async (id, refresh) => { calls.push(`agent-models:${id}:${refresh}`); return { ok: true }; },
            renewTynnKey: async (id, revokeUnused) => { calls.push(`agent-renew-tynn-key:${id}:${String(revokeUnused)}`); return { ok: true, made: true }; },
            settleTynnSync: async (...asked) => { calls.push(`agent-sync:${JSON.stringify(asked)}`); return { ok: true }; },
            setAutoApprove: async (id, on) => { calls.push(`agent-auto:${id}:${on}`); return { ok: true }; },
            setManageTabs: async (id, on) => { calls.push(`agent-tabs:${id}:${on}`); return { ok: true }; },
            setDrivePages: async (id, on) => { calls.push(`agent-pages:${id}:${on}`); return { ok: true }; },
            setAppWakeCap: async (id, cap) => { calls.push(`agent-app-wake-cap:${id}:${String(cap)}`); return { ok: true }; },
            setMcpServer: async (id, name, on) => { calls.push(`agent-mcp:${id}:${String(name)}:${String(on)}`); return { ok: true }; },
            setAppMcp: async (id, change) => { calls.push(`agent-app-mcp:${id}:${JSON.stringify(change)}`); return { ok: true }; },
            appMcp: async (id) => { calls.push(`agent-app-mcp-look:${id}`); return { trusted: true, servers: [], found: [], silent: [] }; },
            setSkill: async (id, name, on) => { calls.push(`agent-skill:${id}:${String(name)}:${String(on)}`); return { ok: true }; },
            setIssueWatch: async (id, setting) => { calls.push(`agent-issue-watch:${id}:${JSON.stringify(setting)}`); return { ok: true }; },
            setPermissions: async (id, permissions) => { calls.push(`agent-permissions:${id}:${permissions}`); return { ok: true }; },
            setModel: async (id, model) => { calls.push(`agent-model:${id}:${model}`); return { ok: true }; },
            diagnose: async () => ({ ok: true, diagnosis: { state: 'healthy', fault: false, cause: null, repair: null } }),
        },
        features: {
            snapshot: async () => ({ knowledge: { hits: null } }) as never,
            act: async (action) => { calls.push(`act:${action.kind}`); return { knowledge: { hits: [] } } as never; },
            onChange: (cb) => { listeners.features.add(cb); return () => listeners.features.delete(cb); },
        },
        updates: {
            state: () => ({ phase: 'idle', version: null, percent: null, error: null, checkedAt: null }),
            check: async () => ({ phase: 'none', version: null, percent: null, error: null, checkedAt: 1 }),
            download: async () => true,
            install: async () => ({ report: 'stopped 1 process' }),
            onChange: (cb) => { listeners.updates.add(cb); return () => listeners.updates.delete(cb); },
        },
    };
    return { deps, calls, listeners };
}

describe('invoke', () => {
    it('reads answer from the parts; agent writes go to the session host with the agent’s folder; an unknown agent is a refusal, not a throw', async () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        expect(await api.invoke('snapshot', [])).toMatchObject({ workspaces: [{ id: 'tynn' }] });
        expect(await api.invoke('agentDetail', ['agent_a'])).toEqual({ agent: { id: 'agent_a' }, rows: [] });
        expect(await api.invoke('agentDetail', ['nope'])).toBeNull();
        expect(await api.invoke('openAgent', ['agent_a'])).toEqual({ ok: true });
        expect(await api.invoke('openAgent', ['nope'])).toEqual({ ok: false, reason: 'unknown agent' });
        expect(await api.invoke('stopAgent', ['agent_a'])).toEqual({ ok: true });
        expect(await api.invoke('prompt', ['agent_a', 'hi'])).toEqual({ ok: true });
        expect(await api.invoke('answerApproval', ['agent_a', 'allow'])).toEqual({ ok: true });
        // An approval's note crosses the wire too (beta.33 item 16): a remote window's rejection reaches the agent.
        expect(await api.invoke('answerApproval', ['agent_a', 'deny', 'not that file'])).toEqual({ ok: true });
        // And the request it was shown for (Tynn #1332).
        expect(await api.invoke('answerApproval', ['agent_a', 'allow', '', 'req_1'])).toEqual({ ok: true });
        expect(await api.invoke('addAgent', ['tynn', { name: 'scout', purpose: 'Triage', provider: 'codex' }], OWNERS_ACT)).toEqual({ ok: true, id: 'agent_new' });
        // Opening starts nothing any more (q_04ce323c): no `start:` before the stop.
        expect(f.calls).toEqual(['stop:agent_a', 'prompt:agent_a:hi', 'approve:agent_a:allow', 'approve:agent_a:deny:not that file', 'approve:agent_a:allow for req_1', 'register:tynn:scout:codex']);
        expect(api.workspaceOfAgent('agent_a')).toBe('tynn');
        expect(api.workspaceOfAgent('nope')).toBeNull();
    });

    it('cancelTurn is `Stop this turn`: it reaches host.cancel ONCE and never host.stop; stopAgent still stops (control); an unknown agent is refused', async () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        expect(await api.invoke('cancelTurn', ['agent_a'])).toEqual({ ok: true });
        // No intent is a Stop (Tynn #672 part 3).
        expect(f.calls).toEqual(['cancel:agent_a:stop']);
        expect(await api.invoke('stopAgent', ['agent_a'])).toEqual({ ok: true });
        expect(f.calls).toEqual(['cancel:agent_a:stop', 'stop:agent_a']);
        expect(await api.invoke('cancelTurn', ['nope'])).toEqual({ ok: false, reason: 'unknown agent' });
        expect(f.calls).toHaveLength(2);
    });

    it('cancelTurn carries a remote window\'s intent: interrupt as an interrupt, anything else as a Stop (Tynn #672 part 3)', async () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        expect(await api.invoke('cancelTurn', ['agent_a', 'interrupt'])).toEqual({ ok: true });
        expect(await api.invoke('cancelTurn', ['agent_a', 'stop'])).toEqual({ ok: true });
        expect(await api.invoke('cancelTurn', ['agent_a', 'anything'])).toEqual({ ok: true });
        expect(f.calls).toEqual(['cancel:agent_a:interrupt', 'cancel:agent_a:stop', 'cancel:agent_a:stop']);
    });

    it('stopToolCall is `Stop this call` (Tynn #855): it reaches host.stopToolCall with the call, never cancel or stop; refusals are said', async () => {
        const f = fakes();
        const stops: string[] = [];
        const api = buildHostApi({ ...f.deps, host: { ...f.deps.host, stopToolCall: async (id, call) => { stops.push(`${id}:${call}`); return { ok: true, ended: 2 }; } } });
        expect(await api.invoke('stopToolCall', ['agent_a', 't1'])).toEqual({ ok: true, ended: 2 });
        expect(stops).toEqual(['agent_a:t1']);
        expect(f.calls).toEqual([]);
        expect(await api.invoke('stopToolCall', ['nope', 't1'])).toEqual({ ok: false, reason: 'unknown agent' });
        expect(await api.invoke('stopToolCall', ['agent_a'])).toEqual({ ok: false, reason: 'Stop this call names the call' });
        expect(stops).toHaveLength(1);
        // A host with no stopToolCall refuses in words, and never falls back to stopping the turn.
        expect(await buildHostApi(f.deps).invoke('stopToolCall', ['agent_a', 't1'])).toMatchObject({ ok: false, reason: expect.stringMatching(/Stop the turn instead/) });
        expect(f.calls).toEqual([]);
    });

    it('resumeLimit is `Resume now` (Tynn #794): it opens the AGENT’S PROVIDER login, once; an unknown agent is refused', async () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        expect(await api.invoke('resumeLimit', ['agent_a'])).toEqual({ ok: true });
        expect(f.calls).toEqual(['resume-limit:claude']);
        expect(await api.invoke('resumeLimit', ['nope'])).toEqual({ ok: false, reason: 'unknown agent' });
        expect(f.calls).toHaveLength(1);
    });

    it('agent operations pass through with their arguments narrowed', async () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        expect(await api.invoke('agents.restart', ['agent_a', 'fresh'])).toEqual({ ok: true, kind: 'fresh' });
        expect(await api.invoke('agents.delete', ['agent_a', 'delete', ['tynn']], OWNERS_ACT)).toMatchObject({ ok: true, plan: { outcome: 'delete' } });
        expect(await api.invoke('agents.switchDriver', ['agent_a', 'codex'])).toMatchObject({ ok: true, to: 'codex' });
        expect(await api.invoke('agents.setBudget', ['agent_a', null])).toMatchObject({ ok: true });
        expect(await api.invoke('agents.diagnose', ['agent_a'])).toMatchObject({ ok: true, diagnosis: { state: 'healthy' } });
        expect(f.calls).toEqual(['agent-restart:agent_a:fresh', 'agent-delete:agent_a:delete', 'agent-switch:agent_a:codex', 'agent-budget:agent_a:null']);
    });

    it('a delete by somebody who may not use the owner’s Tynn leaves the agent there; the question before it says the same (Tynn #1832)', async () => {
        const f = fakes(), heard: unknown[] = [];
        const plan = { outcome: 'delete' as const, removes: [], keeps: [], external: [] };
        const api = buildHostApi({ ...f.deps, agentOps: {
            ...f.deps.agentOps,
            previewDelete: async (_id, _outcome, _also, leave) => { heard.push(['asks', leave]); return { ok: true, plan }; },
            delete: async (_id, _outcome, _also, _handoff, leave) => { heard.push(['deletes', leave]); return { ok: true, plan }; },
        } });
        const as = (isOwner: boolean, workspaceId: string | null) => ({ connectionId: 'c', origin: 'relay', profile: 'desktop', isOwner, workspaceId, readonly: false, label: 'x' }) as const;
        for (const [who, leave] of [[as(true, null), false], [as(false, null), true], [as(false, 'tynn'), true]] as const) {
            heard.length = 0;
            await api.invoke('agents.previewDelete', ['agent_a', 'delete', []], who);
            await api.invoke('agents.delete', ['agent_a', 'delete', [], false], who);
            expect(heard).toEqual([['asks', leave], ['deletes', leave]]);
        }
    });

    it('the list for bringing in agents: who may not use the owner’s Tynn is not told of those elsewhere (Tynn #1832)', async () => {
        const f = fakes(), heard: unknown[] = [];
        const api = buildHostApi({ ...f.deps, workspaceOps: { ...f.deps.workspaceOps, importedAgents: async (...a: unknown[]) => { heard.push(a); return { ok: true, agents: [] }; } } });
        const as = (isOwner: boolean, workspaceId: string | null) => ({ connectionId: 'c', origin: 'relay', profile: 'desktop', isOwner, workspaceId, readonly: false, label: 'x' }) as const;
        for (const who of [as(true, null), as(false, null), as(false, 'tynn')]) await api.invoke('workspaces.importedAgents', ['tynn'], who);
        expect(heard).toEqual([['tynn', false], ['tynn', true], ['tynn', true]]);
        const wired = readFileSync(join(__dirname, '..', 'src', 'main', 'workspace-lifecycle-api.ts'), 'utf8');
        expect(wired).toContain('readImportedAgents(adoptionPorts, id, { hereOnly })');
        expect(wired).toContain('adoptAgent(adoptionPorts, id, name, accepted, archiveStays)');
    });

    it('an agent made or mounted by who may not use the owner’s Tynn leaves what its owner archives there (Tynn #1832)', async () => {
        const f = fakes(), heard: unknown[] = [];
        const hears = (what: string) => async (...a: unknown[]) => { heard.push([what, a.at(-1) === true]); return { ok: true as const, id: 'agent_new', name: 'scout' }; };
        const api = buildHostApi({ ...f.deps, registerAgent: hears('made'), workspaceOps: { ...f.deps.workspaceOps, adoptAgent: hears('mounted') } });
        const as = (isOwner: boolean, workspaceId: string | null) => ({ connectionId: 'c', origin: 'relay', profile: 'desktop', isOwner, workspaceId, readonly: false, label: 'x' }) as const;
        for (const who of [as(true, null), as(false, null), as(false, 'tynn')]) {
            await api.invoke('addAgent', ['tynn', { name: 'scout', purpose: 'Triage', provider: 'codex' }], who);
            await api.invoke('workspaces.adoptAgent', ['tynn', 'scout'], who);
            await api.invoke('workspaces.adoptAgent', ['tynn', 'scout', { autoApprove: true }], who);
        }
        expect(heard).toEqual([false, true, true].flatMap((stays) => [['made', stays], ['mounted', stays], ['mounted', stays]]));
        const wired = readFileSync(join(__dirname, '..', 'src', 'main', 'host-alone-api.ts'), 'utf8');
        expect(wired).toContain('createAgent(agentCreate, workspaceId, input, archiveStays)');
    });

    it('agents.settleTynnSync takes a known setting, whose value, and what was shown, and nothing else (Tynn #1005)', async () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        for (const bad of [[], ['mine'], ['mine', 'model'], ['theirs', 'model', 'opus'], ['mine', 'threadId', 'opus'], ['tynn', 'model', 7], ['tynn', ['model'], 'opus'], ['allow'], ['allow', null, ''], ['keep', null, 7]]) {
            expect(await api.invoke('agents.settleTynnSync', ['agent_a', ...bad])).toMatchObject({ ok: false });
        }
        expect(f.calls).toEqual([]);
        await api.invoke('agents.settleTynnSync', ['agent_a', 'tynn', 'model', 'opus']);
        await api.invoke('agents.settleTynnSync', ['agent_a', 'anew']);
        // The word on somebody else's change, by the line it was said on (Tynn #1277).
        await api.invoke('agents.settleTynnSync', ['agent_a', 'keep', null, 'token-1']);
        expect(f.calls).toEqual(['agent-sync:["agent_a","tynn","model","opus"]', 'agent-sync:["agent_a","anew",null,""]', 'agent-sync:["agent_a","keep",null,"token-1"]']);
    });

    it('agents.renewTynnKey revokes an unused key only for an explicit true (Tynn #1289)', async () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        for (const more of [[], ['yes'], [1], [{}], [false], [true]]) await api.invoke('agents.renewTynnKey', ['agent_a', ...more]);
        expect(f.calls).toEqual([...Array(5).fill('agent-renew-tynn-key:agent_a:false'), 'agent-renew-tynn-key:agent_a:true']);
    });

    it('agents.toolOutput (Tynn story #386): a tool row’s whole output, on demand, from the host; a read; its arguments narrowed', async () => {
        const f = fakes();
        const asked: string[] = [];
        const toolOutput = async (agentId: string, toolCallId: string) => { asked.push(`${agentId}:${toolCallId}`); return { ok: true as const, text: 'whole', bytes: 5, cut: false }; };
        const api = buildHostApi({ ...f.deps, agentOps: { ...f.deps.agentOps, toolOutput } } as typeof f.deps);
        expect(await api.invoke('agents.toolOutput' as never, ['agent_a', 'call_1'])).toEqual({ ok: true, text: 'whole', bytes: 5, cut: false });
        expect(asked).toEqual(['agent_a:call_1']);
        expect(await api.invoke('agents.toolOutput' as never, ['agent_a', 7])).toMatchObject({ ok: false });
        expect(asked).toHaveLength(1);
        expect(capabilityOf('agents.toolOutput' as never)).toBe('read');
    });

    it('agents.gone (Tynn #1718): whether an agent was deleted for good, by the list that was read whole; a read, agent-scoped', async () => {
        const f = fakes();
        const api = buildHostApi({ ...f.deps, agentGone: (id: string) => id === 'agent_deleted' } as typeof f.deps);
        expect(await api.invoke('agents.gone' as never, ['agent_deleted'])).toEqual({ ok: true, gone: true });
        expect(await api.invoke('agents.gone' as never, ['agent_a'])).toEqual({ ok: true, gone: false });
        expect(await api.invoke('agents.gone' as never, [7])).toMatchObject({ ok: false });
        // A host that cannot tell says so: nothing is thrown away on that.
        expect(await buildHostApi(f.deps).invoke('agents.gone' as never, ['agent_deleted'])).toMatchObject({ ok: false });
        expect(capabilityOf('agents.gone' as never)).toBe('read');
    });

    it('agents.attachment (Tynn #642): one image a thread kept, on demand, from the host; a read, agent-scoped; its arguments narrowed', async () => {
        const f = fakes();
        const asked: string[] = [];
        const attachment = async (agentId: string, id: string) => { asked.push(`${agentId}:${id}`); return { ok: true as const, mimeType: 'image/png', data: 'iVBORw0K', bytes: 6 }; };
        const api = buildHostApi({ ...f.deps, agentOps: { ...f.deps.agentOps, attachment } } as typeof f.deps);
        expect(await api.invoke('agents.attachment' as never, ['agent_a', 'abc'])).toEqual({ ok: true, mimeType: 'image/png', data: 'iVBORw0K', bytes: 6 });
        expect(asked).toEqual(['agent_a:abc']);
        expect(await api.invoke('agents.attachment' as never, ['agent_a', 7])).toMatchObject({ ok: false });
        expect(await api.invoke('agents.attachment' as never, ['agent_a', ''])).toMatchObject({ ok: false });
        expect(asked).toHaveLength(1);
        expect(capabilityOf('agents.attachment' as never)).toBe('read');
    });

    it('agents.olderMessages (Tynn #1252): a page of messages from before the ledger, from the host; its arguments narrowed', async () => {
        const f = fakes();
        const asked: unknown[] = [];
        const olderMessages = async (agentId: string, ask: unknown) => { asked.push([agentId, ask]); return { ok: true as const, rows: [], before: 12 }; };
        const api = buildHostApi({ ...f.deps, agentOps: { ...f.deps.agentOps, olderMessages } } as typeof f.deps);
        expect(await api.invoke('agents.olderMessages' as never, ['agent_a', { before: 900, from: 3, scanBytes: 1e12 }])).toEqual({ ok: true, rows: [], before: 12 });
        expect(await api.invoke('agents.olderMessages' as never, ['agent_a', { before: null }])).toMatchObject({ ok: true });
        expect(asked).toEqual([['agent_a', { before: 900, from: 3 }], ['agent_a', { before: null }]]);
        for (const bad of [[7, { before: 1 }], ['agent_a'], ['agent_a', 900], ['agent_a', {}], ['agent_a', { before: '' }], ['agent_a', { before: {} }], ['agent_a', { before: -1 }], ['agent_a', { before: 9, from: 'x' }]]) {
            expect(await api.invoke('agents.olderMessages' as never, bad as never), JSON.stringify(bad)).toMatchObject({ ok: false });
        }
        expect(asked).toHaveLength(2);
    });

    it('host-only methods throw with where to do them — the RemoteHost refuses them earlier; this is the backstop', async () => {
        const api = buildHostApi(fakes().deps);
        await expect(api.invoke('features.setBrowserBounds', [{}])).rejects.toThrow(/host/);
        await expect(api.invoke('workspaces.tynnProjects', [])).rejects.toThrow(/host/);
    });

    // Tynn #529 part A: Take over from another machine starts the TUI here with NO window here; the person's own machine
    // opens the window. Without the Take Over host wired in, it still says where to do it.
    it('takeOver starts the TUI through the Take Over host, with no window on this host, and answers its terminal; closing it ends only what it started', async () => {
        const f = fakes();
        const asked: string[] = [];
        const ended: string[] = [];
        Object.assign(f.deps, { takeOver: { start: (agentId: string) => { asked.push(agentId); return { ok: true, terminalId: 'term_9', started: true }; }, ended: (terminalId: string) => { ended.push(terminalId); } } });
        const api = buildHostApi(f.deps) as ReturnType<typeof buildHostApi> & { takeOverEnded?: (terminalId: string) => void };
        expect(await api.invoke('takeOver', ['agent_a'])).toEqual({ ok: true, terminalId: 'term_9', started: true });
        expect(asked).toEqual(['agent_a']);
        api.takeOverEnded?.('term_9');
        expect(ended).toEqual(['term_9']);
        // CONTROL: no Take Over host wired in — the old backstop's words.
        await expect(buildHostApi(fakes().deps).invoke('takeOver', ['agent_a'])).rejects.toThrow(/window/);
    });

    it('the default agent reaches the registry with the agent; an empty choice is none (null)', async () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        await api.invoke('workspaces.setDefaultAgent', ['tynn', 'a1']);
        await api.invoke('workspaces.setDefaultAgent', ['tynn', '']);
        expect(f.calls).toEqual(['ws-default:tynn:a1', 'ws-default:tynn:null']);
    });

    describe('the list of terminals (Tynn #1855)', () => {
        const at = (id: string, cwd?: string, more = {}) => ({ id, workspaceId: 'tynn', pid: 1, shell: 'sh', ...(cwd === undefined ? {} : { cwd, cwdAt: 3 }), ...more });
        const all = [at('in', '/w/tynn/api', { number: 2 }), at('out', '/private/letters'), at('home', homedir()), at('none'), at('new', undefined, { number: 3, spec: { cwd: '/w/tynn/web' } }), { ...at('other', '/w/fancy'), workspaceId: 'fancy' }];
        const ask = async (isOwner: boolean, more: Partial<CallContext> = {}) => {
            const f = fakes(), api = buildHostApi({ ...f.deps, terminals: { ...f.deps.terminals, list: () => all } });
            return api.invoke('terminals.list', ['tynn'], { connectionId: 'c', origin: 'relay', profile: 'desktop', isOwner, workspaceId: null, readonly: false, label: 'a window', ...more });
        };
        const said = (id: string, folder?: string, number = 1, more = {}) => ({ id, pid: 1, shell: 'sh', number, ...(folder === undefined ? {} : { folder }), ...more });
        const short = [said('in', 'tynn/api', 2), said('out', 'letters'), said('home', '~'), said('none'), said('new', 'tynn/web', 3, { started: true })];

        it('says every window the same folder and number, and the person whose Genie it is the whole path too, wherever they are', async () => {
            const paths: Record<string, string> = { in: '/w/tynn/api', out: '/private/letters', home: homedir(), new: '/w/tynn/web' };
            const whole = short.map((t) => (paths[t.id] === undefined ? t : { ...t, path: paths[t.id] }));
            expect(await ask(true, { origin: 'local-window' })).toStrictEqual(whole); expect(await ask(true)).toStrictEqual(whole);
        });

        it('the folder a terminal was started in, where its shell has reported none', async () => {
            const two = [at('inside', undefined, { spec: { cwd: '/w/tynn/web' } }), at('outside', undefined, { number: 2, spec: { cwd: '/private/letters' } })], f = fakes();
            const api = buildHostApi({ ...f.deps, terminals: { ...f.deps.terminals, list: () => two } });
            const list = (isOwner: boolean) => api.invoke('terminals.list', ['tynn'], { connectionId: 'c', origin: 'relay', profile: 'desktop', isOwner, workspaceId: 'tynn', readonly: false, label: 'a window' });
            expect(await list(false)).toStrictEqual([said('inside', 'tynn/web', 1, { started: true }), said('outside', undefined, 2)]);
            expect(await list(true)).toStrictEqual([said('inside', 'tynn/web', 1, { path: '/w/tynn/web', started: true }), said('outside', 'letters', 2, { path: '/private/letters', started: true })]);
        });

        it('two terminals in one folder are in the same one for every window, whether their shells report it or not', async () => {
            const two = [at('told', '/w/tynn', { spec: { cwd: '/w/tynn' } }), at('quiet', undefined, { number: 2, spec: { cwd: '/w/tynn' } })], f = fakes();
            const api = buildHostApi({ ...f.deps, terminals: { ...f.deps.terminals, list: () => two } });
            for (const isOwner of [true, false]) {
                const list = await api.invoke('terminals.list', ['tynn'], { connectionId: 'c', origin: 'relay', profile: 'desktop', isOwner, workspaceId: 'tynn', readonly: false, label: 'a window' }) as { id: string; pid: number; shell: string; folder?: string; number?: number }[];
                expect(list.map((t) => terminalName(t, t).name), String(isOwner)).toEqual(['tynn · sh', 'tynn · sh 2']);
            }
        });

        it('says anybody else the folder from the workspace on, and only the name of one outside it', async () => {
            expect(await ask(false, { workspaceId: 'tynn' })).toStrictEqual(short);
            const f = fakes(); // A call nobody vouched for is anybody else's.
            expect(await buildHostApi({ ...f.deps, terminals: { ...f.deps.terminals, list: () => all } }).invoke('terminals.list', ['tynn'])).toStrictEqual(short);
        });
    });

    it('From Tynn’s confirm carries the CHOSEN project with the parent folder', async () => {
        const f = fakes();
        expect(await buildHostApi(f.deps).invoke('workspaces.confirmAddFromTynn', ['/w', '42'])).toEqual({ ok: true });
        expect(f.calls).toEqual(['ws-add-tynn:/w:42']);
    });

    it('a terminal opens in the WORKSPACE’s folder with its service env; an unknown workspace is refused; list is per workspace', async () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        expect(await api.invoke('terminals.open', ['tynn', { cols: 80, rows: 24 }])).toEqual({ id: 'term_1', pid: 7, shell: 'sh', scrollback: '' });
        expect(f.calls).toEqual(['term-open:tynn:/w/tynn:80:54301']);
        await expect(api.invoke('terminals.open', ['nope', { cols: 80, rows: 24 }])).rejects.toThrow('no workspace nope');
        expect(await api.invoke('terminals.write', ['term_1', 'ls\n'])).toBe(true);
        expect(await api.invoke('terminals.resize', ['term_1', 100, 30])).toBe(true);
        expect(await api.invoke('terminals.close', ['term_1'])).toBe(true);
        expect(await api.invoke('terminals.list', ['tynn'])).toEqual([{ id: 'term_1', pid: 7, shell: 'sh', number: 1 }]);
        // JOIN (§6.5): the scrollback so far; another workspace's id, or an unknown one, is null — never another terminal.
        expect(await api.invoke('terminals.attach', ['tynn', 'term_1'])).toEqual({ id: 'term_1', pid: 7, shell: 'sh', scrollback: 'replay' });
        expect(await api.invoke('terminals.attach', ['fancy', 'term_1'])).toBeNull();
        expect(await api.invoke('terminals.attach', ['tynn', 'term_9'])).toBeNull();
    });

    it('features and updates pass through; without an updater the update methods answer the local bridge’s nulls', async () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        const context: CallContext = { connectionId: 'snapshot-reader', origin: 'device', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'snapshot reader' };
        expect(await api.invoke('features.snapshot', [], context)).toEqual({ knowledge: { hits: null } });
        expect(await api.invoke('features.act', [{ kind: 'knowledge.search', query: 'x' }])).toEqual({ knowledge: { hits: [] } });
        // A phone's upload (§6.8): base64 on the wire, bytes to the sender.
        expect(await api.invoke('inbox.sendFile', ['kai', 'hi', 'a.txt', Buffer.from('xyz').toString('base64')])).toEqual({ ok: true, messageId: 'msg_u' });
        expect(f.calls).toContain('upload:kai:a.txt:3');
        expect(await api.invoke('updates.state', [])).toMatchObject({ phase: 'idle' });
        expect(await api.invoke('updates.check', [])).toMatchObject({ phase: 'none' });
        expect(await api.invoke('updates.download', [])).toBe(true);
        expect(await api.invoke('updates.install', [])).toEqual({ report: 'stopped 1 process' });
        const none = buildHostApi({ ...f.deps, updates: null });
        expect(await none.invoke('updates.state', [])).toBeNull();
        expect(await none.invoke('updates.download', [])).toBe(false);
        expect(await none.invoke('updates.install', [])).toBeNull();
    });
});

describe('events', () => {
    it('fan out on named channels — snapshot, agent:<id> with its detail, terminal-data, terminal-exit, features, updates — and unsubscribe as one', () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        const got: Array<[string, unknown]> = [];
        const off = api.onEvent((channel, payload) => got.push([channel, payload]));
        for (const l of f.listeners.snapshot) l({ agents: [] } as never);
        for (const l of f.listeners.agent) l('agent_a');
        for (const l of f.listeners.data) l('term_1', 'hi');
        for (const l of f.listeners.exit) l('term_1', 0);
        for (const l of f.listeners.features) l({ knowledge: {} } as never);
        for (const l of f.listeners.updates) l({ phase: 'none' } as never);
        expect(got).toEqual([
            ['snapshot', { agents: [] }],
            ['local-snapshot', { agents: [] }],
            ['agent:agent_a', { agent: { id: 'agent_a' }, rows: [] }],
            ['terminal-data', { id: 'term_1', data: 'hi' }],
            ['terminal-exit', { id: 'term_1', exitCode: 0 }],
            ['features', { knowledge: {} }],
            // This machine's own windows hear that it changed, and re-read (P4 family 11).
            ['local-features', { revision: 1 }],
            ['updates', { phase: 'none' }],
            ['local-updates', { phase: 'none' }],
        ]);
        off();
        for (const l of f.listeners.snapshot) l({ agents: [] } as never);
        expect(got).toHaveLength(9);
        expect(f.listeners.snapshot.size).toBe(0);
    });

    it('a SETTING saved on an agent (its record, not its session) pushes agent:<id> too — the remote Agent view reads its model from that detail', () => {
        const f = fakes();
        const api = buildHostApi(f.deps);
        const got: Array<[string, unknown]> = [];
        const off = api.onEvent((channel, payload) => got.push([channel, payload]));
        for (const l of f.listeners.record) l('agent_a');
        // COUNTED: exactly one push, on the agent's own channel, carrying its detail.
        expect(got).toEqual([['agent:agent_a', { agent: { id: 'agent_a' }, rows: [] }]]);
        off();
        expect(f.listeners.record.size).toBe(0);
    });
});

/*
 * THE PHONE'S CALLS (2026-10-30): a workspace's files read and uploaded through the SAME confined files host the panel
 * uses, a prompt that carries files reaching the session host's `promptWith` (the chat's own attach path), and an agent
 * nobody wants never built.
 */
describe('the phone’s files, attachments and wanted agents', () => {
    /** A JPEG's signature, padded to `n` bytes: an image by its bytes (core/prompt-content.ts imageTypeOf). */
    const jpeg = (n: number) => { const b = new Uint8Array(n); b.set([0xff, 0xd8, 0xff].slice(0, n)); return b; };
    const withFiles = () => {
        const f = fakes();
        const seen: string[] = [];
        f.deps.files = {
            children: async (ws, dir) => { seen.push(`children:${ws}:${dir}`); return [{ id: 'README.md', label: 'README.md', type: 'file' }] as never; },
            open: async (ws, path) => { seen.push(`open:${ws}:${path}`); return { ok: true, path, text: '# hi', sha: 's' }; },
            readBytes: async (ws, path) => { seen.push(`media:${ws}:${path}`); return { ok: true, path, base64: 'AA==', sha: 's' }; },
            upload: async (ws, dir, name, bytes) => { seen.push(`upload:${ws}:${dir}:${name}:${bytes.byteLength}`); return { ok: true, path: dir ? `${dir}/${name}` : name }; },
        };
        f.deps.host.promptWith = (id, text, attachments, by) => { seen.push(`promptWith:${id}:${text}:${attachments.map((a) => `${a.name}/${a.type}/${a.bytes.byteLength}`).join(',')}:${by}`); return { ok: true }; };
        return { f, seen, api: buildHostApi(f.deps) };
    };

    it('files.children / open / readMedia / upload reach the files host with their arguments', async () => {
        const { seen, api } = withFiles();
        expect(await api.invoke('files.children', ['tynn', 'docs'])).toEqual([{ id: 'README.md', label: 'README.md', type: 'file' }]);
        expect(await api.invoke('files.open', ['tynn', 'README.md'])).toMatchObject({ ok: true, text: '# hi' });
        expect(await api.invoke('files.readMedia', ['tynn', 'a.png'])).toMatchObject({ ok: true, base64: 'AA==' });
        expect(await api.invoke('files.upload', ['tynn', 'docs', { name: 'p.jpg', bytes: new Uint8Array(7) }])).toEqual({ ok: true, path: 'docs/p.jpg' });
        expect(seen).toEqual(['children:tynn:docs', 'open:tynn:README.md', 'media:tynn:a.png', 'upload:tynn:docs:p.jpg:7']);
    });

    it('an upload that is not a name with bytes is refused, never written', async () => {
        const { seen, api } = withFiles();
        expect(await api.invoke('files.upload', ['tynn', '', { name: 'p.jpg', bytes: 'not bytes' }])).toMatchObject({ ok: false });
        expect(await api.invoke('files.upload', ['tynn', '', null])).toMatchObject({ ok: false });
        expect(seen).toEqual([]);
    });

    it('a prompt with files goes to promptWith — by YOU — and may carry no text; without files it goes there too, so a refusal can say why', async () => {
        const { f, seen, api } = withFiles();
        expect(await api.invoke('prompt', ['agent_a', 'what is this?', [{ name: 'IMG_1.jpg', type: 'image/jpeg', bytes: jpeg(12) }]])).toEqual({ ok: true });
        expect(await api.invoke('prompt', ['agent_a', '', [{ name: 'IMG_2.jpg', type: 'image/jpeg', bytes: jpeg(3) }]])).toEqual({ ok: true });
        expect(await api.invoke('prompt', ['agent_a', 'hi'])).toEqual({ ok: true });
        expect(seen).toEqual(['promptWith:agent_a:what is this?:IMG_1.jpg/image/jpeg/12:you', 'promptWith:agent_a::IMG_2.jpg/image/jpeg/3:you', 'promptWith:agent_a:hi::you']);
        expect(f.calls).not.toContain('prompt:agent_a:hi');
    });

    it('the phone’s TEXT-ONLY message refused (a slash command the agent does not offer) comes back with its reason (Tynn #440)', async () => {
        const { f, api } = withFiles();
        f.deps.host.promptWith = () => ({ ok: false, reason: '/frobnicate was not sent: this agent does not offer it.' });
        expect(await api.invoke('prompt', ['agent_a', '/frobnicate'])).toEqual({ ok: false, reason: '/frobnicate was not sent: this agent does not offer it.' });
    });

    it('control: a host with no promptWith still takes the plain prompt', async () => {
        const f = fakes();
        expect(await buildHostApi(f.deps).invoke('prompt', ['agent_a', 'hi'])).toEqual({ ok: true });
        expect(f.calls).toContain('prompt:agent_a:hi');
    });

    it('promptWith’s refusal (a file the provider cannot take) comes back with its reason', async () => {
        const { f, api } = withFiles();
        f.deps.host.promptWith = () => ({ ok: false, reason: 'shot.jpg: this agent’s provider cannot take an image' });
        expect(await api.invoke('prompt', ['agent_a', 'x', [{ name: 'shot.jpg', type: 'image/jpeg', bytes: jpeg(4) }]])).toEqual({ ok: false, reason: 'shot.jpg: this agent’s provider cannot take an image' });
    });

    it('a file that is not an image or text is saved by the host first (Tynn #829); no save here, or a refused save, starts and sends nothing', async () => {
        const docx = { name: 'Letterhead.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]) };
        const { f, seen, api } = withFiles();
        const started: string[] = [];
        f.deps.startForWork = async (r) => { started.push(r.id); return { ok: true, started: true }; };

        // No save on this host: refused, naming the file.
        const none = await api.invoke('prompt', ['agent_a', 'use this', [docx]]) as { ok: boolean; reason?: string };
        expect(none.ok).toBe(false);
        expect(none.reason).toMatch(/Letterhead\.docx.*cannot save/);

        // A refused save: its reason, and nothing started or sent.
        f.deps.saveUploads = async () => ({ ok: false, reason: 'Letterhead.docx was not sent: this workspace is not trusted' });
        const api2 = buildHostApi(f.deps);
        expect(await api2.invoke('prompt', ['agent_a', 'use this', [docx]])).toEqual({ ok: false, reason: 'Letterhead.docx was not sent: this workspace is not trusted' });
        expect(started).toEqual([]);
        expect(seen.filter((s) => s.startsWith('promptWith'))).toEqual([]);

        // CONTROL: a save that works sends the saved file (no bytes), after the start.
        f.deps.saveUploads = async (_r, files) => ({ ok: true, files: files.map((a) => ({ ...a, bytes: new Uint8Array(0), saved: { path: `.ai/_dirty/uploads/2026-11-17/${a.name}`, type: a.type, size: a.bytes.byteLength } })) });
        const api3 = buildHostApi(f.deps);
        expect(await api3.invoke('prompt', ['agent_a', 'use this', [docx]])).toEqual({ ok: true });
        expect(started).toEqual(['agent_a']);
        expect(seen.filter((s) => s.startsWith('promptWith'))).toEqual(['promptWith:agent_a:use this:Letterhead.docx/application/vnd.openxmlformats-officedocument.wordprocessingml.document/0:you']);
    });

    it('ONCE FOR EACH ID (Tynn #1718): sent again after a lost answer, while the first is still at work or after it, its file is saved once', async () => {
        const docx = { name: 'Letterhead.docx', type: 'application/octet-stream', bytes: new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]) }, ID = '5f0c1a52-made-up-1718';
        const { f, seen } = withFiles();
        let saves = 0, refuse = false;
        f.deps.saveUploads = async (_r, files) => {
            saves += 1;
            await new Promise((r) => setTimeout(r, 5));
            return refuse ? { ok: false, reason: 'no room' } : { ok: true, files: files.map((a) => ({ ...a, bytes: new Uint8Array(0), saved: { path: `uploads/${saves}-${a.name}`, type: a.type, size: 6 } })) };
        };
        const api = buildHostApi(f.deps), send = (id: string) => api.invoke('prompt', ['agent_a', 'use this', [docx], id]);
        expect(await Promise.all([send(ID), send(ID)])).toEqual([{ ok: true }, { ok: true }]);
        expect(await send(ID)).toEqual({ ok: true });
        expect(saves).toBe(1);
        expect(seen.filter((s) => s.startsWith('promptWith'))).toHaveLength(1);
        // CONTROL: another message is another one, and one that was refused is tried again.
        refuse = true;
        expect(await send(`${ID}-2`)).toEqual({ ok: false, reason: 'no room' });
        refuse = false;
        expect(await send(`${ID}-2`)).toEqual({ ok: true });
        expect(saves).toBe(3);
    });

    it('an agent no listener wants is never built: detailFor is not called for it', async () => {
        const f = fakes();
        let built = 0;
        const detailFor = f.deps.detailFor;
        f.deps.detailFor = (id) => { built += 1; return detailFor(id); };
        const scheduled: Array<() => void> = [];
        f.deps.schedule = (_ms, fn) => { scheduled.push(fn); return () => {}; };
        const api = buildHostApi(f.deps);
        const heard: string[] = [];
        const off = api.onEvent((channel) => heard.push(channel), { wantsAgent: (id) => id === 'agent_a' });
        for (const l of f.listeners.agent) { l('agent_b'); }
        for (const fn of scheduled.splice(0)) fn();
        expect(built).toBe(0);
        expect(heard).toEqual([]);
        for (const l of f.listeners.agent) { l('agent_a'); }
        for (const fn of scheduled.splice(0)) fn();
        expect(built).toBe(1);
        expect(heard).toEqual(['agent:agent_a']);
        off();
    });
});

/**
 * A PHONE THAT OPENS A CHAT GETS ITS HISTORY (Tynn #862; the owner, 2026-11-18: an agent's messages "didn't appear until I
 * sent a message"). The phone's `agent.watch` reads the agent's detail, and that first read is what asks the engine for
 * the ledger (session-engine-client `ledgerFor`): the answer is `rowsPending`, no rows. Only AFTER the answer does the
 * host record the phone as watching. A ledger the engine already held lands in that gap, while nobody wants the agent:
 * it was not even built, and nothing sent it again until the next change — the person's own send.
 *
 * The cure: when a watch is recorded, the host API pushes that agent's detail as it is now. Whatever changed before the
 * watch arrives, and nothing is sent for an agent nobody asked for. Driven here exactly as genie-host's RemoteHost drives
 * its host API (remote-host.ts `#listen`: `wantsAgent`, and `onAgentsWanted` on an agent's first watch); no window relays
 * anything since Tynn #898 step 2d-4b2.
 */
describe('a phone that opens a chat gets its history (Tynn #862)', () => {
    function rig() {
        const f = fakes();
        const scheduled: Array<() => void> = [];
        f.deps.schedule = (_ms, fn) => { scheduled.push(fn); return () => {}; };
        let ledger: unknown[] = [];
        f.deps.detailFor = (id) => (id === 'agent_a' ? { agent: { id }, rows: ledger, rowsPending: ledger.length === 0 } : null) as never;
        const api = buildHostApi(f.deps);
        const sent: Array<{ channel: string; payload: unknown }> = [];
        const watched = new Set<string>();
        const agentsWanted = new Set<(agentIds: readonly string[]) => void>();
        const off = api.onEvent((channel, payload) => { if (channel.startsWith('agent:')) sent.push({ channel, payload }); }, {
            wantsAgent: (agentId) => watched.has(agentId),
            onAgentsWanted: (listener) => { agentsWanted.add(listener); return () => { agentsWanted.delete(listener); }; },
        });
        const run = () => { for (const fn of scheduled.splice(0)) fn(); };
        const changed = (id: string) => { for (const l of f.listeners.agent) l(id); run(); };
        // A phone's watch, as RemoteHost records it: only an agent's FIRST watch tells the host API.
        const watch = (id: string) => { const first = !watched.has(id); watched.add(id); if (first) for (const l of [...agentsWanted]) l([id]); run(); };
        const unwatch = (id: string) => { watched.delete(id); run(); };
        return { sent, changed, watch, unwatch, off, setLedger: (rows: unknown[]) => { ledger = rows; } };
    }

    it('the ledger that landed before the phone’s watch was recorded is sent the moment it is', () => {
        const r = rig();
        // The phone's watch read the detail (pending); the ledger lands before the watch is recorded.
        r.setLedger([{ id: 'r1' }, { id: 'r2' }]);
        r.changed('agent_a');
        expect(r.sent).toEqual([]);
        // The watch is recorded: the agent's detail, as it is NOW, crosses — with its rows.
        r.watch('agent_a');
        expect(r.sent).toEqual([{ channel: 'agent:agent_a', payload: { agent: { id: 'agent_a' }, rows: [{ id: 'r1' }, { id: 'r2' }], rowsPending: false } }]);
        r.off();
    });

    it('only an agent’s first watch pushes it: a second watch of it sends nothing; one dropped and watched again is sent again', () => {
        const r = rig();
        r.setLedger([{ id: 'r1' }]);
        r.watch('agent_a');
        expect(r.sent.map((s) => s.channel)).toEqual(['agent:agent_a']);
        r.watch('agent_a');
        expect(r.sent.map((s) => s.channel)).toEqual(['agent:agent_a']);
        r.unwatch('agent_a');
        r.watch('agent_a');
        expect(r.sent.map((s) => s.channel)).toEqual(['agent:agent_a', 'agent:agent_a']);
        r.off();
    });

    it('an agent nobody wants is still never built or sent; once wanted, it is pushed as it is, and its later changes flow as before', () => {
        const r = rig();
        r.watch('agent_b');
        r.changed('agent_a');
        expect(r.sent.filter((s) => s.channel === 'agent:agent_a')).toEqual([]);
        r.watch('agent_a');
        r.setLedger([{ id: 'r1' }]);
        r.changed('agent_a');
        expect(r.sent.filter((s) => s.channel === 'agent:agent_a')).toHaveLength(2);
        r.off();
    });
});
