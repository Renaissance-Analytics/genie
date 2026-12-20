import { describe, expect, it } from 'vitest';
import { parseTabs, serializeTabs } from '../src/core/workspace-tabs.js';
import { TerminalHost, type PtyPort, type TerminalOptions } from '../src/main/terminal-host.js';
import { holdTerminals, reopenHeldTerminals, type MoveTerminalPorts } from '../src/main/workspace-move-terminals.js';

/**
 * MOVE WORKSPACE: THE TERMINALS COME BACK (Tynn #1140, issue #827; the owner: everything keeps working after a move).
 *
 * The move hibernates the workspace, which closes its terminals. What each one was is read first (holdTerminals): where it
 * was opened and how (a person's shell, an agent's, Genie's own), and the folder its shell last reported. After the switch
 * (or a rollback) the wake reopens each in its folder carried to the new path, and a designed tab that showed one shows the
 * reopened one in the same cell. The terminal host keeps how each was opened for this, never its environment (an agent's
 * `manageTerminals list` reads these records, and an environment carries tokens).
 *
 * Fixtures name no person.
 */

function pty() {
    let cwdListener: ((id: string, cwd: string) => void) | null = null;
    let n = 0;
    const opened: TerminalOptions[] = [];
    const port: PtyPort = {
        open: (o) => { opened.push(o as TerminalOptions); return { id: `pty_${++n}`, pid: n, shell: o.command ?? '/bin/bash', scrollback: '' }; },
        write: () => true,
        resize: () => true,
        kill: () => true,
        scrollback: () => '',
        onData: () => () => {},
        onExit: () => () => {},
        onCwd: (l) => { cwdListener = l; return () => { cwdListener = null; }; },
    };
    return { port, opened, cwd: (id: string, path: string) => cwdListener?.(id, path) };
}

describe('the terminal host remembers how each terminal was opened', () => {
    it('its folder, its command, whose it is and whether it counts; never its environment', () => {
        const f = pty();
        const host = new TerminalHost(f.port);
        const a = host.open({ workspaceId: 'orbit', cwd: '/srv/work/orbit', personal: true, env: { DB_PASSWORD: 'x', GENIE_MCP_TOKEN: 'y' } });
        const b = host.open({ workspaceId: 'orbit', cwd: '/srv/work/orbit/app', command: 'npm run build', shell: true });
        const c = host.open({ workspaceId: 'orbit', cwd: '/srv/work/orbit', command: 'claude', personal: true, limited: false });
        const spec = (id: string) => host.list().find((t) => t.id === id)?.spec;
        expect(spec(a.id)).toEqual({ cwd: '/srv/work/orbit', personal: true, limited: true });
        expect(spec(b.id)).toEqual({ cwd: '/srv/work/orbit/app', command: 'npm run build', limited: true });
        expect(spec(c.id)).toEqual({ cwd: '/srv/work/orbit', command: 'claude', personal: true, limited: false });
        expect(JSON.stringify(host.list())).not.toMatch(/DB_PASSWORD|GENIE_MCP_TOKEN/);
    });
});

function ports(host: TerminalHost, tabs: string | null) {
    const writes: string[] = [];
    let raw = tabs;
    const p: MoveTerminalPorts = {
        list: () => host.list(),
        open: async (o) => host.open(o),
        envFor: (workspaceId, personal) => ({ WHO: `${workspaceId}:${personal ? 'person' : 'agent'}` }),
        tabs: { read: () => raw, write: async (_ws, next) => { writes.push(next); raw = next; } },
    };
    return { p, writes, raw: () => raw };
}

describe('held, then reopened in the new folder', () => {
    it('each in its carried folder, as the same kind of shell; the tab cell follows; the notes say what was not reopened', async () => {
        const f = pty();
        const host = new TerminalHost(f.port);
        const a = host.open({ workspaceId: 'orbit', cwd: '/srv/work/orbit', personal: true });
        const b = host.open({ workspaceId: 'orbit', cwd: '/srv/work/orbit', command: 'npm run build', shell: true });
        host.open({ workspaceId: 'orbit', cwd: '/srv/work/orbit', command: 'claude', personal: true, limited: false });
        host.open({ workspaceId: 'ledger', cwd: '/srv/work/ledger', personal: true });
        f.cwd(a.id, '/srv/work/orbit/repos/app');
        const tabs = serializeTabs({ tabs: [{ id: 'dev', name: 'Dev', layout: 'columns-2', cells: [{ kind: 'terminal', ref: a.id }, { kind: 'terminal', ref: b.id }] }] });
        const k = ports(host, tabs);

        const held = holdTerminals(k.p, 'orbit');
        expect(held.map((t) => t.id)).toHaveLength(3);
        // The hibernation closes them.
        host.closeWorkspace('orbit');
        f.opened.length = 0;
        const lines: string[] = [];
        const notes = await reopenHeldTerminals(k.p, 'orbit', held, { from: '/srv/work/orbit', to: '/mnt/big/orbit', caseInsensitive: false, log: (l) => lines.push(l) });

        expect(f.opened.map((o) => ({ cwd: o.cwd, command: o.command, personal: o.personal === true }))).toEqual([
            { cwd: '/mnt/big/orbit/repos/app', command: undefined, personal: true },
            { cwd: '/mnt/big/orbit', command: undefined, personal: false },
        ]);
        expect(f.opened.map((o) => o.env)).toEqual([{ WHO: 'orbit:person' }, { WHO: 'orbit:agent' }]);
        const reopened = host.list().filter((t) => t.workspaceId === 'orbit').map((t) => t.id);
        expect(reopened).toHaveLength(2);
        expect(parseTabs(k.raw()!).tabs[0]!.cells).toEqual([{ kind: 'terminal', ref: reopened[0] }, { kind: 'terminal', ref: reopened[1] }]);
        expect(k.writes).toHaveLength(1);
        expect(notes.join(' ')).toMatch(/npm run build/);
        expect(notes.join(' ')).toMatch(/Take Over/);
        // The log names each, old to new, and where (the gate row reads it).
        expect(lines[0]).toBe(`terminal ${a.id} reopened as ${reopened[0]} in /mnt/big/orbit/repos/app (it was in /srv/work/orbit/repos/app)`);
        // Another workspace's terminal was never touched.
        expect(host.list().filter((t) => t.workspaceId === 'ledger')).toHaveLength(1);
    });

    it('a terminal that cannot be opened again is said; the others still open; tabs with nothing to change are not written', async () => {
        const f = pty();
        const host = new TerminalHost(f.port);
        host.open({ workspaceId: 'orbit', cwd: '/srv/work/orbit', personal: true });
        host.open({ workspaceId: 'orbit', cwd: '/srv/work/orbit', personal: true });
        const k = ports(host, null);
        const held = holdTerminals(k.p, 'orbit');
        host.closeWorkspace('orbit');
        let n = 0;
        const p: MoveTerminalPorts = { ...k.p, open: async (o) => { if (++n === 1) throw new Error('the terminal limit (1) is reached'); return host.open(o); } };
        const notes = await reopenHeldTerminals(p, 'orbit', held, { from: '/srv/work/orbit', to: '/mnt/big/orbit', caseInsensitive: false });
        expect(notes.join(' ')).toMatch(/limit/);
        expect(host.list().filter((t) => t.workspaceId === 'orbit')).toHaveLength(1);
        expect(k.writes).toEqual([]);
    });
});
