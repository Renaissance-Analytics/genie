#!/usr/bin/env node
/**
 * COMPOSER IN THE TOOLCHAIN, IN THE REAL APP (Tynn #1396). The app and its genie-host on a home of their own, on a test machine with a
 * PHP of its own and an old Composer (the row's stand-in). getcomposer.org is the real one.
 *
 *   1. Only the other copy: named, left alone, and one button for Genie's.
 *   2. Pressed: Genie's is what `composer` is, in the host that was running before it came. The other copy is still there, and named.
 *   3. An old alias in a startup file: said among the problems, with file, line and where the copy goes; one press takes that line out.
 *   4. A newer Composer is out (Genie's is an older real one): Update brings it.
 *   5. The person's own PATH, turned on by an earlier Genie: Composer's folder is offered, and added on the press alone.
 *   6. Its file is gone and there is no network, at a start: the other copy answers, and the page says so. It comes back with the network.
 *
 *   node scripts/composer-page-cdp.mjs [out-dir]
 *
 * One picture of each state. `### composer-page <check>=PASS|FAIL`, then `### composer-page=`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { click as press, gone, has, text } from './cdp-hands.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { Page, until } from './two-genies-relay.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1') {
    console.error('refusing: this starts Electron; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}
const PORT = Number(process.env.COMPOSER_PAGE_CDP_PORT ?? 9571);
const WIN = process.platform === 'win32';
const OUT = resolve(process.argv[2] ?? 'ci-out/composer-page');
const BEGAN = Date.now();
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, name, detail = '') => { console.log(`### composer-page ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).replace(/\s+/g, ' ').slice(0, 420)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'composer-page-'));
// The other copy lies as deep as a real one can.
const home = join(root, 'home'), bin = join(home, 'AppData', 'Local', 'Programs', 'development-tools', 'shared-between-projects', 'php-command-line-tools', 'composer-installer', 'bin'), log = join(OUT, 'electron.log');
const composerDir = join(home, '.genie', 'genie2-toolchain', 'composer');
for (const d of [bin, join(home, 'AppData', 'Roaming'), join(home, 'AppData', 'Local')]) mkdirSync(d, { recursive: true });
seedWhatsNewSeen(join(home, '.genie'));
const theirs = join(bin, WIN ? 'composer.cmd' : 'composer');
writeFileSync(theirs, WIN ? '@echo Composer version 2.0.0 2020-10-24 09:46:02\r\n' : '#!/bin/sh\necho "Composer version 2.0.0 2020-10-24 09:46:02"\n');
chmodSync(theirs, 0o755);
const theirsWas = readFileSync(theirs, 'utf8');
const env = {
    ...process.env, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'), GENIE_PAGE_PROBE: '1',
    PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
};
for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'GENIE_HOME', 'COMPOSER_HOME']) delete env[name];

const out = openSync(log, 'a');
const args = ['.', `--remote-debugging-port=${PORT}`, ...(WIN ? [] : ['--no-sandbox'])];
if (!WIN && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE ?? '')) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
const electron = createRequire(import.meta.url)('electron');
const launch = (more = {}) => spawn(electron, args, { env: { ...env, ...more }, stdio: ['ignore', out, out], detached: !WIN });
// Genie's own look, a minute after a start, would bring the update before the button is pressed: here it waits until part 6.
let app = launch({ GENIE_PHP_PATCH_FIRST_MS: '3600000' });
const hostPid = () => { try { return JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'host.json'), 'utf8')).pid ?? null; } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function stop() {
    const host = hostPid();
    if (WIN) return (await endOwnRun({ app, hostPid: host, since: BEGAN })).ok;
    for (const signal of ['SIGTERM', 'SIGKILL']) {
        try { process.kill(-app.pid, signal); } catch { /* gone */ }
        if (host !== null && alive(host)) { try { process.kill(host, signal); } catch { /* gone */ } }
        await sleep(3_000);
    }
    return host === null || !alive(host);
}

