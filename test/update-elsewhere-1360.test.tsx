// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloseQuestion } from '../src/core/close-question.js';
import { runHostUpdate, type HostUpdateStep } from '../src/core/host-update-offer.js';
import { upgradeHost, type HostUpgradeStep } from '../src/core/host-upgrade.js';
import { installAsked } from '../src/core/install-asked.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, type ServerConnection } from '../src/core/remote-protocol.js';
import { UnsavedShelf } from '../src/core/unsaved-shelf.js';
import { unsavedOf, unsavedThereWords } from '../src/core/update-unsaved.js';
import { closePorts, AskWindows } from '../src/main/close-windows.js';
import { buildHostApi } from '../src/main/host-api.js';
import { launcherHostUpdate, launcherUpdaterPort, type LauncherCall } from '../src/main/launcher-updates.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { UnsavedCount } from '../src/main/unsaved-count.js';
import { remoteUpdatesPort, UpdatesService, type UpdatesCaller } from '../src/main/updates-host.js';
import { EMPTY_SNAPSHOT, NO_UPDATES, type GenieBridge } from '../src/renderer/bridge.js';
import { HostUpdateMenu, HostUpdatePrompt } from '../src/renderer/components/HostUpdatePrompt.js';
import { ConnectRemote } from '../src/renderer/components/FeatureSurfaces.js';
import { UpdateGenieHere } from '../src/renderer/components/UpdateGenieButton.js';
import { Shell } from '../src/renderer/Shell.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { connectRemote, type RemoteClient } from '../src/renderer/remote-bridge.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';

/**
 * AN UPDATE STARTED FROM ANOTHER WINDOW OR A PHONE (Tynn #1360) does not begin while a window on that computer has edits that are only in
 * memory. Where it was pressed it says how many files, with "Update anyway" and "Cancel".
 */
const OLD = '2026.12.18-1', NEW = '2026.12.18-2';
const row = (track: string, ready: boolean) => ({ track, current: OLD, state: ready ? 'ready' : 'up-to-date', offer: ready ? { build: NEW } : null });
/** genie-host's updater under a launcher. `client`: only the window has an update. */
function host(client = false) {
    const swaps: string[] = [];
    const call: LauncherCall = async (method, args = []) => {
        if (method === 'launcher.apply') { swaps.push(String((args[0] as { track?: string }).track)); return { ok: true, value: { accepted: true } }; }
        return { ok: true, value: { tracks: [row('host', !client), row('client', true)] } };
    };
    const service = new UpdatesService({
        host: { installDir: '/opt/genie', ownPid: 10, processes: () => [], kill: () => true, caseInsensitive: false, running: { build: OLD, protocol: 4 }, runningVersion: OLD, agents: { live: () => [], stopAll: async () => {} }, stopHosted: async () => {} },
        port: launcherUpdaterPort(call, 10, { waitMs: 50, everyMs: 5 }), startHelper: () => {}, defaultLaunch: { file: 'genie', args: [] }, windowConnected: () => true, exit: () => {}, defer: (fn: () => void) => { fn(); },
    } as unknown as ConstructorParameters<typeof UpdatesService>[0]);
    const window = (connection: string): UpdatesCaller => ({ window: true, connection });
    return {
        service, swaps, window,
        ready: async () => { await service.call('check', [], window('w1')); await service.call('download', [], window('w1')); },
        /** A window of this computer, and what it says it has. */
        has: async (connection: string, files: number) => { await service.call('window', [4242], window(connection)); await service.call('unsaved', [files], window(connection)); },
    };
}

let dir: string, devices: DeviceStore, ends: (() => void)[];
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-elsewhere-')); let n = 0; devices = await DeviceStore.open(dir, { now: Date.now, random: () => `else-${(n += 1)}` }); ends = []; });
afterEach(async () => { vi.useRealTimers(); for (const end of ends) end(); await new Promise<void>((r) => { setImmediate(r); }); await devices.flushed(); await rm(dir, { recursive: true, force: true }); });

