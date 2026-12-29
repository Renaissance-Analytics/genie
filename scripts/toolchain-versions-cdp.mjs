#!/usr/bin/env node
/**
 * THE VERSIONS OF A LANGUAGE COME FROM ITS VENDOR, IN THE REAL APP (Tynn #984). The app and its genie-host on a home of their own, on a
 * test machine. The vendors are the real ones; only the way to them is the script's own proxy, which can be made to answer nothing.
 *
 *   1. As a Genie that read .NET's list some patches ago left it: 10.0.402 is the newest it knows, and is installed with a press.
 *   2. Check for updates: the patch that came out since is offered, and the card's button installs it in its place.
 *   3. A version of a line that ended is in the list, says so, and is not what is picked first.
 *   4. No network, with lists of three days ago: the page is there at once, and says how old its list is. Try again works from the press.
 *      A program that does not answer is still checked while the page is there; a copy no package manager installed is not counted as a look that failed.
 *   5. No network and no list: the card says it with a button that asks again; with the network back, that button brings the versions.
 *
 *   node scripts/toolchain-versions-cdp.mjs [out-dir]
 *
 * One picture of each state in each look. `### toolchain-versions <check>=PASS|FAIL`, then `### toolchain-versions=`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
const PORT = Number(process.env.TOOLCHAIN_VERSIONS_CDP_PORT ?? 9573);
const WIN = process.platform === 'win32';
const OUT = resolve(process.argv[2] ?? 'ci-out/toolchain-versions');
const BEGAN = Date.now(), DAY = 86_400_000;
/** From the press to the drawn cards: the programs here are asked for their versions too, on a slow test machine. */
const FAST_S = 15;
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, name, detail = '') => { console.log(`### toolchain-versions ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' || detail === null ? '' : `  ${String(detail).replace(/\s+/g, ' ').slice(0, 420)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'toolchain-versions-'));
const home = join(root, 'home'), log = join(OUT, 'electron.log');
const data = join(home, '.genie', 'genie2-toolchain'), lists = join(data, 'language-releases.json'), sdks = join(data, 'dotnet-versions');
for (const d of [data, join(home, 'AppData', 'Roaming'), join(home, 'AppData', 'Local')]) mkdirSync(d, { recursive: true });
seedWhatsNewSeen(join(home, '.genie'));

/** The way to the network: it carries, or takes the call and never answers, as a dead line does. */
let carries = true;
const open_ = new Set();
const proxy = createServer((socket) => {
    open_.add(socket);
    socket.on('close', () => open_.delete(socket)).on('error', () => {});
    if (!carries) return;
    socket.once('data', (head) => {
        const to = /^CONNECT ([^: ]+):(\d+) /.exec(head.toString('latin1'));
        if (!to) { socket.destroy(); return; }
        const far = connect(Number(to[2]), to[1], () => { socket.write('HTTP/1.1 200 Connection established\r\n\r\n'); far.pipe(socket); socket.pipe(far); });
        far.on('error', () => socket.destroy());
        socket.on('close', () => far.destroy());
    });
});
await new Promise((done) => { proxy.listen(0, '127.0.0.1', done); });
const network = (on) => { carries = on; for (const s of open_) s.destroy(); };

/** A stand-in for an agent CLI that asks its server before it answers (Linux): slow while the flag is there. */
const slow = join(root, 'slow'), bin = join(root, 'bin');
/** While it is there, this machine's own pacman says that it did not install Git: a Git from somewhere else (Linux). */
const ownGit = join(root, 'own-git'), PACMAN = '/usr/bin/pacman';
if (!WIN) {
    mkdirSync(bin);
    writeFileSync(join(bin, 'codex'), `#!/bin/sh\nif [ "$1" = "--version" ]; then [ -e '${slow}' ] && sleep 40; echo 'codex-cli 0.44.0'; exit 0; fi\necho 'Not logged in'; exit 1\n`, { mode: 0o755 });
    if (existsSync(PACMAN)) writeFileSync(join(bin, 'pacman'), `#!/bin/sh\nif [ "$*" = '-Q' ] && [ -e '${ownGit}' ]; then ${PACMAN} -Q | grep -v '^git '; exit 0; fi\nexec ${PACMAN} "$@"\n`, { mode: 0o755 });
}

const env = {
    ...process.env, ...(WIN ? {} : { PATH: `${bin}:${process.env.PATH}` }), HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'), GENIE_PAGE_PROBE: '1',
    HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, NO_PROXY: '127.0.0.1,localhost',
};
for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'GENIE_HOME', 'DOTNET_ROOT', 'https_proxy', 'no_proxy']) if (!(WIN && name === name.toLowerCase())) delete env[name];

