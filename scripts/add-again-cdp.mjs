#!/usr/bin/env node
/**
 * Tynn #1790: a computer that was removed from Tynn is added again with one press, which signs in first where that is needed.
 * Real Genies over the relay, on a TEST MACHINE only.
 *   node scripts/add-again-cdp.mjs <out>
 * The sign-in from before the removal adds nothing back: the press opens the sign-in and waits for it, it can be cancelled, a code
 * that is not taken is said and leaves it waiting, and the sign-in that comes back adds the computer with no other press: once by the
 * code, once by the browser's own way back (genie://, as a second launch brings it). Then the same with the computer signed out. And the plain case: Tynn takes the press as it is.
 * Every press is a real mouse press. WHO ANSWERS: the stand-in Tynn of two-genies-relay.mjs; a stand-in browser that only notes what it was asked to open; the names are made up.
 * `### add-again <check>=PASS|FAIL`, then `### add-again=`.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { Cdp } from './crash-cdp-lib.mjs';
import { seedLivedIn } from './lived-in/world.mjs';
import { HOST_WORKSTATION, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/add-again');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### add-again ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' || detail === undefined ? '' : `  ${String(detail).slice(0, 480)}`}`); if (!ok) failures.push(name); return Boolean(ok); };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        for (const s of [g.host, g.viewer].filter(Boolean)) {
            if (failures.length > 0) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-40)) console.log(l.slice(0, 260)); }
            try { copyFileSync(join(s.genieHome, 'logs', 'genie-host.log'), join(OUT, `${s.name}-genie-host.log`)); } catch { /* said by what follows */ }
        }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### add-again=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-12-min-cap'); void over(); }, 12 * 60_000).unref();

const answers = (method, path, _body, side) => {
    if (side !== 'host' || path !== '/api/v1/this-workstation') return null;
    if (live?.state.removed) return [410, { error: 'workstation_removed', message: 'This machine was removed from Tynn.' }];
    return method === 'GET' ? [200, { workstation: { id: HOST_WORKSTATION, name: 'Studio PC', is_local: true, status: 'active' }, manage_url: `https://tynn.ai/workstations/${HOST_WORKSTATION}?tab=access`, shares: [], accepted_invites: [], links: [] }] : null;
};

/** Taken off Tynn now: only a sign-in from after this moment adds it back. */
const remove = (state) => { state.removed = true; state.removedAt = Date.now(); };
const PAGE = '[data-who-has-access]', ADD = '[data-action="access-add-again"]', CANCEL = '[data-action="access-cancel-add-again"]', WAITING = '[data-access-adding="browser"]', SAID = '[data-access-sign-in-said]', AGAIN = '[data-action="access-open-sign-in"]';
const go = async (p, route) => { await p.evaluate((r) => { window.location.hash = r; return true; }, route); await sleep(400); };
const act = (p, action) => p.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => true, String), action);
const theme = async (p, to) => { await act(p, { kind: 'settings.set', key: 'theme', value: to }); await until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000); };
const shot = async (p, name, width = 1440) => { await closeWhatsNew((expression) => p.evaluate(expression)); await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width - 4, y: 896, button: 'none' }); await sleep(600); await p.shot(join(OUT, `${name}.png`)); };
const SIZES = [[1440, 900], [1000, 900], [480, 900]];
/** Every size, light and dark; nothing may stand out of the page sideways. */
async function pictures(p, name) {
    for (const [width, height] of SIZES) {
        await p.size(width, height); await sleep(500);
        for (const to of ['light', 'dark']) { await theme(p, to); await shot(p, `${name}-${width}-${to}`, width); }
        const out = await p.evaluate((s) => { const c = document.querySelector(s); if (!c) return 'not there'; const r = c.getBoundingClientRect(); return [...c.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > r.right + 1 || b.left < r.left - 1); }).length; }, '[data-access-adding]');
        check(out === 0, `p-${name}-${width}-everything-is-inside-its-card`, String(out));
    }
    await p.size(1440, 900); await sleep(400);
}
async function open(p, state) {
    await go(p, 'genie://settings/remote');
    await gone(p, PAGE);
    await click(p, '[data-settings-nav="access"]');
    return (await has(p, `[data-who-has-access="${state}"]`, 30_000)) === true;
}
const box = (p, selector) => p.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [Math.round(r.left), Math.round(r.top)] : null; }, selector);
async function paste(p, code) {
    await click(p, '[data-access-by-hand] input[name="code"]');
    await p.evaluate(() => { document.querySelector('[data-access-by-hand] input[name="code"]').select(); return true; });
    await p.send('Input.insertText', { text: code });
    await click(p, '[data-access-by-hand] form button');
}

