import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBoard } from '../src/core/artboard.js';
import { hostsFileBlock, mergeHostsFile } from '../src/core/gen-router.js';
import { OFFICIAL_PLUGINS } from '../src/core/official-plugins.js';
import { parseManifest } from '../src/core/plugins.js';
import { nodeAgentConfigFs } from '../src/main/agent-config-host.js';
import { createAgent } from '../src/main/agent-create-host.js';
import { readArtboardFiles } from '../src/main/artboard-files.js';
import { artboardReview } from '../src/main/official-panels-host.js';
import { readArtBoard, reviewArtBoardPost } from '../src/main/artboard-host.js';
import { applyClaudeFollow } from '../src/main/claude-settings-follow.js';
import { DotEnvSync } from '../src/main/dotenv-sync.js';
import { realHostsIo } from '../src/main/elevate.js';
import { nodeEnvelopeFs } from '../src/main/envelope-sites-host.js';
import { buildEnvelope, registerExisting } from '../src/main/envelope-wizard-host.js';
import { FilesHost } from '../src/main/files-host.js';
import { GenCa } from '../src/main/gen-ca.js';
import { applyMachinePath, machinePathStatus, nodeMachinePathFs, removeMachinePath } from '../src/main/machine-path.js';
import { runOfficialTool } from '../src/main/official-tools.js';
import { UnsentStore } from '../src/main/unsent-store.js';
import { prepareQuestionVisuals, recordQuestionOnBoard } from '../src/main/question-visuals.js';
import { changeProjectJson } from '../src/main/project-json.js';
import { addRepoTo, listReposOf, removeRepoFrom } from '../src/main/repo-ops-host.js';
import { WorkspaceColors } from '../src/main/workspace-color-host.js';
import { addWorkspace, addWorkspaceFromTynn, createWorkspace, listTynnProjects, type WorkspaceOpsPorts } from '../src/main/workspace-ops-host.js';
import { repoOpsPorts } from '../src/main/workspace-reads-api.js';
import { nodeWorkspaceFs } from '../src/main/workspace-fs.js';

/*
 * TYNN #1308: A FILE OF THE PERSON'S THAT GENIE CANNOT READ IS NEVER REPLACED. Genie reads `project.json`, the ArtBoard's list, a
 * startup file of the shell, `.env` and others, changes them and writes them back. Where a read that failed was taken for "there is
 * none", what it wrote back was Genie's part and nothing else. (`.gitignore` and the instruction files: Tynn #1307.) On real
 * folders, through what the host calls; only what another program does to a file is the test's.
 */
const hook = vi.hoisted(() => ({
    /** Every read of this path fails with the code. */
    fail: new Map<string, string>(),
    /** Nothing can be moved away from this path: another program has it. */
    stuck: new Set<string>(),
    /** After a read of the path, before whoever asked has it. */
    read: null as ((path: string) => unknown) | null,
    real: null as unknown as typeof import('node:fs'),
}));
const { key, refuse } = vi.hoisted(() => {
    const asKey = (path: unknown): string => String(path).split('\\').join('/');
    return { key: asKey, refuse: (path: unknown): void => { const code = hook.fail.get(asKey(path)); if (code) throw Object.assign(new Error(`${code}: held by the test`), { code }); } };
});
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    const over = { readFile: async (path: never, ...rest: never[]) => { refuse(path); const got = await real.readFile(path, ...rest); await hook.read?.(key(path)); return got; } };
    return { ...real, ...over, default: { ...real, ...over } };
});
vi.mock('node:fs', async (original) => {
    const real = await original<typeof import('node:fs')>();
    hook.real = real;
    const over = {
        readFileSync: (path: never, ...rest: never[]) => { refuse(path); return real.readFileSync(path, ...rest); },
        renameSync: (from: never, to: never) => { if (hook.stuck.has(key(from))) throw Object.assign(new Error('EBUSY: held by the test'), { code: 'EBUSY' }); real.renameSync(from, to); },
    };
    return { ...real, ...over, default: { ...real, ...over } };
});

let dir: string, ws: string;
let registered: Map<string, { id: string; path: string; asleep: boolean }>;
const slashed = (path: string) => path.split('\\').join('/');
const bytes = (path: string): Buffer => hook.real.readFileSync(path);
const put = (path: string, what: string | Buffer): string => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, what); return path; };

