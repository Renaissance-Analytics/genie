import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { notReachableWords } from '../src/core/not-reachable.js';
import { stationLinkOver } from '../src/main/cross-station-link.js';
import { saysTooOld } from '../src/main/cross-station-host.js';
import { hostOwnerOps, type HostOwnerSources } from '../src/main/host-owner-ops.js';
import { connectableWorkstations } from '../src/main/tynn-network.js';
import { TynnWorkstationRows } from '../src/renderer/components/ConnectMenu.js';
import type { TynnWorkstationRow } from '../src/renderer/relay-transport.js';
import { markupText } from './helpers/markup-text.js';

/**
 * WHY ONE OF YOUR WORKSTATIONS CANNOT BE REACHED (Tynn #1574). The list showed every machine that is not connected the same way: a
 * hollow dot and an Open that ended in "not connected". Its owner is told what it is and what to do, and on which machine; what
 * Tynn does not know is said as not known. Someone it is shared with reads none of it.
 */
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const RAW = { id: 'ws_loft', name: 'Loft PC', status: 'active', is_local: true, connectable: true, source: 'owner', registered_by_you: true, online: false };
const read = async (over: object) => {
    const r = await connectableWorkstations(async () => json(200, { workstations: [{ ...RAW, ...over }] }), new Set());
    return r.ok ? r.workstations[0]! : null;
};

describe('what Tynn says of it is read for this account’s own machines only', () => {
    it('the three reasons', async () => {
        for (const why of ['signed_out', 'remote_access_off', 'not_running'] as const) expect((await read({ not_reachable: why }))?.notReachable).toBe(why);
    });
    it('nothing Genie does not know becomes a reason', async () => {
        for (const why of ['something_new', '', 3, { a: 1 }, null, undefined]) expect(await read({ not_reachable: why })).not.toHaveProperty('notReachable');
    });
    it('a machine shared with you: never, whatever the answer carries', async () => {
        expect(await read({ not_reachable: 'signed_out', source: 'share', registered_by_you: false })).not.toHaveProperty('notReachable');
        expect(await read({ not_reachable: 'signed_out', registered_by_you: false })).not.toHaveProperty('notReachable');
        expect(await read({ not_reachable: 'signed_out', share_origin: 'link' })).not.toHaveProperty('notReachable');
    });
});

const LOFT = { name: 'Loft PC', local: true, mine: true, online: false as boolean | null };
describe('the words name the machine to go to', () => {
    it.each([
        [{ notReachable: 'remote_access_off' as const }, 'Remote access is off. Turn it on in Genie on Loft PC.'],
        [{ notReachable: 'not_running' as const }, 'Genie is not running there.'],
        [{ notReachable: 'signed_out' as const }, 'Signed out of Tynn. Sign in with Genie on Loft PC.'],
        [{ notReachable: 'signed_out' as const, local: false }, 'Signed out of Tynn.'],
        [{ online: true, tooOld: true }, 'Too old to connect. Update Genie on Loft PC.'],
        // An older Genie does not report it: only what is known, never a guess.
        [{}, 'Genie is not reachable there.'],
    ])('%o', (over, words) => { expect(notReachableWords({ ...LOFT, ...over })).toBe(words); });

    it('one that is connected, or of which it is not known, says nothing', () => {
        expect(notReachableWords({ ...LOFT, online: true, notReachable: 'not_running' })).toBeNull();
        expect(notReachableWords({ ...LOFT, online: null })).toBeNull();
    });
    it('one shared with you says nothing', () => {
        expect(notReachableWords({ ...LOFT, mine: false, notReachable: 'not_running', tooOld: true })).toBeNull();
    });
});

