/**
 * The real Claude Code under Genie on a test machine (Tynn #1324): what stands between Genie and the real program. The program here is
 * a stand-in that writes down how it was started; no account, no token of anybody.
 */
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error a script, not a module of the product
import { MODEL, writeRealClaude } from '../scripts/real-claude.mjs';

const TOKEN = 'not-a-token-of-anybody';

describe.skipIf(process.platform === 'win32')('the program Genie is pointed at', () => {
    let dir: string, tokenFile: string, file: string;
    const env = { PATH: process.env['PATH'] ?? '', HOME: '/nowhere' };
    beforeEach(() => {
        // A space and a quote in the path, as a person's folder may have.
        dir = join(mkdtempSync(join(tmpdir(), 'real-claude-')), "it's here");
        mkdirSync(dir);
        tokenFile = join(dir, 'claude-token');
        writeFileSync(tokenFile, `${TOKEN}\n`, { mode: 0o600 });
        const program = join(dir, 'the program');
        writeFileSync(program, `#!${process.execPath}
let said = '';
process.stdin.on('data', (d) => { said += d; }).on('end', () => {
    console.log(JSON.stringify({ pid: process.pid, args: process.argv.slice(2), said, token: process.env.ANTHROPIC_AUTH_TOKEN ?? null, model: process.env.ANTHROPIC_MODEL ?? null, home: process.env.HOME }));
    process.exitCode = 7;
});
`);
        chmodSync(program, 0o755);
        file = writeRealClaude({ file: join(dir, 'claude'), program, tokenFile });
    });
    const run = (...args: string[]) => spawnSync(file, args, { env, encoding: 'utf8', input: 'a line for it' });

    it('the real program gets the token and the model, though Genie gave it neither', () => {
        const got = JSON.parse(run().stdout);
        expect(got.token).toBe(TOKEN);
        expect(got.model).toBe(MODEL);
    });

    it('its arguments, its input, its home and its exit code are the real program’s own', () => {
        const r = run('--print', 'two words', '', '$HOME');
        expect(JSON.parse(r.stdout)).toMatchObject({ args: ['--print', 'two words', '', '$HOME'], said: 'a line for it', home: '/nowhere' });
        expect(r.status).toBe(7);
    });

    it('it is the same process, so a stop reaches the real program', async () => {
        const child = spawn(file, [], { env, stdio: ['pipe', 'pipe', 'inherit'] });
        let out = '';
        child.stdout.on('data', (d) => { out += String(d); });
        child.stdin.end();
        await new Promise((done) => { child.once('close', done); });
        expect(JSON.parse(out).pid).toBe(child.pid);
    });

    it('what it wrote out is kept when that is asked for, and it is the same process still', () => {
        const record = join(dir, 'kept here');
        mkdirSync(record);
        file = writeRealClaude({ file: join(dir, 'claude'), program: join(dir, 'the program'), tokenFile, record });
        const r = run('two words'), got = JSON.parse(r.stdout);
        expect([got.args, got.said, got.token, r.status]).toEqual([['two words'], 'a line for it', TOKEN, 7]);
        expect(readdirSync(record)).toEqual([`${got.pid}.jsonl`]);
        expect(readFileSync(join(record, `${got.pid}.jsonl`), 'utf8')).toBe(r.stdout);
    });

    it('a newer token is taken at the next start', () => {
        writeFileSync(tokenFile, 'the-next-one\n');
        expect(JSON.parse(run().stdout).token).toBe('the-next-one');
    });

    it.each([['no token', null], ['an empty one', '\n']])('%s: the real program is not started, and it says why', (_name, held) => {
        if (held === null) file = writeRealClaude({ file, program: join(dir, 'the program'), tokenFile: join(dir, 'none') });
        else writeFileSync(tokenFile, held);
        const r = run();
        expect(r.stdout).toBe('');
        expect(r.stderr).toContain('no Claude token on this test machine');
        expect(r.status).toBe(78);
    });

    it('it holds where the token is, never the token', () => {
        const text = readFileSync(file, 'utf8');
        expect(text).toContain('claude-token');
        expect(text).not.toContain(TOKEN);
    });
});

/** Windows starts no shell script (Tynn #1537): there it is a few lines for node, which hand the real program its input and output. */
describe('the program Genie is pointed at on Windows', () => {
    const setUp = () => {
        const dir = join(mkdtempSync(join(tmpdir(), 'real-claude-win-')), "it's here");
        mkdirSync(dir);
        const tokenFile = join(dir, 'claude-token'), program = join(dir, 'the program.cjs');
        writeFileSync(tokenFile, `${TOKEN}\n`);
        writeFileSync(program, `let said = '';
process.stdin.on('data', (d) => { said += d; }).on('end', () => {
    console.log(JSON.stringify({ args: process.argv.slice(2), said, token: process.env.ANTHROPIC_AUTH_TOKEN ?? null, model: process.env.ANTHROPIC_MODEL ?? null }));
    process.exitCode = 7;
});
`);
        const file: string = writeRealClaude({ file: join(dir, 'claude'), program, tokenFile, windows: true });
        return { tokenFile, file, run: (...args: string[]) => spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', input: 'a line for it' }) };
    };
    it('gives the real program the token, the model, its arguments and its input, and ends as it does; the token is not in the file', () => {
        const { file, run } = setUp(), r = run('--print', 'two words', '');
        expect(file.endsWith('.mjs')).toBe(true);
        expect(JSON.parse(r.stdout)).toEqual({ args: ['--print', 'two words', ''], said: 'a line for it', token: TOKEN, model: MODEL });
        expect(r.status).toBe(7);
        expect(readFileSync(file, 'utf8')).not.toContain(TOKEN);
    });
    it('no token: the real program is not started, and it says why', () => {
        const { tokenFile, run } = setUp();
        writeFileSync(tokenFile, '');
        const r = run();
        expect([r.stdout, r.status]).toEqual(['', 78]);
        expect(r.stderr).toContain('no Claude token on this test machine');
    });
});