beforeEach(async () => {
    dir = realpathSync.native(await mkdtemp(join(tmpdir(), 'genie-1308-')));
    ws = join(dir, 'shop');
    mkdirSync(ws);
    registered = new Map();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
    hook.fail.clear(); hook.stuck.clear(); hook.read = null;
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const MANIFEST = { name: 'Shop', repos: [{ name: 'api', slug: 'api', path: 'repos/api' }], hosting: { mine: true } };
const GOOD = `${JSON.stringify(MANIFEST, null, 4)}\n`;
/** Each way a file cannot be read: what is on the disk, the code its reads fail with, and what the person must read of it. */
const USED = /could not be read because another program is using it\./, BARRED = /could not be read because Genie is not allowed to read it\./;
const WAYS: ReadonlyArray<readonly [name: string, content: string | Buffer, code: string | null, says: RegExp]> = [
    ['held by another program', GOOD, 'EBUSY', USED],
    ['not permitted', GOOD, 'EACCES', BARRED],
    ['refused by the system', GOOD, 'EPERM', BARRED],
    ['half written', GOOD.slice(0, 60), null, /not valid JSON/],
    ['not UTF-8 text', Buffer.concat([Buffer.from('{ "name": "Caf'), Buffer.from([0xe9]), Buffer.from('" }\n')]), null, /UTF-8/],
];
/** The file, unreadable in that way; what to check afterwards: not one byte of it, and nothing of Genie's beside it. */
function spoil(path: string, content: string | Buffer, code: string | null): () => void {
    put(path, content);
    const beside = readdirSync(join(path, '..')).sort();
    if (code !== null) hook.fail.set(slashed(path), code);
    return () => {
        expect(bytes(path).equals(Buffer.from(content))).toBe(true);
        expect(readdirSync(join(path, '..')).sort()).toEqual(beside);
    };
}
const reasonOf = (r: { ok: boolean; reason?: string; error?: string }): string => (r.ok ? 'it said it did it' : r.reason ?? r.error ?? '');

function ops(over: Partial<WorkspaceOpsPorts['fs']> = {}, projects: unknown[] = []): WorkspaceOpsPorts {
    return {
        fs: { ...nodeWorkspaceFs(), gitInit: async () => {}, gitFirstCommit: async () => {}, gitCommit: async () => {}, gitClone: async () => {}, gitAddSubmodule: async () => 'main', ...over },
        registry: {
            workspace: (id) => registered.get(id) ?? null, list: () => [...registered.values()],
            addWorkspace: async (w) => { registered.set(w.id, { ...w, asleep: false }); },
            agentsOf: () => [], setAsleep: async () => false, forgetWorkspace: async () => null,
        },
        host: { probe: () => null, prompt: () => false, stop: () => false, ended: async () => null },
        attention: { finished: () => [] }, terminals: { list: () => [], close: () => false }, supervisor: { list: () => [], stop: () => false },
        now: () => Date.now(), sleep: async () => {},
        tynn: { host: 'https://tynn.ai', projects: async () => projects },
    };
}
const row = (over: Record<string, unknown>) => ({ id: 42, name: 'Acme Shop', slug: 'acme', vision: '', is_workspace: true, is_gapp: false, sacred_agent_name: null, repositories: [], envelope: null, envelope_status: 'none', ...over });
const ENVELOPE = row({ envelope: { repository_id: 7, url: 'https://example.invalid/acme.agi.git', default_branch: 'main', kind: 'envelope', clone_url: 'https://example.invalid/acme.agi.git', repo_owner: 'example-org', repo_name: 'acme.agi', reason: null }, envelope_status: 'present' });
const REPOS = row({ repositories: [{ id: 8, url: 'https://example.invalid/api.git', default_branch: 'main', kind: 'code' }] });
const envelope = (): void => { mkdirSync(join(ws, 'repos')); mkdirSync(join(ws, '.ai')); };

describe('project.json', () => {
    for (const [name, content, code, says] of WAYS) {
        it(`${name}, as an existing envelope is added: refused by either door, it is untouched and has no copy of nothing beside it`, async () => {
            envelope();
            const same = spoil(join(ws, 'project.json'), content, code);
            for (const add of [() => registerExisting(ops(), ws), () => addWorkspace(ops(), ws)]) {
                const said = reasonOf(await add());
                expect(said).toMatch(says);
                expect(said).toContain('project.json');
                same();
            }
            expect(registered.size).toBe(0);
        });

        it(`${name}, in a plain folder that is added: refused, untouched`, async () => {
            const same = spoil(join(ws, 'project.json'), content, code);
            expect(reasonOf(await addWorkspace(ops(), ws))).toMatch(says);
            same();
        });

        it(`${name}, in an envelope just cloned: as it was cloned, and the person reads where it is`, async () => {
            const into = join(dir, 'acme.agi');
            let same = (): void => { throw new Error('nothing was cloned'); };
            const said = reasonOf(await addWorkspaceFromTynn(ops({ gitClone: async () => { same = spoil(join(into, 'project.json'), content, code); } }, [ENVELOPE]), dir, '42'));
            expect(said).toMatch(says);
            expect(said).toContain(into);
            same();
            expect(registered.size).toBe(0);
        });

        it(`${name}, once the repositories are in a new envelope: untouched, from Tynn and from the wizard`, async () => {
            for (const [into, build] of [
                ['acme.agi', (o: WorkspaceOpsPorts) => addWorkspaceFromTynn(o, dir, '42')],
                ['mine.agi', (o: WorkspaceOpsPorts) => buildEnvelope(o, {} as never, { name: 'Mine', parent: dir, source: join(dir, 'elsewhere'), staged: false, repos: [{ name: 'api', url: 'https://example.invalid/api.git', local: false }], knowledge: [], primary: null })],
            ] as const) {
                // Read as soon as the envelope is made or after its repositories are in: the disk is the same either time.
                let same = (): void => { throw new Error('no envelope was made'); };
                const spoilt = (path: string) => { same = spoil(join(path, 'project.json'), content, code); };
                const said = reasonOf(await build(ops({ gitFirstCommit: async (path) => { spoilt(path); } }, [REPOS])));
                expect(said).toMatch(says);
                expect(said).toContain(join(dir, into));
                same();
            }
        });

        it(`${name}: a repository is not added or removed, and it does not say that there is none`, async () => {
            mkdirSync(join(ws, 'repos', 'web'), { recursive: true });
            const same = spoil(join(ws, 'project.json'), content, code);
            const repo = repoOpsPorts(() => ({ id: 'shop', path: ws }));
            for (const run of [() => addRepoTo(repo, 'shop', { name: 'web', path: 'repos/web' }), () => removeRepoFrom(repo, 'shop', 'api'), () => listReposOf(repo, 'shop')]) {
                const said = reasonOf(await run());
                expect(said).toMatch(says);
                expect(said).not.toMatch(/convert it/);
            }
            same();
        });

        it(`${name}: a colour is not kept, and the person reads why; no agent is made`, async () => {
            const same = spoil(join(ws, 'project.json'), content, code);
            const colors = new WorkspaceColors({ fs: nodeEnvelopeFs(), change: changeProjectJson, onChanged: () => {} });
            const said = reasonOf(await colors.set(ws, '#336699'));
            expect(said).toMatch(says);
            expect(said).not.toMatch(/no project\.json/);
            await colors.ensure([{ id: 'shop', path: ws }]);
            const made = await createAgent({ ...nodeAgentConfigFs(), workspace: () => ({ path: ws }), agentsOf: () => [], exists: async () => false, mkdirp: async () => {}, register: async () => { throw new Error('registered'); } } as never, 'shop', { name: 'atlas', purpose: 'tests', provider: 'claude' });
            expect(reasonOf(made)).toMatch(says);
            same();
        });
    }

    it('one workspace with an unreadable one does not hide the projects of Tynn', async () => {
        registered.set('shop', { id: 'shop', path: ws, asleep: false });
        spoil(join(ws, 'project.json'), GOOD, 'EBUSY');
        expect(await listTynnProjects(ops({}, [row({})]))).toMatchObject({ ok: true, projects: [{ id: '42' }], added: {} });
    });

    it('with a mark at its start it is read, stamped, and keeps the mark and all it says', async () => {
        envelope();
        const mark = String.fromCharCode(0xfeff);
        put(join(ws, 'project.json'), `${mark}${GOOD}`);
        expect(await registerExisting(ops(), ws)).toMatchObject({ ok: true });
        const now = bytes(join(ws, 'project.json')).toString('utf8');
        expect(now.startsWith(mark)).toBe(true);
        expect(JSON.parse(now.slice(1))).toMatchObject(MANIFEST);
    });

    it('what the person saves between Genie\'s read and its write stays', async () => {
        mkdirSync(join(ws, 'repos', 'web'), { recursive: true });
        put(join(ws, 'project.json'), GOOD);
        const theirs = GOOD.replace('"mine": true', '"mine": "changed"');
        let once = true;
        hook.read = (path) => { if (once && path === slashed(join(ws, 'project.json'))) { once = false; writeFileSync(path, theirs); } };
        // It is made again on what they saved (Tynn #1370); before that the person had to press once more.
        expect(await addRepoTo(repoOpsPorts(() => ({ id: 'shop', path: ws })), 'shop', { name: 'web', path: 'repos/web' })).toMatchObject({ ok: true });
        expect(once).toBe(false);
        expect(JSON.parse(bytes(join(ws, 'project.json')).toString('utf8'))).toMatchObject({ hosting: { mine: 'changed' }, repos: [{ slug: 'api' }, { slug: 'web' }] });
    });

    it('a folder that could not be looked at is not taken for an empty one: nothing in it is written over', async () => {
        const mine = { 'project.json': GOOD, 'README.md': '# Mine\n', 'RULES.md': 'Use tabs.\n', '.gitignore': 'secret.key\n' };
        const into = join(dir, 'acme.agi');
        for (const [file, text] of Object.entries(mine)) { put(join(ws, file), text); put(join(into, file), text); }
        const blind = { exists: async (path: string) => path === dir };
        expect(await addWorkspace(ops(blind), ws)).toMatchObject({ ok: false });
        expect(await createWorkspace(ops(blind), 'Acme', dir)).toMatchObject({ ok: false });
        for (const folder of [ws, into]) for (const [file, text] of Object.entries(mine)) expect(bytes(join(folder, file)).toString('utf8'), file).toBe(text);
        expect(registered.size).toBe(0);
    });
});

const boardManifest = (() => {
    const r = parseManifest(OFFICIAL_PLUGINS.find((p) => (p.manifest as { id: string }).id === 'ai.genie.artboard')!.manifest);
    if (!r.ok) throw new Error(r.reason);
    return r.manifest;
})();
const postTo = (id: string) => runOfficialTool({ pluginId: 'ai.genie.artboard', tool: 'post', args: { title: id, html: '<p>1</p>', id, askVerdict: true }, caller: { agentId: 'agent_7', agentName: 'atlas', workspaceId: 'shop', workspacePath: ws }, manifest: boardManifest });

describe('the ArtBoard', () => {
    const post = postTo;
    const caller = () => ({ agentId: 'agent_7', agentName: 'atlas', workspaceId: 'shop', workspacePath: ws });
    const act = (postId: string | null, what: string) => artboardReview({ workspacePath: () => ws, send: async () => {}, now: () => '2026-12-24T12:00:00.000Z' }, 'shop', postId, what, null);
    const BOARD = `${JSON.stringify({ posts: [{ id: 'login', title: 'Login', kind: 'html', file: 'login.html', createdAt: '2026-12-01T00:00:00.000Z', agentId: 'agent_7', askVerdict: true }] })}\n`;
    const list = () => join(ws, '.artboard', 'index.json');
    const ids = () => parseBoard(bytes(list()).toString('utf8')).map((p) => p.id).sort();

    for (const [name, content, code, says] of WAYS) {
        const what = code === null && typeof content === 'string' ? BOARD.slice(0, 40) : code === null ? content : BOARD;
        it(`its list ${name}: nothing is posted, decided, pinned, cleared or put on a trail, and whoever asked reads why`, async () => {
            put(join(ws, '.artboard', 'login.html'), '<p>1</p>');
            put(join(ws, 'mock.html'), '<p>2</p>');
            const same = spoil(list(), what, code);
            expect(reasonOf(await post('checkout'))).toMatch(says);
            expect(reasonOf(await prepareQuestionVisuals(caller(), [{ header: 'Look', question: 'Which?', visuals: [{ kind: 'html', ref: 'mock.html' }], options: [] }], () => '2026-12-24T12:00:00.000Z'))).toMatch(says);
            await expect(recordQuestionOnBoard(ws, { questionId: 'q1', outcome: 'answered', questions: [{ header: 'Look', question: 'Which?', options: [{ label: 'A', visual: { postId: 'login', version: 1, title: 'Login', kind: 'html' } }] }] as never, selections: [['A']] }, '2026-12-24T12:00:00.000Z')).rejects.toThrow(says);
            for (const [id, verb] of [['login', 'approved'], ['login', 'pin'], ['login', 'delete'], [null, 'clear-everything']] as const) expect(reasonOf(await act(id, verb)), verb).toMatch(says);
            same();
            expect(existsSync(join(ws, '.trash'))).toBe(false);
        });

        it(`its list ${name}: the board says so, not that it is empty`, async () => {
            spoil(list(), what, code);
            for (const shown of [await readArtBoard(ws), await readArtboardFiles(ws)]) expect(shown).toMatchObject({ posts: [], error: expect.stringMatching(says) });
        });

        it(`its list ${name}: what was cleared is not put back over it, and stays in .trash`, async () => {
            await post('login');
            const cleared = await act('login', 'delete');
            if (!cleared.ok || !cleared.trashId) throw new Error('not cleared');
            const same = spoil(list(), what, code);
            expect(reasonOf(await act(cleared.trashId, 'restore'))).toMatch(says);
            same();
            hook.fail.clear();
            put(list(), BOARD.replaceAll('login', 'other'));
            expect(await act(cleared.trashId, 'restore')).toMatchObject({ ok: true });
            expect(ids()).toEqual(['login', 'other']);
        });
    }

    it('an agent posts as the person decides: the post and the verdict are both there', async () => {
        await post('login');
        let once = true;
        let other: Promise<unknown> = Promise.resolve();
        hook.read = (path) => { if (once && path === slashed(list())) { once = false; other = post('checkout'); } };
        expect(await act('login', 'approved')).toMatchObject({ ok: true });
        await other;
        expect(once).toBe(false);
        expect(ids()).toEqual(['checkout', 'login']);
        expect(parseBoard(bytes(list()).toString('utf8')).find((p) => p.id === 'login')?.review).toMatchObject({ verdict: 'approved' });
    });
});

describe('between the look and the change', () => {
    it('an agent that posted after the verdict’s post was looked up is on the board beside the verdict', async () => {
        await postTo('login');
        let once = true;
        hook.read = (path) => { if (!once || path !== slashed(join(ws, '.artboard', 'index.json'))) return undefined; once = false; return postTo('checkout'); };
        expect(await reviewArtBoardPost(ws, 'login', { verdict: 'approved' }, { send: async () => {}, now: () => '2026-12-24T12:00:00.000Z' })).toMatchObject({ ok: true });
        expect(once).toBe(false);
        const posts = parseBoard(bytes(join(ws, '.artboard', 'index.json')).toString('utf8'));
        expect(posts.map((p) => [p.id, p.review?.verdict]).sort()).toEqual([['checkout', undefined], ['login', 'approved']]);
    });

    it('the first files of a new workspace go over nothing that came there meanwhile', async () => {
        put(join(ws, 'README.md'), '# Mine');
        await expect(nodeWorkspaceFs().writeText(join(ws, 'README.md'), '# Genie')).rejects.toThrow();
        expect(bytes(join(ws, 'README.md')).toString('utf8')).toBe('# Mine');
    });
});

describe('a file saved in the Files panel', () => {
    const host = () => new FilesHost({ workspace: () => ({ id: 'shop', path: ws }), agentsOf: () => [], eventsOf: () => [] });
    for (const code of ['EBUSY', 'EACCES', 'EPERM']) {
        it(`that cannot be read (${code}) is not written over: it may have changed since it was opened`, async () => {
            const same = spoil(join(ws, 'notes.md'), 'theirs\n', code);
            const files = host();
            const text = await files.write('shop', 'notes.md', 'mine\n', null), raw = await files.writeBytes('shop', 'notes.md', Buffer.from('mine\n').toString('base64'), null);
            await files.close();
            for (const r of [text, raw]) { expect(reasonOf(r)).toMatch(code === 'EBUSY' ? USED : BARRED); expect(reasonOf(r)).toContain('notes.md'); expect(reasonOf(r)).not.toContain(code); }
            same();
        });
    }

    it('that is not UTF-8 text is not saved as text, which would break every letter Genie does not know', async () => {
        const same = spoil(join(ws, 'notes.md'), Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x0a]), null);
        const files = host();
        const opened = await files.open('shop', 'notes.md');
        const saved = await files.write('shop', 'notes.md', 'mine\n', opened.ok ? opened.sha : null);
        await files.close();
        // The same press ends the same while the file is what it is, so nobody is told to try again (Tynn #1285).
        expect(reasonOf(saved)).toBe('notes.md is not UTF-8 text. Genie left it as it is. Nothing was saved.');
        same();
    });

    it('where a folder has its name, trying again is not offered either, for text nor for bytes; it is where another try can help', async () => {
        mkdirSync(join(ws, 'notes.md'));
        const files = host(), raw = Buffer.from('mine\n').toString('base64');
        const folder = [await files.write('shop', 'notes.md', 'mine\n', null), await files.writeBytes('shop', 'notes.md', raw, null)];
        const same = spoil(join(ws, 'held.md'), 'theirs\n', 'EACCES');
        const barred = [await files.write('shop', 'held.md', 'mine\n', null), await files.writeBytes('shop', 'held.md', raw, null)];
        await files.close();
        for (const r of folder) expect(reasonOf(r)).toBe('notes.md is not a file. Genie left it as it is. Nothing was saved.');
        for (const r of barred) expect(reasonOf(r)).toMatch(/^held[.]md could not be read .*Genie left it as it is[.] Nothing was saved; you can try again[.]$/);
        same();
    });
});

