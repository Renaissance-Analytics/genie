import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { E2E_REST_TEXT_MAX_BYTES } from '../src/main/relay-e2e.js';
import { genies, OWNER, settle, type Genies } from './support/relay-genies.js';

/**
 * GENIE MAIL OF A CONNECTED WORKSTATION IS READ AT ONCE TOO (Tynn #1447): over the same connection as an action that has not ended,
 * and the answer is the mail alone, also when it is larger than a frame.
 */
let g: Genies, release: () => void;
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
afterEach(() => { release(); g.end(); vi.useRealTimers(); });

it.each([['small', 1], ['larger than a frame', 4_000]])('the list, %s, comes while another action still runs; nothing else is read for it', async (_size, mails) => {
    const held = new Promise<void>((r) => { release = r; }), acted: unknown[] = [];
    const items = Array.from({ length: mails }, (_, i) => ({ id: `m${i}`, subject: 'an invented subject of about eighty characters, so that a list of them is larger than a frame' }));
    g = await genies({ agents: [], act: async (action) => {
        acted.push(action);
        if ((action as { kind: string }).kind === 'settings.set') { await held; return { seq: 2, settings: {} }; }
        return { seq: 1, mail: { unread: 1, available: true, changed: 0, list: { items, total: mails } } };
    } });
    const client = await g.connect(OWNER, { drive: true });
    await settle();
    g.reads.length = 0;
    let ended = false;
    const other = client.bridge.features!.act({ kind: 'settings.set', key: 'track_cwd', value: true }).then(() => { ended = true; });
    const ask = client.bridge.features!.act({ kind: 'mail.list', show: null, alone: true });
    ask.catch(() => {});
    await settle(600);
    const answer = await Promise.race([ask, settle(50).then(() => null)]);
    expect(answer?.mail?.list?.items).toHaveLength(mails);
    expect(Object.keys(answer!).sort()).toEqual(['mail', 'seq']);
    expect(ended).toBe(false);
    expect(acted).toContainEqual({ kind: 'mail.list', show: null, alone: true });
    expect(g.reads).toEqual(['features.act', 'features.act']);
    expect(Buffer.byteLength(JSON.stringify(items)) > E2E_REST_TEXT_MAX_BYTES).toBe(mails > 1);
    release();
    await settle();
    await other;
});
