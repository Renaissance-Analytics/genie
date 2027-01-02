#!/usr/bin/env node
/**
 * Tynn #1117: who comes in to this computer, and who waits at its door. Real Genies over the relay, on a TEST MACHINE only.
 *   node scripts/who-gets-in-cdp.mjs <out>
 * One: a person's own computer with a workspace somebody works in. Another of their registered computers comes in without a question; a
 * device of theirs that is not registered asks, and so does a person who was given access. Two people on its list are not let in yet:
 * the amber words in the menus, on the page, and the small count where the menu is folded to its icons, wide and on a phone's width.
 * Two (Linux, as those are): a cloud workstation with nobody sitting at it, its app ended and its host alone. Its owner's connected
 * Genie lets somebody in, also when the owner comes after them, and says on the desktop that somebody waits while its window is away; and with no owner connected the guest is told that, and nothing else.
 * Every press is a real mouse press. WHO ANSWERS: the stand-in Tynn of two-genies-relay.mjs; the names are made up.
 * `### who-gets-in <check>=PASS|FAIL`, then `### who-gets-in=`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { NOTES, SHOP, seedLivedIn } from './lived-in/world.mjs';
import { HOST_WORKSTATION, MANAGED_WORKSTATION, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/who-gets-in');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### who-gets-in ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' || detail === undefined ? '' : `  ${String(detail).slice(0, 480)}`}`); if (!ok) failures.push(name); return Boolean(ok); };
mkdirSync(OUT, { recursive: true });

let live = null;
async function endAll(which) {
    const g = live; live = null;
    if (!g) return;
    for (const s of [g.host, g.viewer, g.second].filter(Boolean)) {
        if (failures.length > 0) { console.log(`--- ${which}: ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        try { copyFileSync(join(s.genieHome, 'logs', 'genie-host.log'), join(OUT, `${which}-${s.name}-genie-host.log`)); } catch { /* said by what follows */ }
    }
    await g.end().then((ok) => check(ok, `z-${which}-everything-started-is-ended`), (e) => check(false, `z-${which}-the-end`, e.message));
}
const over = async () => {
    await endAll('at-the-end');
    console.log(`### who-gets-in=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-18-min-cap'); void over(); }, 18 * 60_000).unref();

// ── TYNN ──
const at = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
// As Tynn says it: the example its contract pins for the date Genie speaks.
const THIS = JSON.parse(readFileSync(new URL('../contracts/tynn-rest/2026-12-31/shapes.json', import.meta.url), 'utf8')).bodies.this_workstation.example;
const share = (id, grantee_name, grantee_email, capability, workspaces, days, held = false) => ({ ...THIS.shares[1], id, grantee_name, grantee_email, capability, all_workspaces: workspaces === null, workspace_ids: workspaces ?? [], created_at: at(-days), held });
const tynn = { shares: [
    share('sh_mara', 'Mara Lindqvist', 'mara@example.com', 'control', null, 104), share('sh_tobias', 'Tobias Renner', 'tobias@example.com', 'control', [SHOP], 83, true),
    share('sh_ines', 'Ines Okafor', 'ines@example.com', 'readonly', [SHOP], 82, true), share('sh_kim', 'Kim Aalto', 'kim@example.com', 'control', [SHOP], 12),
] };
const answers = (method, path, _body, side) => (side === 'host' && method === 'GET' && path === '/api/v1/this-workstation' ? [200, {
    workstation: { id: HOST_WORKSTATION, name: 'Studio PC', is_local: true, status: 'active' }, manage_url: `https://tynn.ai/workstations/${HOST_WORKSTATION}?tab=access`, shares: tynn.shares, accepted_invites: [], links: [],
}] : null);
/** What a grant says of who comes. An older Tynn's value for the machine may still be in it, and decides nothing. */
const OWN = { src: 'owner', share_origin: undefined, sub: 'user-host', name: 'Studio Person', cap: 'control', scope: ['host:all'] };
const REGISTERED = { ...OWN, src_ws: 'ws_sample_viewer', aud_role: 'drone' }, UNREGISTERED = { ...OWN, aud_role: 'pilot' };
const GIVEN = { src: 'share', share_origin: 'member', cap: 'control', scope: [`workspace:${SHOP}`], aud_role: 'pilot' };

