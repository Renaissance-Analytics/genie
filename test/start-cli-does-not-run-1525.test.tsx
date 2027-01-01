import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { headerActions } from '../src/core/agent-view.js';
import { startFixOf, type StartFailure } from '../src/core/claude-start-failure.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { checkProviderHealth, ProviderHealthBook, realProviderHealthPorts, type ProviderHealthPorts } from '../src/main/provider-health.js';
import { realDriverFor, SessionHost } from '../src/main/session-host.js';
import { StartFailureCard } from '../src/renderer/components/StartFailureCard.js';
import type { FeatureData } from '../src/renderer/features.js';
import { fixStart, insteadOfButton, type StartFixActions } from '../src/renderer/start-fix.js';

/**
 * A CLAUDE CODE THAT IS THERE AND DOES NOT RUN AT ALL (Tynn #1525). It quit as it started and gave no reason, and the card's one
 * button was Try again, which can only fail again. The Toolchain page knows better: it runs `claude --version`. Driven here with the
 * real session host, prism-acp's real driver and the real check, on a machine whose only `claude` is a program that does not run.
 */
const WIN = process.platform === 'win32';
const noTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const KEPT = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'PNPM_HOME', 'SCOOP', 'GENIE2_CLAUDE_BINARY'] as const;
let dir: string;
let before: Array<readonly [string, string | undefined]>;
const hosts: SessionHost[] = [];
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-start-broken-'));
    for (const name of ['bin', 'home', 'work']) await mkdir(join(dir, name));
    before = KEPT.map((name) => [name, process.env[name]] as const);
    for (const name of KEPT) delete process.env[name];
    // Its own `claude` first, then what a stand-in needs to run at all.
    process.env['PATH'] = [join(dir, 'bin'), ...(WIN ? [] : ['/usr/bin', '/bin'])].join(delimiter);
    for (const name of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) process.env[name] = join(dir, 'home');
});
afterEach(async () => {
    for (const host of hosts.splice(0)) { host.stopAll(); await host.settled(); }
    for (const name of KEPT) delete process.env[name];
    for (const [name, value] of before) if (value !== undefined) process.env[name] = value;
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

/**
 * A program that runs, for Windows (Tynn #1530), where a script cannot stand in for claude.exe: made once with the compiler of Windows itself.
 * It answers `--version`, and quits as an agent with what the file beside it says. For 64 bit, as Claude Code is: the check reads that first.
 */
let made: string | null = null;
beforeAll(() => {
    if (!WIN) return;
    made = mkdtempSync(join(tmpdir(), 'genie-stand-in-'));
    const source = `using System; using System.IO; static class StandIn { static int Main(string[] args) {
        if (args.Length > 0 && args[0] == "--version") { Console.WriteLine("2.1.300 (Claude Code)"); return 0; }
        Console.Error.Write(File.ReadAllText(Path.ChangeExtension(System.Reflection.Assembly.GetExecutingAssembly().Location, ".said"))); return 1; } }`;
    writeFileSync(join(made, 'claude.cs'), source);
    execFileSync(join(process.env['SystemRoot'] ?? 'C:/Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
        ['/nologo', '/platform:x64', '/target:exe', `/out:${join(made, 'claude.exe')}`, join(made, 'claude.cs')], { timeout: 60_000, windowsHide: true });
}, 90_000);
afterAll(() => { if (made) rmSync(made, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

/** The `claude` of this machine. One that does not run is on Windows a program file that is none: Windows will not start it. */
async function claudeIs(script: string): Promise<void> {
    const file = join(dir, 'bin', WIN ? 'claude.exe' : 'claude'), says = /echo "([^"]+)" >&2/.exec(script)?.[1] ?? '';
    if (WIN && script.includes('--version')) { await writeFile(join(dir, 'bin', 'claude.said'), says); await copyFile(join(made!, 'claude.exe'), file); }
    else await writeFile(file, script);
    await chmod(file, 0o755);
}
const QUITS = '#!/bin/sh\nexit 1\n';
/** It runs, and quits only when it is started as an agent. */
const ANSWERS = '#!/bin/sh\n[ "$1" = --version ] && echo "2.1.300 (Claude Code)" && exit 0\nexit 1\n';

const run: ProviderHealthPorts['run'] = (binary, args, options) => new Promise((done, failed) => {
    execFile(binary, [...args], { timeout: options?.timeoutMs ?? 30_000 }, (error, stdout, stderr) => {
        const code = (error as { code?: unknown } | null)?.code;
        if (error && typeof code !== 'number') failed(error);
        else done({ exitCode: typeof code === 'number' ? code : 0, stdout, streams: { stdout, stderr } });
    });
});

/** Genie's own two parts, joined as genie-host joins them: the sessions, and the book of what each check of a CLI found. */
function machine(options: { readonly checked?: () => Promise<void> } = {}) {
    const book: ProviderHealthBook = new ProviderHealthBook(async (provider) => {
        const health = await checkProviderHealth(provider, realProviderHealthPorts(run));
        await options.checked?.();
        host.cliMeasured(provider);
        host.cliRuns(provider, health.installed || health.fault === 'missing' ? null : health.words);
        return health;
    });
    const asked: string[] = [];
    const host: SessionHost = new SessionHost({
        // The driver starts none without the lists of its guard (Tynn #1192), which genie-host gives.
        driverFor: (agent, cwd, thread, more) => realDriverFor(agent, cwd, thread, { ...more, plugins: { marketplaces: [], disabled: [], allowed: [], continueWithoutPolicy: true } }),
        userData: dir, processTree: noTree, stopGraceMs: 0, prepareMcpServers: async () => [],
        startUnexplained: (provider) => { asked.push(provider); void book.refresh(provider); return book.problem(provider); },
    });
    hosts.push(host);
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'atlas' });
    const told: string[] = [];
    host.subscribe((id) => { const f = host.probe(id)?.failure; if (f && f.reasonComing !== true && told.at(-1) !== f.reason) told.push(f.reason); });
    const start = async () => {
        expect(host.start(record, join(dir, 'work'))).toEqual({ ok: true });
        await vi.waitFor(() => { const now = host.probe(record.id); expect([now?.failure == null, now?.running]).toEqual([false, false]); }, { timeout: 20_000, interval: 50 });
    };
    const card = () => host.probe(record.id)?.failure?.start;
    /** What its card's button says, or what is said where there is no card. */
    const button = () => { const now = card(); return now === undefined ? `no card: ${host.probe(record.id)?.failure?.reason ?? 'no failure'}` : startFixOf(now).label; };
    /** What the agent's stream says of the run that failed. */
    const stream = () => host.ledgerFor(record.id).map((r) => r.event as { kind: string; message?: string }).filter((e) => e.kind === 'notice' && e.message?.startsWith('The run failed: ')).map((e) => e.message!);
    return { book, host, record, told, asked, start, card, button, stream };
}
const settle = (book: ProviderHealthBook) => vi.waitFor(() => { expect(book.latest('claude')).not.toBeNull(); }, { timeout: 20_000, interval: 20 });

const DOES_NOT_RUN = /^Claude Code is installed but does not run: `claude --version` failed \(.+\)\.$/;

/** Said only where Genie's own check of the program had no answer when the wait for it was over. */
const CHECK_SILENT = 'Genie checked whether its program runs at all, and that check gave no answer in time.';
/** Windows does not start a file that is no program: the driver's own words for it, and nothing of an end, for nothing was started. */
const WINDOWS_SAID = 'failed to spawn: failed to start the provider (216).';

describe('an agent started where Claude Code is there and does not run', () => {
    it('says that it does not run and why, and offers Repair', async () => {
        await claudeIs(QUITS);
        const m = machine();
        await m.start();
        await vi.waitFor(() => { expect(m.button()).toBe('Repair Claude Code'); }, { timeout: 20_000, interval: 50 });
        expect(m.card()?.words).toMatch(DOES_NOT_RUN);
        expect(m.host.probe(m.record.id)?.failure?.reason).toBe(m.card()?.words);
        expect(m.asked).toEqual(['claude']);
        // Not known before: what an alert says waits for the check, so it is never that no reason was given.
        expect(m.told).toEqual([m.card()?.words]);
        // Nor is it in the stream, which says it once (Tynn #1530).
        expect(m.stream()).toEqual([expect.stringContaining(`The run failed: ${m.card()!.words}`)]);
    }, 60_000);

    it.skipIf(WIN)('also when the system could not start it at all', async () => {
        await claudeIs('#!/no/such/interpreter\n');
        const m = machine();
        await m.start();
        await vi.waitFor(() => { expect(m.button()).toBe('Repair Claude Code'); }, { timeout: 20_000, interval: 50 });
        expect(m.card()?.words).toMatch(DOES_NOT_RUN);
        expect(m.told).toEqual([m.card()?.words]);
    }, 60_000);

    it('known from the last check: the first reason told, in the notice too, is that one', async () => {
        await claudeIs(QUITS);
        const m = machine();
        await m.book.refresh('claude');
        await m.start();
        expect(m.button()).toBe('Repair Claude Code');
        expect(m.told).toEqual([expect.stringMatching(DOES_NOT_RUN)]);
    }, 60_000);

    it('CONTROL: one that runs and quits as it starts keeps Try again', async () => {
        await claudeIs(ANSWERS);
        const m = machine();
        await m.start();
        await settle(m.book);
        expect(m.book.latest('claude')?.version).toBe('2.1.300');
        expect(m.button()).toBe('Try again');
        expect(m.card()?.words).toBe('Claude Code quit as it started and gave no reason.');
        await vi.waitFor(() => { expect(m.stream()).toEqual(['The run failed: Claude Code quit as it started and gave no reason. (exit code 1).']); }, { timeout: 20_000, interval: 50 });
    }, 60_000);

    it('ended while it is being checked, its stream still says that it failed (Tynn #1530)', async () => {
        await claudeIs(QUITS);
        let open = (): void => {};
        const held = new Promise<void>((done) => { open = done; }), m = machine({ checked: () => held });
        await m.start();
        expect(m.stream()).toEqual([]);
        await m.host.settled();
        expect(m.stream()).toHaveLength(1);
        open(); await settle(m.book);
        expect(m.stream()).toHaveLength(1);
    }, 60_000);

    it('a check that never answers: its stream says that it failed once the wait is over, with no stop (Tynn #1530)', async () => {
        await claudeIs(QUITS);
        let open = (): void => {};
        const held = new Promise<void>((done) => { open = done; }), m = machine({ checked: () => held });
        await m.start();
        expect(m.stream()).toEqual([]);
        await vi.waitFor(() => { expect(m.stream()).toEqual([`The run failed: ${WIN ? WINDOWS_SAID : 'Claude Code quit as it started and gave no reason. (exit code 1).'} ${CHECK_SILENT}`]); }, { timeout: 15_000, interval: 50 });
        open(); await settle(m.book);
        expect(m.stream()).toHaveLength(1);
    }, 60_000);

    it('started again while it is being checked: the line of the run before stands in its chat before all of the new run (Tynn #1530)', async () => {
        await claudeIs(QUITS);
        let open = (): void => {};
        const held = new Promise<void>((done) => { open = done; }), m = machine({ checked: () => held });
        await m.start();
        m.host.stop(m.record.id);
        await vi.waitFor(() => m.start(), { timeout: 30_000, interval: 100 });
        m.host.notice(m.record.id, 'said in the new run', { chat: true });
        const { rows } = await m.host.historyRows(m.record.id, { limit: 100, maxBytes: 1_000_000 });
        const said = rows.map((r) => (r.event as { message?: string }).message ?? '').filter((words) => words.startsWith('The run failed: ') || words === 'said in the new run');
        expect(said).toEqual([expect.stringMatching(/^The run failed: /), 'said in the new run', expect.stringMatching(/^The run failed: /)]);
        open(); await settle(m.book);
    }, 60_000);

    it('what another agent is asked for meanwhile does not write its line before the reason is known (Tynn #1530)', async () => {
        await claudeIs(QUITS);
        let open = (): void => {};
        const held = new Promise<void>((done) => { open = done; }), m = machine({ checked: () => held }), other = mintAgentId();
        await m.start();
        await m.host.tell(other, 'a word');
        await m.host.toolOutput(other, 'none');
        await m.host.attachment(other, 'none');
        await m.host.historyRows(other, { limit: 10, maxBytes: 10_000 });
        expect(m.stream()).toEqual([]);
        open();
        await vi.waitFor(() => { expect(m.stream()).toEqual([expect.stringContaining('The run failed: Claude Code is installed but does not run')]); }, { timeout: 20_000, interval: 50 });
    }, 60_000);

    it('CONTROL: a start whose reason is known keeps it, and no check is asked for', async () => {
        await claudeIs('#!/bin/sh\n[ "$1" = --version ] && echo "2.1.300 (Claude Code)" && exit 0\necho "Not logged in" >&2\nexit 1\n');
        const m = machine();
        await m.start();
        await m.book.refresh('claude');
        expect(m.button()).toBe('Sign in again');
        expect(m.asked).toEqual([]);
    }, 60_000);
});

describe('once it runs', () => {
    it('repaired while the card stands: nothing is wrong any more, and the agent offers Start', async () => {
        await claudeIs(QUITS);
        const m = machine();
        await m.start();
        await vi.waitFor(() => { expect(m.button()).toBe('Repair Claude Code'); }, { timeout: 20_000, interval: 50 });
        await claudeIs(ANSWERS);
        await m.book.refresh('claude');
        const now = m.host.probe(m.record.id)!;
        expect([now.failure, now.turnState, now.running]).toEqual([null, 'stopped', false]);
        expect(headerActions(now, 'declared')).toMatchObject({ start: true, restart: false });
    }, 60_000);

    it('an old finding that is no longer true: the card says again what the start itself said', async () => {
        await claudeIs(QUITS);
        let open = (): void => {};
        let held: Promise<void> | null = null;
        const m = machine({ checked: () => held ?? Promise.resolve() });
        await m.book.refresh('claude');
        await claudeIs(ANSWERS);
        held = new Promise((done) => { open = done; });
        await m.start();
        expect(m.button()).toBe('Repair Claude Code');
        open();
        await vi.waitFor(() => { expect(m.button()).toBe('Try again'); }, { timeout: 20_000, interval: 50 });
        expect(m.host.probe(m.record.id)?.failure?.reason).toBe('Claude Code quit as it started and gave no reason.');
    }, 60_000);
});

describe('its card', () => {
    const card: StartFailure = { cause: 'unknown', words: 'Claude Code is installed but does not run.', said: [], ended: null, broken: 'claude-code' };

    it('one button, "Repair Claude Code", which works while the host repairs it, also from another window', () => {
        const drawn = renderToStaticMarkup(<StartFailureCard failure={card} onFix={async () => ({ ok: true })} />);
        expect(drawn.match(/<button/g)).toHaveLength(1);
        expect(drawn).toContain('data-start-fix="repair-claude-code"');
        expect(drawn).toContain('Repair Claude Code');
        expect(renderToStaticMarkup(<StartFailureCard failure={card} programsAtWork={['claude-code']} onFix={async () => ({ ok: true })} />)).toContain('Repairing…');
    });

    it('it is of the machine: a window with one workspace, or one that only looks, is told who may instead', () => {
        expect(insteadOfButton(card, 'studio', 'all')).toBeUndefined();
        for (const may of ['workspace', 'look'] as const) expect(insteadOfButton(card, 'studio', may), may).toContain('studio');
    });

    it('a window of an older Genie, which does not know the field, offers Try again', () => {
        const { broken: _broken, ...old } = card;
        expect(startFixOf(old).label).toBe('Try again');
    });
});

describe('what its button does', () => {
    const actions = (refusals: readonly object[] = []) => {
        const did: string[] = [];
        const answer = async (word: string) => { did.push(word); return { ok: true as const }; };
        const a: StartFixActions = {
            restart: (id) => answer(`restart ${id}`), fresh: (id) => answer(`fresh ${id}`), signIn: (id) => answer(`sign in ${id}`),
            repair: async () => { did.push('repair its settings file'); return { ok: true, done: true, put: null }; }, switchOff: async () => ({ ok: true, done: true, off: [] }),
            act: async (action) => { did.push(JSON.stringify(action)); return { toolchain: { refusals } } as unknown as FeatureData; },
        };
        return { did, a };
    };

    it('repairs it as the Toolchain page does, then starts the agent', async () => {
        const { did, a } = actions();
        expect(await fixStart('a1', 'repair-claude-code', a)).toEqual({ ok: true });
        expect(did).toEqual(['{"kind":"toolchain.repairCli","tool":"claude-code"}', 'restart a1']);
    });

    it('a repair that fails says why, and starts nothing', async () => {
        const { did, a } = actions([{ tool: 'claude-code', reason: 'The download failed.' }]);
        expect(await fixStart('a1', 'repair-claude-code', a)).toEqual({ ok: false, reason: 'The download failed.' });
        expect(did).toHaveLength(1);
    });
});

describe('genie-host joins the two', () => {
    const src = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
    it('every measurement of a CLI is told to the sessions, and a start nothing explains asks for one', () => {
        expect(src).toMatch(/new ProviderHealthBook\(async \(provider, own, signal\) => \{[^}]*signal\?\.throwIfAborted\(\);[^}]*hostForNotes\?\.cliRuns\(provider, cannotRunWords\(health\)\);[^}]*return health;/);
        expect(src).toContain('startUnexplained: (provider) => { void providerHealth.refresh(provider); return providerHealth.problem(provider); },');
    });
});
