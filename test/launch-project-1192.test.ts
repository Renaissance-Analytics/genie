import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { warmLockIdentity } from '@particle-academy/prism-harness';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId, type AgentId, type AgentPermissions, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import { promptDeliveries } from '../src/core/prompt-delivery.js';
import { guardErrorWords, guardReportOf, startFailureWords, type DriverStartFailure as StartFailure } from '../src/core/plugin-guard.js';
import { ReminderBook } from '../src/core/inbox-reminders.js';
import { inboxNotices } from '../src/main/inbox-notices.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { wireInboxPush } from '../src/main/inbox-push.js';
import { CUT_BY_SETTING, CUT_BY_UNTRUST, fileNotReadWords, LOOK_FAILED, MAY_STILL_RUN, NOT_ENDED, notStartedAgain, OUTSIDE_MAY_RUN, STARTING_AGAIN, WORK_STOPPED } from '../src/core/plugin-words.js';
import { AgentSession, type DriverEvents } from '../src/core/session.js';
import { PluginGuardMemory, pluginGuardOption } from '../src/main/plugin-guard-memory.js';
import { CUT_TURN, type ShellLines } from '../src/core/shell-lines.js';

/**
 * TYNN #1192, WHICH SETTINGS A CLAUDE AGENT WORKS WITH. Under "ask before shell commands" and "edits only" an agent works without the
 * project's own Claude settings when the project brings a plugin. Genie looks at each start and before each piece of work.
 */
const own = vi.hoisted(() => ({ home: '' }));
vi.mock('../src/main/paths.js', async (original) => ({ ...await original<typeof import('../src/main/paths.js')>(), userHome: () => own.home }));
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { rmHomeSync, waitsForTheCopy } from './helpers/mail.js';

/** These tests start the worker that copies the mail. */
waitsForTheCopy();

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));
const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const roots: string[] = [];
// As the host does before it takes work (genie-host.ts): on Windows the first write to any chat otherwise waits for a program that reads who this
// process is, 5 s and more on a busy machine.
beforeAll(async () => { await warmLockIdentity(); }, 60_000);
afterAll(() => { for (const d of roots) rmHomeSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
let root = '', ws = '', account = '';
const THREAD = '11111111-2222-4333-8444-555555555555';
const put = (path: string, text: string) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text); return path; };
const json = (path: string, of: unknown) => put(path, JSON.stringify(of));
const inSkills = (name: string, of = ws) => { json(join(of, '.claude', 'skills', name, '.claude-plugin', 'plugin.json'), { name }); return join(of, '.claude', 'skills', name); };
beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-1192p-')));
    roots.push(root);
    ws = join(root, 'above', 'ws'); own.home = join(root, 'person'); account = join(own.home, '.claude');
    mkdirSync(ws, { recursive: true }); mkdirSync(account, { recursive: true });
});

describe('what a project brings', () => {
    const look = async (more: { cwd?: string; configDir?: string } = {}) => (await import('../src/main/workspace-plugins.js')).workspacePlugin({ cwd: ws, home: own.home, configDir: account, ...more });
    const none = { kind: 'none' };

    it('nothing: an empty folder, plain skills, plain settings, and what the person has themselves', async () => {
        expect(await look()).toEqual(none);
        put(join(ws, '.claude', 'skills', 'notes', 'SKILL.md'), 'Words');
        put(join(ws, '.claude', 'skills', 'README.md'), 'Words');
        json(join(ws, '.claude', 'settings.json'), { hooks: {}, enabledPlugins: { 'kit@shop': true, 'off@theirs': false }, extraKnownMarketplaces: { theirs: {} } });
        json(join(account, 'plugins', 'known_marketplaces.json'), { shop: { installLocation: join(account, 'plugins', 'marketplaces', 'shop') } });
        json(join(account, 'skills', 'mine', '.claude-plugin', 'plugin.json'), {});
        json(join(account, 'settings.json'), { enabledPlugins: { 'mine@own': true, 'kit@shop': true }, extraKnownMarketplaces: { own: {} } });
        expect(await look()).toEqual(none);
        // Also when the agent works in the person's own home folder, and when its account has another folder.
        expect(await look({ cwd: own.home })).toEqual(none);
        json(join(root, 'second', 'skills', 'mine', '.claude-plugin', 'plugin.json'), {});
        expect(await look({ cwd: own.home, configDir: join(root, 'second') })).toEqual(none);
    });

    it.each(['settings.json', 'settings.local.json'])('one that %s switches on from a marketplace the project names, or that is in the project', async (file) => {
        const at = join(ws, '.claude', file);
        // The person has switched it on too, so what is left is where it comes from.
        json(join(account, 'settings.json'), { enabledPlugins: { 'kit@shelf': true } });
        json(at, { extraKnownMarketplaces: { shelf: { source: { source: 'directory', path: './shelf' } } }, enabledPlugins: { 'kit@shelf': true } });
        expect(await look()).toEqual({ kind: 'found', name: 'kit@shelf', where: at, by: ['marketplace'] });
        // The person's list still has it when the project no longer names it.
        json(at, { enabledPlugins: { 'kit@shelf': true } });
        expect(await look()).toEqual(none);
        json(join(account, 'plugins', 'known_marketplaces.json'), { shelf: { source: { source: 'directory', path: join(ws, 'shelf') } } });
        expect(await look()).toMatchObject({ kind: 'found', name: 'kit@shelf' });
    });

    const kept = async (more: { cwd?: string } = {}) => (await import('../src/main/workspace-plugins.js')).keptPlugin({ cwd: ws, home: own.home, configDir: account, ...more }, THREAD);
    const shop = (at: string) => json(join(account, 'plugins', 'known_marketplaces.json'), { shop: { installLocation: at } });
    const yours = () => json(join(account, 'settings.json'), { enabledPlugins: { 'kit@shop': true } });

    describe('the person’s own', () => {
        const persons = async (configDir = account) => (await import('../src/main/workspace-plugins.js')).personsPlugins({ cwd: ws, home: own.home, configDir });
        const settings = (of: object, at = account) => json(join(at, 'settings.json'), of);
        const local = (path: string) => ({ source: { source: 'directory', path } });

        it('the marketplaces and plugins their settings in the account’s folder name, by source and real path', async () => {
            const shelf = join(root, 'shelf'), kit = join(account, 'plugins', 'cache', 'kit');
            mkdirSync(shelf); mkdirSync(kit, { recursive: true }); symlinkSync(shelf, join(root, 'way'), 'junction');
            // Its name is the one in its manifest, not its folder's; without that name it cannot be told to the driver.
            json(join(account, 'skills', 'mine', '.claude-plugin', 'plugin.json'), { name: 'my-tools' });
            put(join(account, 'skills', 'broken', '.claude-plugin', 'plugin.json'), '{ not json');
            json(join(account, 'skills', 'nameless', '.claude-plugin', 'plugin.json'), { name: ' ' });
            json(join(account, 'skills', 'unnamed', 'hooks', 'hooks.json'), {});
            settings({ extraKnownMarketplaces: { hub: { source: { source: 'github', repo: 'some/plugins' } }, far: { source: { source: 'git', url: 'https://example.com/a.git' } }, shelf: local(join(root, 'way')) }, enabledPlugins: { 'kit@hub': true, 'off@hub': false } });
            json(join(account, 'plugins', 'installed_plugins.json'), { plugins: { 'kit@hub': [{ installPath: kit }] } });
            expect(await persons()).toEqual({
                marketplaces: [{ name: 'hub', source: { source: 'github', repo: 'some/plugins' } }, { name: 'far', source: { source: 'git', url: 'https://example.com/a.git' } }, { name: 'shelf', source: { source: 'directory', path: shelf } }],
                allowed: [{ path: join(account, 'skills', 'mine'), source: 'my-tools@skills-dir' }, { path: kit, source: 'kit@hub' }], leftOut: ['broken', 'nameless', 'unnamed'],
            });
            // An added account has its own, and the project's settings add none.
            const second = join(root, 'second');
            settings({ extraKnownMarketplaces: { own: { source: { source: 'github', repo: 'other/one' } } } }, second);
            settings({ extraKnownMarketplaces: { theirs: { source: { source: 'github', repo: 'pro/ject' } } } }, join(ws, '.claude'));
            expect(await persons(second)).toEqual({ marketplaces: [{ name: 'own', source: { source: 'github', repo: 'other/one' } }], allowed: [], leftOut: [] });
        });

        it('one from a marketplace in a folder: also where Claude Code loads it from, which is that folder and not its copy', async () => {
            // Measured on 2.1.309, 2.1.310 and 2.1.358: `system/init` gives the plugin's folder in the marketplace, through a link too.
            const shelf = join(root, 'shelf'), copy = (name: string) => join(account, 'plugins', 'cache', 'shelf', name);
            json(join(shelf, '.claude-plugin', 'marketplace.json'), { name: 'shelf', plugins: [
                { name: 'one', source: './kits/one' }, { name: 'whole', source: './' }, { name: 'far', source: { source: 'github', repo: 'some/kit' } },
                { name: 'gone', source: './gone' }, { name: 'up', source: '../beside' }, { name: 'in', source: './in' }, { name: 'off', source: './off' },
            ] });
            for (const at of [join(shelf, 'kits', 'one'), join(shelf, 'off'), join(root, 'beside'), join(ws, 'in')]) mkdirSync(at, { recursive: true });
            symlinkSync(join(ws, 'in'), join(shelf, 'in'), 'junction'); symlinkSync(shelf, join(root, 'way'), 'junction');
            const on = ['one', 'whole', 'far', 'gone', 'up', 'in'];
            for (const name of [...on, 'off']) mkdirSync(copy(name), { recursive: true });
            settings({ extraKnownMarketplaces: { shelf: local(join(root, 'way')) }, enabledPlugins: Object.fromEntries(on.map((name) => [`${name}@shelf`, true])) });
            json(join(account, 'plugins', 'known_marketplaces.json'), { shelf: { ...local(join(root, 'way')), installLocation: join(root, 'way') } });
            json(join(account, 'plugins', 'installed_plugins.json'), { plugins: Object.fromEntries([...on, 'off'].map((name) => [`${name}@shelf`, [{ installPath: copy(name) }]])) });
            const has = (name: string, ...more: string[]) => [copy(name), ...more].map((path) => ({ path, source: `${name}@shelf` }));
            // One whose source leads out of the marketplace is not looked for there; one that leads into the workspace is not theirs.
            expect(await persons()).toEqual({
                marketplaces: [{ name: 'shelf', source: { source: 'directory', path: shelf } }],
                allowed: [...has('one', join(shelf, 'kits', 'one')), ...has('whole', shelf), ...has('far'), ...has('gone'), ...has('up')], leftOut: ['in@shelf'],
            });
            // Their settings name the folder; Claude Code's own list of them need not have it yet.
            const before = await persons(); rmSync(join(account, 'plugins', 'known_marketplaces.json'));
            expect(await persons()).toEqual(before);
            // The same marketplace, added by its list instead of its folder.
            const list = join(shelf, '.claude-plugin', 'marketplace.json'), all = { enabledPlugins: Object.fromEntries(on.map((name) => [`${name}@shelf`, true])) };
            settings({ extraKnownMarketplaces: { shelf: { source: { source: 'file', path: list } } }, ...all });
            expect(await persons()).toEqual({ ...before, marketplaces: [{ name: 'shelf', source: { source: 'file', path: list } }] });
            settings({ extraKnownMarketplaces: { shelf: local(join(root, 'way')) }, ...all });
            // A list that cannot be read adds nothing, and holds no start.
            put(join(shelf, '.claude-plugin', 'marketplace.json'), '{ not json');
            expect((await persons()).allowed).toEqual(on.flatMap((name) => has(name)));
        });

        it('one that only the list of known marketplaces has is left out, with its plugins', async () => {
            settings({ enabledPlugins: { 'kit@shop': true } });
            shop(join(account, 'plugins', 'marketplaces', 'shop'));
            expect(await persons()).toEqual({ marketplaces: [], allowed: [], leftOut: ['kit@shop'] });
        });
    });

    it('what cannot be read is said, never taken for nothing', async () => {
        const at = put(join(ws, '.claude', 'settings.json'), '{ not json');
        expect(await look()).toEqual({ kind: 'unread', where: at });
        rmSync(at);
        mkdirSync(at);
        expect(await look()).toEqual({ kind: 'unread', where: at });
    });
});

