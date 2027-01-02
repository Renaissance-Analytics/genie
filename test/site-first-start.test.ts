import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { firstStartWords, readEnvelopeSites, siteRunFingerprint, type ServableSite } from '../src/core/envelope-sites.js';
import { RecordStays } from '../src/main/trust-record.js';
import { EnvelopeSites, type EnvelopeSitesPorts, type WorkspaceRef } from '../src/main/envelope-sites-host.js';
import { ProcessSupervisor } from '../src/main/process-supervisor.js';
import { SiteManager } from '../src/main/site-manager.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import { withProjectJson } from './helpers/project-json.js';

/**
 * A SITE RUNS ON THIS MACHINE ONCE THE PERSON HAS STARTED IT HERE. A site first seen in a project.json is listed and stays
 * down until the person starts it once; its row names exactly what the start runs. After that it follows the usual launch
 * rule, until what it runs changes. Workspaces already registered when this rule arrives carry over once, so nobody's own
 * sites stop at the upgrade. Invented names throughout; every "nothing ran" has a control where something did.
 */

const W = (name: string) => join('/ws', name);
const PROJECT = (name: string) => join(W(name), 'project.json');

const siteEntry = (name: string, command: string[], over: Record<string, unknown> = {}) => ({ repo: '', runMode: 'host', kind: 'http', enabled: true, name, genName: `${name}.gen`, command, ...over });
const manifestOf = (sites: Record<string, unknown>) => JSON.stringify({ name: 'Acme', sites });

/** What survives a launch: the files, and the record on this machine. Each `launch()` is a new Genie over them. */
function machine(files: Record<string, string>, over: { record?: unknown; recordUnreadable?: boolean; missing?: string[] } = {}) {
    const fs = new Map(Object.entries(files));
    const state = { record: over.record ?? null, saves: 0, stops: [] as string[], missing: new Set(over.missing ?? []), saveFails: false, stays: false, damaged: false, againMs: 5, saveGate: null as Promise<void> | null };
    const launch = () => {
        const opened: string[] = [];
        const logs: string[] = [];
        const pty: PtyPort = {
            open: (o) => { opened.push(o.command ?? ''); return { id: `t${opened.length}`, pid: 1, shell: 'sh', scrollback: '' }; },
            write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {},
        };
        let port = 4100;
        const sites = new SiteManager({ supervisor: new ProcessSupervisor(pty, { now: () => 0, schedule: () => () => {} }), allocatePort: () => ++port, caddyBin: '/opt/caddy', configDir: '/cfg', writeConfig: () => {}, phpWorkers: 1 });
        const ports: EnvelopeSitesPorts = {
            fs: withProjectJson({
                readText: async (p) => fs.get(p) ?? null,
                writeTextAtomic: async (p, text) => { fs.set(p, text); },
                exists: async (p: string) => !state.missing.has(p),
            }),
            runState: { load: async () => state.stops, save: async (s) => { state.stops = [...s]; } },
            trust: {
                againMs: state.againMs,
                load: async () => { if (state.stays) throw new RecordStays('held by another program'); if (state.damaged) { state.damaged = false; throw new Error('not valid JSON; it is set aside'); } if (over.recordUnreadable && state.saves === 0) throw new Error('not valid JSON'); return state.record === null ? null : JSON.parse(JSON.stringify(state.record)); },
                save: async (book) => { if (state.saveGate) await state.saveGate; if (state.saveFails) throw new Error('EROFS: read-only file system'); state.record = JSON.parse(JSON.stringify(book)); state.saves += 1; },
            },
            envFor: () => ({}),
            log: (l) => logs.push(l),
        };
        const ran = (needle: string) => opened.some((c) => c.includes(needle));
        const envelope = new EnvelopeSites(sites, ports), back = { times: 0 };
        envelope.onTrustBack(() => { back.times += 1; });
        return { sites, envelope, opened, logs, ran, back };
    };
    return { fs, state, launch };
}

const acme: WorkspaceRef = { id: 'ws_acme', path: W('acme') };
const noWorkspaces: readonly WorkspaceRef[] = [];
const webFiles = (command = ['serve-it', '--port=9000']) => ({ [PROJECT('acme')]: manifestOf({ k1: siteEntry('web', command) }) });

