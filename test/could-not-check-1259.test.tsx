// @vitest-environment happy-dom
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProviderHealth } from '../src/core/provider-health.js';
import { startupTasks } from '../src/core/startup-updates.js';
import { isHere, type ToolStatus } from '../src/core/toolchain.js';
import { diagnose, switchDriver, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { nativeFeatureToolchain } from '../src/main/feature-native-toolchain.js';
import { ProviderHealthBook, checkProviderHealth, realProviderHealthPorts, type ProviderHealthPorts } from '../src/main/provider-health.js';
import { missingCli, realProgramPorts } from '../src/main/session-host.js';
import { probeToolNamed } from '../src/main/toolchain-prober.js';
import { EMPTY_SNAPSHOT } from '../src/renderer/bridge.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type ActOutcome, type FeatureAction, type FeatureData } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';
import { toolchainProblems } from '../src/renderer/toolchain-view.js';

/*
 * "COULD NOT CHECK" IS NOT "NOT INSTALLED" (Tynn #1259). A check of an agent CLI that ends in an error of its own left the row to a
 * plain `claude --version` on the PATH, so a CLI that was there read "Not installed", with an install nobody needs. And the page
 * that shows it says what it is doing from the moment it opens: nothing is grey for good.
 */

const WHY = 'The disk did not answer.';
const well = (provider: string): ProviderHealth => ({ provider, ok: true, installed: true, signedIn: true, version: '2.1.300', program: '/opt/bin/claude', fault: null, words: null, checkedAt: 1 });
const gone = (provider: string): ProviderHealth => ({ ...well(provider), ok: false, installed: false, signedIn: null, version: null, program: null, fault: 'missing', words: 'Claude Code is not installed on this machine' });

/** Genie's own Toolchain over a book whose checks answer like this. */
async function rowOf(check: (provider: string) => Promise<ProviderHealth>, times = 1): Promise<ToolStatus> {
    const home = mkdtempSync(join(tmpdir(), 'genie-1259-'));
    try {
        const tc = nativeFeatureToolchain({
            home, providerHealth: new ProviderHealthBook(check), busy: () => {},
            activity: async () => ({ agents: [], processes: [], services: [] }) as never, download: async () => { throw new Error('offline'); },
        });
        for (let i = 1; i < times; i++) await tc.probeTool!('claude-code');
        return await tc.probeTool!('claude-code');
    } finally { rmSync(home, { recursive: true, force: true }); }
}
const failing = async (): Promise<ProviderHealth> => { throw new Error('the disk did not answer'); };

describe('the row of a check that ended in an error', () => {
    it('says it could not be checked, with why; never that it is not installed', async () => {
        const row = await rowOf(async () => { throw new Error('The disk did not answer'); });
        expect(row).toMatchObject({ tool: 'claude-code', tone: 'unknown', unchecked: true, problem: WHY });
        expect(row.missing).toBeUndefined();
        expect(isHere(row)).toBe(true);
    }, 60_000);

    it('the next check that answers puts the normal row back, and so does one that finds none', async () => {
        for (const then of [well, gone]) {
            let checks = 0;
            const row = await rowOf(async (provider) => { checks += 1; if (checks === 1) throw new Error('x'); return then(provider); }, 2);
            expect(row.unchecked, then.name).toBeUndefined();
            expect(row).toMatchObject(then === well ? { installed: '2.1.300' } : { tone: 'broken', missing: true, installed: null });
        }
    }, 60_000);

    it('why is one line with no key in it, and an error that says nothing has words too', async () => {
        const key = ['sk', 'ant', 'a1B2c3D4e5F6g7H8'].join('-');
        const row = await rowOf(async () => { throw new Error(`it said ${key}\nand more`); });
        expect(row.problem).toBe('it said [hidden].');
        expect((await rowOf(async () => { throw new Error(''); })).problem).toBe('The check stopped and gave no reason.');
    }, 60_000);

    it('a check an install overtook is made again: it has no reason of its own to give', async () => {
        let checks = 0;
        const book: ProviderHealthBook = new ProviderHealthBook(async (provider) => {
            checks += 1;
            if (checks === 1) book.outdated(provider);
            return well(provider);
        });
        const told = (book as unknown as { told?: (p: string) => Promise<unknown> }).told?.('claude');
        expect(await told).toMatchObject({ installed: true, version: '2.1.300' });
        expect(checks).toBe(2);
    });
});

describe('a program that is there and cannot be opened', () => {
    const env = { PATH: '/usr/bin:/opt/bin', HOME: '/home/client' };
    const ports = (barred: Record<string, string>, files: readonly string[] = []): ProviderHealthPorts => ({
        platform: 'linux', arch: 'x64', env, now: () => 7, isFile: (p) => files.includes(p), readText: () => '', readHead: () => null, realpath: (p) => p,
        chosen: () => null, names: () => [], barred: (p: string) => barred[p] ?? null,
        run: async (_program, args) => ({ exitCode: 0, stdout: args.includes('--version') ? '2.1.300' : '' }),
    } as ProviderHealthPorts);

    it('the check comes to no answer, and names the file', async () => {
        await expect(checkProviderHealth('claude', ports({ '/opt/bin/claude': 'EACCES' }))).rejects.toThrow('This computer did not let Genie open /opt/bin/claude: you have no permission to open it.');
    });
    it('…and so does one its link leads to', async () => {
        const at = { ...ports({ '/data/claude': 'EIO' }, ['/opt/bin/claude']), realpath: () => '/data/claude' };
        await expect(checkProviderHealth('claude', at)).rejects.toThrow('This computer did not let Genie open /data/claude: the disk reported an error.');
    });
    it.each([
        ['EPERM', ': you have no permission to open it.'], ['ELOOP', ': it is a link that leads to itself.'],
        // One nobody has words for: no code on the screen, and nothing made up.
        ['EWHATEVER', '.'],
    ])('why is said in plain words (%s), and the code goes to the log alone', async (code, ending) => {
        const log: string[] = [];
        const book = new ProviderHealthBook((provider) => checkProviderHealth(provider, ports({ '/opt/bin/claude': code })), (line) => { log.push(line); });
        await book.refresh('claude');
        expect(book.unchecked('claude')).toBe(`This computer did not let Genie open /opt/bin/claude${ending}`);
        expect(log).toEqual([`claude could not be checked: This computer did not let Genie open /opt/bin/claude${ending} [${code}]`]);
    });
    it('CONTROL: none there is still "not installed\", and one further along the PATH is the one that runs', async () => {
        expect(await checkProviderHealth('claude', ports({}))).toMatchObject({ installed: false, fault: 'missing' });
        expect(await checkProviderHealth('claude', ports({ '/usr/bin/claude': 'EACCES' }, ['/opt/bin/claude']))).toMatchObject({ installed: true, program: '/opt/bin/claude' });
    });
    it('Claude desktop\'s own command on Windows is no Claude Code, opened or not', async () => {
        const alias = 'C:\\Users\\client\\AppData\\Local\\Microsoft\\WindowsApps\\claude.exe';
        const windows = { ...ports({ [alias]: 'EACCES' }), platform: 'win32' as const, env: { PATH: alias.slice(0, alias.lastIndexOf('\\')), PATHEXT: '.EXE' } };
        expect(await checkProviderHealth('claude', windows)).toMatchObject({ fault: 'missing' });
        expect(missingCli('claude', windows.env, windows)).toBe('claude-code');
    });
    it('an agent that could not start with it is not told to install it; with none there it is', () => {
        expect(missingCli('claude', env, ports({ '/opt/bin/claude': 'EACCES' }))).toBeNull();
        expect(missingCli('claude', env, ports({}))).toBe('claude-code');
    });
    it('on a real disk: a link that leads to itself is there and cannot be opened; a name that is not there is not', () => {
        const dir = mkdtempSync(join(tmpdir(), 'genie-1259-'));
        try {
            const loop = join(dir, 'claude');
            symlinkSync(loop, loop, 'junction');
            for (const real of [realProviderHealthPorts(async () => ({ exitCode: 0, stdout: '' })), realProgramPorts({})] as Array<{ barred?: (p: string) => string | null }>) {
                expect(real.barred?.(loop)).toMatch(/^[A-Z]+$/);
                expect(real.barred?.(join(dir, 'codex'))).toBeNull();
                expect(real.barred?.(dir)).toBeNull();
            }
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});

describe('the other tools', () => {
    const git = (code: string) => probeToolNamed('git', async () => { throw Object.assign(new Error(code), { code }); }, async () => null, 'linux');
    it('one that ran out of time did not answer; one that is not there is not installed', async () => {
        expect(await git('ETIMEDOUT')).toMatchObject({ installed: null, tone: 'unknown', unanswered: true, problem: '`git --version` did not answer in time.' });
        expect(await git('ENOENT')).toMatchObject({ installed: null, tone: 'not-installed' });
    });
});

describe('what an agent is told', () => {
    it('Diagnose and a switch do not call it "not installed"', async () => {
        const book = new ProviderHealthBook(failing);
        await book.refreshAll(['claude', 'codex']);
        const ports = {
            registry: { find: () => ({ id: 'a1', workspaceId: 'w', provider: 'claude', name: 'atlas', instructions: 'x', threadId: null }) },
            workspacePathFor: () => '/w', cwdFor: () => '/w', readManifest: async () => null, providerAgain: (p: string) => book.again(p),
            providerInstalled: (p: string) => book.installed(p), providerProblem: (p: string) => book.problem(p), signedIn: () => false, host: { probe: () => null },
        } as unknown as AgentOpsPorts;
        expect(JSON.stringify(await diagnose(ports, 'a1'))).not.toMatch(/not installed|install-provider/);
        expect(JSON.stringify(await switchDriver(ports, 'a1', 'codex'))).not.toMatch(/not installed/);
    });
    it('the start\'s update log says it could not be checked', async () => {
        const said: string[] = [];
        await startupTasks({
            providers: [{ provider: 'claude', label: 'Claude Code', npmPackage: '@anthropic-ai/claude-code' }], check: (p) => new ProviderHealthBook(failing).refresh(p), latest: async () => '2.2.0',
            update: async () => ({ kind: 'repaired', from: 'a', to: 'b' }), log: (line) => { said.push(line); },
        });
        expect(said).toEqual(['startup updates: Claude Code could not be checked']);
    });
});

// ---- the pages

const tool = (over: Partial<ToolStatus> = {}): ToolStatus => ({ tool: 'claude-code', installed: null, latest: '2.1.300', tone: 'not-installed', source: null, ...over });
const unchecked = tool({ tone: 'unknown', unanswered: true, unchecked: true, problem: WHY } as Partial<ToolStatus>);
const missing = tool({ tone: 'broken', missing: true, problem: 'Claude Code is not installed' });
const section = (...tools: ToolStatus[]) => ({ tools, checkedAt: Date.now() }) as NonNullable<FeatureData['toolchain']>;

let host: HTMLDivElement;
let root: Root;
let sent: FeatureAction[];
let answers: Array<(outcome: ActOutcome) => void>;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.append(host); root = createRoot(host); sent = []; answers = [];
});
// Every press is answered: a button's work is the window's, and one left at work here would take no press in the next test.
afterEach(async () => { await answer({ ok: true }); act(() => root.unmount()); host.remove(); });
/** The host, whose answer comes when the test says. */
const onAction = (a: FeatureAction) => { sent.push(a); return new Promise<ActOutcome>((done) => { answers.push(done); }); };
const answer = (outcome: ActOutcome) => act(async () => { answers.splice(0).forEach((done) => done(outcome)); });
const q = (sel: string) => host.querySelector<HTMLElement>(sel);
const press = (sel: string) => act(async () => { q(sel)!.click(); });
const toolchain = (tc: FeatureData['toolchain'], selected?: string) => act(async () => root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: tc }} onAction={onAction} onNavigate={() => {}} {...(selected ? { selected } : {})} />));
const LOOK = { host: 'studio', driver: null, driving: false, locked: false, viewOnly: true, readonly: false, isOwner: false, onTakeControl: () => {}, onDisconnect: () => {} };
const shell = (route: string, tc: FeatureData['toolchain'], look = false, workspaces: readonly { id: string; path: string; agentsKnown: boolean }[] = [{ id: 'w', path: '/w/w', agentsKnown: true }]) => act(async () => root.render(
    <Shell route={route} snapshot={{ ...EMPTY_SNAPSHOT, workspaces: [...workspaces], deckItems: [] }} features={{ ...EMPTY_FEATURES, toolchain: tc }} onFeature={(a) => onAction(a)}
        servable={['dashboard', 'agent', 'settings', 'knowledge']} agentDetail={null} agentResolved selectedRowId={null} chatThread={null} pinned={null}
        onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}}
        onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} now={1} {...(look ? { remote: LOOK } : {})} />,
));
const providers = (tc: FeatureData['toolchain'], look = false) => shell('genie://settings/providers', tc, look);
const block = () => q('[data-settings-providers]')!;

