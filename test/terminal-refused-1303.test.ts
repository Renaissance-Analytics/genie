import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isBatchRefusal, variableInBatchPath } from '../src/core/program-lookup.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { ProcessSupervisor, type ProcessStatus } from '../src/main/process-supervisor.js';
import { startSpawnHost, type SpawnHostClient } from '../src/main/spawn-host-client.js';
import { TakeOverHost } from '../src/main/take-over-host.js';
import { TakeOverService } from '../src/main/take-over-service.js';
import { TerminalHost, type PtyPort } from '../src/main/terminal-host.js';

/**
 * A TERMINAL THAT WAS NOT STARTED SAYS WHY, AT ONCE (Tynn #1303). Windows reads `&`, `%` and a few more characters in a batch
 * file's argument as its own, so such a start is refused. Under genie-host the refusal comes from another process after `open`
 * has answered: the person had a terminal that was empty, or a process that was tried five times and then "gave up".
 *
 * Through the real spawn host. The refusal is the same on every system, so Linux runs it too; what a batch file DOES is Windows'.
 */
const win = process.platform === 'win32';
let root: string, folder: string, client: SpawnHostClient;
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'refused-'));
    folder = join(root, 'a & b 100% %x% (c)');
    mkdirSync(folder);
    client = startSpawnHost({ entry: resolve('src/main/spawn-host.ts'), execArgv: ['--import', 'tsx'] });
});
afterEach(async () => { await client.stop(); rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

const REASON = /is a batch file, and Windows would read part of its argument "x&y" as a command\. Nothing was started\./;
const FOLDER = /is a batch file in a folder whose name holds "%(PATH|path|CD)%"\. Windows would put a variable in its place and not find the file\. Nothing was started\./;
/** A batch file that leaves a mark when it runs. */
function batch(): { readonly file: string; readonly ran: () => string | null } {
    const file = join(folder, 'serve.cmd'), mark = join(folder, 'ran.txt');
    writeFileSync(file, win ? '@echo off\r\n>ran.txt echo %1 %2\r\necho up\r\n' : '#!/bin/sh\necho "$1 $2" > ran.txt\necho up\n', { mode: 0o755 });
    return { file, ran: () => (existsSync(mark) ? readFileSync(mark, 'utf8').trim() || null : null) };
}
const until = async (ok: () => boolean, ms = 20_000): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (ok()) return true;
    return ok();
};

describe('a terminal the person or an agent opens', () => {
    it('refused: the call fails with the reason, nothing ran, and no terminal is listed', async () => {
        const b = batch(), host = new TerminalHost(client.ptyPort());
        await expect(host.openReady({ workspaceId: 'w', cwd: folder, command: `"${b.file}" x&y` })).rejects.toThrow(REASON);
        expect(host.count).toBe(0);
        expect(b.ran()).toBeNull();
    }, 60_000);

    it('CONTROL: the same batch file in the same folder, with a plain argument, runs there', async () => {
        const b = batch(), host = new TerminalHost(client.ptyPort());
        expect((await host.openReady({ workspaceId: 'w', cwd: folder, command: `"${b.file}" --port 4000` })).pid).toBeGreaterThan(0);
        expect(await until(() => b.ran() !== null)).toBe(true);
        expect(b.ran()).toBe('--port 4000');
    }, 60_000);

    it.runIf(win)('a plain terminal opens in that folder, and a command line of its shell runs in it', async () => {
        const host = new TerminalHost(client.ptyPort());
        expect((await host.openReady({ workspaceId: 'w', cwd: folder })).pid).toBeGreaterThan(0);
        await host.openReady({ workspaceId: 'w', cwd: folder, command: 'echo one> made.txt && ren made.txt done.txt', shell: true });
        expect(await until(() => existsSync(join(folder, 'done.txt')))).toBe(true);
    }, 60_000);
});

describe('a batch file in a folder whose own name Windows reads', () => {
    // Measured with the packages before and after: `&`, `^`, `(` and a lone `%` do no harm there. Only the name of a variable
    // between two `%` does: Windows puts its value in and looks for the file in another place.
    it.runIf(win).each(['%PATH%', 'a%path%b', 'x %CD% y'])('%j: it is not started, and says why at once', async (name) => {
        folder = join(root, name);
        mkdirSync(folder);
        const b = batch(), host = new TerminalHost(client.ptyPort());
        await expect(host.openReady({ workspaceId: 'w', cwd: folder, command: `"${b.file}" --port 4000` })).rejects.toThrow(FOLDER);
        expect(host.count).toBe(0);
        const supervisor = new ProcessSupervisor(client.ptyPort());
        supervisor.start({ id: 'p', workspaceId: 'w', name: 'web', command: `"${b.file}" --port 4000`, cwd: folder, restart: 'on-failure' });
        expect(await until(() => supervisor.status('p')!.state !== 'running')).toBe(true);
        expect(supervisor.status('p')).toMatchObject({ state: 'failed', restarts: 0 });
        expect(supervisor.status('p')!.reason).toMatch(FOLDER);
        expect(b.ran()).toBeNull();
    }, 60_000);
});

describe('what Genie keeps running: sites, processes, flows', () => {
    const run = (command: string, restart: 'never' | 'on-failure' | 'always') => {
        const seen: ProcessStatus[] = [], supervisor = new ProcessSupervisor(client.ptyPort());
        supervisor.onChange((s) => { seen.push(s); });
        supervisor.start({ id: 'p', workspaceId: 'w', name: 'web', command, cwd: folder, restart });
        return { seen, supervisor, now: () => supervisor.status('p')! };
    };

    it.each(['never', 'on-failure', 'always'] as const)('refused (restart: %s): failed at once with the reason, and not tried again', async (restart) => {
        const b = batch(), p = run(`"${b.file}" x&y`, restart);
        expect(await until(() => p.now().state !== 'running')).toBe(true);
        expect(p.now()).toMatchObject({ state: 'failed', restarts: 0 });
        expect(p.now().reason).toMatch(REASON);
        expect(p.now().reason).toMatch(/^was not started: /);
        expect(p.seen.map((s) => s.state)).not.toContain('restarting');
        expect(p.supervisor.log('p')).toMatch(REASON);
        expect(b.ran()).toBeNull();
    }, 60_000);

    it('CONTROL: a plain argument: it runs, ends by itself, and has no reason', async () => {
        const b = batch(), p = run(`"${b.file}" --port 4000`, 'never');
        expect(await until(() => p.now().state !== 'running')).toBe(true);
        expect(p.now()).toMatchObject({ state: 'exited', exitCode: 0 });
        expect(p.now().reason).toBeUndefined();
        expect(b.ran()).toBe('--port 4000');
    }, 60_000);

    it.runIf(win)('a program that is not there may come: it is tried again, and says why meanwhile', async () => {
        const p = run('no-such-program-1303 --port 1', 'on-failure');
        expect(await until(() => p.now().state === 'restarting')).toBe(true);
        expect(p.now().reason).toMatch(/^was not started: "no-such-program-1303" was not found/);
        p.supervisor.stop('p');
        expect(p.now().reason).toBeUndefined();
    }, 60_000);
});

describe('a start that fails for a reason that can pass', () => {
    it('keeps its tries, says why meanwhile, and runs once the reason is gone', async () => {
        const refused = new Set<(id: string, reason: string) => void>(), exits = new Set<(id: string, code: number) => void>();
        const reason = 'spawn EAGAIN: this machine has no room for another program now';
        let opened = 0;
        const port: PtyPort = {
            open: () => {
                const id = `term_${++opened}`;
                if (opened === 1) queueMicrotask(() => { for (const l of refused) l(id, reason); for (const l of exits) l(id, -1); });
                return { id, pid: opened === 1 ? 0 : 4242, shell: 'web', scrollback: '' };
            },
            write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, isLive: () => true,
            onExit: (l) => { exits.add(l); return () => exits.delete(l); },
            onRefused: (l) => { refused.add(l); return () => refused.delete(l); },
        };
        const supervisor = new ProcessSupervisor(port);
        supervisor.start({ id: 'p', workspaceId: 'w', name: 'web', command: 'web', cwd: folder, restart: 'on-failure' });
        expect(await until(() => supervisor.status('p')!.state !== 'running')).toBe(true);
        expect(supervisor.status('p')).toMatchObject({ state: 'restarting', reason: `was not started: ${reason}` });
        expect(await until(() => supervisor.status('p')!.state === 'running')).toBe(true);
        expect(opened).toBe(2);
        expect(supervisor.status('p')!.reason).toBeUndefined();
        supervisor.stop('p');
    }, 60_000);
});

describe('Take Over', () => {
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'fixture' });
    let ended = 0;
    beforeEach(() => { ended = 0; });
    const service = (command: string) => {
        const terminals = new TerminalHost(client.ptyPort());
        const host = new TakeOverHost({ terminals, openWindow: () => {} });
        return new TakeOverService({
            host, find: () => record, workspacePath: () => folder, launchFor: async () => ({ ok: true, command, ended: () => { ended += 1; } }), untrustedNow: () => false, onChange: () => {},
            startRefusal: (id) => terminals.startRefusal(id),
        });
    };

    it('refused: the click is answered with the reason, not with a terminal, and the next click tries again', async () => {
        const b = batch(), s = service(`"${b.file}" x&y`);
        for (const click of ['first', 'second']) {
            const answer = await s.open(record.id);
            expect(answer, click).toMatchObject({ ok: false });
            expect(answer.ok ? '' : answer.reason, click).toMatch(REASON);
            expect(s.view().live, click).toEqual({});
        }
        expect(ended, 'what was made for each goes with it').toBe(2);
    }, 60_000);

    it('refused: two clicks at once are both told so', async () => {
        const b = batch(), s = service(`"${b.file}" x&y`);
        const answers = await Promise.all([s.open(record.id), s.open(record.id)]);
        for (const answer of answers) expect(answer.ok ? '' : answer.reason).toMatch(REASON);
        expect(ended).toBe(1);
    }, 60_000);

    it('CONTROL: one that starts is answered with its terminal', async () => {
        const b = batch(), s = service(`"${b.file}" --port 4000`);
        expect(await s.open(record.id)).toMatchObject({ ok: true, started: true });
        expect(await until(() => b.ran() !== null)).toBe(true);
    }, 60_000);

    it('one refused where it is asked for (no process beside genie-host) is the same answer, not a throw', () => {
        const host = new TakeOverHost({
            terminals: { open: () => { throw new Error('x is a batch file'); }, close: () => true, onData: () => () => {}, onExit: () => () => {} },
            openWindow: () => {},
        });
        expect(host.start(record, folder, 'x')).toEqual({ ok: false, reason: 'Take Over did not open: x is a batch file' });
        expect(host.live()).toEqual({});
    });
});

