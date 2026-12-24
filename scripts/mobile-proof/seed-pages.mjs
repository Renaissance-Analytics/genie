/**
 * ATLAS WITH A LONG, BUSY LOG (Tynn #1254), written where a run before this start would have left it: 100 exchanges, then
 * 3,400 rows of tool calls and notices. The newest 200 rows, all a phone is sent, hold no message.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const id = `agent_${'a1b2c3d4'.repeat(4)}`;
const sessions = join(homedir(), '.genie', 'runtime', 'sessions');
const began = Date.now() - 7 * 24 * 3600_000;
const out = [];
const put = (message) => out.push(JSON.stringify({ position: out.length + 1, message: { ...message, writtenByRun: 'run-before' }, recorded_at: new Date(began + out.length * 1000).toISOString() }));
for (let n = 1; n <= 100; n += 1) {
    put({ kind: 'turn', n, by: 'you' });
    put({ kind: 'message', speaker: 'you', peerName: null, text: n === 1 ? 'Let us start: read the import job and tell me what it does.' : `Question ${n}: what is left in the import job?` });
    put({ kind: 'message', speaker: 'agent', peerName: null, text: `Answer ${n}. The import reads each file once.\n\n- the header is checked first\n- a bad row is kept and reported\n\n${'It goes on from the row it had come to, so a file is never read twice. '.repeat(6)}` });
}
for (let i = 0; i < 3400; i += 1) put(i % 4 === 0 ? { kind: 'notice', level: 'debug', message: `heartbeat ${i}` } : { kind: 'tool', toolCallId: `c${i}`, name: 'Bash', title: `step ${i}`, status: 'completed', toolKind: 'execute', rawInput: null, output: 'x'.repeat(60) });
mkdirSync(sessions, { recursive: true });
const file = join(sessions, `${createHash('sha256').update(`genie:agent:${id}:thread`).digest('hex').slice(0, 32)}.jsonl`);
writeFileSync(file, `${out.join('\n')}\n`);
console.log(`seeded ${out.length} rows for atlas in ${file}`);
