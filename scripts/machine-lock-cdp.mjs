#!/usr/bin/env node
/**
 * Tynn #1351: a locked machine cuts off the devices paired with a PIN too, and they come back by themselves after the unlock. A real
 * Genie, another Genie's window paired with it by its address and a PIN, and a phone's page paired the same way, on a TEST MACHINE
 * only, Linux and Windows.
 *   node scripts/machine-lock-cdp.mjs <out>
 * First "Block changes", the softer thing, in both of its places; then the lock: set in Genie, kept over a restart while Tynn does
 * not answer, lifted and set on tynn.ai; then the two ways out of it from the desk, a machine that was removed and a sign-out.
 * Every press is a real mouse press. One state a picture.
 *
 * WHO ANSWERS: the stand-in Tynn of two-genies-relay.mjs. "Does not answer" is what the lock rests on, this-workstation.
 * With GENIE_REAL_TYNN (real-tynn.mjs) that Tynn answers it, and the row measures how long a lock and an unlock set there take.
 * `### machine-lock <check>=PASS|FAIL`, then `### machine-lock=`.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { askReal, onTynn, REAL } from './real-tynn.mjs';
import { ADDRESS, PHONE_PAGE, standInTailscale } from './stand-in-tailscale.mjs';
import { HOST_WORKSTATION, Page, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/machine-lock');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### machine-lock ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' || detail === undefined ? '' : `  ${String(detail).slice(0, 480)}`}`); if (!ok) failures.push(name); return ok; };
mkdirSync(OUT, { recursive: true });

let live = null, tailnet = null, phoneApp = null, phoneHome = null;
const over = async () => {
    const g = live; live = null;
    phoneApp?.kill();
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-40)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    tailnet?.remove();
    if (phoneHome) try { rmSync(phoneHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (e) { say(`the phone's folder stays: ${e.code}`); }
    console.log(`### machine-lock=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-20-min-cap'); void over(); }, 20 * 60_000).unref();

// ── TYNN ── what it says of this machine, in the fields of its ThisWorkstationController.
const ATLAS = `agent_${'13510001'.repeat(4)}`;
const OWN = '/api/v1/this-workstation', MANAGE = `https://tynn.ai/workstations/${HOST_WORKSTATION}?tab=access`;
const tynn = { status: 'active', away: false, asked: [] };
async function answers(method, path, body, side, headers) {
    if (side !== 'host' || !path.startsWith(OWN)) return null;
    if (method === 'GET') tynn.asked.push(Date.now());
    if (REAL) return askReal(method, path, body, headers['tynn-version']);
    if (tynn.away) return 'drop';
    if (live?.state.removed) return [410, { error: 'workstation_removed', message: 'This machine was removed from Tynn.' }];
    if (method === 'GET' && path === OWN) return [200, { workstation: { id: HOST_WORKSTATION, name: 'Studio PC', is_local: true, status: tynn.status, role: 'pilot' }, manage_url: MANAGE, shares: [], accepted_invites: [], links: [] }];
    if (method === 'POST' && path === `${OWN}/lock`) { tynn.status = 'locked'; return [200, { ok: true }]; }
    return null;
}

const shot = async (p, name) => { await closeWhatsNew((expression) => p.evaluate(expression)); await p.evaluate(() => { for (const b of document.querySelectorAll('button')) if (b.innerText === 'Dismiss') b.click(); return true; }); await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 868, button: 'none' }); await sleep(500); await p.shot(join(OUT, `${name}.png`)); };
const go = async (p, section) => { await p.evaluate((r) => { window.location.hash = r; return true; }, `genie://settings/${section}`); await sleep(400); };
const act = (p, action) => p.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then((v) => JSON.stringify(v ?? null), (e) => `refused: ${e.message ?? e}`), action);
/** What this machine's own window is told of remote access. */
const remoteOf = (p) => p.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => d.remote));
const inside = async (p) => (await remoteOf(p)).connections.map((c) => c.label);
const screenOf = (p) => p.evaluate(() => document.querySelector('[data-mobile]')?.getAttribute('data-mobile') ?? null);
const words = (p) => text(p, '[data-locked-out]').then((t) => t ?? '');
const letIn = (g) => until(async () => { await closeWhatsNew((expression) => g.host.page.evaluate(expression)); return g.host.page.evaluate(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (!b || b.disabled) return false; b.click(); return true; }); }, 60_000, 500);
const pinOf = (p) => until(async () => (await remoteOf(p)).pin?.code ?? null, 20_000);

