import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyLines, keysInText, keysSaid, type KeysRead } from '../src/core/deploy-keys.js';
import { redactSecrets } from '../src/main/deploy-audit.js';
import { keyLook, type OwnTexts } from '../src/main/deploy-keys.js';
import { approvalClass, makePlan, type PlanInput } from '../src/main/deploy-plan.js';
import type { Reply } from '../src/main/deploy-provider.js';
import { ProviderSessions } from '../src/main/deploy-session.js';
import { rulesFrom } from '../src/core/deploy-rules.js';

/** KEYS IN WHAT IS ABOUT TO BE DEPLOYED (Tynn #876). The repositories are real ones, made here. Every key is made up, and put together here, so that no scanner takes this file for a leak. */
const A = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const s = (...parts: string[]): string => parts.join('');
const DO = s('dop', '_v1_', A), VERCEL = s('vc', 'p_', A), AWS = s('AK', 'IA', 'ABCDEFGHIJKLMNOP'), CANARY = 'canary-0f3a9c-of-this-account';
const URL_ = 'https://git.example/team/web.git';
const none: OwnTexts = () => [], canary: OwnTexts = (text) => (text.includes(CANARY) ? [text.indexOf(CANARY)] : []);

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
const folder = (): string => { const dir = mkdtempSync(join(tmpdir(), 'deploy-keys-')); dirs.push(dir); return dir; };

