// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectDialog, ConnectMenu, LINK_RECHECK_MS } from '../src/renderer/components/ConnectMenu.js';
import { ConnectRemote } from '../src/renderer/components/FeatureSurfaces.js';
import type { TynnWorkstationList, TynnWorkstationRow } from '../src/renderer/relay-transport.js';
import { forgetLinkMachines, knownHosts, rememberWorkstation } from '../src/renderer/remote-session.js';

/** A SHARE LINK'S MACHINE ON THE LIST (Tynn #1299): opened from there, gone when the visit is over, never remembered. */

const machine = (over: Partial<TynnWorkstationRow> = {}): TynnWorkstationRow => ({ id: 'ws_link', name: 'Studio desk', active: true, connectable: true, local: true, source: 'share', mine: false, online: true, sessionOnly: true, ...over });
const own = machine({ id: 'ws_mine', name: 'Workbench', source: 'owner', mine: true, sessionOnly: undefined });
const of = (...workstations: TynnWorkstationRow[]): TynnWorkstationList => ({ ok: true, workstations });

let root: Root; let box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); vi.useRealTimers(); });
const draw = (workstations: TynnWorkstationList, props: Partial<Parameters<typeof ConnectMenu>[0]> = {}) => act(async () => { root.render(<ConnectMenu workstations={workstations} onOpenSurface={() => {}} {...props} />); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('in the machine list', () => {
    it('it stands under Shared with you, and Open opens that machine', async () => {
        const opened: string[] = [];
        await draw(of(own, machine()), { onOpenWorkstation: (w) => { opened.push(w.id); } });
        expect(box.querySelector('[data-tynn-workstations="shared"] [data-tynn-workstation-row="ws_link"]')).not.toBeNull();
        expect(box.querySelector('[data-tynn-workstations="yours"] [data-tynn-workstation-row="ws_link"]')).toBeNull();
        await act(async () => { box.querySelector<HTMLElement>('[data-tynn-workstation-row="ws_link"] [data-action="open-workstation"]')!.click(); });
        expect(opened).toEqual(['ws_link']);
    });

    it('while it is shown, Tynn is asked again, so it leaves when the visit is over', async () => {
        const recheck = vi.fn();
        await draw(of(own, machine()), { onRecheck: recheck });
        await wait(LINK_RECHECK_MS * 2 + 10);
        expect(recheck).toHaveBeenCalledTimes(2);
        // Tynn no longer lists it: the row is gone, and nothing is asked any more.
        await draw(of(own), { onRecheck: recheck });
        expect(box.querySelector('[data-tynn-workstation-row="ws_link"]')).toBeNull();
        await wait(LINK_RECHECK_MS * 3);
        expect(recheck).toHaveBeenCalledTimes(2);
    });

    it('a list drawn anew by each answer does not put the next question off', async () => {
        const recheck = vi.fn();
        for (let n = 0; n < 8; n += 1) { await draw(of(own, machine()), { onRecheck: () => { recheck(); } }); await wait(LINK_RECHECK_MS / 4); }
        expect(recheck).toHaveBeenCalledTimes(2);
    });

    it('closed, it asks no more; and with no such machine it never asks', async () => {
        const recheck = vi.fn();
        await draw(of(own, machine({ sessionOnly: undefined })), { onRecheck: recheck });
        await wait(LINK_RECHECK_MS * 3);
        expect(recheck).not.toHaveBeenCalled();
        await draw(of(machine()), { onRecheck: recheck });
        await act(async () => { root.render(null); });
        await wait(LINK_RECHECK_MS * 3);
        expect(recheck).not.toHaveBeenCalled();
    });
});

describe('in Connect to another machine', () => {
    it('Tynn is asked again as it opens, and while such a machine is on its list', async () => {
        const recheck = vi.fn(); const refresh = vi.fn();
        const list = of(own, machine());
        await act(async () => { root.render(<ConnectDialog mode="other" onClose={() => {}} workstations={list} onOpenSurface={() => {}} onSwitch={() => {}} onRefresh={refresh} onRecheck={recheck}
            other={<ConnectRemote state={null} remembered={[]} onConnect={() => {}} onDisconnect={() => {}} tynnWorkstations={list} onRecheck={recheck} />} />); });
        expect(recheck).toHaveBeenCalledTimes(1);
        expect(document.querySelector('[data-connect-other] [data-tynn-workstations="shared"] [data-tynn-workstation-row="ws_link"]')).not.toBeNull();
        await wait(LINK_RECHECK_MS + 10);
        expect(recheck).toHaveBeenCalledTimes(2);
        // The share link's own form shows no list, so it asks nothing.
        await act(async () => { root.render(null); });
        await act(async () => { root.render(<ConnectDialog mode="link" onClose={() => {}} workstations={list} onOpenSurface={() => {}} onSwitch={() => {}} onRefresh={refresh} onRecheck={recheck} />); });
        expect(recheck).toHaveBeenCalledTimes(2);
        expect(refresh).not.toHaveBeenCalled();
    });
});

describe('the machines remembered on this device', () => {
    const storage = () => { const kept = new Map<string, string>(); return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } } as unknown as Storage; };
    const urls = (hosts: ReturnType<typeof knownHosts>) => hosts.list().map((h) => h.url);
    const seen = (id: string) => ({ id, name: 'Studio desk', at: 1_000 });

    it('one reached by a share link is not among them', async () => {
        const hosts = knownHosts(storage());
        await rememberWorkstation(hosts, async () => of(own, machine()), seen('ws_link'));
        expect(urls(hosts)).toEqual([]);
    });

    it.each<[string, () => Promise<TynnWorkstationList>]>([
        ['Tynn cannot be asked', async () => ({ ok: false, reason: 'no answer' })],
        ['asking fails', async () => { throw new Error('gone'); }],
        ['Tynn does not list it', async () => of(own)],
    ])('not known what it is (%s): not remembered', async (_name, list) => {
        const hosts = knownHosts(storage());
        await rememberWorkstation(hosts, list, seen('ws_link'));
        expect(urls(hosts)).toEqual([]);
    });

    it('CONTROL: your own workstation and one shared for good are remembered, as before', async () => {
        const hosts = knownHosts(storage());
        await rememberWorkstation(hosts, async () => of(own), seen('ws_mine'));
        await rememberWorkstation(hosts, async () => of(machine({ sessionOnly: undefined })), seen('ws_link'));
        expect(urls(hosts).sort()).toEqual(['relay:ws_link', 'relay:ws_mine']);
    });

    it('one an earlier Genie remembered is taken out once Tynn says what it is; the others stay', () => {
        const hosts = knownHosts(storage());
        for (const url of ['relay:ws_link', 'relay:ws_mine', 'wss://studio:7421/genie']) hosts.noteConnected(url, null, 1);
        forgetLinkMachines(hosts, { ok: false });
        expect(urls(hosts)).toHaveLength(3);
        forgetLinkMachines(hosts, of(own, machine()));
        expect(urls(hosts).sort()).toEqual(['relay:ws_mine', 'wss://studio:7421/genie']);
    });
});
