import { describe, expect, it } from 'vitest';
import { connectableWorkstations } from '../src/main/tynn-network.js';
import { workstationOpenFrom } from '../src/core/tynn-sign-in.js';

/**
 * A machine reached by a share LINK is a pass for one visit (Tynn #724; security: a redeemed link is never a durable share).
 * Since Tynn #1299 it is LISTED while Tynn says it can be opened, marked `sessionOnly`: before, a person who closed the
 * window had no way back to it but the link. It is never one of the account's own machines (`mine`), whatever else the row
 * says: that is what mail between a person's own machines goes by (genie-host.ts `stations`).
 */

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const listed = async (rows: unknown[], thisMachine: ReadonlySet<string> = new Set()) => {
    const result = await connectableWorkstations(async () => json(200, { workstations: rows }), thisMachine);
    if (!result.ok) throw new Error(result.reason);
    return result.workstations;
};
const link = { id: 'ws_link', name: 'Studio desk', status: 'active', is_local: true, connectable: true, source: 'share', share_origin: 'link', session_only: true, registered_by_you: false, online: true };

describe('a share link’s machine is listed while its visit lasts (Tynn #1299)', () => {
    it('it is listed, marked as a pass, and not one of the account’s own', async () => {
        expect(await listed([link])).toEqual([{ id: 'ws_link', name: 'Studio desk', active: true, connectable: true, local: true, source: 'share', mine: false, online: true, sessionOnly: true }]);
    });

    it('it is never the account’s own, even on a row that says owner and registered by this account', async () => {
        expect((await listed([{ ...link, source: 'owner', registered_by_you: true }]))[0]).toMatchObject({ sessionOnly: true, mine: false });
    });

    it.each([
        ['Tynn no longer lists it as one to open', { connectable: false }],
        ['Tynn does not say it can be opened', { connectable: undefined }],
        ['the visit is over: no entitlement is left', { source: null, connectable: false }],
    ])('%s: it is gone', async (_name, change) => {
        expect(await listed([{ ...link, ...change }])).toEqual([]);
    });

    it('never this machine itself', async () => {
        expect(await listed([link], new Set(['ws_link']))).toEqual([]);
    });

    it('CONTROL: your own machine, a durable share and an older Tynn that does not say are listed and are no pass', async () => {
        const rows = await listed([
            { id: 'ws_mine', name: 'mine', status: 'active', is_local: true, connectable: true, source: 'owner', registered_by_you: true, share_origin: null, session_only: false },
            { id: 'ws_invite', name: 'invited', status: 'active', is_local: true, connectable: true, source: 'share', share_origin: 'invite', session_only: false },
            { id: 'ws_old', name: 'old tynn', status: 'active', is_local: true, connectable: true, source: 'share' },
            // One that is not a pass stays listed when it cannot be opened now, as before.
            { id: 'ws_shut', name: 'shut', status: 'active', is_local: true, connectable: false, source: 'share', session_only: false },
        ]);
        expect(rows.map((w) => [w.id, w.mine, 'sessionOnly' in w])).toEqual([['ws_mine', true, false], ['ws_invite', false, false], ['ws_old', false, false], ['ws_shut', false, false]]);
    });
});

describe('the handoff link opens the whole workstation or one workspace', () => {
    it('a whole-workstation link (no workspace) is a workstation link', () => {
        expect(workstationOpenFrom('genie://workstation/open?id=ws_01abc&name=AlphaR')).toEqual({ id: 'ws_01abc', workspace: null, name: 'AlphaR' });
    });
});