/** A phone or another computer's window, with full control, over the real wire. */
async function elsewhere(h: ReturnType<typeof host>): Promise<{ client: RemoteClient; raw: (method: string, ...args: unknown[]) => Promise<{ ok: boolean; value?: unknown; reason?: string }> }> {
    const deps = protocolContractDeps(dir);
    deps.updates = remoteUpdatesPort(h.service);
    let accept!: (connection: ServerConnection) => void;
    const remote = new RemoteHost({ api: buildHostApi(deps), hostName: 'studio', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, requestUpdate: launcherHostUpdate(h.service, 'studio'),
        transport: { onConnection: (listener) => { accept = listener; return () => {}; } } });
    const pair = inMemoryPair(), answers = new Map<number, { ok: boolean; value?: unknown; reason?: string }>();
    pair.client.onMessage((text) => { const m = JSON.parse(text) as { kind: string; id: number; ok: boolean; value?: unknown; reason?: string }; if (m.kind === 'result') answers.set(m.id, m); });
    accept(pair.server);
    const client = connectRemote(pair.client, { kind: 'pin', code: remote.issuePin().code }, 'phone');
    ends.push(() => { client.close(); pair.client.close(); });
    expect(await client.ready).toEqual({ ok: true });
    let id = 9_000;
    return { client, raw: async (method, ...args) => { const mine = (id += 1); pair.client.send(JSON.stringify({ kind: 'call', id: mine, method, args })); for (let i = 0; i < 200 && !answers.has(mine); i += 1) await new Promise((r) => { setTimeout(r, 5); }); return answers.get(mine)!; } };
}
const until = async (is: () => boolean) => { for (let i = 0; i < 200 && !is(); i += 1) await new Promise((r) => { setTimeout(r, 5); }); };

describe('the words', () => {
    it('say how many files, and that they are there', () => {
        expect(unsavedThereWords(3)).toBe('3 files on that computer have edits that are not saved.');
        expect(unsavedThereWords(1)).toBe('1 file on that computer has edits that are not saved.');
    });
});

describe('an install asked for from elsewhere', () => {
    it('does not start, and is told the number; asked again with "anyway" it starts', async () => {
        const h = host(); await h.ready(); await h.has('w1', 2); await h.has('w2', 1);
        const { client } = await elsewhere(h);
        expect(await client.bridge.updates.install()).toEqual({ unsaved: 3 });
        expect([h.service.dump().phase, h.swaps]).toEqual(['downloaded', []]);
        expect(await client.bridge.updates.install({ anyway: true })).toHaveProperty('report');
        expect(h.swaps).toEqual(['host']);
    });

    it('an earlier Genie there is refused, in words', async () => {
        const h = host(); await h.ready(); await h.has('w1', 2);
        const { raw } = await elsewhere(h);
        expect(await raw('updates.install')).toMatchObject({ ok: false, reason: expect.stringContaining('2 files on that computer have edits that are not saved.') });
        expect(h.swaps).toEqual([]);
    });

    it.each<[string, (h: ReturnType<typeof host>) => unknown]>([
        ['there is nothing unsaved', () => undefined],
        ['the window has saved them', (h) => h.has('w1', 0)],
        ['the window that had them is closed', (h) => { h.service.windowDropped('w1'); }],
    ])('starts at once where %s', async (what, then) => {
        const h = host(); await h.ready(); await h.has('w2', 0);
        if (what !== 'there is nothing unsaved') await h.has('w1', 2);
        await then(h);
        const { client } = await elsewhere(h);
        expect(await client.bridge.updates.install()).toHaveProperty('report');
        expect(h.swaps).toEqual(['host']);
    });

    it('an update that leaves the windows open asks nothing', async () => {
        const h = host(true); await h.ready(); await h.has('w1', 2);
        expect(await (await elsewhere(h)).client.bridge.updates.install()).toHaveProperty('report');
        expect(h.swaps).toEqual(['client']);
    });

    it('nothing to install is no question', async () => {
        const h = host(); await h.has('w1', 2);
        expect(await (await elsewhere(h)).client.bridge.updates.install()).toBeNull();
    });

    it('the launcher on that computer starts it: its windows ask there', async () => {
        const h = host(); await h.has('w1', 2);
        expect(await h.service.call('install', [], { window: false, launcher: true })).toMatchObject({ installing: true });
        await until(() => h.swaps.length > 0);
        expect(h.swaps).toEqual(['host']);
    });

    it('only a window says what it has, and only a number', async () => {
        const h = host();
        await expect(h.service.call('unsaved', [2], { window: false, remote: true })).rejects.toThrow('Only a local window says what is not saved in it.');
        for (const bad of [-1, 1.5, '2', null, undefined, Number.NaN]) await expect(h.service.call('unsaved', [bad], h.window('w1'))).rejects.toThrow('that is not a number of files');
    });
});

