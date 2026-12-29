import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repairClaudeConfig } from '../src/main/claude-config-repair.js';
import { FilesHost } from '../src/main/files-host.js';
import { changePersonsFile, readPersonsFile, readPersonsFileSync, whyNot } from '../src/main/persons-file.js';

/**
 * WHY A FILE COULD NOT BE READ OR WRITTEN IS SAID IN WORDS (Tynn #1308): Settings showed `.gitignore could not be read (EBUSY)`. The
 * code is for whoever reads the log; the person reads who is in the way or what is full.
 */
const hook = vi.hoisted(() => ({ fail: new Map<string, { code: string; syscall?: string }>() }));
const { refuse } = vi.hoisted(() => ({ refuse: (what: string): void => { const f = hook.fail.get(what); if (f) throw Object.assign(new Error(`${f.code}: made by the test`), f); } }));
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    const over = {
        readFile: async (...a: never[]) => { refuse('read'); return (real.readFile as (...x: never[]) => unknown)(...a); },
        writeFile: async (...a: never[]) => { refuse('write'); return (real.writeFile as (...x: never[]) => unknown)(...a); },
        rename: async (...a: never[]) => { refuse('rename'); return (real.rename as (...x: never[]) => unknown)(...a); },
        mkdir: async (...a: never[]) => { refuse('mkdir'); return (real.mkdir as (...x: never[]) => unknown)(...a); },
    };
    return { ...real, ...over, default: { ...real, ...over } };
});

let ws: string, log: string[];
const file = () => join(ws, '.gitignore');
beforeEach(() => {
    ws = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-1308-words-')));
    writeFileSync(file(), 'secret.key\n');
    log = [];
    vi.spyOn(console, 'error').mockImplementation((line: unknown) => { log.push(String(line)); });
});
afterEach(() => { hook.fail.clear(); vi.restoreAllMocks(); rmSync(ws, { recursive: true, force: true }); });
const fails = (code: string, syscall = 'open') => Object.assign(new Error(code), { code, syscall });
const reason = async (run: Promise<unknown>): Promise<string> => run.then(() => 'it was done', (error: Error) => error.message);

const USED = 'because another program is using it', FULL = 'because the disk is full', FIXED = 'because the disk is read-only';
describe('the words', () => {
    it.each([
        ['EBUSY', 'open', USED, USED],
        ['ETXTBSY', 'open', USED, USED],
        ['EACCES', 'open', 'because Genie is not allowed to read it', 'because Genie is not allowed to write it'],
        ['EPERM', 'open', 'because Genie is not allowed to read it', 'because Genie is not allowed to write it'],
        ['ENOSPC', 'write', FULL, FULL],
        ['EDQUOT', 'write', FULL, FULL],
        ['EROFS', 'open', FIXED, FIXED],
    ])('%s, on every system', (code, syscall, read, written) => {
        for (const platform of ['win32', 'linux', 'darwin'] as const) {
            expect(whyNot('read', fails(code, syscall), platform)).toBe(`could not be read ${read}`);
            expect(whyNot('written', fails(code, syscall), platform)).toBe(`could not be written ${written}`);
        }
    });

    it('on Windows a file that is not let go of answers EPERM when another is moved over it: it is in use; elsewhere it is not allowed', () => {
        for (const code of ['EPERM', 'EACCES']) {
            expect(whyNot('written', fails(code, 'rename'), 'win32')).toBe(`could not be written ${USED}`);
            expect(whyNot('written', fails(code, 'rename'), 'linux')).toBe('could not be written because Genie is not allowed to write it');
        }
    });

    it('anything else is a plain sentence without the code', () => {
        for (const error of [fails('EIO'), fails('EMFILE'), new Error('x'), null]) {
            expect(whyNot('read', error, 'linux')).toBe('could not be read');
            expect(whyNot('written', error, 'win32')).toBe('could not be written');
        }
    });
});