// ── A PERSON'S HANDS ──
const CARD = '[data-pair-prompt]', ALLOW = '[data-action="allow-pair"]', DENY = '[data-action="deny-pair"]', WAITS = '[data-notice="reconnecting"]';
const isIn = (p) => p.evaluate(() => window.genieTestRemote?.state()?.connected === true);
const go = async (p, route) => { await p.evaluate((r) => { window.location.hash = r; return true; }, route); await sleep(400); };
const act = (p, action) => p.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => true, String), action);
const theme = async (p, to) => { await act(p, { kind: 'settings.set', key: 'theme', value: to }); await until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000); };
const shot = async (p, name, width = 1440) => { await closeWhatsNew((expression) => p.evaluate(expression)); await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width - 4, y: 896, button: 'none' }); await sleep(600); await p.shot(join(OUT, `${name}.png`)); };
const leave = async (p) => { await p.evaluate('setTimeout(() => window.close(), 50); true').catch(() => {}); p.close(); await sleep(2_500); };
/** The sign on screen: its words or its number, and whether it is whole, inside the window and with nothing over it. */
const signAt = (p, where) => p.evaluate((s) => {
    const e = [...document.querySelectorAll(`${s} [data-not-let-in]`)].find((x) => x.getBoundingClientRect().width > 0);
    if (!e) return null;
    const b = e.getBoundingClientRect(), top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2), named = e.closest('[aria-label]')?.getAttribute('aria-label') ?? null;
    return { text: e.textContent, whole: e.scrollWidth <= e.clientWidth + 1 && b.left >= 0 && b.right <= innerWidth && top !== null && (e.contains(top) || top.contains(e)), named, at: [Math.round(b.left), Math.round(b.top)] };
}, where);

/** The shop's name, longer than a card's line: it is said whole. */
const SHOP_NAME = 'Riverside Print Works storefront, spring catalogue and wholesale orders';
const nameShop = (root) => { const file = join(root, 'riverside-print-works-storefront', 'project.json'); writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), name: SHOP_NAME }, null, 2)); };

