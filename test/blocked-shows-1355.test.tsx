// @vitest-environment happy-dom
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineLockView } from '../src/core/machine-lock.js';
import { onlyLook, onlyLookWords } from '../src/core/only-look.js';
import { inMemoryPair, type PreAuth, type ServerConnection } from '../src/core/remote-protocol.js';
import { MachineLock } from '../src/main/machine-lock.js';
import { applyMachineFeatureAction, machineFeatureSnapshot } from '../src/main/feature-machine.js';
import { hostRemoteApi, RemoteAccessHost, RemoteAccessService, type RemoteAccessStatus } from '../src/main/remote-access-host.js';
import { RemoteAccessReplica } from '../src/main/remote-access-replica.js';
import { SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { WhoHasAccess } from '../src/renderer/components/WhoHasAccess.js';
import { EMPTY_FEATURES, type FeatureData, type RemoteSection } from '../src/renderer/features.js';
import { mayAskLock, useAskLockOnFocus } from '../src/renderer/lock-ask.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { typeKeys } from './helpers/typing.js';

/**
 * BLOCKED, AND LOCKED, SHOW AT ONCE (Tynn #1355). A phone that is connected hears that changes are blocked, or allowed again,
 * without asking, and its chat says so before anything is sent. A computer locked on Tynn hears of its unlock whatever the switch
 * of Remote access says, and at once when the person comes back to Genie.
 */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const settled = () => new Promise<void>((r) => setTimeout(r, 0));
const source = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');
const VIEW: MachineLockView = { tynn: 'tynn.example', url: 'https://tynn.example/workstations/ws_own' };
let home: string, root: Root, box: HTMLDivElement;
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'blocked-shows-')); g.IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
afterEach(async () => { act(() => root.unmount()); document.body.innerHTML = ''; await rm(home, { recursive: true, force: true }); });
const render = async (node: ReactNode) => { await act(async () => { root.render(node); }); };
const at = <T extends Element = HTMLElement>(selector: string) => document.body.querySelector<T>(selector);
const off = (el: Element) => (el as HTMLButtonElement).disabled === true || el.closest('fieldset[disabled]') !== null;

describe('a connected phone is told at once', () => {
    let host: RemoteAccessHost, doors: Array<(c: ServerConnection) => void>;
    beforeEach(async () => {
        doors = [];
        const api = hostRemoteApi({ hostName: 'studio', own: {}, alone: () => ({ invoke: async () => ({ ok: true }), onEvent: () => () => {} }) } as never);
        host = await RemoteAccessHost.open({ home, hostName: 'studio', api, transport: { onConnection: (cb) => { doors.push(cb); return () => {}; } }, now: () => 1_000_000 });
    });
    afterEach(async () => { await host.close(); });
    const phone = async () => {
        const line = inMemoryPair(), preAuth: PreAuth = { label: 'Pixel 7', isOwner: true, workspaceId: null, readonly: false };
        for (const cb of doors) cb({ ...line.server, preAuth });
        const p = connectRemote(line.client, { kind: 'relay' }, 'Pixel 7', { profile: 'mobile' });
        await p.ready; await settled(); await settled();
        return p;
    };

    it('that changes are blocked, and that they are allowed again, with nothing asked', async () => {
        const p = await phone(), heard: boolean[] = [];
        expect(p.state().locked).toBe(false);
        p.onState(() => { heard.push(p.state().locked); });
        host.lock(); await settled();
        expect(p.state().locked).toBe(true);
        host.unlock(); await settled();
        expect(p.state().locked).toBe(false);
        expect(heard).toContain(true);
        p.close();
    });
    it('that it was set to View, too', async () => {
        const p = await phone();
        host.setMode('Pixel 7', 'view'); await settled();
        expect(p.state().viewOnly).toBe(true);
        host.setMode('Pixel 7', 'control'); await settled();
        expect(p.state().viewOnly).toBe(false);
        p.close();
    });
    it('one that connects while they are blocked knows it', async () => {
        host.lock();
        const p = await phone();
        expect(p.state().locked).toBe(true);
        p.close();
    });
});

