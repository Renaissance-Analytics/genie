/**
 * TWO AGENTS WITH A LONG HISTORY (Tynn #1260), written where a run before this start would have left them. `atlas`: 1,100
 * exchanges, several MB, its newest rows messages. The second: 100 exchanges, then 3,400 rows of tool calls and notices.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const sessions = join(homedir(), '.genie', 'runtime', 'sessions');
mkdirSync(sessions, { recursive: true });
function seed(id, make) {
    const out = [], began = Date.now() - 24 * 3600_000;
    make((message) => out.push(JSON.stringify({ position: out.length + 1, message: { ...message, writtenByRun: 'run-before' }, recorded_at: new Date(began + out.length * 1000).toISOString() })));
    const text = `${out.join('\n')}\n`;
    writeFileSync(join(sessions, `${createHash('sha256').update(`genie:agent:${id}:thread`).digest('hex').slice(0, 32)}.jsonl`), text);
    console.log(`seeded ${out.length} rows, ${Math.round(Buffer.byteLength(text) / 1024)} KB, for ${id}`);
}
const tool = (n) => ({ kind: 'tool', toolCallId: `c${n}`, name: 'Bash', title: `step ${n}`, status: 'completed', toolKind: 'execute', rawInput: null, output: 'one line of the file\n'.repeat(5) });
const exchange = (put, n, lines) => {
    put({ kind: 'turn', n, by: 'you' });
    put({ kind: 'message', speaker: 'you', peerName: null, text: `Question ${n}: what is left in the import job?` });
    put(tool(n));
    put({ kind: 'message', speaker: 'agent', peerName: null, text: `Answer ${n}. The import reads each file once.\n\n${`- step ${n}: a bad row is kept and reported\n`.repeat(lines)}` });
};
seed(`agent_${'a1b2c3d4'.repeat(4)}`, (put) => { for (let n = 1; n <= 1100; n += 1) exchange(put, n, 50); });
seed(`agent_${'b2c3d4e5'.repeat(4)}`, (put) => { for (let n = 1; n <= 100; n += 1) exchange(put, n, 5); for (let i = 0; i < 3400; i += 1) put(i % 4 === 0 ? { kind: 'notice', level: 'debug', message: `heartbeat ${i}` } : tool(1000 + i)); });
