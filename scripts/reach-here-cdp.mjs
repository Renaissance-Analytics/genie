#!/usr/bin/env node
/**
 * Tynn #1550 and #1574: a machine nothing can reach offers to be reachable, and the list of workstations says why one is not.
 * A real Genie over the relay, on a TEST MACHINE only.   node scripts/reach-here-cdp.mjs <out>
 * Remote access is off, as Genie starts: the offer and the header's word, put away and opened again, "Not now", this machine's own
 * row, Turn on while Tynn refuses it the relay (the reason stays), and then with nothing pressed again the relay has it. After a
 * restart of the host nothing is offered. Last, Tynn has ended the host's sign-in: the header says it, with the way to sign in.
 *
 * WHO ANSWERS: the stand-in Tynn of two-genies-relay.mjs; `state.mine` is what it lists for this account's own workstations.
 * `### reach-here <check>=PASS|FAIL`, then `### reach-here=`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { HOST_WORKSTATION, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/reach-here');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### reach-here ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' || detail === undefined ? '' : `  ${String(detail).slice(0, 480)}`}`); if (!ok) failures.push(name); return ok; };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) { console.log('--- the host log'); for (const l of g.host.log().split('\n').slice(-40)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### reach-here=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-23-min-cap'); void over(); }, 23 * 60_000).unref();

const CARD = '[data-reach-card]', HEAD = '[data-action="reach-show"]', MENU = '[data-system-icon="Connect"]', OWN = '[data-this-workstation]';
const act = (p, action) => p.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => 'ok', (e) => `refused: ${e.message ?? e}`), action);
const card = (p) => p.evaluate(() => document.querySelector('[data-reach-card]')?.getAttribute('data-reach-card') ?? null);
const cardIs = (p, kind, ms = 20_000) => until(async () => (await card(p)) === kind, ms, 200);
/** What of it lies outside the window or under something else: nothing may. */
const hidden = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(`${s}, ${s} button, ${s} a`)].filter((e) => { const b = e.getBoundingClientRect(); return b.width === 0 || b.left < 0 || b.top < 0 || b.right > window.innerWidth + 1 || b.bottom > window.innerHeight + 1; }).length, sel);
/** In both themes, wide and as narrow as a window gets. */
async function pictures(p, name, sel) {
    const bad = [];
    for (const [w, h] of [[1440, 900], [480, 820]]) for (const theme of ['dark', 'light']) {
        await p.size(w, h);
        await act(p, { kind: 'settings.set', key: 'theme', value: theme });
        await until(() => p.evaluate((t) => document.documentElement.classList.contains('dark') === (t === 'dark'), theme), 10_000);
        await sleep(600);
        if (!(await has(p, sel, 5_000)) || (await hidden(p, sel)) > 0) bad.push(`${w}-${theme}`);
        await p.shot(join(OUT, `${name}-${w}-${theme}.png`));
    }
    await p.size(1440, 900);
    await act(p, { kind: 'settings.set', key: 'theme', value: 'dark' });
    await sleep(400);
    return bad;
}
const LIST = [
    { id: 'ws_garden', name: 'Garden PC', online: true },
    { id: 'ws_loft', name: 'Loft PC', online: false, not_reachable: 'remote_access_off' },
    { id: 'ws_attic', name: 'Attic PC', online: false, not_reachable: 'not_running' },
    { id: 'ws_porch', name: 'Porch PC', online: false, not_reachable: 'signed_out' },
    { id: 'ws_old', name: 'Old desk', online: false },
    { id: 'ws_box', name: 'Sample box', online: false, is_local: false, not_reachable: 'signed_out' },
    { id: 'ws_pine', name: 'Pine studio', online: false, source: 'share', registered_by_you: false, not_reachable: 'not_running' },
].map((w) => ({ status: 'active', connectable: true, is_local: true, source: 'owner', registered_by_you: true, ...w }));

