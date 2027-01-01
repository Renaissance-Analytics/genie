import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_EVENTS } from '../src/core/remote-protocol.js';
import { resourceDoor } from './support/local-resource-door.js';

/*
 * A MESSAGE SENT WHILE AGENTS WRITE TO EACH OTHER (Tynn #1718), its longest gap. Each picture of an agent carries its last fifty mails, so
 * it is a large one, and every mail makes a new one. In v2.0.0-beta.70 each took one of the window's eight places, also one the window had
 * not come to read yet. The ninth was built again and again within one call, and until the oldest of the eight was ten minutes old the host
 * did nothing else: the message that was sent showed nowhere.
 */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { vi.useRealTimers(); for (const cleanup of cleanups.splice(0)) await cleanup(); });

/** The host's clock goes on by this with each picture built, so a call that builds without end is seen to last, and ends. */
const A_BUILD_MS = 1_000;
const mail = (n: number) => ({ id: `mail-${n}`, text: `made-up mail ${n} ${'x'.repeat(3_000)}` });

describe('a message sent to an agent that gets one mail after the other', () => {
    it('is in the picture the window gets as soon as it has read the one before, and the host is never held', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const changed = new Set<(id: string) => void>(), rows = [{ seq: 1, text: 'working' }];
        let mails = Array.from({ length: 50 }, (_, i) => mail(i)), built = 0;
        const f = await resourceDoor(cleanups, {}, {
            detailFor: (id: string) => { built += 1; vi.setSystemTime(Date.now() + A_BUILD_MS); return { id, mail: mails, rows: [...rows] }; },
            subscribeAgentRecords: (listener: (id: string) => void) => { changed.add(listener); return () => { changed.delete(listener); }; },
        });
        const raw = await f.raw(), began = Date.now();
        const sent = () => raw.frames.flatMap((m) => (m.kind === 'event' && m.channel === LOCAL_EVENTS.agent ? [m.payload as { payload: { jsonContent?: { ref: string; blob: string } } }] : []));
        const textOf = async (at: number): Promise<string> => {
            const opened = await raw.call('blob.open', ['features-json', sent()[at]!.payload.jsonContent!.blob]) as unknown as { value: { id: string; size: number } };
            let text = '';
            for (let from = 0; from < opened.value.size; from += 65_536) {
                const read = await raw.call('blob.read', [opened.value.id, from, Math.min(65_536, opened.value.size - from)]) as unknown as { value: { base64: string } };
                text += Buffer.from(read.value.base64, 'base64').toString();
            }
            return text;
        };
        await raw.call('agent.watch', ['busy']);
        await vi.waitFor(() => expect(sent()).toHaveLength(1));
        // Twelve mails while the window has not come to read the first picture; the message is sent among them.
        for (let i = 0; i < 12; i += 1) {
            mails = [...mails.slice(1), mail(50 + i)];
            if (i === 3) rows.push({ seq: 2, text: 'the message sent' });
            for (const listener of changed) listener('busy');
            await new Promise((r) => setTimeout(r, 70));
        }
        const clock = Math.round((Date.now() - began) / 1000);
        console.log(`MEASURED ${built} pictures built, ${sent().length} sent, the host's clock went on by ${clock} s`);
        // The first is read: the next one has the message.
        expect(await textOf(0)).toContain('working');
        await raw.call('content.release', [sent()[0]!.payload.jsonContent!.ref]);
        await vi.waitFor(() => expect(sent().length).toBeGreaterThan(1));
        expect(await textOf(1)).toContain('the message sent');
        expect(built, 'one for the window, one after it').toBeLessThanOrEqual(3);
        expect(clock, 'seconds the host was at it').toBeLessThan(10);
    }, 30_000);
});
