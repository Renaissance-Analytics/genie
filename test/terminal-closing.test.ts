import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fancyTermPort, type HostBackend } from '../src/main/fancy-term-port.js';
import type { SpawnChannel, SpawnFrame } from '../src/main/spawn-host-protocol.js';
import { serveSpawnHost } from '../src/main/spawn-host-server.js';
import { CLOSING_LAST_MS, CLOSING_LIMIT_MS, CLOSING_PRESS_MS, CLOSING_SIGNAL_MS, closingPorts, parseProcessStat, type ClosingPorts, type ProcessSeen } from '../src/main/terminal-closing.js';
import { TerminalHost } from '../src/main/terminal-host.js';

/**
 * CODEX GETS TO CLOSE PROPERLY WHEN ITS TERMINAL IS CLOSED ON LINUX (Tynn #1310): the rule, the limit, several at once and
 * errors, over a made-up machine. The real background process and a real shell: terminal-closing-real.test.ts.
 */

type Machine = ReturnType<typeof machine>;
type Process = { -readonly [K in keyof ProcessSeen]: ProcessSeen[K] } & { program: string };

/** A machine's processes, and an engine whose ptys are helpers with a shell under them. */
function machine() {
    const table = new Map<number, Process>();
    const log: string[] = [];
    const exits = new Set<(id: string, payload: { exitCode: number }) => void>();
    const roots = new Map<string, number>();
    /** How many presses each Codex needs; absent = it never quits. */
    const presses = new Map<number, number>();
    let next = 100, unreadable = false;
    const onSignal: { now: ((pid: number, signal: string) => void) | null } = { now: null };
    const add = (p: Partial<Process> & { ppid: number }): Process => {
        const pid = p.pid ?? (next += 1);
        const full: Process = { pid, start: `s${pid}`, comm: 'x', state: 'S', pgid: pid, sid: pid, tpgid: -1, program: p.comm ?? 'x', ...p };
        table.set(pid, full);
        return full;
    };
    const backend: HostBackend = {
        create: (o) => {
            const helper = add({ ppid: 1, comm: 'fancy-pty-helpe', sid: 1 });
            const shell = add({ ppid: helper.pid, comm: 'bash' });
            shell.tpgid = shell.pgid;
            roots.set(o.id, helper.pid);
            return { id: o.id, pid: helper.pid, shell: '/bin/bash', existing: false, scrollback: '' };
        },
        write: (id, data) => {
            if (!roots.has(id)) return false;
            log.push(`write ${JSON.stringify(data)}`);
            const shell = shellOf(id), front = [...table.values()].find((p) => p.ppid === shell.pid && p.pgid === shell.tpgid);
            const left = front === undefined ? undefined : presses.get(front.pid);
            if (data === '\x03' && front !== undefined && left !== undefined) { if (left <= 1) front.state = 'Z'; else presses.set(front.pid, left - 1); }
            return true;
        },
        resize: (id) => roots.has(id),
        kill: (id) => {
            const root = roots.get(id);
            if (root === undefined) return false;
            log.push(`end ${[...table.values()].some((p) => p.ppid === shellOf(id).pid && p.comm === 'codex' && p.state !== 'Z') ? 'with Codex there' : 'without Codex'}`);
            roots.delete(id);
            const gone = [root, ...[...table.values()].filter((p) => p.ppid === root).map((p) => p.pid)];
            for (const pid of [...table.values()].filter((p) => gone.includes(p.ppid)).map((p) => p.pid).concat(gone)) table.delete(pid);
            for (const l of exits) l(id, { exitCode: 0 });
            return true;
        },
        getScrollback: (id) => (roots.has(id) ? 'text' : undefined),
        isLive: (id) => roots.has(id),
        on: ((event: string, l: (id: string, payload: { exitCode: number }) => void) => { if (event === 'exit') exits.add(l); }) as HostBackend['on'],
    };
    const shellOf = (id: string): Process => [...table.values()].find((p) => p.ppid === roots.get(id))!;
    const ports: ClosingPorts = {
        all: () => { if (unreadable) throw new Error('no list'); return [...table.values()].map((p) => ({ ...p })); },
        one: (pid) => { const p = table.get(pid); return p === undefined ? null : { ...p }; },
        program: (pid) => table.get(pid)?.program ?? '',
        signal: (pid, signal) => {
            log.push(signal);
            const p = table.get(pid);
            if (p === undefined) throw new Error('ESRCH');
            p.state = signal === 'SIGSTOP' ? 'T' : 'S';
            onSignal.now?.(pid, signal);
        },
    };
    const port = fancyTermPort(backend, { defaultShell: () => ({ command: '/bin/bash', args: [] }), platform: 'linux', lookup: { platform: 'linux', env: { PATH: '/bin' }, isFile: () => true }, closing: ports });
    /** A terminal with Codex typed at its prompt, which quits at the `quits`th press (`null`: never). */
    const withCodex = (quits: number | null = 2): { id: string; shell: Process; codex: Process } => {
        const { id } = port.open({ cwd: '/w' });
        const shell = shellOf(id), codex = add({ ppid: shell.pid, comm: 'codex', sid: shell.sid });
        codex.tpgid = shell.tpgid = codex.pgid;
        if (quits !== null) presses.set(codex.pid, quits);
        return { id, shell, codex };
    };
    return { table, log, ports, port, backend, add, withCodex, shellOf, onSignal, unreadable: () => { unreadable = true; }, stopped: () => [...table.values()].filter((p) => p.state === 'T') };
}

