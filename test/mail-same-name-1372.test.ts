// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressOf, addressed, routeOfAddress, type AddressContext } from '../src/core/address.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { agentAddress, resolveAddress } from '../src/core/inbox.js';
import { workspaceDisplayName } from '../src/core/workspace-name.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { genieTools } from '../src/main/mcp-tools.js';
import { Registry } from '../src/main/registry.js';
import { Store } from '../src/main/store.js';
import { EMPTY_SNAPSHOT, type GenieSnapshot } from '../src/renderer/bridge.js';
import { useAlerts } from '../src/renderer/use-alerts.js';
import { rmHome } from './helpers/mail.js';

/**
 * TWO WORKSPACES OF ONE NAME, AND THE FIRST HIBERNATES (Tynn #1372). Their agents are `kestrel@web` and `kestrel@web-2`. The numbers were
 * given to the awake ones alone: the second became `web` while the first slept, and a letter to the first one's agent reached the
 * second one's. The real registries, the real mail and the real `agentinbox` here.
 */
let home: string, store: Store, registry: Registry, host: HostRegistry, inbox: InboxStore, sender: AgentRecord, first: AgentRecord, second: AgentRecord;
const folder = (name: string, manifest: object) => { const path = join(home, name); mkdirSync(path); writeFileSync(join(path, 'project.json'), JSON.stringify(manifest)); return path; };
const agentIn = (workspaceId: string, name: string) => agentRecord({ id: mintAgentId(), workspaceId, name, provider: 'claude', accessScope: 'all' });
beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), 'genie-1372-'));
    store = new Store(home);
    await store.writeWorkspaces([
        { id: 'web', path: folder('web', { name: 'Web' }) },
        { id: 'client', path: folder('client', { name: 'Web' }) },
        { id: 'desk', path: folder('desk', { name: 'Desk' }) },
    ]);
    [first, second, sender] = [agentIn('web', 'kestrel'), agentIn('client', 'kestrel'), agentIn('desk', 'heron')];
    await store.writeAgents([first, second, sender]);
    registry = new Registry(store); await registry.load({ name: 'desk', healthy: true });
    registry.setWorkspaceNamer((path) => workspaceDisplayName(readFileSync(join(path, 'project.json'), 'utf8'), path));
    host = new HostRegistry(store); await host.refresh();
    inbox = await InboxStore.open(home);
});
afterEach(async () => { await rmHome(home, { recursive: true, force: true }); });

const sleep = async (id: string, asleep: boolean) => { await registry.setAsleep(id, asleep); await host.refresh(); };
async function tool(args: Record<string, unknown>) {
    const tools = genieTools({ inbox, attention: await AttentionStore.open(home, inbox), roster: () => host.listAgents(), workspaceSlugs: () => host.workspaceSlugs(),
        resolveCaller: () => ({ agentId: sender.id, agentName: sender.name, workspaceId: 'desk', workspacePath: home }),
        userActive: () => true, glow: () => true, thumbsUp: () => {}, refusalForRecipient: (text: string) => host.mailRefusal(text),
    } as never);
    return tools.find((t) => t.definition.name === 'agentinbox')!.handler({ terminalId: 'test', ...args }, { server: 'genie', tool: 'agentinbox', headers: {} });
}
const send = (to: string, text: string) => tool({ action: 'send', to, text });
const got = (who: AgentRecord) => inbox.all().filter((m) => m.to === who.id).map((m) => m.text);
const addressesOf = (who: AgentRecord) => [registry, host].map((its) => agentAddress(who, its.workspaceSlugs()));

