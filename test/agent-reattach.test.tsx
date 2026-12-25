import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { importedAgents } from '../src/core/agent-adoption.js';
import { deletePlan } from '../src/core/agent-ops.js';
import { adoptAgent, readImportedAgents, type AgentAdoptionPorts } from '../src/main/agent-adoption-host.js';
import { deleteAgent, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { Registry } from '../src/main/registry.js';
import { Store } from '../src/main/store.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { AgentRosterView } from '../src/renderer/components/ImportedAgents.js';
import { Workspace, type WorkspaceOpsProps } from '../src/renderer/components/Workspace.js';
import { control } from './helpers/control-markup.js';

/**
 * REATTACH (agent management parity item 2; the owner, 2026-10-21: "...or detach it (so its files remain but it's not loaded
 * into Genie), or reattach an agent that was detached"). Genie 1's workspace roster (main/agents/roster.ts,
 * WorkspaceSettingsModal's WorkspaceAgentRoster / AgentRosterList): the agents REGISTERED here, and the ones ON DISK ONLY —
 * an `.agents/<name>/AGENT.md` with no registration — each with a way back, or the reason there is none.
 *
 * Unmount forgets the record and keeps the files; until now the only way back was the offer right after an add, so once
 * unmounted an agent stayed out. The roster sits in the workspace's Settings, reachable any time, and reattaching is
 * adoption — the same rules (reserved names, the name's shape, no duplicates, a runnable `tuis:`), the file read, never
 * rewritten.
 */

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie2-reattach-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const PERSONA = '# Atlas\n\nKeeps the maps.\n';
/** Its config, project.json's (Tynn #694). */
const PROJECT = `${JSON.stringify({ $schema: 'https://raw.githubusercontent.com/Civicognita/shared-schemas/v0.4.0/schemas/workspace/project.schema.json', name: 'acme', agents: { atlas: { purpose: 'Keeps the maps.', provider: 'codex' } } }, null, 2)}\n`;

/** The ports main.ts passes, over a real registry and a real folder. */
function hostPorts(registry: Registry): { adoption: AgentAdoptionPorts; ops: AgentOpsPorts } {
    const adoption: AgentAdoptionPorts = {
        workspace: (id) => registry.workspace(id),
        agentsOf: (id) => registry.agentsOf(id),
        listDirs: async (d) => (await readdir(d, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name),
        readText: async (p) => { try { return await readFile(p, 'utf8'); } catch { return null; } },
        writeTextAtomic: async (p, text) => { await writeFile(p, text, 'utf8'); },
        register: async (input) => { const r = await registry.register(input); return { id: r.id, name: r.name }; },
    };
    const removed: string[] = [];
    const ops = {
        registry: { find: (id: string) => registry.agentsOf('acme').find((a) => a.id === id) ?? null, forget: (id: never) => registry.forget(id) },
        host: { start: () => ({ ok: true }), stop: () => true, ended: async () => null, probe: () => null },
        cwdFor: () => join(dir, 'acme'),
        workspacePathFor: () => join(dir, 'acme'),
        removeDir: async (p: string) => { removed.push(p); },
        removeHandoff: async () => {},
        linkedSystems: () => [],
        providerInstalled: () => true,
        signedIn: () => true,
    } as unknown as AgentOpsPorts;
    return { adoption, ops };
}

describe('unmount, then reattach (host, a real registry and a real folder)', () => {
    it('an unmounted agent is listed on disk; Reattach registers it again under the same name, its files untouched', async () => {
        const ws = join(dir, 'acme');
        await mkdir(join(ws, '.agents', 'atlas'), { recursive: true });
        await mkdir(join(ws, '.agents', '_genie'), { recursive: true });
        const file = join(ws, '.agents', 'atlas', 'AGENT.md');
        await writeFile(file, PERSONA, 'utf8');
        await writeFile(join(ws, 'project.json'), PROJECT, 'utf8');
        const registry = new Registry(new Store(join(dir, 'home')));
        await registry.load({ name: 'test', healthy: true });
        await registry.addWorkspace({ id: 'acme', path: ws });
        const first = await registry.register({ workspaceId: 'acme', provider: 'codex', name: 'atlas', instructions: '.agents/atlas/AGENT.md' });
        const { adoption, ops } = hostPorts(registry);

        // While registered, nothing is on disk only.
        expect(await readImportedAgents(adoption, 'acme')).toEqual({ ok: true, agents: [] });
        const before = { text: await readFile(file, 'utf8'), mtime: (await stat(file)).mtimeMs };

        expect(await deleteAgent(ops, first.id, 'unmount', [])).toMatchObject({ ok: true });
        expect(registry.agentsOf('acme')).toEqual([]);

        // On disk, not in Genie — with what it would come back as.
        expect(await readImportedAgents(adoption, 'acme')).toEqual({ ok: true, agents: [{ name: 'atlas', provider: 'codex', instructions: '.agents/atlas/AGENT.md', refusal: null }] });

        const back = await adoptAgent(adoption, 'acme', 'atlas');
        expect(back).toMatchObject({ ok: true, name: 'atlas' });
        expect(registry.agentsOf('acme').map((a) => ({ name: a.name, provider: a.provider, instructions: a.instructions }))).toEqual([{ name: 'atlas', provider: 'codex', instructions: '.agents/atlas/AGENT.md' }]);
        expect(await readImportedAgents(adoption, 'acme')).toEqual({ ok: true, agents: [] });
        // The file is the thing a person is afraid for: same bytes, never rewritten.
        expect(await readFile(file, 'utf8')).toBe(before.text);
        expect((await stat(file)).mtimeMs).toBe(before.mtime);
    });
});

type Props = Record<string, unknown> & { children?: ReactNode };
function findAll(node: ReactNode, match: (p: Props) => boolean, out: Props[] = []): Props[] {
    if (Array.isArray(node)) { for (const n of node) findAll(n, match, out); return out; }
    if (!isValidElement(node)) return out;
    const props = node.props as Props;
    if (match(props)) out.push(props);
    findAll(props.children, match, out);
    return out;
}
const noop = () => {};
const onDisk = importedAgents({ files: [{ folder: 'atlas' }, { folder: 'tynn' }], configs: { atlas: { purpose: 'Keeps the maps.', tuis: ['codex'] } }, registered: [{ name: 'bolt' }] });
const roster = { workspaceId: 'acme', registered: [{ id: 'agent_b', name: 'bolt', provider: 'claude', isDefault: true }], onDisk, error: null, onMount: noop, onUnmount: noop };

describe('the workspace’s agents: one list, one button each (Tynn #1016)', () => {
    const rows = (html: string) => [...html.matchAll(/data-agent-row="([^"]+)"/g)].map((m) => m[1]);
    it('lists them all by name: Unmount for one here, Mount for one Genie can take, a reason for one it cannot', () => {
        const html = renderToStaticMarkup(<AgentRosterView {...roster} inTynn={[{ name: 'cobalt', provider: 'codex' }]} />);
        expect(rows(html)).toEqual(['atlas', 'bolt', 'cobalt', 'tynn']);
        expect(html.match(/data-action="mount-agent"/g)?.length).toBe(1);
        expect(html.match(/data-action="unmount-agent"/g)?.length).toBe(1);
        expect(control(html, 'data-action="mount-agent"')).toMatchObject({ tag: 'button', fancy: true, text: 'Mount' });
        expect(control(html, 'data-action="unmount-agent"')).toMatchObject({ tag: 'button', fancy: true, text: 'Unmount' });
        expect(html).toMatch(/data-imported-agent="atlas"[\s\S]*?data-agent="atlas"/);
        // A refused file is shown with its reason and no button.
        expect(html).toMatch(/data-imported-agent="tynn"[\s\S]*?reserved name/);
        expect(html).not.toMatch(/data-action="mount-agent"[^>]*data-agent="tynn"/);
        // One in Tynn alone: said, with nothing to press.
        const cobalt = html.slice(html.indexOf('data-agent-row="cobalt"'), html.indexOf('data-agent-row="tynn"'));
        expect(cobalt).toContain('Its files are not in this workspace yet');
        expect(cobalt).not.toContain('<button');
        expect(html).not.toMatch(/Reattach|Adopt/);
    });

    it('the provider is its logo, and a star marks the default one alone', () => {
        const html = renderToStaticMarkup(<AgentRosterView {...roster} />);
        expect(html).toContain('aria-label="Claude Code"');
        expect(html.match(/data-default-agent=""/g)?.length).toBe(1);
        expect(html).toMatch(/data-agent-row="bolt"[\s\S]*?data-default-agent=""/);
    });

    it('each button is about THAT agent', () => {
        const did: string[] = [];
        const ui = AgentRosterView({ ...roster, onMount: (n) => did.push(`mount ${n}`), onUnmount: (id) => did.push(`unmount ${id}`) });
        for (const b of findAll(ui, (p) => p['data-action'] === 'mount-agent' || p['data-action'] === 'unmount-agent')) (b.run as () => void)();
        expect(did.sort()).toEqual(['mount atlas', 'unmount agent_b']);
    });

    it('being mounted it says so, also once it is on the list and its key is still coming; then what is missing', () => {
        const onList = { ...roster, registered: [{ id: 'agent_a', name: 'atlas', provider: 'codex' }], onDisk: [] };
        const busy = renderToStaticMarkup(<AgentRosterView {...onList} mounting={['atlas']} notes={{ atlas: 'Later.' }} />);
        const button = control(busy, 'data-agent="atlas"');
        expect(button).toMatchObject({ text: 'Mounting…' });
        expect(button!.open).toMatch(/\saria-busy="true"/);
        expect(busy).not.toContain('Later.');
        const after = renderToStaticMarkup(<AgentRosterView {...onList} notes={{ atlas: 'This agent gets its Tynn key when you sign in to Tynn.' }} />);
        expect(control(after, 'data-agent="atlas"')).toMatchObject({ text: 'Unmount' });
        expect(after).toMatch(/data-mount-note=""[\s\S]*?when you sign in to Tynn/);
    });

    it('a running one is asked about in its row, with its handoff, and the question replaces its button', () => {
        const plan = deletePlan({ outcome: 'unmount', agentName: 'bolt', personaDir: '.agents/bolt', linkedSystems: [] });
        const html = renderToStaticMarkup(<AgentRosterView {...roster} registered={[{ id: 'agent_b', name: 'bolt', provider: 'claude', running: true }]} asking={{ agentId: 'agent_b', plan }} onConfirmUnmount={noop} onCancelUnmount={noop} />);
        expect(html).toMatch(/data-agent-row="bolt"[\s\S]*?data-delete-confirm="unmount"[\s\S]*?name="handoff"/);
        expect(control(html, 'data-action="confirm-delete"')).toMatchObject({ fancy: true, text: 'Unmount bolt' });
        expect(html).not.toContain('data-action="unmount-agent"');
    });

    it('no agent at all says so; a list not read yet is not shown as empty; a read that failed says why', () => {
        expect(renderToStaticMarkup(<AgentRosterView {...roster} registered={[]} onDisk={[]} />)).toContain('data-roster-empty=""');
        const loading = renderToStaticMarkup(<AgentRosterView {...roster} registered={[]} onDisk={null} />);
        expect(loading).not.toContain('data-roster-empty=""');
        expect(loading).toContain('data-roster-loading=""');
        expect(renderToStaticMarkup(<AgentRosterView {...roster} error="no workspace acme" />)).toContain('no workspace acme');
    });

    it('it is a card on the workspace’s Settings page, after General; no roster offered = no card', () => {
        const ops = {
            asleep: false, agentCount: 1, removePreview: false, lastOutcome: null,
            onHibernate: noop, onWake: noop, onPreviewRemove: noop, onConfirmRemove: noop, onCancelRemove: noop,
            settings: { values: {}, overridden: [], onSet: noop, onReset: noop },
            agentRoster: roster,
        } as WorkspaceOpsProps;
        const render = (o: WorkspaceOpsProps) => renderToStaticMarkup(<Workspace view="settings" workspace={{ id: 'acme', name: 'acme', path: '/w/acme' }} terminals={NO_TERMINALS} ops={o} />);
        const cards = [...render(ops).matchAll(/data-ws-card="([a-z-]+)"/g)].map((m) => m[1]);
        // Hibernate moved to Settings from the bar (Tynn #945), after the roster.
        expect(cards).toEqual(['general', 'agents', 'hibernate']);
        expect(render(ops)).toMatch(/data-ws-card="agents"[\s\S]*?data-action="mount-agent"/);
        // CONTROL: the same page without the roster has no card.
        const { agentRoster: _gone, ...without } = ops;
        expect(render(without as WorkspaceOpsProps)).not.toContain('data-ws-card="agents"');
    });
});

describe('what the project has in Tynn (host)', () => {
    it('the listing names the agents that are neither here nor in the files, and what one here still misses', async () => {
        const ws = join(dir, 'acme');
        await mkdir(join(ws, '.agents', 'atlas'), { recursive: true });
        await writeFile(join(ws, '.agents', 'atlas', 'AGENT.md'), PERSONA, 'utf8');
        const registry = new Registry(new Store(join(dir, 'home')));
        await registry.load({ name: 'test', healthy: true });
        await registry.addWorkspace({ id: 'acme', path: ws });
        const { adoption } = hostPorts(registry);
        const agents = [{ name: 'Atlas', provider: null }, { name: 'bolt', provider: 'claude' as const }, { name: 'cobalt', provider: 'codex' as const }];
        const bolt = await registry.register({ workspaceId: 'acme', provider: 'claude', name: 'bolt', instructions: '.agents/bolt/AGENT.md' });
        const read = await readImportedAgents({ ...adoption, sharedSettings: async () => ({ wider: () => null, agents }), missingInTynn: (id) => (id === bolt.id ? 'Waits.' : null) }, 'acme');
        expect(read).toMatchObject({ ok: true, agents: [{ name: 'atlas' }], inTynn: [{ name: 'cobalt', provider: 'codex' }], notes: { bolt: 'Waits.' } });
    });
});
