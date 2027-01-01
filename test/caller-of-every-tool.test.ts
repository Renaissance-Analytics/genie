import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cueOfAction } from '../src/core/sound-cues.js';
import { actionOfToolSignal } from '../src/main/activity-log-host.js';
import { startHostMcp, type HostMcp, type HostMcpPorts } from '../src/main/host-mcp.js';
import type { Caller } from '../src/main/mcp-tools.js';

/**
 * GENIE'S OWN SERVER, ASKED AS A CLIENT ASKS IT: every tool needs a caller Genie knows, whatever it is asked to do; the end of a turn
 * in a Take Over window is a reply, not a finish; and the endpoint an earlier Genie kept is renewed once.
 */
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
const ATLAS: Caller = { agentId: 'agent_aaaa' as Caller['agentId'], agentName: 'atlas', workspaceId: 'ws', workspacePath: '/w' };
const WINDOW = 'takeover_7';
type Signal = Parameters<HostMcpPorts['signal']>[0];
interface At { url: string; token: string }

let dir: string;
let mcp: HostMcp | null = null;
let touched: string[];
let signals: Signal[];
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-every-tool-')); touched = []; signals = []; });
afterEach(async () => { await mcp?.stop(); mcp = null; await rm(dir, { recursive: true, force: true }); });

