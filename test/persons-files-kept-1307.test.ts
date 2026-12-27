import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentFilesHealth } from '../src/core/agent-files-health.js';
import { COMPLIANCE_IGNORE_OPTION } from '../src/core/compliance/consent.js';
import { GENIE_IGNORES } from '../src/main/agent-gitignore.js';
import { ComplianceFiles } from '../src/main/compliance-files.js';
import { ComplianceHeld } from '../src/main/compliance-held.js';
import { ComplianceHost } from '../src/main/compliance-host.js';
import { featureWorkspaceFiles } from '../src/main/feature-workspace-files.js';
import { setGitReadPolicy } from '../src/main/git-read-policy.js';
import { writeWorkspaceConfig } from '../src/main/workspace-config-sync.js';
import { fileSymlinks } from './helpers/file-symlinks.js';

/*
 * TYNN #1307: WHAT A PERSON WROTE IN A WORKSPACE STAYS THERE. Genie adds lines to `.gitignore` and rewrites AGENTS.md, CLAUDE.md
 * and RULES.md as it opens a workspace. A read that failed was taken for an empty file, and two of Genie's own jobs wrote the
 * same `.gitignore` at once: either way the file could end up with Genie's lines and no others. Everything here goes through
 * what the host calls, on real folders; only what another program does to a file is the test's.
 */
const hook = vi.hoisted(() => ({
    /** Every read of this path fails with the code. */
    fail: new Map<string, string>(),
    /** After a read of the path, before whoever asked has it. */
    read: null as ((path: string) => void | Promise<void>) | null,
    /** While the path is being written in place, and before and after a file is moved over it. */
    writing: null as ((path: string) => void | Promise<void>) | null,
}));
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    const key = (path: unknown): string => String(path).split('\\').join('/');
    const refuse = (path: unknown): void => { const code = hook.fail.get(key(path)); if (code) throw Object.assign(new Error(`${code}: held by the test`), { code }); };
    const over = {
        readFile: async (path: never, ...rest: never[]) => { refuse(path); const got = await real.readFile(path, ...rest); await hook.read?.(key(path)); return got; },
        copyFile: async (from: never, to: never, ...rest: never[]) => { refuse(from); return real.copyFile(from, to, ...rest); },
        writeFile: async (path: never, data: never, ...rest: never[]) => {
            // What writing in place does: the file is empty first. Then whoever looks, looks.
            if (hook.writing && existsSync(path)) { writeFileSync(path, ''); await hook.writing(key(path)); }
            return real.writeFile(path, data, ...rest);
        },
        rename: async (from: never, to: never) => { await hook.writing?.(key(to)); await real.rename(from, to); await hook.writing?.(key(to)); },
    };
    return { ...real, ...over, default: { ...real, ...over } };
});

const MINE = 'secret.key\nbuild/\n';
const HELD = ['EBUSY', 'EPERM', 'EACCES'];
/** What the person reads of a file that could not be read: why in words, never the code (Tynn #1308). */
const couldNot = (file: string, code: string) => `${file} could not be read because ${code === 'EBUSY' ? 'another program is using it' : 'Genie is not allowed to read it'}. Genie left it as it is.`;
let ws: string, dir: string, health: AgentFilesHealth;
const at = (path: string) => `${ws.split('\\').join('/')}/${path}`;
const text = (path: string) => readFileSync(at(path), 'utf8');
const put = (path: string, what: string | Buffer) => { writeFileSync(at(path), what); };
const wait = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
const git = (...args: string[]) => execFileSync('git', args, { cwd: ws, encoding: 'utf8', stdio: 'pipe', windowsHide: true });
const failed = () => Object.fromEntries(health.list().flatMap((r) => r.failed).map((f) => [f.step, f.error]));

const docs = (agents = true) => featureWorkspaceFiles({ mayWriteInto: async () => true, settings: { snapshot: () => ({ mcp_sync_agents: agents }) } as never,
    health, tools: () => [], tracking: () => 'files' }).syncAgentDocs(ws);
const FLAGS = { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true };
const config = () => writeWorkspaceConfig({ workspacePath: ws, flags: FLAGS, endpoint: { url: 'http://127.0.0.1:1/mcp', token: 'made-up' } });
/** A person presses "Add to .gitignore" on what waits. */
async function pressIgnore(): Promise<string> {
    git('init', '-q');
    const held = new ComplianceHeld({ file: null, workspaceName: (id) => id });
    const files = new ComplianceFiles({ held, isPrivate: async () => false });
    const host = new ComplianceHost({ folderOf: () => ws, files, today: () => '2026-12-24' });
    expect(await host.answer('shop', { 'Q-CARD-DATA': 'no' }, 'person')).toMatchObject({ ok: false });
    return files.answer(held.items()[0]!.id, COMPLIANCE_IGNORE_OPTION).then(() => 'done', (error: Error) => error.message);
}

