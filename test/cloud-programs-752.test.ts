import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { cloudInstall } from '../src/core/cloud-accounts.js';
import { AWS_KEY, AWS_KEY_FINGERPRINT } from '../src/main/aws-signing-key.js';
import { CloudPrograms, installThroughToolchain, withCloudPrograms, type CloudProgramPorts } from '../src/main/cloud-programs.js';
import { cloudProgramStarter } from '../src/main/cloud-sign-in.js';
import { pgpKey, signatureProblem } from '../src/main/pgp-signature.js';
import { unzip } from '../src/main/unzip.js';

/**
 * Tynn #752: the AWS and Google programs an account's sign-in needs, installed by Genie for this person. Nothing of either is unpacked or
 * run before it is known to be the vendor's; the Toolchain lists one only once Genie has installed it, and updates it from then on.
 */
const dirs: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'cloud-programs-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const u16 = (n: number) => Buffer.from([n >> 8, n & 255]);
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const packet = (tag: number, body: Buffer) => Buffer.concat([Buffer.from([0x80 | (tag << 2) | 1]), u16(body.length), body]);
const mpi = (b: Buffer) => { let i = 0; while (b[i] === 0) i += 1; const v = b.subarray(i); return Buffer.concat([u16((v.length - 1) * 8 + (32 - Math.clz32(v[0]!))), v]); };
/** A key as somebody publishes one, and signatures made with it, as gpg writes them. */
function signer() {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = publicKey.export({ format: 'jwk' });
    const body = Buffer.concat([Buffer.from([4]), u32(1_700_000_000), Buffer.from([1]), mpi(Buffer.from(jwk.n!, 'base64url')), mpi(Buffer.from(jwk.e!, 'base64url'))]);
    const armored = `-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n${packet(6, body).toString('base64')}\n=AAAA\n-----END PGP PUBLIC KEY BLOCK-----`;
    const fingerprint = createHash('sha1').update(Buffer.concat([Buffer.from([0x99]), u16(body.length), body])).digest('hex');
    const signed = (data: Uint8Array) => {
        const created = Buffer.concat([Buffer.from([5, 2]), u32(1_700_000_100)]);
        const hashed = Buffer.concat([Buffer.from([4, 0, 1, 10]), u16(created.length), created]);
        const whole = Buffer.concat([data, hashed, Buffer.from([4, 0xff]), u32(hashed.length)]);
        return packet(2, Buffer.concat([hashed, u16(0), createHash('sha512').update(whole).digest().subarray(0, 2), mpi(sign('RSA-SHA512', whole, privateKey))]));
    };
    return { key: pgpKey(armored, fingerprint), armored, fingerprint, signed };
}

