#!/usr/bin/env node
/**
 * A STUB CLAUDE CODE WHOSE WORK IS WRITTEN BY THE PROOF (Tynn #1426, scripts/helpers-cdp.mjs); never in the suite. The first word of
 * the first message names a file beside this one (`frames-<word>`): every line the proof adds to it is one frame this process
 * sends, as the real CLI would. (prism-acp hands the child a filtered environment, so the place is not a variable.)
 */
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)), VERSION = '2.1.310', MODEL = 'claude-opus-5-5', SESSION = randomUUID();
const MODELS = [{ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', resolvedModel: MODEL }];
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);

let file = null, sent = 0;
function more() {
    if (file === null || !existsSync(file)) return;
    // A line still being written has no end yet.
    const lines = readFileSync(file, 'utf8').split('\n').slice(0, -1);
    for (const line of lines.slice(sent)) send({ session_id: SESSION, ...JSON.parse(line) });
    sent = lines.length;
}
setInterval(more, 100);

function handle(frame) {
    if (frame?.type === 'control_request') {
        const response = frame.request?.subtype === 'initialize' ? { models: MODELS, claude_code_version: VERSION } : {};
        send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
    } else if (frame?.type === 'user' && file === null) {
        const content = frame.message?.content, text = typeof content === 'string' ? content : (content ?? []).map((c) => c.text ?? '').join(' ');
        const word = /(planner|builder|sorter)-work/.exec(text)?.[1] ?? 'none';
        send({ type: 'system', subtype: 'init', session_id: SESSION, claude_code_version: VERSION, model: MODEL, tools: [], mcp_servers: [], cwd: process.cwd() });
        file = join(HERE, `frames-${word}`);
    }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) { try { handle(JSON.parse(line)); } catch { process.stderr.write('[helpers-stub] a frame that is not JSON\n'); } }
});
process.stdin.on('end', () => process.exit(0));