describe('"Update host" from another Genie', () => {
    it('does not start, says why and how many; with "anyway" it starts', async () => {
        const h = host(); await h.has('w1', 2);
        const { client } = await elsewhere(h);
        expect(await client.requestHostUpdate()).toEqual({ ok: true, value: { started: false, unsaved: 2, reason: '2 files on that computer have edits that are not saved.' } });
        expect(h.swaps).toEqual([]);
        expect(await client.requestHostUpdate(true)).toMatchObject({ ok: true, value: { started: true } });
        await until(() => h.swaps.length > 0);
        expect(h.swaps).toEqual(['host']);
    });

    it('its steps stop there, and go on with "anyway"', async () => {
        const run = async (anyway?: true) => {
            const steps: HostUpdateStep[] = [];
            await runHostUpdate({ request: async () => ({ ok: true, value: anyway ? { started: true, reason: 'on its way' } : { started: false, reason: 'words', unsaved: 2 } }), read: async () => ({ connected: true, build: NEW }), sleep: async () => {}, now: () => 0, onStep: (s) => steps.push(s) }, OLD);
            return steps;
        };
        expect((await run()).at(-1)).toEqual({ kind: 'unsaved', files: 2 });
        expect((await run(true)).at(-1)).toEqual({ kind: 'done', build: NEW });
    });

    it('and so does "Upgrade" in Settings', async () => {
        const asked: unknown[] = [], steps: HostUpgradeStep[] = [];
        const ports = (anyway?: true) => ({ updates: { check: async () => ({ phase: 'downloaded', version: '2', error: null }), download: async () => true, install: async (ask?: unknown) => { asked.push(ask); return anyway ? { report: '' } : { unsaved: 2 }; } }, reconnect: async () => true, sleep: async () => {}, now: () => 0, onStep: (s: HostUpgradeStep) => { steps.push(s); }, ...(anyway ? { anyway } : {}) });
        expect(await upgradeHost(ports())).toEqual({ kind: 'unsaved', version: '2', files: 2 });
        expect(await upgradeHost(ports(true))).toEqual({ kind: 'done', version: '2' });
        expect(asked).toEqual([undefined, { anyway: true }]);
    });
});

