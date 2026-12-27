import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedProtocol } from '../src/core/genie-protocol.js';
import { configAgain, CONFIG_AGAIN_MS } from '../src/main/host-workspace-files.js';
import { writeWorkspaceConfig } from '../src/main/workspace-config-sync.js';

/**
 * A FILE WITH GENIE'S ENTRY THAT COULD NOT BE WRITTEN IS TRIED AGAIN BY ITSELF, and until then the workspace's agents can say why
 * Genie's tools do not answer them: one that a person started without Genie reads the entry from that file.
 */
const W = '/w/tynn';
const ok = { id: 'claude', label: 'Claude Code (.mcp.json)', ok: true };
const held = { ...ok, ok: false, error: 'It could not be written because another program is using it.' };

describe('trying again', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    function rig(answers: Array<typeof held | typeof ok>) {
        const said: string[] = []; let there = true;
        const again = configAgain({
            write: async (path) => { said.push(`write ${path}`); const next = answers.shift(); if (next === undefined) throw new Error('not serving'); again.heard(path, [next]); },
            there: () => there,
            changed: (path) => { said.push(`docs ${path} ${again.notWritten(path).length}`); },
        });
        return { again, said, gone: () => { there = false; } };
    }

    it('goes on, less and less often, until it is written, and the agents’ instructions follow only what changed', async () => {
        const r = rig([held, held, held, held, ok]);
        r.again.heard(W, [held]);
        expect(r.said).toEqual([`docs ${W} 1`]);
        expect(r.again.notWritten(W)).toEqual([{ file: held.label, why: held.error }]);
        for (const [i, ms] of [...CONFIG_AGAIN_MS, CONFIG_AGAIN_MS.at(-1)!].entries()) {
            await vi.advanceTimersByTimeAsync(ms - 1);
            expect(r.said.filter((s) => s.startsWith('write')).length, `before try ${i + 1}`).toBe(i);
            await vi.advanceTimersByTimeAsync(1);
            expect(r.said.filter((s) => s.startsWith('write')).length).toBe(i + 1);
        }
        expect(r.said.filter((s) => s.startsWith('docs'))).toEqual([`docs ${W} 1`, `docs ${W} 0`]);
        await vi.advanceTimersByTimeAsync(3_600_000);
        expect(r.said.filter((s) => s.startsWith('write')).length, 'written: not again').toBe(CONFIG_AGAIN_MS.length + 1);
        expect(r.again.notWritten(W)).toEqual([]);
    });

    it('what was written at once is not tried again, nor a workspace that is gone, nor anything once Genie stops', async () => {
        const r = rig([]);
        r.again.heard(W, [ok]);
        await vi.advanceTimersByTimeAsync(3_600_000);
        expect(r.said).toEqual([]);
        r.again.heard(W, [held]);
        r.gone();
        await vi.advanceTimersByTimeAsync(3_600_000);
        expect(r.said).toEqual([`docs ${W} 1`]);
        const s = rig([]);
        s.again.heard(W, [held]);
        s.again.stop();
        s.again.heard(W, [held]);
        await vi.advanceTimersByTimeAsync(3_600_000);
        expect(s.said.filter((x) => x.startsWith('write'))).toEqual([]);
    });

    it('a write that fails as a whole is tried again too', async () => {
        const r = rig([]);
        r.again.heard(W, [held]);
        await vi.advanceTimersByTimeAsync(CONFIG_AGAIN_MS[0]! + CONFIG_AGAIN_MS[1]!);
        expect(r.said.filter((s) => s.startsWith('write')).length).toBe(2);
    });

    it('.gitignore is no file of Genie’s entry: tried again, and not said to the agents', async () => {
        const r = rig([ok]);
        r.again.heard(W, [{ id: 'gitignore', label: '.gitignore', ok: false, error: 'held' }, ok]);
        expect([r.again.notWritten(W), r.said]).toEqual([[], []]);
        await vi.advanceTimersByTimeAsync(CONFIG_AGAIN_MS[0]!);
        expect(r.said).toEqual([`write ${W}`]);
    });
});

