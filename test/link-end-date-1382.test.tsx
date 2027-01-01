// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linkEnds, linksOf, linkTitle } from '../src/core/who-has-access.js';
import { momentDay } from '../src/renderer/day.js';
import { connectableWorkstations } from '../src/main/tynn-network.js';
import { ConnectMenu, LINK_RECHECK_MS } from '../src/renderer/components/ConnectMenu.js';
import { forgetLinkMachines, knownHosts, rememberWorkstation } from '../src/renderer/remote-session.js';

/**
 * A SHARE LINK'S MACHINE, AS TYNN SAYS IT SINCE ITS LINKS LAST (Tynn #1382). Since Tynn #1319 no access is for one visit, so
 * `session_only` is always false, and that a link let this person in is said by `share_origin: 'link'` alone. A Tynn before that
 * says `session_only: true` and may say no origin. Both are a share link's machine here, in everything Genie does with one.
 */

const DAY = 86_400_000;
const END = new Date(new Date().getFullYear() + 1, 0, 16, 17).toISOString();
const SAID = `until Jan 16, ${new Date().getFullYear() + 1}`;
/** One row of `GET /workstations/connectable` with every field Tynn sends (WorkstationController, #1319), for the person a link let in. */
const NOW_ROW = {
    id: 'ws_link', name: 'Harbour desk', status: 'active', is_local: true, role: 'drone', relay_endpoint: 'wss://relay.example', connectable: true, capability: 'control', scopes: ['workspace:design'],
    source: 'share', registered_by_you: false, share_origin: 'link', access_until: END, session_only: false, online: true,
};
/** The same machine from a Tynn where a link is good for one visit. */
const BEFORE_ROW = { id: 'ws_link', name: 'Harbour desk', status: 'active', is_local: true, connectable: true, source: 'share', registered_by_you: false, session_only: true, online: true };
const OWN_ROW = { ...NOW_ROW, id: 'ws_mine', name: 'Workbench', role: 'pilot', source: 'owner', registered_by_you: true, share_origin: null, access_until: null };
const TYNNS: [string, object][] = [['Tynn now', NOW_ROW], ['a Tynn before #1319', BEFORE_ROW]];

const listed = async (...rows: object[]) => {
    const r = await connectableWorkstations(async () => ({ ok: true, status: 200, json: async () => ({ workstations: rows }) }), new Set());
    if (!r.ok) throw new Error(r.reason);
    return r;
};
const one = async (row: object) => (await listed(row)).workstations[0];

let root: Root, box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); vi.useRealTimers(); });
const draw = async (rows: object[], props: Partial<Parameters<typeof ConnectMenu>[0]> = {}) => { const list = await listed(...rows); await act(async () => { root.render(<ConnectMenu workstations={list} onOpenSurface={() => {}} onOpenWorkstation={() => {}} {...props} />); }); };
const rowIn = (group: string) => box.querySelector(`[data-tynn-workstations="${group}"] [data-tynn-workstation-row="ws_link"]`);
const words = () => (box.querySelector('[data-tynn-workstation-row="ws_link"]')?.textContent ?? '').replace(/\s+/g, ' ');
const opens = () => box.querySelector('[data-tynn-workstation-row="ws_link"] [data-action="open-workstation"]') !== null;

describe('the machine list, from Tynn’s own answer', () => {
    it('it is a share link’s machine, with the day the link ends', async () => {
        expect(await one(NOW_ROW)).toEqual({ id: 'ws_link', name: 'Harbour desk', active: true, connectable: true, local: true, source: 'share', mine: false, online: true, sessionOnly: true, accessUntil: END });
        await draw([OWN_ROW, NOW_ROW]);
        expect(rowIn('shared')).not.toBeNull();
        expect(rowIn('yours')).toBeNull();
        expect([words(), opens()]).toEqual([expect.stringContaining(SAID), true]);
    });

    it('a link with no end lasts until its owner ends it, and that is said', async () => {
        expect(await one({ ...NOW_ROW, access_until: null })).toMatchObject({ sessionOnly: true, accessUntil: null });
        await draw([{ ...NOW_ROW, access_until: null }]);
        expect(words()).toContain('until its owner ends it');
    });

    it('CONTROL: from a Tynn before #1319 it is one too, with no day, because none was said', async () => {
        const row = await one(BEFORE_ROW);
        expect(row).toMatchObject({ sessionOnly: true, mine: false });
        expect(row).not.toHaveProperty('accessUntil');
        await draw([BEFORE_ROW]);
        expect([words().includes('until'), opens()]).toEqual([false, true]);
    });

    it.each(TYNNS)('never one of the person’s own, even on a row that says owner (%s)', async (_name, row) => {
        expect(await one({ ...row, source: 'owner', registered_by_you: true })).toMatchObject({ sessionOnly: true, mine: false });
    });

    it('CONTROL: your own machine, a member’s share and an invitation are no link, whatever end they have', async () => {
        const { workstations } = await listed(OWN_ROW, { ...NOW_ROW, id: 'a', share_origin: 'member' }, { ...NOW_ROW, id: 'b', share_origin: 'invite' }, { ...NOW_ROW, id: 'c', share_origin: undefined });
        expect(workstations.map((w) => [w.id, w.mine, 'sessionOnly' in w, 'accessUntil' in w])).toEqual([['ws_mine', true, false, false], ['a', false, false, false], ['b', false, false, false], ['c', false, false, false]]);
    });
});