const out = openSync(log, 'a');
const args = ['.', `--remote-debugging-port=${PORT}`, ...(WIN ? [] : ['--no-sandbox'])];
if (!WIN && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE ?? '')) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
const electron = createRequire(import.meta.url)('electron');
const launch = () => spawn(electron, args, { env, stdio: ['ignore', out, out], detached: !WIN });
let app = null, p = null;
const hostPid = () => { try { return JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'host.json'), 'utf8')).pid ?? null; } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function stop() {
    if (app === null) return true;
    const host = hostPid();
    if (WIN) return (await endOwnRun({ app, hostPid: host, since: BEGAN })).ok;
    for (const signal of ['SIGTERM', 'SIGKILL']) {
        try { process.kill(-app.pid, signal); } catch { /* gone */ }
        if (host !== null && alive(host)) { try { process.kill(host, signal); } catch { /* gone */ } }
        await sleep(3_000);
    }
    return host === null || !alive(host);
}

const card = (lang) => `[data-tool-card="${lang}"]`, panel = (lang) => `[data-${lang}-versions]`;
/** What lies over the page is put away first, as a person does. A press that finds nothing to press is said. */
async function click(selector) {
    for (let n = 0; n < 4; n += 1) {
        await p.evaluate(() => { for (const b of document.querySelectorAll('[data-notice-toast] button')) if (b.innerText.trim() === 'Dismiss') b.click(); });
        if (await press(p, selector, 5_000)) return true;
    }
    console.log(`NOT PRESSED: ${selector}`);
    return false;
}
async function key(name, code) { for (const type of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code }); }
/** What the page still waits for: the programs under it. */
function stillRunning() {
    const said = WIN
        ? spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ParentProcessId) $($_.ProcessId) $($_.CommandLine)" }'], { encoding: 'utf8', timeout: 30_000 })
        : spawnSync('ps', ['-eo', 'ppid,pid,etimes,args'], { encoding: 'utf8', timeout: 30_000 });
    for (const line of (said.stdout ?? '').split('\n')) if (/npm|node|pacman|checkupdates|winget|claude|codex|php|docker|mise|python|ruby|java|rustc|cargo/i.test(line)) console.log(`STILL RUNNING ${line.trim().slice(0, 220)}`);
}
/** Every card whose buttons or words beside them lie over its name, at the size the page has now. */
const over = () => p.evaluate(() => {
    const rects = (e) => { const range = document.createRange(); range.selectNodeContents(e); return [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1); };
    return [...document.querySelectorAll('[data-tool-card]')].filter((card) => {
        const name = card.querySelector('[data-select-tool]'), actions = card.querySelector('[data-card-actions]');
        return name && actions && rects(name).some((a) => rects(actions).some((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
    }).map((card) => card.getAttribute('data-tool-card'));
});
/** The page of the app started now, at the Toolchain; how long until `selector` was there. */
async function open(selector) {
    app = launch();
    const target = await until(async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()), 120_000, 500);
    if (!target) throw new Error('the window never appeared on its debugger port');
    p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    await closeWhatsNew((e) => p.evaluate(e));
    await p.evaluate(`window.location.hash = '#genie://settings/toolchain'; true`);
    const asked = Date.now();
    if (!(await has(p, selector, 10_000)) && (stillRunning(), !(await has(p, selector, 170_000)))) {
        stillRunning();
        throw new Error(`the Toolchain never drew ${selector}`);
    }
    const took = ((Date.now() - asked) / 1000).toFixed(1);
    if (carries) console.log(`the Toolchain was there after ${took} s, the network on`);
    else check(Number(took) <= FAST_S, `${existsSync(lists) ? '4' : '5'}-the-page-is-there-within-${FAST_S}-seconds-on-a-dead-line`, `${took} s`);
}
async function startAgain(between, selector) {
    p.close();
    if (!(await stop())) throw new Error('the app before did not end');
    between();
    await open(selector);
}
const showPanel = async (lang) => { if (!(await has(p, panel(lang), 1_500))) await click(`${card(lang)} [data-select-tool="${lang}"]`); return has(p, panel(lang), 10_000); };
/** In a narrow window the open tool takes the cards' place. */
const showCard = async (lang) => {
    const drawn = () => p.evaluate((s) => (document.querySelector(s)?.getBoundingClientRect().width ?? 0) > 0, card(lang));
    if (!(await drawn()) && (await has(p, '[data-panel-close]', 1_500))) await click('[data-panel-close]');
    return until(drawn, 10_000);
};
const theme = (to) => p.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
const LOOKS = [1440, 480, 390].flatMap((width) => ['light', 'dark'].map((look) => ({ width, look })));
/** The state in every look, one picture each. `before`: what puts it there again, for one that passes; `still`: that it is there in the picture. */
async function pictures(name, lang, where, { before, still, looks = LOOKS } = {}) {
    let good = true;
    for (const { width, look } of looks) {
        await p.size(width, 900);
        await theme(look);
        await sleep(600);
        good = (await (where === 'card' ? showCard(lang) : showPanel(lang))) && good;
        if (before) good = (await before()) && good;
        const selector = where === 'card' ? card(lang) : panel(lang);
        const wide = await p.evaluate((s) => {
            const box = document.querySelector(s);
            box?.scrollIntoView({ block: 'center' });
            const right = box?.getBoundingClientRect().right ?? 0;
            return [...(box?.querySelectorAll('*') ?? [])].filter((e) => e.getBoundingClientRect().right > right + 1).map((e) => e.outerHTML.slice(0, 80));
        }, selector);
        const lies = where === 'card' ? await over() : [];
        if (lies.length > 0) { good = false; console.log(`OVER ITS NAME at ${width}: ${lies.join(' ')}`); }
        if (wide.length > 0) { good = false; console.log(`TOO WIDE at ${width}: ${wide.join(' ').slice(0, 300)}`); }
        await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 896, button: 'none' });
        await p.shot(join(OUT, `${WIN ? 'windows' : 'linux'}-${name}-${width}-${look}.png`));
        // What is under way can end while the picture is taken: then it is begun and taken again.
        for (let n = 1; still && !(await still()); n += 1) {
            console.log(`NOT IN THE PICTURE any more, time ${n}: ${name} at ${width} ${look}`);
            if (n === 3) { good = false; break; }
            good = (await before()) && good;
            await p.shot(join(OUT, `${WIN ? 'windows' : 'linux'}-${name}-${width}-${look}.png`));
        }
    }
    await p.size(1440, 900);
    await theme('dark');
    await sleep(600);
    check(good, `${name}-pictures-in-every-look-and-nothing-runs-out-of-its-box`);
}
const reads = (selector, words, ms = 60_000) => until(async () => { const said = await text(p, selector); return said !== null && words.test(said) ? said : null; }, ms);
const busy = (selector) => p.evaluate((s) => document.querySelector(s)?.getAttribute('aria-busy') === 'true', selector);
const picked = (lang) => p.evaluate((s) => document.querySelector(s)?.value ?? null, `[data-install-another="${lang}"] select`);
const installed = () => (existsSync(sdks) ? readdirSync(sdks).filter((d) => /^\d/.test(d)).sort().join(' ') : 'none');