describe('blocked is blocked for the person’s own devices too', () => {
    const guest: PreAuth = { label: 'wren', isOwner: false, workspaceId: null, readonly: false };
    it.each<[string, PreAuth | null]>([
        ['a device paired with a PIN', null], ['the owner, through Tynn', { ...guest, isOwner: true }],
        ['a link with Control of the workstation', guest], ['a link with Control of one workspace', { ...guest, workspaceId: 'shop' }],
    ])('the host refuses the changes of %s, and takes them before and after', async (_who, preAuth) => {
        const doors: Array<(c: ServerConnection) => void> = [], reached: string[] = [];
        const api = hostRemoteApi({ hostName: 'studio', own: {}, workspaceOfAgent: () => 'shop', alone: () => ({ invoke: async (method: string, args: readonly unknown[]) => { if (method === 'prompt') reached.push(String(args[1])); return { ok: true }; }, onEvent: () => () => {} }) } as never);
        const host = await RemoteAccessHost.open({ home, hostName: 'studio', api, transport: { onConnection: (cb) => { doors.push(cb); return () => {}; } }, now: () => 1_000_000 });
        const line = inMemoryPair(), auth = preAuth ? { kind: 'relay' as const } : { kind: 'pin' as const, code: host.issuePin().code };
        for (const cb of doors) cb(preAuth ? { ...line.server, preAuth } : line.server);
        const window = connectRemote(line.client, auth, 'wren', { drive: true });
        for (let i = 0; i < 5; i += 1) { await settled(); for (const r of host.status().pairRequests) host.answerPair(r.id, true); }
        await window.ready; await settled(); await settled();
        expect(await window.bridge.prompt('agent_a', 'before')).toMatchObject({ ok: true });
        host.lock(); await settled();
        expect(onlyLook(window.state())).toBe('locked');
        expect(await window.bridge.prompt('agent_a', 'blocked')).toMatchObject({ ok: false, reason: 'Changes from other machines are blocked on this Genie' });
        host.unlock(); await settled();
        expect(await window.bridge.prompt('agent_a', 'after')).toMatchObject({ ok: true });
        expect(reached).toEqual(['before', 'after']);
        window.close(); await host.close();
    });
    it('one of theirs may only look, as the host refuses its changes, and hears who can allow them', () => {
        const theirs = { connected: true, isOwner: true };
        expect(onlyLook({ ...theirs, locked: true })).toBe('locked');
        expect(onlyLook({ ...theirs, locked: false })).toBeNull();
        expect(onlyLookWords('locked', 'studio')).toBe('Changes are blocked on studio: you can look, not change anything, until somebody there allows them again.');
    });
});