function repository(files: Readonly<Record<string, string | Buffer>>) {
    const dir = folder(), git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@git.example', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
    const write = (all: typeof files): string => {
        for (const [name, text] of Object.entries(all)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); }
        git('add', '--all'); git('commit', '--quiet', '-m', 'x');
        return git('rev-parse', 'HEAD');
    };
    git('init', '--quiet');
    const commit = write(files);
    /** The address is as a person's would be, and git finds the folder behind it. */
    const env = { GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${dir.replaceAll(/[\\]/g, '/')}.insteadOf`, GIT_CONFIG_VALUE_0: URL_ };
    return { dir, commit, write, git, env };
}
const looked = (at: string, repo: ReturnType<typeof repository>, own: OwnTexts = none, commit = repo.commit) => keyLook(at, undefined, repo.env).look({ workspaceId: 'ws-1', url: URL_, commit, own });
const places = (keys: KeysRead | undefined): unknown => (keys?.looked ? keys.found.map((k) => [k.file, k.line, k.what]) : keys);

describe('a commit that is about to be deployed', () => {
    it('CONTROL: a clean one has nothing to say, and nothing of it stays on this disk', async () => {
        const at = folder(), repo = repository({ 'src/app.ts': 'const token = process.env.API_TOKEN;\nconst password = "changeme-1234567";\n', 'README.md': '# x\n' });
        expect(await looked(at, repo)).toBeUndefined();
        expect(readdirSync(at)).toEqual([]);
        mkdirSync(join(at, 'look-left', 'objects'), { recursive: true });
        const again = keyLook(at, undefined, repo.env);
        // One that starts at once is not taken with it.
        expect(await again.look({ workspaceId: 'ws-1', url: URL_, commit: repo.commit, own: none })).toBeUndefined();
        await vi.waitFor(() => expect(readdirSync(at)).toEqual([]));
    });

    it('names file, line and kind of each, and the key nowhere', async () => {
        const at = folder(), repo = repository({
            'config/live settings.yml': `a: 1\nb: 2\ntoken: ${DO}\n`, 'web/a.js': `x("${VERCEL}")`, 'ümlaut/über.txt': `\n${AWS}\n`,
            'win.ps1': Buffer.from(`one\r\n$k = "${DO}"\r\n`, 'utf16le'), 'logo.png': Buffer.from([0x89, 0x50, 0xff, 0xfe, 0x00, 0x0a]), 'empty.txt': '',
        });
        const keys = await looked(at, repo);
        expect(places(keys)).toEqual(expect.arrayContaining([
            ['config/live settings.yml', 3, 'a DigitalOcean token'], ['web/a.js', 1, 'a Vercel token'], ['ümlaut/über.txt', 2, 'an AWS key'], ['win.ps1', 2, 'a DigitalOcean token'],
        ]));
        expect((places(keys) as unknown[]).length).toBe(4);
        for (const key of [DO, VERCEL, AWS]) expect(JSON.stringify(keys)).not.toContain(key.slice(8));
        expect(keyLines(keys)[0]).toBe('4 places look like a key:');
        expect(keyLines(keys)).toContain('“config/live settings.yml”, line 3: looks like a DigitalOcean token');
    });

    it('the sign-in of the account in use is found, whatever it looks like', async () => {
        const keys = await looked(folder(), repository({ 'notes.txt': `one\nit is ${CANARY}\n` }), canary);
        expect(keys).toMatchObject({ looked: true, found: [{ file: 'notes.txt', line: 2, own: true }] });
        expect(JSON.stringify(keys)).not.toContain('canary');
    });

    it('it is the commit that is read, not what is newer in the repository', async () => {
        const repo = repository({ 'a.txt': 'x' }), next = repo.write({ 'a.txt': DO });
        expect(await looked(folder(), repo)).toBeUndefined();
        expect(places(await looked(folder(), repo, none, next))).toEqual([['a.txt', 1, 'a DigitalOcean token']]);
    });

    it('a big one is read in parts, to its last file', async () => {
        const filler = 'x'.repeat(3 * 1024 * 1024);
        const repo = repository({ ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`f${i}.txt`, `${i}${filler}`])), 'huge.txt': `${filler}${filler}${filler}${filler}\n${AWS}`, 'z.txt': DO });
        expect(places(await looked(folder(), repo))).toEqual([['huge.txt', 2, 'an AWS key'], ['z.txt', 1, 'a DigitalOcean token']]);
    }, 60_000);

    it.each<[string, (repo: ReturnType<typeof repository>) => { url?: string; commit?: string }, string]>([
        ['a commit that is not there', () => ({ commit: 'f'.repeat(40) }), 'the repository could not be read.'], ['a commit cut short', (r) => ({ commit: r.commit.slice(0, 12) }), 'the commit is not known in full.'],
        ['an option in place of a commit', () => ({ commit: '--upload-pack=x' }), 'the commit is not known in full.'], ['a repository without an address', () => ({ url: '' }), 'the repository has no address that Genie can read.'], ['an address that holds a sign-in', () => ({ url: `https://x:${CANARY}@git.example/team/web.git` }), 'the repository has no address that Genie can read.'],
    ])('%s: Genie says that it could not look and why, in its own words', async (_what, over, reason) => {
        const at = folder(), repo = repository({ 'a.txt': 'x' }), keys = await keyLook(at, undefined, repo.env).look({ workspaceId: 'ws-1', url: URL_, commit: repo.commit, own: none, ...over(repo) });
        expect(keys).toEqual({ looked: false, reason });
        expect(readdirSync(at)).toEqual([]);
    });
});

/** A block as a program writes it: every key of one kind begins with the same line. */
const block = (body: string, kind = 'OPENSSH PRIVATE KEY'): string => s('-----BEGIN ', kind, '-----\n', body, '\n-----END ', kind, '-----');