/** A machine past its upgrade: the record exists and carried nothing over. */
const settled = async (files: Record<string, string>) => {
    const m = machine(files);
    await m.launch().envelope.sync(noWorkspaces);
    return m;
};

describe('a workspace yes, while it is being saved', () => {
    it('reads as not yet to anyone asking, so a read in that moment cannot keep a yes the save then refuses', async () => {
        const m = await settled(webFiles());
        const g = m.launch();
        await g.envelope.sync([acme]);
        let finish: () => void = () => {};
        m.state.saveGate = new Promise((r) => { finish = r; });
        m.state.saveFails = true;
        const saving = g.envelope.recordWorkspace(acme.id, 'the-hash');
        await Promise.resolve();
        expect(g.envelope.trustRecord().workspaces[acme.id]).toBeUndefined();
        finish();
        await expect(saving).rejects.toThrow(/EROFS/);
        expect(g.envelope.trustRecord().workspaces[acme.id]).toBeUndefined();
    });

    it('CONTROL: saved, it reads as said, and a save made meanwhile did not lose it', async () => {
        const m = await settled(webFiles());
        const g = m.launch();
        await g.envelope.sync([acme]);
        let finish: () => void = () => {};
        m.state.saveGate = new Promise((r) => { finish = r; });
        const saving = g.envelope.recordWorkspace(acme.id, 'the-hash');
        await Promise.resolve();
        expect(g.envelope.trustRecord().workspaces[acme.id]).toBeUndefined();
        finish();
        await saving;
        expect(g.envelope.trustRecord().workspaces[acme.id]).toBe('the-hash');
        expect((m.state.record as { workspaces: Record<string, string> }).workspaces[acme.id]).toBe('the-hash');
    });
});

describe('a site first seen on this machine', () => {
    it('is listed, runs nothing, and its row says exactly what Start would run', async () => {
        const m = await settled(webFiles());
        const g = m.launch();
        await g.envelope.sync([acme]);
        expect(g.opened).toEqual([]);
        const [site] = g.sites.list();
        expect(site?.host).toBe('web.gen');
        expect(site?.state).toBe('stopped');
        expect(site?.firstStart?.runs).toContain('serve-it --port={port}');
        expect(site?.firstStart?.changed).toBe(false);
    });

    it('a workspace added while Genie is up waits the same way', async () => {
        const m = await settled(webFiles());
        const g = m.launch();
        await g.envelope.sync(noWorkspaces);
        await g.envelope.sync([acme]);
        expect(g.opened).toEqual([]);
        expect(g.sites.list()[0]?.firstStart).toBeDefined();
    });

    it('nothing but the person can start it: an agent\'s start and restart are refused, and name the way forward', async () => {
        const m = await settled(webFiles());
        const g = m.launch();
        await g.envelope.sync([acme]);
        const id = g.sites.list()[0]!.id;
        await expect(g.envelope.start(id)).rejects.toThrow(/person/);
        await expect(g.envelope.restart(id)).rejects.toThrow(/person/);
        expect(() => g.sites.start(id)).toThrow(/person/);
        expect(() => g.sites.restart(id)).toThrow(/person/);
        expect(g.opened).toEqual([]);
        // The control: the same site, the person's Start.
        await g.envelope.start(id, { person: true });
        expect(g.ran('serve-it')).toBe(true);
    });

    it('an agent cannot edit its way past the wait; the person can edit it and it still waits, naming the new command', async () => {
        const m = await settled(webFiles());
        const g = m.launch();
        await g.envelope.sync([acme]);
        const site = g.sites.list()[0]!;
        const input = { name: 'web', workspaceId: 'ws_acme', repoPath: W('acme'), serve: { mode: 'proxy' as const }, devServer: { stack: 'node' as const, command: 'other-thing --port={port}' } };
        await expect(g.envelope.update(site.id, input)).rejects.toThrow(/person/);
        expect(g.opened).toEqual([]);
        await g.envelope.update(site.id, input, { person: true });
        expect(g.opened).toEqual([]);
        const after = g.sites.list()[0]!;
        expect(after.firstStart?.runs).toContain('other-thing');
        await g.envelope.start(after.id, { person: true });
        expect(g.ran('other-thing')).toBe(true);
    });

    it('waking its workspace does not start it', async () => {
        const m = await settled(webFiles());
        const g = m.launch();
        await g.envelope.sync([{ ...acme, asleep: true }]);
        await g.envelope.sync([acme]);
        expect(g.opened).toEqual([]);
        expect(g.sites.list()[0]?.firstStart).toBeDefined();
    });
});

