import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fancyTermPort, type HostBackend } from '../src/main/fancy-term-port.js';

/**
 * `GENIE_TERMINAL_ID` IN EVERY TERMINAL'S ENVIRONMENT (§6.9). The pty port mints the terminal id before the
 * engine spawns, so the shell can be born knowing which terminal it is — the attribution argument every
 * Genie MCP tool requires. Always set, whatever else the caller put in the env; equal to the id the port
 * hands back; never overriding a caller's other variables.
 *
 * `CODEX_EXEC_SERVER_URL`, blank: Codex started in a Genie terminal runs on its own, not on a shared background server.
 * A value that is already there is left as it is.
 */

const OWN = { CODEX_EXEC_SERVER_URL: ' ' };
// The machine that runs the tests may have a value of its own.
beforeEach(() => { vi.stubEnv('CODEX_EXEC_SERVER_URL', undefined); });
afterEach(() => { vi.unstubAllEnvs(); });

function fakeBackend() {
    const created: Array<{ id: string; env?: Record<string, string> }> = [];
    const backend: HostBackend = {
        create: (opts) => { created.push({ id: opts.id, ...(opts.env ? { env: { ...opts.env } } : {}) }); return { id: opts.id, pid: 7, shell: opts.shell ?? '/bin/sh', existing: false, scrollback: '' }; },
        write: () => true,
        resize: () => true,
        kill: () => true,
        getScrollback: () => '',
        on: (() => backend) as HostBackend['on'],
    };
    return { backend, created };
}

describe('the terminal env contract', () => {
    it('GENIE_TERMINAL_ID equals the id handed back, with or without a caller env; the caller’s variables ride along untouched', () => {
        const { backend, created } = fakeBackend();
        const port = fancyTermPort(backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }) });
        const plain = port.open({ cwd: '/w/tynn' });
        expect(created[0]!.env).toEqual({ GENIE_TERMINAL_ID: plain.id, ...OWN });
        const withEnv = port.open({ cwd: '/w/tynn', env: { GENIE_MCP_URL: 'http://127.0.0.1:7421/mcp', GENIE_MCP_TOKEN: 't', DB_PORT: '54301' } });
        expect(created[1]!.env).toEqual({ GENIE_MCP_URL: 'http://127.0.0.1:7421/mcp', GENIE_MCP_TOKEN: 't', DB_PORT: '54301', GENIE_TERMINAL_ID: withEnv.id, ...OWN });
        expect(plain.id).not.toBe(withEnv.id);
    });

    it('a caller’s own GENIE_TERMINAL_ID wins — the Take Over host mints an attribution id it can resolve back to the agent', () => {
        const { backend, created } = fakeBackend();
        const port = fancyTermPort(backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }) });
        port.open({ cwd: '/w/tynn', env: { GENIE_TERMINAL_ID: 'takeover_abc', GENIE_MCP_URL: 'http://127.0.0.1:7421/mcp' } });
        expect(created[0]!.env).toEqual({ GENIE_TERMINAL_ID: 'takeover_abc', GENIE_MCP_URL: 'http://127.0.0.1:7421/mcp', ...OWN });
    });
});

describe('Codex started in a Genie terminal runs on its own', () => {
    type Given = Parameters<ReturnType<typeof fancyTermPort>['open']>[0];
    /** The variable a terminal is opened with, under any spelling of its name. */
    function opened(spawn: Partial<Given> = {}, platform: NodeJS.Platform = 'linux'): Array<[string, string]> {
        const { backend, created } = fakeBackend();
        const lookup = { platform, env: { PATH: platform === 'win32' ? 'C:/bin' : '/bin' }, isFile: () => true };
        fancyTermPort(backend, { defaultShell: () => ({ command: '/bin/sh', args: [] }), platform, lookup }).open({ cwd: '/w/tynn', ...spawn });
        return Object.entries(created[0]!.env ?? {}).filter(([name]) => name.toUpperCase() === 'CODEX_EXEC_SERVER_URL');
    }

    it('every way a terminal is opened: a shell, the person’s own, a command, a line for the shell', () => {
        for (const spawn of [{}, { personal: true }, { command: 'codex' }, { command: 'codex login', shell: true }]) {
            expect(opened(spawn), JSON.stringify(spawn)).toEqual([['CODEX_EXEC_SERVER_URL', ' ']]);
            expect(opened(spawn, 'win32'), `Windows ${JSON.stringify(spawn)}`).toEqual([['CODEX_EXEC_SERVER_URL', ' ']]);
        }
    });

    it('a value in the terminal’s own settings stays, an empty one too', () => {
        for (const value of ['http://127.0.0.1:9000', 'none', '']) expect(opened({ env: { CODEX_EXEC_SERVER_URL: value } })).toEqual([['CODEX_EXEC_SERVER_URL', value]]);
    });

    it('a value in Genie’s own environment stays, an empty one too: nothing is put over it', () => {
        for (const value of ['http://127.0.0.1:9000', '']) {
            vi.stubEnv('CODEX_EXEC_SERVER_URL', value);
            expect(opened()).toEqual([]);
        }
    });

    it('Windows reads one name in any case; elsewhere another case is another name', () => {
        const env = { Codex_Exec_Server_Url: 'http://127.0.0.1:9000' };
        expect(opened({ env }, 'win32')).toEqual([['Codex_Exec_Server_Url', 'http://127.0.0.1:9000']]);
        expect(opened({ env }, 'linux')).toContainEqual(['CODEX_EXEC_SERVER_URL', ' ']);
    });
});
