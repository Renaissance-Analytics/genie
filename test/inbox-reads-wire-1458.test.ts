import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { E2E_REST_TEXT_MAX_BYTES } from '../src/main/relay-e2e.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { genies, OWNER, settle, type Genies } from './support/relay-genies.js';

/**
 * THE AGENTINBOX OF A CONNECTED WORKSTATION IS READ AT ONCE TOO (Tynn #1458): over the same connection as an action that has not
 * ended, and the answer is what was asked for alone, also when it is larger than a frame.
 */
let g: Genies, release: () => void;
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
afterEach(() => { release(); g.end(); vi.useRealTimers(); });

const SMALL = 'invented words', LARGE = SMALL.repeat(40_000);
const reads: Array<[string, string, FeatureAction, (text: string) => object]> = [SMALL, LARGE].flatMap((text): Array<[string, string, FeatureAction, (text: string) => object]> => {
    const size = text === SMALL ? 'small' : 'larger than a frame';
    return [
        ['a thread', size, { kind: 'inbox.thread', key: 'a|human', limit: 50, alone: true }, (t) => ({ thread: { key: 'a|human', messages: [{ id: 'm1', text: t }] } })],
        ['a search', size, { kind: 'inbox.search', key: 'a|human', query: 'invented', alone: true }, (t) => ({ search: { hits: [{ id: 'm1', text: t }], total: 1 } })],
        ['a question', size, { kind: 'inbox.question', questionId: 'q1', alone: true }, (t) => ({ question: { id: 'q1', record: { note: t } } })],
        ['a file', size, { kind: 'inbox.attachment', attachmentId: 'f1', alone: true }, (t) => ({ servedAttachment: { id: 'f1', name: 'a.txt', base64: t } })],
    ];
});

it.each(reads)('%s, %s, comes while another action still runs; nothing else is read for it', async (_what, size, action, part) => {
    const inbox = part(size === 'small' ? SMALL : LARGE), acted: unknown[] = [];
    const held = new Promise<void>((r) => { release = r; });
    g = await genies({ agents: [], act: async (asked) => {
        acted.push(asked);
        if ((asked as { kind: string }).kind === 'settings.set') { await held; return { seq: 2, settings: {} }; }
        return { seq: 1, inbox };
    } });
    const client = await g.connect(OWNER, { drive: true });
    await settle();
    g.reads.length = 0;
    let ended = false;
    const other = client.bridge.features!.act({ kind: 'settings.set', key: 'track_cwd', value: true }).then(() => { ended = true; });
    const ask = client.bridge.features!.act(action);
    ask.catch(() => {});
    await settle(600);
    const answer = await Promise.race([ask, settle(50).then(() => null)]);
    expect(answer).toEqual({ seq: 1, inbox });
    expect(ended).toBe(false);
    expect(acted).toContainEqual(action);
    expect(g.reads).toEqual(['features.act', 'features.act']);
    expect(Buffer.byteLength(JSON.stringify(inbox)) > E2E_REST_TEXT_MAX_BYTES).toBe(size !== 'small');
    release();
    await settle();
    await other;
});
