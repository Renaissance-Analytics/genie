import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { providerPrograms, type ProgramPorts } from '../src/main/deploy-program.js';
import { execInProcess, type RunOptions } from '../src/main/spawn-exec.js';

/**
 * A PROVIDER'S OWN PROGRAM NEVER MEETS THE PERSON'S OWN SIGN-IN (Tynn #872). A real process that looks and writes where such programs do: in
 * the home folder, in AppData, and where the variables say. The person's home here is a folder of the test.
 */
const PROGRAM = `
const fs = require('fs'), os = require('os'), path = require('path');
const look = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const home = os.homedir(), roaming = process.env.APPDATA || path.join(home, '.config');
const found = [path.join(home, '.aws', 'credentials'), path.join(home, '.azure', 'token'), path.join(roaming, 'cloud', 'token'), process.env.AWS_CONFIG_FILE || ''].map(look);
if (process.argv[2] === 'login') for (const file of [path.join(home, '.aws', 'credentials'), path.join(home, '.azure', 'token'), path.join(roaming, 'cloud', 'token')]) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, process.argv[3]); }
console.log(JSON.stringify({ found, profile: process.env.AWS_PROFILE || null, cwd: process.cwd() }));
`;
const ONE = '11111111-1111-4111-8111-111111111111', TWO = '22222222-2222-4222-8222-222222222222';
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function machine(over: Partial<ProgramPorts> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'deploy-program-')), person = join(dir, 'person'), roaming = join(person, 'AppData', 'Roaming'), root = join(dir, 'signed-in'), script = join(dir, 'cloud.cjs');
    dirs.push(dir);
    writeFileSync(join(dir, 'cloud.cjs'), PROGRAM);
    const own = [join(person, '.aws', 'credentials'), join(person, '.azure', 'token'), join(roaming, 'cloud', 'token'), join(person, 'own.config')];
    for (const file of own) { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, 'canary-of-the-person'); }
    const parent = { ...process.env, HOME: person, USERPROFILE: person, APPDATA: roaming, XDG_CONFIG_HOME: join(person, '.config'), AWS_PROFILE: 'canary-profile', AWS_CONFIG_FILE: join(person, 'own.config') };
    const ports: ProgramPorts = { root, parent, program: async () => ({ file: process.execPath, args: [script] }), run: execInProcess, ...over }, programs = providerPrograms(ports);
    const run = (signIn: string, args: string[] = ['who']) => programs.run({ provider: 'aws', signIn, args, signal: new AbortController().signal });
    const everything = () => readdirSync(person, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => [e.name, readFileSync(join(e.parentPath, e.name), 'utf8')]);
    return { dir, root, script, parent, ports, programs, run, everything };
}

describe('the program of a provider', () => {
    it('neither reads nor changes the sign-in of the person, and two accounts do not meet', async () => {
        const m = machine(), before = m.everything();
        const bare = await execInProcess(process.execPath, [m.script, 'who'], { onlyEnv: true, env: m.parent as Record<string, string> });
        expect(bare.stdout, 'CONTROL: started as in a terminal it does find it').toContain('canary-of-the-person');
        const first = await m.run(ONE, ['login', 'token-one']);
        expect(first).toMatchObject({ ok: true, exit: 0 });
        await m.run(TWO, ['login', 'token-two']);
        const said = await Promise.all([m.run(ONE), m.run(TWO)]), text = JSON.stringify([first, ...said]);
        expect(text).not.toContain('canary');
        expect(said.map((s) => (s.ok ? (JSON.parse(s.text) as { found: unknown[] }).found.slice(0, 3) : s))).toEqual([Array(3).fill('token-one'), Array(3).fill('token-two')]);
        expect(m.everything()).toEqual(before);
        expect(before, 'CONTROL: there was something to change').toHaveLength(4);
    }, 60_000);

    it('its own setting for the folder and its first arguments go along, and nothing of it is a shell', async () => {
        const seen: { args: readonly string[]; options: RunOptions }[] = [];
        const m = machine({ run: async (_file, args, options) => { seen.push({ args, options }); return { stdout: '', exitCode: 3, streams: { stdout: 'x', stderr: 'no' } }; }, program: async () => ({ file: 'cloud' }) });
        expect(await m.programs.run({ provider: 'aws', signIn: ONE, args: ['who'], input: 'secret', signal: new AbortController().signal, place: (folder) => ({ env: { CLOUD_DIR: folder }, args: ['--config', folder] }) })).toEqual({ ok: true, text: 'x', errors: 'no', exit: 3 });
        expect(seen).toMatchObject([{ args: ['--config', join(m.root, ONE), 'who'], options: { onlyEnv: true, input: 'secret', cwd: join(m.root, ONE), env: { CLOUD_DIR: join(m.root, ONE), HOME: join(m.root, ONE) } } }]);
        expect(seen[0]!.options.shell).toBeUndefined();
    });

    it('a folder is deleted with its account, and at start when no account has it; no other path is touched', async () => {
        const m = machine();
        await m.run(ONE, ['login', 'token-one']);
        await m.run(TWO, ['login', 'token-two']);
        mkdirSync(join(m.root, 'something-else'));
        expect(await m.programs.leave('../person')).toBe(false);
        expect(await m.programs.leave(ONE)).toBe(true);
        expect(readdirSync(m.root).sort()).toEqual([TWO, 'something-else']);
        const next = providerPrograms(m.ports);
        await next.sweep({ signIns: () => [TWO] });
        expect(readdirSync(m.root)).toContain(TWO);
        await next.sweep({ signIns: () => [] });
        expect(readdirSync(m.root)).toEqual(['something-else']);
        expect(m.everything()).toHaveLength(4);
    }, 60_000);

    it('at start nothing is deleted while nobody can say which sign-ins are used, nor one that is being made just now', async () => {
        const m = machine();
        await m.run(ONE, ['login', 'token-one']);
        await m.run(TWO, ['login', 'token-two']);
        await providerPrograms(m.ports).sweep({ signIns: () => null });
        expect(readdirSync(m.root).sort()).toEqual([ONE, TWO]);
        // The one that made them is still at it: they get their account when the sign-in is over.
        await m.programs.sweep({ signIns: () => [] });
        expect(readdirSync(m.root).sort()).toEqual([ONE, TWO]);
    }, 60_000);

    it('not installed, stopped and too slow are three reasons', async () => {
        const slow = { program: async () => ({ file: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'] }) }, over = new AbortController();
        expect(await machine({ program: async () => null }).run(ONE)).toMatchObject({ ok: false, why: 'not-found', reason: 'The program of AWS is not installed. Install it, then connect again.' });
        expect(await machine({ ...slow, timeoutMs: 300 }).run(ONE)).toMatchObject({ ok: false, why: 'unreachable', reason: 'The program of AWS did not answer. Try again.' });
        const running = machine(slow).programs.run({ provider: 'aws', signIn: ONE, args: [], signal: over.signal });
        setTimeout(() => over.abort(), 300);
        expect(await running).toMatchObject({ ok: false, reason: 'It was stopped. There is nothing to do.' });
        expect(await machine().run('..')).toMatchObject({ ok: false, why: 'refused' });
    }, 60_000);
});
