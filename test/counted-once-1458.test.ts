import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HUMAN } from '../src/core/inbox.js';
import { pairKey } from '../src/core/inbox-threads.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import { HostFeatures } from '../src/main/features-host.js';
import type { InboxStore } from '../src/main/inbox-store.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { groupTwoFixture, type GroupTwoFixture } from './helpers/features-host-group2.js';
import { fakeMailpit, settle } from './inbox-genie-mail-1135.fixtures.js';

/**
 * AN ACTION THAT ENDED IS TAKEN OFF THE COUNT ONCE, HOWEVER IT ENDED (Tynn #1457, #1458). A window may have 32 unfinished actions, and
 * they go four ways: one after another, a Stop past those, and mail and the AgentInbox read at once. Not taken off, the window is
 * refused everything after a while; taken off twice, it may ask without end.
 */
const owner: CallContext = Object.freeze({ connectionId: 'owner-counted', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'fixture owner' });
const HELD: FeatureAction = { kind: 'settings.set', key: 'publisher_checks_off', value: true };
const SEARCH: FeatureAction = { kind: 'knowledge.search', query: '' };
const atlas = `agent_${'a'.repeat(32)}` as never;
const BROKEN = 'the settings cannot be read';

let f: GroupTwoFixture, host: HostFeatures, release: () => void;
beforeEach(async () => {
    f = await groupTwoFixture();
    await (f.service.ports as unknown as { inbox: InboxStore }).inbox.send({ from: atlas, to: HUMAN, text: 'the branch is ready' });
    const held = new Promise<void>((done) => { release = done; });
    host = new HostFeatures({ ...f.service.ports, mail: { ...fakeMailpit().port, fetchPicture: async () => { throw new Error('no picture was asked for'); } }, refreshPlugins: () => held });
});
afterEach(async () => { release(); vi.restoreAllMocks(); await settle(); host.close(); await f.close(); });

/** Room for 32 and not for one more. */
async function roomFor32(): Promise<void> {
    const asks = [HELD, ...Array.from({ length: 31 }, () => SEARCH)].map((a) => host.act(a, owner));
    const said = Promise.allSettled(asks);
    await expect(host.act({ kind: 'mail.list', alone: true }, owner)).rejects.toThrow(/too many pending/);
    release();
    expect((await said).filter((r) => r.status === 'rejected')).toEqual([]);
}
/** What 40 of them, one after another, came to: the words of a refusal, or `answered`. */
async function forty(action: FeatureAction): Promise<string[]> {
    const said = new Set<string>();
    for (let i = 0; i < 40; i++) said.add(await host.act(action, owner).then(() => 'answered', (e: Error) => e.message));
    return [...said];
}

const WAYS: Array<[string, FeatureAction]> = [
    ['one after another', SEARCH],
    ['a Stop', { kind: 'toolchain.stopCheck' }],
    ['mail read at once', { kind: 'mail.list' }],
    ['the AgentInbox read at once', { kind: 'inbox.thread', key: pairKey(HUMAN, atlas), limit: 5 }],
];

describe('32 unfinished actions of one window', () => {
    it('CONTROL: 32 are taken and the next is refused, with nothing asked before', roomFor32);

    it.each(WAYS)('%s: the same after 40 that were answered', async (_way, action) => {
        expect(await forty(action)).toEqual(['answered']);
        await roomFor32();
    });

    it.each(WAYS)('%s: the same after 40 that broke', async (_way, action) => {
        const broken = vi.spyOn(f.settings, 'snapshot').mockImplementation(() => { throw new Error(BROKEN); });
        expect(await forty(action)).toEqual([BROKEN]);
        broken.mockRestore();
        await roomFor32();
    });

    it.each([
        ['one after another', { kind: 'browser.back' }],
        ['the AgentInbox read at once', { kind: 'inbox.thread', limit: 5 }],
    ] as Array<[string, FeatureAction]>)('%s: the same after 40 that were refused', async (_way, action) => {
        const said = await forty(action);
        expect(said).toHaveLength(1);
        expect(said[0]).not.toMatch(/answered|too many/);
        await roomFor32();
    });
});
