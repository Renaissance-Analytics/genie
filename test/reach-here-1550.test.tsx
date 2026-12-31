// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTICE_INFO_MS } from '../src/core/genie-notices.js';
import { LOST_QUIET_MS, reachHere } from '../src/core/reach-here.js';
import { SETTINGS } from '../src/core/settings.js';
import { NOT_DRAWN } from '../src/core/settings-nav.js';
import { ConnectMenu } from '../src/renderer/components/ConnectMenu.js';
import { ReachCard } from '../src/renderer/components/ReachCard.js';
import { TitleBar, type TitleBarProps } from '../src/renderer/components/TitleBar.js';
import type { ActOutcome, FeatureAction, RemoteSection, TynnRelayState } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { useReach, type Reach } from '../src/renderer/use-reach.js';

/**
 * REMOTE ACCESS IS OFF, AND NOTHING SAID SO (Tynn #1550). A person signed in on two machines and neither could reach the other: the
 * switch is off until it is found in Settings. Genie offers it once, says that it worked only when the relay has the machine, and
 * after "Not now" keeps the way back in the list of workstations, without a warning.
 */
registerAppIcons();
const FROM = 'wss://relay.example/';
const machine = (over: Partial<RemoteSection> = {}, relay: TynnRelayState = { state: 'off' }): RemoteSection => ({
    host: 'Studio PC', url: null, unavailable: null, locked: false, pin: null, devices: [], connections: [], enabled: false, firewall: false,
    tynnWorkstation: { registered: true, host: 'https://tynn.example', workstationId: 'ws_1', role: 'pilot', relay }, ...over,
});

describe('where this machine stands', () => {
    it('off and never asked: offered; off and answered: off', () => {
        expect(reachHere(machine(), false)).toEqual({ kind: 'offer' });
        expect(reachHere(machine(), true)).toEqual({ kind: 'off' });
    });
    it('on: only the relay’s word makes it reachable', () => {
        const at = (relay: TynnRelayState) => reachHere(machine({ enabled: true }, relay), true);
        expect(at({ state: 'connecting' })).toEqual({ kind: 'starting' });
        expect(at({ state: 'off' })).toEqual({ kind: 'starting' });
        expect(at({ state: 'reachable', relay: FROM })).toEqual({ kind: 'reachable' });
        expect(at({ state: 'unavailable', reason: 'the relay refused' })).toEqual({ kind: 'failed', reason: 'the relay refused', retries: true });
    });
    it('on, and not reachable: said whatever the reason is, and whether Genie goes on by itself', () => {
        const at = (over: object, now?: number) => reachHere(machine({ enabled: true, tynnWorkstation: { ...machine().tynnWorkstation, ...over } as never }), true, now);
        const gone = (over: object) => reachHere(machine({ enabled: true, tynnWorkstation: { registered: false, reason: 'why', ...over } }), true);
        expect(at({ relay: { state: 'unavailable', reason: 'update Genie', last: true } })).toEqual({ kind: 'failed', reason: 'update Genie', retries: false });
        // Tynn did not even say what this machine is.
        expect(at({ role: null, relay: { state: 'unavailable', reason: 'no answer' } })).toEqual({ kind: 'failed', reason: 'no answer', retries: true });
        expect(gone({})).toEqual({ kind: 'failed', reason: 'why', retries: true });
        expect(gone({ removed: true })).toEqual({ kind: 'failed', reason: 'why', retries: false });
        expect(gone({ last: true })).toEqual({ kind: 'failed', reason: 'why', retries: false });
        expect(gone({ last: true, signIn: true })).toEqual({ kind: 'failed', reason: 'why', retries: false, signIn: true });
        // Lost for a moment is not said; for longer it is.
        const lost = { relay: { state: 'reconnecting', since: 1_000, reason: 'the relay closed the link' } };
        expect(at(lost, 1_000 + LOST_QUIET_MS - 1)).toEqual({ kind: 'starting' });
        expect(at(lost, 1_000 + LOST_QUIET_MS)).toEqual({ kind: 'failed', reason: 'the relay closed the link', retries: true });
    });
    it('CONTROL: off, signed out, locked, restricted or a cloud machine is not said to have failed', () => {
        const bad = { state: 'unavailable', reason: 'x' } as const, tynnWorkstation = { ...machine().tynnWorkstation, relay: bad } as never;
        expect(reachHere(machine({ tynnWorkstation }), true)).toEqual({ kind: 'off' });
        for (const over of [
            { tynnWorkstation: { registered: false, reason: 'sign in', signedOut: true } }, { tynnWorkstation, machineLock: {} }, { tynnWorkstation, neverLocks: true }, { tynnWorkstation, alwaysOn: true },
            { tynnWorkstation: { ...machine().tynnWorkstation, relay: bad, role: 'drone' } },
        ]) expect(reachHere(machine({ enabled: true, ...over } as never), true)).toEqual({ kind: 'none' });
    });
    it('nothing to offer: not signed in, not known yet, locked, restricted, a cloud machine', () => {
        const registered = machine().tynnWorkstation as { registered: true };
        for (const remote of [
            null, machine({ tynnWorkstation: null }), machine({ tynnWorkstation: { registered: false, reason: 'signed out' } }),
            machine({ tynnWorkstation: { ...registered, role: null } as never }), machine({ tynnWorkstation: { ...registered, role: 'drone' } as never }),
            machine({ neverLocks: true }), machine({ alwaysOn: true }), machine({ machineLock: { } as never }),
        ]) expect(reachHere(remote, false)).toEqual({ kind: 'none' });
    });
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); host.remove(); document.body.innerHTML = ''; });
const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const press = async (sel: string) => { await act(async () => { q(sel)!.click(); await Promise.resolve(); await Promise.resolve(); }); };
const card = () => q('[data-reach-card]')?.getAttribute('data-reach-card') ?? null;
const words = () => q('[data-reach-card]')?.textContent ?? '';

