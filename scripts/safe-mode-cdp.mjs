#!/usr/bin/env node
/**
 * SAFE MODE, AS A PERSON MEETS IT, in the real app (Tynn #386; core/safe-mode.ts, safe-mode-host.ts, SafeModeBanner.tsx).
 *
 *   node scripts/safe-mode-cdp.mjs            (Linux: under xvfb-run)
 *
 * It starts Genie itself, on a home and ports of its own, with one workspace and two codex agents streaming through the
 * stub app server (its ticker mode: mid-turn, for as long as this script lives).
 *
 *   CONTROL FIRST: a CLEAN quit ("Shut down everything", the product's own quit with the person's click answered), then a
 *   relaunch: NO banner, no "did not end cleanly" in genie-host's log, and both agents start again by themselves. So the
 *   rows below can tell an unclean end from a clean one.
 *
 *   THE CRASH: the window process and genie-host are both ended at once, uncleanly, BY PID — the window main's own
 *   (`process.pid` over its inspector) and the one in genie-host's own record (runtime/host.json) — never a pattern. Then a
 *   relaunch:
 *     - the banner shows, and genie-host's log says the last run did not end cleanly and nothing starts by itself;
 *     - neither agent runs: the host's own view (each session) says not running, no stub streams for either, no new
 *       provider process exists, and the providers the killed run left are ended (Tynn #796);
 *     - the banner is one line, and its Choose… dialog lists what was running: each agent, with its own Start (Tynn #841).
 *   Start on the first agent: it runs again (the host says so, its provider streams) and the dialog says Started. Leave safe
 *   mode: the banner goes, and nothing else starts by itself — the second agent stays stopped.
 *
 * Exit: 0 every check passed; 1 a check failed; 2 cannot run here.
 */
import {
    alive, attach, check, cleanQuit, failures, finish, gone, hostLogSince, hostPid, hostRun, killHard, launch, makeHome,
    readOr, refuseOffTestMachines, running, sleep, step, stubPids, tickerOn, ticksOf, twoStreamingAgents, until, whyOf,
} from './crash-cdp-lib.mjs';
import { newHostSince } from './host-record.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { freshProviderGauge } from './provider-ticks.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';

// Agent commands are on the page's own bridge now: window.genieTest needs this.
process.env.GENIE_PAGE_PROBE ??= '1';

refuseOffTestMachines('safe-mode-cdp');
const PORT = Number(process.env.SAFE_CDP_PORT ?? 9412);
const INSPECT = Number(process.env.SAFE_CDP_INSPECT ?? 9413);
const h = makeHome('safe-mode');
const DID_NOT_END = /safe mode: the last run did not end cleanly/;
let app = null;
let session = null;
const done = finish('SAFE MODE', h, [
    async () => { if (session) for (const id of agentIds) await session.cdp.evaluate(`(window.genieTest ?? window.genie).stopAgent(${JSON.stringify(id)}); true`, 10_000).catch(() => {}); },
    async () => { if (session && app && !app.exited) { await cleanQuit(session.inspector).catch(() => {}); await Promise.race([app.exit, sleep(30_000)]); } },
    async () => { const pid = hostPid(h); if (pid !== null && alive(pid)) { killHard(pid); await gone(pid, 10_000); } },
    async () => { if (app && !app.exited) { killHard(app.child.pid); await Promise.race([app.exit, sleep(10_000)]); } },
]);
const agentIds = [];
setTimeout(() => { check(false, 'the run finished within its deadline (480 s)'); void done(1); }, Number(process.env.SAFE_CDP_DEADLINE_MS ?? 480_000)).unref();

const SHOTS = 'ci-out/safe-mode';
const shot = async (name) => {
    try {
        const s = await session.cdp.send('Page.captureScreenshot', { format: 'png' }, 15_000);
        const data = s?.result?.data ?? s?.data;
        if (!data) { console.log(`  screenshot ${name}: none`); return; }
        mkdirSync(SHOTS, { recursive: true });
        writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
        console.log(`  screenshot: ${SHOTS}/${name}.png`);
    } catch (error) { console.log(`  screenshot ${name}: none (${String(error?.message ?? error)})`); }
};
/** A function run in the page with its values as arguments (cdp-call.mjs); its value. */
const inPage = async (fn, ...args) => {
    const frame = await callFunction((m, p) => session.cdp.send(m, p, 10_000), fn, args);
    if (frame.error || frame.result?.exceptionDetails) throw new Error(`the page: ${JSON.stringify(frame.error ?? frame.result.exceptionDetails.exception?.description)}`);
    return frame.result?.result?.value;
};
const press = (selector) => inPage((sel) => { const el = document.querySelector(sel); el?.click(); return Boolean(el); }, selector);
const bannerShown = () => session.cdp.evaluate(`Boolean(document.querySelector('[data-safe-mode]'))`, 10_000);

