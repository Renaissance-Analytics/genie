#!/usr/bin/env node
/**
 * A WORKSPACE MOVE THAT IS CUT OFF, IN THE REAL APP (Tynn #1778), on a test machine only (GENIE_TEST_MACHINE=1):
 *   node scripts/move-cut-cdp.mjs                 (linux.sh / windows.ps1 row `move-cut`)
 *
 * genie-host and the window are ended for real in the middle of a move, at a moment read from the disk, and Genie is started
 * again on the same home. Each case has a home of its own, one workspace with files, a git repository and two agents that run
 * (Claude Code and Codex, both stubs), and is judged by what is there after the restart: which folder Genie names, whether the
 * workspace is awake, whether its agents run in that folder, every file of it, what is left of the other folder, and the notice.
 *
 *  copying    in the middle of the copy: it runs where it was, and the half copy is named; "Remove" puts it in the trash.
 *  checked    every file copied and checked, Genie still names the old folder: it is finished.
 *  edited     the same, and a file of the original is changed before the restart: no switch, and the notice names the file.
 *  switched   Genie names the new folder, the old one is not in the trash yet: it is finished.
 *  renamed    the same disk, renamed, Genie still names the old folder: it is finished.
 *  safe-mode  as `checked`, and Genie starts in safe mode: nothing is done until "Go on with it" is pressed.
 *  quit       "Shut down everything" in the middle of the copy: it waits, and "Cancel the move" on that screen ends it.
 *
 * A sudden end starts Genie in safe mode. The other cases are about a start that is not in it (an update that was not waited
 * for, a cloud machine), so they leave the mark of a clean end themselves.
 * Screenshots: ci-out/move-cut/<case>-*-<os>.png. Exit 0 every check passed; 1 a check failed; 2 not a test machine.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { alive, attach, check, cleanQuit, failures, gone, hostPid, killHard, launch, makeHome, readOr, sleep, step, until, whyOf, WIN } from './crash-cdp-lib.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' && process.env.CI !== 'true') { console.error('move-cut-cdp launches Genie and ends it for real: a test machine only (GENIE_TEST_MACHINE=1)'); process.exit(2); }
process.env.GENIE_PAGE_PROBE ??= '1';
const OUT = resolve('ci-out', 'move-cut'), OS = WIN ? 'windows' : 'linux';
mkdirSync(OUT, { recursive: true });
let port = Number(process.env.MOVE_CUT_CDP_PORT ?? 9640);
const ATLAS = `agent_${'a1b2c3d4'.repeat(4)}`, CEDAR = `agent_${'c3d4e5f6'.repeat(4)}`;
const CUT = 'genie:workspace-move:crash', ENDED = 'genie:workspace-moved:crash';

async function call(cdp, fn, ...args) {
    const frame = await callFunction((method, params) => cdp.send(method, params, 60_000), fn, args);
    if (frame?.error) throw new Error(JSON.stringify(frame.error));
    if (frame?.result?.exceptionDetails) throw new Error(frame.result.exceptionDetails.exception?.description ?? 'page exception');
    return frame?.result?.result?.value;
}
async function shoot(cdp, name) {
    try {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await sleep(400);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        if (shot.result?.data) writeFileSync(join(OUT, `${name}-${OS}.png`), Buffer.from(shot.result.data, 'base64'));
    } catch (error) { console.log(`  screenshot ${name}: none (${error instanceof Error ? error.message : String(error)})`); }
}
/** What Genie itself writes into a workspace that is awake, by name: its rules and its skills (agent-gitignore.ts). */
const GENIES = [/^[.]agents[/]_genie[/](shared|genie-claude|genie-codex)[.]md$/, /^[.](agents|claude)[/]skills[/]genie(-[a-z-]+)?[/]SKILL[.]md$/];
/**
 * The files Genie makes when it wakes a workspace that has none of them: the agents' config and its .gitignore (agent-gitignore.ts) and the three that lead an agent
 * to its rules (agent-routers.ts). They are left out only where the person had no file of that name; one that was there is compared like every other.
 */
