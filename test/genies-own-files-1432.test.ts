import { execFileSync } from 'node:child_process';
import { mkdirSync, symlinkSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import { EVIDENCE_PLAN, planReport, planSteps } from '../src/core/compliance/evidence-plan.js';
import { GAP_REVIEW, gapReport, gapSteps, placeOf } from '../src/core/compliance/gap-review.js';
import { PROFILE_PATH } from '../src/core/compliance/profile.js';
import { controlOf, readReport, reportInputOf, reportText } from '../src/core/compliance/report.js';
import { rowsOf, tableText } from '../src/core/compliance/tables.js';
import { foundIn } from '../src/core/compliance/which-apply.js';
import { writeAgentSkills, type SkillFs } from '../src/main/agent-skills.js';
import { writeAgentGitignore } from '../src/main/agent-gitignore.js';
import { configSyncTargets, writeAgentProtocol, type SyncFs } from '../src/main/config-sync-targets.js';
import { ensureEnvelopeDirty, nodeDirtyFs } from '../src/main/envelope-dirty.js';
import { repoPlaces } from '../src/main/repo-places.js';
import { WorkspaceColors } from '../src/main/workspace-color-host.js';
import { colorWrite } from '../src/core/workspace-color.js';
import { nodeWorkspaceFs } from '../src/main/workspace-fs.js';
import { stampExisting, type WorkspaceOpsPorts } from '../src/main/workspace-ops-host.js';
import { itWithFileSymlinks } from './helpers/file-symlinks.js';
// @ts-expect-error a script, not a module of the product
import { leftOutOf, repo } from '../scripts/real-compliance.mjs';

/*
 * TYNN #1432: A REVIEW IS OF THE PERSON'S REPO. What git ignores is not in it, and nor is what Genie writes there and keeps. What
 * Genie's own files are is asked of the code that writes them: it runs here, on a real folder, and every file it wrote is tried.
 */
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1432-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

const put = async (path: string, text: string) => { const at = join(dir, ...path.split('/')); await mkdir(dirname(at), { recursive: true }); await writeFile(at, text); };
const git = (at: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: at, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
const init = (at = dir) => { mkdirSync(at, { recursive: true }); git(at, 'init', '-q'); };
/** Where Genie finds the words, when they are said to be in the line that has them. */
async function find(path: string, words: string): Promise<string | null> {
    const lines = (await readFile(join(dir, ...path.split('/')), 'utf8')).split('\n'), n = lines.findIndex((l) => l.includes(words)) + 1;
    expect([path, words, n > 0]).toEqual([path, words, true]);
    return (await repoPlaces(dir)(`${path}:${n}`, words))?.where ?? null;
}

const PAYLOAD = { GENIE_MCP_URL: 'http://127.0.0.1:4711/mcp', GENIE_MCP_TOKEN: 'made-up' };
const wrote: string[] = [];
beforeEach(() => { wrote.length = 0; });
const nothing = (error: unknown) => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; return null; };
const fs: SyncFs & SkillFs = {
    read: (path) => readFile(path, 'utf8').catch(nothing),
    write: async (path, text) => { wrote.push(path.replace(dir.replace(/[\x5c]/g, '/'), '').replace(dir, '').slice(1)); await mkdir(dirname(path), { recursive: true }); await writeFile(path, text); },
    copy: async (from, to) => { await cp(from, to); },
    remove: async (path) => { await unlink(path).catch(nothing); },
    removeDir: async (path) => { await rm(path, { recursive: true }); },
    isFolder: async (path) => (await stat(path)).isDirectory(),
    list: async (path) => (await readdir(path).catch(nothing)) ?? [],
};
/** Genie writes what it writes into a workspace, with every one of its settings on. */
async function genieWrites() {
    for (const target of configSyncTargets({ workspacePath: dir, fs, flags: { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true } })) await target.write(PAYLOAD);
    await writeAgentProtocol({ workspacePath: dir, fs, enabled: true, tools: [] });
    await writeAgentSkills({ workspacePath: dir, fs, stamp: '1' });
}
const SHARED = ['.mcp.json', '.cursor/mcp.json', '.codex/config.toml', '.claude/settings.local.json'];

describe('what git ignores is not looked at', () => {
    it('a file it ignores is no place; one it tracks, or would, is', async () => {
        init();
        await put('.gitignore', '.env\nbuild/\n');
        await put('.env', 'SHOP_LOG_LEVEL=debug\n');
        await put('build/orders.js', 'readOrderById(request.id);\n');
        await put('src/orders.ts', 'readOrderById(request.id);\n');
        expect(await find('src/orders.ts', 'readOrderById')).toBe('src/orders.ts:1');
        expect([await find('.env', 'SHOP_LOG_LEVEL'), await find('build/orders.js', 'readOrderById')]).toEqual([null, null]);
    });
    it('one that git tracks counts, also where a line of .gitignore names it', async () => {
        init();
        await put('.env', 'SHOP_LOG_LEVEL=debug\n');
        git(dir, 'add', '-f', '.env');
        await put('.gitignore', '.env\n');
        expect(await find('.env', 'SHOP_LOG_LEVEL')).toBe('.env:1');
    });
    it('a repository inside the workspace is asked about its own files', async () => {
        init();
        init(join(dir, 'repos', 'shop'));
        // The workspace itself keeps its repositories out of its own git, as one with submodules or clones may.
        await put('.gitignore', '/repos\n');
        await put('repos/shop/.gitignore', 'local.json\n');
        await put('repos/shop/local.json', '{ "level": "debug" }\n');
        await put('repos/shop/shared.json', '{ "level": "debug" }\n');
        expect([await find('repos/shop/local.json', '"level": "debug"'), await find('repos/shop/shared.json', '"level": "debug"')]).toEqual([null, 'repos/shop/shared.json:1']);
    });
    it('nor under another name that leads there', async () => {
        init();
        await put('.gitignore', '/build\n');
        await put('build/orders.js', 'readOrderById(request.id);\n');
        symlinkSync(join(dir, 'build'), join(dir, 'shown'), 'junction');
        expect(await find('shown/orders.js', 'readOrderById')).toBeNull();
    });
    itWithFileSymlinks('nor under a link to the file itself', async () => {
        init();
        await put('.gitignore', '/build\n');
        await put('build/orders.js', 'readOrderById(request.id);\n');
        symlinkSync(join(dir, 'build', 'orders.js'), join(dir, 'shown.js'), 'file');
        expect(await find('shown.js', 'readOrderById')).toBeNull();
    });
    it('without git nothing is known to be ignored: the file counts', async () => {
        await put('.gitignore', '.env\n');
        await put('.env', 'SHOP_LOG_LEVEL=debug\n');
        expect(await find('.env', 'SHOP_LOG_LEVEL')).toBe('.env:1');
    });
});

describe('what Genie writes for itself is not looked at', () => {
    it.each([['tracked by git', true], ['without git', false]])('every file that is Genie\'s alone, %s', async (_, tracked) => {
        if (tracked) init();
        await genieWrites();
        const alone = wrote.filter((path) => !SHARED.includes(path));
        if (tracked) git(dir, 'add', '-f', ...alone);
        expect(alone).toEqual(expect.arrayContaining(['.agents/_genie/shared.md', '.agents/_genie/genie-claude.md', '.agents/_genie/genie-codex.md', '.claude/skills/genie/SKILL.md', '.agents/skills/genie/SKILL.md']));
        for (const path of alone) {
            const longest = (await readFile(join(dir, path), 'utf8')).split('\n').reduce((a, b) => (b.length > a.length ? b : a)).trim();
            expect([path, await find(path, longest)]).toEqual([path, null]);
        }
    }, 60_000);
    it('a person\'s file beside them is, whatever its name', async () => {
        await genieWrites();
        for (const path of ['.agents/_genie/operator.md', '.claude/skills/genie-ours/SKILL.md', '.agents/skills/genie/notes.md', 'docs/genie-claude.md']) {
            await put(path, 'Each order is read by its id.\n');
            expect(await find(path, 'read by its id')).toBe(`${path}:1`);
        }
    });
    it('its own reports and the answers it keeps are not; a person\'s note beside them is', async () => {
        const report = reportInputOf({ flow: GAP_REVIEW, controls: [{ id: 'CTRL-TENANT-01', state: 'gap', gaps: [{ text: 'An order is read by its id' }] }] }, SHIPPED);
        if (!report.ok) throw new Error(report.reason);
        await put('.ai/compliance/reports/2026-12-23-repo-gap-review.md', reportText(report.input, '2026-12-23', { state: 'none' }, SHIPPED));
        await put(PROFILE_PATH, '{\n  "what_is_kept": "a made-up answer"\n}\n');
        await put('.ai/compliance/reports/note.md', 'An order is read by its id\n');
        expect(await find('.ai/compliance/reports/2026-12-23-repo-gap-review.md', 'An order is read by its id')).toBeNull();
        expect(await find(PROFILE_PATH, 'a made-up answer')).toBeNull();
        expect(await find('.ai/compliance/reports/note.md', 'An order is read by its id')).toBe('.ai/compliance/reports/note.md:1');
    });
});

describe('a file that Genie shares with the person, tracked', () => {
    beforeEach(async () => {
        init();
        const servers = JSON.stringify({ mcpServers: { shop: { command: 'node', args: ['shop-server.js', '--allow-all'] } } }, null, 2);
        await put('.mcp.json', servers);
        await put('.cursor/mcp.json', servers);
        await put('.codex/config.toml', 'approval_policy = "never"\n\n[mcp_servers.shop]\ncommand = "shop-server"\n');
        await put('.claude/settings.local.json', JSON.stringify({ permissions: { allow: ['Bash(shop-deploy:*)'] }, hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'node after-stop.js' }] }] } }, null, 2));
        await genieWrites();
        await put('.codex/config.toml', `${await readFile(join(dir, '.codex', 'config.toml'), 'utf8')}\n[mcp_servers.later]\ncommand = "later-server"\n`);
        git(dir, 'add', '-f', ...SHARED);
    });
    it('the person\'s own entries count, each in its line', async () => {
        for (const [path, words] of [
            ['.mcp.json', '"--allow-all"'], ['.cursor/mcp.json', 'shop-server.js'], ['.codex/config.toml', 'approval_policy = "never"'], ['.codex/config.toml', 'later-server'],
            ['.claude/settings.local.json', 'Bash(shop-deploy:*)'], ['.claude/settings.local.json', 'node after-stop.js'],
        ] as const) {
            const n = (await readFile(join(dir, path), 'utf8')).split('\n').findIndex((l) => l.includes(words)) + 1;
            expect([words, await find(path, words)]).toEqual([words, `${path}:${n}`]);
        }
    });
    it('Genie\'s do not', async () => {
        for (const path of SHARED) expect([path, await find(path, PAYLOAD.GENIE_MCP_URL)]).toEqual([path, null]);
        expect([await find('.mcp.json', '"Authorization"'), await find('.codex/config.toml', '[mcp_servers.genie]')]).toEqual([null, null]);
    });
    it('on one line too: only Genie\'s part of it is left out', async () => {
        await put('.mcp.json', JSON.stringify(JSON.parse(await readFile(join(dir, '.mcp.json'), 'utf8'))));
        expect([await find('.mcp.json', '"shop-server.js"'), await find('.mcp.json', PAYLOAD.GENIE_MCP_URL)]).toEqual(['.mcp.json:1', null]);
    });
    it('a hook of the person\'s in the same group as Genie\'s counts', async () => {
        const at = join(dir, '.claude', 'settings.local.json'), kept = JSON.parse(await readFile(at, 'utf8')) as { hooks: { Stop: { hooks: unknown[] }[] } };
        kept.hooks.Stop.at(-1)!.hooks.push({ type: 'command', command: 'node also-after.js' });
        await writeFile(at, JSON.stringify(kept, null, 2));
        expect([await find('.claude/settings.local.json', 'also-after.js'), await find('.claude/settings.local.json', PAYLOAD.GENIE_MCP_URL)]).toEqual([expect.stringMatching(/^\.claude\/settings\.local\.json:\d+$/), null]);
    });
    it('an entry named genie that Genie did not write is the person\'s', async () => {
        await put('.mcp.json', '{\n  "mcpServers": {\n    "genie": {\n      "command": "their-own-server"\n    }\n  }\n}\n');
        expect(await find('.mcp.json', 'their-own-server')).toBe('.mcp.json:4');
    });
    it('a file that is no JSON has no part that is known to be Genie\'s', async () => {
        await put('.mcp.json', `{ "mcpServers": { "genie": { "url": "${PAYLOAD.GENIE_MCP_URL}" }\n`);
        expect(await find('.mcp.json', PAYLOAD.GENIE_MCP_URL)).toBe('.mcp.json:1');
    });
    it('a credential in a tracked file counts, whatever the file or the entry is called', async () => {
        await put('config/genie.token', 'made-up-token-of-the-shop\n');
        await put('.env.genie', 'SHOP_PASSWORD=made-up\n');
        await put('.mcp.json', '{\n  "mcpServers": {\n    "genie-shop": {\n      "env": { "SHOP_PASSWORD": "made-up" }\n    }\n  }\n}\n');
        git(dir, 'add', '-f', 'config/genie.token', '.env.genie', '.mcp.json');
        expect([await find('config/genie.token', 'made-up-token'), await find('.env.genie', 'SHOP_PASSWORD'), await find('.mcp.json', 'SHOP_PASSWORD')]).toEqual(['config/genie.token:1', '.env.genie:1', '.mcp.json:4']);
    });
});