/** The other Genie's window of this machine, at its address. */
async function deviceWindow(g) {
    await g.viewer.page.evaluate((u) => window.genie.remoteWindows.open(u), ADDRESS);
    const target = await until(async () => (await g.viewer.targets()).find((t) => t.type === 'page' && decodeURIComponent(String(t.url)).includes(`remote=${ADDRESS}`)), 60_000);
    if (!target) throw new Error('the window of the machine never opened');
    const p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    return p;
}
/** A phone: the served page in a browser window of its own, which knows nothing of Genie. */
async function phonePage(address) {
    phoneHome = mkdtempSync(join(tmpdir(), 'phone-page-'));
    writeFileSync(join(phoneHome, 'package.json'), '{"name":"phone-page","main":"main.cjs"}');
    writeFileSync(join(phoneHome, 'main.cjs'), `const { app, BrowserWindow } = require('electron');
app.on('window-all-closed', () => app.quit());
app.whenReady().then(() => { const w = new BrowserWindow({ width: 412, height: 839, show: false, webPreferences: { offscreen: true, backgroundThrottling: false } });
w.webContents.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36');
w.loadURL(process.env.PHONE_ADDRESS); });`);
    const env = { ...process.env, PHONE_ADDRESS: address };
    delete env.NODE_OPTIONS;
    phoneApp = spawn(createRequire(import.meta.url)('electron'), [phoneHome, '--no-sandbox', '--remote-debugging-port=9491', `--user-data-dir=${join(phoneHome, 'data')}`], { env, stdio: 'ignore', windowsHide: true });
    const target = await until(async () => (await (await fetch('http://127.0.0.1:9491/json/list')).json()).find((t) => t.type === 'page' && String(t.url).startsWith(PHONE_PAGE)), 60_000);
    if (!target) throw new Error('the phone never opened its page');
    const p = await Page.connect(target.webSocketDebuggerUrl);
    await p.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 839, deviceScaleFactor: 2, mobile: true });
    return p;
}

const LOCKED = /^\S+ is locked\. Unlock it on tynn\.ai\. .*stays paired and connects again by itself once it is unlocked\.$/;
const bothOut = async (d) => (await words(d.desk)) !== '' && (await words(d.phone)) !== '';
const bothIn = async (d) => (await words(d.desk)) === '' && (await words(d.phone)) === '' && (await inside(d.mine())).length === 2;
const since = (t) => Math.round((Date.now() - t) / 100) / 10;

/** WITH THE REAL TYNN: how long a lock and an unlock set there take to reach this machine and the devices. */
async function measured(d) {
    for (let n = 1; n <= 4; n += 1) {
        await sleep(n * 7_000); // not always at the same moment of the 30 seconds
        for (const what of ['lock', 'unlock']) {
            onTynn(what);
            const began = Date.now(), wanted = what === 'lock';
            const heard = await until(async () => Boolean((await remoteOf(d.mine())).machineLock) === wanted, 60_000, 250), at = since(began);
            const done = await until(() => (wanted ? bothOut(d) : bothIn(d)), 60_000, 250), all = since(began);
            check(heard === true && at <= 33 && done === true, `m${n}-${what}-on-tynn`, `this machine heard it after ${at} s, both devices were ${wanted ? 'cut off' : 'back'} after ${all} s`);
            if (wanted) await sleep(20_000);
        }
    }
    const last = tynn.asked.slice(-6), gaps = last.slice(1).map((t, i) => Math.round((t - last[i]) / 1000));
    say(`Tynn was asked every ${gaps.join(', ')} s`);
}