describe('a link that is over, or a machine that cannot be opened now', () => {
    it('over: Tynn no longer lists it, and it leaves at the next question, which is asked while it is shown', async () => {
        vi.useFakeTimers();
        const recheck = vi.fn();
        await draw([OWN_ROW, NOW_ROW], { onRecheck: recheck });
        await act(async () => { await vi.advanceTimersByTimeAsync(LINK_RECHECK_MS + 10); });
        expect(recheck).toHaveBeenCalledOnce();
        await draw([OWN_ROW], { onRecheck: recheck });
        expect(rowIn('shared')).toBeNull();
        await act(async () => { await vi.advanceTimersByTimeAsync(LINK_RECHECK_MS * 3); });
        expect(recheck).toHaveBeenCalledOnce();
    });

    it('locked by its owner: the link still lasts, so it stays with its day, and there is no Open', async () => {
        await draw([{ ...NOW_ROW, status: 'locked', connectable: false }]);
        expect([words(), opens()]).toEqual([expect.stringMatching(/until Jan 16.*not active$/), false]);
    });

    it('nothing to reach it by: said as that, not as "not shared with you"', async () => {
        await draw([{ ...NOW_ROW, connectable: false }]);
        expect([words(), opens()]).toEqual([expect.stringMatching(/until Jan 16.*cannot be opened now$/), false]);
    });

    it('CONTROL: a share that is no link keeps its words', async () => {
        await draw([{ ...NOW_ROW, share_origin: 'member', connectable: false }]);
        expect(words()).toMatch(/not shared with you$/);
    });

    it('CONTROL: from a Tynn before #1319 one that cannot be opened is over, and is not listed, with an origin or without', async () => {
        expect((await listed({ ...BEFORE_ROW, connectable: false }, { ...BEFORE_ROW, id: 'b', share_origin: 'link', connectable: false })).workstations).toEqual([]);
    });
});

describe('the machines remembered on this device', () => {
    const storage = () => { const kept = new Map<string, string>(); return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } } as unknown as Storage; };
    const urls = (hosts: ReturnType<typeof knownHosts>) => hosts.list().map((h) => h.url).sort();

    it.each(TYNNS)('one a link let this person into is never among them, and one that got there is taken out (%s)', async (_name, row) => {
        const hosts = knownHosts(storage());
        await rememberWorkstation(hosts, () => listed(OWN_ROW, row), { id: 'ws_link', name: 'Harbour desk', at: 1 });
        await rememberWorkstation(hosts, () => listed(OWN_ROW, row), { id: 'ws_mine', name: 'Workbench', at: 1 });
        expect(urls(hosts)).toEqual(['relay:ws_mine']);
        hosts.noteConnected('relay:ws_link', 'Harbour desk', 2);
        forgetLinkMachines(hosts, await listed(OWN_ROW, row));
        expect(urls(hosts)).toEqual(['relay:ws_mine']);
    });
});

describe('the owner’s side, from the answer a real Tynn gave (#1319)', () => {
    const link = (over: object) => ({
        id: '01matxyf8zzgtvte03fgdcyqt3', email: null, capability: 'control', scopes: ['workspace:design'], all_workspaces: false, workspace_ids: ['design'], site_permissions: [], expires_at: '2027-01-16T17:00:00+00:00',
        created_at: '2026-12-27T05:00:35+00:00', claimed: true, state: 'claimed', claimed_by: { id: '66', name: 'Ines Okafor', email: 'ines@example.com' }, claimed_at: '2026-12-25T05:00:36+00:00', last_seen_at: null, ended_at: null, cancelled_at: null, ...over,
    });
    it('CONTROL: each link with who has it and until when; one that is over is nobody’s access', () => {
        const links = linksOf([
            link({ id: 'a', expires_at: null, state: 'connected', claimed_by: { id: '67', name: 'Noor Haddad', email: 'noor@example.com' }, last_seen_at: '2026-12-27T05:00:36+00:00' }),
            link({ id: 'b' }), link({ id: 'c', claimed: false, state: 'unclaimed', claimed_by: null, claimed_at: null }),
            link({ id: 'd', state: 'ended', ended_at: '2026-12-27T04:00:36+00:00' }), link({ id: 'e', state: 'cancelled', ended_at: '2026-12-27T05:00:36+00:00', cancelled_at: '2026-12-27T05:00:36+00:00' }),
        ]);
        const at = new Date(Date.parse('2027-01-16T17:00:00Z') - DAY);
        expect(links.map((l) => [l.id, linkTitle(l), linkEnds(momentDay(l.endsAt, { now: at }))])).toEqual([['a', 'In use by Noor Haddad', 'until you end it'], ['b', 'Opened by Ines Okafor', 'ends Jan 16'], ['c', 'Not opened yet', 'ends Jan 16']]);
    });
});
