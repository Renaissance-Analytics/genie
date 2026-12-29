// CI: WINDOWS ONLY (what a Windows job object ends, and what it cannot: on Linux Docker is a systemd service, outside every tree)
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { launchProvider } from '@particle-academy/prism-acp';
import { afterEach, describe, expect, it } from 'vitest';
import { subtreeOf, systemProcessTree, type ProcessInfo } from '../src/core/process-tree.js';
import { dockerApp } from '../src/main/docker-desktop.js';
import { ProcessSupervisor } from '../src/main/process-supervisor.js';
import { startSpawnHost, type SpawnHostClient } from '../src/main/spawn-host-client.js';

/**
 * WHAT ENDED DOCKER DESKTOP (Tynn #1156, issue #843), with the real prism-acp supervisor and a STAND-IN for Docker Desktop: a
 * windowed launcher that starts two background children and stays, as Docker Desktop.exe, com.docker.backend.exe and its
 * helpers do. Not Docker itself: it does not run in the test VMs.
 *
 * An agent's shell ran `Start-Process "Docker Desktop.exe"`. The shell exited, so no parent pointer led from the agent to
 * Docker any more, but the Windows job the supervisor keeps an agent in does not go by parents: stopping the agent ended it.
 */

const run = promisify(execFile);
const electron = createRequire(import.meta.url)('electron') as unknown as string;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
const CSC = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

const STAND_IN = `using System; using System.Diagnostics; using System.IO; using System.Threading;
static class P { static void Main(string[] a) {
  string me = Process.GetCurrentProcess().MainModule.FileName;
  if (a.Length == 0) {
    string pids = Process.GetCurrentProcess().Id.ToString();
    for (int i = 0; i < 2; i++) { var s = new ProcessStartInfo(me, "child"); s.UseShellExecute = false; s.CreateNoWindow = true; pids += " " + Process.Start(s).Id; }
    File.WriteAllText(me + ".tmp", pids); File.Move(me + ".tmp", me + ".pids");
  }
  Thread.Sleep(Timeout.Infinite);
} }`;

const cleanups: Array<() => unknown> = [];
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });

let built: string | null = null;
/** A stand-in of its own for one case, never started yet. */
async function standIn(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'docker 1156 '));
    if (built === null) {
        const source = join(dir, 'standin.cs');
        built = join(await mkdtemp(join(tmpdir(), 'docker-1156-build-')), 'standin.exe');
        await writeFile(source, STAND_IN);
        await run(CSC, ['/nologo', '/target:winexe', `/out:${built}`, source]);
    }
    const exe = join(dir, 'Docker Desktop.exe');
    await copyFile(built, exe);
    cleanups.push(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    return exe;
}
async function pidsOf(exe: string): Promise<number[]> {
    for (let i = 0; i < 300; i += 1) {
        const text = await readFile(`${exe}.pids`, 'utf8').catch(() => null);
        if (text !== null) {
            const pids = text.split(' ').map(Number);
            cleanups.push(() => { for (const p of pids) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } } });
            return pids;
        }
        await sleep(100);
    }
    throw new Error('the stand-in never started');
}

/** An agent as Genie runs one: a provider under prism-acp's supervisor, whose shell runs `command` and exits. */
async function agentRunning(command: string) {
    const script = `const {spawn}=require('node:child_process');spawn('powershell',['-NoProfile','-Command',${JSON.stringify(command)}],{stdio:'ignore',windowsHide:true});process.stdin.resume();process.stdin.on('end',()=>process.exit(0));setInterval(()=>{},1000)`;
    const agent = launchProvider(process.execPath, ['-e', script], { cwd: tmpdir(), env: process.env });
    cleanups.push(() => agent.stop({ graceMs: 0 }));
    const tree = await agent.started;
    return { agent, tree };
}
async function table(): Promise<readonly ProcessInfo[]> {
    const t = await systemProcessTree.read!();
    if (t === null) throw new Error('the machine could not be read');
    return t;
}
const goneSoon = async (pids: readonly number[]): Promise<boolean> => { for (let i = 0; i < 50; i += 1) { if (!pids.some(alive)) return true; await sleep(100); } return false; };

