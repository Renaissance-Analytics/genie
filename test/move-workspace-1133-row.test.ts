/**
 * The move-workspace gate row's stub agent and its Move timing (Tynn #1133).
 *
 * The full gate on main at 173d68b0 failed M2 on Windows: "the agent is between turns at Move", so the drain was instant and
 * never photographed. The stub's long turn was "the FIRST turn of the stub's whole state", and Genie's usage probe runs the
 * same stub (its own folder, the same state): the probe's turn came 4 ms before the agent's and took the long turn, so the
 * agent's turn ended at once. A held turn must belong to the agent's prompt, whoever runs first, and it must stay open until the
 * row says so, after it has photographed the drain.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const STUB = 'scripts/stub-claude-move-1133.mjs';
const ROW = 'scripts/move-workspace-cdp.mjs';
const MARKER = '[row: hold this turn until released]';
const RELEASE = 'release-held-turn';

const children: ChildProcess[] = [];
const roots: string[] = [];
afterEach(() => {
    for (const c of children.splice(0)) { try { c.kill(); } catch { /* gone */ } }
    for (const r of roots.splice(0)) { try { rmSync(r, { recursive: true, force: true }); } catch { /* held */ } }
});

function setup() {
    const root = mkdtempSync(join(tmpdir(), 'move-row-1133-'));
    roots.push(root);
    const dir = join(root, 'stub-claude');
    mkdirSync(join(dir, 'state'), { recursive: true });
    copyFileSync(STUB, join(dir, 'stub-claude-move-1133.mjs'));
    return { root, file: join(dir, 'stub-claude-move-1133.mjs'), state: join(dir, 'state'), events: join(dir, 'state', 'events.log') };
}
function session(s: ReturnType<typeof setup>, folder: string) {
    const cwd = join(s.root, folder);
    mkdirSync(cwd, { recursive: true });
    const child = spawn(process.execPath, [s.file, '--print', '--input-format', 'stream-json'], {
        cwd, env: { ...process.env, CLAUDE_CONFIG_DIR: join(s.root, 'config') }, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true,
    });
    children.push(child);
    const say = (text: string) => child.stdin!.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })}\n`);
    return { child, say };
}
const events = (s: ReturnType<typeof setup>) => (existsSync(s.events) ? readFileSync(s.events, 'utf8').split(/\r?\n/).filter(Boolean) : []);
const ofPid = (s: ReturnType<typeof setup>, pid: number | undefined) => events(s).filter((l) => l.includes(` pid=${pid} `));
async function until<T>(fn: () => T | null | undefined | false, ms: number): Promise<T | null> {
    const end = Date.now() + ms;
    while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
    return null;
}

describe('the move-workspace row holds the agent mid-turn until the drain is photographed (Tynn #1133)', () => {
    it('a turn without the marker ends at once, even when it is the first turn of the stub’s state (the usage probe’s)', async () => {
        const s = setup();
        const probe = session(s, 'usage-probe');
        probe.say('hi');
        const ended = await until(() => ofPid(s, probe.child.pid).find((l) => / turn 1 ended /.test(l)), 4_000);
        expect(ended, ofPid(s, probe.child.pid).join('\n')).toBeTruthy();
    }, 15_000);

    it('the marked turn stays open after another session took the first turn, and ends only once the row writes the release', async () => {
        const s = setup();
        const probe = session(s, 'usage-probe');
        probe.say('hi');
        await until(() => ofPid(s, probe.child.pid).find((l) => / turn 1 /.test(l)), 4_000);
        const agent = session(s, 'ws');
        agent.say(`Remember the word lantern, then keep working. ${MARKER}`);
        const holding = await until(() => ofPid(s, agent.child.pid).find((l) => / turn 1 holding /.test(l)), 4_000);
        expect(holding, ofPid(s, agent.child.pid).join('\n')).toBeTruthy();
        await new Promise((r) => setTimeout(r, 3_000));
        expect(ofPid(s, agent.child.pid).some((l) => / turn 1 ended /.test(l)), 'the held turn ended before its release').toBe(false);
        writeFileSync(join(s.state, RELEASE), '1');
        const ended = await until(() => ofPid(s, agent.child.pid).find((l) => / turn 1 ended /.test(l)), 4_000);
        expect(ended, ofPid(s, agent.child.pid).join('\n')).toBeTruthy();
        expect(ofPid(s, agent.child.pid).some((l) => / turn 1 released /.test(l))).toBe(true);
    }, 20_000);

    it('the row asks with the marker, checks a CONTROL that the agent is mid-turn at Move, and releases only after the drain shot', () => {
        const row = readFileSync(ROW, 'utf8');
        const stub = readFileSync(STUB, 'utf8');
        expect(stub).toContain(MARKER);
        expect(stub).toContain(RELEASE);
        expect(row).toContain(MARKER);
        expect(row).toContain(RELEASE);
        // Not a log line that says "between turns" and races on: a failing check before Move is pressed.
        expect(row).not.toMatch(/between turns' \} at Move/);
        const control = row.indexOf('M2a. CONTROL: the agent is mid-turn at Move');
        const confirm = row.indexOf(`click(cdp, '[data-action="move-confirm"]')`);
        const drainShot = row.indexOf('move-progress-${view.phase}');
        const release = row.indexOf('releaseTurn(');
        expect(control).toBeGreaterThan(0);
        expect(control).toBeLessThan(confirm);
        expect(drainShot).toBeGreaterThan(confirm);
        expect(row.indexOf('releaseTurn(', drainShot)).toBeGreaterThan(drainShot);
        expect(release).toBeGreaterThan(0);
        // M2 still requires the draining photograph.
        expect(row).toMatch(/check\(seen\.has\('draining'\) && drainShot !== null/);
    });
});