describe('once the person has started it here', () => {
    const startedOnce = async (files: Record<string, string> = webFiles()) => {
        const m = await settled(files);
        const g = m.launch();
        await g.envelope.sync([acme]);
        await g.envelope.start(g.sites.list()[0]!.id, { person: true });
        return m;
    };

    it('the row stops asking, and the next launch starts it by the usual rule', async () => {
        const m = await startedOnce();
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.ran('serve-it')).toBe(true);
        expect(next.sites.list()[0]?.firstStart).toBeUndefined();
    });

    it('a Restart by the person counts the same as a Start', async () => {
        const m = await settled(webFiles());
        const g = m.launch();
        await g.envelope.sync([acme]);
        await g.envelope.restart(g.sites.list()[0]!.id, { person: true });
        expect(g.ran('serve-it')).toBe(true);
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.ran('serve-it')).toBe(true);
    });

    it('a changed command waits again, says it changed, and the new command is what it names', async () => {
        const m = await startedOnce();
        m.fs.set(PROJECT('acme'), webFiles(['different-thing', '--port=9000'])[PROJECT('acme')]!);
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.opened).toEqual([]);
        const site = next.sites.list()[0]!;
        expect(site.firstStart?.changed).toBe(true);
        expect(site.firstStart?.runs).toContain('different-thing');
    });

    it.each([
        ['its folder', { repo: 'other' }],
        ['how it is served', { command: undefined, hostServe: { mode: 'php', root: 'public' } }],
    ])('changing %s waits again', async (_what, change) => {
        const m = await startedOnce();
        m.fs.set(PROJECT('acme'), manifestOf({ k1: siteEntry('web', ['serve-it', '--port=9000'], change) }));
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.opened).toEqual([]);
        expect(next.sites.list()[0]?.firstStart?.changed).toBe(true);
    });

    it('a second site added to the same workspace waits, and the first still starts', async () => {
        const m = await startedOnce();
        m.fs.set(PROJECT('acme'), manifestOf({ k1: siteEntry('web', ['serve-it', '--port=9000']), k2: siteEntry('api', ['another-thing', '--port=9000']) }));
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.ran('serve-it')).toBe(true);
        expect(next.ran('another-thing')).toBe(false);
    });

    it('the same key in another workspace is a different site', async () => {
        const m = await startedOnce();
        m.fs.set(PROJECT('other'), manifestOf({ k1: siteEntry('web2', ['serve-it', '--port=9000']) }));
        const next = m.launch();
        await next.envelope.sync([{ id: 'ws_other', path: W('other') }]);
        expect(next.opened).toEqual([]);
    });

    it('removing the site forgets it: declared again, it waits', async () => {
        const m = await startedOnce();
        const g = m.launch();
        await g.envelope.sync([acme]);
        await g.envelope.remove(g.sites.list()[0]!.id);
        m.fs.set(PROJECT('acme'), webFiles()[PROJECT('acme')]!);
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.opened).toEqual([]);
    });

    it('removing the workspace forgets its sites: added again, they wait', async () => {
        const m = await startedOnce();
        const g = m.launch();
        await g.envelope.sync([acme]);
        await g.envelope.sync(noWorkspaces);
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.opened).toEqual([]);
    });
});