let reach: Reach | null = null;
function Rig(p: { remote: RemoteSection | null; asked: boolean; dnd?: boolean; run: ((a: FeatureAction) => Promise<ActOutcome>) | null; onSignIn?: (() => void) | undefined; bar?: boolean }) {
    reach = useReach(p.remote, { remote_access_asked: p.asked, do_not_disturb: p.dnd === true }, p.run);
    return reach?.card ? <ReachCard card={reach.card} reach={reach} onSignIn={p.onSignIn} onAction={p.run ?? (() => {})} barSignsIn={p.bar === true} /> : null;
}
function rig(first: { remote?: RemoteSection | null; asked?: boolean; dnd?: boolean; answer?: ActOutcome; own?: boolean; bar?: boolean } = {}) {
    const asked: FeatureAction[] = [];
    let went = 0;
    let at = { remote: first.remote === undefined ? machine() : first.remote, asked: first.asked ?? false, dnd: first.dnd ?? false, bar: first.bar ?? false };
    const run = async (a: FeatureAction): Promise<ActOutcome> => { asked.push(a); return first.answer ?? { ok: true }; };
    const draw = () => act(() => { root.render(<Rig {...at} run={first.own === false ? null : run} onSignIn={() => { went += 1; }} />); });
    draw();
    return { asked, went: () => went, now: (next: Partial<typeof at>) => { at = { ...at, ...next }; draw(); } };
}
const ON = { kind: 'settings.set', key: 'remote_access', value: true }, ASKED = { kind: 'settings.set', key: 'remote_access_asked', value: true };

describe('the offer', () => {
    it('names this machine and what turning it on gives', () => {
        rig();
        expect(card()).toBe('offer');
        expect(words()).toContain('Remote access is off');
        expect(words()).toContain('Reach Studio PC from your other workstations?');
        expect(words()).toContain('You are signed in to Tynn. Your workstations and their agents can then open Studio PC and write to its agents.');
        expect(reach?.mark).toBe(true);
    });
    it('Not now: kept on the host, the card and the header’s word go, the way back is this machine’s own row', async () => {
        const r = rig();
        await press('[data-action="reach-not-now"]');
        expect(r.asked).toEqual([ASKED]);
        r.now({ asked: true });
        expect(card()).toBeNull();
        expect(reach?.mark).toBe(false);
        expect(reach?.here.kind).toBe('off');
    });
    it('Not now that was refused says so and stays', async () => {
        rig({ answer: { ok: false, reason: 'the disk is full' } });
        await press('[data-action="reach-not-now"]');
        expect(card()).toBe('offer');
        expect(words()).toContain('the disk is full');
    });
    it('put away without an answer: the header’s word stays and opens it again', async () => {
        const r = rig();
        await press('[data-action="reach-close"]');
        expect(card()).toBeNull();
        expect(r.asked).toEqual([]);
        expect(reach?.mark).toBe(true);
        act(() => reach!.show());
        expect(card()).toBe('offer');
    });
    it('Do not disturb: the card waits, the header’s word is there', () => {
        const r = rig({ dnd: true });
        expect(card()).toBeNull();
        expect(reach?.mark).toBe(true);
        r.now({ dnd: false });
        expect(card()).toBe('offer');
    });
    it('a window that shows another machine, or may only look, has none of it', () => {
        rig({ own: false });
        expect(reach).toBeNull();
        expect(card()).toBeNull();
    });
});

