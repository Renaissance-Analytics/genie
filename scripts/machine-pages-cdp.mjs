#!/usr/bin/env node
/**
 * Tynn #1285, part 2c: the Marketplace, Plugins, Storage, the question for whoever connects and the bar that names them answer at
 * every button. Two real Genies over the relay, on a TEST MACHINE only; its Marketplace is a stand-in that answers when it is let.
 *   node scripts/machine-pages-cdp.mjs <out>
 * One state a picture:
 *   1 somebody asks to connect     2 a plugin's switch is saving     3 saved, on that machine too
 *   4 Turn off publisher checks is being sent, its question still open     5 done, the question closed
 *   6 Empty trash is being sent, its question still open     7 emptied
 *   8 a package downloads: its button works     9 the download failed: why, and Retry     10 someone may only watch, and Lock is there
 * `### machine-pages <check>=PASS|FAIL`, then `### machine-pages=`.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { WORKSPACE, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/machine-pages');
const failures = [];
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### machine-pages ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### machine-pages=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-14-min-cap'); void over(); }, 14 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

// THE MARKETPLACE: one package, whose own page is held from the press until it is let.
const PACKAGE = 'org.example.notes', MARKET = '/api/v1/marketplace';
const version = { version: '1.1.0', digest: 'a'.repeat(64), key_id: `sha256:${'b'.repeat(64)}`, permissions: { network: { hosts: ['api.example.org'] }, genieApi: [] }, file_count: 3, uncompressed_size: 2048, published_at: '2026-11-08T12:00:00Z', download_url: `https://tynn.ai${MARKET}/packages/${PACKAGE}/versions/1.1.0/download` };
const listing = { id: PACKAGE, name: 'Example Notes', publisher: { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', name: 'Example Publisher', verification: { method: 'domain', identity: 'publisher.example.org' } }, version };
let asked = 0, letGo = () => {};
const gate = new Promise((done) => { letGo = done; });
const market = async (method, path) => {
    if (method !== 'GET' || !path.startsWith(MARKET)) return null;
    if (path === `${MARKET}/packages`) return [200, { packages: [listing], next_cursor: null }];
    if (path === `${MARKET}/publisher-keys`) return [200, { keys: [], next_cursor: null }];
    if (path === `${MARKET}/packages/${PACKAGE}/versions/1.1.0`) { asked += 1; await gate; return [503, { message: 'Not now' }]; }
    return [404, { message: 'Not Found' }];
};

const go = async (p, route) => { await closeWhatsNew((e) => p.evaluate(e)); await p.evaluate((r) => { window.location.hash = r; return true; }, `#${route}`); };
const inView = (p, selector) => p.evaluate(async (sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 300)); return true; }, selector);
/** A button: whether it works, and whether it can be pressed. `null`: it is not there. */
const at = (p, sel) => p.evaluate((s) => { const b = document.querySelector(s); return b ? { busy: b.getAttribute('aria-busy') === 'true', off: b.disabled === true, says: b.textContent } : null; }, sel);
const is = (p, sel, want, ms = 10_000) => until(async () => { const s = await at(p, sel); return want(s) ? s ?? true : null; }, ms, 100);
const works = (s) => s !== null && s.busy && s.off;
const PLUGIN = '[data-plugin="ai.genie.document"]', SWITCH = `${PLUGIN} [data-plugin-switch] [role="switch"]`, CHECKS = '[data-publisher-checks] [role="switch"]';
const plugin = (p) => p.evaluate((card, sw) => ({ on: document.querySelector(sw)?.getAttribute('aria-checked') ?? null, off: document.querySelector(sw)?.disabled ?? null, saving: document.querySelector(`${card} [data-choice-saving]`)?.textContent ?? null }), PLUGIN, SWITCH);
const pluginIs = (p, want, ms = 10_000) => until(async () => { const s = await plugin(p); return want(s) ? s : null; }, ms, 100);
/** The tab of that name on the page. */
const tab = async (p, name) => {
    const there = await until(() => p.evaluate((n) => { const t = [...document.querySelectorAll('[role="tab"]')].find((e) => e.textContent.trim() === n); if (!t) return false; t.setAttribute('data-row-tab', n); return true; }, name), 10_000);
    return Boolean(there) && await click(p, `[data-row-tab="${name}"]`);
};

