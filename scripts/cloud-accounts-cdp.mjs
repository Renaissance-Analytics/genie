#!/usr/bin/env node
/**
 * CLAUDE ACCOUNTS ON AMAZON BEDROCK, GOOGLE VERTEX AND MICROSOFT FOUNDRY, IN THE REAL APP (Tynn #752). The app and its genie-host on a home
 * of their own, on a test machine, pressed with the mouse and typed into. No real cloud account is used and nobody is billed: Claude Code is a
 * stand-in (cloud-accounts-stub-claude.mjs), and for the sign-ins so are `aws`, `gcloud` and `az` (cloud-accounts-stub-cli.mjs).
 *
 *   A. (Linux) The form of each cloud; what a switch changes, said before it; Amazon's page and code, opened from this window, and Cancel, which
 *      ends the program with what it started; signed in, the agent goes on there with its chat; the test turn; the menu; the agent's model.
 *   B. (Linux) Settings of a workspace that say another profile stop the switch. Google's code, brought back. Microsoft's code.
 *   C. (also Windows) The programs are not there: Amazon's own installed FOR REAL, after one try with no network; the real AWS
 *      CLI then says there is no such profile. Google's own installed for real, its real sign-in asks for a code, and Cancel ends it.
 *      Both have their row in the Toolchain.
 *
 *   D. (Linux; Tynn #1462) An AWS profile that is not there, set up from four names at the failure; one that is there with other names is left as it
 *      is and used; the same names in the form. In C the real AWS CLI writes one, with the network cut: nobody's sign-in page is asked for.
 *
 *   With `run-out` (Linux; Tynn #1462), a run of its own instead of all that: a sign-in that has run out. The account says so with the first turn
 *      that hears of it, and the agent goes on after one sign-in.
 *
 *   With `azure` (also Windows; Tynn #1460), a run of its own too: Microsoft's program installed FOR REAL, after one try with no network; its real
 *      sign-in names a code, and Cancel ends it. On Linux first what an older system is told: `getconf` is a stand-in until then.
 *
 *   GENIE_TEST_MACHINE=1 node scripts/cloud-accounts-cdp.mjs [out-dir] [run-out|azure]
 *
 * One picture of each state in each look. `### cloud-accounts <check>=PASS|FAIL`, then `### cloud-accounts=`.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { click as press, gone, has, text } from './cdp-hands.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { Page, until } from './two-genies-relay.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1') {
    console.error('refusing: this starts Electron and installs programs; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}
const PORT = Number(process.env.CLOUD_ACCOUNTS_CDP_PORT ?? 9577), WIN = process.platform === 'win32', BEGAN = Date.now();
const OUT = resolve(process.argv[2] ?? 'ci-out/cloud-accounts'), RUN_OUT = process.argv[3] === 'run-out', AZURE = process.argv[3] === 'azure', CAP = RUN_OUT ? 14 : AZURE ? 24 : 32;
if (RUN_OUT && WIN) { console.error('run-out is a Linux run'); process.exit(2); }
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, name, detail = '') => { console.log(`### cloud-accounts ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' || detail === null ? '' : `  ${String(detail).replace(/\s+/g, ' ').slice(0, 420)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'cloud-accounts-')), home = join(root, 'home'), workspace = join(root, 'workspace'), bin = join(root, 'bin');
const runtime = join(home, '.genie', 'runtime'), log = join(OUT, 'electron.log');
// Windows takes a program's own folders from USERPROFILE, and gives none that is not there.
for (const dir of [home, workspace, bin, runtime, ...(WIN ? [join(home, 'AppData', 'Roaming'), join(home, 'AppData', 'Local')] : [])]) mkdirSync(dir, { recursive: true });
seedWhatsNewSeen(join(home, '.genie'));
const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const lines = (path) => { try { return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

const claude = join(bin, 'claude-stand-in.mjs'), cli = join(bin, 'cli-stand-in.mjs'), opened = join(bin, 'opened.txt');
copyFileSync(resolve('scripts/cloud-accounts-stub-claude.mjs'), claude); chmodSync(claude, 0o755);
copyFileSync(resolve('scripts/cloud-accounts-stub-cli.mjs'), cli);
const claudeSays = (how) => writeFileSync(join(bin, 'claude.json'), JSON.stringify(how));
const starts = () => lines(join(bin, 'claude-calls.jsonl')), asks = () => lines(join(bin, 'cli-calls.jsonl'));
claudeSays({});
const PROGRAMS = ['aws', 'gcloud', 'az'];
if (!WIN) {
    // An older system than Microsoft's program runs on.
    if (AZURE) writeFileSync(join(bin, 'getconf'), `#!/bin/sh
echo 'glibc 2.31'
`, { mode: 0o755 });
    else for (const name of PROGRAMS) writeFileSync(join(bin, name), `#!/bin/sh\nexec '${process.execPath}' '${cli}' ${name} "$@"\n`, { mode: 0o755 });
    // What the window opens in the person's browser is written down, and no browser starts.
    writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${opened}'\n`, { mode: 0o755 });
}

/** The way to the network: it carries; it is cut (`cut`); or it takes the call and lets it wait (`held`) until it carries again. */
let way = 'carries';
const waiting = [], sockets = new Set();
const proxy = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket)).on('error', () => {});
    if (way === 'cut') { socket.destroy(); return; }
    socket.once('data', (head) => {
        const to = /^CONNECT ([^: ]+):(\d+) /.exec(head.toString('latin1'));
        if (!to) { socket.destroy(); return; }
        const go = () => {
            const far = connect(Number(to[2]), to[1], () => { socket.write('HTTP/1.1 200 Connection established\r\n\r\n'); far.pipe(socket); socket.pipe(far); });
            far.on('error', () => socket.destroy());
            socket.on('close', () => far.destroy());
        };
        if (way === 'held') waiting.push(go); else go();
    });
});
await new Promise((done) => { proxy.listen(0, '127.0.0.1', done); });
const network = (to) => { way = to; if (to === 'cut') for (const s of sockets) s.destroy(); if (to === 'carries') for (const go of waiting.splice(0)) go(); };

