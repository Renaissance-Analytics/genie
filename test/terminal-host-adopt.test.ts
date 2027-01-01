import { describe, expect, it } from 'vitest';
import type { ListedPty } from '../src/main/spawn-host-protocol.js';
import { createNativeTerminalPort } from '../src/main/local-terminal-native.js';
import { TerminalHost, type PtyOpened, type PtyPort, type PtySpawnOptions } from '../src/main/terminal-host.js';

/**
 * A NEW WINDOW TAKES BACK ITS OPEN TERMINALS (the host split, P2.1: plan §11a). Under genie-host an interactive shell —
 * a build running in it, an agent's Take Over — keeps running while the window restarts. The new window's terminal host
 * adopts each live one with what it printed, so the panel reopens on it rather than on nothing.
 */

function fakePty() {
    const opened: Array<PtySpawnOptions & { id: string }> = [];
    const data = new Set<(id: string, d: string) => void>();
    const exit = new Set<(id: string, code: number) => void>(), cwd = new Set<(id: string, folder: string) => void>();
    let n = 0;
    const port: PtyPort = {
        open(o) { const id = `t${++n}`; opened.push({ ...o, id }); return { id, pid: 3000 + n, shell: o.command ?? 'bash', scrollback: '' } satisfies PtyOpened; },
        write: () => true,
        resize: () => true,
        kill: () => true,
        scrollback: () => undefined,
        onData: (l) => { data.add(l); return () => data.delete(l); },
        onExit: (l) => { exit.add(l); return () => exit.delete(l); },
        onCwd: (l) => { cwd.add(l); return () => cwd.delete(l); },
    };
    return { port, opened, output: (id: string, d: string) => { for (const l of data) l(id, d); }, exits: (id: string, c: number) => { for (const l of exit) l(id, c); }, cwd: (id: string, folder: string) => { for (const l of cwd) l(id, folder); } };
}

const terminal = (id: string, over: Partial<ListedPty> = {}): ListedPty => ({ id, pid: 5151, tag: { kind: 'terminal', workspaceId: 'ws', shell: 'bash' }, scrollback: '$ npm run build\r\n> vite build\r\n', ...over });

describe('adopting open terminals after a window restart', () => {
    it('an opened terminal carries its tag (what the next window adopts it by)', () => {
        const pty = fakePty();
        const host = new TerminalHost(pty.port);
        host.open({ workspaceId: 'ws', cwd: '/w', command: 'npm test' });
        expect(pty.opened[0]!.tag).toEqual({ kind: 'terminal', workspaceId: 'ws', shell: 'npm test' });
    });

    it('an adopted terminal is listed, its earlier output is what attach replays, and new output follows', () => {
        const pty = fakePty();
        const host = new TerminalHost(pty.port);
        host.adopt(terminal('term_b'));
        expect(host.list()).toEqual([{ id: 'term_b', workspaceId: 'ws', pid: 5151, shell: 'bash' }]);
        pty.output('term_b', 'built in 3.2s\r\n');
        expect(host.attach('term_b')).toEqual({ id: 'term_b', pid: 5151, shell: 'bash', workspaceId: 'ws', scrollback: '$ npm run build\r\n> vite build\r\nbuilt in 3.2s\r\n' });
    });

    it('it ends like any terminal (gone from the list, its output readable as finished); a process pty is not a terminal', () => {
        const pty = fakePty();
        const host = new TerminalHost(pty.port);
        host.adopt(terminal('term_b'));
        host.adopt({ id: 'term_site', pid: 1, tag: { kind: 'process', processId: 'site:shop', workspaceId: 'ws' }, scrollback: '' });
        expect(host.list().map((t) => t.id)).toEqual(['term_b']);
        pty.exits('term_b', 0);
        expect(host.list()).toEqual([]);
        expect(host.finished('term_b')).toEqual({ workspaceId: 'ws', exitCode: 0 });
    });
});

