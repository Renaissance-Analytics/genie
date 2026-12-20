#!/usr/bin/env node
/**
 * MOVE WORKSPACE IN THE REAL APP (Tynn #1133, and its follow-ups Tynn #1140), on a test VM only (GENIE_TEST_MACHINE=1, which
 * both gates set), never a desktop:
 *   node scripts/move-workspace-cdp.mjs                 (linux.sh / windows.ps1 row `move-workspace`)
 *
 * The built Genie on a home of this run's own, with one workspace holding a git repo, an ignored .env, a sandbox of large
 * files and a link (a junction on Windows) to a folder OUTSIDE the workspace, one Claude agent on a stub Claude Code that
 * keeps its conversations by folder exactly as the real one does (scripts/stub-claude-move-1133.mjs: `--resume` finds a
 * conversation only under the key of the folder it starts in, and refuses otherwise; and it says whether it would ask its
 * folder-trust question), and two terminals, one placed in a designed tab.
 *
 * THREE MOVES, one after the other:
 *  A. THE SAME DISK (a rename): into a folder beside it.
 *   M0  CONTROL: the agent runs, mid-turn, and its conversation is on disk under the OLD folder's key. Its prompt carries the
 *       stub's HOLD_MARKER, so the stub holds that turn open until this row writes the release (after M2's drain photograph).
 *       CONTROL: each terminal shows its folder (the gauge that M6 reads can read one).
 *   M1  Settings → Workspace → Move workspace: the dialog shows the size, the free space, where it lands, and that it is the
 *       same disk, a rename (photographed).
 *   M2a CONTROL, just before Move: the agent is mid-turn, by Genie's own reading and by the stub's.
 *   M2  Move: the progress is shown while the agent drains (photographed). Then the row releases the held turn.
 *   M3  done: the registry names the new folder; the old one is gone and nothing went to a trash (a rename leaves nothing);
 *       the lifecycle log says it was renamed.
 *   M4  the agent started again IN THE NEW FOLDER and RESUMED ITS CONVERSATION, and was asked no trust question there (its
 *       folder trust, seeded for the old folder, was carried).
 *   M5  the files: the link's target outside untouched, the moved link still pointing at it, .env, git and every large file.
 *   M6  the terminals reopened in the carried folders (each shows its new folder), the designed tab shows the reopened ones
 *       in the same cells (photographed: terminals-reopened).
 *  B. ANOTHER DISK, CANCELLED (CONTROL: a second disk was found): Cancel move pressed while the progress reads copying
 *     (photographed with the button: move-cancel-button), the cancelled state photographed (move-cancelled); the partial copy
 *     is gone, the workspace is where it was and awake, its agent back, its terminals reopened where they were.
 *  C. ANOTHER DISK, COPIED: done; the original in a trash entry beside it; every file across; the agent resumed and not asked
 *     about trust; the terminals reopened there.
 *
 * The copy is slowed for this row only (GENIE_MOVE_FILE_DELAY_MS, which genie-host reads and bounds), so the copy lasts long
 * enough to be cancelled in the middle.
 *
 * Screenshots: ci-out/move-workspace-1133/*-<os>.png. Exit 0 every check passed; 1 a check failed; 2 not a test machine.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, check, failures, hostPid, killHard, launch, makeHome, readOr, sleep, step, until, whyOf, WIN } from './crash-cdp-lib.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' && process.env.CI !== 'true') {
    console.error('move-workspace-cdp launches Genie and moves folders: a test machine only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}
process.env.GENIE_PAGE_PROBE ??= '1';

const PORT = Number(process.env.MOVE_WS_CDP_PORT ?? 9475);
const INSPECT = Number(process.env.MOVE_WS_INSPECT ?? 9476);
const OS = WIN ? 'windows' : 'linux';
const OUT = resolve('ci-out', 'move-workspace-1133');
mkdirSync(OUT, { recursive: true });
const AGENT = `agent_${'a1b2c3d4'.repeat(4)}`;
const SESSION = '5c1e7a2d-3b4f-4a6e-9c0d-1f2e3a4b5c6d';
const BIG_FILES = 40;
const BIG_BYTES = 4 * 1024 * 1024;
/** Each copied file waits this long first (genie-host, GENIE_MOVE_FILE_DELAY_MS): a copy of the fixture lasts several seconds. */
const FILE_DELAY_MS = 1000;
/** The stub holds a turn whose prompt carries this until the row writes RELEASE beside it (scripts/stub-claude-move-1133.mjs). */
const HOLD_MARKER = '[row: hold this turn until released]';
const RELEASE = 'release-held-turn';
const TAB = 'shells';
const cleanups = [];