describe('the shell\'s startup files', () => {
    const ports = () => ({ platform: 'linux' as const, home: ws, entries: ['/made/up/bin'], fs: nodeMachinePathFs(), run: async () => { throw new Error('not on Linux'); } });
    for (const [name, content, code, says] of WAYS.filter(([n]) => n !== 'half written')) {
        it(`one ${name}: none is changed, on the way in and on the way out`, async () => {
            put(join(ws, '.profile'), 'export A=1\n');
            const same = spoil(join(ws, '.bashrc'), content, code);
            const applied = await applyMachinePath(true, ports());
            expect(applied).toMatchObject({ kind: 'not-applied', reason: expect.stringMatching(says) });
            expect(applied).toMatchObject({ reason: expect.stringContaining('.bashrc') });
            expect(bytes(join(ws, '.profile')).toString('utf8')).toBe('export A=1\n');
            expect(await machinePathStatus(ports())).toEqual({ applied: false, where: [] });
            expect(await removeMachinePath(ports())).toMatchObject({ kind: 'not-applied', reason: expect.stringMatching(says) });
            same();
        });
    }
});

describe('others of the person\'s', () => {
    it('.env that is not UTF-8 text is left as it is, and Genie says so', async () => {
        const same = spoil(join(ws, '.env'), Buffer.from([0x4e, 0x3d, 0xe9, 0x0a]), null);
        const sync = new DotEnvSync({ envFor: () => ({ DB_HOST: '127.0.0.1', DB_PORT: '1' }), sites: () => [{ workspaceId: 'shop', repoPath: ws }], fs: nodeEnvelopeFs(), gitIgnored: async () => 'ignored' });
        expect(await sync.syncAll()).toMatchObject([{ outcome: 'failed', reason: expect.stringMatching(/UTF-8/) }]);
        same();
    });

    it('the hosts file keeps every byte of a comment in another encoding', async () => {
        const hostsPath = join(dir, 'hosts'), before = Buffer.concat([Buffer.from('# B'), Buffer.from([0xfc]), Buffer.from('ro\r\n127.0.0.1 localhost\r\n')]);
        put(hostsPath, before);
        const io = realHostsIo({ platform: process.platform, tmpDir: dir, hostsPath });
        const next = `${await io.read()}127.0.0.1 shop.gen\n`;
        await io.write(next);
        expect(bytes(hostsPath).equals(Buffer.concat([before, Buffer.from('127.0.0.1 shop.gen\n')]))).toBe(true);
        await io.stage(next);
        expect(bytes(join(dir, 'hosts.next')).equals(bytes(hostsPath))).toBe(true);
    });

    it('Genie’s own block in it, whose marker is not ASCII, is found again and written as it was', async () => {
        const hostsPath = join(dir, 'hosts'), theirs = Buffer.concat([Buffer.from('# B'), Buffer.from([0xfc]), Buffer.from('ro 127.0.0.1 localhost' + String.fromCharCode(10))]);
        const block = (...names: string[]) => Buffer.from(`${hostsFileBlock(names)}${String.fromCharCode(10)}`, 'utf8');
        put(hostsPath, Buffer.concat([theirs, block('shop.gen')]));
        const io = realHostsIo({ platform: process.platform, tmpDir: dir, hostsPath });
        expect(mergeHostsFile(await io.read(), ['shop.gen']), 'nothing to write, so no prompt').toBe(await io.read());
        const next = mergeHostsFile(await io.read(), ['new.gen', 'shop.gen']);
        await io.write(next); await io.stage(next);
        for (const file of [hostsPath, join(dir, 'hosts.next')]) expect(bytes(file).equals(Buffer.concat([theirs, block('new.gen', 'shop.gen')])), file).toBe(true);
        await io.write(mergeHostsFile(await io.read(), []));
        expect(bytes(hostsPath).equals(theirs)).toBe(true);
    });

    it('an account keeps the shortcuts it was given while the main ones cannot be read', () => {
        const main = join(dir, 'main'), account = join(dir, 'account');
        const keys = put(join(main, 'keybindings.json'), JSON.stringify({ bindings: [{ context: 'Chat', bindings: { 'ctrl+k': 'chat:submit' } }] }));
        mkdirSync(account);
        applyClaudeFollow({ main, dir: account, parts: ['look'] });
        const given = bytes(join(account, 'keybindings.json'));
        hook.fail.set(slashed(keys), 'EBUSY');
        expect(applyClaudeFollow({ main, dir: account, parts: ['look'] }).problems.join()).toContain('keybindings.json');
        expect(bytes(join(account, 'keybindings.json')).equals(given)).toBe(true);
    });

    for (const file of ['ca.key', 'ca.crt']) {
        it(`Genie's certificate authority, which the person trusted, is not replaced while its ${file} cannot be read`, () => {
            const own = join(dir, 'gen-ca'), open = () => GenCa.open({ dir: own, v1Dirs: [], now: () => Date.now() });
            const first = open().thumbprint, key0 = bytes(join(own, 'ca.key')), cert0 = bytes(join(own, 'ca.crt'));
            hook.fail.set(slashed(join(own, file)), 'EBUSY');
            expect(open).toThrow(new RegExp(`^${file.replace('.', '[.]')} could not be read because another program is using it, and Genie did not make a new one`));
            expect([bytes(join(own, 'ca.key')).equals(key0), bytes(join(own, 'ca.crt')).equals(cert0)]).toEqual([true, true]);
            hook.fail.clear();
            expect(open()).toMatchObject({ source: 'own', thumbprint: first });
        });
    }
});

