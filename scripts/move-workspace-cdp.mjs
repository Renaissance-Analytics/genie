#!/usr/bin/env node
/**
 * MOVE WORKSPACE IN THE REAL APP (Tynn #1133), on a test VM only (GENIE_TEST_MACHINE=1, which both gates set), never a desktop:
 *   node scripts/move-workspace-cdp.mjs                 (linux.sh / windows.ps1 row `move-workspace`)
 *
 * The built Genie on a home of this run's own, with one workspace holding a git repo, an ignored .env, a sandbox of large
 * files and a link (a junction on Windows) to a folder OUTSIDE the workspace, and one Claude agent on a stub Claude Code that
 * keeps its conversations by folder exactly as the real one does (scripts/stub-claude-move-1133.mjs: `--resume` finds a
 * conversation only under the key of the folder it starts in, and refuses otherwise).
 *
 *   M0  CONTROL: the agent runs, mid-turn, and its conversation is on disk under the OLD folder's key. Its prompt carries the
 *       stub's HOLD_MARKER, so the stub holds that turn open until this row writes the release (after M2's drain photograph).
 *   M1  Settings → Workspace → Move workspace: the dialog shows the workspace's size, the destination's free space and where
 *       it lands (photographed).
 *   M2a CONTROL, just before Move: the agent is mid-turn, by Genie's own reading and by the stub's (its turn holding, not
 *       released, not ended). Without it the drain is instant and M2 cannot be proven: this fails loudly, not as a race.
 *   M2  Move: the progress is shown while the agent drains (photographed), and while the files copy when a poll catches it.
 *       Then the row releases the held turn and the drain ends at the turn's natural end.
 *   M3  done (photographed): the registry names the new folder; the old one is in a trash entry beside it, with its record.
 *   M4  the agent started again IN THE NEW FOLDER and RESUMED ITS CONVERSATION: the stub's `resume found` under the new key
 *       (a missing conversation would have been `resume missing` and an exit), and it answers the next turn there.
 *   M5  the link's target outside the workspace is untouched (its file, byte for byte), and the moved link still points at it;
 *       the ignored .env and every large file came across.
 *
 * Screenshots: ci-out/move-workspace-1133/*-<os>.png. Exit 0 every check passed; 1 a check failed; 2 not a test machine.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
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
/** The stub holds a turn whose prompt carries this until the row writes RELEASE beside it (scripts/stub-claude-move-1133.mjs). */
const HOLD_MARKER = '[row: hold this turn until released]';
const RELEASE = 'release-held-turn';
const cleanups = [];

const lines = (text) => text.split(/\r?\n/).filter(Boolean);
const keyOf = (folder) => folder.replace(/[^A-Za-z0-9]/g, '-');
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const sameFolder = (a, b) => (WIN ? a.toLowerCase() === b.toLowerCase() : a === b);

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

function keepLogs(h, events) {
    const dir = join(OUT, `logs-${OS}`);
    mkdirSync(dir, { recursive: true });
    for (const [from, to] of [[h.lifecycle, 'lifecycle.log'], [h.hostLog, 'genie-host.log'], [join(h.root, 'electron-move.log'), 'electron.log'], [events, 'stub-events.log'], [join(h.genie, 'runtime', 'workspaces.json'), 'workspaces.json']]) {
        try { if (existsSync(from)) copyFileSync(from, join(dir, to)); } catch { /* a held file */ }
    }
}

