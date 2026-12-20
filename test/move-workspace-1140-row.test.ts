/**
 * The move-workspace gate row, extended for the follow-ups (Tynn #1140, issue #827).
 *
 * The stub Claude Code reports whether it would ask its folder-trust question: like the real one, it reads its global config
 * (`<CLAUDE_CONFIG_DIR>/.claude.json`, else `~/.claude.json`) and looks for `projects[<its folder>].hasTrustDialogAccepted`.
 * The row then proves, in the real app on both OSes: terminals reopened after a move (in the carried folder), no trust
 * question in the new folder, a same-disk move that is a rename, and a Cancel during a copy that rolls back.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const STUB = 'scripts/stub-claude-move-1133.mjs';
const ROW = 'scripts/move-workspace-cdp.mjs';

const children: ChildProcess[] = [];
const roots: string[] = [];
afterEach(() => {
    for (const c of children.splice(0)) { try { c.kill(); } catch { /* gone */ } }
    for (const r of roots.splice(0)) { try { rmSync(r, { recursive: true, force: true }); } catch { /* held */ } }
});

function setup() {
    const root = mkdtempSync(join(tmpdir(), 'move-row-1140-'));
    roots.push(root);
    const dir = join(root, 'stub-claude');
    mkdirSync(join(dir, 'state'), { recursive: true });
    copyFileSync(STUB, join(dir, 'stub-claude-move-1133.mjs'));
    return { root, file: join(dir, 'stub-claude-move-1133.mjs'), events: join(dir, 'state', 'events.log'), config: join(root, 'config') };
}
function session(s: ReturnType<typeof setup>, folder: string) {
    const cwd = join(s.root, folder);
    mkdirSync(cwd, { recursive: true });
    const child = spawn(process.execPath, [s.file, '--print', '--input-format', 'stream-json'], {
        cwd, env: { ...process.env, CLAUDE_CONFIG_DIR: s.config }, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true,
    });
    children.push(child);
    return { child, cwd };
}
const events = (s: ReturnType<typeof setup>) => (existsSync(s.events) ? readFileSync(s.events, 'utf8').split(/\r?\n/).filter(Boolean) : []);
async function until<T>(fn: () => T | null | undefined | false, ms: number): Promise<T | null> {
    const end = Date.now() + ms;
    while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
    return null;
}
/** As Claude Code writes a folder's key: forward slashes on Windows too. */
const claudeKey = (p: string) => p.replace(/\\/g, '/');

describe('the stub says whether it would ask its folder-trust question (Tynn #1140)', () => {
    it('a folder whose entry has the trust accepted is not asked; any other folder is', async () => {
        const s = setup();
        mkdirSync(s.config, { recursive: true });
        const trusted = join(s.root, 'trusted');
        writeFileSync(join(s.config, '.claude.json'), JSON.stringify({ projects: { [claudeKey(trusted)]: { hasTrustDialogAccepted: true }, [claudeKey(join(s.root, 'other'))]: { hasTrustDialogAccepted: false } } }, null, 2));
        const a = session(s, 'trusted');
        const b = session(s, 'other');
        const c = session(s, 'nowhere');
        const of = (pid: number | undefined) => until(() => events(s).find((l) => l.includes(` pid=${pid} `) && / trust (accepted|asked) /.test(l)), 6_000);
        expect(await of(a.child.pid)).toMatch(/ trust accepted /);
        expect(await of(b.child.pid)).toMatch(/ trust asked /);
        expect(await of(c.child.pid)).toMatch(/ trust asked /);
    }, 20_000);
});

describe('the row covers the follow-ups', () => {
    const row = readFileSync(ROW, 'utf8');

    it('terminals: opened before the move, reopened after it in the carried folder, a tab cell following, photographed', () => {
        expect(row).toMatch(/terminals\.open\(/);
        expect(row).toMatch(/workspace_tabs/);
        expect(row).toMatch(/reopened as/);
        expect(row).toContain("'terminals-reopened'");
        expect(row).toMatch(/view=terminals/);
    });

    it('folder trust: seeded for the old folder, and the agent in the new folder is not asked', () => {
        expect(row).toMatch(/hasTrustDialogAccepted/);
        expect(row).toMatch(/trust asked/);
        expect(row).toMatch(/no trust question/i);
    });

    it('a same-disk move that is a rename, and a move to another disk that is copied', () => {
        expect(row).toMatch(/data-move-method/);
        expect(row).toMatch(/same disk/i);
        expect(row).toMatch(/another disk|second disk|other volume/i);
        expect(row).toMatch(/CONTROL: a second disk/);
    });

    it('Cancel during the copy, photographed with the button and the cancelled state; the copy is slowed only by the test env', () => {
        expect(row).toContain('data-action="move-abort"');
        expect(row).toContain("'move-cancel-button'");
        expect(row).toContain("'move-cancelled'");
        expect(row).toMatch(/GENIE_MOVE_FILE_DELAY_MS/);
        // Cancel is pressed while the progress reads copying, and the cancelled state is checked before anything else.
        const copying = row.indexOf("phase === 'copying'");
        const abort = row.indexOf('click(cdp, \'[data-action="move-abort"]\')');
        expect(copying).toBeGreaterThan(0);
        expect(abort).toBeGreaterThan(copying);
    });
});
