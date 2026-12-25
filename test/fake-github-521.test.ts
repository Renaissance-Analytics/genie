import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

/* THE FAKE GITHUB OF THE COMPLIANCE ROWS (Tynn #521, scripts/fake-github.mjs), in a process of its own as a row has it. */

const SCRIPT = `
import { connect } from 'node:net';
const { startFakeGithub } = await import(process.argv[1]);
const github = await startFakeGithub({ dir: process.argv[2], token: 't', publicRepos: [] });
const port = Number(new URL(github.environment({}).HTTPS_PROXY).port);
const said = [];
const ask = (host) => new Promise((done) => {
    const socket = connect(port, '127.0.0.1', () => socket.write('CONNECT ' + host + ':443 HTTP/1.1' + String.fromCharCode(13, 10, 13, 10)));
    socket.on('error', () => undefined);
    socket.on('close', done);
    socket.once('data', (d) => { said.push(String(d).split(' ')[1]); socket.resetAndDestroy(); });
});
for (let i = 0; i < 20; i++) await ask('example.com');
await ask('api.github.com');
await new Promise((r) => setTimeout(r, 300));
github.close();
console.log(JSON.stringify([...new Set(said)]));
process.exit(0);
`;

it.skipIf(process.platform !== 'linux')('goes on when a client it refused, or let through, is reset', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'genie-fake-github-'));
    try {
        const ran = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', SCRIPT, pathToFileURL(join(__dirname, '..', 'scripts', 'fake-github.mjs')).href, dir]).catch((error: { stderr?: string }) => ({ stdout: '', stderr: String(error.stderr) }));
        expect(ran.stderr).not.toContain('ECONNRESET');
        expect(JSON.parse(ran.stdout || 'null')).toEqual(['502', '200']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60_000);