describe('where it was pressed', () => {
    let root: Root, box: HTMLElement;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; registerAppIcons(); box = document.body.appendChild(document.createElement('div')); root = createRoot(box); });
    afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); });
    const draw = (node: ReactNode) => act(async () => { root.render(node); });
    const question = () => document.querySelector('[data-unsaved-there]');
    const press = (action: string) => act(async () => { document.querySelector<HTMLElement>(`[data-action="${action}"]`)!.click(); });
    const buttons = () => [...document.querySelectorAll('[data-unsaved-there] button')].map((b) => b.textContent);
    const WORDS = '2 files on that computer have edits that are not saved.';

    const said: unknown[] = [];
    beforeEach(() => { said.length = 0; });
    const step = { kind: 'unsaved', files: 2 } as const;
    it.each<[string, () => ReactNode]>([
        ['the line on an older host', () => <HostUpdatePrompt host="studio" hostBuild={OLD} clientBuild={NEW} step={step} onUpdate={(a) => said.push(a)} onDismiss={() => said.push('dismissed')} />],
        ['the host’s menu', () => <HostUpdateMenu host="studio" update={{ behind: true, hostBuild: OLD, step, onUpdate: (a) => said.push(a) }} />],
        ['the machine’s row', () => <ConnectRemote state={{ connected: true, host: 'studio', isOwner: true, workspaceId: null, driving: true, driver: 'you', locked: false, lastRefusal: null, token: null } as never} remembered={[]} onConnect={() => {}} onDisconnect={() => {}} upgrade={{ kind: 'unsaved', version: '2', files: 2 }} onUpgradeHost={(a) => said.push(a)} />],
    ])('%s says it, with the two ways on', async (_where, node) => {
        await draw(node());
        expect(question()!.textContent).toContain(WORDS);
        expect(buttons()).toEqual(['Update anyway', 'Cancel']);
        expect(document.querySelectorAll('[data-action="update-host"], [data-action="upgrade-host"], [data-action="dismiss-host-update"]').length).toBe(0);
        await press('update-anyway'); await press('cancel-update');
        expect(said).toEqual(['anyway', 'cancel']);
    });

    it('those buttons still ask plainly the first time', async () => {
        await draw(<HostUpdatePrompt host="studio" hostBuild={OLD} clientBuild={NEW} step={null} onUpdate={(a) => said.push(a)} onDismiss={() => {}} />);
        await press('update-host');
        await draw(<HostUpdateMenu host="studio" update={{ behind: true, hostBuild: OLD, step: null, onUpdate: (a) => said.push(a) }} />);
        await press('update-host');
        expect(said).toEqual([undefined, undefined]);
    });

    /** The updates of a Genie with `files` unsaved there. */
    const updates = (files: number) => {
        const asked: unknown[] = [];
        const state = { phase: 'downloaded', version: '2.0.1', percent: 100, error: null, checkedAt: 1 } as const;
        return { asked, port: { ...NO_UPDATES, state: async () => state, subscribe: () => () => {}, install: async (ask?: unknown) => { asked.push(ask); return ask === undefined && files > 0 ? { unsaved: files } : { report: 'done' }; } } as unknown as GenieBridge['updates'] };
    };
    const tick = () => act(async () => { await new Promise((r) => { setTimeout(r, 20); }); });

    it('a terminal’s window: beside its button', async () => {
        const u = updates(2);
        await draw(<UpdateGenieHere updates={u.port} />); await tick();
        const button = () => document.querySelector<HTMLElement>('[data-tynn-update]')!;
        await act(async () => { button().click(); }); await tick();
        expect([question()?.textContent?.includes(WORDS), buttons()]).toEqual([true, ['Update anyway', 'Cancel']]);
        await press('cancel-update');
        expect([question(), u.asked]).toEqual([null, [undefined]]);
        await act(async () => { button().click(); }); await tick();
        await press('update-anyway'); await tick();
        expect([question(), u.asked]).toEqual([null, [undefined, undefined, { anyway: true }]]);
    });

    it('Genie’s own window: a question, and no restart screen behind it', async () => {
        const u = updates(2);
        const none = () => {};
        await draw(<Shell route="genie://dashboard" snapshot={EMPTY_SNAPSHOT} features={EMPTY_FEATURES} servable={['dashboard']} updates={u.port} agentDetail={null} agentResolved selectedRowId={null} chatThread={null} pinned={null} onNavigate={none} onOpenAgent={none} onAddAgent={none} onAddWorkspace={none} onOpenPalette={none} onSelectRow={none} onSend={none} onCloseChat={none} answeringApproval={null} onAnswerApproval={none} onAnswerDeckItem={none} />);
        await tick();
        await act(async () => { document.querySelector<HTMLElement>('[data-update-action="update-install"]')!.click(); }); await tick();
        await press('update-install'); await tick();
        expect(u.asked).toEqual([undefined]);
        expect([question()?.textContent?.includes(WORDS), document.querySelector('[data-install-screen]')]).toEqual([true, null]);
        await press('update-anyway'); await tick();
        expect([question(), u.asked]).toEqual([null, [undefined, { anyway: true }]]);
    });
});

