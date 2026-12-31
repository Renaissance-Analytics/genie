import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyLines, keysInText, type KeysRead } from '../src/core/deploy-keys.js';
import { redactSecrets } from '../src/main/deploy-audit.js';
import { keyLook, type OwnTexts } from '../src/main/deploy-keys.js';
import { approvalClass, makePlan, type PlanInput } from '../src/main/deploy-plan.js';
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
        expect(keyLines(keys)).toContain('config/live settings.yml, line 3: looks like a DigitalOcean token');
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

describe('what the person let pass', () => {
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
        ['a private key', s('-----BEGIN ', 'OPENSSH PRIVATE KEY-----')], ['a GitHub token', s('gh', 'p_', A)], ['a Stripe key', s('sk', '_live_', A)], ['an AI provider’s key', s('sk', '-ant-', A)],
    ])('%s', (what, key) => { expect(keysInText(`see "${key}" here`).map((k) => [k.what, k.at])).toEqual([[what, 5]]); });

    it.each(['password: "x9kQ2mVb7LpT"', s('pk', '_live_', A), s('sk', '_test_', A), 'commit 91b47b04a1b2c3d4e5f60718293a4b5c6d7e8f90', '-----BEGIN PUBLIC KEY-----', 'dop_v1_…', 'https://git.example/a?b=1'])('no key by itself: %s', (text) => { expect(keysInText(text)).toEqual([]); });

    it.each([s('doo', '_v1_', A), s('dor', '_v1_', A), DO])('the record holds none of DigitalOcean\'s either', (key) => { expect(redactSecrets(`x ${key} y`, [])).toBe('x [redacted] y'); });
});

/** Of a person who lets agents deploy again. */
const USUAL = rulesFrom([{ deeds: { again: 'alone' } }]);

describe('the sign-in of the account', () => {
    const find = async (kept: string | null, text: string) => (await new ProviderSessions({ markKey: 'x', run: async () => ({ ok: true, text: '', errors: '', exit: 0 }), fetch }).ownTexts({ accountId: 'a', how: 'key', signIn: 's', identity: null, kept: { read: async () => ({ ok: true, kept }), write: async () => ({ ok: true }) } }))(text);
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
        expect(new Set([plan(undefined).hash, plan(found()).hash, plan(found(4)).hash]).size).toBe(3);
    });
    it('many are said in few lines', () => {
        const many: KeysRead = { looked: true, found: Array.from({ length: 9 }, (_, i) => ({ file: `f${i}`, line: 1, what: 'an AWS key', mark: String(i), own: false })) };
        expect([keyLines(many).length, keyLines(many).at(-1)]).toEqual([6, 'and 4 more']);
    });
});
