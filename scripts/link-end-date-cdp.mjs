#!/usr/bin/env node
/**
 * Tynn #1382: a share link's machine on the machine list as Tynn says it since its links last (`share_origin: 'link'`, never
 * `session_only`). Two real Genies over the relay, on a TEST MACHINE only.
 *   node scripts/link-end-date-cdp.mjs <out>
 * The person sees until when it lasts, with an end and without; opens it, and it is not remembered; its owner locks the machine; and
 * the link is over. Every press is a real mouse press. One state a picture.
 * `### link-end-date <check>=PASS|FAIL`, then `### link-end-date=`.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { HOST_WORKSTATION, Page, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/link-end-date');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### link-end-date ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### link-end-date=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-10-min-cap'); void over(); }, 10 * 60_000).unref();

const BUTTON = '[data-system-icon="Connect"]', MENU = '[data-connect-menu]';
const ROW = `${MENU} [data-tynn-workstations="shared"] [data-tynn-workstation-row="${HOST_WORKSTATION}"]`;
const MINE = `${MENU} [data-tynn-workstations="yours"]`;
const END = new Date(Date.now() + 9 * 86_400_000);
/** As the menu says it at that moment: with the year only when it is another one, which changes while the row runs over New Year. */
const day = () => END.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(END.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
/** Closed and opened again: the list is asked for as it opens. */
async function openMenu(p) {
    if (await p.evaluate((s) => document.querySelector(s) !== null, MENU)) { await click(p, BUTTON); await gone(p, MENU); }
    await click(p, BUTTON);
    return has(p, MENU, 20_000);
}
const reads = (p, words) => until(async () => { const said = await text(p, ROW); return said !== null && (typeof words === 'function' ? words() : words).test(said) ? said : null; }, 30_000);
const shot = async (p, name) => { await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 868, button: 'none' }); await sleep(500); await p.shot(join(OUT, `${name}.png`)); };
const visits = async (g) => (await g.viewer.targets()).filter((t) => t.type === 'page' && decodeURIComponent(String(t.url)).includes(`remote=relay:${HOST_WORKSTATION}`));
const letIn = async (g) => { await closeWhatsNew((expression) => g.host.page.evaluate(expression)); return g.host.page.evaluate(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (!b || b.disabled) return false; b.click(); return true; }); };
const canOpen = (p) => p.evaluate((s) => document.querySelector(`${s} [data-action="open-workstation"]`) !== null, ROW);

try {
    const g = live = await twoGenies({ out: OUT, say });
    g.state.link = true; g.state.until = END.toISOString();
    g.state.others = [{ id: 'ws_workbench', name: 'Workbench', status: 'active', is_local: true, connectable: true, source: 'owner', registered_by_you: true, share_origin: null, access_until: null, session_only: false, online: true }];
    await g.host.start(); await g.viewer.start();
    const theirs = g.viewer.page;
    if (!(await until(() => g.relay.hosts.has(HOST_WORKSTATION), 90_000))) throw new Error('the host never reached the relay');
    await uncover(g.viewer);

    // 1. WITH AN END DATE.
    await openMenu(theirs);
    const dated = await reads(theirs, () => new RegExp(`until ${day()}`));
    check(dated !== null, '1-shared-with-you-until-its-day', dated ?? await text(theirs, MENU));
    check(await canOpen(theirs), '1b-with-open');
    check(/Workbench/.test(await text(theirs, MINE) ?? '') && !(await text(theirs, MINE) ?? '').includes('until'), '1c-CONTROL-the-persons-own-machine-has-no-end');
    await shot(theirs, '01-end-date');

    // 2. OPENED, AND NOT REMEMBERED.
    await click(theirs, `${ROW} [data-action="open-workstation"]`);
    const target = await until(async () => (await visits(g))[0], 60_000);
    if (!target) throw new Error('the window of the other machine never opened');
    const there = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(there);
    check(await until(async () => { if (await letIn(g)) say('  the person there let them in'); return there.evaluate(() => window.genieTestRemote?.state()?.connected === true); }, 60_000, 700), '2-it-opens');
    await sleep(3_000);
    const kept = (await Promise.all([theirs, there].map((p) => p.evaluate(() => localStorage.getItem('genie.remote.hosts') ?? '')))).join('');
    check(!kept.includes(HOST_WORKSTATION), '2b-and-is-not-remembered-on-this-device', kept);
    await there.evaluate('setTimeout(() => window.close(), 50); true'); there.close();
    await until(async () => (await visits(g)).length === 0, 20_000);
    await uncover(g.viewer);

    // 3. WITH NO END.
    g.state.until = null;
    await openMenu(theirs);
    const endless = await reads(theirs, /until its owner ends it/);
    check(endless !== null && await canOpen(theirs), '3-no-end-until-its-owner-ends-it', endless ?? await text(theirs, MENU));
    await shot(theirs, '02-no-end');

    // 4. LOCKED: the link still lasts.
    g.state.until = END.toISOString(); g.state.locked = true;
    await openMenu(theirs);
    const locked = await reads(theirs, () => new RegExp(`until ${day()}.*not active`));
    check(locked !== null && !(await canOpen(theirs)), '4-locked-it-stays-with-its-day-and-no-open', locked ?? await text(theirs, MENU));
    await shot(theirs, '03-locked');
    g.state.locked = false;

    // 5. OVER WHILE THE MENU IS OPEN: nobody presses anything, and it leaves.
    await openMenu(theirs);
    // The menu opens with the list it had, where the machine is still locked, and the answer comes a moment later (run 0101-002737).
    check(await reads(theirs, () => new RegExp(`until ${day()}`)) !== null && await until(() => canOpen(theirs), 30_000) === true, '5-CONTROL-there-while-it-lasts');
    g.state.active = false; g.state.over = 'link_ended';
    const since = Date.now();
    check(await gone(theirs, ROW, 45_000), '5b-over-it-leaves-the-open-menu', `${Date.now() - since} ms`);
    check(/Workbench/.test(await text(theirs, MINE) ?? ''), '5c-CONTROL-the-menu-is-still-open-with-the-persons-own-machine');
    await shot(theirs, '04-ended');

    // 6. PRESSED IN THE SECONDS BEFORE IT LEAVES: it says why.
    g.state.active = true;
    await openMenu(theirs);
    check(await reads(theirs, () => new RegExp(`until ${day()}`)) !== null, '6-CONTROL-listed-again');
    g.state.active = false;
    await click(theirs, `${ROW} [data-action="open-workstation"]`);
    const WHY = 'Ask its owner for a new one';
    const told = await until(async () => { for (const t of (await g.viewer.targets()).filter((x) => x.type === 'page')) { const p = await Page.connect(t.webSocketDebuggerUrl); if (await p.evaluate((w) => document.body.innerText.includes(w), WHY).catch(() => false)) return p; p.close(); } return null; }, 60_000, 1_000);
    check(told !== null, '6b-open-says-that-the-link-has-ended');
    if (told) { await uncover(g.viewer, told); await shot(told, '05-ended-pressed'); told.close(); }
} catch (error) {
    check(false, 'the-row', error instanceof Error ? error.stack : String(error));
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `99-at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