/** What lies over the page is put away first, as a person does: Genie says here that it has no browsers for Playwright. A press that finds nothing to press is said. */
async function click(page, selector) {
    for (let n = 0; n < 4; n += 1) {
        await page.evaluate(() => { for (const b of document.querySelectorAll('[data-notice-toast] button')) if (b.innerText.trim() === 'Dismiss') b.click(); });
        if (await press(page, selector, 5_000)) return true;
    }
    console.log(`NOT PRESSED: ${selector}`);
    return false;
}
const PANEL = '[data-tool-panel="composer"]', CARD = '[data-tool-card="composer"]';
let p = null;
const act = (action) => p.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => 'ok', (e) => String(e)), action);
/** The page of the app that runs now, at the Toolchain's Composer. */
async function open() {
    const target = await until(async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()), 120_000, 500);
    if (!target) throw new Error('the window never appeared on its debugger port');
    p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    await closeWhatsNew((e) => p.evaluate(e));
    await p.evaluate(`window.location.hash = '#genie://settings/toolchain'; true`);
    if (!(await has(p, CARD, 180_000))) throw new Error('the Toolchain never drew its Composer card');
    // A card that comes in above moves this one between the look and the press, which then lands beside it: pressed again, but only
    // until it has opened. From there on it has to stay open by itself.
    for (let n = 0; n < 4; n += 1) {
        await click(p, `${CARD} [data-select-tool="composer"]`);
        if (await has(p, PANEL, 3_000)) return;
        console.log('  the press opened nothing');
    }
    throw new Error('Composer did not open in 4 presses');
}
async function startAgain(more) {
    p.close();
    if (!(await stop())) throw new Error('the app before did not end');
    app = launch(more);
}
/** What of the panel is wider than the panel. */
const tooWide = () => p.evaluate((s) => {
    const panel = document.querySelector(s), right = panel.getBoundingClientRect().right;
    return [...panel.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > right + 1).map((e) => e.outerHTML.slice(0, 80));
}, PANEL);
const again = () => act({ kind: 'toolchain.check', force: true });
const reads = (selector, words, ms = 60_000) => until(async () => { const said = await text(p, selector); return said !== null && words.test(said) ? said : null; }, ms);
/** Whether a person can press it by scrolling alone, with whatever is open left open; else what lies over it, or that it is not drawn. */
const reachable = (selector) => p.evaluate(async (s) => {
    const e = [...document.querySelectorAll(s)].find((x) => x.getBoundingClientRect().width > 0);
    if (!e) return 'it is not drawn';
    e.scrollIntoView({ block: 'center' });
    await new Promise((done) => setTimeout(done, 500));
    const b = e.getBoundingClientRect(), top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return top && (e.contains(top) || top.contains(e)) ? 'reached' : `under ${top?.closest('[data-notice-toast]') ? 'a notice' : top?.outerHTML.slice(0, 120) ?? 'nothing'}`;
}, selector);
/** The thing the picture is of in view, the mouse out of the way. */
const shot = async (name, selector = PANEL) => {
    await p.evaluate((s) => { document.querySelector(s)?.scrollIntoView({ block: 'center' }); }, selector);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 890, button: 'none' });
    await sleep(500);
    await p.shot(join(OUT, `${WIN ? 'windows' : 'linux'}-${name}.png`));
};
const genies = (...words) => { const r = spawnSync(join(composerDir, 'bin', WIN ? 'composer.exe' : 'composer'), words, { env, encoding: 'utf8', timeout: 60_000 }); return `${r.stdout ?? ''}${r.stderr ?? ''}`; };

