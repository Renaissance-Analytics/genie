import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriverFactory } from '../src/core/session.js';
import { DoctorRun } from '../src/main/doctor-run.js';
import { runtimeDir } from '../src/main/paths.js';
import type { DriverFor } from '../src/main/session-host.js';
import { Store } from '../src/main/store.js';

/**
 * DOCTOR MODE GOES ON WITH AN AGENT'S CHAT AS NORMAL GENIE DOES (Tynn #1142, issue #829; #1244): on the active account of Genie's
 * account book (or of doctor's copy of it, beside a running Genie), whichever account the chat was made on. The chat is made
 * reachable from that account's folder first, with the real folders and the real look for it.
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
    // The machine's own chats: a fixture home, never this machine's.
    vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, '.claude'));
    vi.stubEnv('CODEX_HOME', join(home, '.codex'));
});
afterEach(async () => {
    for (const r of runs) await r.stop();
    runs = [];
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

/** Genie's account book: the legacy defaults, and two Claude accounts of their own; A is active. */
async function writeBook(): Promise<{ A: AccountRecord; B: AccountRecord }> {
    const A = own('a', join(home, 'accounts', 'claude', `account_${'a'.repeat(32)}`));
    const B = own('b', join(home, 'accounts', 'claude', `account_${'b'.repeat(32)}`));
    const legacy = (provider: 'claude' | 'codex') => ({ id: `account_legacy_${provider}`, provider, label: 'Account 1', labelEdited: false, home: join(home, `.${provider}`), legacy: true, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-20T00:00:00Z' });
    for (const a of [A, B]) await mkdir(a.configDir!, { recursive: true });
    await mkdir(join(home, '.claude', 'projects'), { recursive: true });
    await mkdir(runtimeDir(home), { recursive: true });
    await writeFile(join(runtimeDir(home), 'accounts.json'), JSON.stringify({ version: 1, accounts: [legacy('claude'), legacy('codex'), A, B], active: { claude: A.id } }));
    return { A, B };
}

function doctor(running: { running: true; pid: number; agents: readonly string[] | null } | { running: false }) {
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

/** The chat's file, in a `projects` folder that `configDir` has of its own (a CLI that ran there while its link was missing). */
async function chatIn(configDir: string): Promise<void> {
    await mkdir(join(configDir, 'projects', '-orbit'), { recursive: true });
    await writeFile(join(configDir, 'projects', '-orbit', `${THREAD}.jsonl`), 'the chat');
}
const reached = (account: AccountRecord) => readFile(join(account.configDir!, 'projects', '-orbit', `${THREAD}.jsonl`), 'utf8');

describe('doctor mode goes on with a chat on the active account, whichever it was made on', () => {
    async function kai(): Promise<void> {
        const record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws_orbit', provider: 'claude', name: 'kai' }), threadId: THREAD };
        const store = new Store(home);
        await store.writeWorkspaces([{ id: 'ws_orbit', path: ws }]);
        await store.writeAgents([record]);
    }
    it.each([
        ['Genie closed', { running: false }],
        ['beside a running Genie (on doctor’s copy of the account book)', { running: true, pid: 4242, agents: [] }],
    ] as const)('left in another account\'s folder: it runs on the ACTIVE account, on its own chat (%s)', async (_when, running) => {
        const { A, B } = await writeBook();
        await kai();
        await chatIn(B.configDir!);
        const d = doctor(running);
        const r = await d.start('kai');
        expect(r.isError, r.text).toBe(false);
        expect(d.started).toEqual([{ name: 'kai', account: A.id, resume: THREAD }]);
        expect(await reached(A)).toBe('the chat');
        expect(await reached(B)).toBe('the chat');
    });

    it('CONTROL: among the machine\'s chats: it runs there too', async () => {
        const { A } = await writeBook();
        await kai();
        await chatIn(join(home, '.claude'));
        const d = doctor({ running: false });
        expect((await d.start('kai')).isError).toBe(false);
        expect(d.started).toEqual([{ name: 'kai', account: A.id, resume: THREAD }]);
    });
});
