import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fancyTermPort, type HostBackend } from '../src/main/fancy-term-port.js';
import { TerminalHost } from '../src/main/terminal-host.js';

/**
 * THE ADAPTER between Genie's narrow `PtyPort` and `fancy-term-host`'s `PtyBackend`.
 *
 * The backend is injected here, so this proves the MAPPING — ids, commands, events, the
 * `false` answers — without a pty. Whether a real shell actually starts and echoes is
 * `npm run verify:terminal`, which runs in the test VM against the real engine. A fake can
 * prove the plumbing and can never prove that node-pty loads.
 */

function fakeBackend() {
    const created: Array<Record<string, unknown>> = [];
    const written: Array<{ id: string; data: string }> = [];
    const resized: Array<{ id: string; cols: number; rows: number }> = [];
    const killed: string[] = [];
    const live = new Set<string>();
    const listeners: Record<string, Array<(...a: unknown[]) => void>> = { data: [], exit: [], cwd: [] };

    const backend: HostBackend = {
        create: (opts) => {
            created.push(opts as unknown as Record<string, unknown>);
            live.add(opts.id);
            return { id: opts.id, pid: 5000 + created.length, shell: opts.shell ?? '/bin/sh', existing: false, scrollback: '' };
        },
        write: (id, data) => { if (!live.has(id)) return false; written.push({ id, data }); return true; },
        resize: (id, cols, rows) => { if (!live.has(id)) return false; resized.push({ id, cols, rows }); return true; },
        kill: (id) => { if (!live.has(id)) return false; killed.push(id); live.delete(id); return true; },
        getScrollback: (id) => (live.has(id) ? `scrollback:${id}` : undefined),
        on: ((event: string, listener: (...a: unknown[]) => void) => {
            listeners[event]?.push(listener);
            return backend;
        }) as HostBackend['on'],
    };

    return {
        backend,
        created,
        written,
        resized,
        killed,
        emitData: (id: string, data: string) => listeners['data']?.forEach((l) => l(id, data)),
        emitExit: (id: string, exitCode: number) => listeners['exit']?.forEach((l) => l(id, { exitCode })),
        emitCwd: (id: string, cwd: string) => listeners['cwd']?.forEach((l) => l(id, cwd)),
        cwdSubscriptions: () => listeners['cwd']?.length ?? 0,
    };
}