describe('what a window tells its host', () => {
    const HERE = { machine: '', workspaceId: 'harbour' };
    const file = (path: string, text = 'typed') => ({ path, text, read: { text: 'one', sha: 's1' } });
    function genie() {
        vi.useFakeTimers();
        const told: number[] = [], disk = new Set<string>();
        const answers: ('save' | 'close' | 'cancel')[] = [];
        const counted: { count: UnsavedCount | null } = { count: null };
        const shelf = new UnsavedShelf([], { write: (e) => { disk.add(e.id); return true; }, remove: (id) => { disk.delete(id); } }, { newId: () => `e${told.length}-${disk.size}-${Math.random()}`, changed: () => counted.count?.changed() });
        const windows = new AskWindows(() => [{ id: 1, send: (_c: string, ...args: unknown[]) => { windows.answered(1, args[0], true); } }]);
        const question = new CloseQuestion(closePorts({ windows, shelf, notSaved: () => {}, goneWithout: () => {}, log: () => {}, givenUp: () => counted.count?.changed(), show: async () => ({ response: ['save', 'close', 'cancel'].indexOf(answers.shift() ?? 'cancel') }) }));
        const count = new UnsavedCount({ count: () => question.inMemory(shelf.lost(), Date.now()), tell: async (n) => { told.push(n); } });
        counted.count = count;
        return { shelf, told, question, count, answers };
    }
    const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

    it('a file that may hold secrets is counted within a second, and saved it is not', async () => {
        const g = genie(); g.count.linked(); await pass(0);
        g.shelf.put(HERE, '1:p', [file('.env')], []); await pass(1_000);
        g.shelf.put(HERE, '1:p', [], ['.env']); await pass(1_000);
        expect(g.told).toEqual([0, 1, 0]);
    });

    it('text that is written down is never one, however long the person types', async () => {
        const g = genie(); g.count.linked(); await pass(0);
        for (let i = 0; i < 20; i += 1) { g.shelf.put(HERE, '1:p', [file('a.txt', `typed ${i}`)], []); g.shelf.notHanded(HERE, '1:p', { 'a.txt': 'late' }); await pass(400); g.shelf.notHanded(HERE, '1:p', {}); await pass(100); }
        await pass(6_000);
        expect(g.told).toEqual([0]);
    });

    it('what a page has not handed over after five seconds is one, and a document that cannot be is one at once', async () => {
        const g = genie(); g.count.linked(); await pass(0);
        g.shelf.notHanded(HERE, '1:p', { 'a.txt': 'late' }); await pass(4_000);
        expect(g.told).toEqual([0]);
        await pass(2_500);
        expect(g.told).toEqual([0, 1]);
        g.shelf.notHanded(HERE, '1:p', { 'a.txt': 'late', 'b.docx': 'document' }); await pass(1_000);
        expect(g.told).toEqual([0, 1, 2]);
    });

    it('a new link is told again', async () => {
        const g = genie(); g.shelf.put(HERE, '1:p', [file('.env')], []);
        g.count.linked(); await pass(0); g.count.linked(); await pass(0);
        expect(g.told).toEqual([1, 1]);
    });

    it('given up for an update that is pressed here, they do not hold it back; when Genie stays they count again', async () => {
        const g = genie(); g.shelf.put(HERE, '1:p', [file('.env')], []); g.count.linked(); await pass(0);
        g.answers.push('close');
        expect(await g.question.mayClose({ handOverMs: 10, answerMs: null, saveMs: 10 })).toBe(true);
        await g.count.now();
        expect(g.told).toEqual([1, 0]);
        g.question.stays(); await pass(1_000);
        expect(g.told).toEqual([1, 0, 1]);
    });

    it('a host that does not answer, or does not know the number, holds nothing up', async () => {
        vi.useFakeTimers();
        const count = new UnsavedCount({ count: () => ({ files: 1, later: false }), tell: () => new Promise(() => {}) });
        const now = vi.fn(); void count.now().then(now); await pass(2_000);
        expect(now).toHaveBeenCalled();
        const old = new UnsavedCount({ count: () => ({ files: 1, later: false }), tell: () => Promise.reject(new Error('no unsaved')) });
        await expect(old.now()).resolves.toBeUndefined();
    });

    it('an install that was held back is one that did not start', async () => {
        const notInstalled = vi.fn();
        const answer = await installAsked({ mayInstall: async () => true, notInstalled }, async () => ({ unsaved: 2 }));
        expect([unsavedOf(answer), notInstalled.mock.calls.length]).toEqual([2, 1]);
    });

    it('main tells it: as it links, when it changes, and before an update that was pressed here', () => {
        const main = readFileSync('src/main/main.ts', 'utf8').replace(/\r\n/g, '\n');
        const part = (from: string, to: string) => { const at = main.indexOf(from); expect(at, from).toBeGreaterThan(-1); return main.slice(at, main.indexOf(to, at)); };
        expect(part('void client.updates().announce()', '\n')).toContain('unsavedCount?.linked()');
        expect(main).toContain('changed: () => { unsavedCount?.changed(); }');
        const may = part("ipcMain.handle('genie:unsaved-files-may-install'", '\n    });');
        expect(may.indexOf('mayClose(WHEN_THE_PERSON_CLOSES)')).toBeGreaterThan(-1);
        expect(may.indexOf('unsavedCount?.now()')).toBeGreaterThan(may.indexOf('mayClose(WHEN_THE_PERSON_CLOSES)'));
    });
});