describe('a terminal’s number in its workspace (Tynn #1855)', () => {
    const numbers = (host: TerminalHost) => Object.fromEntries(host.list().map((t) => [t.id, t.number ?? 1]));

    it('is the smallest that is free, its own while it lives, and each workspace counts for itself', () => {
        const host = new TerminalHost(fakePty().port), open = (workspaceId = 'ws') => host.open({ workspaceId, cwd: '/w' }).id;
        const [a, b, c, other] = [open(), open(), open(), open('two')];
        expect(numbers(host)).toEqual({ [a]: 1, [b]: 2, [c]: 3, [other]: 1 });
        host.close(a); expect(numbers(host)).toEqual({ [b]: 2, [c]: 3, [other]: 1 });
        const d = open(); expect(numbers(host)).toEqual({ [b]: 2, [c]: 3, [other]: 1, [d]: 1 });
    });

    it('is told to a window on this computer, from the same list', async () => {
        const host = new TerminalHost(fakePty().port), port = createNativeTerminalPort({ terminals: () => host, workspaces: () => [{ id: 'ws', path: '/w' }], trackCwd: () => false, environment: () => ({}), freshSnapshot: async () => null, openError: () => {} });
        for (const workspaceId of ['ws', 'two', 'ws', 'ws']) host.open({ workspaceId, cwd: '/w' });
        expect((await port.invoke('list', ['ws']) as { number?: number }[]).map((t) => t.number)).toEqual([1, 2, 3]);
    });

    it('goes with the folder it was started in, until its shell says another; found again after a start of the host it has none', async () => {
        const pty = fakePty(), host = new TerminalHost(pty.port), again = new TerminalHost(fakePty().port); let now = host;
        const port = createNativeTerminalPort({ terminals: () => now, workspaces: () => [{ id: 'ws', path: '/w/shop' }], trackCwd: () => true, environment: () => ({}), freshSnapshot: async () => null, openError: () => {} });
        // An agent starts a server in a folder of its own; then the person opens one.
        const server = host.open({ workspaceId: 'ws', cwd: '/w/shop/web', command: 'npm run dev' }).id;
        const mine = (await port.invoke('open', ['ws']) as { id: string }).id;
        const said = async () => Object.fromEntries((await port.invoke('list', ['ws']) as { id: string; folder?: string; path?: string; started?: true }[]).map(({ id, folder, path, started }) => [id, [folder, path, started]]));
        expect(await said()).toEqual({ [server]: ['shop/web', '/w/shop/web', true], [mine]: ['shop', '/w/shop', true] });
        pty.cwd(mine, '/w/shop/api'); expect((await said())[mine]).toEqual(['shop/api', '/w/shop/api', undefined]);
        // The next one opens where the person was last, and says so before its shell does.
        const next = (await port.invoke('open', ['ws']) as { id: string }).id; expect((await said())[next]).toEqual(['shop/api', '/w/shop/api', true]);
        again.adopt(terminal(server, { tag: { kind: 'terminal', workspaceId: 'ws', shell: 'npm run dev' } })); now = again;
        expect(await said()).toEqual({ [server]: [undefined, undefined, undefined] });
    });

    it('is the same after genie-host has started again; one opened before there were numbers gets a free one', () => {
        const before = fakePty(), first = new TerminalHost(before.port);
        const ids = [0, 1, 2].map(() => first.open({ workspaceId: 'ws', cwd: '/w' }).id);
        const listed = ids.map((id, i) => terminal(id, { tag: before.opened[i]!.tag! }));
        const again = new TerminalHost(fakePty().port);
        // Its first has ended meanwhile, and two of an older Genie are found with them.
        for (const pty of [listed[1]!, listed[2]!, terminal('old_1'), terminal('old_2')]) again.adopt(pty);
        expect(numbers(again)).toEqual({ [ids[1]!]: 2, [ids[2]!]: 3, old_1: 1, old_2: 4 });
    });
});
