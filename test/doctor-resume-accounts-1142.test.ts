import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriverFactory } from '../src/core/session.js';
import { DoctorRun } from '../src/main/doctor-run.js';
import { runtimeDir } from '../src/main/paths.js';
import type { DriverFor } from '../src/main/session-host.js';
import { Store } from '../src/main/store.js';

/**
 * DOCTOR MODE RESUMES ON THE ACCOUNT THAT HOLDS THE CONVERSATION (Tynn #1142, issue #829). #2278 (Tynn #1131) made a start
 * that would resume a Claude conversation ask the account's history first, and run on the account that has it. Doctor mode
 * built its SessionHost with no accounts at all, so a resume there ran on the provider's default home whatever the person
 * had chosen, and never looked in another account. Now doctor's host gets the SAME lookup normal Genie's does (one helper,
 * sessionAccountsOf), read from Genie's account book (or doctor's copy of it, beside a running Genie).
 *
 * Fixtures name no person.
 */

const THREAD = '7d1c2b3a-4e5f-4a6b-8c7d-11420000aaaa';
const tree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
let home: string;
let ws: string;
let runs: DoctorRun[] = [];

const own = (n: string, configDir: string): AccountRecord => ({
    id: `account_${n.repeat(32)}`, provider: 'claude', label: `Account ${n}`, labelEdited: false, home: join(configDir, '..', 'default'), legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-12-20T00:00:00Z', configDir, method: 'subscription',
});

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'genie-1142-doctor-'));
    ws = join(home, 'projects', 'orbit');
    await mkdir(ws, { recursive: true });
});
afterEach(async () => {
    for (const r of runs) await r.stop();
    runs = [];
    await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

/** Genie's account book: the legacy defaults, and two Claude accounts of their own; A is active. */
async function writeBook(): Promise<{ A: AccountRecord; B: AccountRecord }> {
    const A = own('a', join(home, 'accounts', 'claude', 'a'));
    const B = own('b', join(home, 'accounts', 'claude', 'b'));
    const legacy = (provider: 'claude' | 'codex') => ({ id: `account_legacy_${provider}`, provider, label: 'Account 1', labelEdited: false, home: join(home, `.${provider}`), legacy: true, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-20T00:00:00Z' });
    await mkdir(runtimeDir(home), { recursive: true });
    await writeFile(join(runtimeDir(home), 'accounts.json'), JSON.stringify({ version: 1, accounts: [legacy('claude'), legacy('codex'), A, B], active: { claude: A.id } }));
    return { A, B };
}

function doctor(running: { running: true; pid: number; agents: readonly string[] | null } | { running: false }, holds: Record<string, 'present' | 'absent'>) {
    const started: Array<{ name: string; account: string | null; resume: string | null }> = [];
    const driverFor: DriverFor = (record, _cwd, resume, extras) => ((options: { events: DriverEvents }) => {
        void options;
        started.push({ name: record.name, account: extras?.account?.id ?? null, resume: resume ?? null });
        return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return THREAD; } };
    }) as unknown as SessionDriverFactory;
    const run = new DoctorRun({
        genieHome: home, besideHome: join(home, 'doctor-beside'), genieRunning: () => running,
        prepareOsaHome: async () => { await mkdir(join(home, 'osa'), { recursive: true }); },
        driverFor, processTree: tree,
        threadInAccount: (_thread, configDir) => holds[configDir ?? ''] ?? 'absent',
    });
    runs.push(run);
    const start = async (agent: string) => {
        const tool = run.tools().find((t) => t.definition.name === 'startAgent')!;
        const r = await tool.handler({ workspace: 'orbit', agent } as never, { server: 'genie', tool: 'startAgent', headers: {} });
        if (!r.isError) for (let i = 0; i < 200 && started.length === 0; i += 1) await new Promise((done) => setTimeout(done, 5));
        return { isError: r.isError, text: r.text };
    };
    return { start, started };
}

describe('doctor mode resumes a conversation on the account that has it', () => {
    it('the active account lacks it and another has it: the agent runs on THAT account, on its conversation (Genie closed)', async () => {
        const { A, B } = await writeBook();
        const kai = { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws_orbit', provider: 'claude', name: 'kai' }), threadId: THREAD };
        const store = new Store(home);
        await store.writeWorkspaces([{ id: 'ws_orbit', path: ws }]);
        await store.writeAgents([kai]);
        const d = doctor({ running: false }, { [A.configDir!]: 'absent', [B.configDir!]: 'present' });
        const r = await d.start('kai');
        expect(r.isError, r.text).toBe(false);
        expect(d.started).toEqual([{ name: 'kai', account: B.id, resume: THREAD }]);
    });

    it('beside a running Genie (on doctor’s copy of the account book): the same', async () => {
        const { A, B } = await writeBook();
        const kai = { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws_orbit', provider: 'claude', name: 'kai' }), threadId: THREAD };
        const store = new Store(home);
        await store.writeWorkspaces([{ id: 'ws_orbit', path: ws }]);
        await store.writeAgents([kai]);
        const d = doctor({ running: true, pid: 4242, agents: [] }, { [A.configDir!]: 'absent', [B.configDir!]: 'present' });
        const r = await d.start('kai');
        expect(r.isError, r.text).toBe(false);
        expect(d.started).toEqual([{ name: 'kai', account: B.id, resume: THREAD }]);
    });

    it('CONTROL: the active account has it: it runs there', async () => {
        const { A, B } = await writeBook();
        const kai = { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws_orbit', provider: 'claude', name: 'kai' }), threadId: THREAD };
        const store = new Store(home);
        await store.writeWorkspaces([{ id: 'ws_orbit', path: ws }]);
        await store.writeAgents([kai]);
        const d = doctor({ running: false }, { [A.configDir!]: 'present', [B.configDir!]: 'present' });
        expect((await d.start('kai')).isError).toBe(false);
        expect(d.started).toEqual([{ name: 'kai', account: A.id, resume: THREAD }]);
    });
});