function zipOf(entries: ReadonlyArray<{ name: string; text?: string; mode?: number }>): Buffer {
    const locals: Buffer[] = [], central: Buffer[] = [];
    let at = 0;
    for (const { name, text = '', mode = 0o100644 } of entries) {
        const data = Buffer.from(text), n = Buffer.from(name), head = Buffer.alloc(30), dir = Buffer.alloc(46);
        head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
        dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE((3 << 8) | 20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt32LE(crc32(data), 16); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(n.length, 28);
        dir.writeUInt32LE((mode << 16) >>> 0, 38); dir.writeUInt32LE(at, 42);
        locals.push(head, n, data); central.push(dir, n);
        at += 30 + n.length + data.length;
    }
    const list = Buffer.concat(central), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
    return Buffer.concat([...locals, list, end]);
}

describe('a detached signature is checked against one key (Tynn #752)', () => {
    const s = signer(), data = Buffer.from('made-up program');
    it('the vendor’s own passes; another file, another signer and a cut signature do not', () => {
        expect(signatureProblem(data, s.signed(data), s.key)).toBeNull();
        expect(signatureProblem(Buffer.from('made-up program.'), s.signed(data), s.key)).toMatch(/signature/);
        expect(signatureProblem(data, signer().signed(data), s.key)).toMatch(/signature/);
        for (const cut of [0, 1, 20, 100]) expect(signatureProblem(data, s.signed(data).subarray(0, cut), s.key)).toMatch(/signature/);
        expect(signatureProblem(data, Buffer.from('<html>not found</html>'), s.key)).toMatch(/signature/);
    });
    it('a key that is not the one its vendor names is no key', () => {
        expect(() => pgpKey(s.armored, signer().fingerprint)).toThrow(/fingerprint/);
    });
    it('Amazon’s own key is the one Amazon names', () => {
        expect(pgpKey(AWS_KEY, AWS_KEY_FINGERPRINT).fingerprint).toBe('fb5db77fd5c118b80511ada8a6310acc4672475c');
    });
});

describe('unpacking a zip', () => {
    it('keeps what may be run runnable, and its folders', async () => {
        const dir = temp(), file = join(dir, 'a.zip');
        writeFileSync(file, zipOf([{ name: 'aws/', mode: 0o040755 }, { name: 'aws/dist/aws', text: 'program', mode: 0o100755 }, { name: 'aws/README.md', text: 'words' }]));
        await unzip(file, join(dir, 'out'));
        expect(readFileSync(join(dir, 'out', 'aws', 'dist', 'aws'), 'utf8')).toBe('program');
        expect(readFileSync(join(dir, 'out', 'aws', 'README.md'), 'utf8')).toBe('words');
        if (process.platform !== 'win32') expect(statSync(join(dir, 'out', 'aws', 'dist', 'aws')).mode & 0o111).not.toBe(0);
    });
    it.each([['out of its folder', { name: '../out.txt', text: 'x' }], ['a link', { name: 'aws/link', text: '/etc', mode: 0o120777 }]])('%s is refused', async (_name, entry) => {
        const dir = temp(), file = join(dir, 'a.zip');
        writeFileSync(file, zipOf([entry]));
        await expect(unzip(file, join(dir, 'in'))).rejects.toThrow();
        expect(existsSync(join(dir, 'out.txt'))).toBe(false);
    });
});

const AMAZON = 'CN="Amazon Web Services, Inc.", O="Amazon Web Services, Inc.", L=Seattle, S=Washington, C=US';
const clean = (p: string) => p.replaceAll('\\', '/');
/** A machine: its files by path, what the vendors serve, and what was started. */
function machine(over: Partial<CloudProgramPorts> = {}) {
    const files = new Map<string, string>(), calls: string[] = [], checks: string[] = [], fetched: string[] = [], events: string[] = [], served = new Map<string, Uint8Array | string>();
    const s = signer(), aws = { version: '' }, google = { version: '' };
    const under = (p: string) => [...files.keys()].filter((f) => f === clean(p) || f.startsWith(`${clean(p)}/`));
    const answers = { version: '', signature: { status: 'Valid', subject: AMAZON as string | null }, msi: 0 };
    const get = (url: string) => { fetched.push(url); return served.get(url) ?? null; };
    const ports: CloudProgramPorts = {
        platform: 'linux', arch: 'x64', root: '/g/cloud', systemRoot: 'C:/Windows', localAppData: 'C:/Users/example/AppData/Local', awsKey: () => s.key,
        fs: {
            exists: (p) => under(p).length > 0,
            list: (d) => [...new Set(under(d).map((f) => f.slice(clean(d).length + 1).split('/')[0]!))],
            mkdirp: () => {}, writeText: (p, c) => { files.set(clean(p), c); }, writeBytes: (p) => { events.push(`write ${clean(p).split('/').at(-1)}`); files.set(clean(p), 'bytes'); },
            rename: (a, b) => { for (const f of under(a)) { files.set(clean(b) + f.slice(clean(a).length), files.get(f)!); files.delete(f); } },
            removeTree: (p) => { for (const f of under(p)) files.delete(f); }, readText: (p) => files.get(clean(p)) ?? null,
        },
        run: async (binary, args, options) => {
            if (args.includes('--version')) checks.push(clean(options?.env?.['CLOUDSDK_CONFIG'] ?? 'the person’s own'));
            calls.push([clean(binary), ...args.map(clean)].join(' '));
            if (args.includes('--version')) {
                if (under(binary).length === 0) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
                return { stdout: answers.version || files.get(clean(args.find((a) => a.endsWith('gcloud.py')) ?? binary))!, exitCode: 0 };
            }
            if (args.includes('-xzf')) for (const f of ['bin/gcloud', 'lib/gcloud.py', 'platform/bundledpython/python.exe']) files.set(`${clean(args.at(-1)!)}/${f}`, `Google Cloud SDK ${google.version}`);
            if (!/msiexec/.test(binary)) return { stdout: '', exitCode: 0 };
            if (answers.msi === 0 || answers.msi === 3010) files.set('C:/Users/example/AppData/Local/Programs/Amazon/AWSCLIV2/aws.exe', `aws-cli/${aws.version} Python/3.14 Windows/11`);
            return { stdout: '', exitCode: answers.msi };
        },
        fetchBytes: async (url) => { const b = get(url); return b === null ? { ok: false, error: 'HTTP 404' } : { ok: true, body: Buffer.from(b as Uint8Array) }; },
        fetchText: async (url) => { const b = get(url); return b === null ? { ok: false, error: 'HTTP 404' } : { ok: true, body: String(b) }; },
        unzip: async (_archive, into) => { files.set(`${clean(into)}/aws/dist/aws`, `aws-cli/${aws.version} Python/3.14 Linux/6`); },
        signature: async (file) => { events.push(`asked ${clean(file).split('/').at(-1)}`); return answers.signature; },
        ...over,
    };
    const AWS = 'https://awscli.amazonaws.com', G = 'https://dl.google.com/dl/cloudsdk/channels/rapid';
    const serveAws = (version: string) => {
        aws.version = version;
        served.set(`${AWS}/v2/version.txt`, `${version}\n`);
        const zip = Buffer.from(`zip ${version}`);
        served.set(`${AWS}/awscli-exe-linux-x86_64-${version}.zip`, zip);
        served.set(`${AWS}/awscli-exe-linux-x86_64-${version}.zip.sig`, s.signed(zip));
        served.set(`${AWS}/AWSCLIV2-User-${version}.msi`, Buffer.from(`msi ${version}`));
    };
    const serveGoogle = (version: string, change: (c: { id: string; data: { source: string; checksum: string } }) => void = () => {}) => {
        google.version = version;
        const part = (id: string, os?: string, dependencies: string[] = []) => {
            const bytes = Buffer.from(`${id} ${version}`), source = `components/${id}.tar.gz`;
            served.set(`${G}/${source}`, bytes);
            const c = { id, dependencies, platform: os ? { operating_systems: [os], architectures: ['x86_64'] } : {}, data: { type: 'tar', source, checksum: createHash('sha256').update(bytes).digest('hex') } };
            change(c);
            return c;
        };
        served.set(`${G}/components-2.json`, JSON.stringify({ version, components: [part('core', undefined, ['core-nix', 'core-win', 'python-nix', 'python-win']), part('core-nix', 'LINUX'), part('core-win', 'WINDOWS'), part('python-nix', 'LINUX', ['core']), part('python-win', 'WINDOWS', ['core']), part('kubectl')] }));
    };
    return { ports, programs: new CloudPrograms(ports), calls, checks, fetched, events, served, answers, serveAws, serveGoogle, under };
}
const TOOLS = ['aws-cli', 'gcloud'] as const;
const windows = { platform: 'win32' as const, root: 'C:/g/cloud' };
const reasonOf = (r: unknown) => (r as { reason: string }).reason;

describe('installing one of them (Tynn #752)', () => {
    it.each(TOOLS)('%s: on Linux for this person only, and it is what the sign-in starts from then on', async (tool) => {
        const m = machine(), binary = tool === 'gcloud' ? 'gcloud' : 'aws'; m.serveAws('2.44.8'); m.serveGoogle('596.0.2');
        expect(m.programs.own(binary)).toBeNull();
        expect(await m.programs.install(tool, true)).toEqual({ kind: 'installed', version: tool === 'gcloud' ? '596.0.2' : '2.44.8' });
        const [program] = m.programs.own(binary)!;
        expect(clean(program!)).toMatch(/^[/]g[/]cloud[/]/);
        expect(m.under(program!)).toHaveLength(1);
        expect(m.calls.join('\n')).not.toMatch(/sudo|pkexec|aws[/]install/);
        // Only what this system needs, and nothing left of the download.
        if (tool === 'gcloud') expect(m.fetched.filter((u) => u.endsWith('.tar.gz')).map((u) => u.split('/').at(-1)).sort()).toEqual(['core-nix.tar.gz', 'core.tar.gz', 'python-nix.tar.gz']);
        expect(m.under('/g/cloud').filter((f) => f.includes('.new-'))).toEqual([]);
    });
    it('a key of Amazon’s that cannot be read stops no host: only an AWS archive is refused', async () => {
        vi.resetModules();
        vi.doMock('../src/main/aws-signing-key.js', () => ({ AWS_KEY: 'not a key', AWS_KEY_FINGERPRINT }));
        try {
            // What genie-host does with it at its start.
            const { CloudPrograms: Fresh } = await import('../src/main/cloud-programs.js');
            const m = machine(), programs = new Fresh({ ...m.ports, awsKey: undefined }); m.serveAws('2.44.8'); m.serveGoogle('596.0.2');
            expect(programs.own('aws')).toBeNull();
            expect(await programs.statuses()).toEqual([]);
            const r = await programs.install('aws-cli', true);
            expect(r).toMatchObject({ kind: 'not-installed' });
            expect(reasonOf(r)).toContain('Amazon’s key could not be read');
            expect(m.events).toEqual([]);
            expect(await programs.install('gcloud', true)).toMatchObject({ kind: 'installed' });
        } finally { vi.doUnmock('../src/main/aws-signing-key.js'); vi.resetModules(); }
    });
    it('what an install that was cut off left behind goes with the next one; another tool’s running install keeps its own', async () => {
        const m = machine(); m.serveAws('2.44.8'); m.serveGoogle('596.0.2');
        m.ports.fs.writeText('/g/cloud/.new-0000dead/half', 'x');
        const aws = m.programs.install('aws-cli', true);
        expect(m.under('/g/cloud/.new-0000dead')).toEqual([]);
        m.ports.fs.writeText('/g/cloud/.new-0000beef/its', 'x');
        const google = m.programs.install('gcloud', true);
        expect(m.under('/g/cloud/.new-0000beef')).toHaveLength(1);
        expect([await aws, await google]).toMatchObject([{ kind: 'installed' }, { kind: 'installed' }]);
    });
    it('without a yes nothing is even fetched', async () => {
        const m = machine(); m.serveAws('2.44.8');
        expect(await m.programs.install('aws-cli', false)).toMatchObject({ kind: 'refused' });
        expect(m.fetched).toEqual([]);
    });
    it('AWS on Linux: a file without Amazon’s signature is not written, let alone unpacked', async () => {
        const m = machine(); m.serveAws('2.44.8');
        m.served.set('https://awscli.amazonaws.com/awscli-exe-linux-x86_64-2.44.8.zip', Buffer.from('something else'));
        const r = await m.programs.install('aws-cli', true);
        expect(r).toMatchObject({ kind: 'not-installed' });
        expect(reasonOf(r)).toContain('signature');
        expect([m.events, m.calls, m.programs.own('aws')]).toEqual([[], [], null]);
    });
    it('Google: one part that is not what Google published, and nothing is unpacked', async () => {
        const m = machine(); m.serveGoogle('596.0.2');
        m.served.set('https://dl.google.com/dl/cloudsdk/channels/rapid/components/python-nix.tar.gz', Buffer.from('something else'));
        expect(reasonOf(await m.programs.install('gcloud', true))).toMatch(/sha256/);
        expect([m.events, m.calls, m.programs.own('gcloud')]).toEqual([[], [], null]);
    });
    it.each(['https://example.invalid/x.tar.gz', '//example.invalid/x.tar.gz', '../../../x.tar.gz', 'components/../../x.tar.gz'])('Google: a part from anywhere but its own folder is not fetched: %s', async (source) => {
        const m = machine(); m.serveGoogle('596.0.2', (c) => { if (c.id === 'core-nix') c.data.source = source; });
        expect(await m.programs.install('gcloud', true)).toMatchObject({ kind: 'not-installed' });
        expect(m.fetched.filter((u) => !u.startsWith('https://dl.google.com/dl/cloudsdk/channels/rapid/components') || u.includes('..'))).toEqual([]);
    });
    it.each([
        ['not signed', { status: 'NotSigned', subject: null }], ['changed', { status: 'HashMismatch', subject: AMAZON }],
        ['somebody else’s', { status: 'Valid', subject: 'CN=Example Ltd, O=Example Ltd' }], ['of a name that only begins like it', { status: 'Valid', subject: 'CN="Amazon Web Services, Inc. Example", O=Example' }],
    ])('AWS on Windows: an installer that is %s is not run', async (_name, signature) => {
        const m = machine(windows); m.serveAws('2.44.8'); m.answers.signature = signature;
        expect(await m.programs.install('aws-cli', true)).toMatchObject({ kind: 'not-installed' });
        expect(m.calls).toEqual([]);
        expect(m.under('C:/g/cloud')).toEqual([]);
    });
    it.each([0, 3010])('AWS on Windows: Amazon’s own installer for one person, asked for its signature first, with no window (it ends with %i)', async (code) => {
        const m = machine(windows); m.serveAws('2.44.8'); m.answers.msi = code;
        expect(await m.programs.install('aws-cli', true)).toEqual({ kind: 'installed', version: '2.44.8' });
        expect(m.events).toEqual(['write AWSCLIV2-User-2.44.8.msi', 'asked AWSCLIV2-User-2.44.8.msi']);
        expect(m.calls[0]).toMatch(/^C:[/]Windows[/]System32[/]msiexec[.]exe [/]i C:[/]g[/]cloud[/].*AWSCLIV2-User-2[.]44[.]8[.]msi [/]qn [/]norestart$/);
        expect(clean(m.programs.own('aws')![0]!)).toBe('C:/Users/example/AppData/Local/Programs/Amazon/AWSCLIV2/aws.exe');
    });
    it('AWS on Windows: an installer that ends badly is said, and is no install', async () => {
        const m = machine(windows); m.serveAws('2.44.8'); m.answers.msi = 1603;
        expect(reasonOf(await m.programs.install('aws-cli', true))).toContain('1603');
        expect(await m.programs.status('aws-cli')).toBeNull();
    });
    it('AWS on Windows: a computer whose rules forbid it is said to be that, not a number alone', async () => {
        const m = machine(windows); m.serveAws('2.44.8'); m.answers.msi = 1625;
        expect(reasonOf(await m.programs.install('aws-cli', true))).toContain('the rules of this computer do not let you install programs. Ask whoever manages it (Windows Installer code 1625)');
    });
    it('Google on Windows starts its own Python, never a batch file', async () => {
        const m = machine(windows); m.serveGoogle('596.0.2');
        await m.programs.install('gcloud', true);
        const own = m.programs.own('gcloud')!.map(clean);
        expect(own[0]).toMatch(/[/]platform[/]bundledpython[/]python[.]exe$/);
        expect(own.at(-1)).toMatch(/[/]lib[/]gcloud[.]py$/);
        expect(m.calls[0]).toMatch(/^C:[/]Windows[/]System32[/]tar[.]exe /);
    });
    it('one that says another version than was asked for is taken away again', async () => {
        const m = machine(); m.serveAws('2.44.8'); m.answers.version = 'aws-cli/1.2.3';
        expect(reasonOf(await m.programs.install('aws-cli', true))).toContain('1.2.3');
        expect(m.under('/g/cloud')).toEqual([]);
    });
    it('pressed twice at once it is one install', async () => {
        const m = machine(); m.serveAws('2.44.8');
        const both = await Promise.all([m.programs.install('aws-cli', true), m.programs.install('aws-cli', true)]);
        expect(both[0]).toEqual(both[1]);
        expect(m.fetched.filter((u) => u.endsWith('.zip'))).toHaveLength(1);
    });
});

describe('asking one for its version (Tynn #888)', () => {
    it('Google’s has a folder of its own in Genie’s, so the person’s settings of the same program are left alone', async () => {
        const m = machine(); m.serveGoogle('596.0.2');
        await m.programs.install('gcloud', true);
        await m.programs.status('gcloud');
        expect(m.checks.length).toBeGreaterThanOrEqual(2);
        expect([...new Set(m.checks)]).toEqual(['/g/cloud/.check-gcloud']);
    });
});

describe('in the Toolchain (Tynn #752)', () => {
    const rest = () => ({ probe: vi.fn(async () => []), probeTool: vi.fn(async (tool: string) => ({ tool })), install: vi.fn(async () => ({ kind: 'installed', version: '1' })), update: vi.fn(async () => ({ kind: 'unverified', reason: '' })), preview: vi.fn(async () => ({ refused: '' })) }) as unknown as Parameters<typeof withCloudPrograms>[0];

    it('no row until Genie has installed it, and then one like any other: current, or with an update', async () => {
        const m = machine(); m.serveAws('2.44.8');
        const tc = withCloudPrograms(rest(), m.programs);
        expect(await tc.probe()).toEqual([]);
        await tc.install!('aws-cli', true);
        expect(await tc.probe()).toMatchObject([{ tool: 'aws-cli', installed: '2.44.8', latest: '2.44.8', tone: 'up-to-date' }]);
        m.serveAws('2.45.0');
        expect(await tc.probeTool!('aws-cli')).toMatchObject({ installed: '2.44.8', latest: '2.45.0', tone: 'update-available' });
    });
    it('the page waits three seconds for what is newest and no more; its answer comes to the row later (Tynn #984)', async () => {
        let ask: CloudProgramPorts['fetchText'] = async () => ({ ok: true, body: '2.44.8' });
        const came = vi.fn(), m = machine({ newestCame: came, fetchText: (url) => ask(url) }); m.serveAws('2.44.8');
        await m.programs.install('aws-cli', true);
        let answer = (): void => {};
        ask = () => new Promise((done) => { answer = () => done({ ok: true, body: '2.45.0' }); });
        const tc = withCloudPrograms(rest(), m.programs);
        vi.useFakeTimers();
        try {
            const drawn = vi.fn(), page = tc.probe().then(drawn);
            await vi.advanceTimersByTimeAsync(2_900);
            expect(drawn).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(200);
            expect(drawn).toHaveBeenCalledWith([expect.objectContaining({ tool: 'aws-cli', installed: '2.44.8', latest: null, tone: 'unknown' })]);
            await page;
            expect(came).not.toHaveBeenCalled();
            answer();
            await vi.advanceTimersByTimeAsync(0);
            expect(came.mock.calls).toEqual([['aws-cli']]);
            // Read again then, as the page does: it is not asked a second time.
            ask = () => Promise.reject(new Error('asked again'));
            expect(await tc.probeTool!('aws-cli')).toMatchObject({ latest: '2.45.0', tone: 'update-available' });
        } finally { vi.useRealTimers(); }
    });
    it.each(TOOLS)('%s: Update puts the new one in, and only then takes the old one away', async (tool) => {
        const m = machine(); m.serveAws('2.44.8'); m.serveGoogle('596.0.2');
        const tc = withCloudPrograms(rest(), m.programs);
        await tc.install!(tool, true);
        const old = m.programs.own(tool === 'gcloud' ? 'gcloud' : 'aws')![0]!;
        m.serveAws('2.45.0'); m.serveGoogle('597.0.0');
        const [from, to] = tool === 'gcloud' ? ['596.0.2', '597.0.0'] : ['2.44.8', '2.45.0'];
        expect(await tc.update(tool)).toEqual({ kind: 'repaired', from, to });
        expect(m.under(old)).toEqual([]);
    });
    it('an update that fails leaves the one that was there', async () => {
        const m = machine(); m.serveAws('2.44.8');
        const tc = withCloudPrograms(rest(), m.programs);
        await tc.install!('aws-cli', true);
        const old = m.programs.own('aws')!;
        m.serveAws('2.45.0');
        m.served.set('https://awscli.amazonaws.com/awscli-exe-linux-x86_64-2.45.0.zip', Buffer.from('something else'));
        expect(await tc.update('aws-cli')).toMatchObject({ kind: 'unchanged', installed: '2.44.8' });
        expect(m.programs.own('aws')).toEqual(old);
        expect(m.under(old[0]!)).toHaveLength(1);
    });
    it('every other tool goes where it went', async () => {
        const m = machine(), base = rest(), tc = withCloudPrograms(base, m.programs);
        await tc.install!('git', true); await tc.probeTool!('git'); await tc.update('git', '2');
        expect(base.install).toHaveBeenCalledWith('git', true);
        expect(base.probeTool).toHaveBeenCalledWith('git');
        expect(base.update).toHaveBeenCalledWith('git', '2');
        expect(m.fetched).toEqual([]);
    });
});

describe('from the account (Tynn #752)', () => {
    it('it is the Toolchain’s own Install, and what that refused is said at the account', async () => {
        const act = vi.fn(async () => ({ toolchain: { refusals: [{ tool: 'git', reason: 'not this one' }] } }));
        const features = { act } as unknown as Parameters<typeof installThroughToolchain>[0];
        expect(await installThroughToolchain(features, 'aws-cli')).toEqual({ ok: true });
        expect(act.mock.calls[0]).toEqual([{ kind: 'toolchain.install', tool: 'aws-cli', consent: true }, expect.objectContaining({ origin: 'local-window' })]);
        act.mockResolvedValueOnce({ toolchain: { refusals: [{ tool: 'aws-cli', reason: 'no room on the disk' }] } });
        expect(await installThroughToolchain(features, 'aws-cli')).toEqual({ ok: false, reason: 'The AWS CLI was not installed: no room on the disk.' });
        expect(await installThroughToolchain(null, 'aws-cli')).toMatchObject({ ok: false });
    });
    it('the sign-in starts the one Genie installed, with its own first words before the question', async () => {
        const start = cloudProgramStarter((binary) => (binary === 'aws' ? [process.execPath, '-e', 'process.exit(process.argv.slice(1).join(" ") === "sso login" ? 7 : 8)', '--'] : null));
        expect(await start('aws', ['sso', 'login'], { env: { ...process.env } as Record<string, string> }).ended).toMatchObject({ exitCode: 7 });
    });
});

describe('what an account offers when its program is not there (Tynn #752)', () => {
    it('Genie’s install; everything on macOS: its vendor’s page', () => {
        for (const platform of ['linux', 'win32'] as const) {
            expect(cloudInstall('bedrock', platform)).toMatchObject({ tool: 'aws-cli' });
            expect(cloudInstall('vertex', platform)).toMatchObject({ tool: 'gcloud' });
            expect(cloudInstall('foundry', platform)).toMatchObject({ tool: 'azure-cli' });
        }
        for (const kind of ['bedrock', 'vertex', 'foundry'] as const) expect(cloudInstall(kind, 'darwin')).toHaveProperty('page', expect.stringMatching(/^https:[/][/](aws[.]amazon|cloud[.]google|learn[.]microsoft)[.]com[/]/));
    });
});