const lines = (text) => text.split(/\r?\n/).filter(Boolean);
const keyOf = (folder) => folder.replace(/[^A-Za-z0-9]/g, '-');
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const sameFolder = (a, b) => (WIN ? a.toLowerCase() === b.toLowerCase() : a === b);
/** As Claude Code writes a folder's key in its .claude.json: forward slashes on Windows too. */
const claudeKey = (p) => p.replace(/\\/g, '/');
/** Without escapes. An OSC ends at BEL or ST (ESC \\): `[^\x07\x1b]`, or bash's OSC-7 (ST) would swallow what follows to the next BEL. */
const plain = (text) => String(text ?? '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/[\r\n]+/g, ' ');
/** The shell's output shows this folder (either slash; without case on Windows). */
const shows = (text, folder) => { const n = (s) => (WIN ? s.replace(/\\/g, '/').toLowerCase() : s); return n(plain(text)).includes(n(folder)); };

/** A fixed function run in the page with its values as arguments (scripts/cdp-call.mjs): never code built from values. */
async function call(cdp, fn, ...args) {
    const frame = await callFunction((method, params) => cdp.send(method, params, 60_000), fn, args);
    if (frame?.error) throw new Error(JSON.stringify(frame.error));
    if (frame?.result?.exceptionDetails) throw new Error(frame.result.exceptionDetails.exception?.description ?? 'page exception');
    return frame?.result?.result?.value;
}
const click = (cdp, selector) => call(cdp, (sel) => { const b = document.querySelector(sel); if (!b || b.disabled) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true; }, selector);
const textAt = (cdp, selector) => call(cdp, (sel) => document.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? null, selector);
const detail = (cdp) => call(cdp, (id) => window.genieTest.agentDetail(id).then((d) => ({ running: d?.session?.running === true, starting: d?.session?.starting ?? null, inTurn: d?.session?.inTurn === true })), AGENT);
const prompt = (cdp, text) => call(cdp, (id, t) => (window.genieTest ?? window.genie).prompt(id, t).then((r) => JSON.stringify(r)), AGENT, text);
const terminalsOf = (cdp) => call(cdp, () => window.genieTest.terminals.list('crash').then((l) => l.map((t) => ({ id: t.id, shell: t.shell }))));
const openTerminal = (cdp) => call(cdp, () => window.genieTest.terminals.open('crash', { cols: 220, rows: 30 }).then((t) => ({ id: t.id, shell: t.shell })));
const writeTerminal = (cdp, id, data) => call(cdp, (tid, d) => Promise.resolve(window.genieTest.terminals.write(tid, d)).then(() => true), id, data);
const scrollbackOf = (cdp, id) => call(cdp, (tid) => window.genieTest.terminals.attach('crash', tid).then((t) => t?.scrollback ?? null), id);
const settingOf = (cdp, key) => call(cdp, (k) => window.genieTest.workspaces.settings('crash').then((r) => (r.ok ? r.values[k] ?? null : null)), key);
const setSetting = (cdp, key, value) => call(cdp, (k, v) => window.genieTest.workspaces.setSetting('crash', k, v).then((r) => r.ok), key, value);
/** The command that prints a shell's folder: `cd` for cmd, `pwd -W` for Git Bash (its drive path, not /c/...), the whole Path for PowerShell (its `pwd` table cuts it short), `pwd` for the rest. */
const whereCommand = (shell) => {
    const name = String(shell).split(/[\\/]/).pop() ?? '';
    if (/^cmd(\.exe)?$/i.test(name)) return 'cd\r';
    if (/pwsh|powershell/i.test(name)) return '(Get-Location).Path\r';
    return WIN ? 'pwd -W\r' : 'pwd\r';
};

async function shoot(cdp, name) {
    try {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await sleep(300);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        await cdp.send('Emulation.clearDeviceMetricsOverride');
        if (!shot.result?.data) throw new Error('no data');
        const file = join(OUT, `${name}-${OS}.png`);
        writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
        console.log(`  screenshot: ${file}`);
        return file;
    } catch (error) {
        console.log(`  screenshot ${name}: none (${error instanceof Error ? error.message : String(error)})`);
        return null;
    }
}

/** The stub Claude Code, copied into a folder of this run's own (its state is beside it). */
function stubClaude(root) {
    const dir = join(root, 'stub-claude');
    mkdirSync(join(dir, 'state'), { recursive: true });
    const file = join(dir, 'stub-claude-move-1133.mjs');
    copyFileSync(resolve('scripts', 'stub-claude-move-1133.mjs'), file);
    return { file, events: join(dir, 'state', 'events.log'), release: join(dir, 'state', RELEASE) };
}

/** The workspace's files: a committed file, ignored ones, large ones, and a link to a folder outside it. */
function fillWorkspace(h) {
    const git = (args) => execFileSync('git', ['-c', 'user.name=Genie Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: h.ws, windowsHide: true, stdio: 'ignore' });
    writeFileSync(join(h.ws, '.gitignore'), '.env\nnode_modules/\nsandbox/\n');
    mkdirSync(join(h.ws, 'src'), { recursive: true });
    writeFileSync(join(h.ws, 'src', 'app.txt'), 'committed\n');
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'first']);
    writeFileSync(join(h.ws, '.env'), 'SECRET_FOR_THE_ROW=not-a-real-secret\n');
    const big = join(h.ws, 'sandbox', 'big');
    mkdirSync(big, { recursive: true });
    const digests = {};
    for (let i = 0; i < BIG_FILES; i++) {
        const file = join(big, `part-${String(i).padStart(2, '0')}.bin`);
        writeFileSync(file, randomBytes(BIG_BYTES));
        digests[`sandbox/big/part-${String(i).padStart(2, '0')}.bin`] = sha(file);
    }
    const outside = join(h.root, 'outside-shared');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'sentinel.txt'), 'outside the workspace: never copied into, never deleted\n');
    mkdirSync(join(h.ws, 'node_modules'), { recursive: true });
    symlinkSync(outside, join(h.ws, 'node_modules', 'shared'), WIN ? 'junction' : 'dir');
    return { outside, sentinel: sha(join(outside, 'sentinel.txt')), digests };
}