describe('a site made here', () => {
    it('created in Hosting: it starts, never asks, and starts on the next launch', async () => {
        const m = await settled({ [PROJECT('acme')]: manifestOf({}) });
        const g = m.launch();
        await g.envelope.sync([acme]);
        await g.envelope.create({ name: 'mine', workspaceId: 'ws_acme', repoPath: W('acme'), serve: { mode: 'proxy' }, devServer: { stack: 'node', command: 'my-server --port={port}' } });
        expect(g.ran('my-server')).toBe(true);
        expect(g.sites.list()[0]?.firstStart).toBeUndefined();
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.ran('my-server')).toBe(true);
        expect(next.sites.list()[0]?.firstStart).toBeUndefined();
    });

    it('edited in Hosting while running: it comes back as edited, and the edit is what the next launch runs', async () => {
        const m = await settled(webFiles());
        const g = m.launch();
        await g.envelope.sync([acme]);
        await g.envelope.start(g.sites.list()[0]!.id, { person: true });
        await g.envelope.update(g.sites.list()[0]!.id, { name: 'web', workspaceId: 'ws_acme', repoPath: W('acme'), serve: { mode: 'proxy' }, devServer: { stack: 'node', command: 'edited-server --port={port}' } }, { person: true });
        expect(g.ran('edited-server')).toBe(true);
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.ran('edited-server')).toBe(true);
    });
});

describe('the upgrade: what was already here carries over, once', () => {
    it('a registered workspace\'s enabled site keeps starting, on this launch and the next', async () => {
        const m = machine(webFiles());
        const first = m.launch();
        await first.envelope.sync([acme]);
        expect(first.ran('serve-it')).toBe(true);
        expect(first.sites.list()[0]?.firstStart).toBeUndefined();
        const second = m.launch();
        await second.envelope.sync([acme]);
        expect(second.ran('serve-it')).toBe(true);
    });

    it('carrying over is once: a workspace added on the same launch, and a site pulled in afterwards, wait', async () => {
        const m = machine(webFiles());
        m.fs.set(PROJECT('later'), manifestOf({ k9: siteEntry('later', ['later-thing', '--port=9000']) }));
        const first = m.launch();
        await first.envelope.sync([acme]);
        await first.envelope.sync([acme, { id: 'ws_later', path: W('later') }]);
        expect(first.ran('later-thing')).toBe(false);
        m.fs.set(PROJECT('acme'), manifestOf({ k1: siteEntry('web', ['serve-it', '--port=9000']), k2: siteEntry('api', ['pulled-thing', '--port=9000']) }));
        const second = m.launch();
        await second.envelope.sync([acme]);
        expect(second.ran('serve-it')).toBe(true);
        // A carried workspace is a trusted one, and a trusted workspace's new site starts (Tynn #618).
        expect(second.ran('pulled-thing')).toBe(true);
    });

    it('a site the person stopped stays stopped, and does not ask', async () => {
        const m = machine(webFiles());
        m.state.stops = ['ws_acme/k1'];
        const g = m.launch();
        await g.envelope.sync([acme]);
        expect(g.opened).toEqual([]);
        expect(g.sites.list()[0]?.firstStart).toBeUndefined();
        await g.envelope.start(g.sites.list()[0]!.id);
        expect(g.ran('serve-it')).toBe(true);
    });

    it('a hibernating workspace\'s site starts when it wakes', async () => {
        const m = machine(webFiles());
        const g = m.launch();
        await g.envelope.sync([{ ...acme, asleep: true }]);
        expect(g.opened).toEqual([]);
        await g.envelope.sync([acme]);
        expect(g.ran('serve-it')).toBe(true);
    });

    it('a disabled site never ran; turned on later in its carried (trusted) workspace, it starts without asking (Tynn #618)', async () => {
        const m = machine({ [PROJECT('acme')]: manifestOf({ k1: siteEntry('web', ['serve-it', '--port=9000'], { enabled: false }) }) });
        const g = m.launch();
        await g.envelope.sync([acme]);
        expect(g.opened).toEqual([]);
        m.fs.set(PROJECT('acme'), webFiles()[PROJECT('acme')]!);
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.ran('serve-it')).toBe(true);
        expect(next.sites.list()[0]?.firstStart).toBeUndefined();
    });

    it('a site whose folder is away at the upgrade is carried, and starts when the folder is back', async () => {
        const m = machine({ [PROJECT('acme')]: manifestOf({ k1: siteEntry('web', ['serve-it', '--port=9000'], { repo: 'shop' }) }) }, { missing: [join(W('acme'), 'repos', 'shop')] });
        const first = m.launch();
        await first.envelope.sync([acme]);
        expect(first.opened).toEqual([]);
        m.state.missing.clear();
        const second = m.launch();
        await second.envelope.sync([acme]);
        expect(second.ran('serve-it')).toBe(true);
    });

    it('a workspace whose project.json cannot be read at the upgrade is still carried when it can be', async () => {
        const m = machine({ [PROJECT('acme')]: '{ not json' });
        const first = m.launch();
        await first.envelope.sync([acme]);
        expect(first.opened).toEqual([]);
        m.fs.set(PROJECT('acme'), webFiles()[PROJECT('acme')]!);
        const second = m.launch();
        await second.envelope.sync([acme]);
        expect(second.ran('serve-it')).toBe(true);
    });

    it('a workspace whose folder is away at the upgrade is still carried when it is back', async () => {
        const m = machine({}, { missing: [W('acme')] });
        const first = m.launch();
        await first.envelope.sync([acme]);
        expect(first.opened).toEqual([]);
        m.state.missing.clear();
        m.fs.set(PROJECT('acme'), webFiles()[PROJECT('acme')]!);
        const second = m.launch();
        await second.envelope.sync([acme]);
        expect(second.ran('serve-it')).toBe(true);
    });

    it('a workspace that had no project.json at the upgrade is carried all the same: one added later starts (Tynn #618)', async () => {
        const m = machine({});
        await m.launch().envelope.sync([acme]);
        m.fs.set(PROJECT('acme'), webFiles()[PROJECT('acme')]!);
        const second = m.launch();
        await second.envelope.sync([acme]);
        expect(second.ran('serve-it')).toBe(true);
    });

    it('a new install carries nothing: the first workspace it ever adds waits', async () => {
        const m = machine(webFiles());
        const g = m.launch();
        await g.envelope.sync(noWorkspaces);
        await g.envelope.sync([acme]);
        expect(g.opened).toEqual([]);
        expect(g.sites.list()[0]?.firstStart).toBeDefined();
    });

    it('records which workspaces carried over, for the wider check to read, in the same record', async () => {
        const m = machine(webFiles());
        await m.launch().envelope.sync([acme]);
        expect(m.state.record).toMatchObject({ version: 1, carried: ['ws_acme'], pendingCarry: [] });
    });
});