beforeEach(async () => {
    dir = realpathSync.native(await mkdtemp(join(tmpdir(), 'genie-1307-')));
    ws = join(dir, 'shop');
    await mkdir(ws);
    health = new AgentFilesHealth();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
    hook.fail.clear(); hook.read = null; hook.writing = null;
    setGitReadPolicy(null); vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe('.gitignore', () => {
    for (const code of HELD) {
        it(`held by another program (${code}) as Genie opens the workspace: untouched and named, and the other files are written`, async () => {
            put('.gitignore', MINE);
            hook.fail.set(at('.gitignore'), code);
            await docs();
            expect(text('.gitignore')).toBe(MINE);
            expect(failed().gitignore).toBe(couldNot('.gitignore', code));
            expect([existsSync(at('.agents/_genie/shared.md')), text('CLAUDE.md').includes('@RULES.md')]).toEqual([true, true]);
        });

        it(`held (${code}) in an envelope without its drop folder: untouched, and the folder waits for the next time`, async () => {
            put('project.json', '{}\n');
            await mkdir(at('.ai'));
            put('.gitignore', `${MINE}${GENIE_IGNORES.join('\n')}\n`);
            hook.fail.set(at('.gitignore'), code);
            await docs(false);
            expect(text('.gitignore')).toBe(`${MINE}${GENIE_IGNORES.join('\n')}\n`);
            expect(failed().dirty).toBe(couldNot('.gitignore', code));
            expect(existsSync(at('.ai/_dirty'))).toBe(false);
        });

        it(`held (${code}) for the other two that add a line: untouched and named`, async () => {
            put('.gitignore', MINE);
            hook.fail.set(at('.gitignore'), code);
            expect((await config()).filter((r) => !r.ok).map((r) => [r.id, r.error])).toEqual([['gitignore', couldNot('.gitignore', code)]]);
            const said = await pressIgnore();
            expect(said).toContain(couldNot('it', code).split('.')[0]);
            expect(said).not.toContain(code);
            expect(text('.gitignore')).toBe(MINE);
        });
    }

    it('Genie\'s two jobs of opening a workspace, at once, slowly: the person\'s lines stay, Genie\'s are there once', async () => {
        put('.gitignore', MINE);
        hook.writing = async (path) => { if (path === at('.gitignore')) await wait(60); };
        await Promise.all([docs(), config(), docs(), config()]);
        expect(text('.gitignore').startsWith(MINE)).toBe(true);
        for (const line of GENIE_IGNORES) expect(text('.gitignore').split('\n').filter((l) => l === line), line).toHaveLength(1);
    });

    it('git, asked at any moment while Genie writes, says that the person\'s files are ignored', async () => {
        git('init', '-q');
        put('.gitignore', MINE);
        const said: boolean[] = [];
        // It ends with 1 when it is not.
        const ignored = () => { try { git('check-ignore', '-q', 'secret.key'); return true; } catch { return false; } };
        hook.writing = (path) => { if (path === at('.gitignore')) said.push(ignored()); };
        await docs(false);
        expect(said.length).toBeGreaterThan(0);
        expect(said).toEqual(said.map(() => true));
        expect(text('.gitignore')).toContain('.mcp.json');
    });

    for (const [who, run] of [['opening it', () => docs(false)], ['its configs', config], ['"Add to .gitignore"', pressIgnore]] as const) {
        it(`${who}: a line the person adds between Genie's read and its write stays`, async () => {
            put('.gitignore', MINE);
            let once = true;
            hook.read = (path) => { if (once && path === at('.gitignore')) { once = false; writeFileSync(path, `${MINE}theirs.pem\n`); } };
            await run();
            expect(once).toBe(false);
            expect(text('.gitignore').startsWith(`${MINE}theirs.pem\n`)).toBe(true);
            expect(text('.gitignore').length).toBeGreaterThan(`${MINE}theirs.pem\n`.length);
        });
    }

    it('one that changes every time Genie looks is left alone, and Genie says so', async () => {
        put('.gitignore', MINE);
        let n = 0;
        hook.read = (path) => { if (path === at('.gitignore')) writeFileSync(path, `${MINE}n${++n}\n`); };
        await docs(false);
        expect(text('.gitignore')).toBe(`${MINE}n${n}\n`);
        expect(n).toBeLessThan(30);
        expect(failed().gitignore).toMatch(/kept changing/);
    });

    it('one that is not UTF-8 text, or is a folder, is left as it is', async () => {
        const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x2f, 0x0a]);
        put('.gitignore', latin);
        await docs(false);
        expect(readFileSync(at('.gitignore'))).toEqual(latin);
        expect(failed().gitignore).toMatch(/UTF-8/);
        await rm(at('.gitignore'));
        await mkdir(at('.gitignore'));
        await docs(false);
        expect([statSync(at('.gitignore')).isDirectory(), readdirSync(at('.gitignore'))]).toEqual([true, []]);
        expect(failed().gitignore).toMatch(/not a file/);
    });

    it.skipIf(!fileSymlinks.ok)('a link that leads out of the workspace is not written through; one that stays in it stays a link', async () => {
        writeFileSync(join(dir, 'shared'), MINE);
        symlinkSync(join(dir, 'shared'), at('.gitignore'), 'file');
        await docs(false);
        expect(readFileSync(join(dir, 'shared'), 'utf8')).toBe(MINE);
        expect(failed().gitignore).toMatch(/outside|leads out/);
        await rm(at('.gitignore'));
        put('ignores', MINE);
        symlinkSync('ignores', at('.gitignore'), 'file');
        await docs(false);
        expect(lstatSync(at('.gitignore')).isSymbolicLink()).toBe(true);
        expect(text('ignores')).toMatch(/^secret\.key\nbuild\/\n[^]*\.mcp\.json/);
        // A line in it keeps nothing out of git, which does not follow it: "Add to .gitignore" says so.
        const before = text('ignores');
        expect(await pressIgnore()).toContain('git does not follow');
        expect(text('ignores')).toBe(before);
    });

    it('its line ends, its mark at the start and a last line without an end are kept', async () => {
        const before = `${String.fromCharCode(0xfeff)}.mcp.json\r\nsecret.key`;
        put('.gitignore', before);
        await docs(false);
        expect(text('.gitignore').startsWith(`${before}\r\n`)).toBe(true);
        expect(text('.gitignore').split('\r\n').filter((line) => line.replace(String.fromCharCode(0xfeff), '') === '.mcp.json')).toHaveLength(1);
        expect(text('.gitignore').replace(/\r\n/g, '')).not.toContain('\n');
        await docs(false);
        expect(readdirSync(ws).filter((n) => n.startsWith('.gitignore'))).toEqual(['.gitignore']);
    });

    it('one the person made read-only is not replaced, and its rights stay', async () => {
        put('.gitignore', MINE);
        chmodSync(at('.gitignore'), 0o444);
        const mode = statSync(at('.gitignore')).mode;
        await docs(false);
        expect([text('.gitignore'), statSync(at('.gitignore')).mode]).toEqual([MINE, mode]);
        chmodSync(at('.gitignore'), 0o640);
        const own = statSync(at('.gitignore')).mode;
        await docs(false);
        expect([text('.gitignore').startsWith(`${MINE}\n`), statSync(at('.gitignore')).mode]).toEqual([true, own]);
    });
});