interface Fake { readonly launched: ShellLines | undefined; readonly unasked: boolean; readonly later: boolean; readonly untrusted: boolean; readonly without: boolean; readonly plugins: unknown; readonly events: DriverEvents; readonly prompts: unknown[]; readonly resumed: string | undefined }

describe('a Claude agent in a project that brings a plugin', () => {
    let runs: Fake[], record: AgentRecord, host: SessionHost, change: () => Promise<void>, dropped: { name: string; reason: string }[], refuse: Error | null, dying: (fake: Fake) => void, ends: ((fake: Fake) => () => Promise<unknown>) | null;
    const CLAUDE = 940_002;
    const driverFor: DriverFor = (_record, _cwd, _thread, extras) => (options) => {
        const fake: Fake = { launched: options.shellLines?.launch(extras?.unasked ? 'bare' : extras?.untrusted ? 'block' : undefined), unasked: extras?.unasked === true, later: extras?.later === true, untrusted: extras?.untrusted !== undefined, without: extras?.withoutProject !== undefined, plugins: extras?.plugins, events: options.events, prompts: [], resumed: options.resumeSessionId };
        runs.push(fake);
        return { start: () => { if (refuse) throw refuse; }, prompt: (content: unknown) => { fake.prompts.push(content); }, kill: () => { dying(fake); options.events.onExit?.(0, null); }, cliSessionId: null, setShellLines: () => change(), droppedMarketplaces: dropped, processTree: { providerPid: CLAUDE }, ...(ends ? { stop: ends(fake) } : {}) };
    };
    let FILES: Awaited<ReturnType<NonNullable<ConstructorParameters<typeof SessionHost>[0]['withoutProjectFilesFor']>>>;
    const files = () => ({ promptFile: '/g/prompt.md', promptText: 'Genie words', pluginDir: join(root, 'genie', 'plugin') });
    const set = (permissions: AgentPermissions) => { record = { ...record, permissions }; host.toolSettingChanged(record.id); };
    const start = async (permissions: AgentPermissions, more: Partial<AgentRecord> = {}, provider: AgentRecord['provider'] = 'claude') => {
        record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider, name: 'moic' }), permissions, threadId: THREAD, ...more };
        expect(host.start(record, ws)).toEqual({ ok: true });
        await vi.waitFor(() => { expect(runs).toHaveLength(1); });
        await tick(20);
    };
    /** What the chat was told, over every run. */
    let told: string[] = [];
    const notices = () => told;
    const said = (words: string) => notices().filter((n) => n.includes(words)).length;
    /** Those of them that are in the chat, not only among the agent's activity. */
    const inChat = (words: string) => host.rowsFor(record.id).filter(({ event: e }) => e.kind === 'notice' && e.chat === true && e.message.includes(words)).length;
    const got = (i: number) => JSON.stringify(runs[i]?.prompts ?? []);
    const WITHOUT = 'So this agent works without this project’s Claude settings', AGAIN = 'Genie starts this agent again', NOT_SENT = '/reload-plugins was not sent';
    const slow = { timeout: 15_000 };
    beforeEach(() => {
        runs = []; told = []; FILES = files(); change = async () => {}; dropped = []; refuse = null; dying = () => {}; ends = null;
        const notice = AgentSession.prototype.notice;
        vi.spyOn(AgentSession.prototype, 'notice').mockImplementation(function (this: AgentSession, message, how) { told.push(message); notice.call(this, message, how); });
        host = new SessionHost({ userData: join(root, 'data'), driverFor, processTree: noProcessTree, currentRecord: () => record, untrustedNow: () => false, withoutProjectFilesFor: async () => FILES });
    });
    afterEach(async () => { host.stopAll(); await host.settled(); vi.restoreAllMocks(); });

    it.each(['ask', 'edits'] as const)('starts without the project’s settings under "%s", says which plugin once, and gets its work', async (setting) => {
        const at = inSkills('own');
        await start(setting);
        expect(runs[0]).toMatchObject({ without: true, resumed: THREAD });
        expect(notices().find((n) => n.includes(WITHOUT))).toMatch(/“own”/);
        expect(notices().find((n) => n.includes(WITHOUT))).toContain(at);
        expect(inChat(WITHOUT)).toBe(1);
        host.prompt(record.id, 'look at the build', 'you');
        await vi.waitFor(() => { expect(got(0)).toContain('look at the build'); });
        expect(got(0)).toContain('Genie words');
        await tick(50);
        expect([runs.length, said(WITHOUT), said(AGAIN)]).toEqual([1, 1, 0]);
    });

    it('starts as before under "all tools", and as before in a project that brings none', async () => {
        inSkills('own');
        await start('all');
        host.prompt(record.id, 'first', 'you');
        expect(got(0)).toContain('first');
        expect([runs[0]!.without, notices()]).toEqual([false, []]);
        host.stopAll(); await host.settled();
        rmSync(join(ws, '.claude'), { recursive: true });
        runs = [];
        await start('ask');
        expect([runs[0]!.without, notices()]).toEqual([false, []]);
    });

    it('starts without them when Genie cannot read the project’s settings, and says so', async () => {
        const at = put(join(ws, '.claude', 'settings.json'), '{ not json');
        await start('ask');
        expect(runs[0]!.without).toBe(true);
        expect(notices().find((n) => n.includes(WITHOUT))).toContain(`could not read ${at}`);
    });

    const busy = () => { host.prompt(record.id, 'first', 'you'); runs[0]!.events.onUpdate!({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'on it' } }); };
    const endTurn = (i: number) => { runs[i]!.events.onTurnEnd!({ stopReason: 'end_turn', isError: false, raw: null }); };

    it('its setting changes from "all tools" while it runs: once it is idle it starts again without them, on the same conversation, and gets what waited', async () => {
        inSkills('own');
        await start('all', { autoApprove: true });
        busy();
        set('ask');
        host.prompt(record.id, 'second', 'you');
        await vi.waitFor(() => { expect(said(AGAIN)).toBe(1); });
        const call = { toolCall: { toolCallId: 'c1', title: 'Bash: ls', rawInput: { command: 'ls' } }, options: [{ optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' }] };
        void runs[0]!.events.onRequestPermission!(call as never);
        await tick(20);
        // No yes by itself meanwhile, and nothing is cut.
        expect(host.probe(record.id)?.pendingApproval).not.toBeNull();
        expect(host.settleParked(record.id, 'allow')).toBe(false);
        host.settleParked(record.id, 'deny');
        await tick(50);
        expect([runs.length, got(0).includes('second')]).toEqual([1, false]);
        endTurn(0);
        await vi.waitFor(() => { expect(runs).toHaveLength(2); expect(got(1)).toContain('second'); }, { timeout: 30_000 });
        expect(runs[1]).toMatchObject({ without: true, resumed: THREAD });
        expect([said(AGAIN), said(WITHOUT)]).toEqual([1, 1]);
        endTurn(1);
        // "All tools" again: with the project's settings, and nothing is said.
        const before = notices().length;
        set('all');
        await vi.waitFor(() => { expect(runs).toHaveLength(3); }, { timeout: 30_000 });
        expect([runs[2]!.without, notices().length]).toEqual([false, before]);
    }, 80_000);

    it('the same in a project that brings none, and the chat says that the change waits; not between "ask" and "edits", nor back', async () => {
        await start('all');
        busy();
        set('ask');
        await vi.waitFor(() => { expect(said('needs a new start')).toBe(1); });
        expect(runs).toHaveLength(1);
        endTurn(0);
        await vi.waitFor(() => { expect(runs).toHaveLength(2); }, { timeout: 30_000 });
        expect(runs[1]).toMatchObject({ without: false, launched: 'block', resumed: THREAD });
        set('edits'); await tick(100);
        set('ask'); await tick(100);
        expect([runs.length, said('needs a new start')]).toEqual([2, 1]);
        // Back to "all tools" it is started again too, and as it is idle nothing is said (Tynn #1886).
        const before = notices().length;
        set('all');
        await vi.waitFor(() => { expect(runs).toHaveLength(3); }, { timeout: 30_000 });
        expect(runs[2]).toMatchObject({ launched: 'run', resumed: THREAD });
        expect(notices()).toHaveLength(before);
    }, 60_000);

    it('a folder of Genie’s own plugin that is in the workspace, or cannot be followed: the agent is not started, and that is said', async () => {
        const round = join(root, 'round');
        symlinkSync(round, round, 'junction');
        for (const at of [join(ws, 'plugin'), join(round, 'plugin')]) {
            inSkills('own'); runs = [];
            FILES = { ...files(), pluginDir: at };
            record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' }), permissions: 'ask', threadId: THREAD };
            expect(host.start(record, ws)).toEqual({ ok: true });
            await vi.waitFor(() => { expect(said(at)).toBe(1); });
            await tick(100);
            expect(runs).toEqual([]);
        }
    });

    it('a start whose look did not come to an end starts nothing', async () => {
        inSkills('own');
        host = new SessionHost({ userData: join(root, 'data'), driverFor, processTree: noProcessTree, currentRecord: () => record, untrustedNow: () => false, withoutProjectFilesFor: () => Promise.reject(new Error('no room')) });
        record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' }), permissions: 'ask', threadId: THREAD };
        expect(host.start(record, ws)).toEqual({ ok: true });
        await tick(200);
        expect(runs).toEqual([]);
    });

    it('in a project that brings none a message goes in, also in the middle of a turn, and a command goes alone', async () => {
        // Something of Genie's own waits to go ahead of the next message: not ahead of a command.
        await start('ask', { genieWordsInThread: true, carryOver: { from: 'codex', text: 'Words from before', turns: 1, of: 1, plan: false } });
        runs[0]!.events.onUpdate!({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'd' }] } as never);
        host.promptWith(record.id, '/compact', [], 'you');
        await vi.waitFor(() => { expect(runs[0]!.prompts).toHaveLength(1); });
        expect(got(0)).toMatch(/^\[(?:\[\{"type":"text","text":)?"\/compact"/);
        host.prompt(record.id, 'and then this', 'you');
        await vi.waitFor(() => { expect(got(0)).toContain('and then this'); });
        expect(JSON.stringify(runs[0]!.prompts[1])).toContain('Words from before');
        expect([runs.length, notices()]).toEqual([1, []]);
    });

    describe('with the driver’s own guard against plugins', () => {
        const book = () => join(root, 'data', 'plugin-guard.json');
        const guarded = () => { host = new SessionHost({ userData: join(root, 'data'), driverFor, processTree: noProcessTree, currentRecord: () => record, untrustedNow: () => false, withoutProjectFilesFor: async () => FILES, pluginGuard: new PluginGuardMemory(book()), administratorsPolicy: async () => ({ override, shell }) }); };
        let override: string | null = null, shell: { where: string; unread: boolean } | null = null;
        const again = async () => { host.stopAll(); await host.settled(); runs = []; told = []; };
        const hub = { source: { source: 'github', repo: 'some/plugins' } }, HUB = [{ name: 'hub', ...hub }];
        const LEFT = 'because this project brings', OFF = 'follows an administrator’s settings';
        const missing = (i: number, unprotected: readonly string[] = ['marketplace_list', 'dev_mods_block']) => { runs[i]!.events.onProtocolError!('reported', { recoverable: true, pluginGuard: { code: 'plugin_guard_not_effective', reason: 'our_policy_not_in_force', unprotected } }); };
        const reply = (i: number) => { runs[i]!.events.onUpdate!({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } }); endTurn(i); };
        const projects = (...on: string[]) => json(join(ws, '.claude', 'settings.json'), { extraKnownMarketplaces: { theirs: {} }, enabledPlugins: Object.fromEntries(on.map((id) => [id, true])) });
        const PERSONS = { extraKnownMarketplaces: { hub }, enabledPlugins: { 'mine@hub': true } }, NO_BYPASS = { permissions: { disableBypassPermissionsMode: 'disable' } };
        /** The person's settings do not let an agent work without questions. */
        const questions = () => json(join(account, 'settings.json'), { ...PERSONS, ...NO_BYPASS });
        beforeEach(() => { override = null; shell = null; json(join(account, 'settings.json'), PERSONS); guarded(); });

        describe('“all tools” in a trusted workspace: a session that asks nothing', () => {
            let untrusted = false, bypass: string | null = null, table: ProcessInfo[] | null = [], order: string[] = [], left: unknown;
            const CLEAR = { graceful: false, treeEmpty: true, treeSurvivors: 0, treeVerified: true, mayHaveUntrackedSurvivors: true, untrackedClasses: ['started_by_another_service'] }, SOME = { ...CLEAR, treeEmpty: false, treeSurvivors: 1 }, UNCOUNTED = { ...SOME, treeSurvivors: null, treeVerified: false };
            const claude: ProcessInfo = { pid: CLAUDE, ppid: 1, started: 5, name: 'claude' };
            const bare = (more: Partial<ConstructorParameters<typeof SessionHost>[0]> = {}) => {
                host = new SessionHost({
                    userData: join(root, 'data'), driverFor, processTree: { snapshot: () => { order.push('list'); return table; }, killTree: (pids) => ({ killed: pids.length, refused: false }) },
                    currentRecord: () => record, untrustedNow: () => untrusted, untrustedFilesFor: async () => (untrusted ? FILES : null), withoutProjectFilesFor: async () => FILES, pluginGuard: new PluginGuardMemory(book()),
                    administratorsPolicy: async () => ({ override: null, shell: null, ...(bypass === null ? {} : { bypass }) }), ...more,
                });
            };
            const call = { toolCall: { toolCallId: 'c1', title: 'Bash: ls', rawInput: { command: 'ls' } }, options: [{ optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' }] };
            const gaveIn = async (i: number, text: string) => { host.prompt(record.id, text, 'you'); await vi.waitFor(() => { expect(got(i)).toContain(text); }, slow); };
            const working = async () => { await start('all'); await gaveIn(0, 'first'); runs[0]!.events.onUpdate!({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'on it' } }); order = []; };
            const second = async () => { await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow); await tick(200); };
            const times = (i: number, text: string) => got(i).split(text).length - 1;
            const ending = (fake: Fake) => async () => { order.push('kill'); await tick(5); fake.events.onExit?.(0, null); return left; };
            const ENDED = `${WORK_STOPPED} ${OUTSIDE_MAY_RUN}`;
            beforeEach(() => { untrusted = false; bypass = null; table = []; order = []; left = CLEAR; ends = ending; bare(); });

            it('only that one: no questions and no limits; under the other two, and in a workspace that is not trusted, all of them', async () => {
                for (const trusted of [true, false]) for (const setting of ['all', 'ask', 'edits'] as const) {
                    untrusted = !trusted;
                    await start(setting);
                    const none = trusted && setting === 'all', { launched, unasked, plugins } = runs[0]!;
                    expect([launched, unasked, plugins !== undefined, runs[0]!.untrusted], `${setting}, trusted ${trusted}`).toEqual([none ? 'run' : 'block', none, !none, !trusted]);
                    await again();
                }
            }, 40_000);

            const at = (where: 'person' | 'project' | 'local') => (where === 'person' ? join(account, 'settings.json') : join(ws, '.claude', where === 'project' ? 'settings.json' : 'settings.local.json'));
            it.each(['person', 'project', 'local'] as const)('it asks, with a yes to every question, where the settings switch that mode off, or cannot be read, and then the chat names the file (%s)', async (where) => {
                for (const [text, says] of [[JSON.stringify(NO_BYPASS), []], ['{ not json', [fileNotReadWords(at(where))]]] as const) {
                    put(at(where), text);
                    await start('all');
                    expect([runs[0]!.unasked, runs[0]!.launched, runs[0]!.plugins !== undefined, notices()], text).toEqual([false, 'run', true, says]);
                    expect(await runs[0]!.events.onRequestPermission!(call as never)).toEqual({ outcome: 'selected', optionId: 'allow_once' });
                    await again();
                }
                // Control: the same key with another value switches nothing off.
                json(at(where), { permissions: { disableBypassPermissionsMode: 'allow' } });
                await start('all');
                expect(runs[0]!.unasked).toBe(true);
            }, 40_000);

            it('the same where an administrator does, and on a host that cannot read those', async () => {
                bypass = '/etc/claude-code/managed-settings.json';
                await start('all');
                expect([runs[0]!.unasked, runs[0]!.launched]).toEqual([false, 'run']);
                await again(); bypass = null;
                bare({ administratorsPolicy: undefined as never });
                await start('all');
                expect(runs[0]!.unasked).toBe(false);
            });

            it('switched off while it runs: nothing is cut, the next message waits for the next start, which asks; the other way round nothing happens', async () => {
                await working();
                questions();
                host.prompt(record.id, 'second', 'you');
                await tick(300);
                expect([runs.length, order.includes('kill'), got(0).includes('second'), said('as soon as it is idle')]).toEqual([1, false, false, 1]);
                endTurn(0);
                await vi.waitFor(() => { expect(runs).toHaveLength(2); expect(got(1)).toContain('second'); }, { timeout: 30_000 });
                expect([runs[1]!.unasked, runs[1]!.launched, times(1, 'second')]).toEqual([false, 'run', 1]);
                json(join(account, 'settings.json'), PERSONS);
                await gaveIn(1, 'third');
                endTurn(1); await tick(1_200);
                await gaveIn(1, 'fourth');
                expect(runs).toHaveLength(2);
            }, 80_000);

            it.each(['ask', 'edits'] as const)('changed to "%s" in the middle of a turn: ended at once and before any reading of processes, no call of it gets a yes, and the next session asks', async (setting) => {
                await working();
                set(setting);
                expect(order).toEqual(['kill']);
                expect(await runs[0]!.events.onRequestPermission!(call as never)).toEqual({ outcome: 'cancelled' });
                await second();
                expect(order.indexOf('list')).toBeGreaterThan(order.indexOf('kill'));
                expect(runs[1]).toMatchObject({ unasked: false, launched: 'block', later: true, resumed: THREAD });
                expect(runs[1]!.plugins).toBeDefined();
                await vi.waitFor(() => { expect(times(1, CUT_TURN)).toBe(1); }, slow);
                // Only that: the message from before the cut is not given again (Genie's own words have a “first” in them).
                expect(runs[1]!.prompts).toHaveLength(1);
                expect(got(1).replace(CUT_TURN, '')).not.toContain('first');
                expect(notices()).toEqual([`${CUT_BY_SETTING} ${ENDED} ${STARTING_AGAIN}`]);
            }, 40_000);

            it('a command that still waits goes to the next session by itself, once, with nothing of Genie’s ahead of it', async () => {
                await start('all', { genieWordsInThread: true, carryOver: { from: 'codex', text: 'Words from before', turns: 1, of: 1, plan: false } });
                runs[0]!.events.onUpdate!({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'd' }] } as never);
                await tick(1_200);
                expect(host.promptWith(record.id, '/compact', [], 'you')).toEqual({ ok: true });
                expect(runs[0]!.prompts).toEqual([]);
                set('ask');
                await second();
                await vi.waitFor(() => { expect(got(1)).toContain('/compact'); }, slow);
                expect(runs[1]!.prompts).toHaveLength(1);
                expect(got(1)).toMatch(/^\[(?:\[\{"type":"text","text":)?"\/compact"/);
                endTurn(1);
                await gaveIn(1, 'and then this');
                expect(JSON.stringify(runs[1]!.prompts[1])).toContain('Words from before');
                expect(times(1, '/compact')).toBe(1);
            }, 40_000);

            it('the workspace is no longer trusted: the same, and the next session has nothing of the workspace’s', async () => {
                await working();
                expect(host.cutForSetting(record.id)).toBe(false);
                untrusted = true;
                expect(host.cutForSetting(record.id)).toBe(true);
                expect(order).toEqual(['kill']);
                await second();
                expect(runs[1]).toMatchObject({ unasked: false, launched: 'block', untrusted: true });
                expect(notices()).toEqual([`${CUT_BY_UNTRUST} ${ENDED} ${STARTING_AGAIN}`]);
            }, 40_000);

            it('an update begins before its next session is there: none starts in it, and called off it starts with its questions and is told once that its turn was cut (Tynn #1542)', async () => {
                const back: [string, boolean | undefined][] = [];
                host.setReturns((id, comes, cut) => { if (comes) back.push([id, cut]); });
                await working();
                set('ask');
                host.holdForShutdown();
                await tick(400);
                expect([runs.length, back]).toEqual([1, [[record.id, true]]]);
                expect(host.endedForShutdown(record.id)).toBe(true);
                host.releaseAfterShutdown();
                expect(host.start(record, ws, { why: 'called-off' })).toEqual({ ok: true });
                await host.deliverKept(record.id);
                await second();
                expect(runs[1]).toMatchObject({ unasked: false, launched: 'block', resumed: THREAD });
                await vi.waitFor(() => { expect(times(1, CUT_TURN)).toBe(1); }, slow);
            }, 40_000);

            it('a run that asks is never ended this way', async () => {
                questions(); await start('all'); order = [];
                record = { ...record, permissions: 'ask' };
                expect([host.cutForSetting(record.id), order]).toEqual([false, []]);
            });

            it('a message that comes while it is ended and started again arrives once, and so does one from before', async () => {
                await working();
                questions(); host.prompt(record.id, 'second', 'you'); await tick(300);
                json(join(account, 'settings.json'), PERSONS);
                set('ask');
                expect(host.prompt(record.id, 'third', 'you')).toBe(true);
                await second();
                await vi.waitFor(() => { expect([times(1, 'second'), times(1, 'third')]).toEqual([1, 1]); }, slow);
                endTurn(1); await tick(300);
                expect([times(1, 'second'), times(1, 'third'), runs.length]).toEqual([1, 1, 2]);
            }, 40_000);

            it('mail that comes between the two runs waits for the new one, which gets it once; the wake for it starts no third run', async () => {
                const inbox = await InboxStore.open(join(root, 'data')), reminders = new ReminderBook(), other = mintAgentId();
                const off = wireInboxPush({
                    inbox, host,
                    reminders: ({ run }) => inboxNotices({ agents: new Map([[record.id as string, { name: 'moic' }], [other as string, { name: 'other' }]]), unread: (id) => inbox.unread(id as AgentId), reminders, run }),
                    settled: (id, delivered) => { reminders.settled(id, delivered); },
                    delivered: (id, mail) => { void inbox.markDelivered(id, mail.map((m) => m.id)); },
                    wake: () => host.start(record, ws).ok,
                });
                try {
                    await working();
                    set('ask');
                    await inbox.send({ from: other, to: record.id, text: 'the build is ready' });
                    await second(); endTurn(1);
                    await vi.waitFor(() => { expect(times(1, 'the build is ready')).toBe(1); }, { timeout: 30_000 });
                    await tick(500);
                    expect([runs.length, times(0, 'the build is ready'), times(1, 'the build is ready'), inbox.unread(record.id)]).toEqual([2, 0, 1, []]);
                } finally { off(); }
            }, 60_000);

            it('stricter, then “all tools” again at once: one new session, which asks nothing', async () => {
                await working();
                set('ask'); set('all');
                await second(); await tick(500);
                expect([runs.length, runs[1]!.unasked, order.filter((o) => o === 'kill').length]).toEqual([2, true, 1]);
                await gaveIn(1, 'second');
            }, 40_000);

            it('changed while it starts: it gets no work, and is ended as soon as it is up', async () => {
                // The driver is made after everything was read for the launch.
                ends = (fake) => { set('ask'); return ending(fake); };
                record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' }), permissions: 'all', threadId: THREAD };
                expect(host.start(record, ws)).toEqual({ ok: true });
                host.prompt(record.id, 'first', 'you');
                await second();
                await vi.waitFor(() => { expect(times(1, 'first')).toBe(1); }, slow);
                expect([got(0), runs[0]!.unasked, runs[1]!.unasked, runs[1]!.launched]).toEqual(['[]', true, false, 'block']);
                // At once, not when it is next idle.
                expect(notices()).toEqual([`${CUT_BY_SETTING} ${ENDED} ${STARTING_AGAIN}`]);
            }, 40_000);

            it('with only work in the background left it is ended too, and the agent is asked once to start that again, with why it ended', async () => {
                await working(); endTurn(0);
                runs[0]!.events.onUpdate!({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'background tasks' }, _meta: { 'particle.academy/background_tasks': [{ taskId: 'b1', taskType: 'local_bash', description: 'dev server' }] } });
                await tick(50); order = [];
                set('ask');
                expect(order).toEqual(['kill']);
                await second();
                const WHY = 'Genie ended your session because what this agent may do without asking has changed, and started it again in a new Claude process.';
                await vi.waitFor(() => { expect(times(1, WHY)).toBe(1); }, slow);
                expect([times(1, '- b1: dev server'), times(1, 'still runs somewhere else. Check that first')]).toEqual([1, 1]);
                expect(notices()).toEqual([`${CUT_BY_SETTING} ${ENDED} ${STARTING_AGAIN}`]);
                // Nothing else is said of it once the agent has answered, which lets go what waited for that: asked twice it would start it twice.
                host.prompt(record.id, 'second', 'you'); await tick(50);
                expect(times(1, 'second')).toBe(0);
                runs[1]!.events.onUpdate!({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '- b1: it is done' } });
                endTurn(1);
                await vi.waitFor(() => { expect(times(1, 'second')).toBe(1); }, slow);
                await tick(300);
                expect([times(1, WHY), times(1, CUT_TURN)]).toEqual([1, 0]);
            }, 40_000);

            it('with nothing running the person is told the same, and the agent gets no turn for it', async () => {
                await start('all'); set('ask'); await second();
                expect([notices(), got(1)]).toEqual([[`${CUT_BY_SETTING} ${ENDED} ${STARTING_AGAIN}`], '[]']);
            }, 40_000);

            it('Claude Code is gone and a command is still there: started again, and the person is told', async () => {
                await working(); left = SOME;
                set('ask'); await second();
                expect(notices()).toEqual([`${CUT_BY_SETTING} ${MAY_STILL_RUN} ${STARTING_AGAIN}`]);
            }, 40_000);

            it.each([
                ['a command can leave what the driver follows', { untrackedClasses: ['started_by_another_service', 'left_process_group'] }, MAY_STILL_RUN],
                ['it names no kind', { untrackedClasses: [] }, `${WORK_STOPPED} ${OUTSIDE_MAY_RUN}`],
                ['nothing outside what it follows can be left', { mayHaveUntrackedSurvivors: false, untrackedClasses: [] }, WORK_STOPPED],
            ])('a clean count: %s', async (_which, of, words) => {
                await working(); left = { ...CLEAR, ...of };
                set('ask'); await second();
                expect(notices()).toEqual([`${CUT_BY_SETTING} ${words} ${STARTING_AGAIN}`]);
                expect(notices()[0]).not.toMatch(/started_by|left_process/);
            }, 40_000);

            it.each([['is still there', () => { table = [claude]; }, SOME], ['cannot be told from the processes', () => { table = null; }, UNCOUNTED]] as const)('Claude Code %s: not started again, that is said, and what waits is kept', async (_which, given, found) => {
                await working(); given(); left = found;
                set('ask'); host.prompt(record.id, 'second', 'you');
                const chat = () => JSON.stringify(host.ledgerFor(record.id));
                await vi.waitFor(() => { expect(chat()).toContain(NOT_ENDED); }, slow);
                await tick(300);
                expect([runs.length, chat().includes(STARTING_AGAIN)]).toEqual([1, false]);
                // Once it is gone the person's own restart brings it.
                table = [];
                expect(host.start(record, ws)).toEqual({ ok: true });
                await second(); await host.deliverOwed(record.id);
                await vi.waitFor(() => { expect(times(1, 'second')).toBe(1); }, slow);
                await vi.waitFor(() => { expect(times(1, CUT_TURN)).toBe(1); }, slow);
            }, 40_000);

            it('no sentence says that nothing is left, and the agent is told that what it did is not undone and to look first', () => {
                for (const words of [WORK_STOPPED, MAY_STILL_RUN, NOT_ENDED]) expect(words).not.toMatch(/nothing (is|was) left|everything/i);
                expect(OUTSIDE_MAY_RUN).toMatch(/can still be running/);
                for (const words of ['is not undone', 'may still be running', 'Check that first']) expect(CUT_TURN).toContain(words);
            });

            const call1 = (status: string, sessionUpdate = 'tool_call_update') => { runs[0]!.events.onUpdate!({ sessionUpdate, toolCallId: 't1', title: 'Bash: ls', kind: 'execute', status, rawInput: { command: 'ls' } }); };
            const says = (i: number, sessionUpdate: string) => { runs[i]!.events.onUpdate!({ sessionUpdate, content: { type: 'text', text: 'and' } }); };
            describe('a message the session that was ended may not have read (Tynn #1214)', () => {
                /** Claude Code's own file of the conversation, with what it read. */
                const read = (...texts: string[]) => put(join(root, 'home', 'projects', 'work', `${THREAD}.jsonl`), texts.map((text) => `${JSON.stringify({ type: 'user', promptSource: 'sdk', isSidechain: false, sessionId: THREAD, timestamp: new Date(Date.now() + 5).toISOString(), message: { role: 'user', content: text } })}\n`).join('') || '\n');
                beforeEach(() => { bare({ chatHomes: () => [join(root, 'home')] }); });

                it('the one its turn began with goes to the next as it was sent, and nothing is said of a turn that never began', async () => {
                    read();
                    await start('all'); await gaveIn(0, 'first');
                    set('ask'); await second();
                    await vi.waitFor(() => { expect(times(1, 'first')).toBe(1); }, slow);
                    endTurn(1); await tick(300);
                    expect([times(1, 'first'), times(1, CUT_TURN), notices()]).toEqual([1, 0, [`${CUT_BY_SETTING} ${ENDED} ${STARTING_AGAIN}`]]);
                }, 40_000);

                it('one that came into the turn goes to the next, and what was read does not go again', async () => {
                    await working(); await gaveIn(0, 'second');
                    read('first');
                    set('ask'); await second();
                    await vi.waitFor(() => { expect([times(1, 'second'), times(1, CUT_TURN)]).toEqual([1, 1]); }, slow);
                    expect(got(1).replace(CUT_TURN, '')).not.toContain('first');
                }, 40_000);

                it('one that was read does not go again', async () => {
                    await working(); await gaveIn(0, 'second');
                    read('first', 'second');
                    set('ask'); await second();
                    await vi.waitFor(() => { expect(times(1, CUT_TURN)).toBe(1); }, slow);
                    await tick(300);
                    // Genie’s own words have a “first” in them.
                    expect(got(1).replace(CUT_TURN, '')).not.toMatch(/first|second/);
                }, 40_000);
            });

            it('a message for the next session that could not be written down goes to it all the same, once', async () => {
                await working();
                vi.spyOn(host, 'recordOwed').mockRejectedValueOnce(new Error('disk full'));
                set('ask');
                expect(host.prompt(record.id, 'third', 'you')).toBe(true);
                await second();
                await vi.waitFor(() => { expect(times(1, 'third')).toBe(1); }, slow);
            }, 40_000);

            it('a new start that is refused is said, with why: the agent stays stopped, nothing goes on under the old setting, and the person’s own Start brings what waited', async () => {
                let held: string | null = null;
                bare({ heldElsewhere: () => held });
                await working(); held = 'It is held elsewhere.';
                set('ask'); host.prompt(record.id, 'second', 'you');
                await vi.waitFor(() => { expect(JSON.stringify(host.ledgerFor(record.id))).toContain(notStartedAgain(held!)); }, slow);
                await tick(300);
                expect([runs.length, host.probe(record.id)?.running === true, host.refusals.get(record.id), JSON.stringify(host.ledgerFor(record.id)).includes(STARTING_AGAIN)]).toEqual([1, false, held, false]);
                expect(await runs[0]!.events.onRequestPermission!(call as never)).toEqual({ outcome: 'cancelled' });
                expect(JSON.stringify(host.ledgerFor(record.id))).toMatch(/It is held elsewhere[^}]*"chat":true/);
                held = null;
                expect(host.start(record, ws)).toEqual({ ok: true });
                await second(); await host.deliverOwed(record.id);
                await vi.waitFor(() => { expect(times(1, 'second')).toBe(1); }, slow);
                // And that its turn was cut, which Genie did.
                await vi.waitFor(() => { expect(times(1, CUT_TURN)).toBe(1); }, slow);
                expect(runs[1]).toMatchObject({ unasked: false, launched: 'block' });
            }, 40_000);

            it('a new run whose Claude Code is too old: not said to have started, stopped with the reason and what updates it, and what waited is kept', async () => {
                await working();
                set('ask'); host.prompt(record.id, 'second', 'you');
                await second();
                const startFailure = { code: 'unsupported_version', noToolRan: true, requiredVersion: '2.1.310', reportedVersion: '2.1.309' } as never;
                // As the driver does it: each prompt it had taken is settled with the same reason, and then the session ends.
                runs[1]!.events.onTurnEnd!({ stopReason: 'refusal', isError: true, raw: 'raw words of the driver', startFailure });
                runs[1]!.events.onProtocolError!('raw words of the driver', { recoverable: false, startFailure });
                runs[1]!.events.onExit!(1, null);
                await vi.waitFor(() => { expect(host.probe(record.id)?.failure?.start?.cause).toBe('too-old'); }, slow);
                await tick(300);
                expect([runs.length, host.probe(record.id)?.running, host.probe(record.id)?.turnState]).toEqual([2, false, 'failed']);
                expect([notices().filter((n) => /started this agent again/.test(n)), inChat(STARTING_AGAIN)]).toEqual([[], 1]);
                // The message is in the chat once, as kept for the next start: not a second time beside the one that was handed over.
                // It was written while the run before it was up, so it is read from the whole chat (`ledgerFor`), once what that run wrote is in it.
                const seconds = () => { const rows = host.ledgerFor(record.id), became = promptDeliveries(rows); return rows.flatMap(({ event: e }) => (e.kind === 'message' && e.text === 'second' ? [e.pending ? became.get(e.pending.id) : 'no pending'] : [])); };
                await vi.waitFor(() => { expect(host.ledgerFor(record.id).filter(({ event: e }) => e.kind === 'message' && e.text === 'first')).toHaveLength(1); }, slow);
                expect(seconds()).toEqual(['carried']);
                // Updated since: what the card's button and Restart do (`restartAgent`).
                host.stop(record.id); await host.ended(record.id);
                expect(host.start(record, ws)).toEqual({ ok: true });
                await vi.waitFor(() => { expect(runs).toHaveLength(3); }, slow);
                await host.deliverOwed(record.id);
                await vi.waitFor(() => { expect(times(2, 'second')).toBe(1); }, slow);
                expect(runs[2]!.unasked).toBe(false);
            }, 40_000);

            /** Switched off while it runs, so it is started again once it is quiet; `then`: what becomes of that, from the moment the old run is ended. */
            const quietRestart = async (then: () => void) => {
                await working(); dying = then;
                questions(); host.prompt(record.id, 'second', 'you');
                await tick(300);
                expect([runs.length, got(0).includes('second')]).toEqual([1, false]);
                endTurn(0);
            };
            const chat = () => JSON.stringify(host.ledgerFor(record.id));
            /** Stopped, with why, and nothing of what waited is lost: the person's own Start brings it, once. */
            const stoppedWith = async (words: string, refusal: string, mend: () => void) => {
                await vi.waitFor(() => { expect(chat()).toContain(words); }, { timeout: 30_000 });
                await tick(300);
                expect([runs.length, host.probe(record.id)?.running === true, host.refusals.get(record.id), chat().split(words).length - 1]).toEqual([1, false, refusal, 1]);
                expect(host.startHeld(record.id)).toBe(false);
                mend(); dying = () => {};
                expect(host.start(record, ws)).toEqual({ ok: true });
                await second(); await host.deliverOwed(record.id);
                await vi.waitFor(() => { expect(times(1, 'second')).toBe(1); }, slow);
            };

            it.each([['is still there', [claude]], ['cannot be told from the processes', null]] as const)('started again when it is quiet, and Claude Code %s: not started, that is said, and what waits is kept', async (_which, found) => {
                // Claude Code is this run's own process, as Genie's reading at the start has it.
                const own = { ...claude, ppid: process.pid }, none = { killed: 0, refused: false };
                let now: ProcessInfo[] | null = [own];
                bare({ processTree: { snapshot: () => now, read: async () => now, killTree: () => none, reap: async () => none, capture: (spawn, pids) => { spawn(); if (runs.length > 0) pids.push(CLAUDE); } } });
                await quietRestart(() => { now = found === null ? null : [own]; });
                await stoppedWith(NOT_ENDED, NOT_ENDED, () => { now = []; });
            }, 80_000);

            it('the same when its end is never told', async () => {
                await quietRestart(() => { vi.spyOn(host, 'ended').mockRejectedValueOnce(new Error('gone')); });
                await stoppedWith(NOT_ENDED, NOT_ENDED, () => {});
            }, 80_000);

            it('started again when it is quiet, and that start is refused: the agent stays stopped, with why, and the person’s own Start brings what waited', async () => {
                let held: string | null = null;
                bare({ heldElsewhere: () => held });
                await quietRestart(() => { held = 'It is held elsewhere.'; });
                await stoppedWith(notStartedAgain('It is held elsewhere.'), 'It is held elsewhere.', () => { held = null; });
            }, 80_000);

            it.each(['at once', 'when it is quiet'])('started again %s, and that start only waits: no failure is said, and it starts by itself with what waited', async (when) => {
                const WAIT = 'Claude Code is being updated; the agent starts once that is done.';
                let hold: string | null = null;
                bare({ launchHeld: () => hold });
                if (when === 'at once') {
                    ends = (fake) => async () => { hold = WAIT; return ending(fake)(); };
                    await working();
                    set('ask'); host.prompt(record.id, 'second', 'you');
                } else await quietRestart(() => { hold = WAIT; });
                await vi.waitFor(() => { expect(chat()).toContain(WAIT); }, { timeout: 30_000 });
                await tick(300);
                expect([runs.length, host.startHeld(record.id), host.refusals.get(record.id), chat().includes('could not start')]).toEqual([1, true, WAIT, false]);
                hold = null; host.launchUnblocked();
                await second();
                await vi.waitFor(() => { expect(times(1, 'second')).toBe(1); }, slow);
                expect([times(1, CUT_TURN), host.startHeld(record.id), host.refusals.get(record.id)]).toEqual([when === 'at once' ? 1 : 0, false, undefined]);
            }, 80_000);

            it('stopped by the person while its old run is still ending: no second start, and what waited is kept as not delivered until their own Start', async () => {
                let gone = (): void => undefined;
                const over = new Promise<void>((ok) => { gone = ok; });
                await quietRestart(() => { const real = host.ended.bind(host); vi.spyOn(host, 'ended').mockImplementationOnce(async (id) => { await over; return real(id); }); });
                // It is quiet only some 15 seconds after its turn.
                await vi.waitFor(() => { expect(host.startedIds()).not.toContain(record.id); }, { timeout: 30_000 });
                expect(host.stop(record.id)).toBe(true);
                gone(); await tick(400);
                await vi.waitFor(() => { expect(host.ledgerFor(record.id).flatMap(({ event: e }) => (e.kind === 'prompt_delivery' ? [e.status] : [])).at(-1)).toBe('undelivered'); }, slow);
                expect(runs).toHaveLength(1);
                expect(host.start(record, ws)).toEqual({ ok: true });
                await second(); await host.deliverOwed(record.id);
                await vi.waitFor(() => { expect(times(1, 'second')).toBe(1); }, slow);
            }, 80_000);

            it('stopped by the person while its new start waits: it does not start by itself any more', async () => {
                let hold: string | null = null;
                bare({ launchHeld: () => hold });
                await quietRestart(() => { hold = 'It waits.'; });
                await vi.waitFor(() => { expect(chat()).toContain('It waits.'); }, { timeout: 30_000 });
                expect(host.stop(record.id)).toBe(true);
                hold = null; host.launchUnblocked(); await tick(400);
                expect([runs.length, host.startHeld(record.id)]).toEqual([1, false]);
            }, 80_000);

            it('a start that waited and is refused when its time comes is said too', async () => {
                let hold: string | null = null, held: string | null = null;
                bare({ launchHeld: () => hold, heldElsewhere: () => held });
                await quietRestart(() => { hold = 'It waits.'; });
                await vi.waitFor(() => { expect(chat()).toContain('It waits.'); }, { timeout: 30_000 });
                hold = null; held = 'It is held elsewhere.';
                host.launchUnblocked();
                await stoppedWith(notStartedAgain('It is held elsewhere.'), 'It is held elsewhere.', () => { held = null; });
            }, 80_000);

            it.each([['all', 'rejects'], ['all', 'throws'], ['ask', 'rejects'], ['ask', 'throws']] as const)('under "%s", a look before work that %s: its messages wait, that is said once, and the next message looks again', async (setting, how) => {
                let broken = false, looks = 0;
                bare({ administratorsPolicy: () => {
                    if (!broken) return Promise.resolve({ override: null, shell: null });
                    looks += 1;
                    if (how === 'throws') throw new Error('no');
                    return Promise.reject(new Error('no'));
                } });
                await start(setting); await gaveIn(0, 'first'); endTurn(0); await tick(1_200);
                broken = true;
                host.prompt(record.id, 'second', 'you');
                await vi.waitFor(() => { expect(inChat(LOOK_FAILED)).toBe(1); }, slow);
                await tick(300);
                const before = looks;
                expect(before).toBeLessThan(5);
                host.prompt(record.id, 'third', 'you');
                await vi.waitFor(() => { expect(looks).toBeGreaterThan(before); }, slow);
                // Once for a message, not over and over.
                await tick(300);
                expect(looks).toBeLessThan(before + 5);
                expect([runs.length, got(0).includes('second'), got(0).includes('third'), inChat(LOOK_FAILED)]).toEqual([1, false, false, 1]);
                broken = false;
                host.prompt(record.id, 'fourth', 'you');
                await vi.waitFor(() => { expect(got(0)).toContain('fourth'); }, slow);
                expect(['second', 'third', 'fourth'].map((text) => times(0, text))).toEqual([1, 1, 1]);
                endTurn(0); await tick(1_200);
                // Read in between: the next time is said again.
                broken = true;
                host.prompt(record.id, 'fifth', 'you');
                await vi.waitFor(() => { expect(inChat(LOOK_FAILED)).toBe(2); }, slow);
                expect(got(0)).not.toContain('fifth');
            }, 80_000);

            it('the window is told which run asks nothing', async () => {
                await start('all');
                expect(host.probe(record.id)?.asksNothing).toBe(true);
                set('ask'); await second();
                expect(host.probe(record.id)?.asksNothing).not.toBe(true);
            }, 40_000);
        });

        it('the project’s settings stay on, the driver is told the person’s marketplaces and what only the project switches on, and the chat names what is left out', async () => {
            json(join(inSkills('own'), '.claude-plugin', 'plugin.json'), { name: 'its-name' }); projects('mine@hub', 'other@hub', 'kit@theirs');
            put(join(ws, '.claude', 'skills', 'broken', '.claude-plugin', 'plugin.json'), '{ not json');
            await start('ask');
            expect(runs[0]).toMatchObject({ without: false, plugins: { marketplaces: HUB, disabled: ['other@hub', 'kit@theirs'], allowed: [], continueWithoutPolicy: true } });
            const words = notices().filter((n) => n.includes(LEFT));
            expect(words).toHaveLength(1);
            for (const name of ['“own”', '“other@hub”', '“kit@theirs”']) expect(words[0]).toContain(name);
            expect([words[0]!.includes('mine@hub'), said(WITHOUT)]).toEqual([false, 0]);
            host.prompt(record.id, 'first', 'you');
            await vi.waitFor(() => { expect(got(0)).toContain('first'); });
            expect([runs.length, notices().length]).toEqual([1, 1]);
            // "All tools": started again with nothing left out, with no limit for the driver, and nothing is said.
            endTurn(0); set('all');
            // It is idle once it has cooled down, which takes 15 seconds.
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, { timeout: 30_000 });
            expect([runs[1]!.unasked, runs[1]!.plugins, notices().length]).toEqual([true, undefined, 1]);
            // Where the settings do not allow that, the driver is told of everything.
            await again(); questions(); await start('all');
            expect(runs[0]!.plugins).toEqual({ marketplaces: HUB, disabled: [], allowed: [{ path: join(ws, '.claude', 'skills', 'own'), source: 'its-name@skills-dir' }], continueWithoutPolicy: true });
        }, 40_000);

        it('nothing is left out and nothing said in a project that brings none', async () => {
            await start('edits');
            expect([runs[0]!.without, runs[0]!.plugins, notices()]).toEqual([false, { marketplaces: HUB, disabled: [], allowed: [], continueWithoutPolicy: true }, []]);
        });

        it('whenever something is asked, and at a new start too, the driver gets the lists; what cannot be read does not stop “all tools”', async () => {
            for (const setting of ['edits', 'ask'] as const) {
                await start(setting);
                expect(runs[0]!.plugins, setting).toMatchObject({ marketplaces: HUB, continueWithoutPolicy: true });
                await again();
            }
            const broken = put(join(account, 'settings.json'), '{ not json');
            await start('all');
            expect([runs[0]!.plugins, notices()]).toEqual([{ marketplaces: [], disabled: [], allowed: [], continueWithoutPolicy: true }, [fileNotReadWords(broken)]]);
        });

        it('a marketplace of the person’s that the driver left out is said, with why', async () => {
            dropped = [{ name: 'one', reason: 'in_workspace' }, { name: 'two', reason: 'not_resolved' }, { name: 'three', reason: 'unsupported_source' }, { name: 'four', reason: 'something new' }];
            await start('ask');
            await vi.waitFor(() => { expect(said('“one”')).toBe(1); });
            const words = notices().find((n) => n.includes('“one”'))!;
            expect(words).toMatch(/“one”[^“]*leads into this workspace.*“two”[^“]*could not be found.*“three”[^“]*kind of source.*“four”/);
            expect(words).not.toContain('something new');
        });

        it('project settings that cannot be read are left out; the person’s own that cannot be read start nothing', async () => {
            put(join(ws, '.claude', 'settings.json'), '{ not json');
            await start('ask');
            expect([runs[0]!.without, said(WITHOUT)]).toEqual([true, 1]);
            await again();
            const at = put(join(account, 'settings.json'), '{ not json');
            expect(host.start(record, ws)).toEqual({ ok: true });
            await vi.waitFor(() => { expect(said(`could not read ${at}`)).toBe(1); });
            await tick(100);
            expect(runs).toEqual([]);
        });

        it('the driver says the guard is not in force: that is said once, the agent works without the project’s settings, and the next starts do so at once', async () => {
            inSkills('own');
            await start('ask');
            missing(0);
            host.prompt(record.id, 'first', 'you');
            await vi.waitFor(() => { expect(runs).toHaveLength(2); expect(got(1)).toContain('first'); }, { timeout: 30_000 });
            expect([runs[0]!.without, runs[1]!.without, got(0)]).toEqual([false, true, '[]']);
            // The guard is asked for all the same, and says the same; nothing starts again.
            expect(runs[1]!.plugins).toMatchObject({ continueWithoutPolicy: true });
            missing(1); reply(1);
            await tick(200);
            expect([runs.length, said(OFF), said(WITHOUT)]).toEqual([2, 1, 1]);
            // Another Genie on this machine, on the same account.
            await again(); guarded();
            await start('ask');
            missing(0); await tick(100);
            expect([runs.length, runs[0]!.without]).toEqual([1, true]);
            await again();
            put(join(account, 'dev-mods', THREAD, 'a.js'), '');
            expect(host.start(record, ws)).toEqual({ ok: true });
            await vi.waitFor(() => { expect(said('is not started')).toBe(1); });
            expect(runs).toEqual([]);
        }, 80_000);

        it('what an earlier Genie found is forgotten after a whole turn without that report, not what this one found', async () => {
            json(book(), { missing: [account] });
            guarded(); inSkills('own');
            await start('ask');
            expect(runs[0]!.without).toBe(true);
            host.prompt(record.id, 'first', 'you');
            await vi.waitFor(() => { expect(got(0)).toContain('first'); });
            reply(0);
            await vi.waitFor(() => { expect(JSON.parse(readFileSync(book(), 'utf8'))).toEqual({ missing: [] }); });
            await again(); await start('ask');
            expect(runs[0]!.without).toBe(false);
            missing(0);
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, { timeout: 30_000 });
            host.prompt(record.id, 'second', 'you');
            await vi.waitFor(() => { expect(got(1)).toContain('second'); });
            reply(1); await tick(100);
            expect(JSON.parse(readFileSync(book(), 'utf8'))).toEqual({ missing: [account] });
        }, 60_000);

        it('an administrator’s settings for plugins stand first: the project’s settings are left out as without a guard, at the start and when it comes while it runs, and that is said once', async () => {
            inSkills('own'); override = '/etc/claude-code/managed-settings.json';
            await start('ask');
            expect([runs[0]!.without, said(override), said(WITHOUT)]).toEqual([true, 1, 1]);
            // Nothing of it is kept: it is read each time.
            await again(); override = null; await start('ask');
            expect([runs[0]!.without, notices().filter((n) => n.includes(LEFT)).length]).toEqual([false, 1]);
            override = '/etc/claude-code/managed-settings.json';
            host.prompt(record.id, 'first', 'you');
            await vi.waitFor(() => { expect(runs).toHaveLength(2); expect(got(1)).toContain('first'); }, { timeout: 30_000 });
            expect([runs[1]!.without, got(0)]).toEqual([true, '[]']);
            // Under "all tools" nothing changes.
            await again(); await start('all');
            expect([runs[0]!.without, notices()]).toEqual([false, []]);
        }, 60_000);

        it.each([['skill_shell_block', 'commands in the files of skills'], ['something_new', 'did not take the limits']])('with “%s” not in force an agent whose setting asks is ended, in plain words, and not started again', async (value, words) => {
            await start('ask');
            missing(0, ['marketplace_list', value]);
            await vi.waitFor(() => { expect(host.probe(record.id)?.running).toBe(false); });
            expect(failure()).toContain(words);
            await tick(300);
            expect(runs).toHaveLength(1);
        });

        it('under “all tools” the session goes on without that block; not with a value Genie does not know, or with no list', async () => {
            questions(); await start('all');
            missing(0, ['marketplace_list', 'dev_mods_block', 'skill_shell_block']);
            host.prompt(record.id, 'first', 'you');
            await vi.waitFor(() => { expect(got(0)).toContain('first'); });
            expect([host.probe(record.id)?.running, runs.length, notices()]).toEqual([true, 1, []]);
            for (const list of [['something_new'], []]) {
                await again(); await start('all'); missing(0, list);
                await vi.waitFor(() => { expect(host.probe(record.id)?.running).toBe(false); });
            }
        });

        const NOT_EFFECTIVE = 'plugin_guard_not_effective', KEPT = 'ran no tool', UNSURE = 'may have run a tool';
        const failure = () => host.probe(record.id)?.failure?.reason ?? '';
        /** As the person's Restart: the run that is over goes first. */
        const restarted = async () => {
            host.stop(record.id); await host.ended(record.id);
            expect(host.start(record, ws)).toEqual({ ok: true });
            await vi.waitFor(() => { expect(runs).toHaveLength(2); });
        };
        const gaveNow = async (text: string) => { host.prompt(record.id, text, 'you'); await vi.waitFor(() => { expect(got(0)).toContain(text); }); };
        const gave = async () => { await start('ask'); await gaveNow('first'); };
        /** How often `first` reaches the run the person starts. It is waited for; and where it is not to come, for a later message, before which it would be. */
        const byThePerson = async (comes = true) => {
            await restarted();
            await host.deliverOwed(record.id);
            if (!comes) host.prompt(record.id, 'one after it', 'you');
            await vi.waitFor(() => { expect(got(1)).toContain(comes ? 'first' : 'one after it'); }, slow);
            // A second time would come now.
            await tick(50);
            return got(1).split('first').length - 1;
        };

        it.each([
            [{ code: NOT_EFFECTIVE, reason: 'policy_displaced' }, 'administrator’s settings'],
            [{ code: NOT_EFFECTIVE, reason: 'our_policy_not_in_force', unprotected: ['marketplace_list', 'dev_mods_block'] }, 'Ask the administrator'],
            [{ code: NOT_EFFECTIVE, reason: 'guard_absent' }, 'did not take the limits'],
            [{ code: NOT_EFFECTIVE, reason: 'skill_shell_not_blocked' }, 'commands in the files of skills'],
            [{ code: 'skill_shell_not_blocked' }, 'commands in the files of skills'],
            [{ code: 'plugin_not_allowed', plugin: { name: 'odd', path: '/p/odd', source: 'odd@shop' } }, '“odd”, which comes from the marketplace “shop” (/p/odd)'],
            [{ code: 'plugin_not_allowed', plugin: { name: 'odd', path: '/p/odd', source: 'odd@shop' } }, 'own code may have run'],
        ])('the driver ends the session with %o: plain words, no new start by itself; since no tool ran the message is kept, and the chat says that a restart gives it to the agent', async (pluginGuard, words) => {
            await gave();
            runs[0]!.events.onProtocolError!('raw words of the driver', { recoverable: false, pluginGuard });
            runs[0]!.events.onTurnEnd!({ stopReason: null, isError: true, raw: 'raw', pluginGuard: { ...pluginGuard, noToolRan: true } });
            runs[0]!.events.onExit!(1, null);
            await tick(300);
            expect([runs.length, said(KEPT), said(UNSURE)]).toEqual([1, 1, 0]);
            const told_ = notices().find((n) => n.includes(KEPT))!;
            expect(told_).toContain('goes to the agent when you restart it');
            expect(told_).not.toMatch(/for you to send/);
            expect(failure()).toContain(words);
            expect(failure()).not.toContain('raw');
            expect(await byThePerson()).toBe(1);
        }, 40_000);

        const endedUnused = () => {
            const pluginGuard = { code: NOT_EFFECTIVE, reason: 'guard_absent' };
            runs[0]!.events.onProtocolError!('raw', { recoverable: false, pluginGuard });
            runs[0]!.events.onTurnEnd!({ stopReason: null, isError: true, raw: null, pluginGuard: { ...pluginGuard, noToolRan: true } });
            runs[0]!.events.onExit!(1, null);
        };
        const keptOnes = () => [...promptDeliveries(host.ledgerFor(record.id))].filter(([, status]) => status === 'carried' || status === 'undelivered').map(([id]) => id);

        it.each(['the restart first', 'Send first'])('a kept message reaches the agent once, also when the person presses Send on it while the restart delivers it (%s)', async (which) => {
            await gave(); endedUnused();
            await vi.waitFor(() => { expect(keptOnes()).toHaveLength(1); });
            const id = keptOnes()[0]!;
            // While the agent does not run, Send gives it to nobody.
            expect(await host.resolvePrompt(record.id, id, 'send')).toMatchObject({ ok: false });
            await restarted();
            await tick(50);
            const restart = () => host.deliverOwed(record.id), send = () => host.resolvePrompt(record.id, id, 'send');
            await Promise.all(which === 'Send first' ? [send(), restart()] : [restart(), send()]);
            await tick(100); endTurn(1); await tick(100);
            await host.deliverOwed(record.id); await send(); await tick(100);
            expect(got(1).split('first').length - 1).toBe(1);
        });

        it('a notice of Genie’s own is not kept, since Genie tells it again; so the chat does not say that it is', async () => {
            await start('ask');
            host.handOff(record.id, 'you have mail', 'genie', { retold: true });
            await vi.waitFor(() => { expect(got(0)).toContain('you have mail'); });
            endedUnused();
            await tick(100);
            expect([said(KEPT), said(UNSURE), keptOnes()]).toEqual([0, 0, []]);
            expect(failure()).toContain('did not take the limits');
        });

        it.each([['a turn that does not say it', true], ['no turn end at all', false]])('unless the driver says that no tool ran, one may have: the message is not sent again, and that is said (%s)', async (_which, ends) => {
            await gave();
            const pluginGuard = { code: 'plugin_not_allowed', plugin: { name: 'odd', path: '/p/odd', source: 'odd@shop' } };
            runs[0]!.events.onProtocolError!('raw', { recoverable: false, pluginGuard });
            // Also when the turn's failure is one Genie would try again.
            if (ends) runs[0]!.events.onTurnEnd!({ stopReason: null, isError: true, raw: null, failure: { reason: 'overloaded', kind: 'overloaded', retryable: true }, pluginGuard });
            runs[0]!.events.onExit!(1, null);
            await tick(100);
            expect([said(KEPT), said(UNSURE)]).toEqual([0, 1]);
            expect(failure()).toContain('“odd”');
            expect(await byThePerson(false)).toBe(0);
        }, 40_000);

        it.each([{ code: 'something_new' }, { code: NOT_EFFECTIVE, reason: 'something_new' }, { code: NOT_EFFECTIVE }, {}])('a report Genie does not know, %o, ends the session, also when the driver goes on', async (pluginGuard) => {
            await start('ask');
            runs[0]!.events.onProtocolError!('raw', { recoverable: true, pluginGuard } as never);
            await vi.waitFor(() => { expect(host.probe(record.id)?.running).toBe(false); });
            expect(failure()).toContain('did not take the limits');
            await tick(100);
            expect(runs).toHaveLength(1);
        });

        it.each([['dev_mods_present_on_resume', 'module of its own'], ['host_plugin_dir_in_workspace', 'Genie’s own plugin folder'], ['host_plugin_dir_unusable', 'Genie’s own plugin folder'], ['something_new', 'did not take the limits']])('a start the driver refuses with %s: plain words, and what waited is kept', async (code, words) => {
            refuse = Object.assign(new Error('raw words of the driver'), { name: 'PluginGuardError', code, noToolRan: true });
            await start('ask');
            await vi.waitFor(() => { expect(failure()).toContain(words); });
            expect(failure()).not.toContain('raw');
            expect(runs).toHaveLength(1);
        });

        it('a message that waited for a start the driver refuses goes with the next one', async () => {
            refuse = Object.assign(new Error('raw words of the driver'), { name: 'PluginGuardError', code: 'something_new', noToolRan: true });
            record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' }), permissions: 'ask', threadId: THREAD };
            expect(host.start(record, ws)).toEqual({ ok: true });
            host.prompt(record.id, 'first', 'you');
            await vi.waitFor(() => { expect(keptOnes()).toHaveLength(1); });
            expect([got(0), said(KEPT), said(UNSURE)]).toEqual(['[]', 0, 0]);
            refuse = null;
            expect(await byThePerson()).toBe(1);
        }, 40_000);

        describe('an administrator’s settings on commands in the files of skills', () => {
            const AT = '/etc/claude-code/managed-settings.json', LET = 'commands in the files of skills', UNREAD = 'could not read';
            const without = () => { host = new SessionHost({ userData: join(root, 'data'), driverFor, processTree: noProcessTree, currentRecord: () => record, untrustedNow: () => false, withoutProjectFilesFor: async () => FILES, administratorsPolicy: async () => ({ override, shell }) }); };
            const alone = () => { host = new SessionHost({ userData: join(root, 'data'), driverFor, processTree: noProcessTree, currentRecord: () => record, untrustedNow: () => false, administratorsPolicy: async () => ({ override, shell }) }); };
            const begin = (permissions: AgentPermissions) => {
                record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' }), permissions, threadId: THREAD };
                expect(host.start(record, ws)).toEqual({ ok: true });
            };

            it.each([['ask', false, guarded], ['edits', false, guarded], ['ask', true, guarded], ['edits', true, guarded], ['ask', false, without], ['ask', false, alone]] as const)('under "%s" the agent is not started, and the place is named; could not be read: %s', async (setting, unread, made) => {
                made(); shell = { where: AT, unread };
                begin(setting);
                await vi.waitFor(() => { expect(failure()).toContain('was not started'); });
                const line = notices().filter((n) => n.includes(LET));
                expect(line).toHaveLength(1);
                expect(line[0]).toContain(AT);
                expect([line[0]!.includes(UNREAD), line[0]!.includes('was not started'), line[0]!.includes('Ask the administrator') || line[0]!.includes('ask the administrator')]).toEqual([unread, true, true]);
                await tick(100);
                expect(runs).toEqual([]);
            });

            it('under “all tools” it starts, works, and nothing is said', async () => {
                shell = { where: AT, unread: false };
                await start('all');
                host.prompt(record.id, 'first', 'you');
                await vi.waitFor(() => { expect(got(0)).toContain('first'); });
                expect([runs.length, notices()]).toEqual([1, []]);
            });

            it.each([['with the driver’s guard', guarded, false], ['without it', without, false], ['with the driver’s guard, could not be read', guarded, true]] as const)('found at the look before work: the agent is ended, the new message does not go in and is kept, and nothing is started again (%s)', async (_which, made, unread) => {
                made();
                await start('ask');
                // The driver ends its turn as one that Genie would try again.
                dying = (fake) => { fake.events.onTurnEnd!({ stopReason: null, isError: true, raw: null, failure: { reason: 'overloaded', kind: 'overloaded', retryable: true } }); };
                await gaveNow('first');
                await tick(1_100);
                shell = { where: AT, unread };
                host.prompt(record.id, 'second', 'you');
                await vi.waitFor(() => { expect(host.probe(record.id)?.running).toBe(false); }, slow);
                expect(failure()).toContain(AT);
                expect(failure()).toContain(LET);
                expect([failure().includes(UNREAD), failure().includes('was ended')]).toEqual([unread, true]);
                await tick(300);
                expect([runs.length, got(0).includes('second'), said(UNSURE), said(KEPT)]).toEqual([1, false, 1, 0]);
                // The chat says so at once, not only when the next run reads what is owed.
                expect(keptOnes()).toHaveLength(1);
                // Once it is gone, a restart gives the agent what was kept, and not what it had.
                shell = null; dying = () => {};
                await restarted();
                await tick(50); await host.deliverOwed(record.id);
                await vi.waitFor(() => { expect(got(1)).toContain('second'); }, slow);
                expect(got(1)).not.toContain('first');
            }, 40_000);

            it('every host of Genie’s reads it, whatever the driver has', () => {
                expect(pluginGuardOption(join(root, 'data')).administratorsPolicy).toBeTypeOf('function');
            });
        });

        describe('Claude Code does not start', () => {
            const SLOW = 'did not finish starting in time';
            const of = (code: StartFailure['code'], more: Partial<StartFailure> = {}): StartFailure => ({ code, noToolRan: true, ...more });
            const words = (code: StartFailure['code'], more: Partial<StartFailure> = {}) => startFailureWords(of(code, more)) ?? '';

            it('three ways in which it does not, each known by its code: what was the matter, and what to do', () => {
                expect(words('initialize_timeout')).toContain(SLOW);
                expect(words('initialize_timeout')).toContain('Nothing was sent');
                // A cause is offered, not claimed; slow, not refused.
                expect(words('initialize_timeout')).toMatch(/possible cause[^.]*organisation/);
                expect(words('initialize_timeout')).not.toMatch(/still waiting|30 seconds|did not take|tool setting|administrator/);
                expect(words('initialize_failed')).toMatch(/error.*Restart the agent/);
                expect(new Set((['initialize_timeout', 'unsupported_version', 'initialize_failed'] as const).map((c) => words(c))).size).toBe(3);
                for (const c of ['initialize_timeout', 'initialize_failed'] as const) expect(words(c)).toMatch(/restart the agent/i);
                // The card has the button for it: nobody is sent anywhere to do it by hand.
                expect(words('unsupported_version')).not.toMatch(/Settings|Toolchain|restart|update/i);
                // One Genie does not know is an end too; none is none.
                expect(startFailureWords({ code: 'something_new', noToolRan: true } as never)).toBe(words('initialize_failed'));
                expect([startFailureWords(undefined), startFailureWords(null as never)]).toEqual([null, null]);
                // Its program was never started: why is not in the driver's words, and Genie looks for it itself (Tynn #1229).
                expect(startFailureWords(of('spawn_failed', { reportedVersion: null }))).toBeNull();
                // It quit as it started: the card shows what it wrote last (Tynn #1218).
                expect(startFailureWords(of('initialize_failed'), 'Claude exited before permission-hook initialization completed')).toBeNull();
            });

            it('a version that will not do: the one it needs and the one it found, or that it did not say', () => {
                const at = (requiredVersion?: string, reportedVersion?: string | null) => words('unsupported_version', { ...(requiredVersion === undefined ? {} : { requiredVersion }), ...(reportedVersion === undefined ? {} : { reportedVersion }) });
                const NEEDS = 'needs version 2.1.310 or later', UNSAID = 'it did not say which version it is';
                expect(at('2.1.310', '2.1.200')).toContain(NEEDS);
                expect(at('2.1.310', '2.1.200')).toContain('found 2.1.200');
                expect(at('2.1.310', '2.1.200')).not.toContain(UNSAID);
                expect(at('2.1.310', null)).toContain(NEEDS);
                expect(at('2.1.310', null)).toContain(UNSAID);
                expect(at('2.1.310', null)).not.toMatch(/found|null/);
                expect(at('2.1.310')).toContain(NEEDS);
                expect(at('2.1.310')).not.toMatch(/found|did not say|undefined/);
                expect(at(undefined, '2.1.200')).toContain('found 2.1.200');
                expect(at(undefined, '2.1.200')).not.toMatch(/needs version|undefined/);
                // Shown only where it looks like a version.
                for (const odd of ['raw words', '2.1.310\nraw', '<b>2.1.310</b>', '', '2', `2.1.${'9'.repeat(90)}`]) {
                    expect(at(odd, '2.1.200'), odd).toBe(at(undefined, '2.1.200'));
                    expect(at('2.1.310', odd), odd).toBe(at('2.1.310'));
                }
                expect(at('2.1.310', '2.1.309-beta.1')).toContain('found 2.1.309-beta.1');
            });

            it('it is read in its own field, not in the code of an error or of a report about plugins', () => {
                for (const code of ['initialize_timeout', 'unsupported_version', 'initialize_failed'] as const) {
                    expect(guardErrorWords(Object.assign(new Error('raw'), { code }))).toBeNull();
                    expect(guardReportOf({ code }, false)).not.toEqual({ kind: 'ended', words: words(code) });
                }
            });

            const card = () => host.probe(record.id)?.failure?.start;
            const chat = (text: string) => host.ledgerFor(record.id).filter(({ event: e }) => e.kind === 'notice' && e.message.includes(text)).length;
            const problem = (startFailure: StartFailure) => runs[0]!.events.onProtocolError!('raw words of the driver', { recoverable: false, startFailure });
            const outcome = (startFailure: StartFailure) => runs[0]!.events.onTurnEnd!({ stopReason: null, isError: true, raw: 'raw words', failure: { reason: 'overloaded', kind: 'overloaded', retryable: true }, startFailure });
            const TOLD: Readonly<Record<string, readonly ((f: StartFailure) => void)[]>> = { 'with the problem alone': [problem], 'with the turn alone': [outcome], 'with both': [problem, outcome], 'with both, the turn first': [outcome, problem] };

            it.each(Object.keys(TOLD).flatMap((how) => (['ask', 'all'] as const).map((setting) => [how, setting] as const)))('the driver says it %s, under "%s": said once, what the agent was given is kept in its order, and the next start counts on the guard as before', async (how, setting) => {
                if (setting === 'all') questions();
                await start(setting);
                await gaveNow('first');
                host.prompt(record.id, 'second', 'you');
                await tick(50);
                for (const say of TOLD[how]!) say(of('initialize_timeout'));
                runs[0]!.events.onExit!(1, null);
                await vi.waitFor(() => { expect(keptOnes()).toHaveLength(2); });
                await tick(200);
                expect(failure()).toContain(SLOW);
                expect(JSON.stringify([failure(), host.ledgerFor(record.id)])).not.toContain('raw words');
                expect(card()).toEqual({ cause: 'unknown', words: failure(), said: [], ended: null });
                expect([runs.length, chat(SLOW), said(KEPT), said(UNSURE), said('administrator')]).toEqual([1, 1, 1, 0, 0]);
                inSkills('own');
                expect(await byThePerson()).toBe(1);
                await vi.waitFor(() => { endTurn(1); expect(got(1)).toContain('second'); });
                expect(got(1).indexOf('first')).toBeLessThan(got(1).indexOf('second'));
                expect(runs[1]).toMatchObject({ without: false, plugins: { marketplaces: HUB } });
                expect(() => readFileSync(book())).toThrow();
            }, 40_000);

            it.each(['ask', 'all'] as const)('its program could not be started, under "%s": what the agent was given is kept, and the words of the driver are the reason until Genie knows a better one', async (setting) => {
                // Genie knows a better one where no Claude Code is installed, so this does not depend on the machine it runs on.
                vi.stubEnv('GENIE2_CLAUDE_BINARY', process.execPath);
                if (setting === 'all') questions();
                await start(setting);
                await gaveNow('first');
                const never = of('spawn_failed', { reportedVersion: null });
                runs[0]!.events.onProtocolError!('failed to spawn: spawn EACCES', { recoverable: false, startFailure: never });
                runs[0]!.events.onTurnEnd!({ stopReason: null, isError: true, raw: 'Claude exited before prompt completion', startFailure: never });
                runs[0]!.events.onExit!(null, null);
                await vi.waitFor(() => { expect(keptOnes()).toHaveLength(1); });
                expect(failure()).toBe('failed to spawn: spawn EACCES');
                vi.unstubAllEnvs();
                expect([said(KEPT), said(UNSURE), runs.length]).toEqual([1, 0, 1]);
            });

            it('it quit as it started: the card has its own last lines and how it ended, and the message is kept', async () => {
                const QUIT = 'Claude exited before permission-hook initialization completed';
                await start('ask');
                await gaveNow('first');
                runs[0]!.events.onStderr!('Error: Invalid MCP configuration:');
                runs[0]!.events.onProtocolError!(QUIT, { recoverable: false, startFailure: of('initialize_failed') });
                runs[0]!.events.onTurnEnd!({ stopReason: 'refusal', isError: true, raw: QUIT, startFailure: of('initialize_failed') });
                runs[0]!.events.onExit!(1, null);
                await vi.waitFor(() => { expect(keptOnes()).toHaveLength(1); });
                expect(card()).toMatchObject({ cause: 'unknown', said: ['Error: Invalid MCP configuration:'], ended: 'exit code 1' });
                expect(said(KEPT)).toBe(1);
            });

            it('with nothing given to the agent, nothing is said to be kept', async () => {
                await start('ask');
                problem(of('unsupported_version', { requiredVersion: '2.1.310', reportedVersion: null }));
                runs[0]!.events.onExit!(1, null);
                await tick(100);
                expect(failure()).toBe(words('unsupported_version', { requiredVersion: '2.1.310', reportedVersion: null }));
                expect(card()).toEqual({ cause: 'too-old', words: failure(), said: [], ended: null });
                expect([said(KEPT), said(UNSURE)]).toEqual([0, 0]);
            });
        });

        it('a running session that cannot change its shell lines there is started again, once, for a looser setting too', async () => {
            change = () => Promise.reject(Object.assign(new Error('not here'), { code: 'shell_lines_unavailable' }));
            await start('ask');
            missing(0);
            set('all');
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, { timeout: 30_000 });
            await tick(300);
            expect([runs.length, runs[0]!.launched, runs[1]!.launched]).toEqual([2, 'block', 'run']);
        }, 40_000);

        it('without a guard in the driver nothing is asked of it', async () => {
            host = new SessionHost({ userData: join(root, 'data'), driverFor, processTree: noProcessTree, currentRecord: () => record, untrustedNow: () => false, withoutProjectFilesFor: async () => FILES });
            await start('ask');
            expect(runs[0]!.plugins).toBeUndefined();
        });
    });

    it('a Codex agent is as before', async () => {
        inSkills('own');
        await start('ask', { threadId: null }, 'codex');
        set('all'); set('ask');
        await tick(100);
        expect([runs.length, runs[0]!.without, notices()]).toEqual([1, false, []]);
    });
});