const env = {
    ...process.env, HOME: home, USERPROFILE: home, GENIE_HOME: join(home, '.genie'), XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
    GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: claude, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, NO_PROXY: '127.0.0.1,localhost',
};
// Windows has the one name in one spelling only. LOCALAPPDATA stays the person's: Amazon's installer asks Windows for it, not this.
const pathName = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
env[pathName] = `${bin}${delimiter}${env[pathName] ?? ''}`;
for (const name of Object.keys(env)) if (/^(ANTHROPIC_|CLAUDE_|AWS_|GOOGLE_|CLOUDSDK_|AZURE_)/.test(name)) delete env[name];
if (!WIN) { delete env.https_proxy; delete env.no_proxy; }

execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
const agents = join(runtime, 'agents.json'), seeded = json(agents) ?? [], atlas = seeded.find((a) => a.provider === 'claude');
if (!atlas) throw new Error('no seeded Claude agent');
writeFileSync(agents, JSON.stringify(seeded.map((a) => (a.id === atlas.id ? { ...a, model: 'opus' } : a)), null, 2));
const MAIN = 'account_legacy_claude';
writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: MAIN }, accounts: [
    { id: MAIN, provider: 'claude', legacy: true, label: 'Main', labelEdited: true, home: join(home, '.claude'), identity: { name: null, email: 'main@example.invalid', plan: 'max' }, createdAt: new Date(BEGAN - 86_400_000).toISOString() },
    { id: 'account_legacy_codex', provider: 'codex', legacy: true, label: 'Account 1', labelEdited: false, home: join(home, '.codex'), identity: { name: null, email: null, plan: null }, createdAt: new Date(BEGAN - 86_400_000).toISOString() },
] }, null, 2));
// The agent's chat is among this machine's, so it can go on with it on another account.
mkdirSync(join(home, '.claude', 'projects', '-workspace'), { recursive: true });
writeFileSync(join(home, '.claude', 'projects', '-workspace', '5b0c6a1e-84d2-4c3f-9e7a-0752aaaa0001.jsonl'), `${JSON.stringify({ type: 'summary', sessionId: '5b0c6a1e-84d2-4c3f-9e7a-0752aaaa0001' })}\n`);
const cloudBook = () => json(join(runtime, 'claude-cloud-accounts.json')) ?? { accounts: [], active: null };
const idOf = (label) => cloudBook().accounts.find((a) => a.label === label)?.id ?? null;

const out = openSync(log, 'a');
const args = ['.', `--remote-debugging-port=${PORT}`, ...(WIN ? [] : ['--no-sandbox'])];
if (!WIN && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE ?? '')) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
const app = spawn(createRequire(import.meta.url)('electron'), args, { env, stdio: ['ignore', out, out], detached: !WIN });
let p = null;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function stop() {
    const host = json(join(runtime, 'host.json'))?.pid ?? null;
    if (WIN) return (await endOwnRun({ app, hostPid: host, since: BEGAN })).ok;
    for (const signal of ['SIGTERM', 'SIGKILL']) {
        try { process.kill(-app.pid, signal); } catch { /* gone */ }
        if (host !== null && alive(host)) { try { process.kill(host, signal); } catch { /* gone */ } }
        await sleep(3_000);
    }
    return host === null || !alive(host);
}

async function click(selector, ms = 8_000) {
    for (let n = 0; n < 3; n += 1) {
        await p.evaluate(() => { for (const b of document.querySelectorAll('[data-notice-toast] button')) if (b.innerText.trim() === 'Dismiss') b.click(); });
        if (await press(p, selector, ms)) return true;
    }
    console.log(`NOT PRESSED: ${selector}`);
    return false;
}
/** One of several alike, by its words: marked first, then pressed like any other. */
async function clickWords(among, words) {
    const found = await until(() => p.evaluate((sel, said) => {
        for (const e of document.querySelectorAll('[data-proof-press]')) e.removeAttribute('data-proof-press');
        const it = [...document.querySelectorAll(sel)].find((e) => e.innerText.trim() === said);
        it?.setAttribute('data-proof-press', '');
        return it !== undefined;
    }, among, words), 8_000);
    return Boolean(found) && click('[data-proof-press]');
}
async function type(selector, words) {
    if (!(await click(selector))) return false;
    await p.evaluate((s) => { document.querySelector(s)?.select?.(); }, selector);
    await p.send('Input.insertText', { text: words });
    return until(() => p.evaluate((s, w) => document.querySelector(s)?.value === w, selector, words), 5_000);
}
/** A list is chosen from with the arrow keys: what a press on it opens is the system's, out of a page's reach. */
async function choose(selector, value) {
    await has(p, selector, 5_000);
    await p.evaluate((s) => { document.querySelector(s)?.focus(); }, selector);
    /** How many places down the list it is from what stands there; up is less than none. */
    const away = () => p.evaluate((s, v) => { const list = document.querySelector(s); return [...(list?.options ?? [])].findIndex((o) => o.value === v) - (list?.selectedIndex ?? 0); }, selector, value);
    for (let n = 0; n < 4 && (await away()) !== 0; n += 1) {
        const [name, code] = (await away()) > 0 ? ['ArrowDown', 40] : ['ArrowUp', 38];
        for (const kind of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type: kind, key: name, code: name, windowsVirtualKeyCode: code });
        await sleep(300);
    }
    return (await p.evaluate((s) => document.querySelector(s)?.value ?? null, selector)) === value;
}
const theme = (to) => p.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
const LOOKS = [1440, 480].flatMap((width) => ['light', 'dark'].map((look) => ({ width, look }))), WIDE = LOOKS.slice(0, 2);
/** The state in every look, one picture each: that it is drawn, that nothing runs out of its box, and that it still stands after the picture. */
async function pictures(name, selector, { looks = LOOKS } = {}) {
    let good = true;
    for (const { width, look } of looks) {
        await p.size(width, 900);
        await theme(look);
        await sleep(500);
        const seen = await p.evaluate((s) => {
            const box = document.querySelector(s);
            box?.scrollIntoView({ block: 'center' });
            const frame = box?.getBoundingClientRect();
            if (!frame || frame.width === 0) return { drawn: false, wide: [] };
            const right = Math.min(frame.right, window.innerWidth);
            // The smallest window: nothing on the page is to be scrolled sideways.
            const sideways = [...document.querySelectorAll('body, body *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX) && e.contains(box)).map((e) => `SIDEWAYS ${e.scrollWidth} of ${e.clientWidth}: ${e.outerHTML.slice(0, 80)}`);
            return { drawn: true, wide: sideways.length > 0 ? sideways : [...box.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > right + 1).map((e) => e.outerHTML.slice(0, 80)) };
        }, selector);
        if (!seen.drawn) { good = false; console.log(`NOT DRAWN: ${name} at ${width} ${look}`); }
        if (seen.wide.length > 0) { good = false; console.log(`TOO WIDE at ${width}: ${seen.wide.join(' ').slice(0, 300)}`); }
        await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 896, button: 'none' });
        await p.shot(join(OUT, `${WIN ? 'windows' : 'linux'}-${name}-${width}-${look}.png`));
        if (seen.drawn && !(await has(p, selector, 500))) { good = false; console.log(`NOT IN THE PICTURE any more: ${name} at ${width} ${look}`); }
    }
    await p.size(1440, 900);
    await theme('dark');
    await sleep(500);
    check(good, `${name}-pictures-in-every-look-and-nothing-runs-out-of-its-box`);
}
const reads = (selector, words, ms = 30_000) => until(async () => { const said = await text(p, selector); return said !== null && words.test(said) ? said : null; }, ms);
const go = (to) => p.evaluate((hash) => { window.location.hash = hash; return true; }, to);

