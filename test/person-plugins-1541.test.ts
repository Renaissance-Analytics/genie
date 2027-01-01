import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId, type AgentPermissions, type AgentRecord } from '../src/core/identity.js';
import type { AccountRecord } from '../src/core/accounts.js';
import type { ProcessInfo } from '../src/core/process-tree.js';
import { startsLater } from '../src/core/plugin-words.js';
import { ANSWER_NOW, NO_TOOL_RAN, SYNCED_CUT, TOOL_MAY_HAVE_RUN, type PluginOptions } from '../src/core/plugin-guard.js';
import { AgentSession, type DriverEvents } from '../src/core/session.js';
import { AgentShutdownDrain } from '../src/core/agent-shutdown-drain.js';
import { restartAgent, type AgentRestartPorts } from '../src/main/agent-ops-host.js';
import { ComesBack } from '../src/main/comes-back.js';
import { Store } from '../src/main/store.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { ThreadStore } from '../src/core/thread-store.js';
import { startFixOf, startUnexplained } from '../src/core/claude-start-failure.js';
import { openAgentThread } from '../src/core/thread-store.js';

/**
 * TYNN #1541: THE PLUGINS OF THE PERSON'S claude.ai ACCOUNT. Claude Code fetches them into the account's own folder,
 * `plugins/synced/<organisation>_<account>/<name>`, a newer copy beside it as `<name>~g2`, and gives each as `name@synced`.
 * They are the person's own; the place decides that, not the name.
 */
const own = vi.hoisted(() => ({ home: '' }));
vi.mock('../src/main/paths.js', async (original) => ({ ...await original<typeof import('../src/main/paths.js')>(), userHome: () => own.home }));
import { PluginGuardMemory } from '../src/main/plugin-guard-memory.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { personsPlugins, projectForGuard, workspacePlugin, keptPlugin } from '../src/main/workspace-plugins.js';
import { rmHomeSync } from './helpers/mail.js';

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));
const slow = { timeout: 15_000 };
const roots: string[] = [];
afterAll(() => { for (const d of roots) rmHomeSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
const ID = '11111111-1111-4111-8111-111111111111_22222222-2222-4222-8222-222222222222', THREAD = '11111111-2222-4333-8444-555555555555';
let root = '', ws = '', account = '', synced = '';
const json = (path: string, of: unknown) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, JSON.stringify(of)); return path; };
/** One as Claude Code puts it there: its folder, and a file about it beside it. */
const fetched = (folder: string, name = folder.split('~')[0]!, at = join(synced, ID)) => {
    json(join(at, folder, '.claude-plugin', 'plugin.json'), { name, version: '1.0.0' });
    json(join(at, `${folder}.meta.json`), { marketplace_name: 'example' });
    return join(at, folder);
};
const settings = (of: object) => json(join(account, 'settings.json'), of);
const projects = (of: object) => json(join(ws, '.claude', 'settings.json'), of);
beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-1541-')));
    roots.push(root);
    ws = join(root, 'above', 'ws'); own.home = join(root, 'person'); account = join(own.home, '.claude'); synced = join(account, 'plugins', 'synced');
    mkdirSync(ws, { recursive: true }); mkdirSync(account, { recursive: true });
});

describe('the plugins of the account', () => {
    const places = () => ({ cwd: ws, home: own.home, configDir: account });
    const persons = async (more: { cwd?: string; configDir?: string } = {}) => { const { marketplaces: _, ...rest } = await personsPlugins({ ...places(), ...more }); return rest; };

    it('each copy that is there, by its real folder and the name in its manifest; what stands beside them is none', async () => {
        const one = fetched('alpha'), two = fetched('beta'), newer = fetched('beta~g2'), named = fetched('folder', 'its-name');
        json(join(synced, ID, 'manifest.json'), { plugins: [] });
        json(join(synced, `.bucket-${ID}`), {});
        mkdirSync(join(synced, ID, '.fetching', '.claude-plugin'), { recursive: true });
        const other = fetched('gamma', 'gamma', join(synced, 'another'));
        expect(await persons()).toEqual({ allowed: expect.anything(), leftOut: [] });
        const by = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : 1);
        expect([...(await persons()).allowed].sort(by)).toEqual([
            { path: one, source: 'alpha@synced' }, { path: two, source: 'beta@synced' }, { path: newer, source: 'beta@synced' }, { path: named, source: 'its-name@synced' }, { path: other, source: 'gamma@synced' },
        ].sort(by));
    });

    it('without a manifest that can be read it has the name of its folder', async () => {
        mkdirSync(join(synced, ID, 'bare~g3'), { recursive: true });
        const odd = fetched('odd', 'two words');
        expect((await persons()).allowed).toContainEqual({ path: join(synced, ID, 'bare~g3'), source: 'bare@synced' });
        expect((await persons()).allowed).toContainEqual({ path: odd, source: 'odd@synced' });
    });

    it('an account without any has none, and the person’s settings may name one that is switched on or off', async () => {
        settings({ enabledPlugins: { 'alpha@synced': true, 'beta@synced': false } });
        expect(await persons()).toEqual({ allowed: [], leftOut: [] });
        const one = fetched('alpha');
        expect(await persons()).toEqual({ allowed: [{ path: one, source: 'alpha@synced' }], leftOut: [] });
        // Another account's folder has its own.
        expect(await persons({ configDir: join(root, 'second') })).toEqual({ allowed: [], leftOut: [] });
    });

    it('only what really lies there: one that leads elsewhere, or into the workspace, is left out by name', async () => {
        const away = join(root, 'away'), inside = join(ws, 'kit');
        json(join(away, '.claude-plugin', 'plugin.json'), { name: 'away' }); json(join(inside, '.claude-plugin', 'plugin.json'), { name: 'kit' });
        mkdirSync(join(synced, ID), { recursive: true });
        symlinkSync(away, join(synced, ID, 'away'), 'junction'); symlinkSync(inside, join(synced, ID, 'kit'), 'junction');
        const one = fetched('alpha');
        expect(await persons()).toEqual({ allowed: [{ path: one, source: 'alpha@synced' }], leftOut: ['away@synced', 'kit@synced'] });
        expect(await keptPlugin(places(), null)).toMatchObject({ kind: 'found', name: 'kit@synced', yours: true });
    });

    it('a folder of all of them that leads into the workspace: left out', async () => {
        fetched('alpha', 'alpha', join(ws, 'store', ID)); mkdirSync(join(account, 'plugins'), { recursive: true });
        symlinkSync(join(ws, 'store'), synced, 'junction');
        expect(await persons()).toEqual({ allowed: [], leftOut: ['alpha@synced'] });
    });

    /** One of each kind: of the account, among their skills, from a marketplace elsewhere (a copy of it is kept), from one that is a folder of theirs. */
    const ofEach = () => {
        const one = fetched('alpha'), skill = join(account, 'skills', 'mine'), copy = join(account, 'plugins', 'cache', 'hub', 'kit'), tool = join(root, 'shelf', 'tool');
        json(join(skill, '.claude-plugin', 'plugin.json'), { name: 'my-tools' });
        mkdirSync(copy, { recursive: true }); mkdirSync(tool, { recursive: true });
        json(join(root, 'shelf', '.claude-plugin', 'marketplace.json'), { name: 'shelf', plugins: [{ name: 'tool', source: './tool' }] });
        settings({ extraKnownMarketplaces: { hub: { source: { source: 'github', repo: 'some/plugins' } }, shelf: { source: { source: 'directory', path: join(root, 'shelf') } } }, enabledPlugins: { 'kit@hub': true, 'tool@shelf': true } });
        json(join(account, 'plugins', 'installed_plugins.json'), { plugins: { 'kit@hub': [{ installPath: copy }] } });
        return { skill: { path: skill, source: 'my-tools@skills-dir' }, one: { path: one, source: 'alpha@synced' }, kit: { path: copy, source: 'kit@hub' }, tool: { path: tool, source: 'tool@shelf' } };
    };
    it('one whose folder lies in the folder the agent works in is not used there: by where it is, in the home folder, above it or below', async () => {
        const { skill, one, kit, tool } = ofEach();
        expect(await persons()).toEqual({ allowed: [skill, one, kit, tool], leftOut: [] });
        for (const cwd of [own.home, account]) expect(await persons({ cwd })).toEqual({ allowed: [tool], leftOut: [], notHere: ['alpha@synced', 'kit@hub'] });
        // The marketplace itself is in the workspace then.
        expect(await persons({ cwd: root })).toEqual({ allowed: [], leftOut: ['tool@shelf'], notHere: ['alpha@synced', 'kit@hub'] });
        expect(await persons({ cwd: join(account, 'plugins', 'cache') })).toEqual({ allowed: [skill, one, tool], leftOut: [], notHere: ['kit@hub'] });
        // The agent works in the plugin itself. One among their skills is loaded in no session that asks, so that is not told as something of this folder.
        for (const [at, name] of [[tool.path, 'tool@shelf'], [skill.path, 'my-tools@skills-dir']] as const) {
            mkdirSync(join(at, 'src'));
            expect(await persons({ cwd: join(at, 'src') })).toEqual({ allowed: [skill, one, kit, tool].filter(({ source }) => source !== name), leftOut: [], ...(name === 'tool@shelf' ? { notHere: [name] } : {}) });
        }
    });
    it('through a link it is the same, and one the person switched off is not told of', async () => {
        const one = fetched('alpha'); fetched('beta'); settings({ enabledPlugins: { 'beta@synced': false } });
        symlinkSync(own.home, join(root, 'way'), 'junction');
        expect(await persons({ cwd: join(root, 'way') })).toEqual({ allowed: [], leftOut: [], notHere: ['alpha@synced'] });
        expect((await persons()).allowed).toContainEqual({ path: one, source: 'alpha@synced' });
    });

    it('an account’s folder that is reached through a link: each is given by its real folder', async () => {
        const one = fetched('alpha');
        symlinkSync(own.home, join(root, 'way'), 'junction');
        expect(await persons({ configDir: join(root, 'way', '.claude') })).toEqual({ allowed: [{ path: one, source: 'alpha@synced' }], leftOut: [] });
    });

    it('a folder of that name in the project is not the account’s', async () => {
        fetched('kit', 'kit', join(ws, '.claude', 'plugins', 'synced', ID));
        expect(await persons()).toEqual({ allowed: [], leftOut: [] });
    });

    describe('a project that names one', () => {
        const brought = async () => { const p = await projectForGuard(places()); return 'kind' in p ? p : p.switchedOn.map(({ name }) => name); };
        it('is the project’s doing where the account has none of that name, or the person switched it off', async () => {
            projects({ enabledPlugins: { 'alpha@synced': true } });
            expect(await brought()).toEqual(['alpha@synced']);
            fetched('alpha');
            expect(await brought()).toEqual([]);
            expect(await workspacePlugin(places())).toEqual({ kind: 'none' });
            settings({ enabledPlugins: { 'alpha@synced': false } });
            expect(await brought()).toEqual(['alpha@synced']);
        });
        it('and where it brings a marketplace that calls itself so', async () => {
            fetched('alpha');
            projects({ extraKnownMarketplaces: { synced: { source: { source: 'directory', path: './shelf' } } }, enabledPlugins: { 'alpha@synced': true } });
            expect(await brought()).toEqual(['alpha@synced']);
        });
    });
});

