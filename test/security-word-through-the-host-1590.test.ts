import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isNoticeToast } from '../src/core/genie-notices.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { SecurityNoticeBook, securityAlertOf } from '../src/core/security-notices.js';
import { AttentionStore } from '../src/main/attention-store.js';
import type { GenieToolParts } from '../src/main/genie-tool-deps.js';
import type { AllToolsDeps } from '../src/main/mcp-registrations.js';
import { startHostMcp, type HostMcp, type HostMcpPorts } from '../src/main/host-mcp.js';
import { InboxStore } from '../src/main/inbox-store.js';
import type { Caller } from '../src/main/mcp-tools.js';
import { SecurityAlertsHost } from '../src/main/security-alerts-host.js';
import { rmHome } from './helpers/mail.js';

/**
 * AN AGENT'S WORD ON A SECURITY ALERT GETS FROM THE HOST'S SERVER TO THE ALERT (Tynn #1590). Every agent was told "security alerts are
 * not kept in this Genie": the host handed the alerts over, and the step between it and the tools dropped them unseen. The tests before
 * gave them to the tool directly. Here the call goes the agent's own way; and nothing the host hands over may be dropped there again.
 */
const built = vi.hoisted(() => [] as Array<{ handed: string[]; read: Set<string>; deps: AllToolsDeps }>);
vi.mock('../src/main/genie-tool-deps.js', async (original) => {
    const real = await original<typeof import('../src/main/genie-tool-deps.js')>();
    return { ...real, genieToolDeps: (parts: GenieToolParts) => {
        const read = new Set<string>();
        const deps = real.genieToolDeps(new Proxy(parts, { get: (of, key) => { if (typeof key === 'string') read.add(key); return Reflect.get(of, key) as unknown; } }));
        built.push({ handed: Object.keys(parts), read, deps });
        return deps;
    } };
});

let dir: string, mcp: HostMcp | null;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1590-')); mcp = null; built.length = 0; });
afterEach(async () => { await mcp?.stop(); await rmHome(dir, { recursive: true, force: true }); });

const atlas = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'atlas' });
const caller: Caller = { agentId: atlas.id, agentName: 'atlas', workspaceId: 'ws', workspacePath: '/w/acme' };
const never = () => { throw new Error('not exercised'); };
/** The host's server over these ports; `more`: what else this host has. */
const start = async (more: Partial<HostMcpPorts>): Promise<HostMcp> => {
    const inbox = await InboxStore.open(dir), attention = await AttentionStore.open(dir, inbox);
    mcp = startHostMcp({
        stores: { inbox, attention, knowledge: never, approvals: { gate: async () => 'denied' } } as never,
        settings: { snapshot: () => ({}), snapshotFor: () => ({}) } as never,
        records: () => [atlas],
        registry: { workspace: () => ({ id: 'ws', path: '/w/acme' }), workspaceSlugs: () => new Map(), defaultAgentOf: () => null, setNames: () => {} } as never,
        probe: never as never, lastRowAt: () => null, reportPlan: () => true,
        window: { connected: () => false, call: async () => ({ text: 'forwarded', isError: true }) },
        openFileLater: () => {}, signal: () => {}, log: () => {},
        endpointFile: join(dir, 'mcp-endpoint.json'), osaDir: join(dir, 'osa'),
        takeOverCaller: (id) => (id === 't' ? caller : null),
        ...more,
    });
    await mcp.ready();
    return mcp;
};