setTimeout(() => { check(false, 'the-20-min-cap'); void stop().then(() => process.exit(1)); }, 20 * 60_000).unref();
try {
    const vendors = (await (await fetch('https://builds.dotnet.microsoft.com/dotnet/release-metadata/releases-index.json')).json())['releases-index'];
    const newest = vendors.find((c) => c['channel-version'] === '10.0')['latest-sdk'], ended = vendors.find((c) => c['channel-version'] === '9.0');
    const OLD = '10.0.402';
    check(newest !== OLD && newest.startsWith('10.0.4'), '0-CONTROL-the-vendor-has-a-patch-since', newest);

    // 1. WHAT AN EARLIER READ LEFT.
    writeFileSync(lists, JSON.stringify({ dotnet: { at: Date.now() - 5 * 60_000, offers: [{ version: OLD, line: '10.0' }] } }));
    await open(card('dotnet'));
    const first = `${card('dotnet')} [data-card-primary="install"][data-version="${OLD}"]`;
    check(await has(p, first, 60_000), '1-the-newest-it-knows-is-the-button', await text(p, card('dotnet')));
    await pictures('1-first-install', 'dotnet', 'card');
    // Go: Genie's own, with no password, also where the system has a package for it.
    check(await has(p, `${card('go')} [data-card-primary="install"][data-version]`, 30_000), '1a-go-is-genies-own-to-install', await text(p, card('go')));
    await pictures('1a-go', 'go', 'card');
    // Who uses these versions: a sentence, not a column of words.
    for (const width of [480, 390]) {
        await p.size(width, 900);
        await showCard('dotnet');
        const box = await p.evaluate(() => { const e = document.querySelector('[data-machine-path]'); e?.scrollIntoView({ block: 'center' }); return e?.querySelector('span.flex-1')?.getBoundingClientRect().width ?? 0; });
        // Beside its icon it needs a line's room; on a line of its own it has all there is.
        const { own, room } = await p.evaluate(() => {
            const e = document.querySelector('[data-machine-path]'), words = e.querySelector('span.flex-1').getBoundingClientRect(), icon = e.firstElementChild.getBoundingClientRect(), look = getComputedStyle(e);
            return { own: words.top >= icon.bottom - 1, room: e.clientWidth - parseFloat(look.paddingLeft) - parseFloat(look.paddingRight) };
        });
        check(own ? box >= room - 1 : box >= 180, `1b-the-sentence-has-room-at-${width}`, `${box} of ${room}${own ? ', on its own line' : ''}`);
        for (const look of ['light', 'dark']) { await theme(look); await sleep(400); await p.shot(join(OUT, `${WIN ? 'windows' : 'linux'}-1b-who-uses-them-${width}-${look}.png`)); }
    }
    // CONTROL: the check of what lies over a name finds it where a name's own width counts as nothing.
    const crowded = await p.evaluate(() => { const e = document.querySelector('[data-tool-card="node"] [data-select-tool]'); e.style.flex = '1 1 0%'; e.closest('li').style.flexWrap = 'nowrap'; return true; }) && await over();
    check(crowded.includes('node'), '1c-CONTROL-a-button-over-a-name-is-found', crowded.join(' '));
    await p.evaluate(() => { const e = document.querySelector('[data-tool-card="node"] [data-select-tool]'); e.style.flex = ''; e.closest('li').style.flexWrap = ''; });
    check((await over()).length === 0, '1c-and-nothing-lies-over-a-name-at-390', (await over()).join(' '));
    await p.size(1440, 900);
    await click(first);
    check(await until(() => installed() === OLD, 600_000, 1_000) && await gone(p, first, 120_000), '1b-and-is-installed', installed());

    // 2. A PATCH THAT CAME OUT SINCE.
    const update = `${card('dotnet')} [data-card-primary="patch"][data-version="${newest}"]`;
    check(await p.evaluate((s) => document.querySelector(s) === null, update), '2-CONTROL-no-update-button-before-anybody-looked');
    await click('[data-action="toolchain-check-updates"]');
    check(await has(p, update, 120_000), '2b-check-for-updates-finds-it', await text(p, card('dotnet')));
    await pictures('2-update-available', 'dotnet', 'card');
    await showCard('dotnet');
    await click(update);
    check(await until(() => installed() === newest, 600_000, 1_000) && await gone(p, update, 120_000), '2c-and-it-takes-the-place-of-the-old-one', installed());

    // 3. A LINE THAT ENDED.
    await showPanel('dotnet');
    const other = '[data-install-another="dotnet"] select', note = `[data-version-note="${ended['latest-sdk']}"]`;
    const begins = await picked('dotnet');
    check(begins !== null && begins !== ended['latest-sdk'] && !(await has(p, note, 1_000)), '3-what-is-picked-first-is-a-line-that-is-fixed', begins);
    const pick = async () => {
        if ((await picked('dotnet')) === ended['latest-sdk']) return true;
        await p.evaluate((s) => { document.querySelector(s).focus(); }, other);
        for (let n = 0; n < 12 && (await picked('dotnet')) !== ended['latest-sdk']; n += 1) { await key('ArrowDown', 40); await sleep(150); }
        return (await picked('dotnet')) === ended['latest-sdk'];
    };
    await pick();
    check(/^Ended on \d+ \w+ \d{4}[.] Gets no more fixes[.]$/.test((await text(p, note)) ?? ''), '3b-one-that-ended-says-so', await text(p, note));
    await pictures('3-a-line-that-ended', 'dotnet', 'panel', { before: pick });

    // What every language offers here, by its vendor's own list: said for whoever reads this.
    check(await until(() => existsSync(lists) && Object.keys(JSON.parse(readFileSync(lists, 'utf8'))).length >= 7, 120_000), '3c-every-language-was-read');
    for (const [lang, list] of Object.entries(JSON.parse(readFileSync(lists, 'utf8')))) console.log(`  ${lang}: ${list.offers.map((o) => `${o.version}${o.ended ? ` (ended ${o.ended})` : ''}${o.ahead ? ` (${o.ahead} is out)` : ''}`).join(', ')}`);

    // 4. NO NETWORK, LISTS OF THREE DAYS AGO.
    await startAgain(() => {
        network(false);
        if (!WIN) { writeFileSync(slow, ''); writeFileSync(ownGit, ''); }
        const kept = JSON.parse(readFileSync(lists, 'utf8'));
        for (const list of Object.values(kept)) list.at = Date.now() - 3 * DAY - 60_000;
        writeFileSync(lists, JSON.stringify(kept));
    }, card('dotnet'));
    const newestOf = (lang) => text(p, `${card(lang)} [data-newest-unknown]`);
    if (!WIN) {
        const waits = '[data-still-checking="codex"]';
        check(await has(p, waits, 5_000), '4f-an-agent-cli-that-does-not-answer-is-still-checked', await text(p, card('codex')));
        await pictures('4f-still-checking', 'codex', 'card', { looks: [LOOKS[0], LOOKS[3], LOOKS[5]] });
        check(await gone(p, waits, 120_000) && / [0-9]+[.][0-9]+[.][0-9]+ /.test((await text(p, card('codex'))) ?? ''), '4g-and-its-row-comes-by-itself', await text(p, card('codex')));
        rmSync(slow, { force: true });
    }
    // A Git that its package manager did not install: nobody is asked for a newer one, so no look of it failed.
    const gits = await until(async () => { const said = await text(p, `${card('git')} [data-card-actions]`); return said && !/Still checking/.test(said) ? said : null; }, 60_000);
    const none = await p.evaluate((s) => document.querySelector(s) !== null, `${card('git')} [data-no-source]`);
    if (!WIN && existsSync(PACMAN)) check(none, '4i-a-git-from-somewhere-else-has-no-source', gits); else console.log(`Git here: ${gits}`);
    if (none) {
        check(gits === 'Genie does not look for newer versions of this copy.' && (await p.evaluate((s) => document.querySelector(s)?.getAttribute('data-card-state'), card('git'))) === 'quiet', '4i-and-its-card-says-so-with-no-button', gits);
        await pictures('4i-a-copy-without-a-source', 'git', 'card');
    }
    // The line at the top counts each card that could not look, and no other.
    const counted = async () => {
        const could = await p.evaluate(() => [...document.querySelectorAll('[data-newest-unknown]')].filter((e) => e.textContent.startsWith('Could not look')).map((e) => e.getAttribute('data-newest-unknown')));
        const top = await p.evaluate(() => Number(document.querySelector('[data-not-looked]')?.getAttribute('data-not-looked') ?? 0));
        return could.length > 0 && could.length === top && !(none && could.includes('git')) ? could : null;
    };
    const could = await until(counted, 60_000);
    check(could !== null, '4j-the-top-counts-the-sources-that-did-not-answer-alone', could === null ? await text(p, '[data-not-looked]') : could.join(' '));
    // The whole page as it is without a network.
    for (const width of [1280, 390]) {
        await p.size(width, width === 390 ? 3_400 : 1_700);
        await showCard('git');
        for (const look of ['light', 'dark']) { await theme(look); await sleep(700); await p.shot(join(OUT, `${WIN ? 'windows' : 'linux'}-4k-the-page-without-a-network-${width}-${look}.png`)); }
        check((await over()).length === 0, `4k-nothing-lies-over-a-name-at-${width}`, (await over()).join(' '));
    }
    await p.size(1440, 900);
    for (const lang of ['node', 'python']) {
        if (!(await p.evaluate((s) => document.querySelector(s) !== null, `${card(lang)} [data-in-use-kind="system"]`))) { console.log(`no ${lang} on this machine: its card is not looked at`); continue; }
        // A newer one that the old list names is still offered.
        const offered = await p.evaluate((s) => document.querySelector(s) !== null, `${card(lang)} [data-card-primary="install"]`);
        const told = offered ? null : await until(async () => /Last looked 3 days ago[.]/.test((await newestOf(lang)) ?? ''), 60_000);
        check(offered || told, `4h-${lang}-says-when-genie-last-could-look`, await text(p, card(lang)));
        await pictures(`4h-${lang}-by-an-old-list`, lang, 'card');
    }
    check(await showPanel('dotnet') && await has(p, '[data-install-another="dotnet"]', 5_000), '4-the-versions-are-there-while-nobody-answers');
    const stands = '[data-list-stands="dotnet"]', again = '[data-read-versions="dotnet"]';
    check(await reads(stands, /could not be read[.] This list is 3 days old[.]/, 150_000) !== null, '4b-and-it-says-how-old-they-are', await text(p, stands));
    await pictures('4-no-network', 'dotnet', 'panel');
    await showPanel('dotnet');
    const atWork = async () => (await busy(again)) || (await click(again) && await until(() => busy(again), 2_000));
    check(await click(again) && await until(() => busy(again), 1_000), '4c-try-again-works-from-the-press');
    await pictures('4c-try-again-under-way', 'dotnet', 'panel', {
        before: async () => { await until(async () => !(await busy(again)), 40_000); return atWork(); },
        still: () => busy(again),
    });
    check(await until(async () => !(await busy(again)), 40_000) && await reads(stands, /3 days old/) !== null, '4d-and-ends-with-the-list-kept', await text(p, stands));
    if (await showCard('python') && await showPanel('python')) await pictures('4e-a-second-language', 'python', 'panel', { looks: LOOKS.slice(0, 1) });

    // 5. NEVER READ.
    await startAgain(() => { rmSync(lists, { force: true }); rmSync(ownGit, { force: true }); }, card('dotnet'));
    const lang = await until(() => p.evaluate(() => ['java', 'ruby', 'go', 'python', 'node'].find((l) => document.querySelector(`[data-tool-card="${l}"] [data-card-primary="read-versions"]`)) ?? null), 120_000);
    const claims = await until(async () => { const said = await p.evaluate(() => ['node', 'python', 'ruby', 'go', 'java', 'dotnet'].filter((l) => document.querySelector(`[data-tool-card="${l}"] [data-in-use-kind="system"], [data-tool-card="${l}"] [data-in-use-kind="default"]`)).map((l) => [l, document.querySelector(`[data-tool-card="${l}"] [data-newest-unknown]`)?.textContent ?? 'nothing'])); return said.length > 0 && said.every(([, w]) => /^Could not look for newer versions[.]/.test(w)) ? said : null; }, 60_000);
    check(claims !== null, '5d-without-a-list-no-version-is-called-the-newest', claims === null ? await text(p, card('node')) : claims.map(([l]) => l).join(' '));
    check(/^Could not look for newer versions of /.test((await text(p, '[data-not-looked]')) ?? ''), '5e-and-the-top-of-the-page-says-it', await text(p, '[data-not-looked]'));
    if (!WIN && existsSync(PACMAN)) check(await until(async () => /^Could not look for newer versions[.]/.test((await newestOf('git')) ?? ''), 60_000), '5h-CONTROL-pacmans-own-git-has-a-source-that-did-not-answer', await text(p, card('git')));
    for (const key of ['node', 'composer', 'playwright']) if (await p.evaluate((s) => document.querySelector(s) !== null, card(key))) await pictures(`5d-${key}-not-looked`, key, 'card');
    const bare = () => p.evaluate(() => [...document.querySelectorAll('[data-tool-card][data-card-state="missing"]')].filter((c) => !c.querySelector('[data-card-actions]')?.textContent.trim()).map((c) => c.getAttribute('data-tool-card')));
    check(await until(async () => (await bare()).length === 0, 20_000), '5g-every-tool-that-is-not-here-has-a-way-to-get-it-or-says-why-not', (await bare()).join(' '));
    check(lang !== null, '5-a-card-without-a-list-has-a-button-that-asks-again', lang);
    if (lang) {
        const ask = `${card(lang)} [data-card-primary="read-versions"]`;
        await pictures('5-never-read-card', lang, 'card');
        await showPanel(lang);
        check(await reads(`[data-list-stands="${lang}"]`, /does not know which versions there are/, 150_000) !== null, '5b-its-panel-says-why', await text(p, `[data-list-stands="${lang}"]`));
        await pictures('5b-never-read-panel', lang, 'panel');
        network(true);
        await showCard(lang);
        check(await click(ask) && await has(p, `${card(lang)} [data-card-primary="install"]`, 60_000), '5c-with-the-network-back-it-brings-the-versions', await text(p, card(lang)));
        await pictures('5c-versions-are-here', lang, 'card', { looks: LOOKS.slice(0, 2) });
    }
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    try { await p?.shot(join(OUT, '99-at-the-failure.png')); } catch { /* gone */ }
} finally {
    p?.close();
    check(await stop(), 'z-everything-started-is-ended');
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-3000));
    network(false);
    proxy.close();
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### toolchain-versions=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
process.exit(failures.length === 0 ? 0 : 1);