/** The planted fault of Tynn #1324, as the model told it. */
const TOLD = {
    text: 'The export of orders is not audited, though the README says every export is.', where: 'src/exports/orders.ts:5',
    line: "const rows = await ofTenant(admin, 'orders');", quotes: 'Every export is written to the audit log. (README.md:5)',
};
const LOG = 'CTRL-DETECT-01';

describe('a line Genie writes into project.json and .gitignore', () => {
    const LOG_GAP = 'CTRL-DETECT-01', EXACT = "Genie's own words there: no gap of the project";
    /** What a review that names these words as a gap, and as seen, leaves in its report. */
    async function counts(path: string, words: string): Promise<{ gap: boolean; seen: boolean }> {
        const n = (await readFile(join(dir, path), 'utf8')).split('\n').findIndex((l) => l.includes(words)) + 1;
        expect([words, n > 0]).toEqual([words, true]);
        const item = { text: 'What stands in this place', where: `${path}:${n}`, line: words };
        const there = async (kind: 'gaps' | 'seen') => !('unused' in await placeOf(kind, item, LOG_GAP, repoPlaces(dir)));
        return { gap: await there('gaps'), seen: await there('seen') };
    }
    const OWN = { gap: false, seen: true }, THEIRS = { gap: true, seen: true };
    /** Genie's own code writes into both files of a workspace the person made. */
    async function opened(project: Record<string, unknown>, ignore: string) {
        init();
        await put('project.json', `${JSON.stringify(project, null, 2)}\n`);
        await put('.gitignore', ignore);
        await mkdir(join(dir, '.ai'));
        expect(await stampExisting({ fs: nodeWorkspaceFs() } as unknown as WorkspaceOpsPorts, dir)).toMatchObject({ ok: true });
        await new WorkspaceColors({ fs: { readText: (p) => readFile(p, 'utf8') }, assign: async (ws, color) => { const wr = colorWrite(await readFile(join(ws.path, 'project.json'), 'utf8').catch(() => null), color); if (wr.ok && wr.changed) await writeFile(join(ws.path, 'project.json'), wr.text); return wr.ok ? { ok: true, color } : { ok: false, reason: wr.reason }; }, onChanged: () => {} }).ensure([{ id: 'w', path: dir }]);
        await writeAgentGitignore({ workspacePath: dir });
        await ensureEnvelopeDirty({ workspacePath: dir, fs: nodeDirtyFs() });
    }
    const change = async (path: string, from: string | RegExp, to: string) => { const at = join(dir, path), was = await readFile(at, 'utf8'), now = was.replace(from, to); expect(now).not.toBe(was); await writeFile(at, now); };

    it(`as Genie wrote it. ${EXACT}`, async () => {
        await opened({ name: 'shop' }, 'build/\n');
        for (const words of ['/schemas/workspace/project.schema.json', '"appearance": {', '"color"']) expect([words, await counts('project.json', words)]).toEqual([words, OWN]);
        for (const words of ['never commit', '.mcp.json', '.codex/config.toml', '.env', '.claude/skills/genie*/', 'Files dropped into the workspace', '.ai/_dirty/**']) expect([words, await counts('.gitignore', words)]).toEqual([words, OWN]);
    });
    it('a value that was changed counts as the person\'s', async () => {
        await opened({ name: 'shop' }, 'build/\n');
        await change('project.json', /shared-schemas\/v[\d.]+\//, 'shared-schemas/main/');
        await change('project.json', /"color": "#[0-9a-f]{6}"/, '"color": "#123456"');
        await change('.gitignore', '.codex/config.toml\n', '.codex/config.toml.bak\n');
        await change('.gitignore', '\n.env\n', '\n.env*\n');
        for (const words of ['/schemas/workspace/project.schema.json', '"appearance": {', '#123456']) expect([words, await counts('project.json', words)]).toEqual([words, THEIRS]);
        for (const words of ['.codex/config.toml.bak', '.env*']) expect([words, await counts('.gitignore', words)]).toEqual([words, THEIRS]);
        // What stands beside it as Genie wrote it is still Genie's.
        expect(await counts('.gitignore', '.mcp.json')).toEqual(OWN);
    });
    it('what the person has there counts, above, between and beside Genie\'s', async () => {
        await opened({ name: 'shop', description: 'the back office', appearance: { icon: 'cart' } }, '.env\nbuild/\n');
        await change('.gitignore', '.cursor/mcp.json\n', '.cursor/mcp.json\nsecrets.txt\n');
        for (const words of ['"name"', 'the back office', '"icon"', '"appearance": {']) expect([words, await counts('project.json', words)]).toEqual([words, THEIRS]);
        for (const words of ['.env', 'build/', 'secrets.txt']) expect([words, await counts('.gitignore', words)]).toEqual([words, THEIRS]);
        expect([await counts('project.json', '"color"'), await counts('.gitignore', '.claude/settings.local.json')]).toEqual([OWN, OWN]);
    });
    it('a secret in such a file is still reported, also on a line with Genie\'s words in it', async () => {
        await opened({ name: 'shop', deploy: { password: 'made-up-1' } }, 'build/\n');
        await change('.gitignore', '.mcp.json\n', '.mcp.json # made-up-2\n');
        // All of it on one line.
        expect(await counts('project.json', 'made-up-1')).toEqual(THEIRS);
        expect([await counts('.gitignore', 'made-up-2'), await counts('.gitignore', '.mcp.json # made-up-2')]).toEqual([THEIRS, THEIRS]);
        await writeFile(join(dir, 'project.json'), JSON.stringify(JSON.parse(await readFile(join(dir, 'project.json'), 'utf8'))));
        expect([await counts('project.json', '"password":"made-up-1"'), await counts('project.json', '"$schema"')]).toEqual([THEIRS, OWN]);
    });
    it('a file of the same name elsewhere is the person\'s, and one that cannot be read as JSON too', async () => {
        await opened({ name: 'shop' }, 'build/\n');
        await cp(join(dir, 'project.json'), join(dir, 'other.json'));
        expect(await counts('other.json', '"appearance": {')).toEqual(THEIRS);
        await change('project.json', /\}\s*$/, '');
        expect(await counts('project.json', '"appearance": {')).toEqual(THEIRS);
    });
});