async function ownComputer() {
    const env = {};
    const g = live = await twoGenies({ out: OUT, say, tynn: answers, grant: REGISTERED, viewer: { inspect: true }, host: { inspect: true, env, seed: (d) => { const world = seedLivedIn({ root: dirname(d.home), home: d.home, genie: d.genieHome, env }); nameShop(dirname(d.home)); return world; } } });
    g.state.local = true;
    await g.host.start(); await g.viewer.start();
    const mine = g.host.page;
    await until(() => mine.evaluate(() => window.genieTest.snapshot().then((s) => s?.agents?.length > 10)), 60_000);
    await act(mine, { kind: 'settings.set', key: 'do_not_disturb', value: true });

    // ── AN OWN REGISTERED COMPUTER ──
    await uncover(g.viewer);
    let there = await g.dial();
    let asked = false;
    check(await until(async () => { asked ||= await mine.evaluate((s) => document.querySelector(s) !== null, CARD); return isIn(there); }, 60_000), '1-an-own-registered-computer-comes-in', await text(there, 'body'));
    check(!asked && !(await mine.evaluate((s) => document.querySelector(s) !== null, CARD)), '1b-and-nobody-was-asked');
    await uncover(g.viewer, there);
    await shot(there, '01-own-registered-computer');
    if (process.platform === 'win32') {
        // What a press on its notice asks for, where a window can be minimised (Tynn #1817). Hyprland has none.
        const main = await g.viewer.main();
        await main('minimize');
        check(await until(() => main('isMinimized'), 10_000), '1c-CONTROL-the-window-of-the-other-computer-is-minimised');
        await there.evaluate(() => window.genie.remoteWindows.toFront().then(() => true));
        check(await until(() => main('isUp'), 10_000), '1c-it-comes-up-from-there');
    }
    await leave(there);

    // ── AN OWN DEVICE THAT IS NOT REGISTERED ──
    g.state.grant = UNREGISTERED;
    await uncover(g.viewer);
    there = await g.dial();
    await uncover(g.host);
    check(await has(mine, CARD, 60_000), '2-an-own-device-that-is-not-registered-asks');
    const own = await text(mine, CARD) ?? '';
    check(/Let this device in\?/.test(own) && /signed in to Tynn as Studio Person and is not one of your registered computers/.test(own) && /Allow only if this is you/.test(own), '2b-the-card-says-what-it-is', own);
    for (const to of ['dark', 'light']) { await theme(mine, to); await shot(mine, `02-own-device-asks-1440-${to}`); }
    await mine.size(390, 844); await sleep(500);
    await shot(mine, '02-own-device-asks-390-light', 390);
    await theme(mine, 'dark'); await shot(mine, '02-own-device-asks-390-dark', 390);
    await mine.size(1440, 900);
    check(!(await isIn(there)) && /Waiting for .* to let you in/.test(await text(there, WAITS) ?? ''), '2c-it-is-not-in-and-says-that-it-waits', await text(there, WAITS));
    await uncover(g.viewer, there); await shot(there, '03-the-device-waits'); await uncover(g.host);
    check(await click(mine, ALLOW) && await until(() => isIn(there), 30_000), '2d-after-Allow-it-is-in');
    check(await there.evaluate(() => window.genieTestRemote?.state()?.isOwner ?? null) !== false, '2e-with-its-owners-rights');
    // Its network is gone for a moment: it comes back by itself, and nobody is asked.
    g.relay.drop();
    check(await until(async () => !(await isIn(there)), 20_000, 50), '2f-CONTROL-its-connection-was-lost');
    asked = false;
    check(await until(async () => { asked ||= await mine.evaluate((s) => document.querySelector(s) !== null, CARD); return isIn(there); }, 60_000), '2g-it-is-back-by-itself', await text(there, 'body'));
    check(!asked && !(await mine.evaluate((s) => document.querySelector(s) !== null, CARD)), '2h-and-nobody-was-asked-again');
    check(await until(() => there.evaluate(() => window.genieTestRemote?.state()?.driving === true), 20_000), '2h-and-it-drives-again', await text(there, '[data-remote-says]'));
    await leave(there);
    // Closed by its person, it is another visit.
    await uncover(g.viewer);
    there = await g.dial();
    await uncover(g.host);
    check(await has(mine, CARD, 60_000) && !(await isIn(there)) && await click(mine, DENY), '2i-opened-again-it-asks');
    await leave(there);

    // ── A PERSON WHO WAS GIVEN ACCESS ──
    g.state.grant = GIVEN;
    await uncover(g.viewer);
    const desktop = process.platform === 'linux' ? await desktopOf(g.host) : null;
    if (desktop) await windowsAway(mine);
    there = await g.dial();
    if (desktop) {
        // This computer's own notice is the app's.
        const notice = await until(() => desktop.up('Visiting Person'), 60_000);
        await windowsAway(mine);
        check(Boolean(notice) && !(await mine.evaluate(() => document.hasFocus())), '3-CONTROL-the-app-says-it-on-the-desktop-with-its-window-away', JSON.stringify(desktop.lines).slice(-400));
        // A notice stands for minutes: the memory is cleaned up meanwhile, and the press must arrive all the same.
        await (await g.host.main())('collect'); await sleep(500);
        if (notice) desktop.press(notice);
        check(await until(() => mine.evaluate(() => document.hasFocus()), 15_000) && /Let Visiting Person in/.test(await text(mine, CARD) ?? ''), '3-pressed-it-brings-the-window-up-with-their-card', `in front: ${hypr('-j', 'activewindow').replace(/\s+/g, ' ').slice(0, 300)}; ${await text(mine, CARD)}`);
        desktop.end();
    }
    await uncover(g.host);
    check(await has(mine, CARD, 60_000), '3-a-person-given-access-asks');
    const person = await text(mine, CARD) ?? '';
    check(/Let Visiting Person in\?/.test(person) && /wants to connect to .*, with the access you gave\./.test(person) && person.includes(`the ${SHOP_NAME} workspace`), '3b-the-card-says-who-and-what-they-reach', person);
    for (const [width, height] of [[1440, 900], [390, 844]]) {
        await mine.size(width, height); await sleep(500);
        const over = await mine.evaluate((s) => { const e = document.querySelector(s); return [e.scrollWidth - e.clientWidth, document.documentElement.scrollWidth - innerWidth]; }, CARD);
        check(over.every((n) => n <= 1), `3b-a-long-name-stays-in-the-card-${width}`, JSON.stringify(over));
        for (const to of ['light', 'dark']) { await theme(mine, to); await shot(mine, `04-a-person-asks-${width}-${to}`, width); }
    }
    await mine.size(1440, 900); await sleep(300);
    check(!(await isIn(there)), '3c-they-are-not-in');
    check(await click(mine, DENY) && await until(async () => /did not let you in/.test(await text(there, 'body') ?? ''), 30_000), '3d-after-Deny-they-are-told', await text(there, 'body'));
    await uncover(g.viewer, there); await shot(there, '05-denied');
    await leave(there);
    await uncover(g.viewer);
    there = await g.dial();
    await uncover(g.host);
    check(await has(mine, CARD, 60_000) && await click(mine, ALLOW) && await until(() => isIn(there), 30_000), '3e-asked-again-and-allowed-they-are-in');
    await leave(there);

    // ── TWO PEOPLE ARE NOT LET IN YET ── said without anybody having opened the page.
    await go(mine, 'genie://dashboard');
    check(await has(mine, '[data-nav="genie://settings"] [data-not-let-in]', 330_000), '4-the-menu-says-it-before-the-page-was-opened');
    const SETTINGS = '[data-nav="genie://settings"]', NAV = '[data-settings-nav="access"]';
    let sign = await signAt(mine, SETTINGS);
    check(sign?.text === '2 not let in' && sign.whole, '4b-in-words-at-Settings', JSON.stringify(sign));
    await go(mine, 'genie://settings/general'); await has(mine, NAV);
    // The settings menu folds to its icons where the page is narrow, as it is beside the chat.
    const menu = () => mine.evaluate(() => document.querySelector('[data-settings-menu]')?.getAttribute('data-settings-menu') ?? null);
    sign = await signAt(mine, NAV);
    check(await menu() === 'icons' && sign?.text === '2' && sign.whole && /2 not let in/.test(sign.named ?? ''), '4c-and-at-Who-has-access-folded-a-count', JSON.stringify(sign));
    await mine.size(1920, 1000); await until(async () => await menu() === 'full', 10_000); await sleep(600);
    sign = await signAt(mine, NAV);
    check(await menu() === 'full' && sign?.text === '2 not let in' && sign.whole, '4c-and-in-words-where-the-menu-has-them', JSON.stringify(sign));
    const cut = await mine.evaluate((s) => [...document.querySelectorAll(`${s}, ${s} *`)].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible').map((e) => e.textContent), NAV);
    check(cut.length === 0, '4c-and-its-name-is-read-whole-beside-it', JSON.stringify(cut));
    await shot(mine, '09-settings-menu-in-words-1920-dark', 1920);
    await mine.size(1440, 900); await sleep(600);
    await click(mine, NAV);
    check(await has(mine, '[data-who-has-access="read"]', 30_000) && /2 people on this list are not let in yet/.test(await text(mine, '[data-access-waiting]') ?? ''), '4d-and-the-page', await text(mine, '[data-access-waiting]'));
    const marked = await mine.evaluate(() => [...document.querySelectorAll('[data-access-not-let-in]')].map((e) => e.closest('[data-access-row]')?.getAttribute('data-access-id') ?? null));
    check(JSON.stringify(marked) === JSON.stringify(['sh_tobias', 'sh_ines']), '4e-at-those-two-rows', JSON.stringify(marked));
    check((await mine.evaluate(() => document.querySelector('[data-action="let-in-on-tynn"]')?.getAttribute('href'))) === `https://tynn.ai/workstations/${HOST_WORKSTATION}?tab=access`, '4f-and-leads-to-this-machine-on-tynn');
    // Nothing runs in this workspace, so its agents stand under Stopped.
    await go(mine, 'genie://dashboard');
    check(await click(mine, '[data-dashboard-filter="stopped"]') && await has(mine, '[data-dashboard-list] [data-agent]', 10_000), '5-CONTROL-the-dashboard-shows-its-agents');
    for (const [width, height] of [[1440, 900], [390, 844]]) {
        await mine.size(width, height); await sleep(600);
        for (const to of ['dark', 'light']) {
            await theme(mine, to);
            for (const [route, name] of [['genie://dashboard', '10-dashboard'], [`genie://workspace/${SHOP}`, '11-workspace'], ['genie://settings/general', '12-settings'], ['genie://settings/access', '13-who-has-access']]) {
                await go(mine, route); await sleep(900);
                await shot(mine, `${name}-${width}-${to}`, width);
                const over = await mine.evaluate(() => document.documentElement.scrollWidth - innerWidth);
                check(over <= 0, `5-nothing-runs-out-${name}-${width}-${to}`, over);
                if (name !== '13-who-has-access') continue;
                // What to do about it is read in lines, not one word under the other.
                const lines = await mine.evaluate(() => { const e = document.querySelector('[data-access-waiting-words]'); return e ? Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)) : null; });
                check(lines !== null && lines <= (width === 390 ? 6 : 1), `5c-who-waits-is-read-in-lines-${width}-${to}`, lines);
            }
        }
        if (width === 390) {
            await go(mine, 'genie://dashboard');
            const small = await signAt(mine, SETTINGS);
            check(small?.text === '2' && small.whole && /2 not let in/.test(small.named ?? ''), '5b-folded-to-icons-a-count-and-its-words-for-a-reader', JSON.stringify(small));
        }
    }
    await mine.size(1440, 900); await theme(mine, 'dark');

    // Let in on tynn.ai: whoever comes back to this window sees it.
    await go(mine, 'genie://settings/access'); await has(mine, '[data-access-waiting]');
    tynn.shares = tynn.shares.map((s) => ({ ...s, held: false }));
    await mine.evaluate(() => { window.dispatchEvent(new Event('focus')); return true; });
    check(await gone(mine, '[data-access-waiting]', 20_000) && await gone(mine, '[data-not-let-in]', 20_000), '6-let-in-there-every-sign-goes-when-the-window-is-looked-at-again');
    await shot(mine, '14-all-let-in');

    // ── SOMEBODY WITH SEVERAL WORKSPACES ── cannot come in yet, let in or not: said as tynn.ai says it.
    const SEVERAL = 'Access to several workspaces does not work yet, so this person cannot connect. Take it away, and give them one workspace on tynn.ai instead.';
    const noor = { ...share('sh_noor', 'Noor Haddad', 'noor@example.com', 'control', [SHOP, NOTES], 40, true), several_workspaces: true };
    const list = async (shares) => { tynn.shares = shares; await go(mine, 'genie://dashboard'); await go(mine, 'genie://settings/access'); return has(mine, '[data-access-several]', 20_000); };
    const allIn = tynn.shares;
    check(await list([...allIn, noor]) && await text(mine, '[data-access-several]') === SEVERAL, '6b-several-workspaces-say-that-they-do-not-work-yet', await text(mine, '[data-access-several]'));
    check(await text(mine, '[data-access-waiting-words]') === '1 person on this list is not let in yet.' && (await text(mine, '[data-access-waiting]') ?? '').includes('See on tynn.ai'), '6c-and-nobody-is-told-to-let-them-in', await text(mine, '[data-access-waiting]'));
    await list([...allIn.map((s) => (s.id === 'sh_tobias' ? { ...s, held: true } : s)), noor]);
    check(await until(async () => await text(mine, '[data-access-waiting-words]') === '2 people on this list are not let in yet. 1 of them can connect once you let them in.', 20_000), '6d-beside-one-who-can-be-let-in', await text(mine, '[data-access-waiting]'));
    for (const [width, height] of [[1440, 900], [390, 844]]) {
        await mine.size(width, height); await sleep(600);
        for (const to of ['dark', 'light']) {
            await theme(mine, to);
            await mine.evaluate(() => { document.querySelector('[data-access-several]')?.scrollIntoView({ block: 'center' }); return true; });
            await shot(mine, `15-several-workspaces-${width}-${to}`, width);
            const over = await mine.evaluate(() => document.documentElement.scrollWidth - innerWidth);
            check(over <= 0, `6e-nothing-runs-out-${width}-${to}`, over);
        }
    }
    await mine.size(1440, 900); await theme(mine, 'dark');
    await endAll('own');
}

