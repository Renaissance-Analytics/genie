#!/usr/bin/env node
/**
 * WHILE GENIE STOPS, NOTHING MOVES (Tynn #1535), with the published Claude Code and a real model. A Linux test machine only, one whose
 * job asked for the Claude API (claude=1). The wait before a quit and before an update is the same one; this quits.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/update-hold-cdp.mjs [out-dir]
 *
 *   1  three agents: cedar idle; atlas, its reply over, with a helper at work; boreas in the middle of a command of its own
 *   2  Genie is told to quit. cedar hears nothing, atlas is stopped after 20 seconds at the most, only boreas is waited for, to its end
 *      and a Node install pressed meanwhile is held at its button, cancelled, and pressed again
 *   3  a message to atlas meanwhile is kept, and reaches it once after Genie is started again; the Node install is named, until its Dismiss is clicked
 * Exit 0 all proven, 1 not, 2 not a machine for it.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, has } from './cdp-hands.mjs';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, check, cleanQuit, failures, gone, hostPid, killHard, launch, makeHome, readOr, sleep, step, until, whyOf } from './crash-cdp-lib.mjs';
import { TOKEN_FILE, installClaude, writeRealClaude } from './real-claude.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' || process.platform !== 'linux' || !existsSync(TOKEN_FILE)) {
    console.error('update-hold-cdp asks a real model through the real app: a Linux test machine whose job asked for the Claude API (claude=1)');
    process.exit(2);
}
const OUT = resolve(process.argv[2] ?? 'ci-out/update-hold-1535'), PORT = 9553, INSPECT = 9554;
mkdirSync(OUT, { recursive: true });
const h = makeHome('update-hold');
for (const name of Object.keys(h.env)) if (/^(ANTHROPIC|CLAUDE)_/i.test(name)) delete h.env[name];
const file = (name) => join(h.ws, name);
writeFileSync(file('steps.sh'), 'for n in $(seq 1 "$2"); do echo "$n" >> "$1"; sleep 1; done\n');
const count = (name) => readOr(file(name)).split('\n').filter(Boolean).length;
const KEPT = 'Write the one word KEPT into the file kept.txt with one Bash call. Then end your turn.';

let app = null, cdp = null, inspector = null, code = 1;
try {
    step('0', 'the published Claude Code, installed for this run only');
    h.env.GENIE2_CLAUDE_BINARY = writeRealClaude({ file: join(h.root, 'claude'), program: installClaude(join(h.root, 'cli')) });
    const inPage = async (fn, ...args) => {
        const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(`the page: ${JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400)}`);
        return f.result.result.value;
    };
    const open = async (label) => {
        app = launch(h, { port: PORT, inspect: INSPECT, label });
        ({ cdp, inspector } = await attach({ port: PORT, inspect: INSPECT, label }));
        await closeWhatsNew((expression) => cdp.evaluate(expression));
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    };
    const shot = async (name) => { const s = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.result.data, 'base64')); console.log(`  picture ${name}.png`); };
    const send = (id, text) => inPage((agent, words) => window.genieTest.prompt(agent, words), id, text);
    const show = (id) => inPage((agent) => { window.location.hash = `#genie://agent/${agent}?tab=stream`; return true; }, id);
    const idle = (id) => inPage((agent) => window.genieTest.agentDetail(agent).then((d) => d?.session?.running === true && d.session.turnState === 'idle' && d.session.inTurn !== true), id);
    /** Every message this agent was given and how many turns it had, of all its runs. */
    const story = (id) => inPage((agent) => window.genieTest.agentDetail(agent).then((d) => {
        const rows = d?.rows ?? [];
        return { turns: rows.filter((r) => r.event.kind === 'turn').length, given: rows.filter((r) => r.event.kind === 'message' && r.event.speaker !== 'agent').map((r) => ({ by: r.event.speaker === 'you' ? 'you' : r.event.peerName, text: r.event.text.slice(0, 120) })) };
    }), id);
    const added = async (name) => {
        const workspace = (await cdp.evaluate('window.genieTest.snapshot()')).workspaces[0].id;
        const made = await inPage((ws, as) => window.genieTest.addAgent(ws, { name: as, purpose: 'Watches builds.', provider: 'claude' }), workspace, name);
        if (made?.ok !== true) throw new Error(`no agent ${name}: ${made?.reason}`);
        return made.id;
    };
    const waitingNow = () => inPage(() => window.genieTest.updates.state().then((s) => ({ step: s.installing?.step ?? null, names: (s.installing?.waiting ?? []).map((a) => a.name) })));

    step('1', 'an idle agent, one with a helper at work, one in a command of its own');
    await open('first');
    const cedar = await added('cedar'), atlas = await added('atlas'), boreas = await added('boreas');
    await send(cedar, 'Reply with the one word READY and do nothing else.');
    await send(atlas, 'Start one helper with the Agent tool and run_in_background true. Its whole task: run this with one Bash call in the foreground, timeout 200000: bash steps.sh helper.steps 90 . Do not wait for it: end your turn at once.');
    check(await until(async () => (count('helper.steps') > 0 && await idle(atlas) && await idle(cedar) ? true : null), 180_000) === true, '1a. CONTROL: atlas\'s reply is over while its helper works, and cedar is idle', `helper.steps ${count('helper.steps')}`);
    if (failures.length) console.log(`  why: ${await whyOf(cdp, atlas)}`);
    await send(boreas, 'Run this with one Bash call in the foreground, timeout 200000: bash steps.sh boreas.steps 45 . When it is over, write the one word DONE into boreas.txt and end your turn.');
    check(await until(() => (count('boreas.steps') > 0 ? true : null), 120_000) === true, '1b. CONTROL: boreas is in its command', `boreas.steps ${count('boreas.steps')}`);
    check(await idle(atlas), '1c. atlas still counts as idle: its helper\'s calls are no turn of its own');
    const before = { cedar: await story(cedar), atlas: await story(atlas) };
    await show(atlas);
    await sleep(1_000);
    await shot('01-before');

    step('2', 'Genie is told to quit');
    // The Node panel of the Toolchain stands open under the cover the quit puts over this window.
    const page = { evaluate: (e, ...args) => (typeof e === "string" ? cdp.evaluate(e) : inPage(e, ...args)), send: (method, params) => cdp.send(method, params) };
    const node = () => inPage(() => window.genieTest.features.act({ kind: "toolchain.check", force: true }).then((d) => ({ have: d.toolchain.node.managed.map((v) => v.version), offered: d.toolchain.node.available.map((v) => v.version) })));
    const none = await node();
    check(none.have.length === 0 && none.offered.length > 0, "2. CONTROL: Genie has no Node of its own here and can install one", JSON.stringify(none).slice(0, 200));
    await inPage(() => { window.location.hash = "#genie://settings/toolchain"; return true; });
    check(await click(page, `[data-select-tool="node"]`, 60_000) && await has(page, `[data-node-install]`), "2. CONTROL: its Install button is there");
    const host = hostPid(h);
    const asked = Date.now();
    await cleanQuit(inspector);
    const first = await until(async () => { const w = await waitingNow(); return w.step === 'waiting' && w.names.length > 0 ? w : null; }, 20_000, 200);
    check(Boolean(first) && !first.names.includes('cedar') && first.names.includes('boreas'), '2a. boreas is waited for and cedar is not', JSON.stringify(first));
    await shot('02-waiting');
    // A change of a tool pressed during the wait. In an update by the launcher this window has no cover; in a quit it has, so it is taken off for this.
    const cover = (off) => inPage((hide) => { for (const e of document.querySelectorAll("[data-install-screen]")) e.style.display = hide ? "none" : ""; return true; }, off);
    const heldNow = () => inPage(() => [...document.querySelectorAll("[data-work-held], [data-card-held]")].map((e) => e.textContent).join(" | "));
    const isHeld = () => until(async () => ((await heldNow()).includes("Not started while Genie updates") ? true : null), 10_000, 100);
    await cover(true);
    check(await click(page, "[data-node-install]") && await isHeld() === true, "2j. Install, pressed now, is held and says so at the button", await heldNow());
    await sleep(400);
    await shot("02b-install-held");
    check(await click(page, `[data-work-let-go="work.takeBack"]`) && await until(async () => (await heldNow() === "" ? true : null), 10_000, 100) === true, "2k. its Cancel takes it back", await heldNow());
    check(await click(page, "[data-node-install]") && await isHeld() === true, "2l. pressed again it is held again", await heldNow());
    await cover(false);
    const stopped = await until(() => (/atlas is ready for the shutdown and stopped now/.test(readOr(h.lifecycle)) ? Date.now() - asked : null), 40_000, 200);
    check(stopped !== null && stopped < 27_000, '2b. atlas is stopped, its helper\'s call given 20 seconds at the most', `${stopped} ms`);
    const said = await send(atlas, KEPT);
    check(said?.ok === true, '2c. a message to atlas meanwhile is taken', JSON.stringify(said));
    await sleep(1_500);
    const then = await waitingNow();
    check(then.names.join() === 'boreas', '2d. only boreas is waited for now', JSON.stringify(then));
    const during = { cedar: await story(cedar), atlas: await story(atlas) };
    check(JSON.stringify(during.cedar) === JSON.stringify(before.cedar), '2e. cedar got no notice and had no turn', JSON.stringify(during.cedar));
    check(during.atlas.turns === before.atlas.turns && !during.atlas.given.some((m) => m.by === 'genie'), '2f. atlas got no notice and had no turn', JSON.stringify(during.atlas));
    await shot('03-only-boreas');
    await Promise.race([app.exit, sleep(150_000)]);
    if (host) await gone(host, 60_000);
    const took = Date.now() - asked;
    check(count('boreas.steps') === 45, '2g. boreas finished its command', `${count('boreas.steps')} of 45`);
    check(took < 115_000, '2h. and Genie did not wait the whole two minutes', `${took} ms`);
    check(count('helper.steps') < 90 && !existsSync(file('kept.txt')), '2i. CONTROL: the helper was cut, and the message did nothing yet', `helper.steps ${count('helper.steps')}`);

    step('3', 'Genie started again');
    await open('second');
    await show(atlas);
    const kept = await until(() => (readOr(file('kept.txt')).trim() === 'KEPT' ? true : null), 240_000);
    await until(async () => ((await idle(atlas)) ? true : null), 60_000);
    await sleep(5_000);
    await shot('04-after');
    const after = { cedar: await story(cedar), atlas: await story(atlas) };
    for (const m of after.atlas.given) console.log(`  atlas was given: ${m.by}: ${m.text.replaceAll('\n', ' ')}`);
    const item = '[data-deck-item="genie:not-started"]';
    const notice = await until(() => inPage((sel) => document.querySelector(sel)?.innerText ?? null, item), 20_000);
    const have = (await node()).have;
    check(have.length === 0, "3d. nothing of it was installed", have.join());
    check(String(notice).includes("Not started: Install Node "), "3e. and Genie names it", String(notice).split(String.fromCharCode(10)).join(" | ").slice(0, 300));
    await inPage((sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center' }); return true; }, item);
    await shot('05-not-started');
    await inPage((sel) => { for (const b of document.querySelectorAll(`${sel} button`)) if (b.textContent.trim() === "Dismiss") b.setAttribute("data-row-dismiss", ""); return true; }, item);
    const pressed = await click(page, `${item} [data-row-dismiss]`);
    const left = await until(() => inPage((sel) => (document.querySelector(sel) === null ? true : null), item), 10_000);
    check(Boolean(pressed) && left === true, '3f. its Dismiss, clicked, puts it away');
    await shot('06-dismissed');
    check(kept === true, '3a. the message reached atlas, which did what it asks');
    check(after.atlas.given.filter((m) => m.by === 'you' && m.text === KEPT.slice(0, 120)).length === 1, '3b. once');
    check(JSON.stringify(after.cedar.given) === JSON.stringify(before.cedar.given) && after.cedar.turns === before.cedar.turns, '3c. cedar came back with nothing said to it', JSON.stringify(after.cedar));
    code = failures.length ? 1 : 0;
} catch (error) {
    console.log(`  FAIL  the run ended early: ${error instanceof Error ? error.message : String(error)}`);
    try { const s = await cdp?.send('Page.captureScreenshot', { format: 'png' }); if (s) writeFileSync(join(OUT, '99-where-it-ended.png'), Buffer.from(s.result.data, 'base64')); } catch { /* no page */ }
} finally {
    console.log(`  ${h.lifecycle}\n${readOr(h.lifecycle).split('\n').slice(-40).map((l) => `    ${l.slice(0, 220)}`).join('\n')}`);
    const host = hostPid(h);
    if (app?.child?.pid) killHard(app.child.pid);
    if (host) killHard(host);
}
console.log(code === 0 ? 'update-hold OK' : `update-hold FAILED: ${failures.join('; ') || 'it ended early'}`);
process.exit(code);