try {
    const off = (d) => { const f = join(d.runtime, 'settings.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), remote_access: false })); };
    const g = live = await twoGenies({ out: OUT, say, host: { seed: off } });
    g.state.mine = LIST; g.state.local = true;
    await g.host.start();
    let p = g.host.page;
    await uncover(g.host);

    // ── THE OFFER ──
    check(await cardIs(p, 'offer', 60_000), '1-remote-access-is-off-and-it-offers-to-turn-it-on', await text(p, CARD));
    check((await text(p, HEAD)) === 'Not reachable' && !g.relay.hosts.has(HOST_WORKSTATION), '1b-the-header-says-not-reachable-and-that-is-so');
    let bad = await pictures(p, '01-offer', CARD);
    check(bad.length === 0, '1c-whole-in-every-width-and-theme', bad.join(' '));
    await click(p, '[data-action="reach-close"]');
    check(await gone(p, CARD) && await has(p, HEAD), '2-put-away-it-stays-in-the-header');
    await click(p, HEAD);
    check(await cardIs(p, 'offer'), '2b-and-opens-from-there');
    await click(p, '[data-action="reach-not-now"]');
    check(await gone(p, CARD) && await gone(p, HEAD), '3-not-now-takes-both-away');

    // ── THE LIST ──
    await click(p, MENU);
    check(await has(p, '[data-not-reachable="remote_access_off"]') && await has(p, `${OWN} [data-action="reach-turn-on"]`), '4-the-list-says-why-and-this-computer-is-on-top', await text(p, '[data-connect-menu]'));
    const rows = await p.evaluate(() => [...document.querySelectorAll('[data-tynn-workstation-row]')].map((r) => [r.getAttribute('data-tynn-workstation-row'), r.querySelector('[data-not-reachable]')?.getAttribute('data-not-reachable') ?? null, r.querySelector('[data-action="open-workstation"]') !== null]));
    check(JSON.stringify(rows) === JSON.stringify([['ws_garden', null, true], ['ws_loft', 'remote_access_off', false], ['ws_attic', 'not_running', false], ['ws_porch', 'signed_out', false], ['ws_old', 'unknown', false], ['ws_box', 'signed_out', false], ['ws_pine', null, false]]), '4b-each-with-its-own-reason-and-none-for-the-shared-one', JSON.stringify(rows));
    bad = await pictures(p, '02-list', '[data-connect-menu]');
    check(bad.length === 0, '4c-whole-in-every-width-and-theme', bad.join(' '));

    // ── TURN ON, WHILE TYNN REFUSES IT ──
    if (!(await has(p, OWN, 1_000))) await click(p, MENU);
    g.state.ticketRefused = 'The relay takes no more machines right now.';
    await click(p, `${OWN} [data-action="reach-turn-on"]`);
    check(await cardIs(p, 'failed', 60_000), '5-not-reachable-and-why', await text(p, CARD));
    check(/takes no more machines/.test(await text(p, CARD) ?? ''), '5b-in-tynns-own-words');
    check(!g.relay.hosts.has(HOST_WORKSTATION), '5c-CONTROL-the-relay-does-not-have-it');
    await p.evaluate(() => { document.body.click(); });
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    bad = await pictures(p, '03-why-not', CARD);
    check(bad.length === 0, '5d-whole-in-every-width-and-theme', bad.join(' '));
    await sleep(14_000);
    check((await card(p)) === 'failed', '5e-it-stays', await card(p));
    check(/Genie tries again by itself\./.test(await text(p, CARD) ?? '') && (await text(p, HEAD)) === 'Not reachable', '5f-says-what-happens-next-and-the-header-says-it-too', await text(p, CARD));
    await click(p, '[data-action="reach-close"]');
    check(await gone(p, CARD) && (await text(p, HEAD)) === 'Not reachable', '5g-closed-the-header-still-says-it');
    bad = await pictures(p, '05-closed', HEAD);
    check(bad.length === 0, '5h-whole-in-every-width-and-theme', bad.join(' '));
    await click(p, HEAD);
    check(await cardIs(p, 'failed') && /takes no more machines/.test(await text(p, CARD) ?? ''), '5i-and-a-click-on-it-says-why', await text(p, CARD));

    // ── TYNN LETS IT ── nothing is pressed again.
    g.state.ticketRefused = null;

    // ── ITS CLOCK IS WRONG ── Tynn answers what it answers a stranger; the card says it is the clock.
    g.state.clockAhead = 7 * 60_000;
    check(await until(async () => /clock is 7 minutes ahead, so Tynn does not accept its sign-in\. Set the clock right\./.test(await text(p, CARD) ?? ''), 330_000, 500), '5j-the-clock-is-wrong-and-it-says-so', await text(p, CARD));
    check(!/Not Found/.test(await text(p, CARD) ?? ''), '5k-and-not-what-tynn-tells-a-stranger');
    bad = await pictures(p, '05b-clock', CARD);
    check(bad.length === 0, '5l-whole-in-every-width-and-theme', bad.join(' '));
    g.state.clockAhead = 0;
    check(await cardIs(p, 'reachable', 330_000), '6-reachable-by-itself', await text(p, CARD));
    check(g.relay.hosts.has(HOST_WORKSTATION), '6b-and-the-relay-has-it');
    await p.shot(join(OUT, '04-reachable-1440-dark.png'));
    check(await gone(p, CARD, 20_000), '6c-and-the-card-goes');
    check(await gone(p, HEAD, 5_000), '6e-and-the-headers-word');
    await click(p, MENU);
    check(await has(p, '[data-connect-menu]') && await gone(p, OWN, 2_000), '6d-no-row-of-its-own-any-more');

    // ── FROM THE START OF THE HOST ──
    p = await g.host.restart();
    await uncover(g.host);
    check(await until(() => g.relay.hosts.has(HOST_WORKSTATION), 90_000), '7-CONTROL-after-a-restart-it-is-reachable');
    await closeWhatsNew((e) => p.evaluate(e));
    await sleep(5_000);
    check((await card(p)) === null && await gone(p, HEAD, 1_000), '7b-and-nothing-is-offered');

    // ── TYNN HAS ENDED ITS SIGN-IN ── refused twice, half a minute apart, before it is said.
    g.state.signInEnded = true;
    p = await g.host.restart({ signedIn: false });
    await uncover(g.host);
    await closeWhatsNew((e) => p.evaluate(e));
    check(await until(async () => (await text(p, HEAD)) === 'Not reachable', 90_000, 500) && !g.relay.hosts.has(HOST_WORKSTATION), '8-signed-out-by-tynn-the-header-says-not-reachable-and-that-is-so');
    await click(p, HEAD);
    check(await cardIs(p, 'failed') && /Signed out of Tynn: your other workstations/.test(await text(p, CARD) ?? '') && await has(p, '[data-action="tynn-ended-sign-in"]') && !await p.evaluate(() => document.querySelector('[data-action="reach-sign-in"]') !== null), '8b-why-and-one-sign-in-on-the-bar', await text(p, CARD));
    bad = await pictures(p, '06-signed-out', CARD);
    check(bad.length === 0, '8c-whole-in-every-width-and-theme', bad.join(' '));
    await click(p, '[data-action="tynn-ended-close"]');
    check(await gone(p, '[data-tynn-ended]', 10_000) && await has(p, '[data-action="reach-sign-in"]'), '8c2-the-bar-closed-the-card-has-the-button', await text(p, CARD));
    bad = await pictures(p, '06b-signed-out-bar-closed', CARD);
    check(bad.length === 0, '8c3-whole-in-every-width-and-theme', bad.join(' '));
    await click(p, '[data-action="reach-sign-in"]');
    check(await has(p, '[data-tynn-sign-in] [data-form="tynn-code"]', 15_000), '8d-the-button-goes-to-the-sign-in');
    await p.shot(join(OUT, '07-sign-in-1440-dark.png'));
    g.state.signInEnded = false;
    check(await until(() => g.relay.hosts.has(HOST_WORKSTATION), 200_000) && await gone(p, HEAD, 10_000), '8e-signed-in-again-it-is-reachable-and-the-word-goes');
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
}
await over();
