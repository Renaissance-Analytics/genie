#!/usr/bin/env node
/**
 * Tynn #1737: the buttons of a window on another machine stand still, and one press is enough; three real Genies over the relay, on
 * a TEST MACHINE only.
 *   node scripts/remote-buttons-still-cdp.mjs <out>
 * Many new connections, each with one press on "Agents" at some moment of its first second; then control taken by somebody else,
 * taken back, given up, limited and blocked. Where each button stood is written down at every change of the page.
 * `### remote-buttons-still <check>=PASS|FAIL`, then `### remote-buttons-still=`.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { Page, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2]), WIDTHS = [1440, 1024, 480], ROUNDS = Number(process.env.ROUNDS ?? 24);
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### remote-buttons-still ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 700)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g && failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 240)); }
    if (g) await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    console.log(`### remote-buttons-still=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-18-min-cap'); void over(); }, 18 * 60_000).unref();

/** In the page: where every button of the badge stands, at every change; what a press reached. */
const RECORD = () => {
    const began = performance.now(), log = [];
    let last = '';
    const look = () => {
        const at = {};
        for (const b of document.querySelectorAll('[data-remote-badge] button')) { const r = b.getBoundingClientRect(); if (r.width > 0) at[b.getAttribute('data-action')] = [r.left, r.right, r.top].map((n) => Math.round(n)); }
        const now = JSON.stringify([at, document.querySelector('[data-remote-says]')?.textContent ?? null]);
        if (now !== last) { last = now; log.push({ ms: Math.round(performance.now() - began), at, says: JSON.parse(now)[1] }); }
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    new ResizeObserver(look).observe(document.documentElement);
    const tick = () => { look(); requestAnimationFrame(tick); }; tick();
    const pressed = [];
    for (const t of ['mousedown', 'mouseup', 'click']) document.addEventListener(t, (e) => pressed.push(`${t} ${Math.round(performance.now() - began)} ${e.target.closest?.('[data-action]')?.getAttribute('data-action') ?? 'nothing'}`), true);
    window.stillSeen = { log, pressed, again: () => { log.length = 0; pressed.length = 0; last = ''; look(); } };
    return true;
};
/** In the page: each thing that may come later is put in, measured and taken out again. */
const LATER = async () => {
    const q = (s) => document.querySelector(s), frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const at = () => Object.fromEntries([...document.querySelectorAll('[data-remote-badge] button')].map((b) => [b.getAttribute('data-action'), Math.round(b.getBoundingClientRect().right)]));
    const words = (el, to) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n = w.nextNode(), was = n.nodeValue; n.nodeValue = to; return () => { n.nodeValue = was; }; };
    const badge = q('[data-remote-badge]'), start = at(), out = [];
    const put = {
        'a longer name': () => words(badge.querySelector('span'), 'REMOTE - the workstation in the back office of the second floor'),
        'a short name': () => words(badge.querySelector('span'), 'REMOTE - pc'),
        'a count': () => words(q('[data-action="agent-mail"]'), 'Agents 3'),
        'the update of the host': () => { const s = document.createElement('span'); s.textContent = 'Update available'; s.className = '[[data-tight~=names]_&]:hidden'; q('[data-action="host-menu"]').append(s); return () => s.remove(); },
        'one more chip': () => { const s = document.createElement('span'); s.textContent = 'new'; s.className = 'shrink-0 px-1'; badge.before(s); return () => s.remove(); },
    };
    for (const [what, draw] of Object.entries(put)) {
        const undo = draw(); window.dispatchEvent(new Event('resize')); await frame();
        const now = at();
        out.push({ what, moved: Object.keys(start).filter((k) => now[k] !== start[k]).map((k) => `${k} ${start[k]} -> ${now[k]}`), out: [...document.querySelectorAll('[data-title-bar] button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1; }).length });
        undo(); await frame();
    }
    return out;
};
/** Every button that stood in two places, and every moment in which Disconnect stood where another button had stood. */
function moves(log) {
    const places = new Map(), moved = [], onto = [];
    for (const { ms, at, says } of log) for (const [name, [left, right, top]] of Object.entries(at)) {
        // A button may be longer at its left end: its right end is what its neighbours are counted from.
        const was = places.get(name);
        if (was && (was.right !== right || was.top !== top)) moved.push(`${name} ${was.right},${was.top} -> ${right},${top} at ${ms} ms (${says})`);
        places.set(name, { right, top });
    }
    for (const now of log) { const d = now.at['disconnect-host']; if (!d) continue; for (const before of log) for (const [name, b] of Object.entries(before.at)) if (before.ms < now.ms && name !== 'disconnect-host' && b[2] === d[2] && b[0] < d[1] - 1 && b[1] > d[0] + 1) onto.push(`Disconnect ${d[0]}-${d[1]} on ${name} ${b[0]}-${b[1]}`); }
    return { moved: [...new Set(moved)], onto: [...new Set(onto)] };
}
const state = (p) => p.evaluate(() => { const s = window.genieTestRemote?.state(); return s ? { connected: s.connected, driving: s.driving, driver: s.driver, viewOnly: s.viewOnly === true, locked: s.locked === true } : null; });
const until_ = (p, ok, ms = 20_000) => until(async () => { const s = await state(p); return s && ok(s) ? s : null; }, ms);
const act = (p, action) => p.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then((r) => JSON.stringify(r).slice(0, 120), String), action);
const PANEL = '[data-agent-mail]', AGENTS = '[data-action="agent-mail"]', DISCONNECT = '[data-action="disconnect-host"]';
/** Pressed as fast as a hand does that saw the button once: where it stands now, and no second look. */
async function pressOnce(p, selector) {
    const at = await p.evaluate((sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, selector);
    if (!at) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
async function closeWindow(g) {
    for (const t of (await g.viewer.targets()).filter((x) => decodeURIComponent(String(x.url)).includes('remote=relay:'))) { try { const p = await Page.connect(t.webSocketDebuggerUrl); await p.evaluate('window.close(); true').catch(() => {}); p.close(); } catch { /* gone */ } }
    await until(async () => !(await g.viewer.targets()).some((t) => decodeURIComponent(String(t.url)).includes('remote=relay:')), 20_000);
}
const look = async (g, p, to) => {
    await act(g.viewer.page, { kind: 'settings.set', key: 'theme', value: to });
    await p.evaluate((v) => { localStorage.setItem('fancy-ui.theme', v); document.documentElement.classList.toggle('dark', v === 'dark'); document.documentElement.setAttribute('data-theme', v); return true; }, to);
};
async function pictures(g, p, name) {
    for (const width of WIDTHS) for (const to of ['light', 'dark']) { await p.size(width, 900); await look(g, p, to); await sleep(500); await p.shot(join(OUT, `${name}-${width}-${to}.png`)); }
    await p.size(1440, 900); await sleep(400);
}

try {
    const g = live = await twoGenies({ out: OUT, say, grant: { cap: 'control', scope: ['host:all'] }, second: { grant: { cap: 'control', scope: ['host:all'] } } });
    g.state.grant = { cap: 'control', scope: ['host:all'] };
    await g.host.start(); await g.viewer.start(); await g.second.start();
    await closeWhatsNew((expression) => g.viewer.page.evaluate(expression));

    // 1. NEW CONNECTIONS, each pressed once in its first second.
    const bad = { press: [], moved: [], onto: [] };
    let remote = null;
    for (let n = 0; n < ROUNDS; n += 1) {
        const width = WIDTHS[n % WIDTHS.length], wait = n < 6 ? 0 : Math.round(Math.random() * 1_000);
        remote = await g.dial();
        await uncover(g.viewer, remote);
        await remote.size(width, 900);
        await remote.evaluate(RECORD);
        await g.allow();
        await until(() => remote.evaluate((sel) => document.querySelector(sel) !== null, AGENTS), 30_000, 10);
        await sleep(wait);
        await pressOnce(remote, AGENTS);
        const open = await has(remote, PANEL, 3_000) === true;
        await until_(remote, (s) => s.driving, 15_000);
        await sleep(1_200);
        const stays = await remote.evaluate((sel) => document.querySelector(sel) !== null, PANEL), seen = await remote.evaluate(() => ({ log: window.stillSeen.log, pressed: window.stillSeen.pressed }));
        const { moved, onto } = moves(seen.log);
        say(`  round ${n + 1}: ${width} px, pressed after ${wait} ms: ${open && stays ? 'open' : 'NOT OPEN'} [${seen.pressed.join('; ')}]; moved: ${moved.join('; ') || 'none'}; ${onto.join('; ')}`);
        if (!open || !stays) { bad.press.push(`${n + 1}: ${width} px after ${wait} ms: ${seen.pressed.join('; ')}`); await remote.shot(join(OUT, `1-not-open-${n + 1}.png`)).catch(() => {}); }
        if (moved.length) bad.moved.push(`${n + 1} at ${width}: ${moved.join('; ')}`);
        if (onto.length) bad.onto.push(`${n + 1} at ${width}: ${onto[0]}`);
        if (n < ROUNDS - 1) { remote.close(); await closeWindow(g); }
    }
    check(bad.press.length === 0, '1-one-press-in-the-first-second-opens-it', `${ROUNDS - bad.press.length} of ${ROUNDS}; not: ${bad.press.join(' | ')}`);
    check(bad.moved.length === 0, '1b-no-button-moves-while-it-connects', `${bad.moved.length} of ${ROUNDS} connections; ${bad.moved.slice(0, 4).join(' | ')}`);
    check(bad.onto.length === 0, '1c-Disconnect-never-stands-where-another-button-stood', `${bad.onto.length} of ${ROUNDS}; ${bad.onto.slice(0, 3).join(' | ')}`);

    // 2. CONTROL CHANGES HANDS LATER.
    const other = await g.dial(g.second);
    await g.allow();
    check(await until_(other, (s) => s.connected, 30_000), '2-CONTROL-somebody-else-is-connected');
    const label = await text(g.host.page, '[data-connected-mode]') === null ? null : await g.host.page.evaluate(() => [...document.querySelectorAll('[data-connected-mode]')].map((e) => e.getAttribute('data-connected-mode')));
    say(`  connected here: ${JSON.stringify(label)}`);
    await uncover(g.viewer, remote);
    if (await remote.evaluate((sel) => document.querySelector(sel) !== null, PANEL)) await click(remote, AGENTS);
    const mode = (m) => act(g.host.page, { kind: 'remote.setMode', label: 'Visiting Person', mode: m });
    for (const width of WIDTHS) {
        await remote.size(width, 900); await sleep(900);
        if (!(await state(remote))?.driving) await remote.evaluate(() => window.genieTestRemote.takeBaton({ force: true }).then(() => true));
        await until_(remote, (s) => s.driving); await sleep(700);
        await remote.evaluate(() => { window.stillSeen.again(); return true; });
        const steps = [];
        const step = async (name, ok) => { const s = await until_(remote, ok, 15_000); await sleep(500); steps.push(`${name}:${s ? 'yes' : `NO ${JSON.stringify(await state(remote))}`}`); return s; };
        await other.evaluate(() => window.genieTestRemote.takeBaton({ force: true }).then((r) => JSON.stringify(r), String));
        await step('taken by somebody else', (s) => !s.driving && s.driver !== null);
        await click(remote, '[data-action="take-control"]');
        await step('taken back', (s) => s.driving);
        await remote.evaluate(() => window.genieTestRemote.releaseBaton().then(() => true, String));
        await step('given up', (s) => s.driver === null || s.driving);
        await mode('view'); await step('limited to looking', (s) => s.viewOnly);
        await mode('control'); await step('not limited any more', (s) => !s.viewOnly);
        await act(g.host.page, { kind: 'remote.lock' }); await step('blocked', (s) => s.locked);
        await act(g.host.page, { kind: 'remote.unlock' }); await step('not blocked any more', (s) => !s.locked);
        const seen = moves(await remote.evaluate(() => window.stillSeen.log));
        check(steps.every((s) => s.endsWith(':yes')), `3-CONTROL-control-really-changed-${width}`, steps.join(', '));
        check(seen.moved.length === 0, `3b-no-button-moves-when-control-changes-${width}`, seen.moved.join('; '));
        check(seen.onto.length === 0, `3c-Disconnect-stays-off-the-others-places-${width}`, seen.onto.join('; '));
        const edge = await remote.evaluate(() => { const bar = document.querySelector('[data-title-bar]'), end = document.querySelector('[data-title-end]').getBoundingClientRect(); return { over: document.documentElement.scrollWidth - innerWidth, out: [...bar.querySelectorAll('button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); }).length, end: [Math.round(end.left), Math.round(end.right)] }; });
        check(edge.over <= 0 && edge.out === 0, `3d-nothing-runs-out-${width}`, JSON.stringify(edge));
    }
    // 3e. WHAT ELSE MAY COME INTO THE BAR, drawn into the real window: a longer name, a count, the host's update, one more chip.
    for (const width of WIDTHS) {
        await remote.size(width, 900); await sleep(900);
        const seen = await remote.evaluate(LATER);
        say(`  ${width} px: ${JSON.stringify(seen)}`);
        check(seen.every((s) => s.moved.length === 0) && seen.length === 5, `3e-nothing-that-comes-later-moves-a-button-${width}`, seen.filter((s) => s.moved.length).map((s) => `${s.what}: ${s.moved.join(', ')}`).join(' | '));
        check(seen.every((s) => s.out === 0), `3f-and-nothing-runs-out-${width}`, seen.filter((s) => s.out).map((s) => s.what).join(', '));
    }
    if (!(await state(remote))?.driving) await remote.evaluate(() => window.genieTestRemote.takeBaton({ force: true }).then(() => true));
    await until_(remote, (s) => s.driving);
    await remote.size(1440, 900); await sleep(600);
    await pictures(g, remote, '3-in-control');
    await other.evaluate(() => window.genieTestRemote.takeBaton({ force: true }).then((r) => JSON.stringify(r), String));
    await until_(remote, (s) => !s.driving && s.driver !== null);
    await pictures(g, remote, '2-somebody-else-drives');
    await click(remote, '[data-action="take-control"]'); await until_(remote, (s) => s.driving);
    await mode('view'); await until_(remote, (s) => s.viewOnly); await pictures(g, remote, '4-look-only'); await mode('control');

    // 4. DISCONNECT, PRESSED: the window says who ended it, and connects again when it is asked to.
    await uncover(g.viewer, remote);
    await click(remote, DISCONNECT);
    const said = await until(async () => { const t = await text(remote, '[data-relay-connecting]'); return t !== null ? t : null; }, 20_000);
    check(/^You disconnected from /.test(said ?? '') && !/dropped|failed|Retry/i.test(said ?? ''), '5-it-says-that-the-person-disconnected', said);
    await pictures(g, remote, '5-disconnected');
    check(await click(remote, '[data-action="retry-connect"]') && await g.allow() && (await until_(remote, (s) => s.connected, 30_000)) !== null, '5b-and-connects-again');
    await until_(remote, (s) => s.driving);

    // 5. CONTROL: one that is really lost says so and comes back by itself.
    g.relay.drop();
    const lost = await until(async () => { const t = await text(remote, '[data-relay-connecting]'); return t !== null && t !== '' ? t : null; }, 20_000);
    check(lost !== null && !/You disconnected/.test(lost), '6-CONTROL-a-lost-line-is-said-as-before', lost);
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
}
await over();