describe('the phone’s chat', () => {
    const WHY = onlyLookWords('locked', 'studio');
    const detail = (running: boolean) => ({
        agent: { id: 'a_atlas', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w', workspaceId: 'shop' },
        session: running ? { running: true, turnState: 'idle', inTurn: false, startedAt: 1, pendingApproval: null, failure: null } : null, rows: [], turns: 0, cost: null, refusal: null,
    }) as never;
    const chat = (blocked: boolean, running = true, sendRefusal: string | null = null) => (
        <OnlyLookProvider reason={blocked ? WHY : null}>
            <MobileAgent detail={detail(running)} sending={false} onBack={() => {}} onSend={() => Promise.resolve({ kind: 'sent' }) as never} onStart={() => {}} onResumeLimit={() => {}} needs={[]} answering={null} onAnswer={() => {}} readOnly={blocked} sendRefusal={sendRefusal} />
        </OnlyLookProvider>
    );

    it('says that changes are blocked before anything is sent, once, and keeps what is being typed', async () => {
        await render(chat(false));
        const area = at<HTMLTextAreaElement>('[data-mobile-composer] textarea')!;
        act(() => area.focus());
        typeKeys(area, 'half a');
        await render(chat(true));
        expect([...document.querySelectorAll('[data-only-look]')].map((e) => e.textContent)).toEqual([WHY]);
        expect([at<HTMLTextAreaElement>('[data-mobile-composer] textarea')!.value, off(at('[data-action="send-prompt"]')!)]).toEqual(['half a', true]);
        await render(chat(false));
        expect(at('[data-only-look]')).toBeNull();
        expect([at<HTMLTextAreaElement>('[data-mobile-composer] textarea')!.value, off(at('[data-action="send-prompt"]')!)]).toEqual(['half a', false]);
    });
    it('says it for an agent that is not started, where there is nothing to write in', async () => {
        await render(chat(true, false));
        expect(at('[data-mobile-composer]')).toBeNull();
        expect([...document.querySelectorAll('[data-only-look]')].map((e) => e.textContent)).toEqual([WHY]);
    });
    it('a change that is refused is said as a sentence', () => {
        expect(source('src/core/remote.ts')).toContain("CHANGES_BLOCKED = 'Changes from other machines are blocked on this Genie'");
    });
});

const own = (status: string) => ({ workstation: { id: 'ws_own', name: 'Studio PC', is_local: true, status, role: 'pilot' }, manage_url: VIEW.url });
async function lockOf(status: string | Error = 'active') {
    const is = { status: status as string | Error, reachable: true, asked: 0, now: 1_000_000 };
    const timers: Array<{ ms: number; fn: () => void }> = [];
    const lock = await MachineLock.open(home, {
        account: () => ({ host: () => 'https://tynn.example', signedIn: () => true, who: () => 'user_1', request: async () => {
            is.asked += 1;
            if (is.status instanceof Error) throw is.status;
            return { ok: true, status: 200, json: async () => own(is.status as string) };
        } }),
        reachable: () => is.reachable, cloud: () => null, random: () => 0.5, now: () => is.now, log: () => {},
        schedule: (ms, fn) => { const t = { ms, fn }; timers.push(t); return () => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); }; },
    });
    // It asks for its next turn only once the answer is on disk, and on Windows making that file private takes a moment.
    const tick = async () => { const [t] = timers.splice(0); t!.fn(); await vi.waitFor(() => { expect(timers, 'it goes on').toHaveLength(1); }, { timeout: 20_000 }); };
    return { lock, is, timers, tick };
}

describe('a locked computer hears of its unlock', () => {
    it('with Remote access off: it goes on asking while it is locked, and stops once it is not', async () => {
        const h = await lockOf('locked');
        h.lock.start(); await h.lock.check();
        expect(h.lock.view()).not.toBeNull();
        h.is.reachable = false;
        h.is.status = 'active';
        await h.tick();
        expect(h.lock.view()).toBeNull();
        const asked = h.is.asked;
        await h.tick();
        expect(h.is.asked, 'open and out of reach: nothing to ask for').toBe(asked);
        h.lock.stop();
    });
    it('at once when the person comes back, at most once every few seconds, and says whether Tynn answered', async () => {
        const h = await lockOf('locked');
        await h.lock.check();
        h.is.status = 'active';
        const asked = h.is.asked;
        expect(await h.lock.askNow()).toBe(true);
        expect([h.is.asked, h.lock.view()]).toEqual([asked + 1, null]);
        h.is.now += 1_000;
        await h.lock.askNow();
        expect(h.is.asked).toBe(asked + 1);
        h.is.now += 5_000;
        h.is.status = new Error('offline');
        expect(await h.lock.askNow()).toBe(false);
        expect(h.is.asked).toBe(asked + 2);
    });
    it('asked from the window through genie-host; one that Tynn does not answer is refused in words', async () => {
        const access = await RemoteAccessHost.open({ home, hostName: 'studio', api: hostRemoteApi({ hostName: 'studio', own: {} }), transport: { onConnection: () => () => {} }, now: () => 1 });
        let answered = true;
        access.remote.setLockAsk(async () => answered);
        const service = new RemoteAccessService(access, { switch: {} as never, send: () => {} });
        expect(await service.call('window', 'askLock', [])).toBe(true);
        answered = false;
        await expect(service.call('window', 'askLock', [])).rejects.toThrow('Tynn did not answer');
        await access.close();
        expect(source('src/main/genie-host.ts')).toMatch(/remoteAccessHost\.remote\.setLockAsk\(\(\) => machineLock\.askNow\(\)\)/);
    });
});