describe('the same failure again and again', () => {
    let ws: string;
    beforeEach(() => { ws = mkdtempSync(join(tmpdir(), 'genie-files-repeat-')); });
    afterEach(() => { vi.restoreAllMocks(); const mcp = join(ws, '.mcp.json'); if (existsSync(mcp)) chmodSync(mcp, 0o666); rmSync(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

    it('is one line in the log until it changes, and writes no other file again', async () => {
        const mcp = join(ws, '.mcp.json'), lines: string[] = [];
        vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')); });
        const run = async (token: string) => (await writeWorkspaceConfig({ workspacePath: ws, endpoint: { url: 'http://127.0.0.1:4100/mcp', token },
            flags: { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true } })).filter((r) => !r.ok).map((r) => r.id);
        const said = () => lines.filter((line) => line.includes('.mcp.json') && line.includes('could not be written')).length;
        writeFileSync(mcp, '{"mcpServers":{}}');
        chmodSync(mcp, 0o444);
        expect(await run('tok-1')).toEqual(['claude']);
        expect(said(), 'CONTROL: it is said').toBe(1);
        const others = ['.gitignore', '.cursor/mcp.json', '.codex/config.toml', '.claude/settings.local.json'].map((file) => join(ws, file)), then = new Date(1_000_000_000_000);
        for (const file of [mcp, ...others]) { if (file === mcp && process.platform === 'win32') continue; utimesSync(file, then, then); }
        for (let i = 0; i < 4; i += 1) expect(await run('tok-1')).toEqual(['claude']);
        expect(said()).toBe(1);
        expect(others.filter((file) => statSync(file).mtimeMs !== then.getTime())).toEqual([]);
        // Written in between, it is said again the next time.
        chmodSync(mcp, 0o666);
        expect(await run('tok-1')).toEqual([]);
        chmodSync(mcp, 0o444);
        expect(await run('tok-2')).toEqual(['claude']);
        expect(said()).toBe(2);
    }, 60_000);

    it('is shown on the workspace’s Settings and nowhere else: nothing makes a notice, a sound or a badge of it', () => {
        const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file)).map((file) => `src/${file.split('\\').join('/')}`);
        expect(files.filter((file) => /integrations[?!]?\.agentFiles/.test(readFileSync(file, 'utf8')))).toEqual(['src/renderer/use-agent-files.ts']);
        expect(files.filter((file) => /new AgentFilesHealth\(/.test(readFileSync(file, 'utf8'))).sort()).toEqual(['src/main/compose.ts', 'src/main/genie-host.ts']);
    });
});

describe('the workspace’s instructions', () => {
    it('name the file and why, and nothing when there is nothing to say', () => {
        const text = sharedProtocol([], 'files', false, [{ file: held.label, why: held.error }]);
        expect(text).toContain('Claude Code (.mcp.json): It could not be written because another program is using it.');
        expect(text).toMatch(/401/);
        expect(sharedProtocol([], 'files', false, [])).toBe(sharedProtocol([]));
        expect(sharedProtocol([])).not.toMatch(/401/);
    });
});

/* A real genie-host. Runs in the test VMs (spawns processes); never on the owner's desktop. */
describe('a real host', () => {
    const windows = process.platform === 'win32', made: string[] = []; let child: ChildProcess | null = null, log = '';
    const temp = (): string => { const d = mkdtempSync(join(tmpdir(), 'genie-files-again-')); made.push(d); return d; };
    const text = (file: string): string => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
    const soon = (check: () => void, timeout: number) => vi.waitFor(check, { timeout, interval: 200 });
    afterEach(async () => {
        child?.kill('SIGKILL');
        await new Promise((r) => { setTimeout(r, 500); });
        for (const d of made) await rm(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    }, 60_000);

    it('says it where the workspace’s agents read, and writes the file by itself once it can', async () => {
        const home = temp(), ws = temp(), mcp = join(ws, '.mcp.json'), shared = join(ws, '.agents', '_genie', 'shared.md');
        mkdirSync(join(home, 'runtime'));
        writeFileSync(join(home, 'runtime', 'workspaces.json'), JSON.stringify([{ id: 'ws', path: ws }]));
        writeFileSync(join(home, 'runtime', 'workspace-trust.json'), JSON.stringify({ version: 1, carried: ['ws'], pendingCarry: [], sites: {}, workspaces: {} }));
        writeFileSync(mcp, '{"mcpServers":{}}');
        // Windows puts no new file in the place of one that is open; elsewhere a read-only one stands for it.
        const hold = windows ? await open(mcp, 'r') : null;
        if (!windows) chmodSync(mcp, 0o444);
        try {
            child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), 'src/main/genie-host.ts'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
                env: { ...process.env, GENIE_HOME: home, GENIE_HOST_BUILD: 'files-again-test', GENIE_HOST_IDLE_MS: '600000' } });
            child.stdout?.on('data', (d) => { log += String(d); }); child.stderr?.on('data', (d) => { log += String(d); });
            await soon(() => { expect(text(shared), log.slice(-3000)).toContain('Claude Code (.mcp.json): It could not be written because'); }, 150_000);
            expect(text(mcp)).toBe('{"mcpServers":{}}');
        } finally { await hold?.close(); }
        if (!windows) chmodSync(mcp, 0o644);
        await soon(() => { expect(text(mcp), log.slice(-3000)).toContain('Bearer '); }, 180_000);
        await soon(() => { expect(text(shared)).not.toContain('could not be written'); }, 30_000);
    }, 400_000);
});
