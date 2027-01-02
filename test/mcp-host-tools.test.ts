import { ToolDefinition, type JsonObject, type McpToolResult } from '@particle-academy/prism-mcp';
import { describe, expect, it } from 'vitest';
import { HOST_NATIVE_TOOLS, hostRegistrations, windowClosedRefusal, type ForwardedToolCall } from '../src/main/mcp-host-tools.js';
import { NO_PAGES_HERE, notAvailableHere } from '../src/core/host-runtime.js';
import type { Caller, Registration } from '../src/main/mcp-tools.js';
import { windowToolRunner } from '../src/main/window-tools.js';
import type { AgentId } from '../src/core/identity.js';

/**
 * GENIE'S MCP SERVER IN GENIE-HOST: WHICH TOOLS RUN THERE, AND WHAT THE REST DO WITH NO WINDOW (the host split, P3.1:
 * plan §11d).
 *
 * The tools whose world is the host's stores and sessions run in the host — an agent keeps them with the window closed.
 * Every other tool (sites, services, processes, terminals, pages, plugins…) still needs the window this phase, so the
 * host FORWARDS the call to it, with the caller the host resolved. With no window the agent is told so at once, in words
 * — never a hang — and a window that closes mid-call answers the same way. openFileForUser is kept for the next window.
 */

const def = (name: string) => new ToolDefinition(name, `${name} tool`, { type: 'object', properties: {} } as JsonObject, name);
const local = (name: string, ran: string[]): Registration => ({ definition: def(name), handler: async () => { ran.push(name); return { text: `${name} ran here`, isError: false }; } });
const CALLER: Caller = { agentId: 'agent_aaaa' as AgentId, agentName: 'atlas', workspaceId: 'ws', workspacePath: '/w' };
const ctx = (headers: Record<string, string> = { 'genie-session': 'session-1' }) => ({ server: 'genie', tool: 'x', headers });

function rig(window: { connected: boolean; answer?: (c: ForwardedToolCall) => Promise<McpToolResult> }) {
    const ran: string[] = [];
    const forwarded: ForwardedToolCall[] = [];
    const queuedOpens: unknown[] = [];
    const all = ['agentinbox', 'ForceTheQuestion', 'sites', 'services', 'checkIssues', 'pages', 'workspaceTabs', 'openFileForUser', 'spreadsheet.createWorkbook'].map((n) => local(n, ran));
    const regs = hostRegistrations(all, {
        resolveCaller: (id) => (id === 'session-1' ? CALLER : null),
        window: {
            connected: () => window.connected,
            call: async (c) => { forwarded.push(c); if (!window.answer) throw new Error('The window closed before it answered.'); return window.answer(c); },
        },
        openFileLater: (c) => { queuedOpens.push(c); },
    });
    const byName = (n: string) => regs.find((r) => r.definition.name === n)!;
    return { regs, byName, ran, forwarded, queuedOpens };
}

describe('the host keeps its own tools; the rest are the window\'s', () => {
    it('the host-native list is the stores-and-sessions tools', () => {
        // processes joined in P3.3c (the book, its scheduler and the supervisor are the host's), flows in P3.3d, manageTerminals in P3.3e,
        // sites and services with Tynn #444 (P5a moved the sites, the supervisor and the engines into the host), createAgent
        // with Tynn #1015 (the host's approval queue and registry), checkIssues with Tynn #934 task #1474 (IssueWatch is the host's).
        expect([...HOST_NATIVE_TOOLS].sort()).toEqual(['ForceTheQuestion', 'agentMcp', 'agentinbox', 'checkIssues', 'compliance', 'computerLoad', 'council', 'createAgent', 'deploy', 'flows', 'imDone', 'knowledge', 'lists', 'manageTerminals', 'mail', 'pin', 'plan', 'playwright', 'processes', 'services', 'sites', 'thumbsUp'].sort());
    });

    it('checkIssues runs in the host, window or not, and is never forwarded (Tynn #934 task #1474)', async () => {
        for (const connected of [false, true]) {
            const r = rig({ connected, answer: async (c) => ({ text: `window ran ${c.name}`, isError: false }) });
            expect(await r.byName('checkIssues').handler({ refresh: true } as JsonObject, ctx())).toEqual({ text: 'checkIssues ran here', isError: false });
            expect(r.ran).toEqual(['checkIssues']);
            expect(r.forwarded).toEqual([]);
        }
    });

    it('a host-native tool runs in the host, window or not', async () => {
        const r = rig({ connected: false });
        expect(await r.byName('agentinbox').handler({}, ctx())).toEqual({ text: 'agentinbox ran here', isError: false });
        expect(r.forwarded).toEqual([]);
    });

    it('every tool keeps its definition (same name, schema, title): the agent\'s tool list does not change shape', () => {
        const r = rig({ connected: true });
        expect(r.regs.map((x) => x.definition.name)).toEqual(['agentinbox', 'ForceTheQuestion', 'sites', 'services', 'checkIssues', 'pages', 'workspaceTabs', 'openFileForUser', 'spreadsheet.createWorkbook']);
    });
});