const hypr = (...a) => { const r = spawnSync('hyprctl', ['-i', '0', ...a], { encoding: 'utf8', timeout: 10_000 }); return String(r.stdout || r.stderr || ''); };
/** Every window of Genie off the screen: Hyprland has no minimised one, so it goes to a workspace nobody sees. */
async function windowsAway(page) {
    const all = JSON.parse(hypr('-j', 'clients') || '[]').filter((x) => /genie/i.test(`${x.class} ${x.title}`));
    for (const c of all) say(`  away: ${c.title}: ${hypr('dispatch', `hl.dsp.window.move({ workspace = "special:away", follow = false, window = "address:${c.address}" })`).trim().slice(0, 100)}`);
    // The last one moved can keep the keyboard: to a workspace with nothing on it.
    say(`  nothing in front: ${hypr('dispatch', 'hl.dsp.focus({ workspace = "9" })').trim().slice(0, 100)}`);
    await sleep(1_500);
    // A window hears that it lost the keyboard when another one gets it, not when none has it.
    for (const c of all) {
        if (!(await page.evaluate(() => document.hasFocus()))) break;
        say(`  another in front: ${hypr('dispatch', `hl.dsp.focus({ window = "address:${c.address}" })`).trim().slice(0, 100)}`);
        await sleep(500);
    }
}