const CLAUDE = '[data-settings-accounts-provider="claude"]', ADD = `${CLAUDE} [data-settings-add-account]`, FORM = `${ADD} [data-add-account]`, FAILED = `${ADD} [data-sign-in-failed]`, ASKS = '[data-per-use-confirm]';
const row = (id) => `[data-settings-account="${id}"]`, KIND = `${FORM} [data-add-account-cloud] select`, field = (name) => `${FORM} input[data-cloud-field="${name}"]`;
/** The form of one cloud, filled in as far as `fields` says. */
async function form(kind, label, fields = {}) {
    if (!(await has(p, FORM, 500)) && !(await click(`${ADD} [data-action="account-add"]`))) return false;
    if (!(await clickWords(`${FORM} [data-add-account-method] [role="radio"]`, 'Cloud'))) return false;
    if (!(await choose(KIND, kind))) return false;
    if (!(await type(`${FORM} input[data-add-account-name]`, label))) return false;
    for (const [name, value] of Object.entries(fields)) if (!(await type(field(name), value))) return false;
    return true;
}
const SET_UP = { startUrl: 'https://example.awsapps.com/start', startRegion: 'us-east-1', accountId: '1234-5678-9012', role: 'ExampleRole' };
/** What is written for a profile: its sign-in, which Amazon renews, and the profile that names it. */
const signInOf = { sso_region: 'us-east-1', sso_registration_scopes: 'sso:account:access', sso_start_url: 'https://example.awsapps.com/start' };
const profileOf = (profile) => ({ sso_session: `genie-${profile}`, sso_account_id: '123456789012', sso_role_name: 'ExampleRole' });
/** The names an AWS profile is set up from, typed where they are asked for. */
async function setUpNames(where, names) {
    for (const [name, value] of Object.entries(names)) if (!(await type(`${where} input[data-cloud-field="${name}"]`, value))) return false;
    return true;
}
/** Switch to it once it is signed in: not asked for by itself for an account paid per use, so it is one press. */
async function tick() {
    const ticked = () => p.evaluate((s) => document.querySelector(s)?.checked ?? null, `${FORM} [data-add-account-activate] input[type="checkbox"]`);
    return (await ticked()) === false && await click(`${FORM} [data-add-account-activate] label`) && Boolean(await until(ticked, 3_000));
}
const signIn = () => click(`${FORM} [data-action="account-add-sign-in"]`);
const dismiss = async () => { await click(`${FAILED} [data-action="account-dismiss"]`); return gone(p, FAILED); };
const CHAT = `[data-chat="pinned"][data-chat-subject="${atlas.id}"]`, BOX = `${CHAT} [data-chat-composer] [data-react-fancy-prompt-input]`;
const agentRuns = () => starts().filter((c) => c.args.includes('--print') && !c.test);
const say = async (words) => { await click(`${BOX} textarea, ${BOX} [contenteditable="true"]`); await p.send('Input.insertText', { text: words }); return click(`${BOX} [data-react-fancy-prompt-input-send]`); };
const PENDING = `${CLAUDE} [data-sign-in-pending]`;
/** Atlas works on Main, and the accounts are shown. */
async function atlasBegins() {
    await go(`#genie://agent/${atlas.id}?tab=stream`);
    await has(p, BOX, 60_000);
    await say('Begin with the first item.');
    if (!(await until(async () => agentRuns().length > 0, 20_000))) await click('[data-action="start-agent"]');
    check(await until(async () => agentRuns().length > 0, 60_000), '0-the-agent-runs-on-main');
    await reads(CHAT, /turn 1 done/, 60_000);

    await go('#genie://settings/providers');
    if (!(await has(p, `${ADD} [data-action="account-add"]`, 60_000))) throw new Error('the accounts never showed');
}
/** What is running, by its whole command, that has these words in it. */
function running(words) {
    const said = WIN
        ? spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'], { encoding: 'utf8', timeout: 60_000, windowsHide: true })
        : spawnSync('ps', ['-eo', 'pid,args'], { encoding: 'utf8', timeout: 30_000 });
    if (said.status !== 0) throw new Error('the machine did not say what runs');
    return said.stdout.split('\n').filter((l) => words.every((w) => l.includes(w)));
}