describe('which folder names Windows reads as a variable', () => {
    it.each([
        ['100% b', null], ['50% of 60%', null], ['a %NOPE% b', null], ['a & b ^ (c)', null], ['a %GONE% b', null],
        ['a %Own% b', 'Own'], ['a%own%b', 'own'], ['x% y%OWN%', 'OWN'], ['x%y%OWN% z%', 'OWN'], ['a %%OWN%% b', 'OWN'], ['a %random% b', 'random'],
    ])('%j: %j', (name, variable) => {
        const env = { own: 'elsewhere', GONE: undefined };
        expect(variableInBatchPath(`C:/work/${name}/serve.cmd`, env)).toBe(variable);
        expect(variableInBatchPath(`C:/work/${name}/serve.exe`, env)).toBeNull();
    });
});

describe('which refusals trying again cannot change', () => {
    it('Genie’s own words for a batch file, and the engine’s', () => {
        expect(isBatchRefusal('npm is a batch file, and Windows would read part of its argument "a&b" as a command. Nothing was started.')).toBe(true);
        expect(isBatchRefusal('serve is a batch file in a folder whose name holds "%PATH%". Windows would put a variable in its place and not find the file. Nothing was started.')).toBe(true);
        expect(isBatchRefusal('fancy-pty: refusing to start the batch file serve.cmd: its argument has "&"')).toBe(true);
        expect(isBatchRefusal('"npm" was not found on this machine\'s PATH, so nothing was started.')).toBe(false);
    });
});