/**
 * A folder on ANOTHER disk than the run's home, for the copy cases (B and C): MOVE_WS_CROSS_DEST, else (Windows) another
 * drive letter or the system drive's own folders (the queue VM works on its temporary D: disk, so C: is the other one), or
 * (Linux) /dev/shm (a tmpfs, always its own device). `null` when none has another device.
 */
function secondDisk(root) {
    const homeDev = statSync(root).dev;
    const sys = `${process.env.SystemDrive || 'C:'}\\`;
    const winCandidates = ['D:\\', 'E:\\', join(sys, 'Users', 'Public'), process.env.USERPROFILE, process.env.LOCALAPPDATA, sys];
    const candidates = [process.env.MOVE_WS_CROSS_DEST, ...(WIN ? winCandidates : ['/dev/shm', '/mnt'])].filter(Boolean);
    for (const c of candidates) {
        try {
            const dir = join(c, `genie-move-row-${randomBytes(4).toString('hex')}`);
            mkdirSync(dir);
            if (statSync(dir).dev !== homeDev) return dir;
            rmSync(dir, { recursive: true, force: true });
        } catch { /* not writable, or not there */ }
    }
    return null;
}

function keepLogs(h, events) {
    const dir = join(OUT, `logs-${OS}`);
    mkdirSync(dir, { recursive: true });
    for (const [from, to] of [[h.lifecycle, 'lifecycle.log'], [h.hostLog, 'genie-host.log'], [join(h.root, 'electron-move.log'), 'electron.log'], [events, 'stub-events.log'], [join(h.genie, 'runtime', 'workspaces.json'), 'workspaces.json']]) {
        try { if (existsSync(from)) copyFileSync(from, join(dir, to)); } catch { /* a held file */ }
    }
}