const MADE = ['.mcp.json', '.codex/config.toml', '.cursor/mcp.json', '.claude/settings.local.json', '.gitignore', 'AGENTS.md', 'CLAUDE.md', 'RULES.md'];
const withoutMade = (now, start) => (now === null ? null : new Map([...now].filter(([rel]) => start.has(rel) || !MADE.includes(rel))));
/** The copy it keeps of a project.json whose format it raises: the person's own is then in there. */
const RAISED = /^project[.]json[.]pre-schema-[0-9.]+[.]bak$/;
/** Every file of the person's below a folder, by name and what is in it, without git's own; `null`: the folder is not there. */
function filesOf(dir) {
    if (!existsSync(dir)) return null;
    const out = new Map();
    const walk = (at, rel) => { for (const e of readdirSync(at, { withFileTypes: true })) { if (rel === '' && e.name === '.git') continue; const next = rel === '' ? e.name : `${rel}/${e.name}`; if (e.isDirectory()) walk(join(at, e.name), next); else if (!GENIES.some((g) => g.test(next))) out.set(next, e.isFile() ? createHash('sha256').update(readFileSync(join(at, e.name))).digest('hex') : 'no file'); } };
    walk(dir, '');
    const before = [...out.keys()].find((rel) => RAISED.test(rel));
    if (before !== undefined && out.has('project.json')) { out.set('project.json', out.get(before)); out.delete(before); }
    return out;
}
/** How two lists of files differ, for the line of a check that fails. */
const differ = (a, b) => ({ files: a?.size ?? null, of: b.size, more: [...(a ?? [])].filter(([rel]) => !b.has(rel)).map(([rel]) => rel).slice(0, 20), less: [...b].filter(([rel]) => !a?.has(rel)).map(([rel]) => rel).slice(0, 20), other: [...(a ?? [])].filter(([rel, is]) => b.has(rel) && b.get(rel) !== is).map(([rel]) => rel).slice(0, 20) });
const sameFiles = (a, b) => a !== null && b !== null && a.size === b.size && [...a].every(([rel, is]) => b.get(rel) === is);
function otherDisk(root) {
    const here = statSync(root).dev, sys = `${process.env.SystemDrive ?? 'C:'}/`;
    for (const c of [process.env.MOVE_WS_CROSS_DEST, ...(WIN ? ['D:/', `${sys}Users/Public`, sys] : ['/dev/shm', '/mnt'])].filter(Boolean)) {
        try { const dir = join(c, `move-cut-${randomBytes(3).toString('hex')}`); mkdirSync(dir); if (statSync(dir).dev !== here) return dir; rmSync(dir, { recursive: true }); } catch { /* the next */ }
    }
    return null;
}
function stubClaude(root) {
    const dir = join(root, 'stub-claude'), file = join(dir, 'stub-claude-move-1133.mjs');
    mkdirSync(join(dir, 'state'), { recursive: true });
    copyFileSync(resolve('scripts', 'stub-claude-move-1133.mjs'), file);
    return { file, events: join(dir, 'state', 'events.log') };
}

const notice = (cdp, id) => call(cdp, (s) => document.querySelector(`[data-deck-item="${s}"]`)?.innerText.split(/[ \n\t]+/).join(' ') ?? null, id);
const press = (cdp, id, answer) => call(cdp, (s, o) => { const b = document.querySelector(`[data-deck-item="${s}"] [data-approval-option="${o}"]`); if (!b || b.disabled) return false; b.click(); return true; }, id, answer);
/** Its session is up: one that is still starting has `running` too, and its program may not be there yet. */
const runs = (cdp, id) => call(cdp, (a) => window.genieTest.agentDetail(a).then((d) => d?.session?.running === true && d.session.starting !== true), id).catch(() => false);
const dashboard = (cdp) => call(cdp, () => { window.location.hash = '#genie://dashboard'; return true; });

/**
 * One case. `when`: the moment to end Genie, asked as fast as it can be. `between`: what is done before the restart.
 * `after`: what must be there then.
 */