describe('the Toolchain page', () => {
    const card = () => q('[data-tool-card="claude-code"]')!;
    it('the list and the card both say it could not be checked, with why; neither offers an install', async () => {
        await toolchain(section(unchecked));
        expect(toolchainProblems(section(unchecked))).toMatchObject([{ title: 'Genie could not check Claude Code', why: WHY, label: 'Check now' }]);
        expect(q('[data-problem="claude-code"]')!.textContent).toBe(`Genie could not check Claude Code${WHY}Check now`);
        expect(q('[data-in-use="claude-code"]')!.textContent).toBe('Could not check');
        expect(q('[data-tool-problem="claude-code"]')!.textContent).toBe(WHY);
        expect(card().querySelector('[data-card-status]')!.getAttribute('aria-label')).toBe('Could not check');
        expect(host.textContent).not.toMatch(/not installed|isn't installed|Claude Code did not answer/i);
        // CONTROL: "Check and repair", over all of them, stays; no button of its own says Repair.
        expect(host.textContent).not.toMatch(/Repair/);
        expect(q('[data-action="toolchain-install"], [data-action="toolchain-repair-cli"]')).toBeNull();
    });
    it('after a check the card says it once: no "Failed" beside "Could not check"', async () => {
        const ran = (t: ToolStatus, reason: string) => ({ ...section(t), checkRun: { running: false, rows: { [t.tool]: { state: 'failed', reason } } } }) as unknown as NonNullable<FeatureData['toolchain']>;
        await toolchain(ran(unchecked, 'it could not be checked'));
        expect(card().querySelector('[data-check-state]')).toBeNull();
        expect(card().textContent!.match(/could not (be )?check/gi)).toHaveLength(1);
        // CONTROL: where nothing else says it the line stays, with no gap before its colon.
        await toolchain(ran(tool({ tone: 'up-to-date', installed: '2.1.300' } as Partial<ToolStatus>), 'no source could name its newest version'));
        const line = card().querySelector('[data-check-state="failed"]')!;
        expect(line.textContent).toBe('Failed: no source could name its newest version');
        expect([...line.childNodes].filter((n) => n.textContent !== '')).toHaveLength(1);
    });
    it('its panel claims neither', async () => {
        await toolchain(section(unchecked), 'claude-code');
        expect(q('[data-toolchain-panel="claude-code"]')!.textContent).toContain('Genie could not check Claude Code.');
        expect(q('[data-toolchain-panel="claude-code"]')!.textContent).not.toMatch(/on this machine\./);
    });
    it.each([['the card', '[data-action="toolchain-check-again"]'], ['the list', '[data-problem-action="claude-code"]']])('Check now of %s checks this one, and works from the press', async (_where, button) => {
        await toolchain(section(unchecked));
        await answer({ ok: true });
        sent = [];
        await press(button);
        expect(sent).toEqual([{ kind: 'toolchain.checkUpdates', tool: 'claude-code' }]);
        for (const both of ['[data-action="toolchain-check-again"]', '[data-problem-action="claude-code"]']) expect(q(both)!.getAttribute('aria-busy'), both).toBe('true');
        await answer({ ok: true });
        expect(q(button)!.getAttribute('aria-busy')).toBeNull();
    });
    it('a scan that fails says so, with why; Check now asks again', async () => {
        await toolchain(null);
        expect(sent).toEqual([{ kind: 'toolchain.check' }]);
        expect(q('[data-tool-scan="checking"]')!.textContent).toContain('Checking what is installed');
        await answer({ ok: false, reason: WHY });
        expect(q('[data-tool-scan="failed"]')!.textContent).toBe(`Genie could not check what is installed${WHY}Check now`);
        expect(q('[data-skeleton]')).toBeNull();
        await press('[data-action="tool-scan-again"]');
        expect(sent).toHaveLength(2);
        expect(q('[data-tool-scan="checking"]')).not.toBeNull();
    });
});

describe('Settings, Providers', () => {
    it('asks for the scan itself, once, and says it is checking', async () => {
        await providers(null);
        expect(sent).toEqual([{ kind: 'toolchain.check' }]);
        expect(q('[data-tool-scan="checking"]')!.getAttribute('aria-label')).toBe('Checking what is installed');
        // Drawn again as the window draws it, with everything it is handed made anew.
        await providers(null);
        expect(sent).toHaveLength(1);
        await providers(section(tool({ installed: '2.1.300', tone: 'up-to-date' })));
        expect(q('[data-provider="claude"]')!.textContent).toContain('2.1.300');
        expect(q('[data-tool-scan]')).toBeNull();
    });
    it('has the same rows while it is checked as after, at work, so nothing below them moves when the answer comes', async () => {
        await providers(null);
        const rows = () => [...block().querySelectorAll('[data-provider-row]')], drawn = () => rows().map((r) => [r.getAttribute('data-provider-row'), r.className]);
        const before = drawn();
        expect(before.map(([provider]) => provider)).toEqual(['claude', 'codex']);
        // One height whatever stands in it: a row with a button is not taller than one without.
        for (const [, look] of before) expect(look).toContain('min-h-');
        for (const r of rows()) expect([r.textContent, r.querySelectorAll('.animate-spin').length, r.querySelectorAll('button').length]).toEqual(['checking', 1, 0]);
        await providers(section(missing, tool({ tool: 'codex', installed: '0.179.0', tone: 'up-to-date' })));
        expect(q('[data-tool-scan]')).toBeNull();
        expect(drawn()).toEqual(before);
    });
    it('a scan that fails, or comes to nothing, is not left turning', async () => {
        await providers(null);
        await answer({ ok: false, reason: WHY });
        expect(q('[data-tool-scan="failed"]')!.textContent).toContain(WHY);
        await press('[data-action="tool-scan-again"]');
        await answer({ ok: true });
        expect(q('[data-tool-scan="failed"]')!.textContent).toContain('The check came to no answer.');
    });
    it('could not check: with why and Check now, and no install', async () => {
        await providers(section(unchecked, tool({ tool: 'codex', installed: '0.179.0', tone: 'up-to-date' })));
        await answer({ ok: true });
        const row = q('[data-provider="claude"]')!;
        expect(row.textContent).toBe(`could not check${WHY}Check now`);
        sent = [];
        await press('[data-action="provider-check-claude"]');
        expect(sent).toEqual([{ kind: 'toolchain.checkUpdates', tool: 'claude-code' }]);
        expect(q('[data-action="provider-check-claude"]')!.getAttribute('aria-busy')).toBe('true');
    });
    it('one that was not there is looked for again: "checking", then what was found', async () => {
        await providers(section(missing));
        expect(q('[data-provider="claude"]')!.textContent).toBe('checking');
        await answer({ ok: true });
        expect(q('[data-provider="claude"]')!.textContent).toBe('not installedInstall in Toolchain');
    });
    it('a window that may only look asks for nothing and does not turn', async () => {
        await providers(null, true);
        expect(sent).toEqual([]);
        expect(q('[data-tool-scan="off"]')!.textContent).toBe('Not checked yet');
    });
});

it('the first-run page does not say that no agent CLI is installed', async () => {
    await shell('genie://dashboard', section(missing), false, []);
    expect(host.textContent).toContain('No agent provider is installed yet');
    await shell('genie://dashboard', section(unchecked), false, []);
    expect(host.textContent).not.toContain('No agent provider is installed yet');
});