async function run() {
    step('0', 'a home, a workspace with a git repo, ignored and large files and a link outside it, a stub Claude agent, a second disk');
    const h = makeHome('move-ws');
    const stub = stubClaude(h.root);
    h.env = { ...h.env, GENIE2_CLAUDE_BINARY: stub.file, GENIE_MOVE_FILE_DELAY_MS: String(FILE_DELAY_MS) };
    const fixture = fillWorkspace(h);
    const now = new Date().toISOString();
    writeFileSync(join(h.genie, 'runtime', 'agents.json'), JSON.stringify([{ id: AGENT, workspaceId: 'crash', provider: 'claude', name: 'atlas', instructions: null, threadId: null, createdAt: now, lastUsedAt: null, mode: 'manual', accessScope: 'none' }], null, 2));
    const source = h.ws;
    const sameDiskDest = join(h.root, 'moved-to');
    mkdirSync(sameDiskDest, { recursive: true });
    const targetA = join(sameDiskDest, 'ws');
    const cross = secondDisk(h.root);
    const targetC = cross ? join(cross, 'ws') : null;
    if (cross) cleanups.push(async () => {
        // The link first, by itself, so nothing that removes the folder can reach what it names.
        for (const at of [join(cross, 'ws', 'node_modules', 'shared')]) { try { if (lstatSync(at).isSymbolicLink()) { try { unlinkSync(at); } catch { rmSync(at, { force: true }); } } } catch { /* not there */ } }
        try { rmSync(cross, { recursive: true, force: true }); } catch { /* bounded */ }
    });
    const events = () => lines(readOr(stub.events));
    const lifecycle = () => lines(readOr(h.lifecycle));
    /** Ends the agent's held turn (once); also on the way out, so a failed run never leaves it to its bound. */
    const releaseTurn = (why) => { if (existsSync(stub.release)) return; writeFileSync(stub.release, why); console.log(`  the held turn released: ${why}`); };
    const registryPath = () => JSON.parse(readOr(join(h.genie, 'runtime', 'workspaces.json')) || '[]').find((w) => w.id === 'crash')?.path ?? null;

    const app = launch(h, { port: PORT, inspect: INSPECT, label: 'move' });
    cleanups.push(async () => { try { releaseTurn('the run ended'); } catch { /* bounded */ } keepLogs(h, stub.events); const pid = hostPid(h); if (app.child?.pid) killHard(app.child.pid); if (pid) killHard(pid); await sleep(1500); });
    const { cdp } = await attach({ port: PORT, inspect: INSPECT, label: 'move' });
    await closeWhatsNew((expression) => cdp.evaluate(expression));

    step('1', 'the agent started and given a turn the stub holds open until the row releases it');
    await call(cdp, (id) => { window.genieTest.agents.restart(id, 'graceful'); return true; }, AGENT);
    const started = await until(async () => { const d = await detail(cdp); return d.running && d.starting === false ? d : null; }, 90_000);
    const asked = await prompt(cdp, `Remember the word lantern, then keep working. ${HOLD_MARKER}`);
    // The AGENT's turn, by its folder's key: Genie's usage probe runs the same CLI in a folder of its own, and its turn can come
    // first (run 1220-144636-b146a5 read the probe's and looked for the agent's conversation before it was written). The hold is
    // the agent's prompt's, never "the stub's first turn": on main at 173d68b0 the probe's turn came 4 ms first and took that.
    const holdingLine = () => events().find((l) => / turn \d+ holding key=/.test(l) && l.includes(`key=${keyOf(source)} `)) ?? null;
    const turning = await until(holdingLine, 60_000);
    const startLine = events().find((l) => / session start /.test(l) && l.includes(`cwd=${source}`)) ?? '';
    const config = / config=(.+?) args=/.exec(startLine)?.[1] ?? null;
    const oldConversation = config ? join(config, 'projects', keyOf(source), `${SESSION}.jsonl`) : null;
    if (!check(Boolean(started) && Boolean(turning) && oldConversation !== null && existsSync(oldConversation), 'M0. CONTROL: the agent runs, mid-turn, and its conversation is on disk under the old folder’s key', `${oldConversation ?? 'no config dir read'}; prompt ${asked}`)) {
        console.log(`  agent: ${await whyOf(cdp, AGENT)}`);
        console.log(`  stub: ${events().join(' | ').slice(0, 1500)}`);
    }
    // Its folder trust, as Claude Code keeps it, in the file the stub reads (it names it on every start): accepted for the old
    // folder. Without it carried, the agent's first start in the new folder would log `trust asked`.
    const trustFile = / trust (?:accepted|asked) key=\S+ file=(.+?) cwd=/.exec(events().find((l) => / trust (accepted|asked) /.test(l) && l.includes(`cwd=${source}`)) ?? '')?.[1] ?? null;
    if (trustFile) {
        let current = {};
        try { current = JSON.parse(readFileSync(trustFile, 'utf8')); } catch { /* none yet */ }
        writeFileSync(trustFile, JSON.stringify({ ...current, projects: { ...(current.projects ?? {}), [claudeKey(source)]: { hasTrustDialogAccepted: true, allowedTools: [] } } }, null, 2));
    }
    check(trustFile !== null, 'M0b. the folder trust is seeded for the old folder (hasTrustDialogAccepted), in the file Claude reads', String(trustFile));

    step('1b', 'two terminals, the second in src/, both in a designed tab');
    const t1 = await openTerminal(cdp).catch((e) => ({ error: String(e) }));
    const t2 = await openTerminal(cdp).catch((e) => ({ error: String(e) }));
    await sleep(1500);
    if (t2?.id) await writeTerminal(cdp, t2.id, 'cd src\r');
    await sleep(1000);
    const tabsRaw = JSON.stringify({ tabs: [{ id: TAB, name: 'Shells', layout: 'columns-2', cells: [{ kind: 'terminal', ref: t1?.id ?? null }, { kind: 'terminal', ref: t2?.id ?? null }] }] });
    const tabsSet = await setSetting(cdp, 'workspace_tabs', tabsRaw).catch(() => false);
    // CONTROL for M6's gauge: each terminal can be read to show its folder (the source, and source/src).
    for (const t of [t1, t2]) if (t?.id) await writeTerminal(cdp, t.id, whereCommand(t.shell));
    const shown1 = t1?.id ? await until(async () => (shows(await scrollbackOf(cdp, t1.id), source) ? true : null), 20_000) : null;
    const shown2 = t2?.id ? await until(async () => (shows(await scrollbackOf(cdp, t2.id), join(source, 'src')) ? true : null), 20_000) : null;
    check(Boolean(t1?.id && t2?.id) && tabsSet === true && shown1 === true && shown2 === true, 'M0c. CONTROL: two terminals open, in a designed tab, each showing its folder (the source and source/src)',
        `t1 ${JSON.stringify(t1)} shows ${shown1 === true}; t2 ${JSON.stringify(t2)} shows ${shown2 === true}; tab ${tabsSet}`);

    // ------------------------------------------------------------------------------------------------ A. the same disk
    step('2', 'A. Settings → Workspace → Move workspace: a folder on the same disk');
    const openDialog = async (destination) => {
        await call(cdp, () => { window.location.hash = '#genie://workspace/crash?view=settings'; return true; });
        const card = await until(() => click(cdp, '[data-action="ws-move-open"]'), 60_000);
        const dialog = card ? await until(() => call(cdp, () => Boolean(document.querySelector('[data-move-dialog] [data-move-destination]'))), 15_000) : null;
        if (!dialog) return null;
        await call(cdp, () => { const f = document.querySelector('[data-move-destination]'); f?.focus(); return document.activeElement === f; });
        await cdp.send('Input.insertText', { text: destination });
        await click(cdp, '[data-action="move-check"]');
        return until(async () => {
            const view = await call(cdp, () => ({
                size: document.querySelector('[data-move-size]')?.textContent?.trim() ?? null,
                free: document.querySelector('[data-move-free]')?.textContent?.trim() ?? null,
                target: document.querySelector('[data-move-target]')?.textContent?.trim() ?? null,
                method: document.querySelector('[data-move-method]')?.getAttribute('data-move-method') ?? null,
                methodText: document.querySelector('[data-move-method]')?.textContent?.trim() ?? null,
                problem: document.querySelector('[data-move-problem]')?.textContent?.trim() ?? null,
                ready: document.querySelector('[data-action="move-confirm"]')?.disabled === false,
            }));
            return view.size && view.free && view.target && view.method ? view : null;
        }, 60_000);
    };
    /** Press Move and follow the progress to its end; `onView` sees every poll (and may return 'stop'). */
    const follow = async (onView) => {
        const seen = new Set();
        const end = Date.now() + 600_000;
        while (Date.now() < end) {
            const view = await call(cdp, () => ({
                phase: document.querySelector('[data-move-progress]')?.getAttribute('data-move-phase') ?? null,
                done: Boolean(document.querySelector('[data-move-done]')),
                failed: document.querySelector('[data-move-failed]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
                cancelled: document.querySelector('[data-move-cancelled]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
                abort: Boolean(document.querySelector('[data-action="move-abort"]:not([disabled])')),
                refused: document.querySelector('[data-move-progress]') ? null : document.querySelector('[data-move-problem]')?.textContent?.trim() ?? null,
            })).catch(() => null);
            if (view?.refused) return { seen, final: { failed: `the start was refused: ${view.refused}` } };
            if (view?.phase && !seen.has(view.phase)) { seen.add(view.phase); console.log(`  phase: ${view.phase}`); }
            if (view) await onView(view, seen);
            if (view?.done || view?.failed || view?.cancelled) return { seen, final: view };
            await sleep(150);
        }
        return { seen, final: null };
    };
    const closeDialog = () => until(() => click(cdp, '[data-action="move-close"]'), 10_000);

    const previewA = await openDialog(sameDiskDest);
    check(Boolean(previewA?.ready) && /\d.*(MB|GB)/.test(previewA?.size ?? '') && sameFolder(previewA?.target ?? '', targetA) && !previewA?.problem,
        'M1a. the dialog shows the size, the free space and where it lands, and Move is ready', JSON.stringify(previewA));
    check(previewA?.method === 'rename' && /same disk/i.test(previewA?.methodText ?? ''), 'M1b. it says the destination is on the same disk: a rename, nothing copied', JSON.stringify(previewA?.methodText));
    await shoot(cdp, 'move-dialog');

    step('3', 'A. Move: the progress while the agent drains');
    // CONTROL: the agent is provably mid-turn when Move is pressed, by Genie (inTurn) and by the stub (holding, not released or
    // ended). An agent between turns drains at once and the drain cannot be photographed: that is this check failing, not M2 racing.
    const genieInTurn = await until(async () => ((await detail(cdp)).inTurn ? true : null), 15_000);
    const held = holdingLine();
    const heldPid = / pid=(\d+) /.exec(held ?? '')?.[1] ?? null;
    const heldTurn = / turn (\d+) holding /.exec(held ?? '')?.[1] ?? null;
    const heldEnded = heldPid !== null && events().some((l) => l.includes(` pid=${heldPid} `) && new RegExp(` turn ${heldTurn} (released|ended|hold bound reached)`).test(l));
    check(genieInTurn === true && held !== null && !heldEnded && !existsSync(stub.release), 'M2a. CONTROL: the agent is mid-turn at Move (Genie reads it in a turn; the stub holds it)',
        `genie inTurn ${genieInTurn === true}; stub ${held ? (heldEnded ? 'held turn already ended' : 'holding') : 'no held turn'}`);
    const reopenedBefore = lifecycle().filter((l) => / reopened as /.test(l)).length;
    await click(cdp, '[data-action="move-confirm"]');
    let drainShot = null;
    const { seen, final: finalA } = await follow(async (view) => {
        if (view.phase === 'draining' && drainShot === null) drainShot = await shoot(cdp, `move-progress-${view.phase}`);
        // The drain has been seen and photographed (or the move is past it): the agent may end its turn now.
        if (view.phase && (drainShot !== null || view.phase !== 'draining')) releaseTurn(`phase ${view.phase}${drainShot ? ', the drain photographed' : ''}`);
    });
    releaseTurn('the move ended');
    check(seen.has('draining') && drainShot !== null, 'M2. the progress was shown while the move ran (photographed)', [...seen].join(' → '));
    const doneText = await textAt(cdp, '[data-move-done]');
    if (!check(finalA?.done === true, 'M3a. the same-disk move is done', finalA?.failed ?? doneText ?? 'neither done nor failed within 10 minutes')) {
        await shoot(cdp, 'move-failed');
        return;
    }
    await shoot(cdp, 'move-done');
    check(sameFolder(registryPath() ?? '', targetA), 'M3b. the registry names the new folder', String(registryPath()));
    check(!existsSync(source) && !existsSync(join(h.root, '.trash')) && existsSync(join(targetA, 'src', 'app.txt')),
        'M3c. a rename: the old folder is gone, nothing went to a trash, every file is in the new one', `source ${existsSync(source)}; trash ${existsSync(join(h.root, '.trash'))}`);
    check(lifecycle().some((l) => /workspace move crash: renamed /.test(l)) && lifecycle().some((l) => /workspace move crash: done \(renamed\)/.test(l)),
        'M3d. the lifecycle log says it was renamed, not copied', lifecycle().filter((l) => /workspace move crash/.test(l)).slice(-6).join(' | '));

    step('4', 'A. the agent in the new folder, on its conversation, with no trust question');
    const keyA = keyOf(targetA);
    const resumedA = await until(() => events().find((l) => /resume (found|missing) /.test(l) && l.includes(`key=${keyA}`)) ?? null, 120_000);
    check(Boolean(resumedA) && /resume found /.test(String(resumedA)) && String(resumedA).includes(`cwd=${targetA}`), 'M4a. the agent started again in the new folder and resumed its conversation there', String(resumedA ?? events().slice(-6).join(' | ')).slice(0, 500));
    check(!events().some((l) => /resume missing /.test(l)), 'M4b. no start ever failed to find its conversation', events().filter((l) => /resume /.test(l)).join(' | ').slice(0, 500));
    const runningAgain = await until(async () => (await detail(cdp)).running, 90_000);
    const turnsBefore = events().filter((l) => / turn \d+ key=/.test(l)).length;
    await prompt(cdp, 'What was the word?');
    const answered = await until(() => events().filter((l) => / turn \d+ key=/.test(l)).slice(turnsBefore).find((l) => l.includes(`key=${keyA}`)) ?? null, 90_000);
    check(Boolean(runningAgain) && Boolean(answered), 'M4c. it runs, and answers the next turn under the new folder’s key', String(answered ?? await whyOf(cdp, AGENT)).slice(0, 300));
    const newConversation = join(config ?? '', 'projects', keyA, `${SESSION}.jsonl`);
    check(existsSync(newConversation) && readOr(newConversation).includes('lantern'), 'M4d. the conversation under the new key holds what was said before the move', newConversation);
    const trustA = events().filter((l) => / trust (accepted|asked) /.test(l) && l.includes(`key=${keyA} `));
    check(trustA.length > 0 && trustA.every((l) => / trust accepted /.test(l)), 'M4e. no trust question in the new folder: its folder trust was carried', trustA.join(' | ').slice(0, 400) || 'no start in the new folder');

    step('5', 'A. the files: the link outside untouched, the ignored and large files across');
    const filesOk = (at, label) => {
        const sentinel = join(fixture.outside, 'sentinel.txt');
        check(existsSync(sentinel) && sha(sentinel) === fixture.sentinel && readdirSync(fixture.outside).length === 1, `${label}a. the link’s target outside the workspace is untouched`, readdirSync(fixture.outside).join(', '));
        const movedLink = join(at, 'node_modules', 'shared');
        let linkInfo = 'missing';
        let linkOk = false;
        try {
            const isLink = lstatSync(movedLink).isSymbolicLink();
            const points = realpathSync(movedLink);
            linkInfo = `${isLink ? 'link' : 'not a link'} -> ${readlinkSync(movedLink)} (${points})`;
            linkOk = isLink && sameFolder(points, realpathSync(fixture.outside));
        } catch (error) { linkInfo = String(error); }
        check(linkOk, `${label}b. the moved link still points at the folder outside, and is a link (not a copy of it)`, linkInfo);
        const env = join(at, '.env');
        const bigOk = Object.entries(fixture.digests).every(([rel, digest]) => { const f = join(at, ...rel.split('/')); return existsSync(f) && statSync(f).size === BIG_BYTES && sha(f) === digest; });
        check(existsSync(env) && readOr(env).includes('SECRET_FOR_THE_ROW') && bigOk && existsSync(join(at, '.git')), `${label}c. the ignored .env, the git repo and every large file are there, byte for byte`, `env ${existsSync(env)}; big ${bigOk}`);
    };
    filesOk(targetA, 'M5');

    step('6', 'A. the terminals reopened in the carried folders, in the same tab cells');
    /** The terminals this move reopened, by the lifecycle log: old id, new id, where, and where it was. */
    const reopenedSince = (from) => lifecycle().filter((l) => / reopened as /.test(l)).slice(from).map((l) => {
        const m = /terminal (\S+) reopened as (\S+) in (.+) \(it was in (.+)\)$/.exec(l);
        return m ? { from: m[1], to: m[2], cwd: m[3], was: m[4] } : { line: l };
    });
    const checkTerminals = async (label, since, expect, shotName) => {
        const reopened = await until(() => { const r = reopenedSince(since); return r.length >= expect.length ? r : null; }, 60_000) ?? reopenedSince(since);
        const listed = await terminalsOf(cdp).catch(() => []);
        const ok = expect.every((e) => reopened.some((r) => sameFolder(r.cwd ?? '', e)));
        check(ok && listed.length === expect.length && reopened.every((r) => listed.some((t) => t.id === r.to)),
            `${label}a. each terminal reopened in its folder carried to the workspace’s place now`, `${JSON.stringify(reopened)}; listed ${JSON.stringify(listed)}`);
        // Each shows its folder, read in the reopened shell itself.
        const showing = [];
        for (const r of reopened) {
            const shell = listed.find((t) => t.id === r.to)?.shell ?? '';
            await writeTerminal(cdp, r.to, whereCommand(shell)).catch(() => false);
            showing.push(await until(async () => (shows(await scrollbackOf(cdp, r.to), r.cwd) ? true : null), 20_000) === true);
        }
        check(showing.length === expect.length && showing.every(Boolean), `${label}b. each reopened shell shows that folder`, JSON.stringify(showing));
        const tabs = await settingOf(cdp, 'workspace_tabs').catch(() => null);
        let cells = [];
        try { cells = JSON.parse(String(tabs)).tabs.find((t) => t.id === TAB)?.cells ?? []; } catch { /* unread */ }
        const map = new Map(reopened.map((r) => [r.from, r.to]));
        check(cells.length === 2 && cells.every((c) => c?.kind === 'terminal' && listed.some((t) => t.id === c.ref)) && [...map.values()].every((id) => cells.some((c) => c.ref === id)),
            `${label}c. the designed tab shows the reopened terminals in the same cells`, JSON.stringify(cells));
        if (shotName) {
            await call(cdp, (tab) => { window.location.hash = `#genie://workspace/crash?view=tab:${tab}`; return true; }, TAB);
            await sleep(2500);
            await shoot(cdp, shotName);
        }
        return reopened;
    };
    await closeDialog();
    const termsA = await checkTerminals('M6', reopenedBefore, [targetA, join(targetA, 'src')], 'terminals-reopened');
    await call(cdp, () => { window.location.hash = '#genie://workspace/crash?view=terminals'; return true; });
    await sleep(2000);
    await shoot(cdp, 'terminals-view-reopened');

    // ------------------------------------------------------------------------------------------------ B. another disk, cancelled
    step('7', 'B. another disk: Cancel move while it copies');
    if (!check(cross !== null, 'M7a. CONTROL: a second disk was found (another device than the run’s home), for the copy cases', String(cross))) return;
    const previewB = await openDialog(cross);
    check(Boolean(previewB?.ready) && previewB?.method === 'copy' && /another disk/i.test(previewB?.methodText ?? '') && sameFolder(previewB?.target ?? '', targetC),
        'M7b. the dialog says the destination is another disk: copied, checked, then the old folder trashed', JSON.stringify(previewB));
    const reopenedBeforeB = lifecycle().filter((l) => / reopened as /.test(l)).length;
    const cancelledBefore = lifecycle().filter((l) => /workspace move crash: cancelled/.test(l)).length;
    await click(cdp, '[data-action="move-confirm"]');
    let abortShot = null;
    let pressed = false;
    let copiedAtCancel = null;
    const b = await follow(async (view) => {
        if (!pressed && view.phase === 'copying' && view.abort) {
            abortShot = await shoot(cdp, 'move-cancel-button');
            copiedAtCancel = await textAt(cdp, '[data-move-step="copying"]');
            pressed = await click(cdp, '[data-action="move-abort"]');
            console.log(`  Cancel move pressed: ${pressed}`);
        }
    });
    check(pressed && abortShot !== null, 'M7c. Cancel move was offered while the files copied, and pressed (photographed)', `${[...b.seen].join(' → ')}; at ${copiedAtCancel}`);
    if (!check(Boolean(b.final?.cancelled) && /Nothing was moved/.test(b.final?.cancelled ?? ''), 'M7d. the move ended cancelled, and says nothing was moved', JSON.stringify(b.final))) {
        await shoot(cdp, 'move-cancel-failed');
        return;
    }
    await shoot(cdp, 'move-cancelled');
    check(sameFolder(registryPath() ?? '', targetA) && existsSync(join(targetA, 'src', 'app.txt')), 'M7e. the workspace stays where it was', String(registryPath()));
    check(!existsSync(targetC), 'M7f. the partial copy on the other disk is gone', `${targetC} ${existsSync(targetC) ? readdirSync(targetC).slice(0, 5).join(', ') : 'absent'}`);
    check(lifecycle().filter((l) => /workspace move crash: cancelled/.test(l)).length === cancelledBefore + 1, 'M7g. the lifecycle log says it was cancelled', lifecycle().filter((l) => /workspace move crash/.test(l)).slice(-4).join(' | '));
    filesOk(targetA, 'M7h');
    const backAfterCancel = await until(async () => (await detail(cdp)).running, 90_000);
    check(Boolean(backAfterCancel), 'M7i. its agent runs again', await whyOf(cdp, AGENT));
    await closeDialog();
    await checkTerminals('M7j', reopenedBeforeB, termsA.map((t) => t.cwd), null);

    // ------------------------------------------------------------------------------------------------ C. another disk, copied
    step('8', 'C. another disk: the copy runs to its end');
    const previewC = await openDialog(cross);
    check(Boolean(previewC?.ready) && previewC?.method === 'copy', 'M8a. Move is ready again, to the other disk', JSON.stringify(previewC));
    const reopenedBeforeC = lifecycle().filter((l) => / reopened as /.test(l)).length;
    await click(cdp, '[data-action="move-confirm"]');
    const c = await follow(async () => {});
    if (!check(c.final?.done === true && c.seen.has('copying'), 'M8b. the move to the other disk is done, by a copy', `${[...c.seen].join(' → ')}; ${JSON.stringify(c.final)}`)) {
        await shoot(cdp, 'move-copy-failed');
        return;
    }
    await shoot(cdp, 'move-done-copy');
    check(sameFolder(registryPath() ?? '', targetC), 'M8c. the registry names the folder on the other disk', String(registryPath()));
    const trash = join(sameDiskDest, '.trash');
    const entry = existsSync(trash) ? readdirSync(trash).find((n) => n.startsWith('genie-')) : undefined;
    const trashRecord = entry ? JSON.parse(readOr(join(trash, entry, 'genie-trash.json')) || 'null') : null;
    check(!existsSync(targetA) && entry !== undefined && existsSync(join(trash, entry, 'item', 'src', 'app.txt')) && trashRecord?.origin?.kind === 'moved-workspace' && sameFolder(trashRecord.origin.to ?? '', targetC),
        'M8d. the old folder is in a trash entry beside it, with its record', `${entry ?? 'no entry'}: ${JSON.stringify(trashRecord)}`);
    filesOk(targetC, 'M8e');
    const keyC = keyOf(targetC);
    const resumedC = await until(() => events().find((l) => /resume (found|missing) /.test(l) && l.includes(`key=${keyC}`)) ?? null, 120_000);
    check(Boolean(resumedC) && /resume found /.test(String(resumedC)), 'M8f. the agent resumed its conversation on the other disk', String(resumedC ?? events().slice(-6).join(' | ')).slice(0, 400));
    const trustC = events().filter((l) => / trust (accepted|asked) /.test(l) && l.includes(`key=${keyC} `));
    check(trustC.length > 0 && trustC.every((l) => / trust accepted /.test(l)), 'M8g. no trust question there either', trustC.join(' | ').slice(0, 400) || 'no start there');
    await closeDialog();
    await checkTerminals('M8h', reopenedBeforeC, [targetC, join(targetC, 'src')], 'terminals-reopened-copy');
    await cdp.closed(2_000);
}

let code = 0;
try {
    await run();
} catch (error) {
    check(false, 'the run did not finish', error instanceof Error ? error.stack ?? error.message : String(error));
} finally {
    for (const fn of cleanups.reverse()) { try { await fn(); } catch { /* bounded */ } }
    code = failures.length > 0 ? 1 : 0;
    console.log(code === 0 ? '\nmove-workspace OK' : `\nmove-workspace FAILED — ${failures.length} check(s):\n  - ${failures.join('\n  - ')}`);
}
process.exit(code);