/** Settings files as something leaves them: with nothing in them. */
describe('a settings file with nothing in it', () => {
    const places = () => ({ cwd: ws, home: own.home, configDir: account });
    const put = (path: string, text: string) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text); return path; };

    it.each([['of no bytes', ''], ['of blanks', ' \r\n'], ['with only the mark some editors begin a file with', '\uFEFF']])('%s says nothing: the project’s, one in a folder above it, the person’s own', async (_what, text) => {
        for (const at of [join(ws, '.claude'), join(root, '.claude'), account]) for (const name of ['settings.json', 'settings.local.json']) put(join(at, name), text);
        fetched('alpha');
        expect(await projectForGuard(places())).toEqual({ switchedOn: [], skills: [], names: [] });
        expect(await workspacePlugin(places())).toEqual({ kind: 'none' });
        expect(await personsPlugins(places())).toMatchObject({ allowed: [{ source: 'alpha@synced' }], leftOut: [] });
    });
    it('a broken one could not be read, and is named', async () => {
        const at = put(join(root, '.claude', 'settings.json'), '{');
        expect(await projectForGuard(places())).toEqual({ kind: 'unread', where: at });
    });
});

describe('an agent on such an account', () => {
    interface Run { unasked: boolean; plugins: PluginOptions | undefined; events: DriverEvents; prompts: unknown[]; resumed: string | undefined }
    let runs: Run[], record: AgentRecord, host: SessionHost, told: string[], logged: string[], processes: ProcessInfo[];
    const driverFor: DriverFor = (_record, _cwd, _thread, extras) => (options) => {
        const run: Run = { unasked: extras?.unasked === true, plugins: extras?.plugins, events: options.events, prompts: [], resumed: options.resumeSessionId };
        options.shellLines?.launch(extras?.unasked ? 'bare' : undefined);
        runs.push(run);
        return { start: () => { processes.push({ pid: process.pid + 7_000_000 + runs.length, ppid: process.pid, started: 3, name: 'cli-fixture' }); }, prompt: (content: unknown) => { run.prompts.push(content); }, kill: () => { options.events.onExit?.(0, null); }, cliSessionId: null, setShellLines: async () => {}, droppedMarketplaces: [] } as never;
    };
    beforeEach(() => {
        runs = []; told = []; logged = []; processes = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const notice = AgentSession.prototype.notice;
        vi.spyOn(AgentSession.prototype, 'notice').mockImplementation(function (this: AgentSession, message, how) { told.push(message); notice.call(this, message, how); });
        host = makeHost();
    });
    function makeHost(more: Partial<ConstructorParameters<typeof SessionHost>[0]> = {}): SessionHost {
        return new SessionHost({
            userData: join(root, 'data'), driverFor, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, currentRecord: () => record, untrustedNow: () => false,
            chatHomes: () => [account],
            withoutProjectFilesFor: async () => ({ promptFile: '/g/prompt.md', promptText: 'Genie words', pluginDir: join(root, 'genie', 'plugin') }),
            pluginGuard: new PluginGuardMemory(join(root, 'data', 'plugin-guard.json')), administratorsPolicy: async () => ({ override: null, shell: null }),
            lifecycle: { spawned: () => {}, ended: () => {}, straggler: () => {}, asks: (_id, _run, why) => { logged.push(why); } },
            ...more,
        });
    }
    afterEach(async () => { host.stopAll(); await host.settled(); vi.restoreAllMocks(); });
    const begin = async (permissions: AgentPermissions, cwd = ws) => {
        record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' }), permissions, threadId: THREAD };
        expect(host.start(record, cwd)).toEqual({ ok: true });
        await vi.waitFor(() => { expect(runs).toHaveLength(1); });
        await tick(20);
    };
    const got = (i: number, text: string) => JSON.stringify(runs[i]?.prompts ?? []).split(text).length - 1;
    const give = async (i: number, text: string) => { host.prompt(record.id, text, 'you'); await vi.waitFor(() => { expect(got(i, text)).toBe(1); }, slow); };
    const replied = async (i: number) => { runs[i]!.events.onUpdate!({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } }); runs[i]!.events.onTurnEnd!({ stopReason: 'end_turn', isError: false, raw: null } as never); await tick(20); };
    /** What the driver says of a plugin it was not told of, as it says it: the session, the turn it was given, the end. */
    const ended = (i: number, path: string, source: string, noToolRan = true) => {
        const pluginGuard = { code: 'plugin_not_allowed', plugin: { name: source.split('@')[0]!, path, source } };
        runs[i]!.events.onProtocolError!('raw words', { recoverable: false, pluginGuard });
        runs[i]!.events.onTurnEnd!({ stopReason: 'refusal', isError: true, raw: 'raw words', pluginGuard: { ...pluginGuard, ...(noToolRan ? { noToolRan: true } : {}) } } as never);
        runs[i]!.events.onExit!(0, null);
    };
    const card = () => host.probe(record.id)?.failure;

    it.each(['ask', 'edits'] as const)('under “%s” it starts with them and works, and nothing is said', async (setting) => {
        const one = fetched('alpha');
        await begin(setting);
        expect(runs[0]!.plugins).toMatchObject({ allowed: [{ path: one, source: 'alpha@synced' }], disabled: [] });
        await give(0, 'first');
        expect([runs.length, told]).toEqual([1, []]);
    });

    /** What the driver reports at the first turn, and what Genie then has for the agent's page. */
    const shown = () => {
        runs.at(-1)!.events.onUpdate!({ sessionUpdate: 'available_commands_update', availableCommands: [], _meta: { 'particle.academy/plugins': [{ name: 'other' }] } } as never);
        return host.probe(record.id)?.extensions;
    };
    it.each([['ask', 'their home folder'], ['edits', 'their home folder'], ['ask', 'a folder above it'], ['edits', 'a folder above it']] as const)('under “%s” in %s: it starts without them by name, works, and says so where its plugins are', async (setting, where) => {
        fetched('alpha'); settings({ extraKnownMarketplaces: { hub: { source: { source: 'github', repo: 'some/plugins' } } }, enabledPlugins: { 'kit@hub': true } });
        const copy = join(account, 'plugins', 'cache', 'hub', 'kit'); mkdirSync(copy, { recursive: true });
        json(join(account, 'plugins', 'installed_plugins.json'), { plugins: { 'kit@hub': [{ installPath: copy }] } });
        await begin(setting, where === 'their home folder' ? own.home : root);
        expect(runs[0]!.plugins).toMatchObject({ allowed: [], disabled: ['alpha@synced', 'kit@hub'] });
        await give(0, 'first');
        expect(shown()).toEqual({ commands: [], plugins: [{ name: 'other', source: null, version: null }], subagents: null, notHere: ['alpha@synced', 'kit@hub'] });
        // One that comes while it works holds nothing up.
        await replied(0); fetched('beta'); await give(0, 'second');
        expect([runs.length, told, card() ?? null]).toEqual([1, [], null]);
    });
    it('a name the driver would not take holds no start', async () => {
        json(join(account, 'skills', 'mine', '.claude-plugin', 'plugin.json'), { name: 'my tools' }); fetched('alpha'); fetched('two words', 'two words');
        await begin('ask', own.home);
        expect(runs[0]!.plugins).toMatchObject({ allowed: [], disabled: ['alpha@synced'] });
    });
    it('in a workspace beside them nothing of it is said, nor under “all tools”', async () => {
        fetched('alpha');
        await begin('ask'); expect(shown()).not.toHaveProperty('notHere');
        host.stopAll(); await host.settled(); runs = [];
        await begin('all', own.home); expect(runs[0]!.plugins).toBeUndefined(); expect(shown()).not.toHaveProperty('notHere');
    });
    it('one fetched after the start, in their home folder: started again without it, and the message goes in once', async () => {
        await begin('ask', own.home); await give(0, 'first');
        ended(0, fetched('alpha'), 'alpha@synced');
        await vi.waitFor(() => { expect(got(1, 'first')).toBe(1); }, slow);
        expect(runs[1]!.plugins).toMatchObject({ allowed: [], disabled: ['alpha@synced'] });
        expect([runs.length, card() ?? null, shown()?.notHere]).toEqual([2, null, ['alpha@synced']]);
    }, 30_000);
    it('one that a session ended over is told of once: as not used here', async () => {
        const at = fetched('alpha');
        await begin('ask', own.home); await give(0, 'first');
        ended(0, at, 'alpha@synced', false);
        await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
        await tick(50);
        expect(runs[1]!.plugins!.disabled).toEqual(['alpha@synced']);
        expect(told.filter((w) => w.startsWith('Left out of this session'))).toEqual([]);
    }, 30_000);

    it('a copy fetched after the start: started again by itself on the same conversation, with the copy, and the message goes in once', async () => {
        fetched('alpha');
        await begin('ask'); await give(0, 'first'); await replied(0); await give(0, 'second');
        const newer = fetched('alpha~g2');
        ended(0, newer, 'alpha@synced');
        await vi.waitFor(() => { expect(got(1, 'second')).toBe(1); }, slow);
        expect(runs[1]).toMatchObject({ resumed: THREAD });
        expect(runs[1]!.plugins!.allowed).toContainEqual({ path: newer, source: 'alpha@synced' });
        await tick(100);
        expect(runs[1]!.prompts).toHaveLength(1);
        expect([runs.length, card() ?? null, got(1, 'first'), told.filter((w) => w.includes('newer plugins')).length, told.length]).toEqual([2, null, 0, 1, 1]);
        // Again before it answered: that one is left out, by name, and the agent goes on.
        ended(1, fetched('alpha~g3'), 'alpha@synced');
        await vi.waitFor(() => { expect(got(2, 'second')).toBe(1); }, slow);
        expect(runs[2]!.plugins).toMatchObject({ allowed: [], disabled: ['alpha@synced'] });
        await tick(100);
        expect([card() ?? null, told.length, told.at(-1)]).toEqual([null, 2, expect.stringContaining('without “alpha”')]);
        // It was loaded all the same: now the person decides, and their restart brings the message, with the copy that is there now.
        ended(2, fetched('alpha~g4'), 'alpha@synced');
        await vi.waitFor(() => { expect(card()?.reason).toContain('“alpha”'); }, slow);
        await tick(300);
        expect(runs).toHaveLength(3);
        host.stop(record.id); await host.ended(record.id);
        expect(host.start(record, ws)).toEqual({ ok: true });
        await vi.waitFor(() => { expect(runs).toHaveLength(4); }, slow);
        await host.deliverOwed(record.id);
        await vi.waitFor(() => { expect(got(3, 'second')).toBe(1); }, slow);
        expect(runs[3]!.plugins).toMatchObject({ disabled: [] });
        // A turn that went through: the next copy is taken in again.
        await replied(3); await give(3, 'third');
        ended(3, fetched('alpha~g5'), 'alpha@synced');
        await vi.waitFor(() => { expect(got(4, 'third')).toBe(1); }, slow);
        expect(runs[4]!.plugins).toMatchObject({ disabled: [] });
    }, 60_000);

    /** Ended over a plugin that the person decides about: the message it was given, and each button that is there (Tynn #1541). */
    describe('the message it was given when it was ended for good', () => {
        const restart = () => restartAgent({ registry: { find: () => record, clearThread: async () => true }, host, startRefusal: () => null, cwdFor: () => ws } as unknown as AgentRestartPorts, record.id, 'graceful', 'restart');
        /** As the chat draws it: from the whole conversation, of the run before too. */
        const mine = () => chatThreadFrom({ agent: { id: record.id, name: record.name, provider: 'claude', fidelity: 'declared', cwd: ws }, session: host.probe(record.id), rows: host.ledgerFor(record.id), turns: 1, cost: null, refusal: null } as never, record.id, [], Date.now).messages.filter((m) => m.who === 'you' && m.text === 'first');
        let id = '';
        const over = async () => {
            await begin('ask'); await give(0, 'first');
            ended(0, join(root, 'plugins', 'kit'), 'kit@hub');
            await vi.waitFor(() => { expect(card()?.start).toBeTruthy(); }, slow);
            await host.settled();
            await vi.waitFor(() => { expect(mine()[0]?.promptId).toBeTruthy(); }, slow);
            id = mine()[0]!.promptId!;
        };
        /** How often it reached Claude Code after that, once nothing is under way any more. */
        const arrived = async () => { await tick(400); await host.settled(); return runs.slice(1).map((_r, i) => got(i + 1, 'first')).reduce((a, b) => a + b, 0); };
        const send = () => host.resolvePrompt(record.id, id, 'send');

        it.each<[string, () => Promise<unknown>]>([
            ['a start', async () => restart()],
            ['a start, then Send', async () => { await restart(); await send(); }],
            ['a start and, before it is up, Send', async () => { const up = restart(); await send(); await up; }],
            ['Send, then a start', async () => { await send(); await restart(); }],
            ['a start, and a second Send after the first', async () => { await restart(); await Promise.all([send(), send()]); }],
        ])('it goes by itself with the next start, once: %s', async (_which, press) => {
            await over();
            await press();
            await vi.waitFor(() => { expect(got(runs.length - 1, 'first')).toBe(1); }, slow);
            await vi.waitFor(() => { expect(mine()[0]?.delivered).toBe(true); }, slow);
            expect([await arrived(), mine().length, mine()[0]?.delivered]).toEqual([1, 1, true]);
        }, 30_000);
        it('two starts at once, from two buttons: once, and Claude Code had not written it down when the first was ended', async () => {
            await over();
            const both = await Promise.all([restart(), restart()]);
            expect(both.some((r) => r.ok)).toBe(true);
            await vi.waitFor(() => { expect(got(runs.length - 1, 'first')).toBe(1); }, slow);
            await tick(400);
            await vi.waitFor(() => { expect(mine()[0]?.delivered).toBe(true); }, slow);
            expect([got(runs.length - 1, 'first'), mine().length]).toEqual([1, 1]);
        }, 30_000);
        it('a second start while the first works on it: it is in the conversation, and is not given again', async () => {
            await over();
            await restart();
            await vi.waitFor(() => { expect(got(1, 'first')).toBe(1); }, slow);
            written('first');
            await restart();
            await vi.waitFor(() => { expect(runs).toHaveLength(3); }, slow);
            await vi.waitFor(() => { expect(mine()[0]?.delivered).toBe(true); }, slow);
            expect([await arrived(), mine().length]).toEqual([1, 1]);
        }, 30_000);
        /** What the chat has of it once the person took it back: nothing, or that they did. */
        const TAKEN = { discard: [], edit: [], withdraw: [{ withdrawn: true, queued: false }] };
        const takenBack = async (how: keyof typeof TAKEN) => {
            await vi.waitFor(() => { const now = mine(); expect(now).toHaveLength(TAKEN[how].length); expect(now).toMatchObject(TAKEN[how]); expect(now.some((m) => m.keptForStart)).toBe(false); }, slow);
        };
        const HOW = Object.keys(TAKEN) as (keyof typeof TAKEN)[];
        it.each(HOW)('taken back (%s), the chat has it no more, at once and after the start, and it never goes', async (how) => {
            await over();
            expect(await host.resolvePrompt(record.id, id, how)).toEqual({ ok: true });
            await takenBack(how);
            await restart();
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            expect(await arrived()).toBe(0);
            await takenBack(how);
        }, 30_000);
        it.each(HOW)('taken back (%s), and Genie itself is started again: the same, and it never goes', async (how) => {
            await over();
            expect(await host.resolvePrompt(record.id, id, how)).toEqual({ ok: true });
            host.stopAll(); await host.settled();
            host = makeHost();
            await takenBack(how);
            expect(host.start(record, ws, { why: 'boot-restore' })).toEqual({ ok: true });
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await host.deliverOwed(record.id);
            expect(await arrived()).toBe(0);
            await takenBack(how);
        }, 30_000);
        it.each(HOW)('taken back (%s) while the disk is slow, and started again at once: written down before that start reads what waits, so it never goes', async (how) => {
            await over();
            const append = ThreadStore.prototype.appendLog;
            let late = 0;
            vi.spyOn(ThreadStore.prototype, 'appendLog').mockImplementation(async function (this: ThreadStore, key, entries) {
                if (/"status":"(discarded|withdrawn)"/.test(JSON.stringify(entries))) { late += 1; await tick(600); }
                return append.call(this, key, entries);
            });
            expect(await host.resolvePrompt(record.id, id, how)).toEqual({ ok: true });
            await restart();
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await tick(600);
            expect([await arrived(), late]).toEqual([0, 1]);
        }, 30_000);
        it('until then the chat says what is true: it waits for the start, and is not the person’s to send', async () => {
            await over();
            expect(mine()).toMatchObject([{ queued: true, keptForStart: true }]);
            expect(told.filter((w) => w === NO_TOOL_RAN)).toHaveLength(1);
        }, 30_000);
    });

    /** `slow`: its old process takes until `letItEnd`. */
    const updating = (slow = false, more: Partial<ConstructorParameters<typeof SessionHost>[0]> = {}) => {
        let letItEnd = (): void => undefined;
        const gone = new Promise<void>((ok) => { letItEnd = ok; });
        const killed = (them: readonly ProcessInfo[]) => { processes = processes.filter((p) => !them.some((one) => one.pid === p.pid)); return { killed: them.length, refused: false }; };
        host = makeHost(slow ? { processTree: { snapshot: () => [...processes], killTree: killed, read: async () => { await gone; return [...processes]; }, reap: async (them) => killed(them) } } : more);
        const store = new Store(join(root, 'data')), at = host;
        const drain: AgentShutdownDrain = new AgentShutdownDrain({
            agents: () => { const s = at.probe(record.id); return [{ id: record.id, name: record.name, running: s?.running === true, inTurn: s?.inTurn === true, ...at.drainFacts(record.id) }]; },
            notify: () => undefined, hold: () => at.holdForShutdown(), release: () => at.releaseAfterShutdown(),
            end: (id, interrupted) => back.end(id, interrupted), restart: (list) => back.restart(list),
        });
        const back = new ComesBack({
            host: at, lists: store, drain: () => drain, find: () => record, goOn: 'GO ON', say: () => undefined, log: () => undefined, changed: () => undefined,
            start: async (r) => at.start(r, ws, { why: 'called-off' }),
        });
        return { store, back, letItEnd, begins: () => { void drain.begin('upgrade', () => undefined); }, calledOff: () => { drain.release(); } };
    };

    /** An update that comes while such an agent is ended and not up again: nothing starts in it, and nothing it was sent is lost or said not to be sent. */
    describe('and an update begins', () => {
        const statuses = () => host.ledgerFor(record.id).flatMap(({ event: e }) => (e.kind === 'prompt_delivery' ? [e.status] : []));
        const all = (from: number, text: string) => runs.slice(from).flatMap((_r, i) => Array.from({ length: got(from + i, text) })).length;
        const WHEN = {
            'while it still works': async (u: ReturnType<typeof updating>, end: () => void) => { u.begins(); end(); },
            'as it ends': async (u: ReturnType<typeof updating>, end: () => void) => { end(); u.begins(); },
            'before its old process is gone': async (u: ReturnType<typeof updating>, end: () => void) => {
                end();
                await vi.waitFor(() => { expect(host.startedIds()).not.toContain(record.id); }, slow);
                u.begins(); await tick(20); u.letItEnd();
            },
        };
        const crossed = async (when: keyof typeof WHEN, noToolRan = true) => {
            const u = updating(when === 'before its old process is gone');
            await begin('ask'); await give(0, 'first');
            await WHEN[when](u, () => { ended(0, fetched('alpha'), 'alpha@synced', noToolRan); });
            await tick(100);
            expect(await host.promptWith(record.id, 'rename the folder', [])).toEqual({ ok: true });
            await tick(400);
            expect([runs.length, host.refusals.get(record.id) ?? null]).toEqual([1, null]);
            expect(statuses()).not.toContain('undelivered');
            return u;
        };
        const whens = Object.keys(WHEN) as (keyof typeof WHEN)[];

        it.each(whens)('%s, and goes on: the next Genie starts it, and gives it what it was sent, once', async (when) => {
            const u = await crossed(when);
            await u.back.written();
            host.stopAll(); await host.settled();
            expect(await u.store.readRunningAtQuit()).toContain(record.id);
            expect(await u.store.readInterruptedAtQuit()).not.toContain(record.id);
            host = makeHost();
            expect(host.start(record, ws, { why: 'boot-restore' })).toEqual({ ok: true });
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await host.deliverKept(record.id);
            await vi.waitFor(async () => { await replied(1); expect(all(1, 'rename the folder')).toBe(1); }, slow);
            expect([runs[1]!.plugins!.allowed.map((p) => p.source), all(1, 'first')]).toEqual([['alpha@synced'], 1]);
        }, 60_000);

        it.each(whens)('%s, and is called off: it is started again, once, and gets what it was sent, once', async (when) => {
            const u = await crossed(when);
            u.calledOff();
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await vi.waitFor(async () => { await replied(1); expect(all(1, 'rename the folder')).toBe(1); }, slow);
            await tick(300);
            expect([runs.length, all(1, 'first'), all(1, 'rename the folder'), host.probe(record.id)?.running, all(1, 'GO ON')]).toEqual([2, 1, 1, true, 0]);
            await u.back.written();
            expect(await u.store.readRunningAtQuit()).not.toContain(record.id);
        }, 60_000);

        it.each(whens)('%s, in the middle of its work: it is told to go on, and not given the message twice', async (when) => {
            const u = await crossed(when, false);
            await u.back.written();
            expect(await u.store.readInterruptedAtQuit()).toContain(record.id);
            u.calledOff();
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await vi.waitFor(async () => { await replied(1); expect(all(1, 'rename the folder')).toBe(1); }, slow);
            await tick(300);
            expect([runs.length, all(1, 'first'), all(1, 'GO ON')]).toEqual([2, 0, 1]);
        }, 60_000);

        it('and is called off before its old process is gone: it is started once, and told once to go on', async () => {
            const u = updating(true);
            await begin('ask'); await give(0, 'first');
            ended(0, fetched('alpha'), 'alpha@synced', false);
            await vi.waitFor(() => { expect(host.startedIds()).not.toContain(record.id); }, slow);
            u.begins(); await tick(20);
            // Written down, and so answered, once the old process is gone: what that one left unread is settled first.
            const sent = Promise.resolve(host.promptWith(record.id, 'rename the folder', []));
            u.calledOff(); await tick(100);
            expect(runs).toHaveLength(1);
            u.letItEnd();
            expect(await sent).toEqual({ ok: true });
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await vi.waitFor(async () => { await replied(1); expect(all(1, 'rename the folder')).toBe(1); }, slow);
            await tick(300);
            expect([runs.length, all(1, 'first'), all(1, 'GO ON'), all(1, SYNCED_CUT), told.filter((w) => w.includes('newer plugins'))]).toEqual([2, 0, 1, 0, []]);
        }, 60_000);

        it('and the person stops it in the wait: it does not come back', async () => {
            const u = await crossed('as it ends');
            host.stop(record.id);
            u.calledOff();
            await tick(400); await u.back.written();
            expect([runs.length, await u.store.readRunningAtQuit()]).toEqual([1, []]);
        }, 60_000);
    });

    /** Genie has ended it to start it again, and that start is not made yet. */
    describe('between its two runs', () => {
        const HELD = 'Claude Code is being updated; the agent starts once that is done.';
        const acct = { id: `account_${'1'.repeat(32)}`, provider: 'claude', label: 'Account 1', labelEdited: true, legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', method: 'subscription' };
        let wait: string | null = null;
        const HOLDS = {
            'the CLI is being replaced': () => ({ launchHeld: () => wait }),
            'a sign-in runs in its account’s folder': () => ({ activeAccount: () => ({ ...acct, home: account, configDir: account }) as unknown as AccountRecord, threadInAccount: () => 'present' as const, launchBlocked: () => wait }),
        } satisfies Record<string, () => Partial<ConstructorParameters<typeof SessionHost>[0]>>;
        const holds = Object.keys(HOLDS) as (keyof typeof HOLDS)[];
        const chat = () => JSON.stringify(host.ledgerFor(record.id));
        const status = () => host.ledgerFor(record.id).flatMap(({ event: e }) => (e.kind === 'prompt_delivery' ? [e.status] : [])).at(-1);
        const after = (text: string) => runs.slice(1).reduce((n, _r, i) => n + got(1 + i, text), 0);
        beforeEach(() => { wait = null; });

        /** Its session ended over a plugin while a start has to wait. */
        const heldBack = async (hold: keyof typeof HOLDS, noToolRan: boolean) => {
            host = makeHost(HOLDS[hold]());
            await begin('ask'); await give(0, 'first');
            wait = HELD;
            ended(0, fetched('alpha'), 'alpha@synced', noToolRan);
            await vi.waitFor(() => { expect(host.refusals.get(record.id)).toBe(HELD); }, slow);
            await vi.waitFor(() => { expect(chat()).toContain(startsLater(HELD)); }, slow);
            await tick(200);
            expect(runs).toHaveLength(1);
        };
        const free = () => { wait = null; host.launchUnblocked(); };

        it.each(holds.flatMap((hold) => [[hold, 'no tool had run', true], [hold, 'in the middle of its work', false]] as const))('%s, %s: it says so, and starts by itself once that is over, and is told what it is owed once', async (hold, _when, noToolRan) => {
            await heldBack(hold, noToolRan);
            free();
            await vi.waitFor(() => { expect(after(noToolRan ? 'first' : SYNCED_CUT)).toBe(1); }, slow);
            await replied(1); await tick(300);
            free(); await tick(100);
            expect([runs.length, runs[1]!.resumed, after('first'), after(SYNCED_CUT), host.refusals.get(record.id) ?? null, told.filter((w) => w.includes('newer plugins')).length]).toEqual([2, THREAD, noToolRan ? 1 : 0, noToolRan ? 0 : 1, null, 1]);
        }, 60_000);

        it('the person stops it while its start waits: it does not start, and its message is kept as not delivered', async () => {
            await heldBack('the CLI is being replaced', true);
            expect(host.stop(record.id)).toBe(true);
            free(); await tick(400);
            // Its rows are read from the disk again, and asking for them only begins that.
            await vi.waitFor(() => { expect(status()).toBe('undelivered'); }, slow);
            expect([runs.length, status(), host.refusals.get(record.id) ?? null]).toEqual([1, 'undelivered', null]);
        }, 60_000);

        it.each([['goes on', false], ['is called off', true]] as const)('an update begins while its start waits, and %s: it comes back after it, once', async (_how, off) => {
            wait = null;
            const u = updating(false, HOLDS['the CLI is being replaced']());
            await begin('ask'); await give(0, 'first');
            wait = HELD;
            ended(0, fetched('alpha'), 'alpha@synced', false);
            await vi.waitFor(() => { expect(host.refusals.get(record.id)).toBe(HELD); }, slow);
            await tick(200);
            u.begins(); await tick(100); await u.back.written();
            expect([runs.length, host.refusals.get(record.id) ?? null]).toEqual([1, null]);
            expect(await u.store.readInterruptedAtQuit()).toContain(record.id);
            if (!off) return;
            wait = null; u.calledOff();
            await vi.waitFor(() => { expect(after('GO ON')).toBe(1); }, slow);
            await replied(1); await tick(300);
            expect([runs.length, after('GO ON'), after(SYNCED_CUT), after('first')]).toEqual([2, 1, 0, 0]);
        }, 60_000);

        /** Its old process is still there. */
        const stillEnding = async (noToolRan = true) => {
            const u = updating(true);
            await begin('ask'); await give(0, 'first');
            ended(0, fetched('alpha'), 'alpha@synced', noToolRan);
            await vi.waitFor(() => { expect(host.startedIds()).not.toContain(record.id); }, slow);
            await tick(20);
            return u;
        };
        it('the person stops it before its old process is gone: no second start, and its message is kept as not delivered until their own Start', async () => {
            const u = await stillEnding();
            expect(host.stop(record.id)).toBe(true);
            u.letItEnd(); await tick(400);
            await vi.waitFor(() => { expect(status()).toBe('undelivered'); }, slow);
            expect([runs.length, status()]).toEqual([1, 'undelivered']);
            expect(host.start(record, ws)).toEqual({ ok: true });
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await host.deliverOwed(record.id);
            await vi.waitFor(() => { expect(after('first')).toBe(1); }, slow);
        }, 60_000);

        it('the same in the middle of its work: their own Start tells it once that its turn was cut', async () => {
            const u = await stillEnding(false);
            expect(host.stop(record.id)).toBe(true);
            u.letItEnd(); await tick(400);
            expect(runs).toHaveLength(1);
            expect(host.start(record, ws)).toEqual({ ok: true });
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await host.deliverOwed(record.id);
            await vi.waitFor(() => { expect(after(SYNCED_CUT)).toBe(1); }, slow);
            await replied(1); await tick(200);
            expect([runs.length, after(SYNCED_CUT), after('first')]).toEqual([2, 1, 0]);
        }, 60_000);

        // STOP, THEN START, BEFORE THE OLD PROCESS IS GONE (Tynn #1542): the restart that is on its way starts it after all.
        const stopThenStart = async () => {
            expect(host.stop(record.id)).toBe(true);
            await tick(50);
            expect(host.start(record, ws, { why: 'start' })).toEqual({ ok: true });
            void host.deliverOwed(record.id);
        };
        it('the person presses Stop and then Start before its old process is gone: it is started once, and gets its message once', async () => {
            const u = await stillEnding();
            await stopThenStart();
            u.letItEnd();
            await vi.waitFor(() => { expect(after('first')).toBe(1); }, slow);
            await replied(1); await tick(300);
            expect([runs.length, runs[1]!.resumed, after('first'), after(SYNCED_CUT)]).toEqual([2, THREAD, 1, 0]);
        }, 60_000);

        it('the same in the middle of its work: it is started once, and told once that its turn was cut', async () => {
            const u = await stillEnding(false);
            await stopThenStart();
            u.letItEnd();
            await vi.waitFor(() => { expect(after(SYNCED_CUT)).toBe(1); }, slow);
            await replied(1); await tick(300);
            expect([runs.length, after(SYNCED_CUT), after('first')]).toEqual([2, 1, 0]);
        }, 60_000);

        /** In this order, and how often each: what its new run was given. */
        const given = () => { const all = JSON.stringify(runs.slice(1).flatMap((r) => r.prompts)); return [...all.matchAll(new RegExp(`first|second|${SYNCED_CUT.slice(0, 60)}`, 'g'))].map(([w]) => (w.startsWith('Genie') ? 'its turn was cut' : w)); };
        it.each([['nobody pressed anything', false], ['the person presses Stop and then Start before its old process is gone', true]] as const)('in the middle of its work, with a second message it had not read, %s: that message goes to it again, and then it is told that its turn was cut, each once', async (_what, pressed) => {
            const u = updating(true);
            await begin('ask'); await give(0, 'first'); written('first'); await give(0, 'second');
            ended(0, fetched('alpha'), 'alpha@synced', false);
            await vi.waitFor(() => { expect(host.startedIds()).not.toContain(record.id); }, slow);
            await tick(20);
            if (pressed) await stopThenStart();
            u.letItEnd();
            await vi.waitFor(() => { expect(given()).toContain('its turn was cut'); }, slow);
            await replied(1); await tick(500);
            expect([runs.length, given()]).toEqual([2, ['second', 'its turn was cut']]);
        }, 60_000);

        it('the message that opened its turn had not been read, and the person presses Stop and then Start: that message goes to it again, once, and nothing is said of a cut', async () => {
            const u = updating(true);
            await begin('ask'); await give(0, 'first'); written('first'); await replied(0); await give(0, 'second');
            ended(0, fetched('alpha'), 'alpha@synced', false);
            await vi.waitFor(() => { expect(host.startedIds()).not.toContain(record.id); }, slow);
            await tick(20);
            await stopThenStart();
            u.letItEnd();
            await vi.waitFor(() => { expect(given()).toContain('second'); }, slow);
            await replied(1); await tick(500);
            expect([runs.length, given()]).toEqual([2, ['second']]);
        }, 60_000);

        it.each([['goes on', false], ['is called off', true]] as const)('the same, and an update begins after that Start that %s: it comes back after it, once, and is told once that its turn was cut', async (_how, off) => {
            const u = await stillEnding(false);
            await stopThenStart();
            u.begins(); u.letItEnd(); await host.ended(record.id);
            await tick(300); await u.back.written();
            expect([runs.length, await u.store.readRunningAtQuit()]).toEqual([1, [record.id]]);
            // Its rows are read from the disk again, and asking for them only begins that.
            chat(); await tick(300);
            expect([...told, chat()].filter((w) => w.includes('so Genie started this agent again')), 'nothing says that it was started again while it waits for the update').toEqual([]);
            if (off) u.calledOff();
            else {
                host.stopAll(); await host.settled();
                host = makeHost();
                expect(host.start(record, ws, { why: 'boot-restore' })).toEqual({ ok: true });
                await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
                await host.deliverKept(record.id);
            }
            await vi.waitFor(() => { expect(after(SYNCED_CUT)).toBe(1); }, slow);
            await replied(1); await tick(300);
            expect([runs.length, after(SYNCED_CUT), after('GO ON'), after('first')]).toEqual([2, 1, 0, 0]);
        }, 60_000);

        it('the person presses Stop, Start and Stop again: it stays stopped', async () => {
            const u = await stillEnding(false);
            await stopThenStart();
            expect(host.stop(record.id)).toBe(true);
            u.letItEnd(); await tick(500);
            expect([runs.length, host.startedIds()]).toEqual([1, []]);
        }, 60_000);

        it('the person stops it before its old process is gone: nothing says that it did not start', async () => {
            const u = await stillEnding();
            expect(host.stop(record.id)).toBe(true);
            u.letItEnd(); await tick(500);
            expect([runs.length, host.refusals.get(record.id) ?? null, chat().includes('was stopped before it started')]).toEqual([1, null, false]);
        }, 60_000);

        it.each([['goes on', false], ['is called off', true]] as const)('the same, and an update begins before its old process is gone that %s: it stays stopped', async (_how, off) => {
            const u = await stillEnding(false);
            expect(host.stop(record.id)).toBe(true);
            u.begins(); u.letItEnd(); await host.ended(record.id);
            if (off) u.calledOff();
            await tick(400); await u.back.written();
            expect([runs.length, await u.store.readRunningAtQuit(), host.startedIds()]).toEqual([1, [], []]);
        }, 60_000);

        it.each([['before it had begun', true], ['in the middle of its work', false]] as const)('%s, the person presses Stop, Start and then Restart: it is started once, and told once', async (_when, noToolRan) => {
            const u = await stillEnding(noToolRan);
            await stopThenStart();
            host.stop(record.id, { again: true }); const again = host.againTry(record.id), gone = host.ended(record.id);
            u.letItEnd(); await gone;
            expect(again.wanted()).toBe(true);
            expect(host.start(record, ws, { why: 'restart' })).toEqual({ ok: true });
            await host.deliverOwed(record.id); again.over();
            await vi.waitFor(() => { expect(after(noToolRan ? 'first' : SYNCED_CUT)).toBe(1); }, slow);
            await replied(1); await tick(500);
            expect([runs.length, after('first'), after(SYNCED_CUT)]).toEqual([2, noToolRan ? 1 : 0, noToolRan ? 0 : 1]);
        }, 60_000);

        it('in the middle of its work, Stop and then Start, and Genie ends: that its turn was cut is kept already, and not said once more', async () => {
            const u = await stillEnding(false);
            expect(host.probeAtStop(record.id)?.inTurn).toBe(true);
            await stopThenStart();
            expect(host.probeAtStop(record.id)?.inTurn).toBe(false);
            u.letItEnd();
            await vi.waitFor(() => { expect(after(SYNCED_CUT)).toBe(1); }, slow);
        }, 60_000);

        it('the same where that could not be written down, and an update begins that is called off: it is told all the same, once', async () => {
            const u = await stillEnding(false);
            const thread = Object.getPrototypeOf(openAgentThread({} as never, record.id)) as { record(rows: unknown): Promise<unknown> }, real = thread.record;
            let failed = 0;
            const spy = vi.spyOn(thread, 'record').mockImplementation(function (this: unknown, rows: unknown) {
                if (failed === 0 && JSON.stringify(rows).includes(JSON.stringify(SYNCED_CUT))) { failed += 1; return Promise.reject(new Error('disk full')); }
                return real.call(this, rows);
            });
            try {
                await stopThenStart();
                u.begins(); u.letItEnd(); await host.ended(record.id);
                await vi.waitFor(() => { expect(failed).toBe(1); }, slow);
                await tick(300);
                expect(runs).toHaveLength(1);
                u.calledOff();
                await vi.waitFor(() => { expect(after(SYNCED_CUT) + after('GO ON')).toBe(1); }, slow);
                await replied(1); await tick(300);
                expect([runs.length, after(SYNCED_CUT) + after('GO ON')]).toEqual([2, 1]);
            } finally { spy.mockRestore(); }
        }, 60_000);

        it.each(holds)('%s, its start waits for that, and Genie ends: nothing is started behind it', async (hold) => {
            await heldBack(hold, true);
            host.stopAll();
            free(); await tick(400);
            expect([runs.length, host.startedIds()]).toEqual([1, []]);
        }, 60_000);

        it('the same, and Genie itself is started again before their own Start: it is still told, once', async () => {
            const u = await stillEnding(false);
            expect(host.stop(record.id)).toBe(true);
            u.letItEnd();
            await vi.waitFor(() => { expect(chat()).toContain(SYNCED_CUT); }, slow);
            host.stopAll(); await host.settled();
            expect(runs).toHaveLength(1);
            host = makeHost();
            expect(host.start(record, ws)).toEqual({ ok: true });
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await host.deliverOwed(record.id);
            await vi.waitFor(() => { expect(after(SYNCED_CUT)).toBe(1); }, slow);
            await replied(1); await tick(200);
            expect([runs.length, after(SYNCED_CUT), after('first')]).toEqual([2, 1, 0]);
        }, 60_000);

        it.each([['is refused', false], ['is refused, and Genie itself is started again before their own Start', true]] as const)('its new start %s: their own Start tells it once that its turn was cut', async (_how, anew) => {
            let held: string | null = null;
            host = makeHost({ heldElsewhere: () => held });
            await begin('ask'); await give(0, 'first');
            held = 'It is held elsewhere.';
            ended(0, fetched('alpha'), 'alpha@synced', false);
            await vi.waitFor(() => { expect([host.refusals.get(record.id), host.startedIds()]).toEqual([held, []]); }, slow);
            await tick(300);
            held = null;
            if (anew) { host.stopAll(); await host.settled(); host = makeHost(); }
            expect([runs.length, host.start(record, ws)]).toEqual([1, { ok: true }]);
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await host.deliverOwed(record.id);
            await vi.waitFor(() => { expect(after(SYNCED_CUT)).toBe(1); }, slow);
            await replied(1); await tick(200);
            expect([runs.length, after(SYNCED_CUT), after('first')]).toEqual([2, 1, 0]);
        }, 60_000);

        it('its old process does not end: the same', async () => {
            host = makeHost({ stopGraceMs: 0, processTree: { snapshot: () => [...processes], killTree: () => ({ killed: 0, refused: false }) } });
            await begin('ask'); await give(0, 'first');
            ended(0, fetched('alpha'), 'alpha@synced', false);
            await vi.waitFor(() => { expect(host.refusals.get(record.id)).toBeDefined(); expect(host.startedIds()).toEqual([]); }, { timeout: 30_000 });
            await tick(300);
            expect(runs).toHaveLength(1);
            processes = processes.slice(0, 1);
            expect(host.start(record, ws)).toEqual({ ok: true });
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await host.deliverOwed(record.id);
            await vi.waitFor(() => { expect(after(SYNCED_CUT)).toBe(1); }, slow);
            await replied(1); await tick(200);
            expect([runs.length, after(SYNCED_CUT), after('first')]).toEqual([2, 1, 0]);
        }, 60_000);

        it('the same with a message it had not read: that goes to it again, and nothing is said of a cut', async () => {
            const u = updating(true);
            await begin('ask'); await give(0, 'first'); written('first'); await replied(0); await give(0, 'second');
            ended(0, fetched('alpha'), 'alpha@synced', false);
            await vi.waitFor(() => { expect(host.startedIds()).not.toContain(record.id); }, slow);
            expect(host.stop(record.id)).toBe(true);
            u.letItEnd(); await tick(400);
            expect(runs).toHaveLength(1);
            expect(host.start(record, ws)).toEqual({ ok: true });
            await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
            await host.deliverOwed(record.id);
            await vi.waitFor(() => { expect(after('second')).toBe(1); }, slow);
            await replied(1); await tick(200);
            expect([runs.length, after('second'), after('first'), after(SYNCED_CUT)]).toEqual([2, 1, 0, 0]);
        }, 60_000);

        it('the person presses Restart before its old process is gone: it is started once, and gets its message once', async () => {
            const u = await stillEnding();
            // What Restart does (agent-ops-host.ts `restartAgent`).
            host.stop(record.id, { again: true }); const over = host.againTry(record.id), gone = host.ended(record.id);
            u.letItEnd(); await gone;
            expect(host.start(record, ws, { why: 'restart' })).toEqual({ ok: true });
            await host.deliverOwed(record.id); over.over();
            await vi.waitFor(() => { expect(after('first')).toBe(1); }, slow);
            await replied(1); await tick(300);
            expect([runs.length, after('first')]).toEqual([2, 1]);
        }, 60_000);

        it.each([['goes on', false], ['is called off', true]] as const)('the same in the middle of its work, and an update begins that %s: it comes back after it, once, and is told once that its turn was cut', async (_how, off) => {
            const u = await stillEnding(false);
            host.stop(record.id, { again: true }); const over = host.againTry(record.id), gone = host.ended(record.id);
            u.begins(); u.letItEnd(); await gone;
            expect(host.start(record, ws, { why: 'restart' })).toEqual({ ok: true });
            await host.deliverOwed(record.id); over.over();
            await tick(200); await u.back.written();
            expect([runs.length, await u.store.readRunningAtQuit(), await u.store.readInterruptedAtQuit()]).toEqual([1, [record.id], []]);
            if (off) u.calledOff();
            else {
                host.stopAll(); await host.settled();
                host = makeHost();
                expect(host.start(record, ws, { why: 'boot-restore' })).toEqual({ ok: true });
                await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
                await host.deliverKept(record.id);
            }
            await vi.waitFor(() => { expect(after(SYNCED_CUT)).toBe(1); }, slow);
            await replied(1); await tick(300);
            expect([runs.length, after(SYNCED_CUT), after('GO ON'), after('first')]).toEqual([2, 1, 0, 0]);
        }, 60_000);

        it('Genie ends before its old process is gone: nothing is started behind it', async () => {
            const u = await stillEnding();
            host.stopAll();
            u.letItEnd(); await tick(400);
            expect(runs).toHaveLength(1);
        }, 60_000);
    });

    it('one left out so is there again at the next start after an answer; another one of the account’s stays', async () => {
        const beta = fetched('beta');
        await begin('edits'); await give(0, 'first');
        ended(0, fetched('alpha'), 'alpha@synced');
        await vi.waitFor(() => { expect(got(1, 'first')).toBe(1); }, slow);
        ended(1, fetched('alpha~g2'), 'alpha@synced');
        await vi.waitFor(() => { expect(got(2, 'first')).toBe(1); }, slow);
        expect(runs[2]!.plugins).toMatchObject({ allowed: [{ path: beta, source: 'beta@synced' }], disabled: ['alpha@synced'] });
        await replied(2);
        host.stop(record.id); await host.ended(record.id);
        expect(host.start(record, ws)).toEqual({ ok: true });
        await vi.waitFor(() => { expect(runs).toHaveLength(4); }, slow);
        await tick(50);
        expect(runs[3]!.plugins!.disabled).toEqual([]);
        expect(runs[3]!.plugins!.allowed).toHaveLength(3);
    }, 60_000);

    describe('after a switch to it from another account', () => {
        const acct = (n: string, configDir: string) => ({ id: `account_${n.repeat(32)}`, provider: 'claude', label: `Account ${n}`, labelEdited: true, home: configDir, legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir, method: 'subscription' }) as unknown as AccountRecord;
        it.each([
            ['ask', 'nothing', null], ['edits', 'nothing', null], ['all', 'an empty settings file', ''], ['all', 'a broken settings file', '{'],
        ] as const)('under “%s”, with %s above its workspace: it comes up there and goes on, also when a newer copy comes as it starts', async (setting, _above, text) => {
            const before = join(own.home, 'other'), above = join(root, '.claude', 'settings.json'); mkdirSync(before, { recursive: true });
            if (text !== null) { mkdirSync(join(above, '..'), { recursive: true }); writeFileSync(above, text); }
            const one = fetched('engineering');
            const from = acct('1', before), to = acct('2', account); let active = from;
            host = makeHost({ activeAccount: () => active, threadInAccount: () => 'present', chatHomes: () => [before, account] });
            await begin(setting);
            const free = setting === 'all' && text === '';
            if (free) expect(runs[0]).toMatchObject({ unasked: true, plugins: undefined });
            else expect(runs[0]!.plugins).toMatchObject({ allowed: [] });
            active = to; host.accountChanged('claude'); host.accountSwitched('claude', { account: to, headroom: null });
            host.prompt(record.id, 'after the switch', 'you');
            await vi.waitFor(() => { expect(got(1, 'after the switch')).toBe(1); }, slow);
            expect([runs[1]!.resumed, got(0, 'after the switch')]).toEqual([THREAD, 0]);
            if (free) { expect(runs[1]).toMatchObject({ unasked: true, plugins: undefined }); return; }
            expect(runs[1]!.plugins).toMatchObject({ allowed: [{ path: one, source: 'engineering@synced' }], disabled: [] });
            ended(1, fetched('engineering~g2'), 'engineering@synced');
            await vi.waitFor(() => { expect(got(2, 'after the switch')).toBe(1); }, slow);
            ended(2, fetched('engineering~g3'), 'engineering@synced');
            await vi.waitFor(() => { expect(got(3, 'after the switch')).toBe(1); }, slow);
            expect(runs[3]!.plugins).toMatchObject({ allowed: [], disabled: ['engineering@synced'] });
            await tick(100);
            expect([runs.length, card() ?? null]).toEqual([4, null]);
        }, 60_000);
    });

    describe('under “all tools”, where the settings do not allow a session without questions, or cannot be read', () => {
        const above = () => join(root, '.claude', 'settings.json');
        const put = (path: string, text: string) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text); };
        it('a broken file of the project’s: it works with them, the chat names the file, and the log says why', async () => {
            put(above(), '{'); const one = fetched('alpha');
            await begin('all'); await give(0, 'first');
            expect(runs[0]).toMatchObject({ unasked: false, plugins: { allowed: [{ path: one, source: 'alpha@synced' }], disabled: [] } });
            expect(told).toEqual([expect.stringContaining(above())]);
            expect(logged).toEqual([`could not read ${above()}`]);
        });
        it('the person’s own settings broken: the same', async () => {
            put(join(account, 'settings.json'), '{'); const one = fetched('alpha');
            await begin('all'); await give(0, 'first');
            expect(runs[0]).toMatchObject({ unasked: false, plugins: { allowed: [{ path: one, source: 'alpha@synced' }] } });
            expect(told).toEqual([expect.stringContaining(join(account, 'settings.json'))]);
        });
        it('one that says so: only the log', async () => {
            put(above(), JSON.stringify({ permissions: { disableBypassPermissionsMode: 'disable' } }));
            await begin('all');
            expect([runs[0]!.unasked, told, logged]).toEqual([false, [], [`switched off in ${above()}`]]);
        });
        it('an administrator’s: only the log', async () => {
            host = makeHost({ administratorsPolicy: async () => ({ override: null, shell: null, bypass: '/managed.json' }) });
            await begin('all');
            expect([runs[0]!.unasked, told, logged]).toEqual([false, [], ['switched off in /managed.json, or that could not be read']]);
        });
        it('an empty one, or none: it asks nothing, and nothing is said; nor is it where the setting asks', async () => {
            put(above(), ''); await begin('all');
            expect([runs[0]!.unasked, told, logged]).toEqual([true, [], []]);
            host.stopAll(); await host.settled(); runs = [];
            await begin('ask');
            expect([runs[0]!.unasked, told, logged]).toEqual([false, [], []]);
        });
    });

    /** Claude Code had written the message in the conversation when it was ended. */
    const written = (text: string) => {
        const at = join(account, 'projects', 'work'); mkdirSync(at, { recursive: true });
        appendFileSync(join(at, `${THREAD}.jsonl`), `${JSON.stringify({ type: 'user', promptSource: 'sdk', isSidechain: false, sessionId: THREAD, timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'text', text }] } })}\n`);
    };
    it('a message that is in the conversation already is not given to it twice: it is told to answer it', async () => {
        fetched('alpha');
        await begin('ask'); await give(0, 'first'); written('first'); await replied(0); await give(0, 'second'); written('second');
        ended(0, fetched('alpha~g2'), 'alpha@synced');
        await vi.waitFor(() => { expect(got(1, ANSWER_NOW)).toBe(1); }, slow);
        await tick(100);
        expect([runs.length, runs[1]!.prompts.length, got(1, 'second')]).toEqual([2, 1, 0]);
        // The same where the person starts it, and the start after that has nothing to answer.
        await replied(1); await give(1, 'third'); written('third');
        ended(1, join(ws, 'kit'), 'kit@shop');
        await vi.waitFor(() => { expect(card()).toBeTruthy(); }, slow);
        for (const answers of [1, 0]) {
            const i = runs.length;
            host.stop(record.id); await host.ended(record.id);
            expect(host.start(record, ws)).toEqual({ ok: true });
            await vi.waitFor(() => { expect(runs).toHaveLength(i + 1); }, slow);
            await host.deliverOwed(record.id);
            await tick(100);
            expect([got(i, ANSWER_NOW), got(i, 'third')]).toEqual([answers, 0]);
            if (answers === 1) await replied(i);
        }
    }, 60_000);
    it('the same words said before do not count for it: it is sent', async () => {
        fetched('alpha');
        await begin('ask'); await give(0, 'go on'); written('go on'); await replied(0); await tick(5);
        host.prompt(record.id, 'go on', 'you'); await vi.waitFor(() => { expect(got(0, 'go on')).toBe(2); }, slow);
        ended(0, fetched('alpha~g2'), 'alpha@synced');
        await vi.waitFor(() => { expect(got(1, 'go on')).toBe(1); }, slow);
        await tick(100);
        expect(got(1, ANSWER_NOW)).toBe(0);
    }, 30_000);

    it('a set that was still being fetched at the start is the same', async () => {
        await begin('edits'); await give(0, 'first');
        ended(0, fetched('alpha'), 'alpha@synced');
        await vi.waitFor(() => { expect(got(1, 'first')).toBe(1); }, slow);
        expect(runs[1]!.plugins!.disabled).toEqual([]);
    }, 30_000);

    it.each([
        ['one of the project’s with such a name', () => fetched('alpha', 'alpha', join(ws, '.claude', 'plugins', 'synced', ID)), 'alpha@synced', true],
        ['one that only lies there by a link', () => { const at = join(ws, 'kit'); mkdirSync(at); mkdirSync(join(synced, ID), { recursive: true }); symlinkSync(at, join(synced, ID, 'alpha'), 'junction'); return join(synced, ID, 'alpha'); }, 'alpha@synced', true],
        ['one from elsewhere that lies there', () => fetched('alpha'), 'alpha@shop', true],
    ] as const)('%s does not start it again: the card says where it comes from, and has a button', async (_which, put, source, noToolRan) => {
        await begin('ask'); await give(0, 'first');
        const at = put(); ended(0, at, source, noToolRan);
        await vi.waitFor(() => { expect(card()?.reason).toContain('“alpha”'); }, slow);
        await tick(300);
        expect(runs).toHaveLength(1);
        const { reason, start } = card()!;
        expect([start?.words, startFixOf(start!)]).toEqual([reason, { fix: 'retry', label: source === 'alpha@shop' ? 'Start without this plugin' : 'Try again', busy: 'Starting…' }]);
        if (source === 'alpha@shop') expect(startUnexplained(null, start!)).toBe(false); // Nothing for a check of the CLI to find.
        expect(reason).toContain(source === 'alpha@shop' ? 'the marketplace “shop”' : 'a claude.ai account');
    });

    describe('where a tool may have run for the message', () => {
        const goesOn = async (text: string) => {
            ended(0, fetched('alpha'), 'alpha@synced', false);
            await vi.waitFor(() => { expect(got(1, text)).toBe(1); }, slow);
            await tick(300);
            expect([runs.length, card() ?? null, told.includes(TOOL_MAY_HAVE_RUN), runs[1]!.resumed]).toEqual([2, null, false, THREAD]);
        };
        it('the agent had begun on it: started again, told that its turn was cut, and not given the message twice', async () => {
            await begin('ask'); await give(0, 'first');
            runs[0]!.events.onUpdate!({ sessionUpdate: 'tool_call', toolCallId: 't1', name: 'Bash', title: 'Bash', kind: 'execute', status: 'in_progress', rawInput: { command: 'ls' } } as never);
            await goesOn(SYNCED_CUT);
            expect(got(1, 'first')).toBe(0);
        }, 30_000);
        it('it is in the conversation: the same', async () => {
            await begin('ask'); await give(0, 'first'); written('first');
            await goesOn(SYNCED_CUT);
            expect(got(1, 'first')).toBe(0);
        }, 30_000);
        it('it is not in the conversation: it is given to it', async () => {
            await begin('ask'); await give(0, 'first'); written('first'); await replied(0); await give(0, 'second');
            await goesOn('second');
            expect(got(1, 'first')).toBe(0);
        }, 30_000);
    });

    it('the next start leaves out the one that ended it, unless it is let in by then', async () => {
        await begin('ask'); await give(0, 'first');
        ended(0, join(ws, 'kit'), 'kit@shop');
        await vi.waitFor(() => { expect(card()).toBeTruthy(); }, slow);
        host.stop(record.id); await host.ended(record.id);
        expect(host.start(record, ws)).toEqual({ ok: true });
        await vi.waitFor(() => { expect(runs).toHaveLength(2); }, slow);
        await vi.waitFor(() => { expect(told.filter((w) => w.startsWith('Left out of this session') && w.includes('“kit@shop”'))).toHaveLength(1); });
        expect(runs[1]!.plugins!.disabled).toEqual(['kit@shop']);
        await host.deliverOwed(record.id);
        await vi.waitFor(() => { expect(got(1, 'first')).toBe(1); }, slow);
        // Another agent has nothing to do with it.
        host.stopAll(); await host.settled(); runs = [];
        await begin('ask');
        expect(runs[0]!.plugins!.disabled).toEqual([]);
    }, 30_000);
});