async function one(name, { big = 12, delay = 0, other = true, safe = false, when, still, between, after, quit }) {
    step(name, 'a home, a workspace with files and a repository, two agents');
    const h = makeHome(`cut-${name}`), stub = stubClaude(h.root), first = (port += 2), second = (port += 2);
    h.env = { ...h.env, GENIE2_CLAUDE_BINARY: stub.file, GENIE_MOVE_FILE_DELAY_MS: String(delay) };
    const dest = other ? otherDisk(h.root) : join(h.root, 'moved-to');
    let app = null, app2 = null;
    const is = (ok, what, detail = '') => check(ok, `${name}: ${what}`, typeof detail === 'string' ? detail : JSON.stringify(detail));
    try {
        if (!is(dest !== null, 'CONTROL: there is a second disk')) return;
        mkdirSync(dest, { recursive: true });
        for (let i = 0; i < 200; i += 1) { const d = join(h.ws, 'notes', String(i % 20)); if (i < 20) mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${i}.txt`), `note ${i}`); }
        mkdirSync(join(h.ws, 'big'), { recursive: true });
        for (let i = 0; i < big; i += 1) writeFileSync(join(h.ws, 'big', `part-${i}.bin`), randomBytes(8 * 1048576));
        // Worktrees that name the folder: each is written anew before the switch, so that there is time to end Genie before it.
        for (let i = 0; i < 1_500; i += 1) { const d = join(h.ws, '.git', 'worktrees', `w${i}`); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'gitdir'), `${join(h.ws, 'wt', String(i), '.git')}\n`); writeFileSync(join(d, 'HEAD'), 'ref: refs/heads/main\n'); writeFileSync(join(d, 'commondir'), '../..\n'); writeFileSync(join(d, 'locked'), 'kept by this row\n'); }
        const now = new Date().toISOString(), agent = (id, provider, who) => ({ id, workspaceId: 'crash', provider, name: who, instructions: null, threadId: null, createdAt: now, lastUsedAt: null, mode: 'manual', accessScope: 'none' });
        writeFileSync(join(h.genie, 'runtime', 'agents.json'), JSON.stringify([agent(ATLAS, 'claude', 'atlas'), agent(CEDAR, 'codex', 'cedar')]));
        const source = h.ws, target = join(dest, 'ws'), whole = filesOf(source), records = join(h.genie, 'runtime', 'workspace-moves.json');
        const kept = () => { try { return JSON.parse(readOr(join(h.genie, 'runtime', 'workspaces.json'))).find((w) => w.id === 'crash') ?? null; } catch { return null; } };
        const record = () => { try { return JSON.parse(readOr(records)).find((r) => r.step) ?? null; } catch { return null; } };
        const state = { h, source, target, dest, whole, kept, record, log: () => readOr(h.lifecycle), is };

        app = launch(h, { port: first, inspect: first + 1, label: name });
        const { cdp, inspector } = await attach({ port: first, inspect: first + 1, label: name });
        await closeWhatsNew((e) => cdp.evaluate(e));
        const pid = await until(() => hostPid(h), 60_000);
        for (const id of [ATLAS, CEDAR]) await call(cdp, (a) => { window.genieTest.agents.restart(a, 'graceful'); return true; }, id);
        const up = await until(async () => ((await runs(cdp, ATLAS)) && (await runs(cdp, CEDAR)) ? true : null), 90_000);
        is(up === true, 'CONTROL: both agents run before the move', up === true ? '' : `${await whyOf(cdp, ATLAS)} ${await whyOf(cdp, CEDAR)}`);
        const started = await until(() => call(cdp, (to) => window.genieTest.workspaces.move('crash', to), dest).then((r) => (r?.ok ? r : null)), 60_000);
        if (!is(started?.ok === true, 'CONTROL: the move started')) return;
        const end = Date.now() + 240_000;
        let hit = false;
        while (Date.now() < end && !hit) { for (let i = 0; i < 100 && !hit; i += 1) hit = when(state) === true; if (!hit) await sleep(0); }
        const began = Date.now();
        if (quit) { if (!is(hit, 'CONTROL: the moment came')) return; await quit({ cdp, inspector, pid, app, ...state }); } else {
            try { process.kill(pid, 'SIGKILL'); } catch { /* it has gone */ }
            killHard(app.child.pid);
            is(hit && await gone(pid, 15_000) && !alive(pid), 'CONTROL: genie-host was ended for real, at that moment', { hit });
            is(still === undefined || still(state) === true, 'CONTROL: nothing went on between that moment and the end', { record: record()?.step ?? null, names: kept()?.path ?? null });
        }
        between?.(state);
        await sleep(2_000);
        if (!safe) writeFileSync(join(h.genie, 'runtime', 'clean-exit.json'), JSON.stringify({ at: Date.now(), reason: 'quit', pid }));

        step(name, 'Genie starts again');
        app2 = launch(h, { port: second, inspect: second + 1, label: `${name}-again` });
        const again = await attach({ port: second, inspect: second + 1, label: `${name}-again` });
        await closeWhatsNew((e) => again.cdp.evaluate(e));
        await until(() => call(again.cdp, () => Boolean(document.querySelector('[data-surface]'))), 60_000);
        await dashboard(again.cdp);
        /** It is awake in `at`, and both agents run there. */
        const awakeIn = async (at) => {
            const ok = await until(async () => (kept()?.path === at && kept()?.asleep !== true && (await runs(again.cdp, ATLAS)) && (await runs(again.cdp, CEDAR)) ? true : null), 180_000);
            is(ok === true, `Genie names ${at === source ? 'the old' : 'the new'} folder, it is awake, and both agents run`, ok === true ? '' : { kept: kept(), atlas: await whyOf(again.cdp, ATLAS), cedar: await whyOf(again.cdp, CEDAR), said: await notice(again.cdp, CUT) });
            // A provider runs for Genie a moment before its program has written its first line.
            const where = await until(() => readOr(stub.events).split('\n').filter((l) => / session start /.test(l) && Number(l.split(' ')[0]) > began).map((l) => l.split(' cwd=')[1]).filter((c) => [source, target].some((f) => c?.toLowerCase() === f.toLowerCase())).at(-1), 30_000);
            is(where?.toLowerCase() === at.toLowerCase(), 'the agent was started in that folder', where ?? 'not started');
        };
        await after({ ...state, cdp: again.cdp, awakeIn, name });
        await shoot(again.cdp, `${name}-dashboard`);
    } catch (error) {
        is(false, 'it ran to its end', String(error?.stack ?? error).slice(0, 700));
    } finally {
        console.log(`  ${readOr(h.lifecycle).split('\n').filter((l) => l.includes('workspace move') || l.includes('safe mode')).slice(-14).map((l) => l.slice(0, 260)).join('\n  ')}`);
        for (const [from, to] of [[h.lifecycle, 'lifecycle.log'], [h.hostLog, 'genie-host.log'], [stub.events, 'stub-events.log']]) { try { copyFileSync(from, join(OUT, `${name}-${OS}-${to}`)); } catch { /* none */ } }
        for (const x of [app?.child?.pid, app2?.child?.pid, hostPid(h)]) if (x) { try { killHard(x); } catch { /* gone */ } }
        await sleep(2_000);
        for (const d of [dest, h.root]) if (d) { try { rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the machine goes anyway */ } }
    }
}

const partly = (s) => { try { return readdirSync(join(s.target, 'big')).length >= 3; } catch { return false; } };
const fixing = (s) => s.record()?.step === 'fixing' && s.kept()?.path === s.source;
/** What `.trash` beside a folder holds of Genie's. */
const trashed = (folder) => { const at = join(folder, '..', '.trash'); return existsSync(at) ? readdirSync(at).filter((n) => n.startsWith('genie-')).map((n) => join(at, n, 'item')).filter(existsSync) : []; };
/** In the new folder, whole, the old one in the trash beside it (a rename leaves none), and the person is told. */
async function finished({ cdp, is, source, target, whole, awakeIn, record, name }, renamed = false) {
    await awakeIn(target);
    const ended = await until(async () => ((await notice(cdp, ENDED)) ?? null), 60_000);
    is(sameFiles(withoutMade(filesOf(target), whole), whole), 'every file is in the new folder', differ(withoutMade(filesOf(target), whole), whole));
    is(!existsSync(source), 'the old folder is not left where it was');
    const put = trashed(source);
    is(renamed ? put.length === 0 : put.length === 1 && sameFiles(withoutMade(filesOf(put[0]), whole), whole), renamed ? 'nothing went to a trash' : 'the old folder is in the trash beside it, whole', { put, ...(put[0] ? differ(withoutMade(filesOf(put[0]), whole), whole) : {}) });
    is(/finished it when it started again/.test(ended ?? ''), 'the person is told that it was finished', ended ?? 'nothing');
    is(record() === null && await notice(cdp, CUT) === null, 'nothing is asked', await notice(cdp, CUT) ?? '');
    await shoot(cdp, `${name}-told`);
    is(await press(cdp, ENDED, 'dismiss') && await until(async () => ((await notice(cdp, ENDED)) === null ? true : null), 15_000) === true, 'the notice goes when it is dismissed');
}

await one('copying', {
    big: 20, delay: 300, when: partly,
    after: async ({ cdp, is, source, target, whole, awakeIn }) => {
        const half = filesOf(target);
        await awakeIn(source);
        is(sameFiles(withoutMade(filesOf(source), whole), whole), 'every file is where it was', differ(withoutMade(filesOf(source), whole), whole));
        const said = await until(async () => { const n = await notice(cdp, CUT); return n && /[0-9] files?, /.test(n) ? n : null; }, 60_000);
        is(said?.includes(`An unfinished copy is at ${target}`) === true, 'the half copy is named, with its size', said ?? 'no notice');
        await shoot(cdp, 'copying-asked');
        is(await press(cdp, CUT, 'remove'), 'it can be removed');
        const told = await until(() => notice(cdp, ENDED), 120_000), put = trashed(target);
        is(!existsSync(target) && put.length === 1 && sameFiles(filesOf(put[0]), half) && told?.includes(put[0]) === true, 'it is in the trash beside it, and the notice says where', { put, told });
        is(sameFiles(withoutMade(filesOf(source), whole), whole), 'the original is untouched', differ(withoutMade(filesOf(source), whole), whole));
    },
});
await one('checked', { when: fixing, still: fixing, after: (s) => finished(s) });
await one('edited', {
    when: fixing, still: fixing, between: (s) => { writeFileSync(join(s.source, 'notes', '7', '7.txt'), 'written after the copy was checked'); },
    after: async ({ cdp, is, source, target, whole, awakeIn }) => {
        await awakeIn(source);
        const said = await until(() => notice(cdp, CUT), 60_000);
        is(said?.includes('notes/7/7.txt') === true && said.includes('did not switch'), 'the notice says that it did not switch, and names the file', said ?? 'no notice');
        is(readFileSync(join(source, 'notes', '7', '7.txt'), 'utf8') === 'written after the copy was checked' && trashed(source).length === 0 && sameFiles(withoutMade(filesOf(target), whole), whole), 'both folders are left as they were');
    },
});
await one('switched', { when: (s) => s.kept()?.path === s.target, still: (s) => existsSync(s.source), after: (s) => finished(s) });
await one('renamed', { other: false, big: 2, when: (s) => !existsSync(s.source), still: (s) => s.kept()?.path === s.source, after: (s) => finished(s, true) });
await one('safe-mode', {
    safe: true, when: fixing, still: fixing,
    after: async (s) => {
        const { cdp, is, source, target, kept, record } = s;
        const said = await until(() => notice(cdp, CUT), 90_000);
        is(/safe mode/.test(said ?? ''), 'the notice offers to go on', said ?? 'no notice');
        await sleep(40_000);
        is(kept()?.path === source && kept()?.asleep === true && record()?.step === 'fixing' && existsSync(target) && !(await runs(cdp, ATLAS)) && !(await runs(cdp, CEDAR)), 'forty seconds later nothing was switched, woken or started by itself', { kept: kept(), record: record()?.step ?? null });
        await shoot(cdp, 'safe-mode-asked');
        is(await press(cdp, CUT, 'go'), '"Go on with it" can be pressed');
        await finished(s);
    },
});
await one('quit', {
    big: 20, delay: 1_000, when: partly,
    quit: async ({ cdp, inspector, pid, app, is, source, target }) => {
        await cleanQuit(inspector);
        const screen = () => call(cdp, () => { const s = document.querySelector('[data-install-screen]'); return s ? { said: s.textContent, buttons: [...s.querySelectorAll('button')].map((b) => b.textContent) } : null; });
        const shown = await until(async () => { const s = await screen(); return s?.buttons.length === 2 ? s : null; }, 30_000);
        is(/no time limit/.test(shown?.said ?? '') && shown.buttons.join() === 'Cancel the move,Quit now', 'the quit waits, says so, and offers both ways out', shown ?? await screen());
        await sleep(8_000);
        is(alive(pid) && existsSync(target), 'it still waits eight seconds later');
        await shoot(cdp, 'quit-waits');
        is(await call(cdp, () => { const b = [...document.querySelectorAll('[data-install-screen] button')].find((x) => x.textContent === 'Cancel the move'); b?.click(); return Boolean(b); }), '"Cancel the move" can be pressed');
        is(await gone(pid, 120_000) && await gone(app.child.pid, 30_000), 'the move goes back, and Genie ends');
        is(!existsSync(target) && existsSync(source), 'the half copy is gone, and the workspace is where it was');
    },
    after: async ({ cdp, is, source, whole, kept, record }) => {
        const ok = await until(() => (kept()?.path === source && kept()?.asleep !== true ? true : null), 60_000);
        is(ok === true && sameFiles(withoutMade(filesOf(source), whole), whole), 'it is awake where it was, whole', { kept: kept(), ...differ(withoutMade(filesOf(source), whole), whole) });
        is(record() === null && await notice(cdp, CUT) === null, 'nothing is asked');
    },
});

console.log(failures.length === 0 ? '\nmove-cut OK' : `\nmove-cut FAILED: ${failures.length} check(s):\n  - ${failures.join('\n  - ')}`);
process.exit(failures.length === 0 ? 0 : 1);