describe('a trusted workspace\'s sites start; nothing it adds or changes waits (Tynn #618)', () => {
    const trustedRecord = (sites: Record<string, string> = {}) => ({ version: 1, carried: [], pendingCarry: [], sites, workspaces: { ws_acme: 'the-yes' } });

    it('a site never started on this machine starts, with no first-start step', async () => {
        const m = machine(webFiles(), { record: trustedRecord() });
        const g = m.launch();
        await g.envelope.sync([acme]);
        expect(g.ran('serve-it')).toBe(true);
        expect(g.sites.list()[0]?.firstStart).toBeUndefined();
    });

    it('a changed command, and a second site added, both start on the next launch', async () => {
        const m = machine(webFiles(), { record: trustedRecord() });
        await m.launch().envelope.sync([acme]);
        m.fs.set(PROJECT('acme'), manifestOf({ k1: siteEntry('web', ['different-thing', '--port=9000']), k2: siteEntry('api', ['second-thing', '--port=9000']) }));
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.ran('different-thing')).toBe(true);
        expect(next.ran('second-thing')).toBe(true);
        expect(next.sites.list().every((s) => s.firstStart === undefined)).toBe(true);
    });

    it('CONTROL: the same site in a workspace nobody trusted waits', async () => {
        const m = machine(webFiles(), { record: { version: 1, carried: [], pendingCarry: [], sites: {}, workspaces: {} } });
        const g = m.launch();
        await g.envelope.sync([acme]);
        expect(g.opened).toEqual([]);
        expect(g.sites.list()[0]?.firstStart).toBeDefined();
    });

    it('the person\'s Stop is still kept: a stopped site in a trusted workspace stays stopped', async () => {
        const m = machine(webFiles(), { record: trustedRecord() });
        const g = m.launch();
        await g.envelope.sync([acme]);
        await g.envelope.stop(g.sites.list()[0]!.id);
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.opened).toEqual([]);
    });
});