function streamProducer() {
    const fixture = fakeBackend();
    fixture.backend.getScrollback = () => undefined;
    const port = fancyTermPort(fixture.backend, { defaultShell: () => ({ command: '/synthetic/shell', args: [] }), platform: 'linux', lookup: { platform: 'linux', env: { PATH: '/synthetic' }, isFile: () => true } });
    return { ...fixture, port };
}
describe('P4 native-local emergency producer positions', () => {
    it('a quiet terminal has a real producer epoch and zero offset before first output, through TerminalHost', async () => {
        const f = streamProducer(), host = new TerminalHost(f.port);
        const opened = await host.openReady({ workspaceId: 'work', cwd: '/synthetic', personal: true });
        expect(host.streamSnapshot(opened.id)).toEqual({ id: opened.id, tail: '', epoch: expect.any(String), endOffset: 0 });
        expect(f.port.position?.('not-created')).toBeNull(); host.closeAll();
    });
    it('counts actual UTF16 output once across multiple listeners and while no pane listens', () => {
        const f = streamProducer(), opened = f.port.open({ cwd: '/synthetic' }), a: unknown[][] = [], b: unknown[][] = [];
        const offA = f.port.onData((...args) => a.push(args)), offB = f.port.onData((...args) => b.push(args));
        const first = 'A' + String.fromCharCode(0xd800), second = String.fromCharCode(0xdc00) + '\u001b';
        f.emitData(opened.id, first); f.emitData(opened.id, second);
        expect(a).toEqual(b); expect(a.map(event => event[2])).toEqual([{ epoch: expect.any(String), offset: 0, endOffset: first.length }, { epoch: expect.any(String), offset: first.length, endOffset: first.length + second.length }]);
        const epoch = f.port.position?.(opened.id)?.epoch;
        offA(); offB(); f.emitData(opened.id, 'unwatched');
        expect(f.port.position?.(opened.id)).toEqual({ epoch, endOffset: first.length + second.length + 'unwatched'.length });
        expect(a).toHaveLength(2); expect(b).toHaveLength(2);
    });
    it('mints the producer before reentrant backend-create output, without resetting the first bytes', () => {
        const f = streamProducer(), create = f.backend.create.bind(f.backend);
        f.backend.create = options => { const opened = create(options); f.emitData(opened.id, 'during-create'); return opened; };
        const opened = f.port.open({ cwd: '/synthetic' });
        expect(f.port.position?.(opened.id)).toEqual({ epoch: expect.any(String), endOffset: 'during-create'.length });
    });
    it('exit carries the producer final offset after the final flush and releases its counter', () => {
        const f = streamProducer(), opened = f.port.open({ cwd: '/synthetic' }), events: unknown[][] = [];
        f.port.onData((...args) => events.push(['data', ...args])); f.port.onExit((...args) => events.push(['exit', ...args]));
        f.emitData(opened.id, 'last🧪'); f.emitExit(opened.id, 7);
        expect(events).toEqual([['data', opened.id, 'last🧪', { epoch: expect.any(String), offset: 0, endOffset: 'last🧪'.length }], ['exit', opened.id, 7, { epoch: expect.any(String), endOffset: 'last🧪'.length }]]);
        expect(f.port.position?.(opened.id)).toBeNull();
    });
    it('an adopted/unknown producer stays unknown rather than inferring zero or a scrollback length', () => {
        const f = streamProducer(); f.emitData('older-producer', 'unknown-history');
        expect(f.port.position?.('older-producer')).toBeNull();
    });
    it('a failed backend create releases the minted counter', () => {
        const f = streamProducer(); let id = '';
        f.backend.create = options => { id = options.id; throw new Error('synthetic backend failure'); };
        expect(() => f.port.open({ cwd: '/synthetic' })).toThrow('synthetic backend failure');
        expect(f.port.position?.(id)).toBeNull();
    });
});

describe('opening', () => {
    it('mints an id the engine can key on, and returns what the engine reported', () => {
        const f = fakeBackend();
        const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: '/bin/bash', args: ['-l'] }) });

        const opened = port.open({ cwd: '/repo' });

        // `fancy-term-host` keys the pty on a caller-chosen id ("stable id chosen by the
        // renderer"); the port chooses it so the host never has to.
        expect(opened.id).toMatch(/^term_[0-9a-f-]{8,}$/);
        expect(f.created[0]).toMatchObject({ id: opened.id, cwd: '/repo' });
        expect(opened.pid).toBe(5001);
    });

    it('runs the user’s DEFAULT shell when no command is given', () => {
        /**
         * `+terminal` names no command, and the engine already knows how to find the login
         * shell per platform. Inventing one here is how a build spawns `/bin/sh` for somebody
         * whose shell is fish — so the resolver is the engine's, injected for the test.
         */
        const f = fakeBackend();
        const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: '/usr/bin/fish', args: ['-l'] }) });

        port.open({ cwd: '/repo' });

        expect(f.created[0]).toMatchObject({ shell: '/usr/bin/fish', args: ['-l'] });
    });

    it('parses a COMMAND into the shell and its args', () => {
        const f = fakeBackend();
        const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }), platform: 'linux' });

        port.open({ cwd: '/repo', command: 'npm test --filter=Challenge' });

        expect(f.created[0]).toMatchObject({ shell: 'npm', args: ['test', '--filter=Challenge'] });
    });

    it('passes the initial size through', () => {
        const f = fakeBackend();
        const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }) });

        port.open({ cwd: '/repo', cols: 120, rows: 30 });

        expect(f.created[0]).toMatchObject({ cols: 120, rows: 30 });
    });

    it('gives every terminal its own id', () => {
        // COUNTED: two opens, two distinct ids. A port that reused an id would make the second
        // terminal "join" the first — the engine's `existing: true` path — silently.
        const f = fakeBackend();
        const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }) });

        const ids = [port.open({ cwd: '/a' }).id, port.open({ cwd: '/b' }).id];

        expect(new Set(ids).size).toBe(2);
    });
});

