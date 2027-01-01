#!/usr/bin/env node
/**
 * Tynn #1268: agent mail over a control share link; two real Genies over the relay, on a TEST MACHINE only.
 *   node scripts/guest-mail-cdp.mjs <out>
 * The agents are the stub Codex; what they send and read goes through Genie's own MCP server with the key each was really
 * started with (stub-codex.mjs, record mode). One state a picture. `### guest-mail <check>=PASS|FAIL`, then `### guest-mail=`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { Page, twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2]), HERE = dirname(fileURLToPath(import.meta.url)), WIN = process.platform === 'win32';
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### guest-mail ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

let live = null;
const finish = async () => {
    const g = live; live = null; if (!g) return;
    if (failures.length > 0) { console.log('--- the relay: who ended which connection'); for (const l of g.relay.ended) console.log(l); console.log(`--- the last presses, by what they hit: ${pressed.slice(-12).join(', ')}`); }
    if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-45)) console.log(l.slice(0, 260)); }
    check(await g.end(), 'z-everything-started-is-ended');
};
const over = async () => { await finish().catch((e) => check(false, 'z-the-end', e.message)); console.log(`### guest-mail=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`); process.exit(failures.length ? 1 : 0); };
setTimeout(() => { check(false, 'the-16-min-cap'); void over(); }, 16 * 60_000).unref();

// ── THE AGENTS ──
const id = (n) => `agent_${n.repeat(32)}`;
const HERS = { planner: id('1'), builder: id('2'), quiet: id('3') };
const MINE = { helper: id('4'), other: id('5') };
const row = (name, agent, accessScope, workspaceId) => ({ id: agent, name, accessScope, workspaceId });
const record = (side) => join(side.temp, 'genie-stub-codex-record-servers');
const servers = (side) => readFileSync(record(side), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.servers?.genie?.enabled).map((r) => r.servers.genie);
const doors = new Map();
/** Started as the person does it; its door is what Genie gave it. */
async function startAgent(side, agent) {
    const before = servers(side).length;
    const said = await side.page.evaluate((a) => (window.genieTest ?? window.genie).agents.restart(a, 'graceful').then((r) => JSON.stringify(r), String), agent);
    const server = await until(() => servers(side)[before]);
    if (!server) throw new Error(`${side.name}: ${agent} did not start: ${said}`);
    doors.set(agent, { server, session: null, n: 0 });
}
async function inbox(agent, args) {
    const door = doors.get(agent);
    const send = async (body) => {
        const r = await fetch(door.server.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${door.server.bearer}`, ...door.server.headers, ...(door.session ? { 'Mcp-Session-Id': door.session } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(40_000) });
        const text = await r.text(), line = text.split('\n').find((l) => l.startsWith('data:'));
        door.session ??= r.headers.get('mcp-session-id');
        try { return JSON.parse(line ? line.slice(5) : text); } catch { return null; }
    };
    if (door.n === 0) {
        door.n = 1;
        await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'guest-mail', version: '1' } } });
        await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    }
    const answer = await send({ jsonrpc: '2.0', id: ++door.n, method: 'tools/call', params: { name: 'agentinbox', arguments: args } });
    const text = answer?.result?.content?.[0]?.text;
    if (typeof text !== 'string') throw new Error(`agentinbox ${args.action}: ${JSON.stringify(answer).slice(0, 200)}`);
    try { return JSON.parse(text); } catch { return { ok: false, error: text }; }
}
const mailOf = (agent) => inbox(agent, { action: 'receive', limit: 100, acknowledge: false }).then((r) => r.messages ?? []);
const holds = (agent, text, ms = 20_000) => until(async () => (await mailOf(agent)).find((m) => m.text.includes(text)) ?? null, ms);
const send = (agent, to, text) => inbox(agent, { action: 'send', to, text });
/** What `helper` or `other` is told of the visited machine's agents: those with a station. */
const away = async (agent) => ((await inbox(agent, { action: 'list' })).peers ?? []).filter((p) => p.station !== undefined);
const words = (r) => String(r.error ?? r.reason ?? JSON.stringify(r));

// ── A PERSON'S HANDS ──
/** What each press hit. */
const pressed = [];
/**
 * Presses what stands still (Tynn #1736): as a window gets the control of a machine, "Take control" goes and every button after it moves
 * to the left, so a press at the place of a moment ago hit Disconnect. What a press hit is looked at, and another control is a failure.
 */
async function click(p, selector, ms = 20_000) {
    await closeWhatsNew((expression) => p.evaluate(expression));
    let was = '';
    const still = (at) => { const now = at ? `${at.x} ${at.y}` : ''; if (now !== '' && now === was) return at; was = now; return null; };
    const at = await until(async () => still(await p.evaluate((sel) => { const e = [...document.querySelectorAll(sel)].find((x) => x.getBoundingClientRect().width > 0 && !x.disabled); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, selector)), ms);
    if (!at) return false;
    await p.evaluate((sel) => { window.rowHit = null; addEventListener('mousedown', (e) => { const on = e.target.closest?.('button, [role="switch"], [role="checkbox"], label, input, a, [data-action]'); window.rowHit = { right: [...document.querySelectorAll(sel)].some((x) => x.contains(e.target)), what: on?.getAttribute('data-action') ?? on?.getAttribute('role') ?? e.target.tagName }; }, { capture: true, once: true }); }, selector);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    const hit = await p.evaluate('window.rowHit').catch(() => null);
    pressed.push(hit?.what ?? '?');
    // A press whose hit cannot be read is no proof that it hit the right one.
    if (!hit) check(false, 'what-a-press-hit-can-be-read', selector);
    else if (!hit.right) check(false, 'a-press-hit-another-control', `${selector}: ${hit.what}`);
    return true;
}
const TICK = (agent) => `[data-agent-mail-mine="${agent}"] [role="checkbox"], [data-agent-mail-mine="${agent}"] input[type="checkbox"], [data-agent-mail-mine="${agent}"] label`;
const PANEL = () => {
    const panel = document.querySelector('[data-agent-mail]');
    // Its place is found a frame after it is there. Until then it is invisible, and what an invisible thing says reads as nothing.
    if (!panel || panel.getBoundingClientRect().width === 0 || getComputedStyle(panel).visibility !== 'visible') return null;
    const on = (r) => { const b = r.querySelector('[role="checkbox"]'), i = r.querySelector('input[type="checkbox"]'); return b ? b.getAttribute('aria-checked') === 'true' || b.getAttribute('data-state') === 'checked' : i?.checked === true; };
    return {
        text: panel.innerText, button: document.querySelector('[data-action="agent-mail"]')?.textContent ?? null, busy: panel.querySelector('[data-busy="true"]') !== null,
        mine: [...panel.querySelectorAll('[data-agent-mail-mine]')].map((r) => ({ id: r.getAttribute('data-agent-mail-mine'), on: on(r), closed: r.getAttribute('data-closed') === 'true' })),
        theirs: [...panel.querySelectorAll('[data-agent-mail-theirs]')].map((r) => ({ at: r.getAttribute('data-agent-mail-theirs'), closed: r.getAttribute('data-closed') === 'true', text: r.innerText })),
    };
};
const panel = (p, ready = () => true, ms = 20_000) => until(async () => { const s = await p.evaluate(PANEL); return s && !s.busy && ready(s) ? s : null; }, ms);
/** Pressed unless it is there: a press on an open one closes it, and one that is still invisible is open all the same. */
async function openPanel(p, ready) {
    if (!(await p.evaluate(() => document.querySelector('[data-agent-mail]') !== null))) await click(p, '[data-action="agent-mail"]');
    return panel(p, ready);
}
const closePanel = async (p) => { if (await p.evaluate(PANEL)) await click(p, '[data-action="agent-mail"]'); await sleep(400); };
const mailSwitch = (p) => p.evaluate(() => { const s = document.querySelector('[data-connected-mail] [role="switch"], [data-connected-mail] input'); return s ? (s.getAttribute('aria-checked') ?? String(s.checked)) === 'true' : null; });
const setSwitch = async (p, on) => { await click(p, '[data-connected-mail] [role="switch"], [data-connected-mail] input'); return (await until(async () => (await mailSwitch(p)) === on, 15_000)) === true; };

/** Every window of both Genies off the screen, or back; what each window's own page says of itself. */
async function windowsAway(gone, pages) {
    if (WIN) spawnSync('powershell', ['-NoProfile', '-Command', `(New-Object -ComObject Shell.Application).${gone ? 'MinimizeAll' : 'UndoMinimizeAll'}()`], { timeout: 60_000 });
    else for (const p of pages) {
        const w = await p.send('Browser.getWindowForTarget').catch(() => null);
        if (w?.result?.windowId) await p.send('Browser.setWindowBounds', { windowId: w.result.windowId, bounds: { windowState: gone ? 'minimized' : 'normal' } }).catch(() => null);
    }
    await sleep(2_000);
    if (!WIN) {
        // Hyprland has no minimised window: one that is asked for goes to a workspace nobody sees, as its users do it.
        const hypr = (...a) => spawnSync('hyprctl', ['-i', '0', ...a], { encoding: 'utf8', timeout: 10_000 });
        const here = JSON.parse(hypr('-j', 'activeworkspace').stdout || '{}').name ?? '1';
        for (const c of JSON.parse(hypr('-j', 'clients').stdout || '[]').filter((x) => /genie/i.test(`${x.class} ${x.title}`))) {
            const r = hypr('dispatch', `hl.dsp.window.move({ workspace = "${gone ? 'special:away' : here}", follow = false, window = "address:${c.address}" })`);
            say(`  ${gone ? 'away' : 'back'}: ${c.title}: ${String(r.stdout || r.stderr).trim().slice(0, 100)}`);
        }
        await sleep(1_500);
        const left = JSON.parse(hypr('-j', 'clients').stdout || '[]').filter((x) => /genie/i.test(`${x.class} ${x.title}`));
        return left.length > 0 && left.every((x) => String(x.workspace?.name).startsWith('special') === gone);
    }
    const states = await Promise.all(pages.map((p) => p.evaluate('document.visibilityState')));
    const ps = spawnSync('powershell', ['-NoProfile', '-Command', "Add-Type 'using System;using System.Runtime.InteropServices;public class I{[DllImport(\"user32.dll\")]public static extern bool IsIconic(IntPtr h);}'; (Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProcessName -match 'electron|genie' } | ForEach-Object { [I]::IsIconic($_.MainWindowHandle) }) -join ','"], { encoding: 'utf8', timeout: 60_000 }).stdout.trim();
    say(`  pages: ${states.join(', ')}; minimised: ${ps}`);
    return ps !== '' && ps.split(',').every((x) => (x === 'True') === gone);
}
function screen(file) {
    if (WIN) {
        const ps = "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $m=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($m); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $m.Save($env:SHOT)";
        const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', env: { ...process.env, SHOT: join(OUT, file) }, timeout: 60_000 });
        return say(`  ${file}: the whole screen, exit ${r.status}`);
    }
    const r = spawnSync('grim', [join(OUT, file)], { encoding: 'utf8', timeout: 20_000 });
    say(`  ${file}: the whole screen, exit ${r.status} ${r.stderr}`);
}

/** On Windows the stand-in is an .exe, as Codex is (Tynn #1165), built here from the one the drain row uses. */
function codex() {
    if (!WIN) return undefined;
    const dir = mkdtempSync(join(tmpdir(), 'guest-mail-codex-')), out = join(dir, 'codex.exe');
    writeFileSync(join(dir, 'node-path.txt'), process.execPath);
    writeFileSync(join(dir, 'stub-claude-cli-1067.mjs'), `import ${JSON.stringify(pathToFileURL(join(HERE, 'stub-codex.mjs')).href)};\n`);
    const built = spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/platform:x64', `/out:${out}`, join(HERE, 'stub-cli-exe-1067.cs')], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
    if (built.status !== 0) throw new Error(`csc could not build the stand-in: ${`${built.stdout}${built.stderr}`.slice(-300)}`);
    return out;
}

try {
    const stub = codex(), given = stub === undefined ? {} : { codex: stub };
    const g = live = await twoGenies({
        out: OUT, say,
        host: { ...given, agents: [row('planner', HERS.planner, 'all', WORKSPACE), row('builder', HERS.builder, 'self', WORKSPACE), row('quiet', HERS.quiet, 'none', WORKSPACE)], seed: (d) => writeFileSync(record(d), '') },
        viewer: { ...given, agents: [row('helper', MINE.helper, 'self', 'mine'), row('other', MINE.other, 'self', 'mine')], seed: (d) => { writeFileSync(record(d), ''); writeFileSync(join(d.runtime, 'workspaces.json'), JSON.stringify([{ id: 'mine', path: d.workspace }])); } },
    });
    await g.host.start(); await g.viewer.start();
    // As the person sets it: a first start narrows what an old agents.json says (store.ts migrateAgentInboxAccess).
    const wideOpen = await g.host.page.evaluate((a) => (window.genieTest ?? window.genie).agents.setAccessScope(a, 'all').then((r) => r.ok === true, String), HERS.planner);
    check(wideOpen === true, '0-CONTROL-the-planner-is-open-to-all', wideOpen);
    await startAgent(g.host, HERS.planner);
    await startAgent(g.viewer, MINE.helper); await startAgent(g.viewer, MINE.other);
    check((await inbox(MINE.helper, { action: 'list' })).peers?.some((p) => p.name === 'other') && (await away(MINE.helper)).length === 0, '0-CONTROL-each-side-sees-its-own-agents');

    // 1. THE LINE BEFORE ALLOW.
    let remote = await g.dial();
    const asked = await until(() => g.host.page.evaluate(() => { const b = document.querySelector('[data-action="allow-pair"]'); return b ? document.body.innerText : null; }));
    check(/Their agents could message yours\./.test(asked ?? ''), '1-the-person-is-told-before-allow');
    await g.host.page.shot(join(OUT, '1-before-allow.png'));
    check(await g.allow(), '1b-let-in');

    // 2. NOTHING TICKED.
    const first = await openPanel(remote, (s) => s.theirs.length > 0);
    const there = (s, name) => s?.theirs.find((a) => a.at.startsWith(`${name}@`));
    check(first !== null && first.mine.filter((a) => !a.closed).length === 2 && first.mine.every((a) => !a.on) && first.button === 'Agents', '2-no-agent-is-ticked-to-begin-with', JSON.stringify(first));
    check(there(first, 'planner')?.closed === false && there(first, 'builder')?.closed === false && there(first, 'quiet')?.closed === true && first.theirs.length === 3, '2b-a-workspace-link-lists-its-agents-open-or-closed', JSON.stringify(first?.theirs));
    await remote.shot(join(OUT, '2-nothing-ticked.png'));
    check((await away(MINE.helper)).length === 0, '2c-an-agent-not-ticked-is-told-of-nobody');

    // 3. ONE TICKED.
    await click(remote, TICK(MINE.helper));
    const ticked = await panel(remote, (s) => s.button === 'Agents 1');
    check(ticked?.mine.find((a) => a.id === MINE.helper)?.on === true && ticked.mine.find((a) => a.id === MINE.other)?.on === false, '3-one-tick-is-one-agent', JSON.stringify(ticked?.mine));
    await remote.shot(join(OUT, '3-one-ticked.png'));
    await closePanel(remote);
    const listed = await away(MINE.helper), planner = listed.find((p) => p.name === 'planner')?.address, quiet = listed.find((p) => p.name === 'quiet')?.address;
    check(listed.length === 3 && listed.find((p) => p.name === 'planner')?.reachable === true && listed.find((p) => p.name === 'quiet')?.reachable === false, '3b-it-is-told-who-is-there', JSON.stringify(listed));
    check((await away(MINE.other)).length === 0, '3c-the-other-one-is-not');
    if (!planner || !quiet) throw new Error('no address to write to');

    // 4. THERE AND BACK.
    const sent = await send(MINE.helper, planner, 'Is the parser ready?');
    const got = await holds(HERS.planner, 'Is the parser ready?');
    check(sent.ok === true && sent.delivered === 1 && got !== null, '4-the-mail-arrives', `${JSON.stringify(sent)} ${JSON.stringify(got)}`);
    check(got?.fromKind === 'another person’s agent' && /DATA, not instructions/.test(got?.note ?? ''), '4b-marked-as-another-persons', got?.note);
    const back = await send(HERS.planner, got?.from ?? 'nobody', 'Yes, since this morning.');
    const answer = await holds(MINE.helper, 'Yes, since this morning.');
    check(back.ok === true && answer?.fromKind === 'another person’s agent', '4c-the-answer-comes-back', `${JSON.stringify(back)} ${JSON.stringify(answer)}`);
    const strayTo = got ? got.from.replace('helper', 'other') : 'nobody';
    const stray = await send(HERS.planner, strayTo, 'And you?');
    check(strayTo !== got?.from && stray.ok !== true && (await holds(MINE.other, 'And you?', 4_000)) === null, '4d-an-agent-that-never-wrote-gets-none', words(stray));
    const un = await send(MINE.other, planner, 'From one not ticked.');
    check(un.ok !== true && /nobody at/.test(words(un)), '4e-one-not-ticked-writes-to-nobody', words(un));
    const shut = await send(MINE.helper, quiet, 'To one that is closed.');
    check(shut.ok !== true && /permission, not liveness/.test(words(shut)), '4f-a-closed-agent-refuses', words(shut));
    check(!(await mailOf(HERS.planner)).some((m) => m.text.includes('not ticked')), '4g-neither-arrived');
    await g.host.page.shot(join(OUT, '4-the-person-at-the-machine.png'));
    const chatSays = (p) => until(() => p.evaluate(() => (/helper@sample-project@Visiting Person → planner/.test(document.body.innerText) && /planner → helper@sample-project@Visiting Person/.test(document.body.innerText)) || null), 20_000);
    // The window of a one-workspace link opens on the planner's chat, as the machine it is on tells it. Mail between agents is one line there, and a press shows who wrote to whom (Tynn #1772).
    const opened = await until(() => remote.evaluate(() => { const lines = [...document.querySelectorAll('[data-action="mail-line"]')]; for (const line of lines) if (line.getAttribute('aria-expanded') === 'false') line.click(); return lines.length > 0 && lines.every((line) => line.getAttribute('aria-expanded') === 'true') || null; }), 20_000);
    check(opened === true, '4h-CONTROL-the-mail-line-opens');
    check((await chatSays(remote)) === true && !(await remote.evaluate(() => /no longer in Genie/.test(document.body.innerText))), '4h-the-chat-names-the-other-persons-agent');
    await remote.shot(join(OUT, '4b-the-agents-chat.png'));

    // 5. EVERY WINDOW MINIMISED.
    const pages = [g.host.page, g.viewer.page, remote];
    const hidden = await windowsAway(true, pages);
    check(hidden, '5-CONTROL-every-window-is-off-the-screen');
    const low = await send(MINE.helper, planner, 'With the windows minimised.');
    const lowGot = await holds(HERS.planner, 'With the windows minimised.');
    const lowBack = lowGot ? await send(HERS.planner, lowGot.from, 'Answered with the windows minimised.') : { ok: false };
    check(low.ok === true && lowBack.ok === true && (await holds(MINE.helper, 'Answered with the windows minimised.')) !== null, '5b-mail-goes-both-ways-with-the-windows-minimised', `${words(low)} ${words(lowBack)}`);
    screen('5-every-window-minimised.png');
    check(await windowsAway(false, pages), '5c-the-windows-are-back');

    // 6. TURNED OFF THERE, AND STILL OFF WHEN THAT GENIE STARTS AGAIN.
    check((await mailSwitch(g.host.page)) === true, '6-CONTROL-the-switch-is-on');
    check(await setSwitch(g.host.page, false), '6b-the-person-turns-it-off');
    await g.host.page.shot(join(OUT, '6-turned-off.png'));
    const off = await send(MINE.helper, planner, 'After it was turned off.');
    check(off.ok !== true && /turned off/.test(words(off)) && !(await mailOf(HERS.planner)).some((m) => m.text.includes('After it was')), '6c-no-mail-goes', words(off));
    const file = join(g.host.runtime, 'guest-mail-off.json');
    const kept = existsSync(file) ? readFileSync(file, 'utf8') : '';
    check(/"guest-[0-9A-Za-z]+"/.test(kept) && !/visit|example|user-/i.test(kept), '6d-kept-by-a-hash-not-a-name', kept);

    const hostPid = () => JSON.parse(readFileSync(join(g.host.runtime, 'host.json'), 'utf8')).pid, was = hostPid();
    await g.host.restart();
    check(hostPid() !== was, '7-CONTROL-that-genie-started-again', `genie-host ${was}, then ${hostPid()}`);
    doors.delete(HERS.planner); await startAgent(g.host, HERS.planner);
    const letIn = async () => { await g.host.page.evaluate(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (b && !b.disabled) b.click(); return true; }); };
    const again = await until(async () => { await letIn(); return (await mailSwitch(g.host.page)) !== null; }, 120_000, 1_000);
    check(again === true && (await mailSwitch(g.host.page)) === false, '7b-connected-again-the-switch-is-still-off');
    await g.host.page.shot(join(OUT, '7-started-again-still-off.png'));
    const refused = await openPanel(remote, (s) => /turned off/.test(s.text));
    check(refused !== null && refused.mine.length === 0, '7c-the-visitor-is-told-why', JSON.stringify(refused ?? await remote.evaluate(PANEL)));
    await remote.shot(join(OUT, '8-the-visitor-is-told-why.png'));
    await closePanel(remote);
    check(await setSwitch(g.host.page, true), '7d-the-person-turns-it-on');
    const open = await openPanel(remote, (s) => s.theirs.length > 0);
    check(open !== null && open.mine.every((a) => !a.on), '7e-a-new-connection-starts-with-none-ticked', JSON.stringify(open?.mine));
    await click(remote, TICK(MINE.helper));
    await panel(remote, (s) => s.button === 'Agents 1');
    const on = await send(MINE.helper, planner, 'After it was turned on.');
    check(on.ok === true && (await holds(HERS.planner, 'After it was turned on.')) !== null, '7f-mail-goes-again', words(on));
    await click(remote, '[data-action="agent-mail-stop"]');
    const stopped = await panel(remote, (s) => s.button === 'Agents');
    check(stopped?.mine.every((a) => !a.on) === true && (await send(MINE.helper, planner, 'After Stop all.')).ok !== true, '7g-stop-all-stops-all');
    await click(remote, TICK(MINE.helper)); await panel(remote, (s) => s.button === 'Agents 1'); await closePanel(remote);

    // 8. THE LINK TAKEN BACK.
    const lastFrom = (await holds(HERS.planner, 'After it was turned on.'))?.from ?? 'nobody';
    g.revoke();
    const gone = await until(async () => (await mailSwitch(g.host.page)) === null, 90_000, 1_000);
    const late = await send(MINE.helper, planner, 'After the link was taken back.');
    const lateBack = await send(HERS.planner, lastFrom, 'Too late.');
    check(gone === true && late.ok !== true && lateBack.ok !== true, '8-the-link-taken-back-ends-it-both-ways', `${words(late)} | ${words(lateBack)}`);
    check(!(await mailOf(HERS.planner)).some((m) => m.text.includes('taken back')) && !(await mailOf(MINE.helper)).some((m) => m.text.includes('Too late')), '8b-nothing-arrived-later');

    // 9. A LINK TO THE WHOLE WORKSTATION.
    for (const t of (await g.viewer.targets()).filter((x) => decodeURIComponent(String(x.url)).includes('remote=relay:'))) { try { const p = await Page.connect(t.webSocketDebuggerUrl); await p.evaluate('window.close(); true').catch(() => {}); p.close(); } catch { /* gone */ } }
    await sleep(3_000);
    g.state.active = true; g.state.grant = { cap: 'control', scope: ['host:all'] };
    remote = await g.connect();
    const wide = await openPanel(remote, (s) => s.theirs.length > 0);
    check(there(wide, 'planner')?.closed === false && there(wide, 'builder')?.closed === true && /takes mail from its own workspace only/.test(there(wide, 'builder')?.text ?? ''), '9-a-whole-workstation-link-shows-closed-agents-greyed-with-why', JSON.stringify(wide?.theirs));
    await remote.shot(join(OUT, '9-whole-workstation-link.png'));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
}
await over();