setTimeout(() => { check(false, `the-${CAP}-min-cap`); void stop().then(() => process.exit(1)); }, CAP * 60_000).unref();
try {
    const target = await until(async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()), 180_000, 500);
    if (!target) throw new Error('the window never appeared on its debugger port');
    p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    await closeWhatsNew((e) => p.evaluate(e));

    if (RUN_OUT) {
        await atlasBegins();
        await form('bedrock', 'Work cloud', { profile: 'example-work', region: 'us-west-2', opus: 'us.example.opus-1' });
        await tick();
        await signIn();
        await click(`${ASKS} [data-action="per-use-confirm"]`);
        await reads(`${PENDING} [data-sign-in-page-code]`, /\w/);
        writeFileSync(join(bin, 'aws.in'), '');
        const work = await until(async () => (cloudBook().active !== null && cloudBook().active === idOf('Work cloud') ? cloudBook().active : null), 60_000);
        if (work === null) throw new Error('the cloud account never became the active one');
        check(await until(async () => agentRuns().some((c) => c.cloud), 60_000), '17-control-the-agent-runs-on-the-cloud-account');
        // 17. THE SIGN-IN HAS RUN OUT: no usage is read of such an account, so the turn that hears of it is what says so.
        await go('#genie://settings/providers');
        check(await has(p, row(work), 30_000) && !(await has(p, `${row(work)} [data-account-signed-out]`, 500)), '17-control-nothing-is-said-while-it-works', await text(p, row(work)));
        rmSync(join(bin, 'aws.in'), { force: true });
        claudeSays({ signedOut: true });
        await go(`#genie://agent/${atlas.id}?tab=stream`);
        await has(p, BOX, 30_000);
        const runsBefore = agentRuns().length;
        await say('The second item is the blue one.');
        check(await has(p, '[data-action="provider-login"]', 60_000), '17-the-agent-waits-and-offers-the-sign-in', await text(p, CHAT));
        await say('And the third is the green one.');
        check(await until(async () => /third is the green one/.test(await text(p, CHAT) ?? ''), 20_000), '17-what-is-typed-meanwhile-stands-in-the-chat', await text(p, CHAT));
        await pictures('17a-the-agent-waits', CHAT, { looks: WIDE });
        await go('#genie://settings/providers');
        check(/Sign in again before agents can use it/.test(await reads(`${row(work)} [data-account-signed-out]`, /\w/, 10_000) ?? ''), '17-the-account-says-sign-in-again', await text(p, row(work)));
        await pictures('17b-sign-in-again', row(work));
        claudeSays({ uses: 'us.example.sonnet-1' });
        await click(`${row(work)} [data-action="account-sign-in"]`);
        check(/BCDF-GHJK/.test(await reads(`${row(work)} [data-sign-in-page-code], ${PENDING} [data-sign-in-page-code]`, /\w/) ?? ''), '17-one-press-and-amazons-code-stands-there', await text(p, CLAUDE));
        writeFileSync(join(bin, 'aws.in'), '');
        check(await until(async () => agentRuns().slice(runsBefore).some((c) => c.cloud && c.args.includes('--resume')), 60_000), '17-signed-in-the-agent-goes-on-by-itself-on-its-chat', JSON.stringify(agentRuns().slice(runsBefore).map((c) => c.args.includes('--resume'))));
        check(await gone(p, `${row(work)} [data-account-signed-out]`, 30_000), '17-and-the-account-says-it-no-more', await text(p, row(work)));
        await go(`#genie://agent/${atlas.id}?tab=stream`);
        check(await gone(p, '[data-action="provider-login"]', 60_000) && /third is the green one/.test(await text(p, CHAT) ?? ''), '17-nothing-typed-is-lost', await text(p, CHAT));
    } else if (!WIN && !AZURE) {
        // A. ATLAS WORKS ON MAIN, with Opus chosen.
        await atlasBegins();
        check(await form('foundry', 'Third cloud'), '1-foundry-form');
        await pictures('1c-form-foundry', FORM);
        check(await form('vertex', 'Second cloud'), '1-vertex-form');
        await pictures('1b-form-vertex', FORM);
        check(await form('bedrock', 'Work cloud', { profile: 'example-work', region: 'US West' }) && await reads(FORM, /This cannot be a region/), '1-a-region-that-cannot-be-one-is-said', await text(p, FORM));
        await pictures('1d-form-field-error', FORM);
        check(await form('bedrock', 'Work cloud', { region: 'us-west-2', opus: 'us.example.opus-1' }), '1-bedrock-form');
        // Beside "Paid by" stands what an API key is (Tynn #1452): a choice, not a question. The rest of the form has no such word, and no field for a secret.
        const formSays = await p.evaluate((s) => {
            const form = document.querySelector(s), said = [], walk = form ? document.createTreeWalker(form, NodeFilter.SHOW_TEXT) : null;
            while (walk?.nextNode()) if (!walk.currentNode.parentElement.closest('[data-add-account-method]')) said.push(walk.currentNode.data);
            return { words: said.join(' '), secretFields: form?.querySelectorAll('input[type=password], [data-account-key]').length ?? -1 };
        }, FORM);
        check(/AWS profile/.test(formSays.words) && formSays.secretFields === 0 && !/\b(key|token|secret|password)\b/i.test(formSays.words), '1-it-asks-for-no-secret', JSON.stringify(formSays));
        check(await tick(), '1-it-is-switched-to-only-when-that-is-asked-for');
        await pictures('1a-form-bedrock', FORM);

        // 2. WHO PAYS AND WHAT CHANGES, before anything is added.
        await signIn();
        const question = await reads(ASKS, /Switch to Work cloud/);
        check(question !== null && /1 agent on opus uses us\.example\.opus-1 on Work cloud\./.test(question ?? '') && /keeps its chat/.test(question ?? ''), '2-before-the-switch-it-says-what-the-model-becomes-and-that-the-chat-stays', question);
        check(idOf('Work cloud') === null && !asks().some((a) => a.args.includes('login')), '2-nothing-is-added-or-signed-in-before-the-yes');
        await pictures('2-the-question', ASKS);

        // 3. AMAZON'S PAGE AND CODE; opened from here; Cancel ends what was started.
        await click(`${ASKS} [data-action="per-use-confirm"]`);
        check(/BCDF-GHJK/.test(await reads(`${PENDING} [data-sign-in-page-code]`, /\w/) ?? ''), '3-the-code-stands-in-the-window', await text(p, PENDING));
        await pictures('3-sign-in-page-and-code', PENDING);
        await click(`${PENDING} [data-action="sign-in-open"]`);
        check(await until(async () => existsSync(opened) && readFileSync(opened, 'utf8').trim() === 'https://example.awsapps.com/start/#/device?user_code=BCDF-GHJK', 15_000), '3-one-press-opens-the-page-from-this-window', existsSync(opened) ? readFileSync(opened, 'utf8') : 'nothing was opened');
        const pids = json(join(bin, 'sign-in-pids.json')) ?? [];
        check(pids.length === 2 && pids.every(alive), '3-control-the-program-and-its-own-run');
        await click(`${PENDING} [data-action="sign-in-cancel"]`);
        check(await until(async () => pids.length === 2 && !pids.some(alive), 10_000), '3-cancel-ends-the-program-and-what-it-started');
        check(await gone(p, PENDING) && await until(async () => idOf('Work cloud') === null, 10_000), '3-and-no-account-is-left', JSON.stringify(cloudBook()));

        // 4. AGAIN, and somebody finishes on the page: the agent goes on there. Claude Code will use another model than was asked for.
        claudeSays({ uses: 'us.example.sonnet-1' });
        const before = agentRuns().length;
        await form('bedrock', 'Work cloud', { profile: 'example-work', region: 'us-west-2', opus: 'us.example.opus-1' });
        await tick();
        await signIn();
        await click(`${ASKS} [data-action="per-use-confirm"]`);
        await reads(`${PENDING} [data-sign-in-page-code]`, /\w/);
        writeFileSync(join(bin, 'aws.in'), '');
        const work = await until(async () => (cloudBook().active !== null && cloudBook().active === idOf('Work cloud') ? cloudBook().active : null), 60_000);
        check(work !== null && await has(p, `${row(work)}[data-active="true"]`), '4-signed-in-it-is-the-active-account', JSON.stringify(cloudBook()));
        const moved = await until(async () => agentRuns().slice(before).find((c) => c.cloud) ?? null, 60_000);
        check(moved?.pays.CLAUDE_CODE_USE_BEDROCK === '1' && moved.pays.AWS_PROFILE === 'example-work' && moved.pays.AWS_REGION === 'us-west-2' && moved.pays.ANTHROPIC_DEFAULT_OPUS_MODEL === 'us.example.opus-1' && moved.pays.ANTHROPIC_API_KEY === undefined, '4-the-agent-was-started-there-by-its-names-with-no-key', JSON.stringify(moved?.pays ?? null));
        check(moved?.args.includes('--resume') === true, '4-on-its-own-chat', (moved?.args ?? []).join(' '));
        check(/Amazon Bedrock · example-work · us-west-2/.test(await reads(row(work), /Test: one small paid turn/) ?? '') && !(await has(p, `${row(work)} [data-account-usage], ${row(work)} [data-action="check-usage"]`, 500)), '4-its-row-says-where-it-is-and-has-no-usage', await text(p, row(work)));
        await pictures('4-account-in-use', row(work));

        // 5. THE TEST TURN.
        // As long as a provider's refusals are, with a name in it that no line can break; the page shows the first 300 characters, and the rest at a press.
        const LONG_REFUSAL = 'API Error: 403 This profile may not use this model. User: arn:aws:sts::000000000000:assumed-role/ExampleWorkDeveloperAccessForModels/person@example.invalid is not authorized to perform: bedrock:InvokeModelWithResponseStream on resource: arn:aws:bedrock:us-west-2:000000000000:inference-profile/us.example.sonnet-1 because no identity-based policy allows the bedrock:InvokeModelWithResponseStream action. Ask the administrator of the account for access to this model.';
        const tests = () => starts().filter((c) => c.test && c.cloud).length;
        check(tests() === 0, '5-control-no-turn-was-paid-for-before-the-press', tests());
        claudeSays({ uses: 'us.example.sonnet-1', delayMs: 25_000 });
        await click(`${row(work)} [data-action="account-test"]`);
        check(await reads(`${row(work)} [data-action="account-test"]`, /Testing/, 3_000), '5-the-press-shows-at-once');
        await pictures('5a-testing', row(work));
        check(/us\.example\.sonnet-1[.]/.test(await reads(`${row(work)} [data-account-test="works"]`, /\w/, 60_000) ?? '') && tests() === 1, '5-it-works-and-says-what-it-started-on-after-one-turn', `${await text(p, row(work))} (${tests()} turns)`);
        await pictures('5b-it-works', row(work));
        claudeSays({ uses: 'us.example.sonnet-1', fail: LONG_REFUSAL });
        await click(`${row(work)} [data-action="account-test"]`);
        check(/may not use this model/.test(await reads(`${row(work)} [data-account-test="failed"]`, /\w/, 60_000) ?? ''), '5-one-that-fails-says-the-providers-words', await text(p, row(work)));
        await pictures('5c-it-failed', row(work));
        const WHOLE = `${row(work)} [data-action="account-test-whole"]`;
        check(await click(WHOLE) && Boolean(await reads(`${row(work)} [data-account-test="failed"]`, /Ask the administrator of the account for access to this model[.]$/, 5_000)), '5-show-all-shows-the-whole-reason', await text(p, row(work)));
        await pictures('5d-the-whole-reason', row(work));
        claudeSays({ uses: 'us.example.sonnet-1' });

        // 6. THE MENU.
        const CHIP = '[data-title-bar] [data-account-chip="claude"]', POP = '[data-account-popover="claude"]';
        await click(CHIP);
        check(await has(p, `${POP} [data-account="${work}"] [data-action="account-test"]`) && !(await has(p, `${POP} [data-account="${work}"] [data-account-window]`, 500)), '6-the-menu-says-the-same', await text(p, `${POP} [data-account="${work}"]`));
        await pictures('6-the-menu', `${POP} [data-account="${work}"]`, { looks: WIDE });
        await click(CHIP);

        // 7. THE AGENT: which model it really has, and what can be chosen there.
        await go(`#genie://agent/${atlas.id}?tab=stream`);
        await has(p, BOX, 30_000);
        await say('Go on.');
        const told = await until(() => p.evaluate(() => {
            const said = [...document.querySelectorAll('[data-surface="agent"] *, [data-chat="pinned"] *')].filter((e) => /This agent asked for us\.example\.opus-1 on Work cloud, and Claude Code uses us\.example\.sonnet-1 instead\./.test(e.textContent ?? '') && e.getBoundingClientRect().width > 0).at(-1);
            said?.setAttribute('data-proof-said', '');
            return said?.textContent ?? null;
        }), 60_000);
        check(told !== null, '7-the-chat-says-that-another-model-is-used', told);
        if (told !== null) await pictures('7a-another-model-is-used', '[data-proof-said]', { looks: WIDE });
        await go(`#genie://agent/${atlas.id}?tab=settings`);
        const list = await until(() => p.evaluate(() => { const s = document.querySelector('[data-model-select]'); return s ? [...s.options].map((o) => o.value) : null; }), 30_000);
        check(['default', 'opus', 'sonnet', 'haiku'].every((m) => list?.includes(m)), '7-its-models-are-that-accounts', JSON.stringify(list));
        await pictures('7b-its-models', '[data-model-list]', { looks: WIDE });

        // 8. A WORKSPACE THAT SAYS ANOTHER PROFILE stops the switch, and its value is not said.
        await go('#genie://settings/providers');
        await click(`${row(MAIN)} [data-action="account-switch"]`);
        await has(p, `${row(MAIN)}[data-active="true"]`, 30_000);
        mkdirSync(join(workspace, '.claude'), { recursive: true });
        writeFileSync(join(workspace, '.claude', 'settings.json'), JSON.stringify({ env: { AWS_PROFILE: 'example-other' } }));
        await click(`${row(work)} [data-action="account-switch"]`);
        const refused = await reads(`${row(work)} [data-account-refused]`, /who pays/);
        check(refused !== null && /AWS_PROFILE/.test(refused) && !/example-other/.test(refused) && cloudBook().active === null, '8-settings-that-say-somebody-else-pays-stop-the-switch', refused);
        await pictures('8-refused-over-settings', `${row(work)} [data-account-refused]`);
        rmSync(join(workspace, '.claude'), { recursive: true, force: true });
        await click(`${row(work)} [data-account-refused] [data-action="account-dismiss"]`);

        // 9. GOOGLE gives a code to bring back; not switched to.
        check(await form('vertex', 'Second cloud', { project: 'example-project', region: 'us-east5' }) && await signIn(), '9-google-asked');
        check(await has(p, `${PENDING} [data-sign-in-code] input`, 30_000), '9-its-code-field-is-there', await text(p, PENDING));
        await pictures('9-code-to-bring-back', PENDING);
        await type(`${PENDING} [data-sign-in-code] input`, 'made-up-code');
        await click(`${PENDING} [data-action="sign-in-send-code"]`);
        check(await until(async () => idOf('Second cloud') !== null && existsSync(join(bin, 'codes.txt')), 30_000) && readFileSync(join(bin, 'codes.txt'), 'utf8') === 'made-up-code\n', '9-the-code-reached-googles-program-once');
        check(await gone(p, PENDING, 30_000) && cloudBook().active === null, '9-signed-in-and-not-switched-to-by-that', JSON.stringify(cloudBook().active));

        // 10. MICROSOFT names a code.
        check(await form('foundry', 'Third cloud', { resource: 'example-resource' }) && await signIn(), '10-microsoft-asked');
        check(/BCDFGHJKL/.test(await reads(`${PENDING} [data-sign-in-page-code]`, /\w/) ?? ''), '10-its-code-stands-in-the-window');
        await pictures('10-microsofts-code', PENDING, { looks: LOOKS.slice(0, 3) });
        await click(`${PENDING} [data-action="sign-in-cancel"]`);
        check(await gone(p, PENDING, 20_000), '10-cancelled');

        // D. THE AWS PROFILE IS NOT THERE.
        const book = join(bin, 'aws-profiles.json'), others = { 'example-other': { sso_region: 'us-east-2' } };
        rmSync(join(bin, 'aws.in'), { force: true });
        writeFileSync(book, JSON.stringify(others));
        check(await form('bedrock', 'Fourth cloud', { profile: 'example-set-up', region: 'us-west-2' }) && await signIn() && await reads(FAILED, /no AWS profile named example-set-up/) !== null, '15-no-profile-is-said', await text(p, FAILED));
        const four = await p.evaluate((s) => ({ fields: document.querySelectorAll(`${s} input[data-cloud-field]`).length, secret: [...document.querySelectorAll(`${s} [data-cloud-field-says]`)].filter((e) => e.innerText.endsWith('Not a secret.')).length, off: document.querySelector(`${s} [data-action="account-set-up-profile"]`)?.disabled }), FAILED);
        check(four.fields === 4 && four.secret === 4 && four.off === true, '15-four-names-are-asked-for-and-none-is-a-secret', JSON.stringify(four));
        await pictures('15a-profile-missing', FAILED);
        check(await setUpNames(FAILED, { ...SET_UP, startUrl: 'http://example.awsapps.com/start' }) && await reads(FAILED, /begins with https:/, 5_000) !== null, '15-an-address-without-https-is-said');
        await pictures('15b-address-not-https', FAILED);
        await setUpNames(FAILED, { startUrl: SET_UP.startUrl });
        writeFileSync(join(bin, 'aws-slow'), '');
        await click(`${FAILED} [data-action="account-set-up-profile"]`);
        check(await has(p, `${PENDING} [data-sign-in-setting-up]`, 5_000), '15-one-press-and-it-says-what-it-does', await text(p, PENDING));
        await pictures('15c-setting-up', `${PENDING}:has([data-sign-in-setting-up])`);
        rmSync(join(bin, 'aws-slow'));
        check(/BCDF-GHJK/.test(await reads(`${PENDING} [data-sign-in-page-code]`, /\w/, 60_000) ?? ''), '15-then-the-sign-in-goes-on-by-itself', await text(p, PENDING));
        const made = json(book) ?? {}, signInsMade = json(join(bin, 'aws-sign-ins.json'));
        check(JSON.stringify(made['example-set-up']) === JSON.stringify(profileOf('example-set-up')) && JSON.stringify(made['example-other']) === JSON.stringify(others['example-other']), '15-the-profile-is-there-and-the-other-one-is-as-it-was', JSON.stringify(made));
        check(JSON.stringify(signInsMade) === JSON.stringify({ 'genie-example-set-up': signInOf }), '15-its-sign-in-is-one-amazon-renews', JSON.stringify(signInsMade));
        await click(`${PENDING} [data-action="sign-in-cancel"]`);
        await gone(p, PENDING, 20_000);

        // The same names in the form, for a profile that is there and says something else.
        check(await form('bedrock', 'Fifth cloud', { profile: 'default', region: 'us-west-2' }) && await click(`${FORM} [data-aws-set-up-choice] label`) && await has(p, `${FORM} [data-aws-set-up]`), '16-the-form-asks-for-them-when-the-profile-is-not-there');
        check(await setUpNames(FORM, SET_UP) && await reads(FORM, /Choose another profile name/, 5_000) !== null, '16-a-name-that-cannot-be-set-up-is-said', await text(p, FORM));
        await pictures('16a-form-name-not-to-be-set-up', FORM);
        await type(field('profile'), 'example-other');
        await pictures('16b-form-with-the-four-names', FORM);
        await signIn();
        const taken = await reads(FAILED, /already has an AWS profile named example-other/);
        check(taken !== null && /Use it as it is/.test(taken) && !(await has(p, `${FAILED} [data-aws-set-up]`, 500)), '16-one-that-is-there-is-said-to-be', taken ?? await text(p, FAILED));
        await pictures('16c-profile-is-there', FAILED);
        await click(`${FAILED} [data-action="account-retry"]`);
        check(/BCDF-GHJK/.test(await reads(`${PENDING} [data-sign-in-page-code]`, /\w/, 30_000) ?? '') && JSON.stringify(json(book)) === JSON.stringify(made), '16-it-is-used-and-was-never-changed', JSON.stringify(json(book)));
        await click(`${PENDING} [data-action="sign-in-cancel"]`);
        await gone(p, PENDING, 20_000);
        for (const name of PROGRAMS) rmSync(join(bin, name));
    } else {
        await go('#genie://settings/providers');
        if (!(await has(p, `${ADD} [data-action="account-add"]`, 120_000))) throw new Error('the accounts never showed');
    }

    const NOTICE = '[data-alert-toast-action]';
    if (AZURE) {
        // 11. MICROSOFT'S PROGRAM IS NOT THERE.
        const INSTALL = `${FAILED} [data-action="account-install-program"]`, asked = () => form('foundry', 'New cloud', { resource: 'example-resource' });
        const az = () => running(['azure-cli-', 'login']);
        if (!WIN) {
            check(await asked() && await signIn(), '11-azure-asked-on-an-older-system');
            const said = await reads(FAILED, /needs glibc 2[.]34 or newer, and this machine has 2[.]31/, 60_000);
            check(said !== null && !(await has(p, INSTALL, 500)), '11-an-older-system-is-told-why', said ?? await text(p, FAILED));
            check(await until(() => p.evaluate((s) => document.querySelector(s)?.getAttribute('href') === 'https://learn.microsoft.com/cli/azure/install-azure-cli', `${FAILED} [data-action="account-get-program"]`), 5_000), '11-and-gets-microsofts-page');
            await pictures('11a-older-system', FAILED);
            check(await has(p, NOTICE), '11-control-a-notice-says-it-too', await text(p, '[data-alert-toasts]'));
            check(await dismiss() && await gone(p, NOTICE, 5_000), '11-dismiss-takes-its-notice-away', await text(p, '[data-alert-toasts]'));
            rmSync(join(bin, 'getconf'));
        }
        check(await asked() && await signIn(), '11-azure-asked');
        check(/It comes from Microsoft and is installed only for you[.] No administrator is needed[.]/.test(await reads(FAILED, /Install the Azure CLI/, 60_000) ?? ''), '11-the-install-is-offered-with-whose-it-is-and-that-no-administrator-is-needed', await text(p, FAILED));
        await pictures('11b-azure-missing', FAILED);
        network('cut');
        await click(INSTALL);
        check(await reads(FAILED, /could not be (asked|downloaded)/, 120_000), '11-no-network-is-said', await text(p, FAILED));
        check(await has(p, INSTALL), '11-it-can-be-pressed-again');
        await pictures('11c-azure-install-failed', FAILED);
        network('held');
        await click(INSTALL);
        check(await reads(FAILED, /Installing the Azure CLI/, 5_000), '11-the-press-shows-at-once', await text(p, FAILED));
        check(await gone(p, NOTICE, 5_000), '11-the-notice-that-it-is-missing-is-gone', await text(p, '[data-alert-toasts]'));
        await pictures('11d-azure-installing', FAILED);
        network('carries');
        const code = await reads(`${PENDING} [data-sign-in-page-code]`, /[A-Z0-9]{8,12}/, 12 * 60_000);
        check(code !== null, '11-really-installed-the-sign-in-goes-on-by-itself-and-microsoft-names-a-code', code === null ? await text(p, FAILED) ?? await text(p, PENDING) : 'a code stands there');
        check(az().length > 0, '11-control-microsofts-program-runs');
        await pictures('11e-azure-names-a-code', PENDING);
        await click(`${PENDING} [data-action="sign-in-cancel"]`);
        check(await until(async () => az().length === 0, 20_000), '11-cancel-ends-microsofts-program', az().join(' | '));

        await go('#genie://settings/toolchain');
        check(await reads('[data-tool-card="azure-cli"]', /Azure CLI.*[0-9]+[.][0-9]+[.][0-9]+/, 180_000), '14-the-toolchain-has-a-row-for-the-azure-cli', await text(p, '[data-tool-card="azure-cli"]'));
        await pictures('14-toolchain-azure-cli', '[data-tool-card="azure-cli"]');
    } else if (!RUN_OUT) {
        // C. THE PROGRAMS ARE NOT THERE.
        check(await form('bedrock', 'New cloud', { profile: 'example-new', region: 'us-west-2' }) && await signIn(), '12-aws-asked');
        const INSTALL = `${FAILED} [data-action="account-install-program"]`;
        check(/It comes from Amazon and is installed only for you\. No administrator is needed\./.test(await reads(FAILED, /Install the AWS CLI/, 60_000) ?? ''), '12-the-install-is-offered-with-whose-it-is', await text(p, FAILED));
        await pictures('12a-program-missing', FAILED);
        network('cut');
        await click(INSTALL);
        check(await reads(FAILED, /could not be (asked|downloaded)/, 120_000), '12-no-network-is-said-and-it-can-be-pressed-again', await text(p, FAILED));
        check(await has(p, INSTALL), '12-its-button-is-still-there');
        await pictures('12b-install-failed', FAILED);
        network('held');
        await click(INSTALL);
        check(await reads(FAILED, /Installing the AWS CLI/, 5_000), '12-the-press-shows-at-once', await text(p, FAILED));
        check(await gone(p, NOTICE, 5_000), '12-the-notice-that-it-is-missing-is-gone', await text(p, '[data-alert-toasts]'));
        await pictures('12c-installing', FAILED);
        network('carries');
        const profile = await reads(FAILED, /no AWS profile named example-new/, 8 * 60_000);
        check(profile !== null, '12-really-installed-the-sign-in-goes-on-by-itself-and-the-real-aws-has-no-such-profile', profile ?? await text(p, FAILED));
        await pictures('12d-profile-missing', FAILED);
        // Its notice, pressed on another page in the smallest window (Tynn #1452): the card is in view, with nothing scrolled by this script.
        await p.size(480, 900);
        await theme('light');
        await go('#genie://dashboard');
        check(await gone(p, FAILED, 5_000), '12-control-another-page-has-no-such-card');
        check(await clickWords(NOTICE, 'Show'), '12-its-notice-says-show', await text(p, '[data-alert-toasts]'));
        const inView = () => p.evaluate((s) => { const at = document.querySelector(s)?.getBoundingClientRect(); return at !== undefined && at.top >= 0 && at.top < window.innerHeight / 3; }, FAILED);
        check(await until(inView, 10_000), '12-show-brings-the-card-into-view');
        await sleep(1_500);
        check(await inView() && await gone(p, NOTICE, 2_000), '12-it-stays-there-and-the-notice-is-gone', await text(p, '[data-alert-toasts]'));
        await p.shot(join(OUT, `${WIN ? 'windows' : 'linux'}-12f-shown-by-its-notice-480-light.png`));
        await p.size(1440, 900);
        // Set up by the real one (Tynn #1462). The network is cut, so its sign-in then fails, and what was typed stands there to be put right.
        const config = join(home, '.aws', 'config');
        check(!existsSync(config), '12-control-this-machine-has-no-aws-profile-at-all');
        network('cut');
        await setUpNames(FAILED, SET_UP);
        await click(`${FAILED} [data-action="account-set-up-profile"]`);
        const after = await reads(FAILED, /did not sign New cloud in/, 6 * 60_000);
        const wrote = existsSync(config) ? readFileSync(config, 'utf8').replace(/\r/g, '') : '';
        const lined = (values) => Object.entries(values).map(([name, value]) => `${name} = ${value}`);
        check(wrote.split('\n').filter((l) => l.trim() !== '').join('\n') === ['[sso-session genie-example-new]', ...lined(signInOf), '[profile example-new]', ...lined(profileOf('example-new'))].join('\n'), '12-amazons-own-program-wrote-the-profile-and-its-sign-in-and-nothing-else', wrote);
        check(after !== null && await p.evaluate((s) => document.querySelector(s)?.value, `${FAILED} input[data-cloud-field="role"]`) === SET_UP.role, '12-a-sign-in-that-fails-then-gives-them-back', after ?? await text(p, CLAUDE));
        await pictures('12e-sign-in-failed-after-set-up', FAILED);
        network('carries');
        await dismiss();

        check(await form('vertex', 'New cloud', { project: 'example-project', region: 'us-east5' }) && await signIn(), '13-google-asked');
        await reads(FAILED, /Install the Google Cloud CLI/, 60_000);
        await click(INSTALL);
        const REAL = `${CLAUDE} [data-sign-in-pending]`;
        check(await has(p, `${REAL} [data-sign-in-code] input`, 10 * 60_000), '13-really-installed-googles-own-sign-in-asks-for-its-code', await text(p, REAL) ?? await text(p, FAILED));
        check(running(['application-default', 'login', 'gcloud']).length > 0, '13-control-googles-program-runs');
        await click(`${REAL} [data-action="sign-in-cancel"]`);
        check(await until(async () => running(['application-default', 'login', 'gcloud']).length === 0, 20_000), '13-cancel-ends-googles-program', running(['application-default', 'login', 'gcloud']).join(' | '));

        await go('#genie://settings/toolchain');
        for (const [tool, name] of [['aws-cli', 'AWS CLI'], ['gcloud', 'Google Cloud CLI']]) {
            check(await reads(`[data-tool-card="${tool}"]`, new RegExp(`${name}.*\\d+\\.\\d+\\.\\d+`), 180_000), `14-the-toolchain-has-a-row-for-the-${tool}`, await text(p, `[data-tool-card="${tool}"]`));
            await pictures(`14-toolchain-${tool}`, `[data-tool-card="${tool}"]`);
        }
    }
    // 15. THE LOCK stays beside its button, whatever the width.
    const LOCK = '[data-tool-card] [data-install-note]';
    if (await has(p, LOCK, 5_000)) {
        const alone = [];
        for (const width of [1440, 480]) {
            await p.size(width, 900);
            await sleep(500);
            alone.push(...await p.evaluate((s) => [...document.querySelectorAll(s)].filter((lock) => {
                const at = lock.getBoundingClientRect(), button = lock.previousElementSibling?.getBoundingClientRect(), middle = at.top + at.height / 2;
                return at.width > 0 && !(button && middle > button.top && middle < button.bottom && at.left >= button.right);
            }).map((lock) => lock.getAttribute('data-install-note')), LOCK).then((tools) => tools.map((tool) => `${tool} at ${width}`)));
        }
        await p.size(1440, 900);
        check(alone.length === 0, '15-the-lock-stays-beside-its-button', alone.join(', '));
        await pictures('15-an-install-with-a-lock', `[data-tool-card="${await p.evaluate((s) => document.querySelector(s).getAttribute('data-install-note'), LOCK)}"]`);
    } else check(WIN, '15-an-install-that-asks-for-the-password-is-there', 'none on this machine');
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    try { await p?.shot(join(OUT, '99-at-the-failure.png')); } catch { /* gone */ }
} finally {
    p?.close();
    check(await stop(), 'z-everything-started-is-ended');
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-3000));
    network('cut');
    proxy.close();
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### cloud-accounts=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
process.exit(failures.length === 0 ? 0 : 1);