describe('checkIssues handled, as an agent calls it', () => {
    const FILE = () => join(dir, 'security-notices.json');
    const bookOf = () => new SecurityNoticeBook({ load: () => (existsSync(FILE()) ? JSON.parse(readFileSync(FILE(), 'utf8')) : null), save: (file) => { writeFileSync(FILE(), JSON.stringify(file)); } });
    const alert = (n: number) => securityAlertOf({ kind: 'dependabot', key: `acme/app:dependabot:${n}`, number: n, title: `Unsafe parser ${n}`, url: `https://github.com/acme/app/security/dependabot/${n}`, updatedAt: 't', owner: 'acme', repo: 'acme/app', severity: 'high' } as never, Date.now(), 'acme');
    const hosted = async () => {
        const book = bookOf(); book.add([alert(1), alert(2)]);
        const alerts = new SecurityAlertsHost({ book, projectOf: (id) => (id === 'ws' ? 'acme' : null), read: async () => { throw new Error('not signed in'); }, every: () => () => {} });
        const served = await start({ securityNotices: { handled: (workspaceId, ref, mark, agentId) => alerts.handled(ref, { ...mark, at: Date.now() }, { workspaceId, agentId }) } });
        const tool = served.registrations().find((r) => r.definition.name === 'checkIssues')!;
        const say = async (args: JsonObject) => JSON.parse((await tool.handler({ terminalId: 't', action: 'handled', ...args }, { server: 'genie', tool: 'checkIssues', headers: {} })).text) as Record<string, unknown>;
        return { book, say };
    };
    const rowOf = (book: SecurityNoticeBook, n: number) => book.items().find((i) => i.link?.endsWith(`/${n}`))!;
    const asked = (book: SecurityNoticeBook) => book.items().filter((i) => isNoticeToast(i, new Set())).map((i) => i.why?.split('\n')[0]);

    it('its word stands beside the alert, and is there after a restart', async () => {
        const { book, say } = await hosted();
        expect(await say({ ref: 'acme/app#1', outcome: 'fixed', note: 'updated the parser' })).toMatchObject({ ok: true });
        const line = rowOf(book, 1).handled;
        expect(line).toMatch(/atlas.*updated the parser/);
        expect(rowOf(book, 2).handled ?? '').not.toContain('updated the parser');
        expect(rowOf(bookOf(), 1).handled).toBe(line);
    });

    it('needs-person: the person is asked, with its reason, and still after a restart', async () => {
        const { book, say } = await hosted();
        expect(asked(book)).toEqual([]);
        expect(await say({ ref: 'acme/app#1', outcome: 'needs-person', note: 'the fix needs a paid plan' })).toMatchObject({ ok: true });
        expect(asked(book)).toEqual(['atlas needs you: the fix needs a paid plan']);
        expect(asked(bookOf())).toContain('atlas needs you: the fix needs a paid plan');
    });
});

describe('what the host hands over for the tools', () => {
    /** The parts an interface names, as its source says them: a new one is in here at once. */
    const partsOf = (file: string, name: string): string[] => {
        const source = readFileSync(join('src', 'main', file), 'utf8').replaceAll('\r', ''), from = source.indexOf(`export interface ${name} {`);
        return [...source.slice(from, source.indexOf('\n}\n', from)).matchAll(/^ {4}readonly (\w+)[?]?:/gm)].map((m) => m[1]!);
    };
    /** A host that has everything: none of it is used here. */
    const inert: unknown = new Proxy(() => inert, { get: (_of, key) => (typeof key === 'symbol' || key === 'then' ? undefined : inert) });
    const EVERYTHING = ['processes', 'flows', 'playwright', 'councils', 'pins', 'compliance', 'deploy', 'computerLoad', 'openedBy', 'mail', 'issueWatch', 'securityNotices', 'crossStation', 'hosting', 'workspaceTrusted', 'workspaceTrustedNow', 'openInBrowser', 'serviceExec', 'terminals', 'terminalEnv', 'terminalAsks', 'agentHomes', 'agentMcp'] as const satisfies ReadonlyArray<keyof HostMcpPorts>;

    it('each part of it is taken by the step between, and each part Genie’s own tools know of reaches them', async () => {
        await start(Object.fromEntries(EVERYTHING.map((name) => [name, inert])) as Partial<HostMcpPorts>);
        expect(built.length).toBeGreaterThan(0);
        const { handed, read, deps } = built[0]!, genie = Object.keys(deps.genie), declared = partsOf('genie-tool-deps.ts', 'GenieToolParts'), wanted = partsOf('mcp-tools.ts', 'GenieToolsDeps');
        // These two are read when a tool runs, not before.
        deps.genie.dnd?.(); await deps.more.approve(caller, 'x' as never, '', undefined);
        expect(declared.length).toBeGreaterThan(30);
        expect(declared.filter((name) => !handed.includes(name)), 'this host has everything, so nothing is left out of the check').toEqual([]);
        expect(handed.filter((name) => !read.has(name)), 'handed over and dropped').toEqual([]);
        expect(wanted.length).toBeGreaterThan(8);
        expect(wanted.filter((name) => !genie.includes(name)), 'known to the tools and never given').toEqual([]);
    });
});