describe('using', () => {
    it('writes, resizes, reads scrollback and kills through the engine', () => {
        const f = fakeBackend();
        const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }) });
        const { id } = port.open({ cwd: '/repo' });

        expect(port.write(id, 'ls\r')).toBe(true);
        expect(port.resize(id, 100, 40)).toBe(true);
        expect(port.scrollback(id)).toBe(`scrollback:${id}`);
        expect(port.kill(id)).toBe(true);

        expect(f.written).toEqual([{ id, data: 'ls\r' }]);
        expect(f.resized).toEqual([{ id, cols: 100, rows: 40 }]);
        expect(f.killed).toEqual([id]);
    });

    it('answers false for an id the engine does not have, rather than throwing', () => {
        const f = fakeBackend();
        const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }) });

        expect(port.write('term_nope', 'x')).toBe(false);
        expect(port.resize('term_nope', 1, 1)).toBe(false);
        expect(port.kill('term_nope')).toBe(false);
        expect(port.scrollback('term_nope')).toBeUndefined();
    });
});

describe('events', () => {
    it('forwards output with the terminal id', () => {
        const f = fakeBackend();
        const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }) });
        const seen: Array<[string, string]> = [];
        port.onData((id, data) => seen.push([id, data]));

        f.emitData('term_1', 'hello');

        expect(seen).toEqual([['term_1', 'hello']]);
    });

    it('forwards exit as a plain exit code', () => {
        // The engine reports `{ exitCode, signal? }`; Genie's port wants the code. Flattening
        // here keeps the host ignorant of the engine's payload shape.
        const f = fakeBackend();
        const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }) });
        const seen: Array<[string, number]> = [];
        port.onExit((id, code) => seen.push([id, code]));

        f.emitExit('term_1', 3);

        expect(seen).toEqual([['term_1', 3]]);
    });

    it('stops forwarding after unsubscribe', () => {
        const f = fakeBackend();
        const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }) });
        const seen: string[] = [];
        const stop = port.onData((_id, data) => seen.push(data));

        f.emitData('term_1', 'one');
        stop();
        f.emitData('term_1', 'two');

        expect(seen).toEqual(['one']);
    });
});

describe('a spawn the engine could not make', () => {
    /**
     * Measured on the INSTALLED app in the Windows VM, 2026-10-10 21:5x (fancy-term-host
     * 0.10.0-rc.1): the engine answered `pid: -1` for a terminal it had not started — the
     * helper could not be executed from inside app.asar — and the port passed that back as if
     * a terminal had opened. The renderer mounted a pane; the driver read `pid -1` with no
     * error anywhere. §5: a terminal that did not open must not look like one that did.
     */
    it('THROWS, naming the shell, when the engine reports no pid — and drops the engine entry', () => {
        const { backend } = fakeBackend();
        backend.create = (opts) => ({ id: opts.id, pid: -1, shell: opts.shell ?? '/bin/sh', existing: false, scrollback: '' });
        // The fixture's kill only records ids its own create registered; this create is overridden,
        // so observe the kill CALL itself — the claim is "the port told the engine to drop the id".
        const dropped: string[] = [];
        backend.kill = (id) => { dropped.push(id); return true; };
        const port = fancyTermPort(backend, { defaultShell: () => ({ command: '/bin/zsh', args: [] }) });
        expect(() => port.open({ cwd: '/tmp' })).toThrow(/could not spawn/);
        expect(() => port.open({ cwd: '/tmp' })).toThrow(/\/bin\/zsh/);
        // The engine was told to forget the id it handed out, so nothing half-open lingers.
        expect(dropped).toHaveLength(2);
        expect(dropped[0]).toMatch(/^term_/);
    });

    it('POSITIVE CONTROL: a real pid opens as before', () => {
        const { backend } = fakeBackend();
        const port = fancyTermPort(backend, { defaultShell: () => ({ command: '/bin/zsh', args: [] }) });
        const opened = port.open({ cwd: '/tmp' });
        expect(opened.pid).toBeGreaterThan(0);
    });
});