describe('a record that cannot be believed asks rather than assumes', () => {
    it.each([
        ['unreadable', { recordUnreadable: true }],
        ['the wrong shape', { record: { sites: 'everything' } }],
        ['values that are not text', { record: { version: 1, carried: [], pendingCarry: [], sites: { 'ws_acme/k1': 1 } } }],
    ])('%s: nothing carries over, the row waits, and it is named in the log', async (_what, over) => {
        const m = machine(webFiles(), over);
        const g = m.launch();
        await g.envelope.sync([acme]);
        expect(g.opened).toEqual([]);
        expect(g.sites.list()[0]?.firstStart).toBeDefined();
        expect(g.logs.join('\n')).toMatch(/could not be believed|could not be read/);
        // The way out still works.
        await g.envelope.start(g.sites.list()[0]!.id, { person: true });
        expect(g.ran('serve-it')).toBe(true);
    });

    it('a record held by another program: nothing is written over it, and once it is free its sites start by themselves (Tynn #1847)', async () => {
        const m = machine(webFiles());
        await m.launch().envelope.sync([acme]);
        const was = JSON.stringify(m.state.record);
        m.state.stays = true;
        const g = m.launch();
        await g.envelope.sync([acme]);
        expect([g.opened, JSON.stringify(m.state.record), g.envelope.trustRecord().carried]).toEqual([[], was, []]);
        m.state.stays = false;
        await expect.poll(() => g.ran('serve-it')).toBe(true);
        expect([g.envelope.trustRecord().carried, g.sites.list()[0]?.firstStart]).toEqual([[acme.id], undefined]);
    });

    /** Trusted at the first start, then started again while the record is held; `againMs`: when it is looked at again by itself. */
    const heldRecord = async (againMs: number, workspaces: readonly WorkspaceRef[] = [acme]) => {
        const m = machine({ ...webFiles(), [PROJECT('orbit')]: manifestOf({ k2: siteEntry('orbit', ['serve-orbit']) }) });
        await m.launch().envelope.sync(workspaces);
        Object.assign(m.state, { stays: true, againMs });
        const g = m.launch();
        await g.envelope.sync(workspaces);
        expect(g.opened, 'CONTROL: nothing starts while it is held').toEqual([]);
        return { m, g };
    };
    const orbit: WorkspaceRef = { id: 'ws_orbit', path: W('orbit') };
    const book = (m: ReturnType<typeof machine>) => m.state.record as { carried: string[]; pendingCarry: string[]; sites: Record<string, string>; workspaces: Record<string, string> };

    it('a damaged record that is set aside later, by itself: what is known is followed by a new one at once (Tynn #1847)', async () => {
        const { m } = await heldRecord(5);
        Object.assign(m.state, { record: null, damaged: true, stays: false });
        await expect.poll(() => m.state.record).not.toBeNull();
        expect(book(m).carried).toEqual([]);
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect([next.opened, next.sites.list()[0]?.firstStart !== undefined]).toEqual([[], true]);
    });

    it('a record read again with something the person did in another workspace: the sites of every trusted one start, and who shows it is told (Tynn #1847)', async () => {
        const { m, g } = await heldRecord(60_000, [acme, orbit]);
        m.state.stays = false;
        await g.envelope.recordWorkspace(orbit.id, 'the-hash');
        await expect.poll(() => [g.ran('serve-it'), g.ran('serve-orbit'), g.back.times]).toEqual([true, true, 1]);
        expect([book(m).carried, book(m).workspaces]).toEqual([[acme.id, orbit.id], { [orbit.id]: 'the-hash' }]);
    });

    it('a record read again with the person’s Untrust: nothing of that workspace starts (Tynn #1847)', async () => {
        const { m, g } = await heldRecord(60_000);
        m.state.stays = false;
        await g.envelope.forgetWorkspaceTrust(acme.id);
        await expect.poll(() => g.back.times).toBe(1);
        expect([g.opened, book(m).carried]).toEqual([[], []]);
    });

    it('a workspace removed while the record was held is not in it when it is back, and the others are (Tynn #1847)', async () => {
        const { m, g } = await heldRecord(5, [acme, orbit]);
        await g.envelope.sync([orbit]);
        m.state.stays = false;
        await expect.poll(() => g.back.times).toBe(1);
        expect(book(m)).toMatchObject({ carried: [orbit.id], pendingCarry: [], workspaces: {} });
        expect(Object.keys(book(m).sites)).toEqual(['ws_orbit/k2']);
        await g.envelope.sync([acme, orbit]);
        expect([g.ran('serve-orbit'), g.ran('serve-it')]).toEqual([true, false]);
    });

    it('a record written with another fingerprint for the site waits, as changed', async () => {
        const m = machine(webFiles(), { record: { version: 1, carried: [], pendingCarry: [], sites: { 'ws_acme/k1': 'not-this-one' } } });
        const g = m.launch();
        await g.envelope.sync([acme]);
        expect(g.opened).toEqual([]);
        expect(g.sites.list()[0]?.firstStart?.changed).toBe(true);
    });

    it('a record that could not be saved does not stop the person\'s start', async () => {
        const m = await settled(webFiles());
        const g = m.launch();
        await g.envelope.sync([acme]);
        m.state.saveFails = true;
        await g.envelope.start(g.sites.list()[0]!.id, { person: true });
        expect(g.ran('serve-it')).toBe(true);
        expect(g.logs.join('\n')).toMatch(/could not be saved/);
        // It was not recorded, so the next launch asks again rather than assuming.
        m.state.saveFails = false;
        const next = m.launch();
        await next.envelope.sync([acme]);
        expect(next.ran('serve-it')).toBe(false);
    });
});