describe('Turn on', () => {
    const on = (relay: TynnRelayState) => machine({ enabled: true }, relay);
    it('works, then says it is reachable once the relay has it, and goes by itself', async () => {
        const r = rig();
        await press('[data-action="reach-turn-on"]');
        expect(r.asked).toEqual([ON]);
        expect(card()).toBe('working');
        r.now({ remote: on({ state: 'connecting' }), asked: true });
        expect(card()).toBe('working');
        expect(words()).not.toContain('can now open');
        r.now({ remote: on({ state: 'reachable', relay: FROM }) });
        expect(card()).toBe('reachable');
        expect(words()).toContain('Studio PC is reachable');
        act(() => { vi.advanceTimersByTime(NOTICE_INFO_MS + 10); });
        expect(card()).toBeNull();
        expect(reach?.mark).toBe(false);
        // Losing the relay later opens no card by itself; the header says it.
        r.now({ remote: on({ state: 'unavailable', reason: 'gone' }) });
        expect(card()).toBeNull();
        expect(reach?.mark).toBe(true);
    });
    it('not reachable: the reason, which stays until it is closed, also while it is tried again', async () => {
        const r = rig();
        await press('[data-action="reach-turn-on"]');
        r.now({ remote: on({ state: 'unavailable', reason: 'the relay refused this machine' }), asked: true });
        expect(card()).toBe('failed');
        expect(words()).toContain('the relay refused this machine');
        r.now({ remote: on({ state: 'connecting' }) });
        act(() => { vi.advanceTimersByTime(10 * NOTICE_INFO_MS); });
        expect(card()).toBe('failed');
        await press('[data-action="reach-close"]');
        expect(card()).toBeNull();
    });
    it('not reachable, and the card is closed: the header says it until it is reachable, and opens the reason', async () => {
        const r = rig(), down = on({ state: 'unavailable', reason: 'the relay refused this machine' });
        await press('[data-action="reach-turn-on"]');
        r.now({ remote: down, asked: true });
        expect(reach?.mark).toBe(true);
        await press('[data-action="reach-close"]');
        expect(card()).toBeNull();
        expect(reach?.mark).toBe(true);
        act(() => reach!.show());
        expect(card()).toBe('failed');
        expect(words()).toContain('the relay refused this machine');
        r.now({ remote: on({ state: 'reachable', relay: FROM }) });
        expect(card()).toBe('reachable');
        expect(reach?.mark).toBe(false);
        act(() => { vi.advanceTimersByTime(NOTICE_INFO_MS + 10); });
        expect(card()).toBeNull();
        // The next time it is the header again, not a card.
        r.now({ remote: down });
        expect(card()).toBeNull();
        expect(reach?.mark).toBe(true);
    });
    it('not reachable from the start of the window: the header says it, with no card', () => {
        rig({ remote: on({ state: 'unavailable', reason: 'no answer' }), asked: true });
        expect(card()).toBeNull();
        expect(reach?.mark).toBe(true);
    });
    it('a link that is lost: said after a while, by itself, and not when it is back before', () => {
        const lost = () => on({ state: 'reconnecting', since: Date.now(), reason: 'the relay closed the link' });
        const r = rig({ remote: lost(), asked: true });
        act(() => { vi.advanceTimersByTime(LOST_QUIET_MS - 100); });
        expect(reach?.mark).toBe(false);
        r.now({ remote: on({ state: 'reachable', relay: FROM }) });
        act(() => { vi.advanceTimersByTime(LOST_QUIET_MS); });
        expect(reach?.mark).toBe(false);
        r.now({ remote: lost() });
        act(() => { vi.advanceTimersByTime(LOST_QUIET_MS); });
        expect(reach?.mark).toBe(true);
        act(() => reach!.show());
        expect(words()).toContain('the relay closed the link');
    });
    it('the sign-in to Tynn ended by itself: the header says it, and the reason has the way to sign in; then it is on its way, and reachable', async () => {
        const r = rig({ remote: machine({ enabled: true, tynnWorkstation: { registered: false, reason: 'Signed out of Tynn.', last: true, signIn: true } }), asked: true });
        expect(card()).toBeNull();
        expect(reach?.mark).toBe(true);
        act(() => reach!.show());
        expect(words()).toContain('Signed out of Tynn.');
        expect(q('[data-reach-next]')).toBeNull();
        expect(q('[data-action="reach-turn-on"]')).toBeNull();
        await press('[data-action="reach-sign-in"]');
        expect(r.asked).toEqual([{ kind: 'integrations.tynnSignIn' }]);
        expect(r.went()).toBe(1);
        expect(card()).toBe('failed');
        r.now({ remote: on({ state: 'connecting' }) });
        expect(card()).toBe('working');
        expect(reach?.mark).toBe(false);
        r.now({ remote: on({ state: 'reachable', relay: FROM }) });
        expect(card()).toBe('reachable');
    });
    it('one Sign in on a page: while the bar at the top has it, the card says in one line what is not possible; the bar closed, the button is back', async () => {
        const r = rig({ remote: machine({ enabled: true, tynnWorkstation: { registered: false, reason: 'Signed out of Tynn.', last: true, signIn: true } }), asked: true, bar: true });
        act(() => reach!.show());
        expect(q('[data-reach-reason]')?.textContent).toBe('Signed out of Tynn: your other workstations and their agents cannot open it until you sign in again.');
        expect(q('[data-action="reach-sign-in"]')).toBeNull();
        r.now({ bar: false });
        expect(q('[data-reach-reason]')?.textContent).toBe('Signed out of Tynn.');
        await press('[data-action="reach-sign-in"]');
        expect([r.asked, r.went()]).toEqual([[{ kind: 'integrations.tynnSignIn' }], 1]);
    });
    it('the button is the one press of the bar and of the page: under way in one it is under way in all', () => {
        const card = readFileSync('src/renderer/components/ReachCard.tsx', 'utf8');
        expect(card).toMatch(/<ActButton[^>]*data-action="reach-sign-in" ask=[{][{] kind: 'integrations[.]tynnSignIn' [}][}]/);
    });
    it('CONTROL: the bar changes no other reason', () => {
        rig({ remote: on({ state: 'unavailable', reason: 'busy' }), asked: true, bar: true });
        act(() => reach!.show());
        expect(q('[data-reach-reason]')?.textContent).toBe('busy');
    });
    it('CONTROL: another reason offers no sign-in', () => {
        rig({ remote: on({ state: 'unavailable', reason: 'busy' }), asked: true });
        act(() => reach!.show());
        expect(card()).toBe('failed');
        expect(q('[data-action="reach-sign-in"]')).toBeNull();
    });
    it('says what happens next: Genie tries again by itself, only when it does', async () => {
        const next = () => q('[data-reach-next]')?.textContent ?? null;
        const r = rig();
        await press('[data-action="reach-turn-on"]');
        r.now({ remote: on({ state: 'unavailable', reason: 'busy' }), asked: true });
        expect(next()).toBe('Genie tries again by itself.');
        r.now({ remote: on({ state: 'unavailable', reason: 'This Genie is too old for Tynn. Update Genie to keep using Tynn.', last: true }) });
        expect(words()).toContain('Update Genie');
        expect(next()).toBeNull();
    });
    it('it got through after all: reachable takes the reason’s place', async () => {
        const r = rig();
        await press('[data-action="reach-turn-on"]');
        r.now({ remote: on({ state: 'unavailable', reason: 'not yet' }), asked: true });
        r.now({ remote: on({ state: 'reachable', relay: FROM }) });
        expect(card()).toBe('reachable');
    });
    it('refused by the host: why, and Turn on again', async () => {
        const r = rig({ answer: { ok: false, reason: 'the settings could not be written' } });
        await press('[data-action="reach-turn-on"]');
        expect(card()).toBe('failed');
        expect(words()).toContain('the settings could not be written');
        expect(q('[data-reach-next]')).toBeNull();
        // Chosen to be off before, and still off: no word in the header.
        r.now({ asked: true });
        expect(card()).toBe('failed');
        expect(reach?.mark).toBe(false);
        await press('[data-action="reach-turn-on"]');
        expect(r.asked).toHaveLength(2);
    });
    it('Tynn took the registration away meanwhile: said, never working for ever', async () => {
        const r = rig();
        await press('[data-action="reach-turn-on"]');
        r.now({ remote: machine({ enabled: true, tynnWorkstation: { registered: false, reason: 'this machine was removed from Tynn' } }), asked: true });
        expect(card()).toBe('failed');
        expect(words()).toContain('this machine was removed from Tynn');
    });
});