describe('the list', () => {
    const row = (over: Partial<TynnWorkstationRow>) => {
        const html = renderToStaticMarkup(<TynnWorkstationRows list={{ ok: true, workstations: [{ id: 'ws_loft', active: true, connectable: true, source: 'owner', ...LOFT, ...over }] }} onOpenWorkstation={() => {}} />);
        return { html, text: markupText(html, ' ').replace(/\s+/g, ' ').trim() };
    };
    it('says why under the name, and offers no Open that would end in nothing', () => {
        const { html, text } = row({ notReachable: 'remote_access_off' });
        expect(html).toContain('data-not-reachable="remote_access_off"');
        expect(text).toBe('Loft PC Remote access is off. Turn it on in Genie on Loft PC.');
    });
    it('not known: said as not known', () => {
        const { html, text } = row({});
        expect(html).toContain('data-not-reachable="unknown"');
        expect(text).toBe('Loft PC Genie is not reachable there.');
    });
    it('too old keeps Open, which offers its update', () => {
        const { html, text } = row({ online: true, tooOld: true });
        expect(text).toBe('Loft PC Too old to connect. Update Genie on Loft PC. Open');
        expect(html).toContain('data-action="open-workstation"');
    });
    it('a cloud machine that is signed out: its page on Tynn', () => {
        const { html, text } = row({ local: false, notReachable: 'signed_out', tynnUrl: 'https://tynn.example/workstations/ws_loft' });
        expect(text).toBe('Loft PC Signed out of Tynn. Open on Tynn');
        expect(html).toMatch(/<a[^>]*href="https:\/\/tynn\.example\/workstations\/ws_loft"/);
    });
    it('CONTROL: connected, or shared with you, is as it was', () => {
        expect(row({ online: true }).text).toBe('Loft PC Open');
        expect(row({ mine: false, online: true }).text).toBe('Shared with you Loft PC Open');
        expect(row({ mine: false, online: true }).html).not.toContain('data-not-reachable');
    });
    it('shared with you: the mark of one that is off, and no Open, only when it is known to be off; never why', () => {
        const off = row({ mine: false, online: false, notReachable: 'signed_out' });
        expect(off.html).toContain('data-online="offline"');
        expect(off.text).toBe('Shared with you Loft PC cannot be opened now');
        expect(off.html).not.toContain('data-not-reachable');
        const unknown = row({ mine: false, online: null });
        expect(unknown.html).toContain('data-online="unknown"');
        expect(unknown.text).toBe('Shared with you Loft PC Open');
    });
});

describe('the host adds what only it knows', () => {
    const list = async (tooOld: (id: string) => boolean) => {
        const account = { request: async () => json(200, { workstations: [{ ...RAW, online: true }, { ...RAW, id: 'ws_cloud', name: 'Garden box', is_local: false, not_reachable: 'signed_out' }, { ...RAW, id: 'ws_theirs', source: 'share', registered_by_you: false }] }), host: () => 'https://tynn.example', status: () => ({ signedIn: true }) };
        const ops = hostOwnerOps({ appInbox: {}, deviceLink: {}, tynn: { account: () => account, role: () => null, readRole: async () => {}, registered: () => null, stored: async () => null, v1Settings: () => null, tooOld } } as unknown as HostOwnerSources);
        const r = await ops.tynnNetwork.workstations();
        return r.ok ? r.workstations as readonly TynnWorkstationRow[] : [];
    };
    it('that a workstation of yours is too old, and where a cloud one is on Tynn', async () => {
        const rows = await list((id) => id !== 'ws_cloud');
        expect(rows.map((r) => [r.id, r.tooOld, r.tynnUrl])).toEqual([['ws_loft', true, undefined], ['ws_cloud', undefined, 'https://tynn.example/workstations/ws_cloud'], ['ws_theirs', undefined, undefined]]);
    });
});

describe('a workstation whose Genie is older than this one speaks is known as that', () => {
    const answered = (welcome: object) => {
        let hear: (text: string) => void = () => {};
        const client = {
            send: () => { queueMicrotask(() => hear(JSON.stringify({ kind: 'welcome', connectionId: 'c1', host: 'Loft PC', isOwner: true, workspaceId: null, compatible: false, ...welcome }))); },
            onMessage: (l: (text: string) => void) => { hear = l; return () => {}; }, onClose: () => () => {}, close: () => {},
        };
        return stationLinkOver(client as never, { label: 'desk', timeoutMs: 2_000 }).then(() => null, (e: unknown) => e);
    };
    it('older: marked; newer: not', async () => {
        expect(saysTooOld(await answered({ schema: '2020.01.01', minSchema: '2020.01.01', reason: 'update it' }))).toBe(true);
        const newer = await answered({ schema: '2099.01.01', minSchema: '2099.01.01', reason: 'update this side' });
        expect(newer).toBeInstanceOf(Error);
        expect(saysTooOld(newer)).toBe(false);
    });
});