setTimeout(() => { check(false, 'the-15-min-cap'); void stop().then(() => process.exit(1)); }, 15 * 60_000).unref();
try {
    const php = spawnSync('php', ['-r', 'echo PHP_VERSION;'], { env, encoding: 'utf8' }).stdout;
    check(/^\d/.test(php ?? ''), '0-CONTROL-this-machine-has-a-PHP', php);
    const newest = (await (await fetch('https://getcomposer.org/versions')).json()).stable[0].version;
    await open();

    // 1. THEIR OWN PHP AND THEIR OWN COMPOSER: nothing came by itself.
    check(await has(p, `${PANEL} [data-composer-install]`, 60_000) && !existsSync(composerDir), '1-only-the-other-copy-and-one-button', await text(p, PANEL));
    check((await text(p, `${PANEL} [data-composer-other]`)) === theirs, '1b-the-other-copy-by-its-folder', await text(p, `${PANEL} [data-composer-other]`));
    await shot('1-another-copy');
    await p.size(1024, 768);
    await sleep(1_000);
    if (!(await has(p, PANEL, 3_000))) await click(p, `${CARD} [data-select-tool="composer"]`);
    const wide = await tooWide();
    check(wide.length === 0, '1c-at-1024-the-long-path-stays-inside', wide.join(' '));
    await shot('1b-another-copy-1024');
    await p.size(1440, 900);
    await sleep(1_000);

    // 2. GENIE'S, ON THE PRESS.
    await click(p, `${PANEL} [data-composer-install]`);
    check(await reads(PANEL, /Installed by Genie/, 120_000) !== null, '2-installed-by-genie', await text(p, PANEL));
    check(await reads(CARD, new RegExp(`Composer${newest.replaceAll('.', '[.]')}`)) !== null, '2b-the-host-that-was-running-finds-it-on-its-PATH', await text(p, CARD));
    check(genies('--version', '--no-ansi').includes(`Composer version ${newest}`), '2c-and-it-answers', genies('--version', '--no-ansi'));
    check(readFileSync(theirs, 'utf8') === theirsWas && (await text(p, `${PANEL} [data-composer-other]`)) === theirs, '2d-the-other-copy-is-as-it-was-and-named');
    check(await p.evaluate(() => document.querySelector('[data-problem="composer-alias"]') === null), '2e-CONTROL-no-alias-no-problem');
    await shot('2-installed');

    // 3. THE OLD ALIAS.
    const rc = join(home, '.bashrc'), was = 'export A=1\n\nalias composer="composer.bat"\nalias ll="ls -l"\n';
    writeFileSync(rc, was);
    check(await click(p, '[data-action="toolchain-check-updates"]') && await has(p, `${PANEL} [data-composer-aliases="1"]`, 120_000), '3-check-for-updates-finds-it', await text(p, PANEL));
    const alias = await text(p, `${PANEL} [data-composer-aliases]`);
    check(alias !== null && [rc, 'line 3', 'alias composer="composer.bat"', `${rc}.before-genie`].every((w) => alias.includes(w)), '3b-file-line-and-where-the-copy-goes', alias);
    check(await has(p, '[data-problem="composer-alias"]') || await p.evaluate(() => document.querySelector('[data-problems-summary]') !== null), '3c-said-among-the-problems', await text(p, '[data-problems-summary]'));
    check(readFileSync(rc, 'utf8') === was, '3d-CONTROL-nothing-is-changed-before-the-press');
    await shot('3-old-alias');
    await click(p, `${PANEL} [data-composer-alias-remove]`);
    check(await gone(p, `${PANEL} [data-composer-aliases]`, 30_000), '3e-gone-after-the-press');
    check(readFileSync(rc, 'utf8') === was.replace('alias composer="composer.bat"\n', '') && readFileSync(`${rc}.before-genie`, 'utf8') === was, '3f-that-line-alone-and-the-copy-is-whole');
    await shot('4-alias-gone');

    // 4. AN OLDER ONE OF GENIE'S: a real 2.8.12.
    const OLD = '2.8.12', body = Buffer.from(await (await fetch(`https://getcomposer.org/download/${OLD}/composer.phar`)).arrayBuffer());
    mkdirSync(join(composerDir, 'versions', OLD), { recursive: true });
    writeFileSync(join(composerDir, 'versions', OLD, 'composer.phar'), body);
    writeFileSync(join(composerDir, 'current.txt'), `version=${OLD}\nnewest=${OLD}\nsha256=${createHash('sha256').update(body).digest('hex')}\n`);
    check(genies('--version', '--no-ansi').includes(`Composer version ${OLD}`), '4-CONTROL-the-older-one-answers');
    await again();
    // The open tool takes the cards' place: the button is on the card, so the tool is closed first, as a person does.
    await click(p, '[data-panel-close]');
    check(await gone(p, '[data-panel-close]', 5_000), '4-CONTROL-the-cards-are-there');
    const update = `${CARD} [data-action="toolchain-update"][data-version="${newest}"]`;
    check(await has(p, update, 60_000), '4b-the-newest-is-offered', await text(p, CARD));
    await shot('5-update-available', CARD);
    const pressed = await click(p, update);
    check(pressed && await until(async () => genies('--version', '--no-ansi').includes(`Composer version ${newest}`), 120_000) && await gone(p, update, 60_000), '4c-and-comes', await text(p, CARD));
    await shot('6-updated', CARD);

    // 5. THE PERSON'S OWN PATH.
    if (!WIN) {
        await click(p, `${CARD} [data-select-tool="composer"]`);
        const profile = join(home, '.profile'), profileText = () => (existsSync(profile) ? readFileSync(profile, 'utf8') : 'no .profile');
        // The open tool takes the cards' place in a window of this width: the button is reached by scrolling, with nothing closed first.
        const covered = await reachable('[data-machine-path-apply]');
        check(await has(p, '[data-panel-close]', 1_000) && covered === 'reached', '5-CONTROL-the-tool-is-open-and-the-button-is-reached-by-scrolling', covered);
        await shot('6b-the-button-under-an-open-tool', '[data-toolchain-aside-path]');
        await p.evaluate(() => { document.activeElement?.blur(); });
        for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        check(await gone(p, '[data-panel-close]', 5_000), '5-the-tool-closes-with-Escape');
        await click(p, `${CARD} [data-select-tool="composer"]`);
        // Then as it is done from the cards.
        await click(p, '[data-panel-close]');
        await click(p, '[data-machine-path-apply]');
        check(await has(p, '[data-machine-path-undo]', 30_000) && profileText().includes(`${composerDir}/bin`), '5-turned-on-now-it-has-composer', profileText());
        // As a Genie before this one wrote it.
        for (const f of ['.profile', '.bashrc']) if (existsSync(join(home, f))) writeFileSync(join(home, f), readFileSync(join(home, f), 'utf8').replaceAll(`:${composerDir}/bin`, ''));
        const earlier = profileText();
        await again();
        check(await has(p, '[data-machine-path-add]', 30_000) && profileText() === earlier, '5b-an-earlier-genies-is-offered-composer-and-not-changed', await text(p, '[data-machine-path]'));
        await shot('7-own-path', '[data-machine-path]');
        await click(p, '[data-machine-path-add]');
        check(await gone(p, '[data-machine-path-add]', 30_000) && profileText().includes(`${composerDir}/bin`), '5c-added-on-the-press');
    }

    // 6. ITS FILE GONE, NO NETWORK: seen at a start, when Genie looks (a minute after it; here at once).
    const program = join(composerDir, 'bin', WIN ? 'composer.exe' : 'composer');
    rmSync(join(composerDir, 'versions'), { recursive: true, force: true });
    check(existsSync(program), '6-CONTROL-genies-program-is-first-on-the-PATH');
    await startAgain({ HTTPS_PROXY: 'http://127.0.0.1:9', GENIE_PHP_PATCH_FIRST_MS: '3000' });
    await open();
    check(await until(async () => !existsSync(program) && existsSync(`${program}.waiting`), 120_000), '6b-it-steps-aside');
    check(await reads(CARD, /2[.]0[.]0/) !== null, '6c-the-other-copy-answers', await text(p, CARD));
    check(await reads(PANEL, /getcomposer[.]org could not be reached/) !== null, '6d-and-the-page-says-why', await text(p, PANEL));
    await shot('8-stepped-aside');
    await shot('8b-stepped-aside-card', CARD);
    await startAgain({ GENIE_PHP_PATCH_FIRST_MS: '3000' });
    await open();
    check(await reads(PANEL, /Installed by Genie/, 180_000) !== null && !existsSync(`${program}.waiting`), '6e-back-with-the-network-and-nobody-pressed', await text(p, PANEL));
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    try { await p?.shot(join(OUT, '99-at-the-failure.png')); } catch { /* gone */ }
} finally {
    p?.close();
    check(await stop(), 'z-everything-started-is-ended');
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-3000));
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### composer-page=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
process.exit(failures.length === 0 ? 0 : 1);