/** Closed at once: nothing held, nothing pressed. */
const AT_ONCE = ['end with Codex there'];

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Codex typed at the prompt gets to quit before its terminal ends', () => {
    for (const program of ['bash', 'zsh']) it(`${program}: the shell is held, Ctrl-C until Codex is gone, then the terminal ends`, async () => {
        const m = machine(), { id, shell } = m.withCodex(2);
        shell.program = program;
        expect(m.port.kill(id)).toBe(true);
        await vi.runAllTimersAsync();
        expect(m.log).toEqual(['SIGSTOP', 'write "\\u0003"', 'write "\\u0003"', 'end without Codex']);
        expect(m.table.size).toBe(0);
    });

    it('Codex that does not quit: the terminal ends at the limit, as it does today', async () => {
        const m = machine(), { id } = m.withCodex(null);
        m.port.kill(id);
        await vi.advanceTimersByTimeAsync(CLOSING_LIMIT_MS - 50);
        expect(m.log).not.toContain('end with Codex there');
        await vi.advanceTimersByTimeAsync(100);
        expect(m.log.at(-1)).toBe('end with Codex there');
        expect(m.table.size).toBe(0);
    });

    it('gone for everyone at once: not live, takes no typing and no size, and a second close finds nothing', async () => {
        const m = machine(), { id } = m.withCodex(3);
        expect(m.port.isLive?.(id)).toBe(true);
        m.port.kill(id);
        await vi.advanceTimersByTimeAsync(50);
        const before = [...m.log];
        expect([m.port.isLive?.(id), m.port.write(id, 'x'), m.port.resize(id, 80, 24), m.port.kill(id)]).toEqual([false, false, false, false]);
        expect(m.log).toEqual(before);
        await vi.runAllTimersAsync();
        expect(m.log.filter((l) => l.startsWith('end'))).toEqual(['end without Codex']);
    });
});

describe('anything else closes at once', () => {
    const rows: Array<[string, (m: Machine, t: ReturnType<Machine['withCodex']>) => void]> = [
        ['another program in front', (_m, t) => { t.codex.comm = 'vim'; }],
        ['a job beside Codex', (m, t) => { m.add({ ppid: t.shell.pid, comm: 'sleep', sid: t.shell.sid }); }],
        ['Codex in the background, the prompt in front', (_m, t) => { t.shell.tpgid = t.shell.pgid; }],
        ['Codex in the shell\'s own group', (_m, t) => { t.codex.pgid = t.shell.tpgid = t.shell.pgid; }],
        ['another group in front than Codex', (_m, t) => { t.shell.tpgid = 9_999; }],
        ['Codex started by a script', (m, t) => { const script = m.add({ ppid: t.shell.pid, comm: 'run.sh', pgid: t.codex.pgid, sid: t.shell.sid }); t.codex.ppid = script.pid; }],
        ['a shell Genie does not know', (_m, t) => { t.shell.program = 'fish'; }],
        ['a shell whose program cannot be read', (_m, t) => { t.shell.program = ''; }],
        ['processes that cannot be listed', (m) => { m.unreadable(); }],
    ];
    for (const [name, change] of rows) it(name, async () => {
        const m = machine(), t = m.withCodex(1);
        change(m, t);
        expect(m.port.kill(t.id)).toBe(true);
        expect(m.log.map((l) => l.replace('without', 'with').replace(/with Codex.*/, 'with Codex there'))).toEqual(AT_ONCE);
        await vi.runAllTimersAsync();
        expect(m.log).toHaveLength(1);
    });

    it('a job that already ended is no job', async () => {
        const m = machine(), t = m.withCodex(1);
        m.add({ ppid: t.shell.pid, comm: 'sleep', state: 'Z' });
        m.port.kill(t.id);
        await vi.runAllTimersAsync();
        expect(m.log.at(-1)).toBe('end without Codex');
    });

    it('off Linux no terminal closes this way', () => {
        expect([closingPorts('win32'), closingPorts('darwin')]).toEqual([null, null]);
        expect(closingPorts('linux')).not.toBeNull();
    });
});

