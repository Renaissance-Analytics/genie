/**
 * VM ONLY, never a desktop: npx tsx test/live/older-pages.live.ts [megabytes]
 * What the chat's older pages cost on a large log (Tynn #1252), beside the ledger read every start does: time, the longest
 * the event loop waited, memory. The log is synthetic: messages, then a very long stretch of tool rows and debug notices,
 * then the newest 3,000 rows with no message in them. The bounds are #386's and genie#1340's (ledger-1gb-support.ts).
 */
import { mkdtemp, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mintAgentId } from '../../src/core/identity.js';
import { readMessagesBefore } from '../../src/core/thread-pages.js';
import { readHistory, RUN_FIELD, threadLogFile, ThreadStore, type History } from '../../src/core/thread-store.js';
import { HISTORY_LIMIT } from '../../src/main/session-host.js';
import { HeartbeatGauge, measurementFailures, serializeLedgerEntry } from './ledger-1gb-support.js';

/** Its rows as the read counts them against its 4 MiB: each one's event and time. The position beside each is not in that bound. */
const budgeted = (h: History): number => h.rows.reduce((n, r) => n + Buffer.byteLength(JSON.stringify({ event: r.event, at: r.at })), 0);

async function main(): Promise<void> {
    if (process.env['CI'] !== 'true' && process.env['GENIE_TEST_MACHINE'] !== '1') throw new Error('refused: this writes about a gigabyte, and runs only on a test machine');
    const target = Number(process.argv[2] ?? 1024) * 1024 * 1024;
    const root = await mkdtemp(join(tmpdir(), 'genie-older-pages-'));
    const failures: string[] = [];
    try {
        const id = mintAgentId(), file = threadLogFile(root, id);
        const out = await open(file, 'wx');
        let position = 0, bytes = 0, batch = '';
        const put = async (message: Record<string, unknown>): Promise<void> => {
            position += 1;
            batch += serializeLedgerEntry({ position, message: { ...message, [RUN_FIELD]: 'synthetic-run' }, recorded_at: new Date(Date.UTC(2026, 10, 1) + position).toISOString() });
            if (batch.length > 4 * 1024 * 1024) { await out.write(batch); bytes += batch.length; batch = ''; }
        };
        const busy = (i: number): Record<string, unknown> => (i % 4 === 0 ? { kind: 'notice', level: 'debug', message: `heartbeat ${i}` } : { kind: 'tool', toolCallId: `c${i}`, name: 'Bash', title: 'step', status: 'completed', toolKind: 'execute', rawInput: null, output: 'x'.repeat(2500) });
        const MESSAGES = 200;
        for (let n = 1; n <= MESSAGES; n += 1) { await put({ kind: 'turn', n, by: 'you' }); await put({ kind: 'message', speaker: 'agent', peerName: null, text: `answer ${n}` }); }
        for (let i = 0; bytes < target; i += 1) await put(busy(i));
        for (let i = 0; i < HISTORY_LIMIT; i += 1) await put(busy(i));
        await out.write(batch);
        await out.close();
        const size = (await stat(file)).size;

        const store = new ThreadStore(root);
        const gauge = new HeartbeatGauge({ periodMs: 50 });
        const timer = setInterval(() => gauge.tick(), 50);
        const measured = async <T>(name: string, run: () => Promise<T>, historyBytes?: (value: T) => number): Promise<T> => {
            gauge.reset();
            const value = await run();
            await new Promise((r) => setTimeout(r, 60));
            const s = gauge.snapshot();
            const held = historyBytes?.(value);
            console.log(`MEASURED ${name}: ${Math.round(s.wallMs - 60)} ms, loop waited at most ${Math.round(s.maxLatenessMs)} ms, memory +${Math.round(s.rssGrowthBytes / 1e6)} MB${held === undefined ? '' : `, ${held} bytes of rows`}`);
            for (const f of measurementFailures({ sampler: { maxLatenessMs: s.maxLatenessMs }, rssGrowthBytes: s.rssGrowthBytes, ...(held === undefined ? {} : { historyBytes: held }) })) failures.push(`${name}: ${f}`);
            return value;
        };
        console.log(`LOG ${Math.round(size / 1e6)} MB, ${position} rows`);
        const history = await measured('the ledger, as at every start', () => readHistory(store, id, { limit: HISTORY_LIMIT }), budgeted);
        if (history.rows.some((r) => r.event.kind === 'message')) failures.push('CONTROL: the ledger was to hold no message');
        const first = await measured('one older page', () => readMessagesBefore(store, id, { before: history.rows[0]!.position }));
        if (first.before === null) failures.push('CONTROL: one page was to be only a piece of this log');
        let calls = 0, found = 0;
        await measured('every older page, to the first message', async () => {
            for (let next: number | null = history.rows[0]!.position; next !== null; calls += 1) {
                const page = await readMessagesBefore(store, id, { before: next });
                found += page.rows.filter((r) => r.event.kind === 'message').length;
                next = page.before;
            }
        });
        clearInterval(timer);
        console.log(`PAGES ${calls} calls, ${found} messages of ${MESSAGES}`);
        if (found !== MESSAGES) failures.push(`${found} messages came back, not ${MESSAGES}`);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
    for (const f of failures) console.log(`FAIL ${f}`);
    console.log(failures.length === 0 ? 'WITHIN THE BOUNDS' : 'OUT OF BOUNDS');
    process.exitCode = failures.length === 0 ? 0 : 1;
}
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