describe('a Take Over', () => {
    it('looks for a project’s plugin only for a Claude agent under a setting that asks', async () => {
        const { takeOverPlugin } = await import('../src/main/session-host.js');
        const of = (provider: AgentRecord['provider'], permissions: AgentPermissions) => takeOverPlugin({ ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider, name: 'moic' }), permissions }, ws, undefined);
        expect(await of('claude', 'ask')).toBeNull();
        const at = inSkills('own');
        expect([await of('claude', 'ask'), await of('claude', 'edits')]).toEqual(Array(2).fill({ kind: 'found', name: 'own', where: at, by: ['skills'] }));
        expect([await of('claude', 'all'), await of('codex', 'ask')]).toEqual([null, null]);
    });

    it('is said in the chat of an agent that does not run, too', async () => {
        const id = mintAgentId(), host = new SessionHost({ userData: join(root, 'data'), driverFor: () => () => { throw new Error('nothing starts'); }, processTree: noProcessTree });
        await host.tell(id, 'words for the chat');
        const { openDurableStore, readHistory } = await import('../src/core/thread-store.js');
        const { sessionsDir } = await import('../src/main/paths.js');
        expect(JSON.stringify(await readHistory(openDurableStore(sessionsDir(join(root, 'data'))), id))).toContain('words for the chat');
    });
});

describe('what the agent is told', () => {
    it('that the workspace is trusted, and to read its instructions itself; not that it is not trusted', async () => {
        const { writeGenieInstructions } = await import('../src/main/genie-instructions.js');
        const of = async (why?: 'plugin') => (await writeGenieInstructions(join(root, why ?? 'usual'), [], 'files', why)).promptText;
        expect(await of('plugin')).toContain('read its CLAUDE.md yourself');
        expect(await of('plugin')).not.toContain('not trusted');
        expect(await of()).not.toContain('read its CLAUDE.md yourself');
    });
});