it('nothing else in Genie writes a `.gitignore` of the person (two make a new one, in a folder Genie just made)', () => {
    const writes = readdirSync('src/main').filter((f) => f.endsWith('.ts') && /write[A-Za-z]*[(][^;]*?[.]gitignore'/i.test(readFileSync(join('src/main', f), 'utf8')));
    expect(writes).toEqual(['chat-uploads.ts', 'workspace-ops-host.ts']);
});

describe('the person\'s instructions', () => {
    const THEIRS = '# House rules\n\nNever deploy on a Friday.\n';
    /** Everything Genie keeps of the workspace's instructions, its copies among them. */
    const anywhere = () => {
        const copies = existsSync(at('.agents/_genie/backups')) ? readdirSync(at('.agents/_genie/backups')).filter((n) => n.endsWith('.bak')).map((n) => text(`.agents/_genie/backups/${n}`)) : [];
        return [...['AGENTS.md', 'CLAUDE.md', 'RULES.md'].filter((f) => existsSync(at(f))).map(text), ...copies].join('\n');
    };

    for (const file of ['AGENTS.md', 'CLAUDE.md', 'RULES.md']) {
        for (const code of HELD) {
            it(`${file} held by another program (${code}): untouched and named, and the other files are written`, async () => {
                put(file, THEIRS);
                hook.fail.set(at(file), code);
                await docs();
                expect(text(file)).toBe(THEIRS);
                expect(failed().routers).toBe(couldNot(file, code));
                expect([existsSync(at('.claude/skills/genie/SKILL.md')), text('.gitignore').includes('.mcp.json')]).toEqual([true, true]);
            });
        }

        it(`${file} that is not UTF-8 text is left as it is`, async () => {
            const latin = Buffer.concat([Buffer.from(THEIRS), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a])]);
            put(file, latin);
            put(file === 'AGENTS.md' ? 'CLAUDE.md' : 'AGENTS.md', '# Mine\n\nUse tabs.\n');
            await docs();
            expect(readFileSync(at(file))).toEqual(latin);
        });

        it(`${file}: what the person saves between Genie's read and its write is kept`, async () => {
            put(file, THEIRS);
            // RULES.md is only written when there is something to add to it.
            if (file === 'RULES.md') put('AGENTS.md', '# Mine\n\nUse tabs.\n');
            // RULES.md is looked at once before that, for the protocol.
            let once = true, looks = file === 'RULES.md' ? 2 : 1;
            hook.read = (path) => { if (once && path === at(file) && --looks === 0) { once = false; writeFileSync(path, `${THEIRS}Nor on a Monday.\n`); } };
            await docs();
            expect(once).toBe(false);
            expect(anywhere()).toContain('Nor on a Monday.');
            expect(text('RULES.md')).toContain('Never deploy on a Friday.');
            // Made again on what they saved, not given up.
            expect(failed().routers).toBeUndefined();
            expect([text('AGENTS.md').includes('@RULES.md'), text('CLAUDE.md').includes('@RULES.md')]).toEqual([true, true]);
        });
    }

    it('opened twice at once, slowly: every word is still in RULES.md', async () => {
        put('AGENTS.md', '# Mine\n\nUse tabs.\n');
        put('RULES.md', THEIRS);
        hook.writing = async (path) => { if (path === at('RULES.md') || path === at('AGENTS.md')) await wait(60); };
        await Promise.all([docs(), wait(20).then(() => docs())]);
        expect(text('RULES.md')).toContain('Never deploy on a Friday.');
        expect(text('RULES.md')).toContain('Use tabs.');
    });

    it('opened twice at once: the second begins when the first has ended', async () => {
        const said: string[] = [];
        const files = featureWorkspaceFiles({ mayWriteInto: async () => { said.push('begins'); return true; }, settings: { snapshot: () => ({ mcp_sync_agents: true }) } as never, health, tools: () => [], tracking: () => 'files' });
        await Promise.all([1, 2].map(() => files.syncAgentDocs(ws).then(() => { said.push('ended'); })));
        expect(said).toEqual(['begins', 'ended', 'begins', 'ended']);
    });
});

