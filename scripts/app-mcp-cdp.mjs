#!/usr/bin/env node
/**
 * THE MCP SERVERS OF A WORKSPACE'S APPS, GIVEN TO ONE AGENT (Tynn #1033), in the built app. On a TEST MACHINE, never a desktop.
 *   node scripts/app-mcp-cdp.mjs [out-dir]   (the `app-mcp` row of linux.sh and windows.ps1)
 *
 * A lived-in workspace with sites and a background process of its own, some of which serve MCP (scripts/app-mcp-stub-app.mjs):
 *   the person     adds what was found with one press, is refused what is not local or carries a key, switches one off, removes one
 *   the agent      says itself which tools it has (scripts/app-mcp-stub-claude.mjs; what the stand-in Codex was handed is asked here):
 *                  those of what is on, none of what is off or removed, and another agent none
 *   another port   the site comes back on another port after Genie was started again: reached there; not running: the agent starts
 *   the default    asks the person for its own agent's server, whose card says it all; a no changes nothing, a yes gives it
 * `### app-mcp <check>=PASS|FAIL`, then `### app-mcp=`.
 */
import { spawn } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, gone, hostPid, killHard, launch, makeHome, sleep, until, whyOf } from './crash-cdp-lib.mjs';
import { AGENTS, seedLivedIn, SHOP, TABS } from './lived-in/world.mjs';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; it runs only on CI or a test machine'); process.exit(2); }

const PORT = 9661, INSPECT = 9662, OUT = resolve(process.argv[2] ?? 'ci-out/app-mcp');
mkdirSync(OUT, { recursive: true });
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### app-mcp ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700)}`}`); if (!ok) failures.push(name); return Boolean(ok); };