try {
    let trash = '';
    const g = live = await twoGenies({ out: OUT, say, open: market, grant: { cap: 'control', scope: ['host:all'] }, host: { seed: ({ workspace }) => {
        trash = join(workspace, '.trash', 'old-notes.txt');
        mkdirSync(join(workspace, '.trash'), { recursive: true }); writeFileSync(trash, 'old notes');
    } } });
    await g.host.start(); await g.viewer.start();
    const here = await g.dial(), there = g.host.page;

    // SOMEBODY ASKS TO CONNECT, on that machine's own screen.
    const ALLOW = '[data-action="allow-pair"]';
    const ask = await is(there, ALLOW, (s) => s !== null, 60_000);
    check(ask !== null && !ask.busy && !ask.off && !(await at(there, '[data-action="deny-pair"]')).off, '1-the-question-can-be-answered', words(ask));
    await uncover(g.host);
    await there.shot(join(OUT, '1-somebody-asks-to-connect.png'));
    check(await click(there, ALLOW) && await gone(there, '[data-pair-prompt]', 30_000), '1b-allowed-with-a-press');

    // A PLUGIN'S SWITCH, over a line whose answers are held back.
    await uncover(g.viewer, here);
    for (const p of [here, there]) await go(p, 'genie://settings/plugins');
    const was = await pluginIs(here, (s) => s.on !== null && s.saving === null, 60_000);
    if (!check(was !== null && was.off === false, '2-CONTROL-the-switch-is-there', words(was ?? await plugin(here)))) throw new Error('nothing to press');
    g.relay.hold('answers');
    check(await click(here, SWITCH), '2a-switch-pressed');
    const saving = await pluginIs(here, (s) => s.saving !== null);
    check(saving?.saving === 'Saving…' && saving.on === was.on && saving.off === true, '2-it-is-saving-and-shows-what-the-machine-has', words(saving ?? await plugin(here)));
    await inView(here, PLUGIN);
    await here.shot(join(OUT, '2-a-plugin-is-saving.png'));
    g.relay.release();
    const saved = [await pluginIs(here, (s) => s.saving === null && s.on !== was.on, 30_000), await pluginIs(there, (s) => s.on !== was.on, 30_000)];
    check(saved.every(Boolean), '3-saved-in-both', words([await plugin(here), await plugin(there)]));
    await here.shot(join(OUT, '3-the-plugin-is-saved.png'));

    // TURN OFF PUBLISHER CHECKS: the question stays until the yes.
    const SURE = '[data-action="publisher-checks-off-confirm"]';
    check(await click(here, CHECKS) && await has(here, SURE), '4a-it-asks-first');
    g.relay.hold('answers');
    check(await click(here, SURE), '4b-pressed');
    check(works(await is(here, SURE, works)), '4-its-button-works-and-the-question-is-still-open', words(await at(here, SURE)));
    await here.shot(join(OUT, '4-publisher-checks-are-sent.png'));
    g.relay.release();
    check(await gone(here, SURE, 30_000) && await has(here, '[data-publisher-checks-banner]', 30_000), '5-closed-with-the-yes', words(await at(here, SURE)));
    await here.shot(join(OUT, '5-publisher-checks-are-off.png'));

    // EMPTY TRASH: the same, on a workspace's Storage tab.
    await go(here, `genie://workspace/${WORKSPACE}?view=storage`);
    const EMPTY = '[data-action="storage-empty-trash"]', FOREVER = '[data-action="storage-empty-confirm"]';
    check(await has(here, EMPTY, 90_000) && existsSync(trash), '6-CONTROL-there-is-something-in-the-trash', await text(here, '[data-storage]'));
    check(await click(here, EMPTY) && await has(here, FOREVER), '6a-it-asks-first');
    g.relay.hold('answers');
    check(await click(here, FOREVER), '6b-pressed');
    check(works(await is(here, FOREVER, works)), '6-its-button-works-and-the-question-is-still-open', words(await at(here, FOREVER)));
    await inView(here, FOREVER);
    await here.shot(join(OUT, '6-empty-trash-is-sent.png'));
    g.relay.release();
    check(await gone(here, FOREVER, 30_000) && await until(() => !existsSync(trash), 30_000), '7-closed-with-the-yes-and-the-file-is-gone', await text(here, '[data-storage-category="trash"]'));
    await inView(here, '[data-storage-category="trash"]');
    await here.shot(join(OUT, '7-the-trash-is-empty.png'));

    // THE MARKETPLACE, on that machine: a package's button, and what the other window is told.
    await uncover(g.host);
    check(await tab(there, 'Marketplace'), '8a-the-marketplace-is-open');
    const INSTALL = `[data-marketplace-row="${PACKAGE}"] [data-marketplace-action="install"]`;
    check(await is(there, INSTALL, (s) => s !== null && !s.busy && !s.off, 30_000), '8-CONTROL-the-package-can-be-installed', await text(there, '[data-plugins-tab="marketplace"]'));
    check(await click(there, INSTALL), '8b-install-pressed');
    const downloads = await is(there, INSTALL, works);
    check(downloads !== null && await until(() => asked > 0, 10_000), '8-its-button-works-while-it-downloads', words(downloads ?? await at(there, INSTALL)));
    const told = await until(() => here.evaluate(async () => { const d = await window.genieTestRemote.bridge.features.snapshot(); return d.atWork?.find((w) => w.action === 'marketplace.install') ?? null; }), 10_000);
    check(told !== null && !JSON.stringify(told).includes('example'), '8c-the-other-window-is-told-and-no-name-is-in-it', words(told));
    await inView(there, INSTALL);
    await there.shot(join(OUT, '8-a-package-downloads.png'));
    letGo();
    const RETRY = '[data-marketplace-action="retry"]';
    const why = await is(there, RETRY, (s) => s !== null, 30_000);
    // The error comes with the answer, and the host's list without this download a moment after it: until then both buttons still
    // work. Measured after a held download: 10 to 44 ms, and up to 94 ms on a machine slowed four times. After a second it is a fault.
    const free = await until(async () => { const both = [await at(there, RETRY), await at(there, INSTALL)]; return both.every((s) => s !== null && !s.busy && !s.off) ? both : null; }, 1_000, 25);
    check(why !== null && free !== null, '9-it-says-why-and-can-be-tried-again', words({ first: why, after: free ?? [await at(there, RETRY), await at(there, INSTALL)], says: await text(there, '[data-plugins-tab="marketplace"]') }));
    await inView(there, RETRY);
    await there.shot(join(OUT, '9-the-download-failed.png'));

    // WHO IS CONNECTED: what they may do, from the bar.
    await there.evaluate(() => { for (const r of document.querySelectorAll('[data-connected-mode] [role="radio"]')) r.toggleAttribute('data-row-press', r.textContent.trim() === 'View'); return true; });
    check(await click(there, '[data-connected-mode] [data-row-press]'), '10a-view-pressed');
    check(await until(async () => /view only/.test(await text(there, '[data-connected-here]') ?? ''), 15_000) && !(await at(there, '[data-action="connected-here-lock"]')).off, '10-they-only-watch-and-lock-is-there', await text(there, '[data-connected-here]'));
    await there.shot(join(OUT, '10-they-only-watch.png'));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `at-the-failure-${s.name}.png`)).catch(() => {});
}
letGo();
await over();