describe('the header', () => {
    const bar = (reachable: TitleBarProps['reach']) => {
        const props = { route: 'genie://dashboard', workstation: { name: 'Studio PC', healthy: true }, onNavigate: () => {}, onOpenPalette: () => {}, platform: 'generic', update: null, gapps: { apps: [] }, reach: reachable } as unknown as TitleBarProps;
        act(() => { root.render(<TitleBar {...props} />); });
    };
    it('says "Not reachable" while the offer waits, at the right, and opens it', async () => {
        const onShow = vi.fn();
        bar({ onShow });
        const b = q('[data-title-end] [data-action="reach-show"]')!;
        expect(b.textContent).toContain('Not reachable');
        // no-drag on the button itself (Tynn #686), else the window's drag takes the click.
        expect(b.className).toContain('[-webkit-app-region:no-drag]');
        await press('[data-action="reach-show"]');
        expect(onShow).toHaveBeenCalledTimes(1);
    });
    it('CONTROL: answered, it is not there', () => { bar(undefined); expect(q('[data-action="reach-show"]')).toBeNull(); });
});

describe('this machine’s own row, on top of the list', () => {
    const menu = (here: { host: string; at: ReturnType<typeof reachHere>; onTurnOn: () => void }) => {
        act(() => { root.render(<ConnectMenu here={here} workstations={{ ok: true, workstations: [{ id: 'ws_2', name: 'Loft PC', active: true, connectable: true, local: true, source: 'owner', mine: true, online: true }] }} onOpenWorkstation={() => {}} onOpenSurface={() => {}} />); });
    };
    it('off: said, with Turn on, before the others', async () => {
        const onTurnOn = vi.fn();
        menu({ host: 'Studio PC', at: { kind: 'off' }, onTurnOn });
        const own = q('[data-this-workstation]')!;
        expect(own.textContent).toContain('Studio PC');
        expect(own.textContent).toContain('This computer: not reachable from your other workstations');
        expect(own.compareDocumentPosition(q('[data-tynn-workstation-row="ws_2"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await press('[data-this-workstation] [data-action="reach-turn-on"]');
        expect(onTurnOn).toHaveBeenCalledTimes(1);
    });
    it('on its way, and why not', () => {
        menu({ host: 'Studio PC', at: { kind: 'starting' }, onTurnOn: () => {} });
        expect(q('[data-this-workstation]')!.textContent).toContain('Connecting to Tynn');
        expect(q('[data-this-workstation] [data-action="reach-turn-on"]')).toBeNull();
        menu({ host: 'Studio PC', at: { kind: 'failed', reason: 'the relay refused', retries: true }, onTurnOn: () => {} });
        expect(q('[data-this-workstation]')!.textContent).toContain('This computer: not reachable. the relay refused. Genie tries again by itself.');
    });
    it('CONTROL: reachable, or nothing to say, there is no such row', () => {
        for (const at of [{ kind: 'reachable' }, { kind: 'none' }] as const) { menu({ host: 'Studio PC', at, onTurnOn: () => {} }); expect(q('[data-this-workstation]')).toBeNull(); }
    });
});

describe('that it was asked is kept on the host', () => {
    it('a setting of this machine, false at first, drawn nowhere', () => {
        expect(SETTINGS.find((s) => s.key === 'remote_access_asked')).toMatchObject({ scope: 'host', type: 'boolean', default: false, hidden: true });
        expect(NOT_DRAWN).toContain('remote_access_asked');
    });
});

describe('wired', () => {
    const read = (p: string) => readFileSync(`src/${p}`, 'utf8').replace(/\r\n/g, '\n');
    it('the window: its own machine only, the card in the column, the header and the list', () => {
        expect(read('renderer/App.tsx')).toMatch(/useReach\(features\.remote, features\.settings\.values, remote\.bound === null && remote\.state\?\.connected !== true && resolvedBridge \? featureAct : null\)/);
        const shell = read('renderer/Shell.tsx');
        expect(shell).toMatch(/<ReachCard [^>]*barSignsIn=[{]tynnEnded[.]shown[}]/);
        expect(shell).toMatch(/reach=\{reach\?\.mark/);
    });
    it('the host: the agents’ list has the same words as the person’s', () => {
        const genie = read('main/genie-host.ts');
        expect(genie).toContain('notReachableWords(');
        expect(genie).toContain('tooOld: (id) => crossStation.tooOld(id)');
        expect(genie).toContain('away: () => crossStation.away()');
    });
});