async function run() {
    step('0', 'a home, a workspace with a git repo, ignored and large files and a link outside it, and a stub Claude agent');
    const h = makeHome('move-ws');
    const stub = stubClaude(h.root);
    h.env = { ...h.env, GENIE2_CLAUDE_BINARY: stub.file };
    const fixture = fillWorkspace(h);
    const now = new Date().toISOString();
    writeFileSync(join(h.genie, 'runtime', 'agents.json'), JSON.stringify([{ id: AGENT, workspaceId: 'crash', provider: 'claude', name: 'atlas', instructions: null, threadId: null, createdAt: now, lastUsedAt: null, mode: 'manual', accessScope: 'none' }], null, 2));
    const source = h.ws;
    const destination = join(h.root, 'moved-to');
    mkdirSync(destination, { recursive: true });
    const target = join(destination, 'ws');
    const events = () => lines(readOr(stub.events));
    /** Ends the agent's held turn (once); also on the way out, so a failed run never leaves it to its bound. */
    const releaseTurn = (why) => { if (existsSync(stub.release)) return; writeFileSync(stub.release, why); console.log(`  the held turn released: ${why}`); };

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
    const config = / config=(.+?) args=/.exec(events().find((l) => / session start /.test(l) && l.includes(`cwd=${source}`)) ?? '')?.[1] ?? null;
    const oldConversation = config ? join(config, 'projects', keyOf(source), `${SESSION}.jsonl`) : null;
    if (!check(Boolean(started) && Boolean(turning) && oldConversation !== null && existsSync(oldConversation), 'M0. CONTROL: the agent runs, mid-turn, and its conversation is on disk under the old folder’s key', `${oldConversation ?? 'no config dir read'}; prompt ${asked}`)) {
        console.log(`  agent: ${await whyOf(cdp, AGENT)}`);
        console.log(`  stub: ${events().join(' | ').slice(0, 1500)}`);
    }

    step('2', 'Settings → Workspace → Move workspace: the destination checked');
    await cdp.evaluate(`window.location.hash = '#genie://workspace/crash?view=settings'; true`);
    const card = await until(() => click(cdp, '[data-action="ws-move-open"]'), 60_000);
    const dialog = card ? await until(() => call(cdp, () => Boolean(document.querySelector('[data-move-dialog]'))), 15_000) : null;
    if (!check(Boolean(dialog), 'M1a. the Move workspace card opens its dialog', card ? 'opened' : 'no [data-action="ws-move-open"] on the settings page')) return;
    await call(cdp, () => { const f = document.querySelector('[data-move-destination]'); f?.focus(); return document.activeElement === f; });
    await cdp.send('Input.insertText', { text: destination });
    await click(cdp, '[data-action="move-check"]');
    const preview = await until(async () => {
        const view = await call(cdp, () => ({
            size: document.querySelector('[data-move-size]')?.textContent?.trim() ?? null,
            free: document.querySelector('[data-move-free]')?.textContent?.trim() ?? null,
            target: document.querySelector('[data-move-target]')?.textContent?.trim() ?? null,
            problem: document.querySelector('[data-move-problem]')?.textContent?.trim() ?? null,
            ready: document.querySelector('[data-action="move-confirm"]')?.disabled === false,
        }));
        return view.size && view.free && view.target ? view : null;
    }, 60_000);
    check(Boolean(preview?.ready) && /\d.*(MB|GB)/.test(preview?.size ?? '') && /\d.*(MB|GB|TB)/.test(preview?.free ?? '') && sameFolder(preview?.target ?? '', target) && !preview?.problem,
        'M1b. the dialog shows the size, the free space and where it lands, and Move is ready', JSON.stringify(preview));
    await shoot(cdp, 'move-dialog');

    step('3', 'Move: the progress while the agent drains and the files copy');
    // CONTROL: the agent is provably mid-turn when Move is pressed, by Genie (inTurn) and by the stub (holding, not released or
    // ended). An agent between turns drains at once and the drain cannot be photographed: that is this check failing, not M2 racing.
    const genieInTurn = await until(async () => ((await detail(cdp)).inTurn ? true : null), 15_000);
    const held = holdingLine();
    const heldPid = / pid=(\d+) /.exec(held ?? '')?.[1] ?? null;
    const heldTurn = / turn (\d+) holding /.exec(held ?? '')?.[1] ?? null;
    const heldEnded = heldPid !== null && events().some((l) => l.includes(` pid=${heldPid} `) && new RegExp(` turn ${heldTurn} (released|ended|hold bound reached)`).test(l));
    check(genieInTurn === true && held !== null && !heldEnded && !existsSync(stub.release), 'M2a. CONTROL: the agent is mid-turn at Move (Genie reads it in a turn; the stub holds it)',
        `genie inTurn ${genieInTurn === true}; stub ${held ? (heldEnded ? 'held turn already ended' : 'holding') : 'no held turn'}`);
    await click(cdp, '[data-action="move-confirm"]');
    const seen = new Set();
    let drainShot = null;
    const end = Date.now() + 600_000;
    let final = null;
    while (Date.now() < end) {
        const view = await call(cdp, () => ({
            phase: document.querySelector('[data-move-progress]')?.getAttribute('data-move-phase') ?? null,
            done: Boolean(document.querySelector('[data-move-done]')),
            failed: document.querySelector('[data-move-failed]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
            refused: document.querySelector('[data-move-progress]') ? null : document.querySelector('[data-move-problem]')?.textContent?.trim() ?? null,
        })).catch(() => null);
        if (view?.refused) { final = { failed: `the start was refused: ${view.refused}` }; break; }
        if (view?.phase && !seen.has(view.phase)) {
            seen.add(view.phase);
            console.log(`  phase: ${view.phase}`);
            if (view.phase === 'draining' || view.phase === 'copying') {
                const shot = await shoot(cdp, `move-progress-${view.phase}`);
                if (view.phase === 'draining') drainShot = shot;
            }
        }
        // The drain has been seen and photographed (or the move is past it): the agent may end its turn now.
        if (view?.phase && (drainShot !== null || view.phase !== 'draining')) releaseTurn(`phase ${view.phase}${drainShot ? ', the drain photographed' : ''}`);
        if (view?.done || view?.failed) { final = view; break; }
        await sleep(150);
    }
    releaseTurn('the move ended');
    // The copy of this fixture takes half a second on the Windows VM's disk (run 1220-141555-596969), less than a poll can be
    // sure to catch; the drain waits for the agent's held turn (M2a), so the progress is always caught there. Copying is
    // photographed when seen.
    check(seen.has('draining') && drainShot !== null, 'M2. the progress was shown while the move ran (photographed)', [...seen].join(' → '));
    const doneText = await textAt(cdp, '[data-move-done]');
    if (!check(final?.done === true, 'M3a. the move is done', final?.failed ?? doneText ?? 'neither done nor failed within 10 minutes')) {
        await shoot(cdp, 'move-failed');
        return;
    }
    await shoot(cdp, 'move-done');

    const registry = JSON.parse(readOr(join(h.genie, 'runtime', 'workspaces.json')) || '[]');
    const record = registry.find((w) => w.id === 'crash');
    check(record && sameFolder(record.path, target), 'M3b. the registry names the new folder', JSON.stringify(record));
    const trash = join(h.root, '.trash');
    const entry = existsSync(trash) ? readdirSync(trash).find((n) => n.startsWith('genie-')) : undefined;
    const trashRecord = entry ? JSON.parse(readOr(join(trash, entry, 'genie-trash.json')) || 'null') : null;
    check(!existsSync(source) && entry !== undefined && existsSync(join(trash, entry, 'item', 'src', 'app.txt')) && trashRecord?.origin?.kind === 'moved-workspace' && sameFolder(trashRecord.origin.to ?? '', target),
        'M3c. the old folder is in a trash entry beside it, with its record', `${entry ?? 'no entry'}: ${JSON.stringify(trashRecord)}`);
    check(/workspace move crash: done/.test(readOr(h.lifecycle)), 'M3d. the lifecycle log says the move was done', lines(readOr(h.lifecycle)).filter((l) => /workspace move crash/.test(l)).slice(-6).join(' | '));

    step('4', 'the agent in the new folder, on its conversation');
    const newKey = keyOf(target);
    const resumed = await until(() => events().find((l) => /resume (found|missing) /.test(l) && l.includes(`key=${newKey}`)) ?? null, 120_000);
    check(Boolean(resumed) && /resume found /.test(String(resumed)) && String(resumed).includes(`cwd=${target}`), 'M4a. the agent started again in the new folder and resumed its conversation there', String(resumed ?? events().slice(-6).join(' | ')).slice(0, 500));
    check(!events().some((l) => /resume missing /.test(l)), 'M4b. no start ever failed to find its conversation', events().filter((l) => /resume /.test(l)).join(' | ').slice(0, 500));
    const runningAgain = await until(async () => (await detail(cdp)).running, 90_000);
    const turnsBefore = events().filter((l) => / turn \d+ key=/.test(l)).length;
    await prompt(cdp, 'What was the word?');
    const answered = await until(() => events().filter((l) => / turn \d+ key=/.test(l)).slice(turnsBefore).find((l) => l.includes(`key=${newKey}`)) ?? null, 90_000);
    check(Boolean(runningAgain) && Boolean(answered), 'M4c. it runs, and answers the next turn under the new folder’s key', String(answered ?? await whyOf(cdp, AGENT)).slice(0, 300));
    const newConversation = join(config ?? '', 'projects', newKey, `${SESSION}.jsonl`);
    check(existsSync(newConversation) && readOr(newConversation).includes('lantern'), 'M4d. the conversation under the new key holds what was said before the move', newConversation);

    step('5', 'the files: the link outside untouched, the ignored and large files across');
    const sentinel = join(fixture.outside, 'sentinel.txt');
    check(existsSync(sentinel) && sha(sentinel) === fixture.sentinel && readdirSync(fixture.outside).length === 1, 'M5a. the link’s target outside the workspace is untouched', readdirSync(fixture.outside).join(', '));
    const movedLink = join(target, 'node_modules', 'shared');
    let linkInfo = 'missing';
    let linkOk = false;
    try {
        const isLink = lstatSync(movedLink).isSymbolicLink();
        const points = realpathSync(movedLink);
        linkInfo = `${isLink ? 'link' : 'not a link'} -> ${readlinkSync(movedLink)} (${points})`;
        linkOk = isLink && sameFolder(points, realpathSync(fixture.outside));
    } catch (error) { linkInfo = String(error); }
    check(linkOk, 'M5b. the moved link still points at the folder outside, and is a link (not a copy of it)', linkInfo);
    const env = join(target, '.env');
    const bigOk = Object.entries(fixture.digests).every(([rel, digest]) => { const f = join(target, ...rel.split('/')); return existsSync(f) && statSync(f).size === BIG_BYTES && sha(f) === digest; });
    check(existsSync(env) && readOr(env).includes('SECRET_FOR_THE_ROW') && bigOk && existsSync(join(target, '.git')), 'M5c. the ignored .env, the git repo and every large file came across, byte for byte', `env ${existsSync(env)}; big ${bigOk}`);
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