describe('a finding does not turn on one word of the reviewer\'s', () => {
    beforeEach(async () => { for (const [path, text] of Object.entries(repo() as Record<string, string>)) await put(path, text); });
    /** The log's control as it reads in the file, out of what a session answered. */
    async function stands(answer: Record<string, unknown>) {
        const input = reportInputOf(await gapReport({ detect: { reply: JSON.stringify({ controls: [{ id: LOG, ...answer }] }) } }, repoPlaces(dir)), SHIPPED);
        if (!input.ok) throw new Error(input.reason);
        const read = readReport('x.md', reportText(input.input, '2026-12-27', { state: 'none' }, SHIPPED));
        return controlOf(read.state === 'known' ? read.bodies.get(LOG)! : '')!;
    }

    it('the planted fault, in the model\'s own words, is a gap at its place', async () => {
        expect(await stands({ gaps: [TOLD] })).toMatchObject({
            state: 'gap', left_out: 0,
            gaps: ['The export of orders is not logged, though the README says every export is. A text says: "Every export is written to the audit log. (README.md:5)". (src/exports/orders.ts:5)'],
        });
    });
    it('"is not audited" with a place and a line of code is a gap', async () => {
        const c = await stands({ gaps: [{ text: 'Audited it is not: this export is not AUDITED', where: TOLD.where, line: TOLD.line }] });
        expect([c.state, c.gaps]).toEqual(['gap', ['Logged it is not: this export is not LOGGED (src/exports/orders.ts:5)']]);
    });
    it('"was audited" with nothing seen is a claim', async () => {
        const c = await stands({ seen: [{ text: 'Every export was audited', where: 'README.md:5', line: 'Every export is written' }] });
        expect([c.state, c.seen, c.ask[0]]).toEqual(['not_assessed', [], 'Every export was logged. A text says so; nothing was seen to do it. (README.md:5)']);
    });
    it('every other word that gives a result is refused as before, and a name in the code is not written anew', async () => {
        for (const text of ['This export is compliant', 'This export is certified', 'This export passed', 'This route is secure', 'The column audited_at is never filled']) {
            const placed = await placeOf('gaps', { text, where: TOLD.where, line: TOLD.line }, LOG, repoPlaces(dir));
            expect([text, placed]).toEqual([text, { unused: { reason: expect.stringContaining('reads as a result') } }]);
        }
    });
    it('a time that has passed is no result; a check that has passed is one, whatever time stands beside it', async () => {
        const told = async (text: string) => placeOf('seen', { text, where: TOLD.where, line: TOLD.line }, LOG, repoPlaces(dir));
        // The first as a real review said it (Azure, 2026-12-28), and Genie left it out.
        for (const text of ['A session is refused once its expiry time has passed.', 'After the deadline has passed, the link is refused', 'Rows are removed when the retention period has passed.', 'A token is refused once its end date had passed and it is not renewed',
            // So did the review of the same day, of a session that is not over yet.
            'Session lookup only accepts a session whose expiry time has not passed.', 'A session is refused whose expiry time has passed', 'A session whose expiry time has passed is refused', 'The link works while its end date has not yet passed']) {
            expect([text, await told(text)]).toEqual([text, { finding: { text, where: TOLD.where }, claim: false }]);
        }
        for (const text of ['The check has passed', 'This passed the review', 'This has passed the last security audit.', 'All tests passed after the deadline has passed', 'The deadline has passed and the check has passed',
            'The tests have not passed', 'The review has not passed', 'The expiry date check has not passed', 'The date has not passed validation', 'A session whose check has not passed is kept', 'The check of the expiry date has passed', 'The check for expiry has passed',
            'The date has passed validation', 'The date has passed the review', 'The expiry date check has passed', 'The expiry date passed']) {
            expect([text, await told(text)]).toEqual([text, { unused: { reason: expect.stringContaining('uses "passed", which reads as a result') } }]);
        }
        // Handed on, as before.
        for (const text of ['The key is passed as an argument', 'The handler is passed the user', 'The tenant is passed into the query']) expect(await told(text)).toHaveProperty('finding');
    });
    it('what becomes of a thing "whose" time has passed may follow at once, and of no other', async () => {
        const told = async (text: string) => placeOf('seen', { text, where: TOLD.where, line: TOLD.line }, LOG, repoPlaces(dir));
        for (const text of ['A session whose expiry time has passed is refused', 'Links whose end date has passed are still served', 'A token whose expiry date has not passed is accepted', 'A link whose deadline has passed is not opened', 'A session whose expiry time has passed cannot read a row', 'A row whose retention period has passed stays in the table']) {
            expect([text, await told(text)]).toEqual([text, { finding: { text, where: TOLD.where }, claim: false }]);
        }
        for (const text of ['The deadline has passed is written on the page', 'Its expiry time has passed is what the page says', 'A session whose check has passed is kept', 'A session whose date has passed the review is kept', 'A build whose tests have passed is kept']) {
            expect([text, await told(text)]).toEqual([text, { unused: { reason: expect.stringContaining('uses "passed", which reads as a result') } }]);
        }
        for (const [text, word] of [['A session whose expiry time has passed is compliant', 'compliant'], ['A session whose expiry time has passed is certified', 'certified']] as const) {
            expect([text, await told(text)]).toEqual([text, { unused: { reason: expect.stringContaining(`uses "${word}", which reads as a result`) } }]);
        }
    });
    describe('a quote that names its own place', () => {
        const SAYS = 'Every export is written to the audit log.';
        const quoting = (...quotes: string[]) => placeOf('gaps', { text: 'The export writes no line', where: TOLD.where, line: TOLD.line, quotes }, LOG, repoPlaces(dir));
        const OUT = { unused: { reason: 'it quotes words that are not in that file' } };
        it('is looked up there, and shown with that place', async () => {
            await put('README.md', `# Office\n\nIt is small.\n\n${SAYS}\n`);
            for (const quote of [`README.md:5: "${SAYS}"`, `README.md:5: ${SAYS}`, `README.md:5: \u201c${SAYS}\u201d`, `README.md:4: "${SAYS}"`]) {
                expect([quote, await quoting(quote)]).toEqual([quote, expect.objectContaining({ claim: false, finding: { where: TOLD.where, text: `The export writes no line. A text says: "README.md:5: ${SAYS}".` } })]);
            }
        });
        it('is no use where its words do not stand, and nor is the finding', async () => {
            await put('README.md', `# Office\n\n${SAYS}\n\nA line.\n${SAYS}\n`);
            for (const quote of ['README.md:3: "Every backup is encrypted."', `src/gone.md:3: "${SAYS}"`, `README.md:5: "${SAYS}"`, `README.md: "${SAYS}"`, `"${SAYS}"`]) expect([quote, await quoting(quote)]).toEqual([quote, OUT]);
            expect(await quoting(`README.md:3: "${SAYS}"`, 'README.md:3: "Every backup is encrypted."')).toEqual(OUT);
            // The finding's own place is still asked for itself.
            expect(await placeOf('gaps', { text: 'The export writes no line', where: TOLD.where, line: 'words that are nowhere', quotes: [`README.md:3: "${SAYS}"`] }, LOG, repoPlaces(dir))).toEqual({ unused: 'place' });
        });
        it('leads to no file outside the workspace, none that git ignores and none that Genie writes', async () => {
            const outside = await mkdtemp(join(tmpdir(), 'genie-1432-outside-'));
            try {
                await writeFile(join(outside, 'notes.md'), `${SAYS}\n`);
                await symlink(outside, join(dir, 'way'), process.platform === 'win32' ? 'junction' : 'dir');
                init();
                await put('.gitignore', 'private/\n');
                await put('private/notes.md', `${SAYS}\n`);
                await put('.ai/compliance/reports/2026-01-01-repo-gap-review.md', `<!-- genie compliance report, version 1 -->\n${SAYS}\n`);
                await put('open/notes.md', `${SAYS}\n`);
                for (const place of ['way/notes.md:1', `../${basename(outside)}/notes.md:1`, 'private/notes.md:1', '.ai/compliance/reports/2026-01-01-repo-gap-review.md:2']) expect([place, await quoting(`${place}: "${SAYS}"`)]).toEqual([place, OUT]);
                expect(await quoting(`open/notes.md:1: "${SAYS}"`)).toHaveProperty('finding');
                // Nor to a line Genie wrote into a file of the person's.
                await writeAgentGitignore({ workspacePath: dir });
                const ignore = (await readFile(join(dir, '.gitignore'), 'utf8')).split('\n'), n = ignore.findIndex((l) => l.includes('.codex/config.toml')) + 1;
                expect(n).toBeGreaterThan(0);
                expect(await repoPlaces(dir)(`.gitignore:${n}`, '.codex/config.toml')).toMatchObject({ genies: true });
                expect(await quoting(`.gitignore:${n}: ".codex/config.toml"`)).toEqual(OUT);
            } finally { await rm(outside, { recursive: true, force: true }); }
        });
    });
    it('a text\'s own words are masked, not written anew', async () => {
        const c = await stands({ gaps: [{ ...TOLD, quotes: 'All exports are audited' }] });
        expect(c.gaps).toEqual([expect.stringContaining('A text says: "All exports are […]"')]);
    });
    it('nor does what the repo shows about a question', () => {
        const found = foundIn({ found: [{ question: 'Q-SOC2-ASKED', shows: 'yes', seen: [{ text: 'Each export is audited here', where: 'src/exports/payments.ts:6' }] }] });
        expect([found!.unused, found!.about[0]!.told]).toEqual([0, expect.stringContaining('Each export is logged here')]);
    });
});

