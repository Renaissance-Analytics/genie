import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { syncWorkspaceFiles, type WorkspaceFilesSyncPorts } from '../src/main/host-workspace-files.js';

/**
 * THE WORKSPACE AGENT FILES ARE GENIE-HOST'S TO KEEP (Tynn #898 step 2e-2, story #914). The window used to run this loop
 * and reach genie-host's writers through the engine server's engine.features route, so with no window open nothing was
 * written. genie-host runs it now, the same rules (main.ts until this step): every workspace once, each workspace added
 * after, the protocol of every workspace again on a Tynn sign-in or out, and the config of each Tynn-linked one on a
 * sign-in. Names are fixtures.
 */

function rig(start: { id: string; path: string; project?: string }[], signedIn = false) {
    let workspaces = [...start];
    const elsewhere: { id: string; path: string }[] = [];
    let tynn = signedIn;
    const calls: string[] = [];
    const hooks: string[] = [];
    const lines: string[] = [];
    const registryListeners = new Set<() => void>();
    const tynnListeners = new Set<() => void>();
    const mcpListeners = new Set<() => void>();
    const mayListeners = new Set<(id: string, parts: readonly ('docs' | 'config')[]) => void>();
    const fail = new Set<string>();
    const ports: WorkspaceFilesSyncPorts = {
        workspaces: () => workspaces,
        everyWorkspace: () => [...workspaces, ...elsewhere],
        removeEarlierHook: async (path) => { hooks.push(path); if (fail.has(`hook ${path}`)) throw new Error('not JSON'); return path === '/w/asleep'; },
        onWorkspacesChanged: (listener) => { registryListeners.add(listener); return () => { registryListeners.delete(listener); }; },
        tynnSignedIn: () => tynn,
        onTynnChanged: (listener) => { tynnListeners.add(listener); return () => { tynnListeners.delete(listener); }; },
        onMcpServing: (listener) => { mcpListeners.add(listener); return () => { mcpListeners.delete(listener); }; },
        onMayWrite: (listener) => { mayListeners.add(listener); return () => { mayListeners.delete(listener); }; },
        tynnProject: (id) => workspaces.find((w) => w.id === id)?.project ?? null,
        syncAgentDocs: async (path) => { calls.push(`docs ${path}`); if (fail.has(`docs ${path}`)) throw new Error('disk full'); },
        syncConfig: async (path) => {
            calls.push(`config ${path}`);
            if (fail.has(`config ${path}`)) throw new Error('no endpoint');
            return [{ ok: true, label: 'Claude' }, ...(path === '/w/flaky' ? [{ ok: false, label: 'Cursor', error: 'locked' }] : [])];
        },
        log: (line) => { lines.push(line); },
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    return {
        ports, calls, hooks, elsewhere, lines, fail, settle,
        add: (w: { id: string; path: string; project?: string }) => { workspaces = [...workspaces, w]; for (const l of [...registryListeners]) l(); },
        touch: () => { for (const l of [...registryListeners]) l(); },
        tynn: (on: boolean) => { tynn = on; for (const l of [...tynnListeners]) l(); },
        serving: () => { for (const l of [...mcpListeners]) l(); },
        mayWrite: (id: string, parts: readonly ('docs' | 'config')[] = ['docs', 'config']) => { for (const l of [...mayListeners]) l(id, parts); },
        listening: () => registryListeners.size + tynnListeners.size + mcpListeners.size + mayListeners.size,
    };
}

describe('genie-host keeps every workspace\'s agent files (step 2e-2)', () => {
    it('every workspace is synced once at the start, and a registry change with nothing new syncs nothing', async () => {
        const r = rig([{ id: 'tynn', path: '/w/tynn' }, { id: 'genie', path: '/w/genie' }]);
        syncWorkspaceFiles(r.ports);
        await r.settle();
        expect(r.calls.sort()).toEqual(['config /w/genie', 'config /w/tynn', 'docs /w/genie', 'docs /w/tynn']);
        r.calls.length = 0;
        r.touch();
        await r.settle();
        expect(r.calls).toEqual([]);
    });

    it('an earlier Genie’s hook is looked for once in every workspace, also one Genie writes nothing into now', async () => {
        const r = rig([{ id: 'tynn', path: '/w/tynn' }]);
        r.elsewhere.push({ id: 'asleep', path: '/w/asleep' }, { id: 'broken', path: '/w/broken' });
        r.fail.add('hook /w/broken');
        syncWorkspaceFiles(r.ports);
        await r.settle();
        r.touch();
        r.serving();
        await r.settle();
        expect(r.hooks.sort()).toEqual(['/w/asleep', '/w/broken', '/w/tynn']);
        expect(r.calls.filter((c) => !c.endsWith('/w/tynn'))).toEqual([]);
        expect(r.lines).toEqual(['[workspace-files] broken Stop hook: not JSON']);
    });

    it('a workspace added later is synced once, the moment the registry says so', async () => {
        const r = rig([{ id: 'tynn', path: '/w/tynn' }]);
        syncWorkspaceFiles(r.ports);
        await r.settle();
        r.calls.length = 0;
        r.add({ id: 'new', path: '/w/new' });
        r.touch();
        await r.settle();
        expect(r.calls.sort()).toEqual(['config /w/new', 'docs /w/new']);
    });

    it('a Tynn sign-out writes every workspace\'s protocol again and no config', async () => {
        const r = rig([{ id: 'tynn', path: '/w/tynn', project: 'p1' }, { id: 'genie', path: '/w/genie' }], true);
        syncWorkspaceFiles(r.ports);
        await r.settle();
        r.calls.length = 0;
        r.tynn(false);
        await r.settle();
        expect(r.calls.sort()).toEqual(['docs /w/genie', 'docs /w/tynn']);
    });

    it('a Tynn sign-in writes every protocol again, and the config of each Tynn-linked workspace only', async () => {
        const r = rig([{ id: 'tynn', path: '/w/tynn', project: 'p1' }, { id: 'genie', path: '/w/genie' }]);
        syncWorkspaceFiles(r.ports);
        await r.settle();
        r.calls.length = 0;
        r.tynn(true);
        await r.settle();
        expect(r.calls.sort()).toEqual(['config /w/tynn', 'docs /w/genie', 'docs /w/tynn']);
    });

    it('a failed write is said, by workspace, and the others are written; nothing is thrown', async () => {
        const r = rig([{ id: 'tynn', path: '/w/tynn' }, { id: 'flaky', path: '/w/flaky' }, { id: 'genie', path: '/w/genie' }]);
        r.fail.add('docs /w/tynn');
        r.fail.add('config /w/genie');
        syncWorkspaceFiles(r.ports);
        await r.settle();
        expect(r.calls.filter((c) => c.startsWith('docs')).length).toBe(3);
        expect(r.lines.sort()).toEqual([
            '[workspace-files] flaky Cursor: locked',
            '[workspace-files] genie: no endpoint',
            '[workspace-files] tynn protocol: disk full',
        ]);
    });

    it('Genie’s MCP came up after this began: every workspace’s config is written then, by itself (Tynn #1230)', async () => {
        const r = rig([{ id: 'tynn', path: '/w/tynn' }, { id: 'genie', path: '/w/genie' }]);
        r.fail.add('config /w/tynn').add('config /w/genie');
        syncWorkspaceFiles(r.ports);
        await r.settle();
        r.calls.length = 0;
        r.fail.clear();
        r.serving();
        await r.settle();
        expect(r.calls.sort()).toEqual(['config /w/genie', 'config /w/tynn']);
    });

    it('Genie may write into a workspace it wrote nothing into: that one’s protocol and config are written then, and no other’s (Tynn #1231)', async () => {
        const r = rig([{ id: 'tynn', path: '/w/tynn' }, { id: 'genie', path: '/w/genie' }]);
        syncWorkspaceFiles(r.ports);
        await r.settle();
        r.calls.length = 0;
        r.mayWrite('genie');
        r.mayWrite('gone');
        await r.settle();
        expect(r.calls.sort()).toEqual(['config /w/genie', 'docs /w/genie']);
    });

    it('of a workspace Genie may write now, only the part that was held is written', async () => {
        const r = rig([{ id: 'genie', path: '/w/genie' }]);
        syncWorkspaceFiles(r.ports);
        await r.settle();
        r.calls.length = 0;
        r.mayWrite('genie', ['docs']);
        await r.settle();
        r.mayWrite('genie', ['config']);
        await r.settle();
        expect(r.calls).toEqual(['docs /w/genie', 'config /w/genie']);
    });

    it('stopped, it listens to nothing and writes nothing more', async () => {
        const r = rig([{ id: 'tynn', path: '/w/tynn', project: 'p1' }]);
        const stop = syncWorkspaceFiles(r.ports);
        await r.settle();
        expect(r.listening()).toBe(4);
        stop();
        expect(r.listening()).toBe(0);
        r.calls.length = 0;
        r.add({ id: 'new', path: '/w/new' });
        r.tynn(true);
        await r.settle();
        expect(r.calls).toEqual([]);
    });
});

describe('in genie-host', () => {
    it('an earlier hook is looked for in every workspace it has, asleep ones too, under the one writer’s lock', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toMatch(/everyWorkspace: \(\) => hostRegistry\.workspaceStates\(\)/);
        expect(host).toMatch(/removeEarlierHook: \(path\) => withConfig\(path, \(\) => removeEarlierStopHook\(path\)\)/);
    });
});