describe('environment for a supervised process', () => {
    beforeEach(() => { vi.stubEnv('CODEX_EXEC_SERVER_URL', undefined); });
    afterEach(() => { vi.unstubAllEnvs(); });

    it('passes an env map through to the engine, and passes NOTHING when none is given', () => {
        // A background process or a site's server needs the service env (§6.6); a plain shell
        // must not get an empty env object that the engine could read as "replace the user's".
        const f = fakeBackend();
        const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }), platform: 'linux' });
        port.open({ cwd: '/repo', command: 'php artisan queue:work', env: { APP_ENV: 'local' } });
        port.open({ cwd: '/repo' });
        expect(f.created[0]).toMatchObject({ env: { APP_ENV: 'local' } });
        // Every terminal carries GENIE_TERMINAL_ID (§6.9) and Codex's blank variable (terminal-env-contract.test.ts); a plain shell gets THOSE and nothing else — the engine merges them over the user's environment.
        expect(f.created[1]!.env).toEqual({ GENIE_TERMINAL_ID: (f.created[1] as { id: string }).id, CODEX_EXEC_SERVER_URL: ' ' });
    });
});

describe('a batch file on Windows: an npm site', () => {
    const machine = (files: string[], path = 'C:\\node') => ({ platform: 'win32' as const, env: { PATH: path, SystemRoot: 'C:\\Windows' }, isFile: (p: string) => files.includes(p.toLowerCase()) });
    function rig(files: string[], path?: string) {
        const made: Array<Record<string, unknown>> = [];
        const backend = { create: (o: Record<string, unknown>) => { made.push(o); return { id: String(o.id), pid: 7, shell: String(o.shell), existing: false, scrollback: '' }; }, on: () => {}, write: () => {}, resize: () => {}, kill: () => {}, getScrollback: () => '' } as never;
        return { made, port: fancyTermPort(backend, { defaultShell: () => ({ command: 'cmd', args: [] }), platform: 'win32', lookup: machine(files, path) }) };
    }
    const NPM = 'c:\\node\\npm.cmd';

    it.each([
        ['npm run dev', ['run', 'dev']],
        ['npm.cmd run dev', ['run', 'dev']],
        ['npm run dev -- --port=5173', ['run', 'dev', '--', '--port=5173']],
    ])('%s: the batch file by its whole path, with its arguments as a list', (command, args) => {
        const t = rig([NPM]);
        t.port.open({ cwd: 'C:\\w', command });
        expect(t.made[0]).toMatchObject({ shell: 'C:\\node\\npm.cmd', args });
    });

    it('a .bat too, and a program comes before a batch file of the same name', () => {
        const bat = rig(['c:\\node\\tool.bat']);
        bat.port.open({ cwd: 'C:\\w', command: 'tool' });
        expect(bat.made[0]).toMatchObject({ shell: 'C:\\node\\tool.bat' });
        const both = rig(['c:\\node\\tool.exe', 'c:\\node\\tool.cmd']);
        both.port.open({ cwd: 'C:\\w', command: 'tool' });
        expect(both.made[0]).toMatchObject({ shell: 'C:\\node\\tool.exe' });
    });

    it('only an absolute PATH entry counts: one in a relative entry is not found', () => {
        const t = rig(['node\\npm.cmd'], 'node');
        expect(() => t.port.open({ cwd: 'C:\\w', command: 'npm run dev' })).toThrow(/"npm" was not found/);
        expect(t.made).toEqual([]);
    });

    it.each(['&', '|', '<', '>', '^', '%', '!'])('an argument with %s reaches no batch file: nothing starts, and the words name it', (character) => {
        const t = rig([NPM]);
        expect(() => t.port.open({ cwd: 'C:\\w', command: `npm run dev${character}x` })).toThrow(new RegExp(`dev\\${character}x`));
        expect(t.made).toEqual([]);
    });

    it('a batch file named by its whole path gets the same check', () => {
        const t = rig([]);
        expect(() => t.port.open({ cwd: 'C:\\w', command: 'C:\\node\\npm.cmd run a&b' })).toThrow(/a&b/);
        expect(t.made).toEqual([]);
    });

    it('CONTROL: a program takes the same argument: this is about batch files', () => {
        const t = rig(['c:\\node\\node.exe']);
        t.port.open({ cwd: 'C:\\w', command: 'node serve&x' });
        expect(t.made[0]).toMatchObject({ shell: 'C:\\node\\node.exe', args: ['serve&x'] });
    });
});