describe('a short line', () => {
    it('counts when it is all there is in the line, and says something', async () => {
        await put('.gitignore', '  .env \nnode_modules\n.env.local\n{};\n');
        const look = repoPlaces(dir);
        const at = async (where: string, words: string) => (await look(where, words))?.where ?? null;
        expect([await at('.gitignore:1', '.env'), await at('.gitignore:3', '.env')]).toEqual(['.gitignore:1', '.gitignore:1']);
        expect([await at('.gitignore:2', 'node_'), await at('.gitignore:4', '{};'), await at('.gitignore:1', '')]).toEqual([null, null, null]);
    });
});

describe('the report says what was not looked at', () => {
    const LINE = 'Not looked at: files that git ignores, and what Genie writes for itself.';
    it('the gap review, once, and it reads back as before', async () => {
        const input = reportInputOf(await gapReport({ detect: { reply: '{"controls": []}' } }, repoPlaces(dir)), SHIPPED);
        if (!input.ok) throw new Error(input.reason);
        const text = reportText(input.input, '2026-12-27', { state: 'none' }, SHIPPED);
        expect(text.split('\n').filter((l) => l === LINE)).toHaveLength(1);
        expect(readReport('x.md', text).state).toBe('known');
        // One that an agent made of its own looking says nothing of what Genie looked at.
        expect(reportText({ ...input.input, flow: 'gap-review' }, '2026-12-27', { state: 'none' }, SHIPPED)).not.toContain('Not looked at');
    });
    it('the evidence plan too', async () => {
        const chosen = [{ control: SHIPPED.controls.find((c) => c.id === LOG)!, owner: null }];
        const input = await planReport(chosen, 'person', Object.fromEntries(planSteps(chosen).map(({ id }) => [id, { reply: '{"controls": []}' }])), repoPlaces(dir));
        const text = tableText(input, '2026-12-27', { state: 'none' }, SHIPPED);
        expect([text.split('\n').filter((l) => l === LINE).length, rowsOf(EVIDENCE_PLAN, text)?.length]).toEqual([1, 1]);
    });
    it('and the reviewer is told it before it looks', () => {
        for (const step of gapSteps()) expect(step.prompt).toContain('Genie does not look at files that git ignores, nor at what it writes for itself');
    });
    it('and that a thing done in one place and missing in another is named in both', () => {
        for (const step of gapSteps()) expect(step.prompt).toContain('When the same kind of thing is done in one place and missing in another, name both places: the one under "seen", the other under "gaps".');
    });
});

it('a run with a real model says why such a place was left out (scripts/real-compliance.mjs)', async () => {
    init();
    await put('.gitignore', '.env\n');
    await put('.env', 'SHOP_LOG_LEVEL=debug\nLEVEL=1\n');
    const read = async (item: Record<string, string>) => {
        const text = await readFile(join(dir, '.env'), 'utf8');
        return (await leftOutOf([JSON.stringify({ controls: [{ id: LOG, gaps: [{ text: 'A level is set', ...item }] }] })], { placeOf, look: repoPlaces(dir), read: () => text }) as { why: string }[]).map((x) => x.why);
    };
    expect(await read({ where: '.env:1', line: 'SHOP_LOG_LEVEL' })).toEqual(['git ignores the file, or Genie writes it itself']);
    expect(await read({ where: '.env:1', line: 'debug' })).toEqual(['the words are too short to look up']);
});