describe('mail for an agent of a hibernated workspace', () => {
    it('CONTROL: both awake, each gets its own', async () => {
        await send('kestrel@web', 'one'); await send('kestrel@web-2', 'two');
        expect([got(first), got(second)]).toEqual([['one'], ['two']]);
    });

    it('is refused with why and reaches nobody; the other of that name gets its own mail, and the first again once it is awake', async () => {
        await sleep('web', true);
        const refused = await send('kestrel@web', 'for the first');
        expect(refused).toMatchObject({ isError: true, text: expect.stringContaining("kestrel's workspace is hibernated") });
        expect(inbox.all()).toEqual([]);
        expect((await send('kestrel@web-2', 'for the second')).isError).toBe(false);
        expect([got(first), got(second)]).toEqual([[], ['for the second']]);
        await sleep('web', false);
        expect((await send('kestrel@web', 'good morning')).isError).toBe(false);
        expect([got(first), got(second)]).toEqual([['good morning'], ['for the second']]);
    });

    it('the second one’s address is the same before, during and after', async () => {
        const all = [addressesOf(second)];
        await sleep('web', true); all.push(addressesOf(second));
        await sleep('web', false); all.push(addressesOf(second));
        expect(all).toEqual(Array(3).fill(['kestrel@web-2', 'kestrel@web-2']));
    });

    it('a workspace whose id is the hibernated one’s name does not get its mail either', async () => {
        // The folder `web` holds a project called Shop; the one called Web is elsewhere, and hibernated.
        writeFileSync(join(home, 'web', 'project.json'), JSON.stringify({ name: 'Shop' }));
        await host.refresh();
        expect(agentAddress(second, host.workspaceSlugs())).toBe('kestrel@web');
        await sleep('client', true);
        expect(await send('kestrel@web', 'for the project called Web')).toMatchObject({ isError: true, text: expect.stringContaining('hibernated') });
        expect(inbox.all()).toEqual([]);
        expect(resolveAddress('kestrel@web', host.listAgents(), host.workspaceSlugs())).toEqual({ kind: 'none' });
        expect((await send('kestrel@shop', 'for Shop')).isError).toBe(false);
        expect(got(first)).toEqual(['for Shop']);
    });

    it('no list of addresses shows it, nor its name', async () => {
        await sleep('web', true);
        const { peers } = JSON.parse((await tool({ action: 'list' })).text) as { peers: { address: string }[] };
        expect(peers.map((p) => p.address).filter((a) => a.startsWith('kestrel'))).toEqual(['kestrel@web-2']);
        for (const its of [registry, host]) expect([...its.workspaceSlugs()]).toEqual([['client', 'web-2'], ['desk', 'desk']]);
    });
});

describe('the window says the same address as the host', () => {
    it('an alert names the second one by its own address while the first sleeps', async () => {
        await sleep('web', true);
        const shown: string[] = [], base: GenieSnapshot = { ...EMPTY_SNAPSHOT, ...registry.snapshot(), deckItems: [] } as never;
        const asks = { ...base, deckItems: [{ id: 'q_1', source: 'agent-question', workspaceId: 'client', agentId: second.id, agentName: 'kestrel', title: 'May I?', blocking: true, priority: 'high', at: 1, answer: { kind: 'inline', options: [] }, forwardedFrom: null }] } as never as GenieSnapshot;
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        const Window = ({ snapshot }: { snapshot: GenieSnapshot }) => { useAlerts(snapshot, { notification_sounds: false }, (t) => { shown.push(t.title); }, undefined); return null; };
        const root = createRoot(document.createElement('div'));
        try {
            await act(async () => { root.render(createElement(Window, { snapshot: base })); });
            await act(async () => { root.render(createElement(Window, { snapshot: asks })); });
            expect(shown).toEqual(['kestrel@web-2']);
        } finally { act(() => root.unmount()); vi.unstubAllGlobals(); }
    });

    it('the page of the second one keeps its address, and the first one’s address leads to its own page, never to one of the second', async () => {
        const context = (): AddressContext => { const s = registry.snapshot(); return { workstation: 'desk', workspaces: addressed({ workspaces: s.workspaces!, hibernatedWorkspaces: s.hibernatedWorkspaces }), agents: s.agents as never }; };
        const page = 'genie://workspace/client?view=settings', before = addressOf(page, context());
        await sleep('web', true);
        expect([before, addressOf(page, context())]).toEqual(['genie://desk/web-2/settings', 'genie://desk/web-2/settings']);
        // A hibernated workspace has a page of its own (Tynn #1285), and its agents are in no list: their address is that page.
        expect(addressOf('genie://workspace/web?view=settings', context())).toBe('genie://desk/web/settings');
        expect(routeOfAddress('genie://desk/web/settings', context())).toBe('genie://workspace/web?view=settings');
        expect(routeOfAddress('genie://desk/web/kestrel', context())).toBe('genie://workspace/web');
    });
});
