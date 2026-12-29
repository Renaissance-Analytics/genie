import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentFilesHealth } from '../src/core/agent-files-health.js';
import { featureWorkspaceFiles } from '../src/main/feature-workspace-files.js';
import { writeWorkspaceConfig } from '../src/main/workspace-config-sync.js';

/**
 * GENIE'S OWN FILES ON THE SAME CARD (Tynn #1308): the protocol, the drop folder, the routers, the skills and the four harness files. The
 * person reads which file and why in the same words as for their own files; the code and the whole path are in the log only.
 */
const hook = vi.hoisted(() => ({ fail: [] as Array<{ call: string; path: string; code: string }> }));
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    const between = (await import('node:path')).sep;
    const over = Object.fromEntries((['readFile', 'writeFile', 'mkdir', 'lstat', 'copyFile', 'unlink'] as const).map((call) => [call, async (...a: never[]) => {
        // A file with a key in it is written under a name of its own first, then put in its place.
        const path = String(a[0]).split(between).join('/').replace(/[.]0[1-9][0-9]{5}[.][0-9]+[.]tmp$/, '');
        const f = hook.fail.find((x) => x.call === call && path.endsWith(`/${x.path}`));
        if (f) throw Object.assign(new Error(`${f.code}: made by the test, ${call} '${path}'`), { code: f.code, syscall: call, path });
        return (real[call] as (...x: never[]) => unknown)(...a);
    }]));
    return { ...real, ...over, default: { ...real, ...over } };
});

let ws: string, health: AgentFilesHealth, log: string[];
const slashes = (path: string) => path.split(sep).join('/');
const at = (path: string) => join(ws, path);
const put = (path: string, text: string) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), text); };
const docs = () => featureWorkspaceFiles({ mayWriteInto: async () => true, settings: { snapshot: () => ({}) } as never, health, tools: () => [], tracking: () => 'files' }).syncAgentDocs(ws);
const FLAGS = { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true };
const config = async () => { health.config(ws, await writeWorkspaceConfig({ workspacePath: ws, flags: FLAGS, endpoint: { url: 'http://127.0.0.1:1/mcp', token: 'made-up' } })); };
const failed = () => Object.fromEntries(health.list().flatMap((r) => r.failed).map((f) => [f.step, f.error]));

beforeEach(() => {
    ws = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-1308-own-')));
    health = new AgentFilesHealth(); log = [];
    vi.spyOn(console, 'error').mockImplementation((line: unknown) => { log.push(slashes(String(line))); });
});
afterEach(() => { hook.fail = []; vi.restoreAllMocks(); rmSync(ws, { recursive: true, force: true }); });

const USED = 'because another program is using it', FULL = 'because the disk is full', FIXED = 'because the disk is read-only';
const NOT_READ = 'because Genie is not allowed to read it', NOT_WRITTEN = 'because Genie is not allowed to write it';
/** Only this step failed, in these words; the code stands in the log beside the whole path. */
function saidOnly(step: string, words: string, code: string, path: string): void {
    expect(failed()).toEqual({ [step]: words });
    expect(log.filter((l) => l.includes(code) && l.includes(slashes(at(path)))), 'the code and the path, in the log').toHaveLength(1);
}