describe('looked at again', () => {
    it('another process has the shell\'s number by now: it is never held', async () => {
        const m = machine(), { id, shell } = m.withCodex(1);
        const one = m.ports.one;
        m.ports.one = (pid) => { const p = one(pid); return p !== null && pid === shell.pid ? { ...p, start: 'later' } : p; };
        m.port.kill(id);
        await vi.runAllTimersAsync();
        expect(m.log).toEqual(AT_ONCE);
    });

    it('a job that appeared before the shell was held: it goes on and the terminal closes as today, with no Ctrl-C', async () => {
        const m = machine(), { id, shell } = m.withCodex(1);
        m.onSignal.now = (_pid, signal) => { if (signal === 'SIGSTOP') m.add({ ppid: shell.pid, comm: 'sleep' }); };
        m.port.kill(id);
        await vi.runAllTimersAsync();
        expect(m.log).toEqual(['SIGSTOP', 'SIGCONT', 'end with Codex there']);
    });

    it('another Codex has its number by then: the same', async () => {
        const m = machine(), { id, codex } = m.withCodex(1);
        m.onSignal.now = (_pid, signal) => { if (signal === 'SIGSTOP') codex.start = 'later'; };
        m.port.kill(id);
        await vi.runAllTimersAsync();
        expect(m.log).toEqual(['SIGSTOP', 'SIGCONT', 'end with Codex there']);
    });

    it('a shell that does not stop: no Ctrl-C, and it goes on', async () => {
        const m = machine(), { id, shell } = m.withCodex(1);
        m.onSignal.now = () => { shell.state = 'S'; };
        m.port.kill(id);
        await vi.runAllTimersAsync();
        expect(m.log).toEqual(['SIGSTOP', 'SIGCONT', 'end with Codex there']);
    });
});

describe('whatever fails, the terminal ends and the shell is let go', () => {
    it('writing to the terminal fails', async () => {
        const said = vi.spyOn(console, 'error').mockImplementation(() => {});
        const m = machine(), { id } = m.withCodex(null);
        m.backend.write = () => { throw new Error('no write'); };
        m.port.kill(id);
        await vi.runAllTimersAsync();
        expect(m.log).toEqual(['SIGSTOP', 'end with Codex there']);
        expect(m.stopped()).toEqual([]);
        expect(said.mock.calls.flat().join(' ')).toContain('no write');
    });

    it('the terminal\'s end does not take the shell with it: the shell goes on', async () => {
        const m = machine(), { id } = m.withCodex(1);
        m.backend.kill = () => { m.log.push('end, the shell stays'); return true; };
        m.port.kill(id);
        await vi.runAllTimersAsync();
        expect(m.log).toEqual(['SIGSTOP', 'write "\\u0003"', 'end, the shell stays', 'SIGCONT']);
        expect(m.stopped()).toEqual([]);
    });

    it('the terminal\'s end fails: the shell goes on', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const m = machine(), { id } = m.withCodex(1);
        m.backend.kill = () => { throw new Error('no end'); };
        m.port.kill(id);
        await vi.runAllTimersAsync();
        expect(m.log.at(-1)).toBe('SIGCONT');
        expect(m.stopped()).toEqual([]);
    });
});

describe('several terminals: one wait for all', () => {
    it('ten that never quit end together, inside what the process that holds them is given (3 s)', async () => {
        const m = machine();
        const ids = Array.from({ length: 10 }, () => m.withCodex(null).id);
        const from = Date.now();
        for (const id of ids) m.port.kill(id);
        let after = -1;
        void m.port.settled?.(CLOSING_LAST_MS).then(() => { after = Date.now() - from; });
        await vi.runAllTimersAsync();
        expect(m.table.size).toBe(0);
        expect(after).toBeGreaterThanOrEqual(CLOSING_LAST_MS - 50);
        expect(after).toBeLessThanOrEqual(CLOSING_LAST_MS + 50);
        // The signal's time after it and the 100 ms before that process exits.
        expect(CLOSING_LAST_MS + CLOSING_SIGNAL_MS + 100).toBeLessThan(3_000);
    });

    it('Codex fits in that time in any state: up to three presses, and the 2 s it takes to close after the last (measured)', () => {
        expect(2 * CLOSING_PRESS_MS + 2_000).toBeLessThan(CLOSING_LAST_MS);
    });

    it('with nothing to wait for there is no wait', async () => {
        const m = machine(), { id } = m.port.open({ cwd: '/w' }), from = Date.now();
        m.port.kill(id);
        await m.port.settled?.(CLOSING_LAST_MS);
        expect(Date.now() - from).toBe(0);
    });
});