describe.skipIf(process.platform !== 'win32')('Docker Desktop and an agent’s Windows job (Tynn #1156)', () => {
    it('THE CAUSE, and containment as it must stay: what an agent’s shell started ends with the agent, though no parent leads to it', async () => {
        const exe = await standIn();
        const { agent, tree } = await agentRunning(`Start-Process '${exe}'`);
        const pids = await pidsOf(exe);
        await sleep(1_500);
        const now = await table();
        const roots = now.filter((p) => p.pid === tree.supervisorPid);
        expect(roots).toHaveLength(1);
        const seen = subtreeOf(now, roots).filter((p) => pids.includes(p.pid));
        console.log(`[1156] agent shell: stand-in ${pids.join(',')} alive=${pids.map(alive).join()} in Genie’s own reading of the agent’s tree: ${seen.length}`);
        expect(pids.map(alive)).toEqual([true, true, true]);
        // Why the lifecycle log's `ended=` count never showed Docker: Genie counts by parents, the job does not.
        expect(seen).toEqual([]);
        const verdict = await agent.stop({ graceMs: 2_000 });
        expect(verdict).toMatchObject({ treeVerified: true, treeEmpty: true });
        expect(await goneSoon(pids)).toBe(true);
    }, 120_000);

    it('THE FIX: Docker as Genie starts it outlives the agent, the kept process and the spawn host; what THEY started does not', async () => {
        const [genies, agents, kepts] = [await standIn(), await standIn(), await standIn()];
        const client: SpawnHostClient = startSpawnHost({
            entry: resolve('src/main/spawn-host.ts'), execPath: electron, execArgv: ['--import', 'tsx'], env: { GENIE_SPAWN_PROFILE: 'terminals' },
            pidAlive: alive, log: () => {},
        });
        cleanups.push(() => client.stop(1_000));
        // The real starter, run where genie-host runs its commands; only where Docker is installed is made up.
        const app = dockerApp({
            platform: 'win32', env: process.env, dockerCli: () => join(dirname(genies), 'resources', 'bin', 'docker.exe'),
            isFile: (p) => existsSync(p), run: (binary, args) => client.exec(binary, args, { timeoutMs: 60_000 }),
        });
        expect(await app.canStart()).toBe(true);
        await app.start();
        const genie = await pidsOf(genies);

        const { agent } = await agentRunning(`Start-Process '${agents}'`);
        const fromAgent = await pidsOf(agents);
        const supervisor = new ProcessSupervisor(client.ptyPort(), { now: () => Date.now(), schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } }, { pidAlive: alive });
        supervisor.start({ id: 'kept', workspaceId: 'w', name: 'kept', command: `powershell -NoProfile -Command "Start-Process '${kepts}'; Start-Sleep 600"`, cwd: tmpdir(), restart: 'never' });
        const fromKept = await pidsOf(kepts);
        expect([...genie, ...fromAgent, ...fromKept].map(alive)).toEqual(Array.from({ length: 9 }, () => true));

        const now = await table();
        const me = now.filter((p) => p.pid === process.pid);
        expect(subtreeOf(now, me).filter((p) => genie.includes(p.pid))).toEqual([]);

        await agent.stop({ graceMs: 2_000 });
        supervisor.stop('kept');
        expect(await goneSoon(fromAgent)).toBe(true);
        expect(await goneSoon(fromKept)).toBe(true);
        await client.stop(2_000);
        await sleep(3_000);
        console.log(`[1156] Genie's own: alive after all three ended=${genie.map(alive).join()}`);
        expect(genie.map(alive)).toEqual([true, true, true]);
    }, 180_000);
});