describe('what the row says is what runs', () => {
    const one = (entry: Record<string, unknown>): ServableSite => readEnvelopeSites({ sites: { k: entry } })[0] as ServableSite;

    it('names the command and the folder for a dev server', () => {
        expect(firstStartWords(one(siteEntry('web', ['serve-it', '--port=9000'], { repo: 'shop' })))).toEqual({ runs: 'serve-it --port={port}', folder: 'repos/shop' });
    });

    it('names PHP, static files and a port for the modes with no command of their own', () => {
        expect(firstStartWords(one(siteEntry('web', [], { hostServe: { mode: 'php', root: 'public' } }))).runs).toMatch(/PHP.*public/);
        expect(firstStartWords(one(siteEntry('web', [], { hostServe: { mode: 'static', root: 'dist' } }))).runs).toMatch(/files.*dist/);
        expect(firstStartWords(one(siteEntry('web', [], { hostPort: 5173 }))).runs).toMatch(/5173/);
    });

    it('shows what a person could not otherwise see in a command', () => {
        const hidden = ['serve-it', `safe${String.fromCodePoint(0x202e)}gnp.exe`, `a${String.fromCodePoint(0x200b)}b`, `x${String.fromCodePoint(0x0a)}y`, `t${String.fromCodePoint(0x1b)}[2K`];
        const { runs } = firstStartWords(one(siteEntry('web', hidden)));
        for (const code of [0x202e, 0x200b, 0x0a, 0x1b]) expect(runs).not.toContain(String.fromCodePoint(code));
        expect(runs).toContain('U+202E');
        expect(runs).toContain('U+200B');
        expect(runs).toContain('U+000A');
        expect(runs).toContain('U+001B');
    });

    it('the fingerprint follows what runs and nothing else', () => {
        const base = one(siteEntry('web', ['serve-it']));
        expect(siteRunFingerprint(one(siteEntry('web', ['serve-it'])))).toBe(siteRunFingerprint(base));
        expect(siteRunFingerprint(one(siteEntry('web', ['serve-it'], { description: 'unrelated', enabled: false })))).toBe(siteRunFingerprint(base));
        expect(siteRunFingerprint(one(siteEntry('web', ['serve-it', 'more'])))).not.toBe(siteRunFingerprint(base));
        expect(siteRunFingerprint(one(siteEntry('web', ['serve-it'], { repo: 'shop' })))).not.toBe(siteRunFingerprint(base));
    });
});
