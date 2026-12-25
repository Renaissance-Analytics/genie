import { describe, expect, it } from 'vitest';
import { ActiveOutService, type AccountRoom, type ActiveOut } from '../src/core/active-out.js';

/**
 * "NO ACCOUNT HAS ROOM" IS SAID ON STALE READINGS (Tynn #807; the owner, 2026-12-17: the active account hit its limit, Genie said
 * no account had room and did not switch; he opened the Accounts tab, which reads every account's usage again, and THEN it
 * switched to an account that had room). Whether an account has room comes from its last reading, and only the Accounts panel
 * asked for new ones. So before "no room" can stand, the other accounts' usage is read again (under the probes' own 15-min
 * rules), and the fresh reading, arriving like any other, decides again: under Switch it switches with nobody opening a panel.
 */

const NOW = Date.UTC(2026, 11, 17, 17, 0, 0);
const RESET = NOW + 3 * 24 * 3_600_000;
const known = [
    { id: 'acct_a', provider: 'claude', label: 'Account 1', payment: 'subscription' as const },
    { id: 'acct_b', provider: 'claude', label: 'Account 2', payment: 'subscription' as const },
    { id: 'acct_c', provider: 'claude', label: 'Account 3', payment: 'subscription' as const },
];

const world = (choice: 'ask' | 'switch', start: Record<string, AccountRoom>, held = true) => {
    const rooms: Record<string, AccountRoom> = { ...start };
    const switched: string[] = [];
    const told: Array<ActiveOut | null> = [];
    const asked: string[][] = [];
    let active = 'acct_a';
    const s = new ActiveOutService({
        providers: () => ['claude'], known: () => known, activeId: () => active, room: (id) => rooms[id] ?? { state: 'unknown' }, choice: () => choice,
        heldOnActive: () => held,
        switchTo: async (id) => { switched.push(id); active = id; return { ok: true }; },
        tell: (_provider, out) => { told.push(out); },
        readUsage: (_provider, ids) => { asked.push([...ids]); },
    });
    return { s, rooms, switched, told, asked };
};

const STALE: Record<string, AccountRoom> = {
    acct_a: { state: 'spent', resetsAtMs: RESET },
    // Account 2's last reading was spent, but its window has since reset; Account 3 was never read.
    acct_b: { state: 'spent', resetsAtMs: NOW - 60_000 },
    acct_c: { state: 'unknown' },
};

describe('ActiveOutService: "no room" asks for the other accounts\' usage again (Tynn #807)', () => {
    it('with no other account showing room, every other account of the provider is read again', async () => {
        const w = world('switch', STALE);
        await w.s.check();
        expect(w.told.at(-1)).toMatchObject({ kind: 'no-room' });
        expect(w.asked).toEqual([['acct_b', 'acct_c']]);
    });

    it('the fresh reading decides again: under Switch it switches, with no Accounts panel opened', async () => {
        const w = world('switch', STALE);
        await w.s.check();
        // The probe's reading arrives (the host's headroom feed calls check() on every reading).
        w.rooms['acct_b'] = { state: 'room', leftPct: 80 };
        await w.s.check();
        expect(w.switched).toEqual(['acct_b']);
        expect(w.told.at(-1)).toMatchObject({ kind: 'switch', other: { id: 'acct_b' } });
    });

    it('CONTROL: another account already shows room, nothing is read again', async () => {
        const w = world('switch', { ...STALE, acct_c: { state: 'room', leftPct: 40 } });
        await w.s.check();
        expect(w.switched).toEqual(['acct_c']);
        expect(w.asked).toEqual([]);
    });

    it('CONTROL: no agent held on the active account, nothing is read again', async () => {
        const w = world('switch', STALE, false);
        await w.s.check();
        expect(w.asked).toEqual([]);
    });
});