console.log('\nSAFE MODE — what a person sees after Genie did not end cleanly, and what does not start\n');
try {
    tickerOn();
    step('A1', 'first launch, on a home of its own');
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'first' });
    session = await attach({ port: PORT, inspect: INSPECT, label: 'first' });
    step('A2', 'two agents, streaming');
    const { agents } = await twoStreamingAgents(session.cdp, `safe-${process.pid}`);
    for (const a of agents) agentIds.push(a.id);

    // ------------------------------------------------------------------ CONTROL: a clean quit
    step('A3', 'a CLEAN quit: the product\'s own, answered "Shut down everything"');
    const runA = hostRun(h), hostA = hostPid(h);
    check(await cleanQuit(session.inspector) === 'ok', 'A3. the quit was asked through the product\'s own app.quit()');
    /*
     * A QUIT WAITS FOR AGENTS MID-TURN (Tynn #616): up to 120 s, on the quit screen, for each turn to reach a safe point.
     * These stubs stream until they are stopped, so they never do; the 62c gate's row sat out the whole wait and read
     * "the window did not end". A person who will not wait presses the screen's "Quit now" — the product's own escape,
     * pressed here through the same call the button makes (Shell.tsx onForce → updates.forceDrain). It answers true only
     * once the wait is under way, so it is asked until it is. The quit is no less clean for it: the turns are cut off
     * and recorded as such, and B2 below holds that both agents start again.
     */
    const page = session.cdp;
    const forced = await until(async () => (await page.evaluate(`Promise.resolve((window.genieTest ?? window.genie).updates?.forceDrain?.() ?? false)`, 5_000)) === true || null, 30_000);
    check(forced === true, 'A3b. the quit screen waits for the turns, and its "Quit now" ends the wait', forced === true ? '' : 'forceDrain never answered true');
    session = null;
    check(await Promise.race([app.exit, sleep(60_000).then(() => false)]) === true, 'A4. the window process ended');
    check(hostA !== null && await gone(hostA, 60_000), 'A5. genie-host ended with it (the record\'s pid is gone)', String(hostA));
    const logAtB = readOr(h.hostLog).length;

    step('B1', 'relaunch after the clean quit');
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'after-clean' });
    session = await attach({ port: PORT, inspect: INSPECT, label: 'after-clean' });
    const hostB = await until(() => newHostSince(runA, hostRun(h), alive)?.pid ?? null, 30_000);
    check(hostB !== null, 'B1. on a new genie-host', `${hostA} -> ${hostB}`);
    const restarted = await until(async () => (await Promise.all(agents.map((a) => running(session.cdp, a.id)))).every(Boolean), 60_000);
    check(restarted === true, 'B2. CONTROL: after a clean quit both agents start again by themselves', restarted === true ? '' : (await Promise.all(agents.map((a) => whyOf(session.cdp, a.id)))).join(' | '));
    check(await bannerShown() === false, 'B3. CONTROL: and there is no safe-mode banner', 'positive control for the rows below: the gauge reads an unclean end only');
    check(!DID_NOT_END.test(hostLogSince(h, logAtB)), 'B4. CONTROL: and genie-host does not say the last run ended uncleanly');
    for (const a of agents) {
        const t = await until(async () => { const x = await ticksOf(session.cdp, a.id); return x.last !== null && alive(x.last) ? x : null; }, 45_000);
        check(t !== null, `B5. ${a.name} streams again (mid-turn, for the crash below)`, t ? `tick ${t.max} from pid ${t.last}` : 'no live provider');
    }

    // ------------------------------------------------------------------ THE CRASH: both processes, by pid, at once
    step('C1', 'ending the window and genie-host uncleanly, by pid');
    const windowPid = session.windowPid;
    const runC = hostRun(h), hostC = hostPid(h);
    const stubsBefore = new Set(stubPids());
    const ticksBefore = new Map();
    for (const a of agents) ticksBefore.set(a.id, await ticksOf(session.cdp, a.id));
    const providersBefore = new Set([...ticksBefore.values()].flatMap((x) => x.pids));
    await session.inspector.closed(5_000);
    killHard(windowPid);
    killHard(hostC);
    check(await gone(windowPid, 15_000) && await gone(hostC, 15_000), 'C1. the window main and genie-host are gone', `window ${windowPid}, host ${hostC}`);
    await Promise.race([app.exit, sleep(15_000)]);
    session = null;
    const logAtD = readOr(h.hostLog).length;

    step('D1', 'relaunch after the crash');
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'after-crash' });
    session = await attach({ port: PORT, inspect: INSPECT, label: 'after-crash' });
    const hostD = await until(() => newHostSince(runC, hostRun(h), alive)?.pid ?? null, 30_000);
    check(hostD !== null, 'D1. on a new genie-host', `${hostC} -> ${hostD}`);
    check(await until(bannerShown, 30_000) === true, 'D2. the safe-mode banner shows');
    check(await until(() => DID_NOT_END.test(hostLogSince(h, logAtD)), 15_000) === true, 'D3. genie-host says the last run did not end cleanly and nothing starts by itself');
    // Settle past any restore that would have run, then read the host's view and the process table.
    await sleep(8_000);
    for (const a of agents) {
        check(await running(session.cdp, a.id) === false, `D4. ${a.name} is NOT running (the host's own view of its session)`);
        const before = ticksBefore.get(a.id);
        // Its history first (the ledger pages in after a relaunch), then nothing new over 5 s.
        const now = await until(async () => { const x = await ticksOf(session.cdp, a.id); return x.max > 0 ? x : null; }, 20_000) ?? await ticksOf(session.cdp, a.id);
        await sleep(5_000);
        const later = await ticksOf(session.cdp, a.id);
        // The control: the history is there to read (the gauge reads ticks), and none is newer than the crash.
        check(now.max > 0 && later.max === now.max && later.max <= before.max + 4, `D5. no provider streams for ${a.name}`, `tick ${before.max} read before the crash; ${now.max} → ${later.max} over 5 s after`);
    }
    const providersNow = stubPids();
    const fresh = providersNow.filter((p) => !stubsBefore.has(p));
    check(fresh.length === 0, 'D6. no provider process was started', fresh.length === 0 ? `${providersNow.length} stub process(es), none new` : `new: ${fresh.join(', ')}`);
    // Still a PROVIDER, not only a live pid: Windows hands a freed pid to the next process at once (run 42291343611 read
    // pid 6872, the stub's, alive again as another process). A provider left over is a pid the agents' ticks named that the
    // process table still shows running the stub.
    const stubsLeft = () => { const now = new Set(stubPids()); return [...providersBefore].filter((p) => now.has(p) && alive(p)); };
    const leftOver = await until(() => (stubsLeft().length === 0 ? 'none' : null), 30_000);
    check(leftOver === 'none', 'D7. the providers the killed run left are ended (Tynn #796)', leftOver ?? stubsLeft().join(', '));
    check(await inPage(() => document.querySelectorAll('[data-safe-mode] [data-action="safe-mode-start"]').length) === 0, 'D8a. the banner itself draws no item');
    await closeWhatsNew((expression) => session.cdp.evaluate(expression));
    check(await press('[data-safe-mode] [data-action="safe-mode-choose"]') === true, 'D8b. Choose… opens what was running');
    const listed = await until(() => inPage(() => { const b = [...document.querySelectorAll('[data-safe-mode-choose] [data-action="safe-mode-start"]')].map((x) => ({ kind: x.dataset.kind, id: x.dataset.id })); return b.length ? JSON.stringify(b) : null; }), 10_000) ?? '[]';
    const rows = JSON.parse(listed);
    check(agents.every((a) => rows.some((r) => r.kind === 'agent' && r.id === a.id)), 'D8. it lists what was running: each agent, with its own Start', listed);
    console.log(`  (its other rows: ${rows.filter((r) => r.kind !== 'agent').length} — no site, flow or scheduled task was set up in this home)`);

    // ------------------------------------------------------------------ Start one; leave
    const [first, second] = agents;
    step('E1', `Start on ${first.name}`);
    const ticksAtStart = await ticksOf(session.cdp, first.id);
    const startedAt = Date.now();
    const gauge = freshProviderGauge({ startedAt, before: ticksAtStart.ticks });
    await closeWhatsNew((expression) => session.cdp.evaluate(expression));
    await press(`[data-safe-mode-choose] [data-action="safe-mode-start"][data-kind="agent"][data-id="${first.id}"]`);
    const startedAgain = await until(() => running(session.cdp, first.id), 45_000);
    check(startedAgain === true, `E1. ${first.name} runs again (the host says so)`, startedAgain === true ? '' : await whyOf(session.cdp, first.id));
    check(await until(() => inPage((sel) => document.querySelector(sel)?.textContent === 'Started', `[data-safe-mode-outcome="agent:${first.id}"]`), 30_000) === true, 'E2. the dialog says Started for it');
    await press('[data-react-fancy-modal-close]');
    await session.cdp.evaluate(`(window.genieTest ?? window.genie).prompt(${JSON.stringify(first.id)}, 'Stream ticks until stopped.')`, 15_000).catch(() => null);
    let rejected = null;
    const streaming = await until(async () => {
        const x = await ticksOf(session.cdp, first.id);
        rejected = x;
        const accepted = gauge.observe(x, alive);
        return accepted ? { ...x, last: accepted.pid, generation: accepted.generation, tick: accepted.tick } : null;
    }, 45_000);
    if (!streaming) console.log(`  E3 rejected ticks: ${JSON.stringify({ ...gauge.diagnostics(), legacy: rejected && { max: rejected.max, last: rejected.last, pids: rejected.pids } })}`);
    check(streaming !== null, `E3. ${first.name}'s new provider streams`, streaming ? `pid ${streaming.last} generation ${streaming.generation} tick ${streaming.tick}` : gauge.diagnostics().reason);
    check(await running(session.cdp, second.id) === false, `E4. ${second.name} is still not running: the Start was for that one only`);

    // THE OWNER'S CASE (Tynn #1076): nothing running, so nothing else pushes a snapshot. A streaming agent touches the
    // window's registry every few seconds, and that push took the banner down here while Leave itself pushed nothing.
    step('F0', `Stop ${first.name}, and let the estate go quiet`);
    await session.cdp.evaluate(`(window.genieTest ?? window.genie).stopAgent(${JSON.stringify(first.id)}); true`, 10_000);
    check(await until(async () => (await running(session.cdp, first.id)) === false, 30_000) === true, `F0. ${first.name} is stopped: nothing runs`);
    await sleep(8_000);
    await shot('1076-1-banner');
    step('F1', 'Leave safe mode');
    const leftAt = Date.now();
    await session.cdp.evaluate(`document.querySelector('[data-action="safe-mode-leave"]').click(); true`, 10_000);
    await sleep(250);
    await shot('1076-2-click');
    check(await until(async () => (await bannerShown()) === false, 10_000) === true, 'F1. the banner goes, with nothing else running to push it (Tynn #1076)', `${Date.now() - leftAt} ms`);
    await sleep(1_000);
    await shot('1076-3-after');
    check(/safe mode: left by the person/.test(hostLogSince(h, 0)), 'F1b. genie-host\'s log says the person left safe mode');
    await sleep(9_000);
    check(await running(session.cdp, second.id) === false, `F2. nothing else starts by itself: ${second.name} stays stopped`);
    const extra = stubPids().filter((p) => !stubsBefore.has(p) && p !== streaming?.last);
    check(extra.length === 0, 'F3. and no other provider process appeared', extra.join(', ') || 'none');
    step('F4', `Start ${second.name} the normal way, out of safe mode`);
    await session.cdp.evaluate(`window.genieTest.agents.restart(${JSON.stringify(second.id)}, "graceful"); true`, 15_000);
    const secondRuns = await until(() => running(session.cdp, second.id), 45_000);
    check(secondRuns === true, `F4. ${second.name} starts normally`, secondRuns === true ? '' : await whyOf(session.cdp, second.id));
    check(await bannerShown() === false, 'F5. and the banner stays gone');
} catch (error) {
    check(false, 'the run did not finish', String(error?.message ?? error).slice(0, 300));
}
await done(failures.length > 0 ? 1 : 0);