try {
    tailnet = standInTailscale(OUT);
    const g = live = await twoGenies({ out: OUT, say, tynn: answers, host: { agents: [{ id: ATLAS, name: 'atlas' }], seed: (at) => writeFileSync(join(at.workspace, 'project.json'), `${JSON.stringify({ name: 'Shop front' }, null, 2)}\n`) } });
    await g.host.start(); await g.viewer.start();
    let mine = g.host.page;
    const DEVICES = join(g.host.runtime, 'remote-devices.json'), paired = () => JSON.parse(readFileSync(DEVICES, 'utf8')).devices.map((x) => x.id).sort().join();

    // ── TWO DEVICES, EACH PAIRED WITH A PIN ──
    await uncover(g.host);
    await go(mine, 'remote');
    if (!(await until(async () => (await remoteOf(mine)).url === ADDRESS, 60_000))) throw new Error(`the machine does not listen: ${JSON.stringify(await remoteOf(mine))}`);
    await click(mine, '[data-action="pair-device"]');
    await click(mine, '[data-action="pair-next"]');
    const phone = await phonePage(`${PHONE_PAGE}#pin=${await pinOf(mine)}`);
    await letIn(g);
    check(await until(async () => (await inside(mine)).length === 1, 60_000), '0-CONTROL-a-phone-is-paired-and-connected', `${JSON.stringify(await inside(mine))} ${await screenOf(phone)}`);
    await act(mine, { kind: 'remote.issuePin' });
    const pin = await pinOf(mine);
    const desk = await deviceWindow(g);
    await uncover(g.viewer, desk);
    for (const [name, value] of [['host', ADDRESS], ['pin', String(pin)], ['label', 'my desk']]) {
        await click(desk, `[data-form="connect-remote"] input[name="${name}"]`);
        await desk.evaluate((n) => { document.querySelector(`[data-form="connect-remote"] input[name="${n}"]`).select(); return true; }, name);
        await desk.send('Input.insertText', { text: value });
    }
    await click(desk, '[data-form="connect-remote"] button[type="submit"]');
    await letIn(g);
    check(await until(async () => (await inside(mine)).length === 2, 60_000), '0b-CONTROL-and-another-computer', JSON.stringify(await inside(mine)));
    let began = 0;
    // On disk a moment after the second one is in.
    await until(() => paired().split(',').length === 2, 15_000);
    const ids = paired(), d = { desk, phone, mine: () => mine };

    if (REAL) { await measured(d); await over(); }

    // ── BLOCK CHANGES ── the softer thing: in both of its places, undone there, and nobody is cut off.
    await uncover(g.host);
    await go(mine, 'remote');
    const PLACE = '[data-remote-lock] button', BAR = '[data-connected-here]', BAR_BLOCK = '[data-action="connected-here-lock"]', BAR_ALLOW = '[data-action="connected-here-unlock"]';
    await has(mine, BAR);
    check(await text(mine, PLACE) === 'Block changes' && await text(mine, BAR_BLOCK) === 'Block changes' && /they can still look/.test(await text(mine, '[data-remote-lock]') ?? ''), '1-both-places-offer-to-block-changes', `${await text(mine, '[data-remote-lock]')} | ${await text(mine, BAR)}`);
    await shot(mine, '01-changes-allowed');
    // The phone is in an agent's chat, and what it sends arrives.
    await mine.evaluate((id) => (window.genieTest ?? window.genie).prompt(id, 'Say hello.').then(() => true), ATLAS);
    const arrived = (words) => mine.evaluate((id, w) => (window.genieTest ?? window.genie).agentDetail(id).then((a) => JSON.stringify(a?.rows ?? []).includes(w)), ATLAS, words);
    const write = async (message) => {
        await click(phone, '[data-mobile-composer] textarea');
        await phone.evaluate(() => { document.querySelector('[data-mobile-composer] textarea').select(); return true; });
        await phone.send('Input.insertText', { text: message });
    };
    const box = () => phone.evaluate(() => { const t = document.querySelector('[data-mobile-composer] textarea'); return t && { text: t.value, off: t.matches(':disabled'), send: document.querySelector('[data-action="send-prompt"]').matches(':disabled') }; });
    await click(phone, `[data-mobile-agent="${ATLAS}"]`);
    await has(phone, '[data-mobile-composer] textarea', 60_000);
    await write('Sent while allowed');
    await click(phone, '[data-action="send-prompt"]');
    check(await until(() => arrived('Sent while allowed'), 20_000), '1a-CONTROL-what-the-phone-sends-arrives', await text(phone, '[data-send-refusal]'));
    await until(async () => (await box())?.text === '', 10_000);
    await write('Written while allowed');
    check(await text(phone, '[data-only-look]') === null, '1a2-CONTROL-the-chat-says-nothing-of-it');
    await click(mine, PLACE);
    began = Date.now();
    const why = await until(() => text(phone, '[data-only-look]'), 10_000, 50), took = Date.now() - began, blocked = await box();
    check(/^Changes are blocked on \S+: you can look, not change anything, until somebody there allows them again\.$/.test(why ?? '') && took < 2_000, '1c-the-chat-says-so-at-once-before-anything-is-sent', `${why} | ${took} ms`);
    check(blocked?.text === 'Written while allowed' && blocked.off && blocked.send, '1c2-the-words-are-kept-and-nothing-can-be-sent', JSON.stringify(blocked));
    await shot(phone, '03-blocked-in-the-chat');
    check(await has(mine, BAR_ALLOW) && await text(mine, PLACE) === 'Allow changes' && await text(mine, BAR_ALLOW) === 'Allow changes' && /Changes from other machines are refused until you allow them again; they can still look\./.test(await text(mine, '[data-remote-lock]') ?? ''), '1b-blocked-both-offer-to-allow-them', `${await text(mine, '[data-remote-lock]')} | ${await text(mine, BAR)}`);
    await shot(mine, '02-changes-blocked');
    await uncover(g.viewer, desk);
    check(await until(async () => /changes blocked/.test(await text(desk, 'body') ?? ''), 15_000), '1d-and-the-other-computer');
    await shot(desk, '04-changes-blocked-on-the-other-computer');
    await uncover(g.host);
    await click(mine, BAR_ALLOW);
    began = Date.now();
    const freed = await gone(phone, '[data-only-look]', 10_000), freedIn = Date.now() - began;
    check(freed && freedIn < 2_000, '1f-the-phone-has-its-controls-again-at-once', `${freedIn} ms`);
    check(await has(mine, BAR_BLOCK) && await text(mine, PLACE) === 'Block changes', '1e-allowed-again-from-the-bar');
    check((await box())?.text === 'Written while allowed', '1f2-with-the-words-it-had');
    await click(phone, '[data-action="send-prompt"]');
    check(await until(() => arrived('Written while allowed'), 20_000), '1f3-which-go-now', await text(phone, '[data-send-refusal]'));
    // Its list says it too, without a reload and after one.
    await click(phone, '[data-action="back"]');
    check(await has(phone, `[data-mobile-agent="${ATLAS}"]`, 20_000) && await text(phone, '[data-locked]') === null, '1g-CONTROL-the-phone-is-at-its-list');
    await click(mine, PLACE);
    began = Date.now();
    const listed = await until(() => text(phone, '[data-locked]'), 10_000, 50), listedIn = Date.now() - began;
    check(/Changes are blocked on/.test(listed ?? '') && listedIn < 2_000, '1g2-which-says-so-at-once', `${listedIn} ms | ${listed}`);
    await shot(phone, '03b-changes-blocked-on-the-phone');
    await phone.send('Page.reload');
    await sleep(1_000);
    check(/Changes are blocked on/.test(await until(() => text(phone, '[data-locked]'), 30_000) ?? '') && await until(async () => (await inside(mine)).length === 2, 20_000) && await words(phone) === '', '1g3-opened-again-it-says-so-and-is-let-in', await text(phone, '[data-locked]'));
    await click(mine, PLACE);
    check(await gone(phone, '[data-locked]', 5_000) && (await screenOf(phone)) === 'shell', '1g4-allowed-again-it-is-gone');

    // ── WHO IS CUT OFF BY WHAT ──
    await go(mine, 'access');
    await has(mine, '[data-who-has-access="read"]', 30_000);
    await click(mine, '[data-action="let-in-change"]');
    check(await has(mine, '[data-let-in] [data-access-by-pin]'), '2-fewer-let-in-does-not-touch-paired-devices', await text(mine, '[data-access-by-pin]'));
    await shot(mine, '05-let-fewer-in');
    await click(mine, '[data-action="dialog-cancel"]'); await gone(mine, '[data-let-in]');
    await click(mine, '[data-action="remove-machine"]');
    check(await has(mine, '[data-remove-machine] [data-access-by-pin]'), '2b-nor-does-removing-it', await text(mine, '[data-access-by-pin]'));
    await shot(mine, '06-remove');
    await click(mine, '[data-action="dialog-cancel"]'); await gone(mine, '[data-remove-machine]');
    await click(mine, '[data-action="lock-machine"]');
    check(await has(mine, '[data-lock-paired]') && await gone(mine, '[data-access-by-pin]', 1_000) && /Devices paired with a PIN are cut off too\. After the unlock they connect again, without pairing again\./.test(await text(mine, '[data-lock-machine]') ?? ''), '2c-a-lock-does', await text(mine, '[data-lock-machine]'));
    await shot(mine, '07-lock');
    check((await inside(mine)).length === 2, '2d-CONTROL-both-are-connected-until-it-is-pressed');

    // ── LOCKED IN GENIE ──
    await click(mine, '[data-action="lock-confirm"]');
    began = Date.now();
    check(await until(() => bothOut(d), 15_000, 100) && (await inside(mine)).length === 0, '3-both-are-cut-off-at-once', `${since(began)} s after the press`);
    check(LOCKED.test((await words(desk)).replace(/Open tynn\.ai /, '')) && LOCKED.test((await words(phone)).replace(/Open tynn\.ai /, '')), '3b-both-read-why-and-where', `${await words(desk)} | ${await words(phone)}`);
    await has(mine, '[data-access-held="locked"]');
    await sleep(6_000); // its note goes by itself
    await shot(mine, '08-locked');
    await go(mine, 'remote');
    check(await has(mine, '[data-machine-locked="locked"]') && await gone(mine, '[data-action="pair-device"]', 1_000) && /This computer is locked/.test(await text(mine, '[data-machine-locked]') ?? ''), '3c-remote-access-says-so-and-offers-no-PIN', await text(mine, '[data-machine-locked]'));
    await shot(mine, '09-locked-remote-access');
    const refused = await act(mine, { kind: 'remote.issuePin' });
    check((await remoteOf(mine)).pin === null, '3d-nor-gives-one-out', refused);
    await shot(phone, '10-locked-on-the-phone');
    await uncover(g.viewer, desk);
    await shot(desk, '11-locked-on-the-other-computer');
    await sleep(20_000);
    check(await bothOut(d) && (await inside(mine)).length === 0 && ids.includes(',') && paired() === ids, '3e-they-try-again-and-stay-out-and-paired', `${ids} | ${paired()}`);
    await uncover(g.host);
    await act(mine, { kind: 'settings.set', key: 'theme', value: 'light' });
    check(await until(() => mine.evaluate(() => !document.documentElement.classList.contains('dark')), 10_000), '3f-this-computer-goes-on');
    await shot(mine, '12-locked-remote-access-light');
    await act(mine, { kind: 'settings.set', key: 'theme', value: 'dark' });

    // ── OVER A RESTART, WHILE TYNN DOES NOT ANSWER ──
    tynn.away = true;
    mine = await g.host.restart();
    const seen = [];
    began = Date.now();
    while (Date.now() - began < 40_000) { seen.push((await inside(mine)).length); await sleep(500); }
    check((await remoteOf(mine)).url === ADDRESS && Boolean((await remoteOf(mine)).machineLock) && seen.every((n) => n === 0), '4-restarted-without-tynn-it-is-locked-from-the-start', `${seen.length} looks, at most ${Math.max(...seen)} connected`);
    check(await until(() => bothOut(d), 20_000), '4b-and-they-read-the-same', `${await words(desk)} | ${await words(phone)}`);

    // ── UNLOCKED ON TYNN ──
    tynn.away = false; tynn.status = 'active';
    began = Date.now();
    check(await until(() => bothIn(d), 330_000, 250) && paired() === ids, '5-unlocked-on-tynn-both-are-back-without-pairing', `${since(began)} s after Tynn answered again; ${paired()}`);

    // ── LOCKED ON TYNN ──
    tynn.status = 'locked';
    began = Date.now();
    check(await until(() => bothOut(d), 60_000, 250), '6-locked-on-tynn-both-are-cut-off', `${since(began)} s after it was set there`);

    // ── UNLOCKED ON TYNN WHILE REMOTE ACCESS IS OFF, AND THE PERSON COMES BACK ── (the window hears that it has the focus again)
    const back = () => mine.evaluate(() => { window.dispatchEvent(new Event('focus')); return true; });
    await go(mine, 'remote');
    await act(mine, { kind: 'settings.set', key: 'remote_access', value: false });
    check(await until(async () => (await remoteOf(mine)).enabled === false, 10_000) && await has(mine, '[data-machine-locked="locked"]'), '6b-remote-access-off-it-still-says-locked');
    await back();
    check(await has(mine, '[data-lock-ask="still-locked"]', 10_000), '6c-coming-back-asks-and-says-what-came-of-it', await text(mine, '[data-lock-ask]'));
    await shot(mine, '15-asked-and-still-locked');
    await sleep(4_000);
    tynn.status = 'active';
    began = Date.now();
    await back();
    check(await gone(mine, '[data-machine-locked]', 5_000), '6d-unlocked-there-it-is-open-as-soon-as-they-come-back', `${since(began)} s`);
    tynn.status = 'locked';
    await act(mine, { kind: 'settings.set', key: 'remote_access', value: true });
    check(await until(async () => Boolean((await remoteOf(mine)).machineLock), 40_000) && await until(() => bothOut(d), 60_000, 250), '6e-on-again-it-hears-the-next-lock');

    // ── REMOVED FROM TYNN WHILE LOCKED: the way out from the desk ──
    g.state.removed = true;
    mine = await g.host.restart();
    await uncover(g.host);
    await go(mine, 'remote');
    check(await has(mine, '[data-machine-locked="removed"]', 60_000) && await bothOut(d), '7-removed-there-it-stays-locked-and-says-how-to-get-out', await text(mine, '[data-machine-locked]'));
    await shot(mine, '13-locked-and-removed');
    tynn.status = 'active'; // what a machine is that was just added
    await click(mine, '[data-action="machine-lock-access"]');
    await has(mine, '[data-who-has-access="removed"]', 30_000);
    await click(mine, '[data-action="access-add-again"]');
    began = Date.now();
    check(await until(() => bothIn(d), 60_000, 250) && paired() === ids, '7b-added-again-it-is-open-and-both-are-back', `${since(began)} s after the press`);

    // ── SIGNED OUT WHILE LOCKED ──
    tynn.status = 'locked';
    await until(() => bothOut(d), 60_000, 250);
    await uncover(g.host);
    await act(mine, { kind: 'integrations.tynnSignOut' });
    await go(mine, 'remote');
    check(await has(mine, '[data-machine-locked="signed-out"]', 30_000), '8-signed-out-it-says-to-sign-in', await text(mine, '[data-machine-locked]'));
    await shot(mine, '14-locked-and-signed-out');
    tynn.status = 'active';
    await sleep(35_000);
    check(await bothOut(d) && (await inside(mine)).length === 0, '8b-a-sign-out-lifts-nothing');
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `99-at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