try {
    const env = {};
    const g = live = await twoGenies({ out: OUT, say, tynn: answers, host: { inspect: true, env, seed: (d) => seedLivedIn({ root: dirname(d.home), home: d.home, genie: d.genieHome, env }) } });
    g.state.local = true;
    await g.host.start();
    const mine = g.host.page;
    await until(() => mine.evaluate(() => window.genieTest.snapshot().then((s) => s?.agents?.length > 10)), 60_000);
    await act(mine, { kind: 'settings.set', key: 'do_not_disturb', value: true });
    await uncover(g.host);
    check(await until(() => g.relay.hosts.has(HOST_WORKSTATION), 90_000) && await open(mine, 'read'), '0-CONTROL-this-computer-is-on-tynn');

    // The browser of this computer: it notes what it was asked to open, and what comes back from it is a second launch of Genie.
    const main = await Cdp.connect((await until(async () => (await (await fetch(`http://127.0.0.1:${g.host.port + 200}/json/list`)).json())[0], 30_000)).webSocketDebuggerUrl, 'the main inspector');
    const inMain = async (fn, ...args) => { const frame = await callFunction((method, params) => main.send(method, params), fn, args); if (frame.error || frame.result?.exceptionDetails) throw new Error(JSON.stringify(frame.error ?? frame.result.exceptionDetails).slice(0, 400)); };
    await inMain(() => { const { shell } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'); globalThis.__went = []; shell.openExternal = async (url) => { globalThis.__went.push(url); }; return true; });
    const went = async () => (await main.evaluate('globalThis.__went')).filter((url) => url.includes('/genie/callback')).length;
    const back = (code) => inMain((token) => { const { app } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'); app.emit('second-instance', {}, ['genie', '--', 'genie://oauth/callback?token='.concat(token)], '.', undefined); return true; }, code);

    // ── REMOVED ON TYNN ── and the sign-in from before it adds nothing back.
    remove(g.state);
    check(await open(mine, 'removed') && /This computer was removed from Tynn/.test(await text(mine, PAGE) ?? ''), '1-removed-and-said-so', await text(mine, PAGE));
    check(!/\d/.test(await text(mine, '[data-access-adding]') ?? '1') && !/tynn\.ai|https?:/i.test(await text(mine, '[data-access-adding]') ?? 'https:'), '1b-it-names-no-number-and-no-address', await text(mine, '[data-access-adding]'));
    await pictures(mine, '01-removed');

    // ── THE PRESS WAITS FOR THE SIGN-IN ──
    const before = g.state.registered ?? 0, stood = await box(mine, ADD);
    await click(mine, ADD);
    check(await has(mine, WAITING, 20_000) && await has(mine, `${ADD}[aria-busy="true"]`, 5_000) && /Waiting for your sign-in/.test(await text(mine, ADD) ?? ''), '2-the-button-waits-for-the-sign-in', await text(mine, '[data-access-adding]'));
    check(JSON.stringify(await box(mine, ADD)) === JSON.stringify(stood), '2b-and-stands-where-it-stood', `${stood} -> ${await box(mine, ADD)}`);
    check((g.state.registered ?? 0) === before && g.state.refusedOld >= 1, '2c-CONTROL-tynn-refused-the-sign-in-from-before', `${g.state.refusedOld} refused`);
    check(await until(async () => (await went()) === 1, 10_000), '2d-a-browser-was-asked-to-open-once', `${await went()}`);
    check(!(await has(mine, SAID, 300)), '2e-and-nothing-is-said-to-have-failed');
    await uncover(g.host);
    await pictures(mine, '02-waits');

    // ── CANCELLED ──
    await click(mine, CANCEL);
    const focused = () => mine.evaluate(() => document.activeElement?.getAttribute('data-action') ?? document.activeElement?.tagName ?? null);
    check(await until(async () => (await focused()) === 'access-add-again', 5_000), '3d-the-focus-is-on-the-button-it-began-at', await focused());
    check(await has(mine, '[data-access-adding=""]', 10_000) && await has(mine, `${ADD}:not([aria-busy="true"])`, 5_000) && !(await has(mine, CANCEL, 300)), '3-cancelled-it-is-as-it-was');
    check(await act(mine, { kind: 'integrations.tynnCode', code: g.host.signInCode() }) === true, '3b-CONTROL-a-sign-in-comes-after-it');
    await sleep(5_000);
    check(await open(mine, 'removed') && (g.state.registered ?? 0) === before, '3c-and-adds-nothing');

    // ── ONE PRESS, ONE SIGN-IN ──
    remove(g.state); // that sign-in is from before this one
    await click(mine, ADD);
    await has(mine, WAITING, 20_000);
    await paste(mine, 'a'.repeat(64));
    await sleep(3_000);
    check(await has(mine, WAITING, 1_000) && /did not accept that code/.test(await text(mine, SAID) ?? ''), '4-a-code-that-is-not-taken-says-so-and-it-goes-on-waiting', await text(mine, SAID));
    await pictures(mine, '03-a-code-that-was-not-taken');
    // Cancelled and pressed again: what went wrong before is not said of this one.
    await click(mine, CANCEL);
    await has(mine, `${ADD}:not([aria-busy="true"])`, 10_000);
    await click(mine, ADD);
    check(await has(mine, WAITING, 20_000) && (await sleep(1_500), !(await has(mine, SAID, 300))), '4e-a-new-press-begins-without-the-last-ones-error', await text(mine, '[data-access-adding]'));
    await paste(mine, g.host.signInCode());
    check(await has(mine, '[data-who-has-access="read"]', 45_000), '4b-the-sign-in-adds-it-with-no-other-press', await text(mine, PAGE));
    check(/This computer is on Tynn again, as [^ ]+@[^ ]+/.test(await text(mine, 'body') ?? ''), '4c-and-it-is-said-with-the-account', (/This computer is on Tynn again.{0,60}/.exec(await text(mine, 'body') ?? '') ?? [''])[0]);
    check(g.state.registered === before + 1 && await until(() => g.relay.hosts.has(HOST_WORKSTATION), 60_000), '4d-once-and-it-can-be-reached-again', `${g.state.registered - before} registered`);
    await shot(mine, '04-added-again');

    // ── THE BROWSER'S OWN WAY BACK ── first with a code that is too old, then opened again.
    remove(g.state);
    await open(mine, 'removed');
    const opened = await went(), had = g.state.registered;
    await click(mine, ADD);
    await has(mine, WAITING, 20_000);
    await back('b'.repeat(64));
    check(await has(mine, SAID, 15_000) && /did not accept that code/.test(await text(mine, SAID) ?? '') && await has(mine, WAITING, 300), '7-what-the-browser-brought-was-not-taken-and-the-window-that-waits-says-so', await text(mine, '[data-access-adding]'));
    await shot(mine, '05-the-browser-came-back-too-late');
    await click(mine, AGAIN);
    check(await until(async () => (await went()) === opened + 2, 10_000) && await until(async () => !(await has(mine, SAID, 200)), 10_000), '7b-opened-again-and-the-error-is-gone', `${await went() - opened} opened`);
    await back(g.host.signInCode());
    check(await has(mine, '[data-who-has-access="read"]', 45_000) && g.state.registered === had + 1, '7c-the-browsers-sign-in-adds-it-with-no-other-press', await text(mine, PAGE));
    check(/adding this computer again: waits for the sign-in/.test(g.host.log()) && /adding this computer again: added, with the sign-in that came back/.test(g.host.log()) && !/[ab]{64}/.test(g.host.log()), '7d-the-log-has-it-and-no-code');

    // ── REMOVED, AND SIGNED OUT AS WELL ──
    remove(g.state);
    await open(mine, 'removed');
    await act(mine, { kind: 'integrations.tynnSignOut' });
    await sleep(2_000);
    check(await open(mine, 'removed') && await has(mine, ADD, 5_000), '5-signed-out-it-is-the-same-notice', await text(mine, PAGE));
    await click(mine, ADD);
    await has(mine, WAITING, 20_000);
    await act(mine, { kind: 'integrations.tynnCode', code: g.host.signInCode() });
    check(await has(mine, '[data-who-has-access="read"]', 45_000), '5b-and-the-sign-in-adds-it', await text(mine, PAGE));

    // ── A TYNN THAT TAKES THE PRESS AS IT IS ──
    remove(g.state); g.state.removedAt = undefined;
    await open(mine, 'removed');
    await click(mine, ADD);
    check(await has(mine, '[data-who-has-access="read"]', 45_000), '6-where-no-sign-in-is-needed-none-is-asked', await text(mine, PAGE));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    await live?.host.page?.shot(join(OUT, '99-at-the-failure.png')).catch(() => {});
}
await over();