describe('what the person reads, and what the log says', () => {
    it.each([['EBUSY', USED], ['EROFS', FIXED], ['EIO', null]])('reading (%s): in words, and the code only in the log, once', async (code, why) => {
        hook.fail.set('read', { code, syscall: 'open' });
        const said = [await reason(readPersonsFile(file())), await reason(changePersonsFile(ws, file(), (t) => `${t}mine\n`))];
        expect(said).toEqual(Array(2).fill(`.gitignore could not be read${why ? ` ${why}` : ''}. Genie left it as it is.`));
        expect(log).toHaveLength(1);
        expect(log[0]).toContain(code);
        expect(log[0]).toContain('.gitignore');
        // Once it could be read, the next time is news again.
        hook.fail.clear(); await readPersonsFile(file());
        hook.fail.set('read', { code, syscall: 'open' }); await reason(readPersonsFile(file()));
        expect(log).toHaveLength(2);
    });

    it.each([['write', 'ENOSPC', FULL], ['write', 'EROFS', FIXED], ['write', 'EACCES', 'because Genie is not allowed to write it'], ['rename', 'EIO', null]])('writing (%s, %s): in words, the code in the log, the file as it was and nothing beside it', async (step, code, why) => {
        hook.fail.set(step, { code, syscall: step });
        expect(await reason(changePersonsFile(ws, file(), (t) => `${t}mine\n`))).toBe(`.gitignore could not be written${why ? ` ${why}` : ''}. Genie left it as it is.`);
        expect(log.join()).toContain(code);
        expect([readFileSync(file(), 'utf8'), readdirSync(ws)]).toEqual(['secret.key\n', ['.gitignore']]);
    });

    it('its folder is not there: in words too, and none is made for it (Tynn #1490)', async () => {
        expect(await reason(changePersonsFile(ws, join(ws, 'made', 'RULES.md'), () => 'x'))).toBe('RULES.md could not be written. Genie left it as it is.');
        expect(readdirSync(ws)).not.toContain('made');
    });

    it('for a caller that cannot wait: a folder in its place has no code in its words', () => {
        mkdirSync(join(ws, '.profile'));
        let said = '';
        try { readPersonsFileSync(join(ws, '.profile')); } catch (error) { said = (error as Error).message; }
        expect(said).toBe('.profile is not a file. Genie left it as it is.');
    });

    it('a file saved in the Files panel: in words, for text and for bytes, and no word that it is as it was', async () => {
        const host = new FilesHost({ workspace: () => ({ id: 'shop', path: ws }), agentsOf: () => [], eventsOf: () => [] });
        hook.fail.set('write', { code: 'ENOSPC', syscall: 'write' });
        const text = await host.write('shop', 'new.md', 'mine\n', null).catch((error: Error) => ({ ok: false, reason: error.message }));
        const raw = await host.writeBytes('shop', 'new.bin', 'AAAA', null).catch((error: Error) => ({ ok: false, reason: error.message }));
        await host.close();
        expect([text, raw]).toMatchObject([{ ok: false, reason: `new.md could not be written ${FULL}. You can try again.` }, { ok: false, reason: `new.bin could not be written ${FULL}. You can try again.` }]);
    });
});

describe('a damaged .claude.json that Genie is asked to repair (Tynn #1226)', () => {
    const BROKEN = '{ "theme": "dark", ';
    const place = () => ({ file: join(ws, '.claude.json'), copies: [join(ws, 'backups')] });
    const planOf = async () => {
        const asked = await repairClaudeConfig(place(), null);
        if (!asked.ok || asked.done) throw new Error('it asked nothing');
        return asked.plan;
    };
    beforeEach(() => { writeFileSync(place().file, BROKEN); });

    it.each([
        ['read', 'EBUSY', `could not be read ${USED}`],
        ['read', 'EACCES', 'could not be read because Genie is not allowed to read it'],
        ['write', 'ENOSPC', `could not be written ${FULL}`],
        ['write', 'EIO', 'could not be written'],
    ])('%s (%s): in words, the code and the path in the log, the file as it was', async (call, code, words) => {
        const { agreed } = await planOf();
        hook.fail.set(call, { code });
        expect(await repairClaudeConfig(place(), agreed)).toEqual({ ok: false, reason: `.claude.json ${words}. Genie left it as it is.` });
        expect(log.filter((l) => l.includes(code) && l.includes(place().file))).toHaveLength(1);
        hook.fail.clear();
        expect(readFileSync(place().file, 'utf8')).toBe(BROKEN);
        // Once nothing is in the way, the same yes does it.
        expect(await repairClaudeConfig(place(), agreed)).toMatchObject({ ok: true, done: true });
    });

    it('something else under the name it is to be kept by: named without its folder, and nothing is changed', async () => {
        const { kept, agreed } = await planOf();
        writeFileSync(join(ws, kept), 'something else');
        expect(await repairClaudeConfig(place(), agreed)).toEqual({ ok: false, reason: `Genie left .claude.json as it is: ${kept} is already there with something else in it.` });
        expect([readFileSync(place().file, 'utf8'), readFileSync(join(ws, kept), 'utf8')]).toEqual([BROKEN, 'something else']);
    });
});
