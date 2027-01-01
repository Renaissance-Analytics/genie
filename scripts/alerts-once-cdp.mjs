#!/usr/bin/env node
/**
 * Tynn #1841: with several windows of one computer open in Genie, one thing alerts once. Two real Genies on a TEST MACHINE only; the
 * second has two windows of the first open, one over Tynn's relay and one by its address and a PIN.
 *   node scripts/alerts-once-cdp.mjs <out>
 * What is counted in each window is what the page really hands over: a notice to the system (`new Notification`), a sound it starts (an
 * audio element's play, or the chime's audio context), and the small notices it draws. Which window is in front is said by the check.
 *   both behind another app -> one notice, one sound | one in front -> no notice of the system's, one sound, shown in the one in front |
 *   two agents at once -> two | the same agent again -> again | the window that spoke is closed -> the other speaks
 * `### alerts-once <check>=PASS|FAIL`, then `### alerts-once=`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { ADDRESS, standInTailscale } from './stand-in-tailscale.mjs';
import { Page, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/alerts-once');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### alerts-once ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).split('\n').join(' ').slice(0, 600)}`}`); if (!ok) failures.push(name); return ok; };

let live = null, tailnet = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    tailnet?.remove();
    console.log(`### alerts-once=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-12-min-cap'); void over(); }, 12 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

const AGENTS = { atlas: `agent_${'a1b2c3d4'.repeat(4)}`, birch: `agent_${'b1c2d3e4'.repeat(4)}` };

/** Genie's MCP server as one agent has it: with the key that agent was started with. */
function doorOf(name, server) {
    let session = null, calls = 0;
    const post = async (body) => {
        const r = await fetch(server.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...server.headers, Authorization: `Bearer ${server.bearer}`, ...(session ? { 'mcp-session-id': session } : {}) }, body: JSON.stringify(body) });
        const answer = await r.text(), line = answer.split('\n').find((l) => l.startsWith('data:'));
        session ??= r.headers.get('mcp-session-id');
        try { return JSON.parse(line ? line.slice(5) : answer); } catch { return null; }
    };
    return async (tool, args = {}) => {
        if (calls === 0) {
            await post({ jsonrpc: '2.0', id: ++calls, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } } });
            await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
        }
        const said = (await post({ jsonrpc: '2.0', id: ++calls, method: 'tools/call', params: { name: tool, arguments: args } }))?.result?.content?.[0]?.text;
        if (typeof said !== 'string') throw new Error(`${name}: ${tool} gave no answer`);
        return said;
    };
}

/** From here on the page writes down what it hands over, and says that it is in front when the check says so. */
const listen = (p) => p.evaluate(() => {
    const said = window.saidHere = { notices: [], sounds: [], front: false, toasts: [] };
    document.hasFocus = () => said.front;
    window.Notification = new Proxy(window.Notification, { construct: (real, args) => { said.notices.push(`${args[0]} | ${args[1]?.body ?? ''}`); return new real(...args); } });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { said.sounds.push(String(this.src).split('/').at(-1)); return play.call(this); };
    window.AudioContext = new Proxy(window.AudioContext, { construct: (real, args) => { said.sounds.push('chime'); return new real(...args); } });
    new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) for (const t of [...(n.matches('[data-alert-toast]') ? [n] : []), ...n.querySelectorAll('[data-alert-toast]')]) said.toasts.push(t.innerText.replace(/\s+/g, ' ').slice(0, 120)); }).observe(document.documentElement, { childList: true, subtree: true });
    return true;
});