/** The desktop of one side, which shows its notices (notice-server.py): what was put on it, what was taken off it, and a press. */
async function desktopOf(side) {
    const lines = [], shows = spawn('python3', [fileURLToPath(new URL('notice-server.py', import.meta.url))], { env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: side.bus() }, stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '';
    shows.on('error', (e) => { err += e.message; });
    shows.stderr.on('data', (d) => { err += String(d); });
    createInterface({ input: shows.stdout }).on('line', (l) => { lines.push(JSON.parse(l)); });
    check(await until(() => lines.some((l) => l.ready), 15_000), `8g-CONTROL-the-desktop-of-${side.name}-shows-notices`, err.slice(-300));
    const all = (who) => lines.filter((l) => l.on && l.title.includes(`${who} wants to connect to`));
    return { lines, all, count: () => lines.filter((l) => l.on && / wants to connect to /.test(l.title)).length,
        /** The one of them that is shown now. */
        up: (who) => all(who).findLast((n) => !lines.some((l, i) => l.off === n.on && i > lines.indexOf(n))) ?? null,
        press: (notice) => { shows.stdin.write(`${notice.on}\n`); }, end: () => { shows.kill(); } };
}

async function cloudWorkstation() {
    const g = live = await twoGenies({ out: OUT, say, grant: REGISTERED, viewer: { inspect: true }, second: { grant: { ...GIVEN, scope: ['workspace:sample'] } }, third: { grant: { ...GIVEN, scope: ['workspace:sample'] } }, host: { managed: true } });
    g.state.local = false;
    await g.host.start(); await g.viewer.start(); await g.second.start(); await g.third.start();
    check(await until(() => g.relay.hosts.has(MANAGED_WORKSTATION), 90_000) && !g.state.registered, '7-CONTROL-a-cloud-workstation-is-on-the-relay-and-registered-nothing');
    check(await g.host.leave() && g.relay.hosts.has(MANAGED_WORKSTATION), '7b-CONTROL-its-app-is-ended-and-its-host-goes-on');

    // ── NO OWNER IS CONNECTED ──
    let guest = await g.dial(g.second);
    check(await until(async () => /^No owner of .* is connected now\. Waiting for one to let you in/.test(await text(guest, WAITS) ?? ''), 60_000), '8-the-guest-is-told-that-no-owner-is-connected', await text(guest, WAITS));
    await shot(guest, '20-no-owner-connected');

    // ── THE OWNER COMES AFTER THEM ──
    let owner = await g.dial();
    check(await until(() => isIn(owner), 60_000), '8b-the-owner-comes-in-without-a-question', await text(owner, 'body'));
    check(await has(owner, CARD, 20_000), '8c-and-sees-who-waits');
    check(await until(async () => /^Waiting for .* to let you in/.test(await text(guest, WAITS) ?? ''), 20_000), '8c-and-the-guest-reads-that-somebody-can-answer', await text(guest, WAITS));
    const card = await text(owner, CARD) ?? '';
    check(/Let Second Person in\?/.test(card) && /wants to connect to .+, with the access you gave/.test(card) && !/this computer/.test(card), '8d-the-card-names-the-machine', card);
    await shot(owner, '21-the-owner-is-asked-dark');
    await owner.size(390, 844); await shot(owner, '21-the-owner-is-asked-390-dark', 390); await owner.size(1440, 900);
    check(!(await isIn(guest)) && !(await guest.evaluate((s) => document.querySelector(s) !== null, CARD)), '8e-the-guest-is-not-in-and-sees-no-card');
    check(await click(owner, ALLOW) && await until(() => isIn(guest), 30_000), '8f-the-owners-Allow-lets-them-in');
    check(await gone(owner, CARD, 10_000), '8g-and-the-card-is-over');

    // ── THE OWNER'S WINDOW IS AWAY (Tynn #1817) ── the desktop's own bus says what was really put on it, and taken off it.
    await leave(guest);
    const desktop = await desktopOf(g.viewer), viewerMain = await g.viewer.main(), WHO = 'Second Person', OTHER = 'Third Person';
    const listen = () => owner.evaluate(() => {
        const played = window.__played = [], play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function (...a) { played.push(this.src); return play.apply(this, a); };
        return true;
    });
    const sounds = () => owner.evaluate(() => window.__played.length), inFront = () => owner.evaluate(() => document.hasFocus());
    const title = async () => await text(owner, `${CARD} h2`) ?? null, saw = () => JSON.stringify(desktop.lines).slice(-460);
    await listen();
    await windowsAway(owner);
    check(await until(async () => !(await inFront()), 15_000), '8h-CONTROL-the-owners-window-is-not-in-front');
    guest = await g.dial(g.second);
    const it = await until(() => desktop.up(WHO), 60_000);
    check(Boolean(it) && it.body === 'Allow or Deny in Genie within 2 minutes.' && await sounds() === 1, '8i-somebody-waits-and-the-desktop-says-who-and-where-with-its-sound', `${saw()}, ${await sounds()} sound`);
    await leave(guest);
    check(Boolean(it) && await until(() => desktop.up(WHO) === null, 30_000), '8j-they-left-and-it-is-taken-off', saw());

    // The line of the owner's window breaks while somebody waits.
    guest = await g.dial(g.second);
    check(await until(() => desktop.up(WHO), 60_000) && await sounds() === 2, '8k-they-come-back-and-it-is-said', saw());
    g.relay.drop(OWN.name);
    check(await until(async () => !(await isIn(owner)), 20_000, 50) && await until(() => desktop.up(WHO) === null, 10_000), '8k-the-connection-is-lost-and-it-is-taken-off', saw());
    check(await until(() => isIn(owner), 60_000) && await has(owner, CARD, 20_000), '8k-CONTROL-connected-again-the-same-one-still-waits', await title());
    await sleep(3_000);
    check(desktop.count() === 2 && await sounds() === 2, '8k-and-it-is-not-said-again', `${saw()}, ${await sounds()} sounds`);
    await leave(guest);

    const quiet = (on) => owner.evaluate((value) => window.genieTestRemote.bridge.features.act({ kind: 'settings.set', key: 'do_not_disturb', value }).then(() => true, String), on);
    check(await quiet(true) === true, '8m-CONTROL-Do-not-disturb-is-on');
    await windowsAway(owner);
    guest = await g.dial(g.second);
    check(await until(() => owner.evaluate((s) => document.querySelector(s) !== null, CARD), 60_000), '8n-under-Do-not-disturb-the-card-is-there');
    await sleep(3_000);
    check(desktop.count() === 2 && await sounds() === 2, '8o-and-nothing-pops-up-or-sounds', saw());
    await windowsAway(owner);
    await quiet(false);
    check(await until(() => desktop.up(WHO), 20_000), '8p-it-ends-and-who-still-waits-is-said', saw());

    // Two wait, and the notice of the one who came last is pressed on the desktop.
    let other = await g.dial(g.third);
    const last = await until(() => desktop.up(OTHER), 60_000);
    await windowsAway(owner);
    check(Boolean(last) && await title() === `Let ${WHO} in?` && !(await inFront()), '8q-CONTROL-a-second-one-waits-behind-the-first', `${await title()} ${saw()}`);
    await viewerMain('collect'); await sleep(500);
    if (last) desktop.press(last);
    check(await until(inFront, 15_000), '8r-pressed-it-brings-the-window-up', hypr('-j', 'activewindow').slice(0, 300));
    check(await title() === `Let ${OTHER} in?`, '8r-and-the-card-is-of-the-one-that-was-pressed', await title());
    await shot(owner, '23-after-the-notice-was-pressed');
    await leave(other);
    check(await until(async () => /^Third Person left before you answered\./.test(await text(owner, '[data-pair-outcome]') ?? ''), 10_000, 50) && await title() === null, '8s-they-leave-and-that-is-said-before-the-next-name', await text(owner, '[data-pair-outcome]'));
    await shot(owner, '24-the-pressed-one-left');
    check(await until(async () => await title() === `Let ${WHO} in?`, 12_000), '8s-and-then-the-next-one', await title());
    await leave(guest);

    // The window goes while its notice is up: loaded anew, closed by its button, and ended by Genie itself.
    for (const [how, what] of [['loaded-anew', 'reload'], ['closed', 'close'], ['ended-by-Genie', 'destroy']]) {
        await windowsAway(owner);
        guest = await g.dial(g.second);
        const before = await until(() => desktop.up(WHO), 60_000);
        check(Boolean(before), `8t-CONTROL-a-notice-is-up-${how}`, saw());
        await viewerMain(what);
        check(Boolean(before) && await until(() => desktop.lines.some((l, i) => l.off === before.on && i > desktop.lines.indexOf(before)), 10_000), `8t-its-window-is-${how}-and-it-is-taken-off`, saw());
        await leave(guest);
        if (how === 'loaded-anew') { await until(() => isIn(owner), 60_000); continue; }
        owner.close(); await sleep(1_500);
        owner = await g.dial();
        check(await until(() => isIn(owner), 60_000), `8t-CONTROL-the-owner-opens-it-again-${how}`);
    }
    desktop.end();
    guest = await g.dial(g.second);

    // ── THE OWNER SAYS NO ──
    check(await has(owner, CARD, 60_000) && /^Waiting for .* to let you in/.test(await text(guest, WAITS) ?? ''), '9-with-the-owner-there-the-guest-waits-for-them', await text(guest, WAITS));
    check(await click(owner, DENY) && await until(async () => /did not let you in/.test(await text(guest, 'body') ?? ''), 30_000) && !(await isIn(guest)), '9b-Deny-keeps-them-out', await text(guest, 'body'));
    await leave(guest);

    // ── NOBODY COMES ──
    await leave(owner); owner = null;
    guest = await g.dial(g.second);
    const began = Date.now();
    check(await until(async () => /No owner of .* was connected to let you in\. Try again later\./.test(await text(guest, 'body') ?? ''), 180_000, 1_000), '10-nobody-came-and-they-are-told-that', `${Math.round((Date.now() - began) / 1000)} s | ${await text(guest, 'body')}`);
    await shot(guest, '22-no-owner-came');
    await endAll('cloud');
}

try {
    await ownComputer();
    if (process.platform === 'linux') await cloudWorkstation(); else say('a cloud workstation runs Linux: its part is checked there');
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer, live.second].filter(Boolean)) await s.page?.shot(join(OUT, `99-at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
