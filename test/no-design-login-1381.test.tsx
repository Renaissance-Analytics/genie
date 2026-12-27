import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it } from 'vitest';
import { headerActions, statePill } from '../src/core/agent-view.js';
import { chatContext, chatThreadFrom } from '../src/core/chat-view.js';
import { statusOf } from '../src/core/dashboard-view.js';
import { mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { capabilityOf, type CallContext } from '../src/core/remote-protocol.js';
import { agentRowFor, type LiveSession } from '../src/core/roster.js';
import { AgentSession, type DriverEvents, type SessionDriverFactory } from '../src/core/session.js';
import { openAgentThread, openDurableStore } from '../src/core/thread-store.js';
import { buildHostApi, type HostApiDeps } from '../src/main/host-api.js';
import { ChatFlyout } from '../src/renderer/components/ChatFlyout.js';

/**
 * GENIE HAS NO CLAUDE DESIGN LOGIN OF ITS OWN (Tynn #1381). A tool that Claude refuses for want of it fails as any other tool
 * does, with Claude's own words, which say what to run; no agent, chat, Dashboard row or tray says more, and nothing opens a
 * window for it. An older Genie connected to this one still asks for that window, and is answered in words.
 */
const REFUSED = 'DesignSync needs design-system authorization, and /design-login cannot run in this non-interactive session. Ask the user to run /design-login once from an interactive Claude Code session on this machine.';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const noTree: ProcessTree = { snapshot: () => [], killTree: (p) => ({ killed: p.length, refused: false }) };

describe('an agent whose tool Claude refused', () => {
    it('keeps Claude’s own words in the failed row, and Genie adds none', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'genie2-no-design-'));
        dirs.push(dir);
        let events: DriverEvents = {};
        const driverFactory: SessionDriverFactory = (options) => {
            events = options.events;
            return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } };
        };
        const store = openDurableStore(dir), id = mintAgentId();
        const session = new AgentSession({ agentId: id, cwd: dir, store, driverFactory, processTree: noTree, turnsBefore: 0 });
        session.start();
        session.prompt('sync the maps', 'you');
        for (const toolCallId of ['c1', 'c2']) events.onUpdate?.({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', rawOutput: REFUSED });
        await session.settled();
        const rows = (await openAgentThread(store, id).messages()).map((r) => r.message as { kind: string; status?: string; output?: string; message?: string });
        expect(rows.filter((r) => r.kind === 'tool').map((r) => [r.status, r.output])).toEqual([['failed', REFUSED], ['failed', REFUSED]]);
        expect(rows.filter((r) => r.kind === 'notice' && /design/i.test(r.message ?? ''))).toEqual([]);
    });
});

/** What an OLDER host still sends of such an agent. */
const live = (over: object = {}): LiveSession => ({ running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null, ...over }) as unknown as LiveSession;
const OLDER = live({ designLogin: true }), PLAIN = live();
const record = { id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'ws' } as never;
const detail = (session: LiveSession) => ({ agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', workspaceId: 'ws' }, session, rows: [] }) as never;

describe('where an agent is seen, even when an older host says it waits on that login', () => {
    it('it reads as any other idle agent: on its page, in its chat and on the Dashboard', () => {
        expect(statePill(OLDER, () => 2)).toEqual(statePill(PLAIN, () => 2));
        expect(headerActions(OLDER, 'declared')).toEqual(headerActions(PLAIN, 'declared'));
        expect(chatContext(detail(OLDER))).toEqual(chatContext(detail(PLAIN)));
        expect(statusOf(agentRowFor(record, OLDER, () => 2))).toEqual(statusOf(agentRowFor(record, PLAIN, () => 2)));
        const html = renderToStaticMarkup(<ChatFlyout thread={chatThreadFrom(detail(OLDER), 'a1', [], () => 2)} onSend={() => {}} onClose={() => {}} />);
        // CONTROL: its chat is drawn.
        expect(html).toContain('atlas');
        expect(html).not.toMatch(/claude design|design-login/i);
    });
});

describe('an older Genie that asks for the window', () => {
    it('is told in words what to do, and no sign-in is started', async () => {
        const never = async () => { throw new Error('not asked'); };
        const api = buildHostApi({ features: {}, workspaceOps: {}, agentOps: {}, updates: null, signIns: { loginFor: never, providerLogin: never, design: never, switchAccount: never } } as unknown as HostApiDeps);
        const context: CallContext = { connectionId: 'c1', origin: 'relay', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'laptop' };
        // Still a write of the host owner's, as that Genie knows it.
        expect(capabilityOf('logins.design')).toBe('write');
        expect(await api.invoke('logins.design', [], context)).toEqual({ ok: false, reason: 'This Genie no longer opens the Claude Design login. Start Claude Code in a terminal on that agent’s machine and type /design-login there.' });
    });
});

const ROOT = join(__dirname, '..');
function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => { const p = join(dir, name); return statSync(p).isDirectory() ? sources(p) : /\.tsx?$/.test(name) ? [p] : []; });
}
const naming = (words: RegExp) => sources(join(ROOT, 'src')).filter((p) => words.test(readFileSync(p, 'utf8'))).map((p) => relative(ROOT, p).split(sep).join('/')).sort();

describe('the source', () => {
    it('has nothing of that login but the answer to an older Genie', () => {
        // CONTROL: the search finds that answer.
        expect(naming(/design-login|DesignLogin|designLogin|DESIGN_LOGIN|designSignIns/)).toEqual(['src/main/host-api.ts']);
        expect(naming(/logins\.design/)).toEqual(['src/core/remote-protocol.ts', 'src/main/host-api.ts']);
    });

    it('and what an older Genie told its agents is still known as Genie’s own words in a chat', () => {
        expect(naming(/Claude Design login was run on this machine\./)).toEqual(['src/core/provider-chat.ts']);
    });
});