const h = makeHome('app-mcp'), apps = new Map(), RECORD = join(tmpdir(), 'genie-stub-codex-record-servers');
let app = null, ending = false;
setTimeout(() => { check(false, 'the-12-min-cap'); void finish(); }, 12 * 60_000).unref();
/** Genie and its host ended at once, as a power cut does; the home stays. */
async function endGenie() { for (const pid of [app?.child?.pid, hostPid(h)].filter((p) => Number.isInteger(p))) { killHard(pid); if (!(await gone(pid, 10_000))) check(false, 'z-everything-started-is-ended', String(pid)); } }
async function finish() {
    if (ending) return;
    ending = true;
    for (const [from, to] of [[h.hostLog, 'genie-host.log'], [h.lifecycle, 'lifecycle.log'], [join(h.root, 'bin', 'answers.jsonl'), 'answers.jsonl']]) { try { if (existsSync(from)) copyFileSync(from, join(OUT, to)); } catch { /* held */ } }
    await endGenie();
    for (const child of apps.values()) child.kill();
    rmSync(RECORD, { force: true });
    try { rmSync(h.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* the VM is deleted anyway */ }
    console.log(`### app-mcp=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
    process.exit(failures.length === 0 ? 0 : 1);
}

/** So many free ports, each another: they are held until all are there. */
const freePorts = async (count) => {
    const held = [];
    for (let i = 0; i < count; i += 1) held.push(await new Promise((ok, no) => { const s = createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => ok(s)); }));
    const ports = held.map((s) => s.address().port);
    await Promise.all(held.map((s) => new Promise((ok) => s.close(ok))));
    return ports;
};
const serve = (name, port, ...more) => { const child = spawn(process.execPath, [join(h.root, 'bin', 'app-mcp-stub-app.mjs'), '--port', String(port), ...more], { stdio: 'ignore', windowsHide: true }); apps.set(name, child); return until(() => fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok), 10_000, 100); };
const lines = (file) => { try { return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)); } catch { return []; } };

try {
    const { shop } = seedLivedIn(h), bin = join(h.root, 'bin');
    for (const file of ['app-mcp-stub-app.mjs', 'app-mcp-stub-claude.mjs']) copyFileSync(resolve('scripts', file), join(bin, file));
    chmodSync(join(bin, 'app-mcp-stub-claude.mjs'), 0o755);
    h.env.GENIE2_CLAUDE_BINARY = join(bin, 'app-mcp-stub-claude.mjs');
    rmSync(RECORD, { force: true }); writeFileSync(RECORD, '', { mode: 0o600 });

    // ── THE APPS OF THE WORKSPACE ──
    const NAMES = ['admin', 'moved', 'pages', 'stock', 'prices', 'ledger'], free = await freePorts(NAMES.length), ports = Object.fromEntries(NAMES.map((name, i) => [name, free[i]]));
    const site = (name, hostPort) => ({ repo: '', runMode: 'host', kind: 'http', enabled: true, name, genName: `${name}.gen`, hostPort });
    const manifest = join(shop, 'project.json'), base = JSON.parse(readFileSync(manifest, 'utf8'));
    const sitesAt = (admin) => writeFileSync(manifest, `${JSON.stringify({ ...base, sites: { shopadminaaaaaaa: site('shop-admin', admin), cataloguepagesaa: site('catalogue-pages', ports.pages), stockroomaaaaaaa: site('stock-room', ports.stock) } }, null, 2)}\n`);
    sitesAt(ports.admin);
    await serve('admin', ports.admin);
    await serve('pages', ports.pages, '--none');
    await serve('ledger', ports.ledger, '--locked');

    let cdp, page;
    const open = async (label) => {
        app = launch(h, { port: PORT, inspect: INSPECT, label });
        ({ cdp } = await attach({ port: PORT, inspect: INSPECT, label }));
        page = async (fn, ...args) => {
            const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
            if (f.error || f.result.exceptionDetails) throw new Error(JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400));
            return f.result.result.value;
        };
        await closeWhatsNew((expression) => cdp.evaluate(expression));
        if (!(await until(() => page(() => window.genieTest.snapshot().then((s) => s?.agents?.length > 9)), 60_000, 300))) throw new Error('the agents were not read');
        await page(() => window.genieTest.features.act({ kind: 'settings.set', key: 'do_not_disturb', value: true }).then(() => true));
    };
    const act = (action) => page((a) => window.genieTest.features.act(a).then((r) => r ?? { ok: true }, (e) => ({ ok: false, reason: String(e) })), action);
    const size = async ([width, height]) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(600); };
    const look = async (to) => { await act({ kind: 'settings.set', key: 'theme', value: to }); await sleep(500); };
    const shot = async (name) => { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2, button: 'none' }); await sleep(300); const s = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.result.data, 'base64')); };
    const has = (sel) => page((s) => document.querySelector(s) !== null, sel);
    const words = (sel) => page((s) => document.querySelector(s)?.textContent ?? null, sel);
    const there = async (sel, ms = 20_000) => { if (!(await until(() => has(sel), ms, 150))) throw new Error(`${sel} did not come`); };
    /** A real click in the middle of it, once nothing covers it there. */
    async function press(sel) {
        const at = await until(() => page((s) => {
            const el = [...document.querySelectorAll(s)].at(-1);
            if (!el || el.disabled) return null;
            el.scrollIntoView({ block: 'center' });
            const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, sel), 15_000, 150);
        if (!at) throw new Error(`${sel} cannot be clicked`);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
    const goTo = (route) => page((to) => { window.location.hash = to; return true; }, `#${route}`);
    const sites = () => page(() => window.genieTest.features.snapshot().then((d) => (d.hosting?.sites ?? []).map((s) => ({ id: s.id, host: s.host, state: s.state, port: s.port ?? null }))));
    async function siteUp(host) {
        return until(async () => {
            const s = (await sites()).find((one) => one.host === host);
            if (s && (s.state === 'running' || s.state === 'external')) return s;
            if (s && s.state !== 'starting') await act({ kind: 'hosting.startSite', siteId: s.id });
            return null;
        }, 60_000, 1_500);
    }

    // ── AS AN AGENT SEES IT ──
    const detail = (id) => page((a) => window.genieTest.agentDetail(a).then((d) => ({ running: d?.session?.running === true, appMcp: d?.agent?.appMcp ?? null, mcpOff: d?.agent?.mcpOff ?? [] })), id);
    async function startAgain(agent) {
        await page((id) => { window.genieTest.agents.restart(id, 'graceful'); return true; }, agent.id);
        await sleep(1_500);
        if (!(await until(async () => (await detail(agent.id)).running, 60_000, 500))) throw new Error(`${agent.name} did not start: ${await whyOf(cdp, agent.id)}`);
    }
    const answers = (label) => lines(join(bin, 'answers.jsonl')).find((a) => a.label === label) ?? null;
    async function say(agent, label, text, ms = 60_000) {
        await page((id, t) => { void window.genieTest.prompt(id, t); return true; }, agent.id, text);
        return until(() => answers(label), ms, 300);
    }
    let asked = 0;
    /** Its own word on the tools it has, after a new start. */
    async function toolsOf(agent, fresh = true) {
        if (fresh) await startAgain(agent);
        const label = `tools-${(asked += 1)}`, got = await say(agent, label, `TOOLS ${label}`);
        return got?.servers ?? null;
    }
    const tools = (servers, name) => servers?.[name]?.tools ?? null;

    await open('first');
    await size([1440, 900]); await look('dark');
    check(await page((id, tabs) => window.genieTest.workspaces.setSetting(id, 'workspace_tabs', tabs).then((r) => r?.ok === true), SHOP, JSON.stringify(TABS)), 'CONTROL-the-workspace-has-tabs-of-its-own');
    await act({ kind: 'workspace.trust', workspaceId: SHOP, workspacePath: shop });
    const BOSS = AGENTS.busy, WRITER = AGENTS.reviewer, OTHER = AGENTS.restarted, CODEX = AGENTS.waits;
    await page((ws, id) => window.genieTest.workspaces.setDefaultAgent(ws, id).then(() => true), SHOP, BOSS.id);
    check(await siteUp('shop-admin.gen') && await siteUp('catalogue-pages.gen'), 'CONTROL-two-sites-are-up', await sites());
    const node = process.execPath.replaceAll(String.fromCharCode(92), '/'), stub = join(bin, 'app-mcp-stub-app.mjs').replaceAll(String.fromCharCode(92), '/');
    for (const [name, port, more] of [['price-service', ports.prices, ' --tool price_of']]) {
        const made = await act({ kind: 'hosting.createProcess', workspaceId: SHOP, workspacePath: shop, name, command: `"${node}" "${stub}" --port ${port}${more}`, restart: 'on-failure' });
        check(await until(() => fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok), 30_000, 300), `CONTROL-the-process-${name}-runs`, made);
    }

    // ── THE PERSON, in the agent's settings ──
    const APPS = '[data-rail="app-mcp"]', mine = (name) => `${APPS} [data-app-mcp="${name}"]`, offer = (name) => `${APPS} [data-app-mcp-offer="${name}"]`;
    const settings = async (agent) => {
        await goTo(`genie://agent/${agent.id}?tab=settings`);
        await there('[data-settings-tab="mcp"]'); await press('[data-settings-tab="mcp"]');
        await there(`${APPS}[data-app-mcp-looked]`);
    };
    await settings(WRITER);
    check(await until(() => has(`${offer('shop-admin')} [data-action="app-mcp-add"]`), 15_000, 300) && await has(`${offer('price-service')} [data-action="app-mcp-add"]`), 'what-serves-mcp-here-is-found', await words(APPS));
    check((await words(`${APPS} [data-app-mcp-silent]`))?.includes('catalogue-pages.gen'), 'what-serves-none-is-named', await words(`${APPS} [data-app-mcp-silent]`));
    await page((s) => { document.querySelector(s).scrollIntoView({ block: 'center' }); return true; }, APPS);
    await shot('1-found-1440');

    await press(`${offer('shop-admin')} [data-action="app-mcp-add"]`);
    check(await until(() => has(mine('shop-admin')), 15_000, 200), 'one-press-adds-it');
    await press(`${offer('price-service')} [data-action="app-mcp-add"]`);
    check(await until(() => has(mine('price-service')), 15_000, 200), 'and-the-other');
    check(await until(async () => (await has(`${mine('shop-admin')} [data-app-mcp-state="answers"]`)) && !(await has(offer('shop-admin'))), 15_000, 200), 'it-is-running-and-no-longer-offered');
    const type = async (text) => {
        await press(`${APPS} [data-field="app-mcp-url"]`);
        await page((s) => { document.querySelector(s).select(); return true; }, `${APPS} [data-field="app-mcp-url"]`);
        await cdp.send('Input.insertText', { text });
        await press(`${APPS} [data-action="app-mcp-add-address"]`);
        await sleep(1_200);
    };
    for (const [name, text, why] of [['not-local', 'https://mcp.example.com/mcp', 'Only an address on this computer'], ['with-a-key', `http://127.0.0.1:${ports.ledger}/mcp?token=example`, 'with a key in it']]) {
        await type(text);
        check((await page(() => document.body.innerText)).includes(why) && (await detail(WRITER.id)).appMcp?.length === 2, `an-address-${name}-is-refused-in-words-and-not-kept`, await detail(WRITER.id));
        await shot(`2-refused-${name}-1440`);
    }
    await type('https://shop-admin.gen/other');
    check(await until(() => has(mine('shop-admin-2')), 15_000, 200) && (await words(mine('shop-admin-2')))?.includes('shop-admin.gen/other'), 'a-second-address-of-one-site-gets-a-name-of-its-own', await words(APPS));
    await press(`${mine('shop-admin-2')} [data-action="app-mcp-remove"]`);
    await until(async () => !(await has(mine('shop-admin-2'))), 10_000, 200);
    await type('https://stock-room.gen/mcp');
    check(await until(() => has(`${mine('stock-room')} [data-app-mcp-state="silent"]`), 15_000, 200), 'a-site-whose-app-does-not-answer-says-so', await words(APPS));
    await act({ kind: 'hosting.stopSite', siteId: (await sites()).find((s) => s.host === 'stock-room.gen')?.id });
    await until(async () => (await sites()).find((s) => s.host === 'stock-room.gen')?.state === 'stopped', 15_000, 300);
    await press(`${APPS} [data-action="app-mcp-look"]`);
    check(await until(() => has(`${mine('stock-room')} [data-app-mcp-state="not-running"]`), 15_000, 200), 'a-site-that-does-not-run-is-kept-and-says-so', await words(APPS));
    check((await words(`${mine('stock-room')} [data-app-mcp-about]`))?.includes('the agent starts without this server'), 'and-what-that-means-is-on-the-page', await words(mine('stock-room')));
    await press(`${mine('price-service')} [role="switch"]`);
    check(await until(async () => (await detail(WRITER.id)).mcpOff.includes('price-service'), 10_000, 200), 'one-is-switched-off');
    for (const [theme, width, high] of [['dark', 1440, 900], ['dark', 480, 900], ['light', 1440, 900], ['light', 480, 900]]) {
        await look(theme); await size([width, high]);
        await settings(WRITER);
        await there(`${mine('shop-admin')} [data-app-mcp-state]`);
        await page((s) => { document.querySelector(s).scrollIntoView({ block: 'start' }); return true; }, APPS);
        const over = await page((s) => { const box = document.querySelector(s); return [...box.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > innerWidth + 1 || b.left < -1); }).length; }, APPS);
        check(over === 0, `nothing-runs-out-of-the-window-${theme}-${width}`, String(over));
        await shot(`3-added-off-not-running-${theme}-${width}`);
    }
    await look('dark'); await size([1440, 900]);

    // ── THE AGENT'S SIDE ──
    let got = await toolsOf(WRITER);
    check(Array.isArray(tools(got, 'genie')) && tools(got, 'genie').length > 10, 'CONTROL-the-agent-has-genie', String(tools(got, 'genie')?.length));
    check(JSON.stringify(tools(got, 'shop-admin')) === '["shop_ping"]', 'claude-has-the-tools-of-the-app-that-is-on', got && Object.keys(got));
    check(got && !('price-service' in got), 'and-nothing-of-the-one-that-is-off');
    check(got && !('stock-room' in got), 'the-site-that-does-not-run-is-left-out-and-the-agent-started');
    got = await toolsOf(OTHER);
    check(got && !('shop-admin' in got) && Array.isArray(tools(got, 'genie')), 'another-agent-of-the-workspace-has-none', got && Object.keys(got));

    const given = async (agent) => {
        const before = lines(RECORD).length;
        await startAgain(agent);
        const last = await until(() => { const all = lines(RECORD); return all.length > before ? all.at(-1) : null; }, 30_000, 300);
        const s = last?.servers?.['shop-admin'];
        if (!s?.enabled) return null;
        const res = await fetch(s.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
        return (await res.json()).result.tools.map((t) => t.name);
    };
    check((await given(CODEX)) === null, 'CONTROL-codex-is-handed-none-before');
    check((await page((id) => window.genieTest.agents.setAppMcp(id, { add: { site: 'shop-admin' } }), CODEX.id)).ok === true, 'codex-is-given-it');
    check(JSON.stringify(await given(CODEX)) === '["shop_ping"]', 'codex-is-handed-it-with-its-tools');

    // ── ANOTHER PORT, after Genie was started again ──
    await endGenie();
    apps.get('admin').kill();
    await serve('admin', ports.moved);
    sitesAt(ports.moved);
    await sleep(1_000);
    await open('second');
    await size([1440, 900]);
    const moved = await siteUp('shop-admin.gen');
    check(moved?.port === ports.moved, 'CONTROL-the-site-is-on-another-port', moved ?? 'none');
    got = await toolsOf(WRITER);
    check(JSON.stringify(tools(got, 'shop-admin')) === '["shop_ping"]' && got['shop-admin'].url.includes(`:${ports.moved}/`), 'the-agent-reaches-it-there', got?.['shop-admin'] ?? 'none');
    await settings(WRITER);
    await press(`${mine('shop-admin')} [data-action="app-mcp-remove"]`);
    check(await until(async () => !(await has(mine('shop-admin'))), 10_000, 200), 'it-is-removed-in-the-settings');
    got = await toolsOf(WRITER);
    check(got && !('shop-admin' in got) && Array.isArray(tools(got, 'genie')), 'removed-the-agent-no-longer-has-it', got && Object.keys(got));

    // ── THE DEFAULT AGENT ──
    await page((id) => window.genieTest.agents.setAutoApprove(id, true).then(() => true), BOSS.id);
    await startAgain(BOSS);
    let n = 0;
    const calls = async (name, args, ms) => { const label = `call-${(n += 1)}`; return say(BOSS, label, `CALL ${label} ${JSON.stringify({ name, arguments: args })}`, ms); };
    const waiting = (text) => page((t) => window.genieTest.snapshot().then((d) => (d.deckItems ?? []).find((i) => JSON.stringify(i).includes(t)) ?? null), text);
    /** The person opens what waits on that agent, on the Dashboard, and presses. */
    async function answerCard(text, option, picture, before) {
        const item = await until(() => waiting(text), 30_000, 300);
        if (!item) return null;
        await goTo('genie://dashboard');
        const row = `[data-deck-item="${item.id}"]`;
        await there('[data-dashboard-table]');
        if (!(await until(() => has(row), 3_000, 200))) await press(`[data-agent="${BOSS.id}"] [data-waiting-badge]`);
        await there(row);
        const said = await words(row);
        if (picture) await shot(picture);
        await before?.();
        await press(`${row} [data-approval-option="${option}"]`);
        return said;
    }
    const during = async (call, card) => { const answer = call(); const said = await card(); return { answer: await answer, said }; };
    let r = await during(() => calls('createAgent', { name: 'shop-tester', provider: 'claude', instructions: 'Tests the shop.' }), () => answerCard('shop-tester', 'allow'));
    const made = await until(() => page(() => window.genieTest.snapshot().then((s) => s.agents.find((a) => a.name === 'shop-tester') ?? null)), 20_000, 300);
    check(r.answer?.isError === false && made !== null, 'CONTROL-the-default-agent-has-an-agent-made', r.answer?.text ?? 'none');
    r = { answer: await calls('agentMcp', { action: 'list', agent: 'shop-tester' }) };
    check(r.answer?.isError === false && r.answer.text.includes('shop-admin'), 'it-sees-what-the-apps-serve', r.answer?.text ?? 'none');
    const WHY = 'It tests the order pages of the shop';
    const add = () => calls('agentMcp', { action: 'add', agent: 'shop-tester', site: 'shop-admin', why: WHY });
    r = await during(add, () => answerCard(WHY, 'deny', '4-the-default-agent-asks-1440'));
    check(['shop-tester', 'shop-admin', 'shop-admin.gen/mcp', WHY].every((part) => r.said?.includes(part)), 'the-card-names-the-agent-the-server-the-address-and-why', r.said ?? 'none');
    check(r.answer?.isError === true && ((await detail(made.id)).appMcp ?? []).length === 0, 'a-no-changes-nothing', r.answer?.text ?? 'none');
    r = await during(add, () => answerCard(WHY, 'allow'));
    check(r.answer?.isError === false && (await detail(made.id)).appMcp?.[0]?.name === 'shop-admin', 'a-yes-gives-it-and-an-autonomous-agent-was-asked-too', r.answer?.text ?? 'none');
    got = await toolsOf({ ...made, name: 'shop-tester' });
    check(JSON.stringify(tools(got, 'shop-admin')) === '["shop_ping"]', 'its-agent-has-the-tools', got && Object.keys(got));
    check(Array.isArray(tools(got, 'genie')) && !tools(got, 'genie').includes('agentMcp'), 'and-not-the-tool-to-give-itself-more');
    await calls('agentMcp', { action: 'off', agent: 'shop-tester', name: 'shop-admin', why: 'A pause in the tests' });
    check((await detail(made.id)).mcpOff.includes('shop-admin'), 'CONTROL-it-switches-it-off-unasked');
    const AGAIN = 'The tests go on', on = () => calls('agentMcp', { action: 'on', agent: 'shop-tester', name: 'shop-admin', why: AGAIN });
    // The default agent is another one by the time the person says yes.
    const defaultIs = (id) => page((ws, a) => window.genieTest.workspaces.setDefaultAgent(ws, a).then(() => true), SHOP, id);
    r = await during(on, () => answerCard(AGAIN, 'allow', '5-the-card-of-an-on-1440', () => defaultIs(OTHER.id)));
    check(['shop-tester', 'shop-admin', 'shop-admin.gen/mcp', AGAIN].every((part) => r.said?.includes(part)), 'the-card-of-an-on-has-the-address-too', r.said ?? 'none');
    check(r.answer?.isError === true && r.answer.text.includes('no longer') && (await detail(made.id)).mcpOff.includes('shop-admin'), 'no-longer-the-default-agent-its-yes-changes-nothing', r.answer?.text ?? 'none');
    await goTo(`genie://agent/${BOSS.id}`);
    check(await until(() => page(() => document.body.innerText.includes('it came to nothing')), 15_000, 300), 'and-the-person-reads-why-in-that-chat');
    await shot('6-a-yes-that-came-to-nothing-1440');
    await defaultIs(BOSS.id);
    r = await during(on, () => answerCard(AGAIN, 'allow'));
    check(r.answer?.isError === false && !(await detail(made.id)).mcpOff.includes('shop-admin'), 'the-default-agent-again-its-yes-switches-it-on', r.answer?.text ?? 'none');
    r = { answer: await calls('agentMcp', { action: 'remove', agent: 'shop-tester', name: 'shop-admin', why: 'The tests are done' }) };
    check(r.answer?.isError === false && ((await detail(made.id)).appMcp ?? []).length === 0, 'it-takes-it-away-from-its-own-agent-unasked', r.answer?.text ?? 'none');
    r = { answer: await calls('agentMcp', { action: 'add', agent: 'shop-tester', url: 'https://mcp.example.com/mcp', why: WHY }) };
    check(r.answer?.isError === true && r.answer.text.includes('Only an address on this computer'), 'what-is-not-local-is-refused-without-asking', r.answer?.text ?? 'none');
    r = await during(() => calls('agentMcp', { action: 'off', agent: WRITER.name, name: 'stock-room', why: 'It is not needed' }), () => answerCard('It is not needed', 'allow'));
    check(r.said !== null && r.answer?.isError === false && (await detail(WRITER.id)).mcpOff.includes('stock-room'), 'for-an-agent-the-person-made-also-an-off-asks', r.said ?? 'not asked');
    const log = [h.hostLog, h.lifecycle].map((f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } }).join('\n');
    check(log.includes('agent mcp changed') && log.includes(WHY), 'each-change-is-kept-with-why', log.split('\n').filter((l) => l.includes('agent mcp changed')).map((l) => l.slice(0, 200)));
} catch (error) {
    check(false, 'the-row-threw', error instanceof Error ? error.stack ?? error.message : String(error));
    try { const s = app && await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()); console.log(JSON.stringify(s?.map((t) => t.url)).slice(0, 300)); } catch { /* gone */ }
}
await finish();