describe('a window tool', () => {
    it('with a window: forwarded with its arguments, headers and the caller the host resolved, and the window\'s answer is the answer', async () => {
        const r = rig({ connected: true, answer: async (c) => ({ text: `window ran ${c.name}`, isError: false }) });
        const result = await r.byName('pages').handler({ action: 'list' } as JsonObject, ctx());
        expect(result).toEqual({ text: 'window ran pages', isError: false });
        // With its id in the host while forwarded: an approval the window's tool asks is tied to this very call (genie#1360).
        expect(r.forwarded).toEqual([{ name: 'pages', args: { action: 'list' }, headers: { 'genie-session': 'session-1' }, caller: CALLER, callId: expect.stringMatching(/^fwd-/) }]);
        expect(r.ran).toEqual([]); // not run in the host
    });

    it('with NO window: refused AT ONCE, in words, as an error the agent reads — and nothing is forwarded', async () => {
        const r = rig({ connected: false });
        const result = await r.byName('workspaceTabs').handler({}, ctx());
        expect(result).toEqual({ text: windowClosedRefusal('workspaceTabs'), isError: true });
        expect(result.text).toMatch(/Genie's window, which is closed/);
        expect(r.forwarded).toEqual([]);
    });

    it('a window that closes mid-call answers in words too (never a hang), saying it may or may not have been done', async () => {
        const r = rig({ connected: true }); // connected, but its call rejects as the window goes
        const result = await r.byName('spreadsheet.createWorkbook').handler({}, ctx());
        expect(result.isError).toBe(true);
        expect(result.text).toMatch(/closed before it answered/);
        expect(result.text).toMatch(/check/);
    });
});

describe('openFileForUser with no window', () => {
    it('is KEPT for the next window, and the agent is told it opens then', async () => {
        const r = rig({ connected: false });
        const result = await r.byName('openFileForUser').handler({ path: 'src/a.ts', line: 3 } as JsonObject, ctx());
        expect(result.isError).toBe(false);
        expect(result.text).toMatch(/opens when Genie is next opened/);
        expect(r.queuedOpens).toEqual([{ name: 'openFileForUser', args: { path: 'src/a.ts', line: 3 }, headers: { 'genie-session': 'session-1' }, caller: CALLER }]);
    });

    it.each([[true], [false]])('from nobody Genie knows, with a window open (%s), it is refused: not kept, not forwarded', async (connected) => {
        const r = rig({ connected, answer: async () => ({ text: 'opened', isError: false }) });
        const nobody: Array<Record<string, string>> = [{}, { 'genie-session': 'session-gone' }];
        for (const headers of nobody) {
            const result = await r.byName('openFileForUser').handler({ path: 'src/a.ts' } as JsonObject, ctx(headers));
            expect(result.isError).toBe(true);
            expect(result.text).toMatch(/could not tell who is calling|does not know this session/);
        }
        expect(r.queuedOpens).toEqual([]);
        expect(r.forwarded).toEqual([]);
    });

    it('with a window it is forwarded like any window tool (CONTROL for the queue above)', async () => {
        const r = rig({ connected: true, answer: async () => ({ text: 'opened', isError: false }) });
        expect(await r.byName('openFileForUser').handler({ path: 'src/a.ts' } as JsonObject, ctx())).toEqual({ text: 'opened', isError: false });
        expect(r.queuedOpens).toEqual([]);
    });
});

/**
 * WINDOW TOOLS ON A HOST THAT CAN HAVE NO WINDOW (P10.1d). genie-host on plain Node has no Electron: no Genie window to
 * forward a tool to, no Genie browser for `pages`. hostCapabilities() decides it, and every tool that needs one answers
 * "not available on this host" in the one wording — never "open Genie", which on such a host cannot help. Nothing is
 * forwarded, run or kept for later. The host's own tools are unchanged.
 */
describe('window tools on a host with no window and no browser', () => {
    // Every tool genie-host forwards to a window whole: the window's tools (workspaceTabs, openFileForUser),
    // pages, and a plugin's tool. `sites open` and `services exec` are pinned below. createAgent is the host's own since
    // Tynn #1015 (test/create-agent-every-agent-1015.test.ts), checkIssues since Tynn #934 task #1474.
    const WINDOW_TOOLS = ['workspaceTabs', 'openFileForUser', 'ai.genie.spreadsheet.createWorkbook'];
    const rigHere = (connected: boolean, capabilities?: { window: boolean; browser: boolean }) => {
        const ran: string[] = [];
        const forwarded: ForwardedToolCall[] = [];
        const kept: unknown[] = [];
        const regs = hostRegistrations(['agentinbox', 'checkIssues', 'pages', 'sites', 'services', ...WINDOW_TOOLS].map((n) => local(n, ran)), {
            resolveCaller: (id) => (id === 'session-1' ? CALLER : null),
            window: { connected: () => connected, call: async (c) => { forwarded.push(c); return { text: `window ran ${c.name}`, isError: false }; } },
            openFileLater: (c) => { kept.push(c); },
            ...(capabilities ? { capabilities } : {}),
        });
        return { byName: (n: string) => regs.find((r) => r.definition.name === n)!, ran, forwarded, kept };
    };
    const NONE = { window: false, browser: false };

    it.each([[false], [true]])('connected %s: pages says the Genie browser is not available here', async (connected) => {
        const r = rigHere(connected, NONE);
        expect(await r.byName('pages').handler({ action: 'list' } as JsonObject, ctx())).toEqual({ text: NO_PAGES_HERE, isError: true });
        expect(r.forwarded).toEqual([]);
        expect(r.ran).toEqual([]);
    });

    it.each(WINDOW_TOOLS)('%s says it is not available on this host, and nothing is forwarded, run or kept', async (name) => {
        for (const connected of [false, true]) {
            const r = rigHere(connected, NONE);
            const result = await r.byName(name).handler({} as JsonObject, ctx());
            expect(result).toEqual({ text: notAvailableHere(name, 'a Genie window'), isError: true });
            expect(result.text).not.toMatch(/open Genie|next opened/i);
            expect(r.forwarded).toEqual([]);
            expect(r.kept).toEqual([]);
            expect(r.ran).toEqual([]);
        }
    });

    it('the host\'s own tools still run there (CONTROL)', async () => {
        const r = rigHere(false, NONE);
        expect(await r.byName('agentinbox').handler({}, ctx())).toEqual({ text: 'agentinbox ran here', isError: false });
        expect(await r.byName('sites').handler({ action: 'list' } as JsonObject, ctx())).toEqual({ text: 'sites ran here', isError: false });
        expect(await r.byName('services').handler({ action: 'list' } as JsonObject, ctx())).toEqual({ text: 'services ran here', isError: false });
        // checkIssues too (Tynn #934 task #1474): a host with no window answers it from its own IssueWatch.
        expect(await r.byName('checkIssues').handler({} as JsonObject, ctx())).toEqual({ text: 'checkIssues ran here', isError: false });
        expect(r.forwarded).toEqual([]);
    });

    it.each([['sites', 'open']])('%s %s runs in the host here too (Tynn #1046 D2): its own browser says whether it can open', async (name, action) => {
        const r = rigHere(true, NONE);
        expect(await r.byName(name).handler({ action } as JsonObject, ctx())).toEqual({ text: `${name} ran here`, isError: false });
        expect(r.forwarded).toEqual([]);
        expect(r.ran).toEqual([name]);
    });

    it.each([['given', { window: true, browser: true }], ['absent', undefined]] as const)('CONTROL: capabilities %s on an Electron host — today\'s wording and forwarding, unchanged', async (_how, capabilities) => {
        const closed = rigHere(false, capabilities);
        expect(await closed.byName('workspaceTabs').handler({} as JsonObject, ctx())).toEqual({ text: windowClosedRefusal('workspaceTabs'), isError: true });
        expect(await closed.byName('pages').handler({} as JsonObject, ctx())).toEqual({ text: windowClosedRefusal('pages'), isError: true });
        const opened = await closed.byName('openFileForUser').handler({ path: 'a' } as JsonObject, ctx());
        expect(opened).toEqual({ text: "Genie's window is closed; the file opens when Genie is next opened.", isError: false });
        expect(closed.kept).toHaveLength(1);
        const open = rigHere(true, capabilities);
        expect(await open.byName('pages').handler({} as JsonObject, ctx())).toEqual({ text: 'window ran pages', isError: false });
        expect(await open.byName('workspaceTabs').handler({} as JsonObject, ctx())).toEqual({ text: 'window ran workspaceTabs', isError: false });
    });
});

/**
 * SITES AND SERVICES ARE GENIE-HOST'S (Tynn #444). P5a moved the sites, the supervisor and the service engines into the
 * host, but the tools were still forwarded to a window: on beta.60 `sites` and `services` failed for every agent while
 * `processes` (the host's since P3.3c) answered. They run in the host now, window or not, every action of them: `sites
 * open` was the last forwarded to the window, until it opened in genie-host's own browser (Tynn #1046 D2).
 */
describe('sites and services run in the host, every action of them', () => {
    it.each([
        ['sites', 'list'], ['sites', 'status'], ['sites', 'add'], ['sites', 'update'], ['sites', 'remove'], ['sites', 'open'],
        ['services', 'list'], ['services', 'exec'], ['services', 'add'], ['services', 'remove'],
    ])('%s %s runs in the host with NO window, and nothing is forwarded', async (name, action) => {
        const r = rig({ connected: false });
        expect(await r.byName(name).handler({ action } as JsonObject, ctx())).toEqual({ text: `${name} ran here`, isError: false });
        expect(r.ran).toEqual([name]);
        expect(r.forwarded).toEqual([]);
    });

    it('sites open with a window connected runs in the host too: the window is never asked (Tynn #1046 D2)', async () => {
        const r = rig({ connected: true, answer: async (c) => ({ text: `window ran ${c.name}`, isError: false }) });
        expect(await r.byName('sites').handler({ action: 'open' } as JsonObject, ctx())).toEqual({ text: 'sites ran here', isError: false });
        expect(r.forwarded).toEqual([]);
        expect(r.ran).toEqual(['sites']);
    });

    it('CONTROL: a window tool with a window connected is still forwarded (the gauge sees a forward)', async () => {
        const r = rig({ connected: true, answer: async (c) => ({ text: `window ran ${c.name}`, isError: false }) });
        expect(await r.byName('pages').handler({ action: 'list' } as JsonObject, ctx())).toEqual({ text: 'window ran pages', isError: false });
        expect(r.forwarded.map((c) => c.name)).toEqual(['pages']);
    });
});

/**
 * THE WINDOW'S SIDE OF IT (window-tools.ts). The window runs none of the sites and services tools: any action of them
 * the host forwarded by mistake, `sites open` too since Tynn #1046 D2, is refused as the host's. Inside the window, a flow
 * step's sites and services calls go to the host.
 */
describe('the window runs only the window actions of the host\'s tools', () => {
    const windowRegs = (ran: string[]) => ['sites', 'services', 'checkIssues', 'pages'].map((n): Registration => ({
        definition: def(n),
        handler: async (args) => { ran.push(`${n} ${String(args.action)}`); return { text: `window ran ${n}`, isError: false }; },
    }));

    it('windowToolRunner: sites open, services exec, sites list, services list and checkIssues are all refused as the host\'s', async () => {
        const ran: string[] = [];
        const run = windowToolRunner(() => windowRegs(ran), new Map());
        const asked = (name: string, action: string) => run({ name, args: { action }, headers: { 'genie-session': 'session-1' }, caller: CALLER });
        expect((await asked('sites', 'open')).isError).toBe(true);
        expect((await asked('services', 'exec')).isError).toBe(true);
        expect((await asked('sites', 'list')).isError).toBe(true);
        expect((await asked('services', 'list')).isError).toBe(true);
        // checkIssues is genie-host's own since Tynn #934 task #1474: forwarded by mistake, the window refuses it too.
        expect((await asked('checkIssues', 'list')).isError).toBe(true);
        expect(await asked('pages', 'list')).toEqual({ text: 'window ran pages', isError: false });
        expect(ran).toEqual(['pages list']);
    });
});