describe('each way of closing, over the wire', () => {
    function overTheWire() {
        const m = machine(), frames: SpawnFrame[] = [];
        let receive: (f: SpawnFrame) => void = () => {};
        const channel: SpawnChannel = { send: (f) => { frames.push(f); }, onFrame: (l) => { receive = l; }, onClose: () => {} };
        const served = serveSpawnHost(channel, { exec: () => Promise.reject(new Error('none')), stream: () => ({ stop() {} }), pty: m.port });
        const call = (method: Extract<SpawnFrame, { kind: 'call' }>['method'], args: unknown[], id = 0): void => receive({ kind: 'call', id, method, args });
        /** `term` opened by the window's id, with Codex in it. */
        const codexIn = (term: string): void => {
            call('pty.open', [term, { cwd: '/w' }, { kind: 'terminal', workspaceId: 'ws' }]);
            const shell = [...m.table.values()].filter((p) => p.comm === 'bash').at(-1)!, codex = m.add({ ppid: shell.pid, comm: 'codex' });
            shell.tpgid = codex.pgid;
        };
        const listed = (): unknown[] => { call('pty.list', [], 7); return ((frames.at(-1) as { value: Array<{ id: string }> }).value).map((p) => p.id); };
        return { m, served, call, codexIn, listed, frames };
    }

    it('a terminal closed is gone from the list at once, and one opened during the wait is a new one that stays', async () => {
        const w = overTheWire();
        w.codexIn('a');
        w.call('pty.kill', ['a']);
        expect(w.m.log).toEqual(['SIGSTOP']);
        expect(w.listed()).toEqual([]);
        w.call('pty.open', ['a', { cwd: '/w' }, { kind: 'terminal', workspaceId: 'ws' }]);
        expect(w.listed()).toEqual(['a']);
        await vi.runAllTimersAsync();
        expect(w.listed()).toEqual(['a']);
        expect(w.frames.filter((f) => f.kind === 'event' && f.channel === 'pty.exit')).toEqual([]);
        expect([...w.m.table.values()].map((p) => p.comm)).toEqual(['fancy-pty-helpe', 'bash']);
    });

    for (const [name, end] of [
        ['the shutdown', (w: ReturnType<typeof overTheWire>) => w.call('host.shutdown', [])],
        ['Genie gone', (w: ReturnType<typeof overTheWire>) => w.served.killAll()],
    ] as const) it(`${name}: every terminal is closed this way, the one closed just before too`, async () => {
        const w = overTheWire();
        for (const t of ['a', 'b', 'c']) w.codexIn(t);
        w.call('pty.kill', ['a']);
        end(w);
        expect(w.m.stopped()).toHaveLength(3);
        await vi.runAllTimersAsync();
        expect(w.m.table.size).toBe(0);
    });

    it('a workspace closed and all closed go through the same place', async () => {
        const m = machine(), host = new TerminalHost(m.port);
        for (const workspaceId of ['one', 'two']) {
            const { id } = host.open({ workspaceId, cwd: '/w' }), shell = m.shellOf(id);
            shell.tpgid = m.add({ ppid: shell.pid, comm: 'codex' }).pgid;
        }
        host.closeWorkspace('one');
        expect(m.stopped()).toHaveLength(1);
        host.closeAll();
        expect(m.stopped()).toHaveLength(2);
        expect(host.list()).toEqual([]);
        await vi.runAllTimersAsync();
        expect(m.table.size).toBe(0);
    });
});

describe('a process as Linux tells it', () => {
    it('a name with spaces and brackets does not move the fields', () => {
        const rest = 'S 10 42 42 34816 77 4194304 1 2 3 4 5 6 7 8 20 0 1 0 987654 1000 200';
        expect(parseProcessStat(`42 (a) b (c)) ${rest}`)).toEqual({ pid: 42, comm: 'a) b (c)', state: 'S', ppid: 10, pgid: 42, sid: 42, tpgid: 77, start: '987654' });
        expect([parseProcessStat(''), parseProcessStat('42 (x) S 1')]).toEqual([null, null]);
    });
});