describe('the files Genie writes as it opens a workspace', () => {
    const ENVELOPE = () => { put('project.json', '{}\n'); mkdirSync(at('.ai')); };
    const SHARED = '.agents/_genie/shared.md', SKILL = '.claude/skills/genie/SKILL.md', OLD = '.claude/skills/genie-handoff/SKILL.md', KEPT = '.agents/_genie/backups/skills/claude';
    const OLD_SKILL = () => put(OLD, 'of Genie 1\n');
    interface Case { step: string; call: string; path: string; code: string; words: string; before?: () => void; logged?: string }
    it.each<Case>([
        { step: 'protocol', call: 'readFile', path: SHARED, code: 'EBUSY', words: `shared.md could not be read ${USED}.` },
        { step: 'protocol', call: 'writeFile', path: SHARED, code: 'ENOSPC', words: `shared.md could not be written ${FULL}.` },
        { step: 'dirty', call: 'lstat', path: '.ai/_dirty', code: 'EACCES', words: `_dirty could not be read ${NOT_READ}.`, before: ENVELOPE },
        { step: 'dirty', call: 'mkdir', path: '.ai/_dirty', code: 'EACCES', words: `_dirty could not be written ${NOT_WRITTEN}.`, before: ENVELOPE },
        { step: 'dirty', call: 'writeFile', path: '.ai/_dirty/.gitkeep', code: 'EROFS', words: `.gitkeep could not be written ${FIXED}.`, before: ENVELOPE },
        { step: 'routers', call: 'lstat', path: 'CLAUDE.md', code: 'EACCES', words: `CLAUDE.md could not be read ${NOT_READ}.` },
        { step: 'skills', call: 'readFile', path: SKILL, code: 'EPERM', words: `SKILL.md could not be read ${NOT_READ}.` },
        { step: 'skills', call: 'mkdir', path: dirname(SKILL), code: 'EACCES', words: `SKILL.md could not be written ${NOT_WRITTEN}.`, logged: SKILL },
        { step: 'skills', call: 'writeFile', path: SKILL, code: 'EIO', words: 'SKILL.md could not be written.' },
        // An old skill is copied aside, then removed: held is the one that is read, full is the disk the copy goes to.
        { step: 'skills', call: 'copyFile', path: OLD, code: 'EBUSY', words: `SKILL.md could not be read ${USED}.`, before: OLD_SKILL },
        { step: 'skills', call: 'copyFile', path: OLD, code: 'ENOSPC', words: `SKILL.md could not be written ${FULL}.`, before: OLD_SKILL, logged: KEPT },
        { step: 'skills', call: 'unlink', path: OLD, code: 'EACCES', words: `SKILL.md could not be written ${NOT_WRITTEN}.`, before: OLD_SKILL },
    ])('$step: $call of $path ($code)', async ({ step, call, path, code, words, before, logged }) => {
        before?.();
        hook.fail = [{ call, path, code }];
        await docs();
        saidOnly(step, words, code, logged ?? path);
    });

    it('once it can be written, the card says nothing more and the file is there', async () => {
        hook.fail = [{ call: 'writeFile', path: SHARED, code: 'ENOSPC' }];
        await docs();
        expect([Object.keys(failed()), existsSync(at(SHARED))]).toEqual([['protocol'], false]);
        hook.fail = [];
        await docs();
        expect([failed(), existsSync(at(SHARED))]).toEqual([{}, true]);
    });
});

describe('the four harness files', () => {
    const FILES = [
        ['Claude Code (.mcp.json)', '.mcp.json', '{"mcpServers":{"mine":{"command":"x"}}}\n'],
        ['Cursor (.cursor/mcp.json)', '.cursor/mcp.json', '{"mcpServers":{"mine":{"command":"x"}}}\n'],
        ['Codex (.codex/config.toml)', '.codex/config.toml', 'model = "mine"\n'],
        ['Claude Code Stop hook (.claude/settings.local.json)', '.claude/settings.local.json', '{"mine":true}\n'],
    ] as const;
    for (const [label, path, theirs] of FILES) {
        it.each([
            ['readFile', 'EBUSY', `It could not be read ${USED}.`],
            ['readFile', 'EIO', 'It could not be read.'],
            ['writeFile', 'EACCES', `It could not be written ${NOT_WRITTEN}.`],
            ['writeFile', 'ENOSPC', `It could not be written ${FULL}.`],
        ])(`${path}: %s (%s) is said, the file is as it was and the others are written`, async (call, code, words) => {
            put(path, theirs);
            hook.fail = [{ call, path, code }];
            await config();
            saidOnly(label, words, code, path);
            expect(readFileSync(at(path), 'utf8')).toBe(theirs);
            for (const [, other] of FILES) if (other !== path) expect(readFileSync(at(other), 'utf8'), other).toContain('127.0.0.1:1');
        });
    }

    it.each([['.cursor', FILES[1]], ['.claude', FILES[3]]] as const)('%s, their folder, cannot be made', async (folder, [label, path]) => {
        hook.fail = [{ call: 'mkdir', path: folder, code: 'EROFS' }];
        await config();
        saidOnly(label, `It could not be written ${FIXED}.`, 'EROFS', path);
    });

    it('whether .mcp.json is a link cannot be seen', async () => {
        put('.mcp.json', '{}\n');
        hook.fail = [{ call: 'lstat', path: '.mcp.json', code: 'EACCES' }];
        await config();
        saidOnly(FILES[0][0], `It could not be read ${NOT_READ}.`, 'EACCES', '.mcp.json');
    });
});

describe.runIf(process.platform === 'linux' && process.getuid?.() !== 0)('without permission, for real', () => {
    it('the protocol and .mcp.json are named with why', async () => {
        const files = ['.agents/_genie/shared.md', '.mcp.json'];
        for (const f of files) { put(f, '{}\n'); chmodSync(at(f), 0o000); }
        await docs(); await config();
        expect(failed()).toEqual({ protocol: `shared.md could not be read ${NOT_READ}.`, 'Claude Code (.mcp.json)': `It could not be read ${NOT_READ}.` });
    });
});