const remote = (over: Partial<RemoteSection> = {}): RemoteSection => ({ host: 'studio', url: 'ws://studio.example:7421/genie', unavailable: null, locked: false, pin: null, devices: [], enabled: true, firewall: false, connections: [], ...over });
const page = (r: RemoteSection) => <SettingsSurface data={{ ...EMPTY_FEATURES, settings: { values: {} }, remote: r } as FeatureData} onAction={(() => {}) as never} onNavigate={() => {}} section="remote" workspaces={[]} />;

describe('coming back to a locked Genie', () => {
    type Answer = { ok: true } | { ok: false; reason: string };
    function Window({ lock, ask }: { lock: MachineLockView | undefined; ask: () => Promise<Answer> }) {
        useAskLockOnFocus(lock !== undefined, ask);
        return page(remote(lock ? { machineLock: lock } : {}));
    }
    const focus = () => act(async () => { window.dispatchEvent(new Event('focus')); });
    const said = () => at('[data-lock-ask]')?.textContent ?? null;

    it('asks at once, says that it does, and what came of it', async () => {
        const waits: Array<(a: Answer) => void> = [], ask = vi.fn(() => new Promise<Answer>((r) => { waits.push(r); }));
        await render(<Window lock={VIEW} ask={ask} />);
        expect([ask.mock.calls.length, said()]).toEqual([0, null]);
        await focus();
        expect([ask.mock.calls.length, said()]).toEqual([1, 'Asking tynn.example whether it is unlocked…']);
        await focus();
        expect(ask, 'one question at a time').toHaveBeenCalledTimes(1);
        await act(async () => { waits[0]!({ ok: true }); });
        expect(said()).toBe('tynn.example says that it is still locked.');
        await focus();
        await act(async () => { waits[1]!({ ok: false, reason: 'Tynn did not answer' }); });
        expect(said()).toBe('Tynn did not answer. Genie goes on asking.');
        await render(<Window lock={undefined} ask={ask} />);
        await render(<Window lock={VIEW} ask={ask} />);
        expect(said(), 'another lock has nothing of the one before').toBeNull();
    });
    it('CONTROL: one that is not locked asks nothing', async () => {
        const ask = vi.fn(async (): Promise<Answer> => ({ ok: true }));
        await render(<Window lock={undefined} ask={ask} />);
        await focus();
        expect(ask).not.toHaveBeenCalled();
    });
    it('the desktop’s own window does it, on every page', () => {
        expect(source('src/renderer/App.tsx')).toMatch(/useAskLockOnFocus\(mayAskLock\([^\n]*features\.remote\)[^\n]*'remote\.askLock'/);
    });
    it('an older genie-host, kept while Genie was updated, does not know the question: it is never asked, so nothing is said', async () => {
        const section = async (more: object) => {
            const status = { host: 'studio', url: null, unavailable: null, locked: false, machineLock: VIEW, pin: null, devices: [], connections: [], pairRequests: [], ...more } as RemoteAccessStatus;
            const replica = new RemoteAccessReplica('studio', async () => status);
            await replica.refresh();
            return machineFeatureSnapshot({ remote: replica, pairing: replica.pairing, pluginsDir: '', catalogDefinitions: () => [], settings: { snapshot: () => ({}) }, plugins: { list: () => [] }, integrations: () => ({}) } as never, {} as never, {}).remote;
        };
        const older = await section({}), today = await section({ asksLock: true });
        expect(older!.machineLock).toEqual(VIEW);
        expect([mayAskLock(false, older), mayAskLock(false, today)]).toEqual([false, true]);
        const access = await RemoteAccessHost.open({ home, hostName: 'studio', api: hostRemoteApi({ hostName: 'studio', own: {} }), transport: { onConnection: () => () => {} }, now: () => 1 });
        access.remote.setLockAsk(async () => true);
        access.remote.setMachineLock(VIEW);
        expect(access.status()).toMatchObject({ machineLock: VIEW, asksLock: true });
        await access.close();
    });
    it('genie-host’s own window is told that it can ask, and its question reaches Tynn', async () => {
        // As genie-host.ts builds its features: from the host itself, with no replica between.
        expect(source('src/main/genie-host.ts')).toMatch(/services: \{ remote: remoteAccessHost\.remote,/);
        const access = await RemoteAccessHost.open({ home, hostName: 'studio', api: hostRemoteApi({ hostName: 'studio', own: {} }), transport: { onConnection: () => () => {} }, now: () => 1 });
        const services = { remote: access.remote, pairing: access.pairing, pluginsDir: '', catalogDefinitions: () => [], settings: { snapshot: () => ({}) }, plugins: { list: () => [] }, integrations: () => ({}) } as never;
        const section = () => machineFeatureSnapshot(services, {} as never, {}).remote;
        const asks = () => applyMachineFeatureAction(services, { kind: 'remote.askLock' }, {} as never, {} as never, {});
        let answered = true;
        const ask = vi.fn(async () => answered);
        access.remote.setLockAsk(ask);
        expect(mayAskLock(false, section()), 'it is not locked').toBe(false);
        access.remote.setMachineLock(VIEW);
        expect(mayAskLock(false, section())).toBe(true);
        await asks();
        expect(ask).toHaveBeenCalledTimes(1);
        answered = false;
        await expect(asks()).rejects.toThrow('Tynn did not answer');
        await access.close();
    });
    it('a window onto another machine, one that is signed out and one that is not locked ask nothing', () => {
        const locked = remote({ machineLock: VIEW, asksLock: true });
        expect(mayAskLock(false, locked)).toBe(true);
        expect([mayAskLock(true, locked), mayAskLock(false, remote({ asksLock: true })), mayAskLock(false, null), mayAskLock(false, { ...locked, machineLock: { ...VIEW, signedOut: true } })]).toEqual([false, false, false, false]);
    });
    it('Who has access reads its list again too, so it does not go on saying locked', async () => {
        const machine = { state: 'read', tynnUrl: VIEW.url, machine: { name: 'Studio PC', cloud: false, held: 'locked', role: null, authenticator: null, people: [], links: [] } };
        const read = vi.fn(async () => machine as never);
        await render(<WhoHasAccess api={{ read } as never} signedInAs="me@example.com" onSignIn={() => {}} workspaces={[]} />);
        expect(at('[data-access-held="locked"]')).not.toBeNull();
        const before = read.mock.calls.length;
        await focus();
        expect(read.mock.calls.length).toBe(before + 1);
    });
});

describe('Remote access, small things', () => {
    const NOW = Date.now(), iso = (ago: number) => new Date(NOW - ago).toISOString();
    it('a device’s times read as how long ago', () => {
        const paired = iso(3 * 86_400_000), html = renderToStaticMarkup(page(remote({ devices: [{ id: 'dev_1', label: 'Pixel 7', pairedAt: paired, lastSeenAt: iso(5 * 60_000 + 1_000), expiresAt: new Date(NOW + 80 * 86_400_000).toISOString() }] })));
        const row = html.slice(html.indexOf('data-device="dev_1"'));
        expect(row).toContain('Paired 3d ago');
        expect(row).toContain('seen 5m ago');
        expect(row).not.toContain(`paired ${paired}`);
        expect(row, 'the full time, on hover').toContain(`title="Paired ${new Date(paired).toLocaleString()}, last seen`);
    });
    it('Tailscale is connected as somebody only when a name is known', () => {
        const html = (self: object | null) => renderToStaticMarkup(page(remote({ tailscale: { installed: true, running: true, state: 'running', self, peers: [] } as never })));
        expect(html({ hostname: 'box', dnsName: 'box.tail.example', ip: null, online: true, os: 'linux' })).toMatch(/Connected as <span[^>]*>box\.tail\.example</);
        for (const self of [null, { hostname: '', dnsName: '', ip: null, online: true, os: 'linux' }]) {
            expect(html(self)).toMatch(/>Connected</);
            expect(html(self)).not.toContain('Connected as');
        }
    });
});