/*
 * A SHELL'S FOLDER AFTER `cd` REACHES THE HOST (Tynn #1140). The engine learns it from OSC-7 (its cwd hook) and says so on
 * its 'cwd' event; the adapter never passed that on, so TerminalHost kept each terminal at the folder it opened in. A moved
 * workspace then reopened a terminal that had `cd src` in the workspace's root instead (the move row's M6a, both OSes).
 */
describe('a terminal opened without some of Genie\u2019s own variables (Tynn #752)', () => {
    it('has them taken away, not emptied; a CONTROL terminal has nothing taken', () => {
        const f = streamProducer(), host = new TerminalHost(f.port);
        host.open({ workspaceId: 'work', cwd: '/synthetic', env: { A: '1' }, without: ['MADE_UP_KEY'] });
        host.open({ workspaceId: 'work', cwd: '/synthetic', env: { A: '1' } });
        const [taken, control] = f.created.map((c) => c.env as Record<string, string | undefined>);
        expect(taken).toMatchObject({ A: '1' });
        expect(Object.hasOwn(taken!, 'MADE_UP_KEY')).toBe(true);
        expect(taken!['MADE_UP_KEY']).toBeUndefined();
        expect(Object.hasOwn(control!, 'MADE_UP_KEY')).toBe(false);
        host.closeAll();
    });
    it('on Windows under the name this process has it by, however that is written', () => {
        process.env['Made_Up_Key'] = 'made-up';
        try {
            const f = fakeBackend(), file = 'c:\\sys\\tool.exe';
            const port = fancyTermPort(f.backend, { defaultShell: () => ({ command: file, args: [] }), platform: 'win32', lookup: { platform: 'win32', env: { PATH: 'C:\\sys', SystemRoot: 'C:\\Windows' }, isFile: (p) => p.toLowerCase() === file } });
            port.open({ cwd: '/synthetic', command: 'tool', without: ['MADE_UP_KEY'] });
            port.open({ cwd: '/synthetic', command: 'tool' });
            const [taken, control] = f.created.map((c) => c['env'] as Record<string, string | undefined>);
            expect(Object.hasOwn(taken!, 'Made_Up_Key')).toBe(true);
            expect(taken!['Made_Up_Key']).toBeUndefined();
            expect(Object.hasOwn(control!, 'Made_Up_Key')).toBe(false);
        } finally { delete process.env['Made_Up_Key']; }
    });
});

describe('the engine\u2019s OSC-7 cwd reaches the host (Tynn #1140)', () => {
    it('one engine subscription; each listener hears (id, cwd); an unsubscribed one does not', () => {
        const f = streamProducer();
        const opened = f.port.open({ cwd: '/synthetic' });
        const a: Array<[string, string]> = [], b: Array<[string, string]> = [];
        const offA = f.port.onCwd?.((id, cwd) => a.push([id, cwd]));
        f.port.onCwd?.((id, cwd) => b.push([id, cwd]));
        expect(f.cwdSubscriptions()).toBe(1);
        f.emitCwd(opened.id, '/synthetic/src');
        offA?.();
        f.emitCwd(opened.id, '/synthetic/src/deeper');
        expect(a).toEqual([[opened.id, '/synthetic/src']]);
        expect(b).toEqual([[opened.id, '/synthetic/src'], [opened.id, '/synthetic/src/deeper']]);
    });

    it('through TerminalHost: the terminal lists the folder its shell went to (control: before the cd it lists none)', async () => {
        const f = streamProducer(), host = new TerminalHost(f.port);
        const opened = await host.openReady({ workspaceId: 'work', cwd: '/synthetic', personal: true });
        expect(host.list().find((t) => t.id === opened.id)?.cwd).toBeUndefined();
        f.emitCwd(opened.id, '/synthetic/src');
        expect(host.list().find((t) => t.id === opened.id)?.cwd).toBe('/synthetic/src');
        expect(host.lastCwd('work')).toBe('/synthetic/src');
        host.closeAll();
    });
});