describe('an old Genie skill that goes', () => {
    const OLD = '.claude/skills/genie-handoff';
    for (const code of HELD) {
        it(`that cannot be read (${code}) stays, and Genie says so`, async () => {
            await mkdir(at(OLD), { recursive: true });
            put(`${OLD}/SKILL.md`, 'with a note of mine\n');
            hook.fail.set(at(`${OLD}/SKILL.md`), code);
            await docs();
            expect(text(`${OLD}/SKILL.md`)).toBe('with a note of mine\n');
            expect(failed().skills).toBe(couldNot('SKILL.md', code).replace(' Genie left it as it is.', ''));
        });
    }

    it('read once and then held: the note is still there, in its place or in the copy', async () => {
        await mkdir(at(OLD), { recursive: true });
        put(`${OLD}/SKILL.md`, 'with a note of mine\n');
        hook.read = (path) => { if (path === at(`${OLD}/SKILL.md`)) hook.fail.set(path, 'EBUSY'); };
        await docs();
        const copies = existsSync(at('.agents/_genie/backups/skills/claude')) ? readdirSync(at('.agents/_genie/backups/skills/claude')).map((d) => `.agents/_genie/backups/skills/claude/${d}/SKILL.md`) : [];
        expect([`${OLD}/SKILL.md`, ...copies].filter((f) => existsSync(at(f))).map(text)).toEqual(['with a note of mine\n']);
    });

    it('is copied byte for byte before it goes, whatever is in it, and its empty folders do not stop it', async () => {
        await mkdir(at(`${OLD}/assets/none`), { recursive: true });
        const picture = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe]);
        put(`${OLD}/assets/a.png`, picture);
        await docs();
        const [stamped] = readdirSync(at('.agents/_genie/backups/skills/claude'));
        expect(readFileSync(at(`.agents/_genie/backups/skills/claude/${stamped}/assets/a.png`))).toEqual(picture);
        expect(existsSync(at(`${OLD}/assets/a.png`))).toBe(false);
        expect(failed().skills).toBeUndefined();
    });
});