/** Really unreadable: another program holds it alone (Windows), or it has no permission to be read (elsewhere). Until the answer is called. */
async function lock(path: string): Promise<() => Promise<void>> {
    if (process.platform !== 'win32') { chmodSync(path, 0o200); return async () => { chmodSync(path, 0o600); }; }
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$f=[IO.File]::Open('${path}','Open','ReadWrite','None'); [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine(); $f.Close()`], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    await new Promise<void>((done, fail) => { child.once('exit', () => { fail(new Error('it was not held')); }); child.stdout.once('data', () => { done(); }); });
    return () => new Promise<void>((done) => { child.removeAllListeners('exit'); child.once('exit', () => { done(); }); child.stdin.end('\n'); });
}
const REALLY = process.platform === 'win32' ? USED : BARRED;
const root = process.platform !== 'win32' && process.getuid?.() === 0;

describe.skipIf(root)('with a file that is really held, or really not permitted', () => {
    const held = async (path: string, run: () => Promise<void>): Promise<void> => {
        const before = bytes(path), release = await lock(path);
        try {
            // The test's own control: it cannot be read now.
            expect(() => bytes(path)).toThrow();
            await run();
        } finally { await release(); }
        expect(bytes(path).equals(before)).toBe(true);
    };

    it('project.json: refused, then added once it can be read again', async () => {
        envelope();
        const path = put(join(ws, 'project.json'), GOOD);
        await held(path, async () => { expect(reasonOf(await registerExisting(ops(), ws))).toMatch(REALLY); });
        expect(readdirSync(ws).sort()).toEqual(['.ai', 'project.json', 'repos']);
        expect(await registerExisting(ops(), ws)).toMatchObject({ ok: true });
        expect(JSON.parse(bytes(path).toString('utf8'))).toMatchObject(MANIFEST);
    }, 30_000);

    it('the ArtBoard\'s list, a file in the Files panel and the certificate authority\'s key', async () => {
        const path = put(join(ws, '.artboard', 'index.json'), JSON.stringify({ posts: [{ id: 'login', title: 'Login', kind: 'html', file: 'login.html', createdAt: '2026-12-01T00:00:00.000Z' }] }));
        put(join(ws, 'mock.html'), '<p>2</p>');
        await held(path, async () => {
            expect(reasonOf(await prepareQuestionVisuals({ agentId: 'agent_7', agentName: 'atlas', workspaceId: 'shop', workspacePath: ws }, [{ header: 'Look', question: 'Which?', visuals: [{ kind: 'html', ref: 'mock.html' }], options: [] }], () => '2026-12-24T12:00:00.000Z'))).toMatch(REALLY);
            const files = new FilesHost({ workspace: () => ({ id: 'shop', path: ws }), agentsOf: () => [], eventsOf: () => [] });
            const saved = await files.write('shop', '.artboard/index.json', '{}', null);
            await files.close();
            expect(reasonOf(saved)).toMatch(REALLY);
        });
        const own = join(dir, 'gen-ca'), open = () => GenCa.open({ dir: own, v1Dirs: [], now: () => Date.now() });
        const first = open().thumbprint;
        await held(join(own, 'ca.key'), async () => { expect(open).toThrow(process.platform === 'win32' ? /could not be read because another program is using it/ : /could not be read because Genie is not allowed to read it/); });
        expect(open().thumbprint).toBe(first);
    }, 30_000);
});

/**
 * EVERY PLACE IN src/main THAT ANSWERS "THERE IS NONE" FOR EVERY READ THAT FAILS, and how often. Each was read for Tynn #1308: none of
 * these answers leads to a file of the person's being written. A new one fails here: a file that is written back is read with
 * persons-file.ts, which says why it cannot be read; a file that is only looked at, or Genie's own, is added with which of the two.
 */
const LOOKED = 'only looked at', OWN = 'Genie\'s own', BOTH = 'some only looked at, some Genie\'s own', TOLD = 'whoever asked is told why, and nothing is written';
const SWALLOWS: Readonly<Record<string, readonly [times: number, why: typeof LOOKED | typeof OWN | typeof BOTH | typeof TOLD]>> = {
    'admin-policy.ts': [2, LOOKED],
    'agent-adoption-host.ts': [1, LOOKED],
    'agent-engine.ts': [1, LOOKED],
    'artboard-host.ts': [2, LOOKED],
    'aws-profile.ts': [1, OWN],
    'caddy-runtime.ts': [1, OWN],
    'chat-draft-store.ts': [1, OWN],
    'claude-account-dirs.ts': [1, LOOKED],
    'claude-config-repair.ts': [1, LOOKED],
    'clipboard-ipc.ts': [1, LOOKED],
    'codex-config-off.ts': [1, LOOKED],
    'composer-tool.ts': [1, BOTH],
    'doctor-data.ts': [1, LOOKED],
    'doctor-run.ts': [1, LOOKED],
    'doctor.ts': [2, OWN],
    'ended-writes.ts': [1, LOOKED],
    'engine-launch.ts': [1, OWN],
    'feature-native-toolchain.ts': [1, OWN],
    'feature-personal.ts': [1, LOOKED],
    'gapp-previews.ts': [1, LOOKED],
    'gapps-host.ts': [1, LOOKED],
    'gen-ca.ts': [1, BOTH],
    // The eighth is refused-sign-ins.json (Tynn #1325): account ids Genie wrote down, no file of the person's.
    // The ninth is switch-back.json (Tynn #1428): the account Genie goes back to, its own too. Unread, it goes back to none.
    'genie-host.ts': [9, BOTH],
    'genie-instructions.ts': [1, OWN],
    'genie-running-file.ts': [2, OWN],
    'github-account.ts': [2, OWN],
    'helper-links.ts': [1, OWN],
    'host-directory-window.ts': [1, OWN],
    'host-identity.ts': [1, OWN],
    // The project of the workspace a damaged entry names: unread leaves it in doubt, and nothing is written (Tynn #1315).
    'host-registry.ts': [1, LOOKED],
    'host-runtime.ts': [1, OWN],
    'hosting-compose.ts': [3, OWN],
    'hosting-inputs.ts': [1, LOOKED],
    'launcher-control.ts': [1, OWN],
    // Which failed update was put away (Tynn #1363): unread, its notice is said again.
    'launcher-failed-file.ts': [1, OWN],
    'legacy-host-start.ts': [1, OWN],
    'linux-keyring.ts': [1, OWN],
    // The system's own numbers (/proc): a program that ended between two reads has none (Tynn #1439).
    'linux-load.ts': [1, LOOKED],
    'machine-key.ts': [1, OWN],
    'machine-path.ts': [3, TOLD],
    'main.ts': [1, OWN],
    'official-panels-host.ts': [2, LOOKED],
    'php-versions.ts': [1, OWN],
    // A process's command (/proc): one that ended between two reads has none (Tynn #1780).
    'process-list.ts': [1, LOOKED],
    'provider-health.ts': [1, LOOKED],
    'proxy-memory.ts': [1, OWN],
    'python-environments.ts': [1, LOOKED],
    'pty-ledger.ts': [1, OWN],
    'remote-devices.ts': [1, OWN],
    'review-session.ts': [1, LOOKED],
    'safe-mode-host.ts': [1, OWN],
    'session-host.ts': [1, LOOKED],
    'terminal-closing.ts': [1, LOOKED],
    // The launcher's record (Tynn #1456): unread, the launcher is looked for where its installer puts it.
    'through-launcher-process.ts': [1, OWN],
    'toolchain-ops.ts': [1, OWN],
    'trust-watch.ts': [1, LOOKED],
    'tynn-account.ts': [2, OWN],
    'v1-inbox.ts': [1, OWN],
    'window-pages.ts': [1, OWN],
    'workspace-clone-ports.ts': [1, LOOKED],
    'workspace-color-host.ts': [1, LOOKED],
    'workspace-lifecycle-api.ts': [3, LOOKED],
    'workspace-move-fixups.ts': [2, LOOKED],
    'workspace-names.ts': [1, LOOKED],
    'workspace-reads-api.ts': [1, LOOKED],
    'workspace-relocate-host.ts': [1, LOOKED],
};

describe('the messages that are not with their host yet (Tynn #1718)', () => {
    const DESK = 'ws://desk', log: string[] = [];
    const file = () => join(dir, 'unsent-messages.json');
    const open = () => UnsentStore.open(dir, { log: (line) => log.push(line) });
    const message = (text: string) => ({ id: text, chat: 'agent_a', text, pressedAt: text.length, state: 'here' as const });
    const texts = (store: UnsentStore) => store.take(DESK, 1).map((m) => m.text).sort();
    const lists = () => readdirSync(dir).filter((n) => n.startsWith('unsent-messages') && n.endsWith('.json'));
    beforeEach(() => { log.length = 0; });

    it.each(['EBUSY', 'EPERM', 'EACCES'])('%s: the list stays as it is, what is written meanwhile is as safe, and all of it is there once it can be read', async (code) => {
        const first = open();
        const bytesOf = await first.putFile(Uint8Array.from([1, 2, 3]));
        first.save(DESK, { ...message('from before'), files: [{ id: 'f', name: 'a.png', type: 'image/png', size: 3, kept: bytesOf! }] }, 1);
        const was = bytes(file());
        hook.fail.set(key(file()), code);
        const second = open();
        expect(texts(second)).toEqual([]);
        expect(log.join()).toContain(code);
        second.save(DESK, message('meanwhile'), 1); second.save(DESK, message('sent meanwhile'), 1); second.drop(DESK, 'sent meanwhile');
        expect(bytes(file()), 'never written over').toEqual(was);
        expect(existsSync(join(dir, 'unsent-messages', bytesOf!)), 'nor is its file taken for one of no message').toBe(true);
        const third = open();
        expect(texts(third), 'started again, and it still cannot be read').toEqual(['meanwhile']);
        third.save(DESK, message('the third'), 1);
        expect(bytes(file())).toEqual(was);
        hook.fail.clear();
        third.save(DESK, message('the fourth'), 1);
        expect(texts(open())).toEqual(['from before', 'meanwhile', 'the fourth', 'the third']);
        expect(lists(), 'one list again').toEqual(['unsent-messages.json']);
        expect(existsSync(join(dir, 'unsent-messages', bytesOf!))).toBe(true);
    });
    it('readable again at the next start: all of it is there, and a message that went is not', () => {
        open().save(DESK, message('from before'), 1);
        hook.fail.set(key(file()), 'EBUSY');
        open().save(DESK, message('meanwhile'), 1);
        hook.fail.clear();
        const third = open();
        expect(texts(third)).toEqual(['from before', 'meanwhile']);
        third.drop(DESK, 'meanwhile');
        expect(texts(open())).toEqual(['from before']);
        expect(lists()).toEqual(['unsent-messages.json']);
    });
    it('one that is no list and cannot be set aside either: the same', () => {
        put(file(), '{ not json');
        hook.stuck.add(key(file()));
        const store = open();
        store.save(DESK, message('meanwhile'), 1);
        expect(bytes(file()).toString()).toBe('{ not json');
        expect(texts(open())).toEqual(['meanwhile']);
        hook.stuck.clear();
        store.save(DESK, message('later'), 1);
        expect(texts(open())).toEqual(['later', 'meanwhile']);
        const aside = readdirSync(dir).filter((n) => n.includes('.unreadable-'));
        expect(aside.map((n) => bytes(join(dir, n)).toString())).toEqual(['{ not json']);
    });
});

describe('a new place that takes a failed read for a missing file', () => {
    const READ = String.raw`(?:readFile(?:Sync|Text)?|readText)\(`;
    const TRIED = new RegExp(String.raw`${READ}[^;]*?;?\s*\}\s*catch\s*(?:\(\w+\)\s*)?\{\s*(?:return\b|[\w.]+ =)`, 'g');
    const CAUGHT = new RegExp(String.raw`${READ}[^;\n]*?\)\.(?:catch\(\(\) =>|then\([^;\n]*?, \(\) =>)`, 'g');
    const swallows = (source: string): number => (source.match(TRIED) ?? []).length + (source.match(CAUGHT) ?? []).length;

    it('is found by this test in each form it was written in', () => {
        expect(swallows('try { return await readFile(p, \'utf8\'); } catch { return null; }')).toBe(1);
        expect(swallows('try { onDisk = await readFile(full); } catch { onDisk = null; }')).toBe(1);
        expect(swallows('const t = await readFile(p, \'utf8\').catch(() => null);')).toBe(1);
        expect(swallows('try { return await readFile(p); } catch (error) { if (code(error) === \'ENOENT\') return null; throw error; }')).toBe(0);
    });

    it('is listed here with what becomes of its answer', () => {
        const found = Object.fromEntries(readdirSync('src/main').filter((f) => f.endsWith('.ts')).map((f) => [f, swallows(hook.real.readFileSync(join('src/main', f), 'utf8'))] as const).filter(([, n]) => n > 0));
        expect(found).toEqual(Object.fromEntries(Object.entries(SWALLOWS).map(([f, [times]]) => [f, times])));
    });
});
