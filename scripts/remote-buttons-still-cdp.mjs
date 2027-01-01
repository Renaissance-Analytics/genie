#!/usr/bin/env node
/**
 * Tynn #1737: the buttons of a window on another machine stand still, and one press is enough; three real Genies over the relay, on
 * a TEST MACHINE only.
 *   node scripts/remote-buttons-still-cdp.mjs <out>
 * Many new connections, each with one press on "Agents" at some moment of its first second; then control taken by somebody else,
 * taken back, given up, limited and blocked. Where EVERY button of the title bar stood is written down at every change of the page, on
 * a machine with an account that has used some of its limits; then also with a flow that runs there and an update that is due.
 * `### remote-buttons-still <check>=PASS|FAIL`, then `### remote-buttons-still=`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { buttonsFollow, READ_TITLE_BAR, TITLE_BAR_AT_REST, titleBarWhole } from './title-bar-read.mjs';
import { Page, twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2]), WIDTHS = [1440, 1280, 1024, 720, 480], DIALED = [1440, 1024, 480], ROUNDS = Number(process.env.ROUNDS ?? 24);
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

/** In the page: what a button is called here, whatever it says at the moment. */
const NAMED = () => {
    window.stillName = (b) => b.getAttribute('data-action') ?? b.getAttribute('data-system-icon') ?? b.getAttribute('data-feature') ?? (b.hasAttribute('data-palette') ? 'Search' : b.hasAttribute('data-account-chip') ? `account ${b.getAttribute('data-account-chip')}` : b.hasAttribute('data-flow-pill') ? 'the flow' : b.hasAttribute('data-flow-stop') ? 'Stop of the flow' : b.getAttribute('data-nav') ?? b.getAttribute('aria-label') ?? b.textContent);
    window.stillButtons = () => [...document.querySelectorAll('[data-title-bar] button')].filter((b) => b.getBoundingClientRect().width > 0 && getComputedStyle(b).visibility === 'visible');
    return true;
};
/** In the page: where every button of the title bar stands, at every change; what a press reached. */
const RECORD = () => {
    const began = performance.now(), log = [];
    let last = '';
    const look = () => {
        const at = {};
        // What is in the right end is counted from the bar's right end, all else from its left.
        for (const b of window.stillButtons()) { const r = b.getBoundingClientRect(); at[window.stillName(b)] = [...[r.left, r.right, r.top].map((n) => Math.round(n)), b.closest('[data-title-end]') ? 1 : 0]; }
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
    const at = () => Object.fromEntries(window.stillButtons().map((b) => [window.stillName(b), Math.round(b.getBoundingClientRect()[b.closest('[data-title-end]') ? 'right' : 'left'])]));
    const words = (el, to) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n = w.nextNode(), was = n.nodeValue; n.nodeValue = to; return () => { n.nodeValue = was; }; };
    const badge = q('[data-remote-badge]'), start = at(), out = [];
    const put = {
        'a longer name': () => words(badge.querySelector('[title*="REMOTE"]'), 'REMOTE - the workstation in the back office of the second floor'),
        'a short name': () => words(badge.querySelector('[title*="REMOTE"]'), 'REMOTE - pc'),
        'a count': () => words(q('[data-action="agent-mail"]'), 'Agents 3'),
        'the update of the host': () => { const s = document.createElement('span'); s.textContent = 'Update available'; s.className = 'shrink-0 whitespace-nowrap max-2xl:hidden'; (q('[data-action="host-menu"]') ?? badge.querySelector('[title*="REMOTE"]').parentElement).append(s); return () => s.remove(); },
        // Messages from other workstations come into the room of the name, or to the inbox where there is none.
        'what comes from outside': () => { const room = q('[data-title-name-room]'); if (!room) return () => {}; const s = document.createElement('span'); s.textContent = 'scout on another workstation -> atlas'; s.className = 'shrink-0 overflow-hidden whitespace-nowrap px-1'; room.prepend(s); return () => s.remove(); },
        'no update is due': () => { const u = q('[data-action="the update"]'); u.style.display = 'none'; return () => { u.style.display = ''; }; },
        'the flow ends': () => { const f = q('[data-flow-pills]'); f.style.display = 'none'; return () => { f.style.display = ''; }; },
    };
    for (const [what, draw] of Object.entries(put)) {
        const undo = draw(); window.dispatchEvent(new Event('resize')); await frame();
        const now = at();
        out.push({ what, moved: Object.keys(start).filter((k) => now[k] !== start[k] && !(what === 'no update is due' && k === 'the update') && !(what === 'the flow ends' && /flow/i.test(k))).map((k) => `${k} ${start[k]} -> ${now[k]}`), out: [...document.querySelectorAll('[data-title-bar] button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1; }).length });
        undo(); await frame();
    }
    return out;
};
/** Every button that stood in two places, and every moment in which Disconnect stood where another button had stood. */
function moves(log) {
    const places = new Map(), moved = [], onto = [];
    for (const { ms, at, says } of log) for (const [name, [left, right, top, end]] of Object.entries(at)) {
        // A button may be longer at the end that no neighbour is counted from.
        const was = places.get(name), edge = end ? right : left;
        if (was && (was.edge !== edge || was.top !== top)) moved.push(`${name} ${was.edge},${was.top} -> ${edge},${top} at ${ms} ms (${says})`);
        places.set(name, { edge, top });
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
/** The widest and the narrowest, and where its room changes; 384 is a window of 480 at a zoom of 1.25. */
async function pictures(g, p, name) {
    for (const width of [...WIDTHS, 384]) for (const to of ['light', 'dark']) { await p.size(width, 900); await look(g, p, to); await sleep(500); await p.shot(join(OUT, `${name}-${width}-${to}.png`)); }
    await p.size(1440, 900); await sleep(400);
}

try {
    const now = Date.now(), claude = 'account_legacy_claude';
    const seed = ({ home, genieHome, runtime }) => {
        writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude }, accounts: [['claude', 'Main', 'main@example.invalid', 'max'], ['codex', 'Account 1', null, null]].map(([provider, label, email, plan]) => ({ id: `account_legacy_${provider}`, provider, legacy: true, label, labelEdited: true, home: join(home, `.${provider}`), identity: { name: null, email, plan }, createdAt: new Date(now).toISOString() })) }));
        const windows = [{ window: '5h', usedPct: 38, leftPct: 62, resetsAtMs: now + 4 * 3_600_000, over: false }];
        writeFileSync(join(genieHome, 'headroom-board.json'), JSON.stringify({ format: 2, readings: [{ source: { provider: 'claude', accountId: claude }, runId: 'seed', room: { plan: null, ...windows[0], windows } }] }));
    };
    const g = live = await twoGenies({ out: OUT, say, host: { seed }, grant: { cap: 'control', scope: ['host:all'] }, second: { grant: { cap: 'control', scope: ['host:all'] } } });
    g.state.grant = { cap: 'control', scope: ['host:all'] };
    await g.host.start(); await g.viewer.start(); await g.second.start();
    await closeWhatsNew((expression) => g.viewer.page.evaluate(expression));

    // 1. NEW CONNECTIONS, each pressed once in its first second.
    const bad = { press: [], moved: [], onto: [] };
    let remote = null;
    for (let n = 0; n < ROUNDS; n += 1) {
        const width = DIALED[n % DIALED.length], wait = n < 6 ? 0 : Math.round(Math.random() * 1_000);
        remote = await g.dial();
        await uncover(g.viewer, remote);
        await remote.size(width, 900);
        await remote.evaluate(NAMED); await remote.evaluate(RECORD);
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
    // A flow that runs there for as long as this does, and an update that is due, drawn in as the bar draws it.
    const startFlow = (name) => g.host.page.evaluate(async (workspaceId, called) => {
        const a = (window.genieTest ?? window.genie).features, document = { $schema: 'https://particle.academy/schemas/workflow/v1.json', version: 1, graph: {
            nodes: [{ id: 'start', kind: '@particle-academy/manual_trigger', position: { x: 0, y: 0 }, config: {} }, { id: 'wait', kind: '@particle-academy/wait', position: { x: 240, y: 0 }, config: { mode: 'duration', duration: '1h' } }],
            edges: [{ id: 'start-wait', source: 'start', target: 'wait' }] } };
        const saved = (await a.act({ kind: 'flows.saveGraph', workspaceId, name: called, document }))?.flows?.saved;
        if (saved?.ok) await a.act({ kind: 'flows.runNow', flowId: saved.flowId });
        return saved ?? null;
    }, WORKSPACE, name);
    // A flow runs only in a workspace that is trusted.
    await g.host.page.evaluate(async (id) => { const w = window.genieTest ?? window.genie, path = (await w.snapshot()).workspaces.find((x) => x.id === id).path; await w.features.act({ kind: 'workspace.trust', workspaceId: id, workspacePath: path }); return true; }, WORKSPACE);
    const flow = await startFlow('Weekly report of the whole garden');
    await startFlow('Second one, of the back office');
    const runs = () => g.host.page.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => JSON.stringify((d.flows?.flows ?? d.flows ?? []).map?.((f) => ({ name: f.name, held: f.held, inFlight: f.inFlight, runs: f.runs })) ?? null).slice(0, 900)));
    check(flow?.ok === true && await has(remote, '[data-title-bar] [data-flow-stop]', 20_000) === true, '2b-CONTROL-a-flow-runs-there', `${JSON.stringify(flow)} ${await runs()}`);
    const taken = await buttonsFollow(remote); await remote.evaluate(NAMED);
    /** As wide as that; the window's own buttons are smaller for a page that is zoomed. */
    const wide = async (width) => {
        if (taken !== null) await remote.evaluate((own) => { const api = navigator.windowControlsOverlay, high = api.getTitlebarAreaRect().height; api.getTitlebarAreaRect = () => new DOMRect(0, 0, window.innerWidth - own, high); return true; }, width === 384 ? Math.round(taken / 1.25) : taken);
        await remote.size(width, 900); await sleep(900);
    };
    await remote.evaluate(() => {
        const b = document.createElement('button'); b.type = 'button'; b.setAttribute('data-action', 'the update'); b.setAttribute('aria-label', 'Update');
        b.className = 'flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--primary)]/15 px-2 py-0.5 text-[11px] font-medium text-[var(--primary)]'; b.textContent = 'U';
        document.querySelector('[data-title-end]').prepend(b); return true;
    });
    /** How wide each part is where nothing is cut, and the account with fewer words: what core/title-fit.ts counts with. */
    await wide(2400);
    const sizes = await remote.evaluate(async () => {
        const end = document.querySelector('[data-title-end]'), of = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? Math.round(r.width * 10) / 10 : null; };
        const all = () => ({ mark: of('[data-title-bar] [data-nav="genie://dashboard"]'), word: of('[data-title-word]'), version: of('[data-running-version], [data-version-room]'), opens: of('[data-action="whats-new"]'), icons: of('[data-title-icons]'), name: of('[data-title-workspace]'), flows: of('[data-flow-pills]'), pill: of('[data-flow-pill]'), stop: of('[data-flow-stop]'), more: of('[data-flow-more]'), account: of('[data-title-account-pills]'), update: of('[data-action="the update"]'), chip: of('[data-workstation-health]'), badge: of('[data-remote-badge]'), host: of('[data-remote-badge] [title*="REMOTE"]'), says: of('[data-remote-badge] [data-remote-says]'), menu: of('[data-action="host-menu"]'), agents: of('[data-action="agent-mail"]'), control: of('[data-remote-control]'), disconnect: of('[data-action="disconnect-host"]') });
        const whole = all(), was = end.getAttribute('data-tight'), at = {};
        for (const t of ['names words small', 'names words small figures']) { end.setAttribute('data-tight', t); await new Promise((r) => setTimeout(r, 300)); at[t] = of('[data-title-account-pills]'); }
        end.setAttribute('data-tight', was);
        // The words of an update of the host, in the button as it is drawn.
        const words = {}; for (const [what, text, font] of [['Update available', 'Update available', 'sans'], ['Second Person is driving', 'Second Person is driving', 'sans'], ['nobody is driving', 'nobody is driving', 'sans'], ['studio', 'studio', 'mono']]) { const s = document.createElement('span'); s.className = `absolute whitespace-nowrap text-[11px] font-${font}`; s.textContent = text; document.querySelector('[data-remote-badge]').append(s); words[what] = Math.round(s.getBoundingClientRect().width * 10) / 10; s.remove(); }
        return { whole, account: at, words };
    });
    say(`  WIDTHS ${JSON.stringify(sizes)}`);
    if (process.env.MEASURE === '1') { await over(); }
    const read = async () => { await remote.evaluate(TITLE_BAR_AT_REST); return remote.evaluate(READ_TITLE_BAR); };
    for (const width of [...WIDTHS, 384]) {
        await wide(width);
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
        const log = await remote.evaluate(() => window.stillSeen.log), seen = moves(log), names = [...new Set(log.flatMap((l) => Object.keys(l.at)))];
        check(['Search', 'GApps', 'DoNotDisturb', 'AgentInbox', 'account claude', 'the update', 'agent-mail', 'take-control', 'disconnect-host'].every((n) => names.includes(n)) && (names.includes('the flow') ? names.includes('Stop of the flow') : width === 384 && names.some((n) => /^[0-9]+ flows · /.test(n))), `3-CONTROL-every-button-is-watched-${width}`, names.join(', '));
        check(steps.every((s) => s.endsWith(':yes')), `3-CONTROL-control-really-changed-${width}`, steps.join(', '));
        check(seen.moved.length === 0, `3b-no-button-moves-when-control-changes-${width}`, seen.moved.join('; '));
        check(seen.onto.length === 0, `3c-Disconnect-stays-off-the-others-places-${width}`, seen.onto.join('; '));
        const edge = await remote.evaluate(() => { const bar = document.querySelector('[data-title-bar]'), end = document.querySelector('[data-title-end]').getBoundingClientRect(); return { over: document.documentElement.scrollWidth - innerWidth, out: [...bar.querySelectorAll('button')].filter((b) => { const r = b.getBoundingClientRect(); return getComputedStyle(b).visibility === 'visible' && r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); }).length, end: [Math.round(end.left), Math.round(end.right)] }; });
        check(edge.over <= 0 && edge.out === 0, `3d-nothing-runs-out-${width}`, JSON.stringify(edge));
    }
    // 3g. NOTHING LIES OVER ANYTHING ELSE, with all of that in the bar, whoever has control; and who has it is there to read where there is room.
    if (!(await state(remote))?.driving) await remote.evaluate(() => window.genieTestRemote.takeBaton({ force: true }).then(() => true));
    await until_(remote, (s) => s.driving);
    await pictures(g, remote, '2b-a-flow-and-an-update');
    for (const who of ['this window', 'somebody else']) {
        if (who === 'somebody else') { await other.evaluate(() => window.genieTestRemote.takeBaton({ force: true }).then(() => true, String)); await until_(remote, (s) => !s.driving && s.driver !== null); }
        for (const width of [...WIDTHS, 384]) {
            await wide(width);
            const bar = await read();
            check(titleBarWhole(bar), `3g-all-of-it-is-whole-${width}-${who.replace(' ', '-')}`, JSON.stringify(bar));
            const few = await remote.evaluate(() => document.querySelector('[data-flow-stop]') === null);
            if (few) { await click(remote, '[data-flow-more]'); check(await has(remote, '[role="dialog"] [data-flow-stop]', 5_000), `3h-the-flows-are-behind-one-button-${width}`); }
            const stop = await remote.evaluate(() => { const b = document.querySelector('[data-flow-stop]'), r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return b.contains(hit) ? 'Stop' : hit?.closest('[data-action]')?.getAttribute('data-action') ?? hit?.tagName ?? null; });
            check(stop === 'Stop', `3h-the-flow-can-be-stopped-${width}-${who.replace(' ', '-')}`, stop);
            if (few) { await remote.shot(join(OUT, `2c-the-flows-behind-one-button-${width}-${who === 'this window' ? 'dark' : 'light'}.png`)); await click(remote, '[data-flow-more]'); await sleep(300); }
            // Read as it is drawn: what is hidden or cut is not said.
            const said = await remote.evaluate(() => [...document.querySelectorAll('[data-remote-says]')].filter((e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility === 'visible').map((e) => ({ text: e.innerText, cut: e.scrollWidth > e.clientWidth })));
            // The window that it was taken from is told that.
            const want = who === 'this window' ? /^you are driving$/ : /^Second Person (is driving|took control)$/;
            // By the widths: side by side with all the rest at 1440, and in the second row at 1024. Else who has it is in the button.
            if (width === 1440 || width === 1024 || who === 'this window') check(said.some((s) => want.test(s.text) && !s.cut), `3i-who-has-control-is-there-to-read-${width}-${who.replace(' ', '-')}`, JSON.stringify(said));
            else check((await remote.evaluate(() => { const b = document.querySelector('[data-action="take-control"]'); return b !== null && b.title === b.getAttribute('aria-label') ? b.title : ''; })) === 'Take control from Second Person', `3i-who-has-control-is-in-the-buttons-tooltip-${width}`);
        }
    }
    // 3e. WHAT ELSE MAY COME INTO THE BAR, drawn into the real window: a longer name, a count, the host's update, one more chip.
    for (const width of [...WIDTHS, 384]) {
        await wide(width);
        const seen = await remote.evaluate(LATER);
        say(`  ${width} px: ${JSON.stringify(seen)}`);
        check(seen.every((s) => s.moved.length === 0) && seen.length === 7, `3e-nothing-that-comes-later-moves-a-button-${width}`, seen.filter((s) => s.moved.length).map((s) => `${s.what}: ${s.moved.join(', ')}`).join(' | '));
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
    check(await remote.evaluate(() => document.activeElement?.getAttribute('data-action') ?? null) === 'retry-connect', '5a-the-focus-is-on-Connect-again');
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