describe('what was not looked through', () => {
    const commitWith = (repo: ReturnType<typeof repository>, ...links: readonly (readonly [path: string, id: string])[]): string => {
        for (const [path, id] of links) repo.git('update-index', '--add', '--cacheinfo', `160000,${id},${path}`);
        repo.git('commit', '--quiet', '-m', 'links');
        return repo.git('rev-parse', 'HEAD');
    };
    const pointer = (oid: string): string => `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize 12345\n`;

    it('a submodule and a file in Git LFS are named, and wait; once let pass they are asked about again only when they are others', async () => {
        const at = folder(), repo = repository({ 'a.txt': 'x', 'big/data.bin': pointer('1'.repeat(64)) }), look = keyLook(at, undefined, repo.env);
        const commit = commitWith(repo, ['libs/shared', 'a'.repeat(40)]), read = (of: string) => look.look({ workspaceId: 'ws-1', url: URL_, commit: of, own: none });
        const keys = await read(commit);
        expect(keys).toMatchObject({ looked: true, found: [], unread: [{ file: 'big/data.bin', what: 'a file in Git LFS' }, { file: 'libs/shared', what: 'a submodule' }] });
        expect(keyLines(keys)).toEqual(['Not looked through for keys: “big/data.bin”, a file in Git LFS', 'Not looked through for keys: “libs/shared”, a submodule']);
        look.letPass('ws-1', keys);
        expect(await read(commit)).toBeUndefined();
        expect(await read(commitWith(repo, ['libs/shared', 'b'.repeat(40)]))).toMatchObject({ found: [], unread: [{ file: 'libs/shared' }] });
    });
    it('a compressed file is named, whatever it is called; once let pass it is asked about again only when it is another', async () => {
        const at = folder(), gz = (text: string) => gzipSync(Buffer.from(text)), repo = repository({ 'a.txt': 'x', 'backup.bin': gz('one'), 'b.zip': Buffer.from([0x50, 0x4b, 3, 4, 20, 0, 0, 0]), 'c.7z': Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0]), 'd.xz': Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0]), 'e.zst': Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0]), 'f.bz2': Buffer.from('BZh91AY&SY'), 'g.rar': Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 7, 0]), 'h.js.br': 'x' }), look = keyLook(at, undefined, repo.env);
        const read = (commit: string) => look.look({ workspaceId: 'ws-1', url: URL_, commit, own: none }), keys = await read(repo.commit);
        expect(keys?.looked && keys.unread?.map((n) => [n.file, n.what])).toEqual(['backup.bin', 'b.zip', 'c.7z', 'd.xz', 'e.zst', 'f.bz2', 'g.rar', 'h.js.br'].sort().map((file) => [file, 'a compressed file']));
        expect(keyLines(keys)).toContain('Not looked through for keys: “b.zip”, a compressed file');
        look.letPass('ws-1', keys);
        expect(await read(repo.commit)).toBeUndefined();
        expect(await read(repo.write({ 'backup.bin': gz('two') }))).toMatchObject({ found: [], unread: [{ file: 'backup.bin' }] });
    });
    it('CONTROL: a text that only speaks of such files, and a picture, are none', async () => {
        expect(await looked(folder(), repository({ 'a.md': 'PK and Rar! and BZh are how they begin', 'b.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }))).toBeUndefined();
    });
    it('CONTROL: a text that only speaks of Git LFS is read as any other', async () => {
        expect(places(await looked(folder(), repository({ 'a.md': `See ${pointer('1'.repeat(64))} and ${DO}` })))).toEqual([['a.md', 4, 'a DigitalOcean token']]);
    });
    it('the sign-in in use could not be read: Genie says so, and does not say that there is nothing', async () => {
        const at = folder(), repo = repository({ 'a.txt': 'x' });
        expect(await keyLook(at, undefined, repo.env).look({ workspaceId: 'ws-1', url: URL_, commit: repo.commit, own: null })).toEqual({ looked: false, reason: 'the sign-in Genie uses there could not be read on this computer.' });
    });
    it('more than a person can go through is not shown as if it were all of it, and lets nothing pass; the sign-in in use is still said', async () => {
        const many = Array.from({ length: 600 }, (_, i) => s('AK', 'IA', String(1_000_000_000_000_000 + i))).join('\n'), at = folder(), repo = repository({ 'a.txt': many, 'b.txt': CANARY }), look = keyLook(at, undefined, repo.env);
        const keys = await look.look({ workspaceId: 'ws-1', url: URL_, commit: repo.commit, own: none });
        expect(keys).toEqual({ looked: false, reason: 'more than 500 places look like a key, too many to show.' });
        look.letPass('ws-1', keys);
        expect(readdirSync(at)).toEqual([]);
        expect(places(await looked(at, repo, canary))).toEqual([['b.txt', 1, 'the sign-in Genie uses here']]);
    });
});

describe('more of it was not looked through than a person can go through', () => {
    const pointers = (count: number): Record<string, string> => Object.fromEntries(Array.from({ length: count }, (_, i) => [`big/${i}.bin`, `version https://git-lfs.github.com/spec/v1\noid sha256:${String(i).padStart(64, '0')}\nsize 12345\n`]));
    it('the key that was found is still named, the others are one line with their number, and a yes lets the key pass and not them', async () => {
        const at = folder(), repo = repository({ ...pointers(501), 'config/live.yml': `a: 1\ntoken: ${DO}\n` }), look = keyLook(at, undefined, repo.env);
        const read = (commit = repo.commit) => look.look({ workspaceId: 'ws-1', url: URL_, commit, own: none }), keys = await read();
        expect(places(keys)).toEqual([['config/live.yml', 2, 'a DigitalOcean token']]);
        expect(keyLines(keys)).toEqual(['1 place looks like a DigitalOcean token:', '“config/live.yml”, line 2', 'Not looked through for keys: 501 files in Git LFS, submodules or compressed files']);
        look.letPass('ws-1', keys);
        const next = await read();
        expect([places(next), keyLines(next)]).toEqual([[], ['Not looked through for keys: 501 files in Git LFS, submodules or compressed files']]);
        // The plan's hash is of this answer: other files, as many of them, are another plan.
        const other = await read(repo.write({ 'big/0.bin': pointers(502)['big/501.bin']! }));
        expect(keyLines(other)).toEqual(keyLines(next));
        expect(other).not.toEqual(next);
        expect(await read()).toEqual(next);
    }, 60_000);
    it('CONTROL: as many as a person can go through are named one by one', async () => {
        const lines = keyLines(await looked(folder(), repository(pointers(500))));
        expect([lines.length, lines[0]]).toEqual([500, 'Not looked through for keys: “big/0.bin”, a file in Git LFS']);
    }, 60_000);
    it('the sign-in in use is still found beside them', async () => {
        expect(places(await looked(folder(), repository({ ...pointers(501), 'notes.txt': CANARY }), canary))).toEqual([['notes.txt', 1, 'the sign-in Genie uses here']]);
    }, 60_000);
});

describe('a big repository does not hold this computer\'s host', () => {
    it('8 MB with 20 000 places in it: the thread is free meanwhile', async () => {
        const line = `${'x'.repeat(380)} ${AWS}\n`, repo = repository({ 'big.txt': line.repeat(20_000) });
        let last = performance.now(), longest = 0;
        const tick = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 5);
        try { expect(await looked(folder(), repo)).toMatchObject({ looked: false }); } finally { clearInterval(tick); }
        expect(longest).toBeLessThan(1_000);
    }, 60_000);
    it('the lines are right however many there are', async () => {
        const keys = await looked(folder(), repository({ 'a.txt': Array.from({ length: 300 }, (_, i) => `${'\n'.repeat(i % 3)}${s('AK', 'IA', String(1_000_000_000_000_000 + i))}`).join('\n') }));
        const lines = keys?.looked ? keys.found.map((k) => k.line) : [];
        let at = 1;
        expect(lines).toEqual(Array.from({ length: 300 }, (_, i) => { at += i % 3; return at++; }));
    });
});

describe('what the person let pass', () => {
    it('one private key does not let another one pass, though both begin with the same line', async () => {
        const at = folder(), repo = repository({ 'one.pem': block('first-body') }), look = keyLook(at, undefined, repo.env);
        look.letPass('ws-1', await look.look({ workspaceId: 'ws-1', url: URL_, commit: repo.commit, own: none }));
        expect(await looked(at, repo)).toBeUndefined();
        expect(places(await looked(at, repo, none, repo.write({ 'two.pem': `# mine\n${block('second-body')}\n` })))).toEqual([['two.pem', 2, 'a private key']]);
        // One that is cut off counts with all that follows it.
        const cut = s('-----BEGIN ', 'RSA PRIVATE KEY-----\n');
        const third = repo.write({ 'two.pem': 'x', 'cut.pem': `${cut}one` });
        look.letPass('ws-1', await look.look({ workspaceId: 'ws-1', url: URL_, commit: third, own: none }));
        expect(places(await looked(at, repo, none, repo.write({ 'cut.pem': `${cut}another` })))).toEqual([['cut.pem', 1, 'a private key']]);
    });

    it('a first line of a key that stands alone in the code does not cover the real key below it', async () => {
        const header = s('-----BEGIN ', 'RSA PRIVATE KEY-----'), at = folder(), harmless = `const HEADER = '${header}';\n`, repo = repository({ 'a.ts': harmless }), look = keyLook(at, undefined, repo.env);
        const both = repo.write({ 'a.ts': `${harmless}${'// more\n'.repeat(200)}${block('the-real-one', 'RSA PRIVATE KEY')}\n` }), keys = await look.look({ workspaceId: 'ws-1', url: URL_, commit: both, own: none });
        expect(places(keys)).toEqual([['a.ts', 1, 'a private key'], ['a.ts', 202, 'a private key']]);
        look.letPass('ws-1', keys?.looked ? { looked: true, found: keys.found.slice(0, 1) } : keys);
        expect(places(await looked(at, repo, none, both))).toEqual([['a.ts', 202, 'a private key']]);
    });

    it('is not asked about again, elsewhere in the repository too; another key is, and so is another workspace', async () => {
        const at = folder(), repo = repository({ 'a.txt': DO }), look = keyLook(at, undefined, repo.env);
        look.letPass('ws-1', await look.look({ workspaceId: 'ws-1', url: URL_, commit: repo.commit, own: none }));
        const next = repo.write({ 'b.txt': `\n${DO}`, 'c.txt': VERCEL });
        expect(places(await looked(at, repo, none, next))).toEqual([['c.txt', 1, 'a Vercel token']]);
        expect(places(await keyLook(at, undefined, repo.env).look({ workspaceId: 'ws-2', url: URL_, commit: repo.commit, own: none }))).toEqual([['a.txt', 1, 'a DigitalOcean token']]);
        expect(readFileSync(join(at, 'keys-let-pass.json'), 'utf8')).not.toContain(DO.slice(8));
    });

    it('never holds the account\'s own sign-in', async () => {
        const at = folder(), repo = repository({ 'a.txt': CANARY }), look = keyLook(at, undefined, repo.env), found = await looked(at, repo, canary);
        look.letPass('ws-1', found);
        expect(await looked(at, repo, canary)).toEqual(found);
        // Not even where the file of what was let pass says so.
        writeFileSync(join(at, 'keys-let-pass.json'), JSON.stringify({ 'ws-1': ['own'] }));
        expect(await looked(at, repo, canary)).toEqual(found);
    });

    it('a file that cannot be read is not written over, and the yes to a deploy goes on', async () => {
        const at = folder(), repo = repository({ 'a.txt': DO }), look = keyLook(at, undefined, repo.env), found = await looked(at, repo, none), file = join(at, 'keys-let-pass.json');
        // A folder in its place cannot be read on any system.
        mkdirSync(file, { recursive: true });
        writeFileSync(join(file, 'mine'), 'x');
        look.letPass('ws-1', found);
        expect([readFileSync(join(file, 'mine'), 'utf8'), readdirSync(at)]).toEqual(['x', ['keys-let-pass.json']]);
        expect(await looked(at, repo, none)).toEqual(found);
    });

    it('a file that cannot be read lets nothing pass', async () => {
        const at = folder(), repo = repository({ 'a.txt': DO });
        writeFileSync(join(at, 'keys-let-pass.json'), '{"ws-1":');
        expect(places(await looked(at, repo))).toEqual([['a.txt', 1, 'a DigitalOcean token']]);
    });
});

describe('the shapes', () => {
    it.each([
        ['a DigitalOcean token', s('doo', '_v1_', A)], ['a DigitalOcean token', s('dor', '_v1_', A)], ['a Render key', s('rn', 'd_', A)], ['an Azure secret', s('abc', '8Q', '~', A.slice(0, 34))],
        ['a private key', s('-----BEGIN ', 'OPENSSH PRIVATE KEY-----')], ['a private key', s('-----BEGIN ', 'PGP PRIVATE KEY BLOCK-----')], ['a private key', s('-----BEGIN ', 'PRIVATE KEY-----')], ['a GitHub token', s('gh', 'p_', A)], ['a Stripe key', s('sk', '_live_', A)], ['an AI provider’s key', s('sk', '-ant-', A)],
    ])('%s', (what, key) => { expect(keysInText(`see "${key}" here`).map((k) => [k.what, k.at])).toEqual([[what, 5]]); });

    it('each private key is one place, wherever the one before it ends', () => {
        const RSA = 'RSA PRIVATE KEY', EC = 'EC PRIVATE KEY', begin = (kind: string): string => s('-----BEGIN ', kind, '-----'), end = (kind: string): string => s('-----END ', kind, '-----');
        const found = (text: string): string[] => keysInText(text).map((k) => k.text);
        const one = block('one', RSA), two = block('two', RSA), ec = block('three', EC);
        expect(found(`${one}\n${two}${ec}`)).toEqual([one, two, ec]);
        // The end of another kind is not its end, and what follows belongs to it, up to the next one that begins.
        const wrong = `${begin(RSA)}\nbody\n${end(EC)}\nafter\n`;
        expect(found(`${wrong}${ec}`)).toEqual([wrong, ec]);
        expect(found(`${begin(RSA)}${begin(RSA)}${one}`)).toEqual([begin(RSA), begin(RSA), one]);
        // Something else that begins in between is no private key: what stands behind it still counts.
        const cert = `${begin(RSA)}\n${s('-----BEGIN ', 'CERTIFICATE-----')}\nbody\n`;
        expect(found(cert)).toEqual([cert]);
    });
    it.each<[string, string]>([
        ['very many that begin and never end', s('-----BEGIN ', 'RSA PRIVATE KEY-----\n').repeat(100_000)],
        ['one that begins, and very much that is nearly another beginning', s('-----BEGIN ', 'RSA PRIVATE KEY-----\n') + s('-----BEGIN ', 'RSA PRIVATE KEX-----\n').repeat(100_000)],
        ['one that begins, and very many ends of another kind', s('-----BEGIN ', 'RSA PRIVATE KEY-----\n') + s('-----END ', 'EC PRIVATE KEY-----\n').repeat(100_000)],
    ])('it takes no longer than the text is long: %s', (_what, text) => {
        const took = (of: string): number => { const from = performance.now(); keysInText(of); return performance.now() - from; };
        took(text);
        expect(took(text)).toBeLessThan(2_000);
    }, 60_000);

    it.each(['password: "x9kQ2mVb7LpT"', s('pk', '_live_', A), s('sk', '_test_', A), 'commit 91b47b04a1b2c3d4e5f60718293a4b5c6d7e8f90', '-----BEGIN PUBLIC KEY-----', 'dop_v1_…', 'https://git.example/a?b=1'])('no key by itself: %s', (text) => { expect(keysInText(text)).toEqual([]); });

    it.each([s('doo', '_v1_', A), s('dor', '_v1_', A), DO])('the record holds none of DigitalOcean\'s either', (key) => { expect(redactSecrets(`x ${key} y`, [])).toBe('x [redacted] y'); });
});

/** Of a person who lets agents deploy again. */
const USUAL = rulesFrom([{ deeds: { again: 'alone' } }]);

describe('the sign-in of the account', () => {
    const own = (read: () => Promise<Reply<{ readonly kept: string | null }>>) => new ProviderSessions({ markKey: 'x', run: async () => ({ ok: true, text: '', errors: '', exit: 0 }), fetch }).ownTexts({ accountId: 'a', how: 'key', signIn: 's', identity: null, kept: { read, write: async () => ({ ok: true }) } });
    const find = async (kept: string | null, text: string) => (await own(async () => ({ ok: true, kept })))!(text);
    it.each<[string, () => Promise<Reply<{ readonly kept: string | null }>>]>([
        ['the keychain says no', async () => ({ ok: false, why: 'unreachable', reason: 'locked' })], ['the keychain breaks', async () => { throw new Error('gone'); }],
        ['nothing in it is known to be secret', async () => ({ ok: true, kept: '{"a":"b"}' })], ['it is too short to look for', async () => ({ ok: true, kept: 'short' })],
    ])('%s: it is not known, which is not the same as not there', async (_what, read) => { expect(await own(read)).toBeNull(); });
    it.each<[string, string | null, string, readonly number[]]>([
        ['a plain key', CANARY, `x ${CANARY} ${CANARY}`, [2, 3 + CANARY.length]],
        ['each secret of one that has parts', JSON.stringify({ access: CANARY, refreshToken: 'refresh-canary-77', scope: 'read write admin', expiresAt: '2026-12-30T10:00:00Z', tokenType: 'bearer-of-this' }), 'read write admin refresh-canary-77 bearer-of-this 2026-12-30T10:00:00Z', [17]],
        ['its ids are no secret', JSON.stringify({ clientId: 'client-0123456789', token: CANARY }), 'client-0123456789', []], ['the provider\'s program keeps it', null, 'null', []],
    ])('%s', async (_what, kept, text, at) => { expect(await find(kept, text)).toEqual(at); });
});

describe('the plan', () => {
    const plan = (keys: KeysRead | undefined, over: Partial<PlanInput> = {}) => makePlan({ target: { id: 't', accountId: 'a', provider: 'vercel', deployedBefore: true, adopted: false, managed: true }, steps: [{ kind: 'deploy', resource: { kind: 'app', name: 'web' } }], live: null, bill: { notKnown: false, monthly: [], once: [] }, keys, ...over });
    const found = (line = 3): KeysRead => ({ looked: true, found: [{ file: 'a.yml', line, what: 'a DigitalOcean token', mark: 'm', own: false }] });
    it('goes alone when nothing was found, and never when something was or Genie could not look', () => {
        expect(approvalClass(plan(undefined), USUAL, 'agent').cls).toBe('alone');
        expect(approvalClass(plan(found()), USUAL, 'agent')).toEqual({ cls: 'approval', why: 'It holds what looks like a key.' });
        expect(approvalClass(plan({ looked: false, reason: 'x' }), USUAL, 'agent')).toEqual({ cls: 'approval', why: 'Genie could not look for keys in it.' });
    });
    it('a rule that says never still says so', () => { expect(approvalClass(plan(found()), { ...USUAL, deeds: { ...USUAL.deeds, again: 'never' } }, 'agent').cls).toBe('refused'); });
    it('an approval is for these keys at these places, and no others', () => {
        expect(plan(found()).hash).toBe(plan(found()).hash);
        const unread = (id: string): KeysRead => ({ looked: true, found: [], unread: [{ file: 'libs/shared', what: 'a submodule', mark: id }] });
        expect(new Set([plan(undefined).hash, plan(found()).hash, plan(found(4)).hash, plan(unread('1')).hash, plan(unread('2')).hash]).size).toBe(5);
        expect(approvalClass(plan(unread('1')), USUAL, 'agent')).toEqual({ cls: 'approval', why: 'Genie could not look through all of it.' });
    });
    it('all that one yes lets pass is said, and counted', () => {
        const many: KeysRead = { looked: true, found: Array.from({ length: 9 }, (_, i) => ({ file: `f${i}`, line: 1, what: 'an AWS key', mark: String(i), own: false })) };
        expect([keyLines(many).length, keyLines(many)[0], keyLines(many).at(-1)]).toEqual([10, '9 places look like an AWS key:', '“f8”, line 1']);
    });
    it('places of several kinds: each says its own, and the count says none of them', () => {
        const at = (file: string, what: string) => ({ file, line: 2, what, mark: file, own: false }), two: KeysRead = { looked: true, found: [at('a.yml', 'an AWS key'), at('b.yml', 'a Stripe key')], unread: [{ file: 'libs/shared', what: 'a submodule', mark: 'm' }] };
        expect(keyLines(two)).toEqual(['2 places look like a key:', '“a.yml”, line 2: looks like an AWS key', '“b.yml”, line 2: looks like a Stripe key', 'Not looked through for keys: “libs/shared”, a submodule']);
        expect(keysSaid(two)).toEqual([
            { as: 'count', text: '2 places look like a key:', kind: null }, { as: 'place', text: '“a.yml”, line 2', kind: 'looks like an AWS key' },
            { as: 'place', text: '“b.yml”, line 2', kind: 'looks like a Stripe key' }, { as: 'note', text: 'Not looked through for keys: “libs/shared”, a submodule', kind: null },
        ]);
    });
});