try {
    tailnet = standInTailscale(OUT);
    let record = null, space = null;
    const g = live = await twoGenies({
        out: OUT, say, grant: { cap: 'control', scope: ['host:all'] },
        host: { port: 9507, agents: Object.entries(AGENTS).map(([name, id]) => ({ id, name })), seed: ({ temp, workspace }) => { record = join(temp, 'genie-stub-codex-record-servers'); space = workspace; } },
        viewer: { port: 9508 },
    });
    await g.host.start(); await g.viewer.start();
    const own = g.host.page, relayed = await g.connect();
    const ws = await own.evaluate((id) => (window.genieTest ?? window.genie).snapshot().then((s) => s.agents.find((a) => a.id === id)?.workspaceId ?? null), AGENTS.atlas);
    await own.evaluate((w, at) => window.genieTest.features.act({ kind: 'workspace.trust', workspaceId: w, workspacePath: at }).then(() => true), ws, space);

    // THE SECOND WINDOW OF THE SAME COMPUTER, as Genie opens one: by its address and a PIN.
    await g.viewer.page.evaluate((u) => window.genie.remoteWindows.open(u), ADDRESS);
    const target = await until(async () => (await g.viewer.targets()).find((t) => t.type === 'page' && decodeURIComponent(String(t.url)).includes(`remote=${ADDRESS}`)), 60_000);
    if (!target) throw new Error('the second window did not open');
    const direct = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(direct); await direct.size(1440, 900);
    await own.evaluate(() => (window.genieTest ?? window.genie).features.act({ kind: 'remote.issuePin' }).then(() => true));
    const pin = await until(() => own.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => d.remote?.pin?.code ?? null)), 20_000);
    await uncover(g.viewer, direct);
    for (const [name, value] of [['host', ADDRESS], ['pin', String(pin)], ['label', 'my desk']]) {
        await click(direct, `[data-form="connect-remote"] input[name="${name}"]`);
        await direct.evaluate((n) => { document.querySelector(`[data-form="connect-remote"] input[name="${n}"]`).select(); return true; }, name);
        await direct.send('Input.insertText', { text: value });
    }
    await click(direct, '[data-form="connect-remote"] button[type="submit"]');
    await g.allow();
    for (const p of [relayed, direct]) { await closeWhatsNew((e) => p.evaluate(e)); await p.evaluate(() => { window.location.hash = '#genie://dashboard'; return true; }); }

    const door = {};
    for (const [name, id] of Object.entries(AGENTS)) {
        writeFileSync(record, '');
        await own.evaluate((a) => window.genieTest.agents.restart(a, 'graceful').then(() => true), id);
        const server = await until(() => readFileSync(record, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).servers?.genie).filter((s) => s?.enabled && s.bearer).at(-1) ?? null, 60_000, 200);
        if (!server) throw new Error(`${name} was not given Genie’s MCP server`);
        door[name] = doorOf(name, server);
    }
    // Both are windows of that computer: its two agents, which run now, are in each; the third is this computer's own, which has neither.
    const agentsIn = (p) => p.evaluate((ids) => ids.every((id) => document.querySelector(`[data-agent="${id}"]`) !== null), Object.values(AGENTS)).catch(() => false);
    const both = [await until(() => agentsIn(relayed), 60_000), await until(() => agentsIn(direct), 60_000)];
    check(both.every((b) => b === true), '0-CONTROL-two-windows-of-one-computer-are-open', JSON.stringify(both));
    await sleep(4_000);
    const windows = [['relayed', relayed], ['direct', direct], ['own', g.viewer.page]];
    for (const [, p] of windows) await listen(p);
    /** What each window handed over for what `run` does, by window. */
    const during = async (fronts, run) => {
        for (const [name, p] of windows) if (!p.over) await p.evaluate((front) => { Object.assign(window.saidHere, { notices: [], sounds: [], toasts: [], front }); return true; }, fronts.includes(name));
        await run();
        await sleep(5_000);
        const seen = {};
        for (const [name, p] of windows) if (!p.over) seen[name] = await p.evaluate(() => window.saidHere);
        const sum = (what) => Object.values(seen).reduce((n, s) => n + s[what].length, 0);
        return { seen, notices: sum('notices'), sounds: sum('sounds'), toasts: sum('toasts'), is: words(seen) };
    };
    const done = (agent, handoff) => door[agent]('imDone', { handoff });

    const behind = await during([], () => done('atlas', 'The pictures are made.'));
    console.log(`### MEASURED both behind: ${behind.notices} notices of the system, ${behind.sounds} sounds, ${behind.toasts} small notices`);
    check(behind.seen.own.notices.length + behind.seen.own.sounds.length + behind.seen.own.toasts.length === 0, '1-CONTROL-the-window-of-the-other-computer-says-nothing', behind.is);
    check(behind.notices === 1 && behind.sounds === 1, '1b-both-behind-one-notice-and-one-sound', behind.is);

    const front = await during(['direct'], () => done('atlas', 'The texts are made.'));
    console.log(`### MEASURED one in front: ${front.notices} notices of the system, ${front.sounds} sounds, ${front.toasts} small notices`);
    check(front.notices === 0 && front.sounds === 1, '2-one-is-in-front-no-notice-of-the-system-and-one-sound', front.is);
    check(front.seen.direct.toasts.length === 1 && front.toasts === 1, '2b-and-it-is-shown-in-that-one', front.is);
    await direct.shot(join(OUT, '2-the-one-in-front.png'));

    const two = await during([], () => Promise.all([done('atlas', 'The list is made.'), done('birch', 'The shop is built.')]));
    check(two.notices === 2 && new Set(Object.values(two.seen).flatMap((s) => s.notices)).size === 2, '3-two-agents-at-once-are-two-notices', two.is);
    const again = await during([], async () => { await done('atlas', 'Once.'); await sleep(2_500); await done('atlas', 'Twice.'); });
    check(again.notices === 2 && again.sounds === 2, '4-the-same-agent-twice-is-two', again.is);

    // The one that spoke goes, and the other one does it.
    const speaker = Object.entries(again.seen).find(([, s]) => s.sounds.length > 0)?.[0] ?? 'relayed', p = windows.find(([name]) => name === speaker)[1];
    p.over = true;
    await p.send('Page.close', {}).catch(() => {});
    await sleep(2_000);
    const left = await during([], () => done('birch', 'The last one.'));
    check(left.notices === 1 && left.sounds === 1, `5-without-${speaker}-the-other-says-it`, left.is);
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