/** Everything a tool could reach: any part of it, called, is written down. */
function recorded<T>(name: string): T {
    const at = (path: string): unknown => new Proxy(() => undefined, {
        get: (_target, key) => (key === 'then' || typeof key === 'symbol' ? undefined : at(`${path}.${key}`)),
        apply: () => { touched.push(path); return undefined; },
    });
    return at(name) as T;
}
const ports = (over: Partial<HostMcpPorts> = {}): HostMcpPorts => ({
    stores: recorded<HostMcpPorts['stores']>('stores'),
    settings: { snapshot: () => ({}), snapshotFor: () => ({}), get: () => undefined } as unknown as HostMcpPorts['settings'],
    records: () => [],
    registry: { workspace: () => null, workspaceSlugs: () => new Map(), defaultAgentOf: () => null, setNames: () => {} } as unknown as HostMcpPorts['registry'],
    probe: recorded<HostMcpPorts['probe']>('probe'),
    lastRowAt: () => null,
    reportPlan: () => { touched.push('reportPlan'); return true; },
    window: { connected: () => true, call: async (call) => { touched.push(`window ${call.name}`); return { text: 'the window ran it', isError: false }; } },
    openFileLater: (call) => { touched.push(`later ${call.name}`); },
    signal: (signal) => { signals.push(signal); },
    takeOverCaller: (id) => (id === WINDOW ? ATLAS : null),
    endpointFile: join(dir, 'mcp-endpoint.json'),
    osaDir: join(dir, 'osa'),
    log: () => {},
    ...over,
});
const started = async (over: Partial<HostMcpPorts> = {}): Promise<At> => {
    mcp = startHostMcp(ports(over));
    await mcp.ready();
    const endpoint = mcp.endpoint();
    if (endpoint === null) throw new Error('it does not serve');
    touched.length = 0;
    return endpoint;
};
interface Answer { status: number; result?: { isError?: boolean; content?: Array<{ text?: string }>; tools?: Array<{ name: string; inputSchema: JsonObject }> }; error?: { message?: string } }
const ask = async (at: At, method: string, params: JsonObject, headers: Record<string, string> = {}): Promise<Answer> => {
    const res = await fetch(at.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${at.token}`, ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }) });
    const text = await res.text();
    return { status: res.status, ...(res.status === 200 ? JSON.parse(text) as Omit<Answer, 'status'> : {}) };
};
const call = (at: At, name: string, args: JsonObject, headers: Record<string, string> = {}) => ask(at, 'tools/call', { name, arguments: args }, headers);
const said = (answer: Answer): string => answer.result?.content?.map((c) => c.text ?? '').join('') ?? answer.error?.message ?? '';

/** A value for each argument a tool must have, of its own kind. */
const filled = (schema: JsonObject): JsonObject => {
    const properties = (schema['properties'] ?? {}) as Record<string, { type?: string; enum?: string[] }>;
    const needed = (schema['required'] ?? []) as string[];
    return Object.fromEntries(needed.filter((name) => name !== 'terminalId').map((name) => {
        const p = properties[name] ?? {};
        return [name, p.enum?.[0] ?? (p.type === 'array' ? [] : p.type === 'object' ? {} : p.type === 'number' || p.type === 'integer' ? 1 : p.type === 'boolean' ? true : 'x')];
    })) as JsonObject;
};
const NOBODY = /could not tell who is calling|is not one Genie knows|does not know this session/;

describe('every tool needs a caller Genie knows', () => {
    const every: Partial<HostMcpPorts> = {
        processes: recorded<NonNullable<HostMcpPorts['processes']>>('processes'), flows: recorded<NonNullable<HostMcpPorts['flows']>>('flows'),
        mail: recorded<NonNullable<HostMcpPorts['mail']>>('mail'), playwright: recorded<NonNullable<HostMcpPorts['playwright']>>('playwright'),
        councils: recorded<NonNullable<HostMcpPorts['councils']>>('councils'), compliance: recorded<NonNullable<HostMcpPorts['compliance']>>('compliance'), deploy: recorded<NonNullable<HostMcpPorts['deploy']>>('deploy'),
        hosting: recorded<NonNullable<HostMcpPorts['hosting']>>('hosting'), terminals: recorded<NonNullable<HostMcpPorts['terminals']>>('terminals'),
        issueWatch: recorded<NonNullable<HostMcpPorts['issueWatch']>>('issueWatch'), createAgent: recorded<NonNullable<HostMcpPorts['createAgent']>>('createAgent'),
        agentMcp: recorded<NonNullable<HostMcpPorts['agentMcp']>>('agentMcp'),
    };

    it.each([[true], [false]])('with a window open (%s), each answers only a caller Genie knows', async (connected) => {
        const at = await started({ ...every, window: { ...ports().window, connected: () => connected } });
        const tools = (await ask(at, 'tools/list', {})).result?.tools ?? [];
        expect(tools.length).toBeGreaterThan(15);
        const wrong: string[] = [];
        let asked = 0;
        for (const tool of tools) {
            const actions = ((tool.inputSchema['properties'] ?? {}) as Record<string, { enum?: string[] }>)['action']?.enum ?? [null];
            for (const action of actions) for (const id of [null, 'genie', `takeover_${'0'.repeat(32)}`]) {
                const args = { ...filled(tool.inputSchema), ...(action === null ? {} : { action }), ...(id === null ? {} : { terminalId: id }) } as JsonObject;
                const answer = await call(at, tool.name, args);
                asked += 1;
                if (answer.result?.isError !== true || !NOBODY.test(said(answer))) wrong.push(`${tool.name} ${action ?? ''} (${id ?? 'no id'}): ${said(answer).slice(0, 120)}`);
            }
        }
        expect(wrong).toEqual([]);
        expect(asked).toBeGreaterThan(100);
        expect(touched).toEqual([]);
        expect(signals).toEqual([]);
    }, 60_000);

    it('CONTROL: for an agent Genie knows a tool is run, and what it reaches is written down', async () => {
        const at = await started(every);
        expect((await call(at, 'openFileForUser', { path: 'a.ts', terminalId: WINDOW })).result?.isError ?? false).toBe(false);
        expect(touched).toEqual(['window openFileForUser']);
    });

    it('CONTROL: without the key nothing is answered at all', async () => {
        const { url } = await started(every);
        expect((await ask({ url, token: 'a'.repeat(43) }, 'tools/list', {})).status).toBe(401);
    });
});

describe('the end of a turn in a Take Over window', () => {
    const finishes: string[] = [];
    const attention = { imDone: async (input: { agentId: string }) => { finishes.push(input.agentId); return { ok: true, handoff: { saved: false, reason: 'none given' }, checklist: [] }; } };
    const stores = { inbox: recorded('inbox'), attention, knowledge: recorded('knowledge'), approvals: recorded('approvals') } as unknown as HostMcpPorts['stores'];
    const HOOK = { 'mcp-param-terminalid': WINDOW, 'mcp-param-genie-turn-end': '1' };
    beforeEach(() => { finishes.length = 0; });

    it('is one reply of that agent’s, and no finish: no handoff, no note of a finish, nothing of its plan', async () => {
        const at = await started({ stores });
        const answer = await call(at, 'imDone', {}, HOOK);
        expect(answer.result?.isError ?? false).toBe(false);
        expect(signals).toEqual([{ kind: 'action', agentId: ATLAS.agentId, action: 'replied', context: 'In its Take Over window' }]);
        expect(finishes).toEqual([]);
        expect(touched).toEqual([]);
    });

    it('an imDone the agent calls itself is a finish as before, with a handoff or without', async () => {
        const at = await started({ stores });
        await call(at, 'imDone', { terminalId: WINDOW });
        await call(at, 'imDone', { terminalId: WINDOW, handoff: 'done with it' });
        await call(at, 'imDone', { handoff: 'done with it' }, HOOK);
        expect(finishes).toEqual([ATLAS.agentId, ATLAS.agentId, ATLAS.agentId]);
        expect(signals.flatMap((s) => (s.kind === 'action' ? [s.action] : []))).toEqual(['done', 'done', 'done']);
    });

    it('from a window Genie does not know it is nothing', async () => {
        const at = await started({ stores });
        expect(said(await call(at, 'imDone', {}, { ...HOOK, 'mcp-param-terminalid': 'takeover_8' }))).toMatch(NOBODY);
        expect(signals).toEqual([]);
        expect(finishes).toEqual([]);
    });

    it('Activity calls it a reply, and does not show the agent’s earlier answer as this one', async () => {
        const at = await started({ stores });
        await call(at, 'imDone', {}, HOOK);
        const action = actionOfToolSignal(signals[0]);
        expect(action && cueOfAction(action, [{ id: ATLAS.agentId, name: 'atlas', workspaceId: 'ws', reply: 'an earlier answer' }], 1, 'cue_1'))
            .toMatchObject({ kind: 'replied', who: 'atlas', detail: 'Replied', context: 'In its Take Over window' });
    });
});

describe('the endpoint an earlier Genie kept', () => {
    const file = () => join(dir, 'mcp-endpoint.json');
    const kept = async () => JSON.parse(await readFile(file(), 'utf8')) as Record<string, unknown>;
    const stop = async () => { await mcp?.stop(); mcp = null; };
    const EARLIER = 'a'.repeat(43);
    /** What 2.0.0-beta.69.1 makes of the file: its own rule. */
    const readBy691 = async (): Promise<{ port: number; token: string } | null> => {
        const v = await kept() as { port?: unknown; token?: unknown };
        return typeof v.port === 'number' && typeof v.token === 'string' && v.token.length >= 32 ? { port: v.port, token: v.token } : null;
    };

    it('keeps its port and gets a new key, once', async () => {
        const first = await started();
        const port = Number(new URL(first.url).port);
        await stop();
        await writeFile(file(), JSON.stringify({ port, token: EARLIER }));

        const renewed = await started();
        expect(renewed.url).toBe(first.url);
        expect(renewed.token).not.toBe(EARLIER);
        await stop();
        expect(await kept()).toEqual({ port, key: renewed.token });

        expect(await started()).toEqual(renewed);
        await stop();
        expect(await kept()).toEqual({ port, key: renewed.token });
    });

    it('only the key of now is answered', async () => {
        await writeFile(file(), JSON.stringify({ port: 0, token: EARLIER }));
        const { url } = await started();
        expect((await ask({ url, token: EARLIER }, 'tools/list', {})).status).toBe(401);
    });

    it('back to that Genie and forward again: it finds none, takes its own, and the next start renews that one too', async () => {
        const now = await started();
        await stop();
        expect(await readBy691(), 'it reads none here').toBeNull();
        // With nothing it can read it opens a new port with a key of its own, and keeps both.
        const port = Number(new URL(now.url).port);
        await writeFile(file(), JSON.stringify({ port, token: EARLIER }));
        const again = await started();
        expect(again.url).toBe(now.url);
        expect([EARLIER, now.token]).not.toContain(again.token);
        await stop();
        expect(await kept()).toEqual({ port, key: again.token });
    });
});
