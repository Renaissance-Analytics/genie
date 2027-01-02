#!/usr/bin/env node
/**
 * A CLAUDE ACCOUNT WITH AN API KEY, IN THE REAL APP (Tynn #1452), on a test machine: pressed with the mouse, typed into, with the machine's
 * real keychain. Both keys are made up, and Claude Code is a stand-in (cloud-accounts-stub-claude.mjs), so nobody is asked and nobody is billed.
 *
 *   1 the form     2 a keychain that does not answer, said in the form, and the same press once it does     3 what a switch says first
 *   4 the agent goes on there     5 the test     6 the account menu     7 an agent that repeats its key     8 a refused key, on the agent, in
 *   its chat, on the Dashboard and in Settings     9 the same as somebody else with full control of this computer sees it (a second Genie), and
 *   as the owner sees it from another machine of theirs (a third)
 *   10 Replace key from the agent     11 a keychain that does not answer, on the account and at a start     12 a key that is gone
 *   13 Remove, which deletes the key; and no file and no command line of the run has a key in it
 *
 *   GENIE_TEST_MACHINE=1 node scripts/account-key-cdp.mjs <out-dir>
 *
 * The keychain is made silent on Linux only (2, 11): the Secret Service of the run's own session bus is ended, and that bus is told in the run's
 * own home that it cannot be started again. Windows has one Credential Manager for everybody, which always answers.
 * One picture of each state in each look. `### account-key <check>=PASS|FAIL`, then `### account-key=`.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { click as press, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { filesUnder } from './files-under.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { HOST_NAME, HOST_WORKSTATION, Page, twoGenies, until } from './two-genies-relay.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1') { console.error('refusing: this starts Electron and writes to the keychain; test machines only (GENIE_TEST_MACHINE=1)'); process.exit(2); }
const OUT = resolve(process.argv[2] ?? 'ci-out/account-key'), WIN = process.platform === 'win32';
const FIRST = 'made-up-key-for-a-test-0001', SECOND = 'made-up-key-for-a-test-0002', LABEL = 'Console work', SILENT = /locked or did not answer/;
const ATLAS = `agent_${'14520001'.repeat(4)}`, MAIN = 'account_legacy_claude', SESSION = '5b0c6a1e-84d2-4c3f-9e7a-0752aaaa0001';
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (words) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${words}`);
const check = (ok, name, detail = '') => { console.log(`### account-key ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' || detail === null ? '' : `  ${String(detail).replace(/\s+/g, ' ').slice(0, 420)}`}`); if (!ok) failures.push(name); return Boolean(ok); };
const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
mkdirSync(OUT, { recursive: true });

// ── THE STAND-IN CLAUDE CODE: of a key it writes down the last four characters only ──
const bin = mkdtempSync(join(tmpdir(), 'account-key-')), claude = join(bin, 'claude-stand-in.mjs'), calls = join(bin, 'claude-calls.jsonl');
copyFileSync(resolve('scripts/cloud-accounts-stub-claude.mjs'), claude); chmodSync(claude, 0o755);
process.env.GENIE2_CLAUDE_BINARY = claude;
for (const name of Object.keys(process.env)) if (/^(ANTHROPIC_|CLAUDE_|AWS_|GOOGLE_|CLOUDSDK_|AZURE_)/.test(name)) delete process.env[name];
const claudeSays = (how) => writeFileSync(join(bin, 'claude.json'), JSON.stringify(how));
claudeSays({});
const starts = () => { try { return readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const agentRuns = () => starts().filter((c) => c.args.includes('--print') && !c.test), keyOf = (run) => run?.pays.ANTHROPIC_API_KEY ?? null;
const tests = () => starts().filter((c) => c.test && keyOf(c) !== null).length;

function seed({ home, runtime }) {
    writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: MAIN }, accounts: [
        { id: MAIN, provider: 'claude', legacy: true, label: 'Main', labelEdited: true, home: join(home, '.claude'), identity: { name: null, email: 'main@example.invalid', plan: 'max' }, createdAt: new Date(Date.now() - 86_400_000).toISOString() },
        { id: 'account_legacy_codex', provider: 'codex', legacy: true, label: 'Account 1', labelEdited: false, home: join(home, '.codex'), identity: { name: null, email: null, plan: null }, createdAt: new Date(Date.now() - 86_400_000).toISOString() },
    ] }, null, 2));
    mkdirSync(join(home, '.claude', 'projects', '-workspace'), { recursive: true });
    writeFileSync(join(home, '.claude', 'projects', '-workspace', `${SESSION}.jsonl`), `${JSON.stringify({ type: 'summary', sessionId: SESSION })}\n`);
    if (WIN) return;
    // Read by the run's own session bus before the system's: once the keyring is ended, nothing starts another one.
    const services = join(home, '.local', 'share', 'dbus-1', 'services');
    mkdirSync(services, { recursive: true });
    writeFileSync(join(services, 'org.freedesktop.secrets.service'), '[D-BUS Service]\nName=org.freedesktop.secrets\nExec=/bin/false\n');
}

const g = await twoGenies({ out: OUT, say, grant: { cap: 'control', scope: ['host:all'] },
    // The owner, from another machine of theirs: Tynn says so of the account that is signed in on the host.
    second: { grant: { cap: 'control', scope: ['host:all'], src: 'owner', sub: 'user-host', name: 'Studio Person', src_ws: 'ws_sample_second' } },
    host: { agents: [{ id: ATLAS, name: 'atlas', provider: 'claude', model: 'opus' }], seed } });
const book = () => json(join(g.host.runtime, 'claude-cloud-accounts.json')) ?? { accounts: [], active: null };
const idOf = () => book().accounts.find((a) => a.label === LABEL)?.id ?? null;

// ── THE KEYCHAIN of the host's own session ──
const processes = () => spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 20_000 }).stdout.split('\n').map((l) => /^\s*(\d+) (.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: Number(m[1]), args: m[2] }));
const keyrings = () => processes().filter((q) => /gnome-keyring-daemon .*--control-directory=\/tmp\/genie-test-keyring-/.test(q.args));
let bus = null, control = null;
/** Read once, before the second Genie starts: whose session it is, and where its keyring lives. */
function findKeyring() {
    control = /--control-directory=(\S+)/.exec(keyrings().at(-1)?.args ?? '')?.[1] ?? null;
    for (const { pid } of processes().filter((q) => q.args.includes('--side') && q.args.includes(dirname(g.host.home)))) {
        // dbus-run-session itself has the bus it was started on, its child has its own: the last one is the app's.
        try { bus = /(?:^|\0)DBUS_SESSION_BUS_ADDRESS=([^\0]+)/.exec(readFileSync(`/proc/${pid}/environ`, 'utf8'))?.[1] ?? bus; } catch { /* gone */ }
    }
    return control !== null && bus !== null;
}
const inSession = () => ({ ...process.env, GENIE_HOME: g.host.genieHome, HOME: g.host.home, ...(bus === null ? {} : { DBUS_SESSION_BUS_ADDRESS: bus }) });
/** Asked from beside Genie: `there`, `missing` or `silent`; `gone` once it was told to delete it. Never the value. */
function keychain(id, forget = false) {
    const code = `const { AsyncEntry } = require('@napi-rs/keyring');
(async () => { const e = new AsyncEntry('Genie', 'account/key/' + process.argv[1], { linux: { store: 'secret-service' } });
if (process.argv[2] === 'forget') { await e.deletePassword(); console.log('gone'); } else { const v = await e.getPassword(); console.log(v == null ? 'missing' : 'there'); } })().catch(() => console.log('silent'));`;
    return spawnSync(process.execPath, ['-e', code, id, forget ? 'forget' : 'look'], { env: inSession(), encoding: 'utf8', timeout: 30_000, windowsHide: true }).stdout?.trim() || 'silent';
}
async function silence() {
    for (const { pid } of processes().filter((q) => q.args.includes(`--control-directory=${control}`))) process.kill(pid, 'SIGTERM');
    return Boolean(await until(() => keychain('nobody') === 'silent', 20_000));
}
async function answersAgain() {
    spawnSync('gnome-keyring-daemon', ['--unlock', '--components=secrets', `--control-directory=${control}`], { env: { ...inSession(), XDG_DATA_HOME: join(dirname(control), 'data') }, input: 'ci-keyring', timeout: 20_000, stdio: ['pipe', 'ignore', 'ignore'] });
    return Boolean(await until(() => keychain('nobody') === 'missing', 20_000));
}

// ── HANDS ──
let p = null;
async function click(selector, ms = 8_000, page = p) {
    for (let n = 0; n < 3; n += 1) {
        await page.evaluate(() => { for (const b of document.querySelectorAll('[data-notice-toast] button')) if (b.innerText.trim() === 'Dismiss') b.click(); });
        if (await press(page, selector, ms)) return true;
    }
    console.log(`NOT PRESSED: ${selector}`);
    return false;
}
/** One of several alike, by its words. */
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
const QUIET = '[data-system-icon="DoNotDisturb"]';
/** The window in one width and one theme, with the mouse away from every button. */
const inLook = async (page, width, look) => {
    await page.size(width, 900);
    await page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, look);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 896, button: 'none' });
    await sleep(500);
};
/** How a button of one sign is drawn: its own ground, the sign's colour, and the contrast between the two as the screen has them. */
const signOf = (page, selector) => page.evaluate((s) => {
    const el = [...document.querySelectorAll(s)].find((e) => e.getBoundingClientRect().width > 0);
    if (!el) return null;
    // Its sign, or its word where it has one.
    const sign = el.querySelector('svg') ?? [...el.querySelectorAll('*')].filter((e) => e.textContent.trim() !== '').at(-1) ?? el;
    const dot = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = (colour) => { dot.clearRect(0, 0, 1, 1); dot.fillStyle = colour; dot.fillRect(0, 0, 1, 1); return [...dot.getImageData(0, 0, 1, 1).data]; };
    const light = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const cs = getComputedStyle(el), r = el.getBoundingClientRect(), ground = rgba(cs.backgroundColor), ink = rgba(getComputedStyle(sign).color), [a, b] = [light(ground), light(ink)];
    return { ground: ground.join(), ink: ink.join(), filled: ground[3] === 255, contrast: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 10) / 10, opacity: cs.opacity, size: `${Math.round(r.width)}x${Math.round(r.height)}` };
}, selector);
const LOOKS = [1440, 480].flatMap((width) => ['light', 'dark'].map((look) => ({ width, look }))), WIDE = LOOKS.slice(0, 2);
/** The state in every look, one picture each: that it is drawn, that nothing runs out of its box (`fits`), and that it still stands after the picture. */
async function pictures(name, selector, { looks = LOOKS, fits = true, page = p } = {}) {
    const theme = (to) => page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
    let good = true;
    for (const { width, look } of looks) {
        await page.size(width, 900);
        await theme(look);
        await sleep(500);
        const seen = await page.evaluate((s) => {
            const box = [...document.querySelectorAll(s)].find((e) => e.getBoundingClientRect().width > 0);
            if (!box) return { drawn: false, wide: [] };
            box.scrollIntoView({ block: 'center' });
            const right = Math.min(box.getBoundingClientRect().right, window.innerWidth);
            // The smallest window: nothing on the page is to be scrolled sideways.
            const sideways = [...document.querySelectorAll('body, body *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX) && e.contains(box)).map((e) => `SIDEWAYS ${e.scrollWidth} of ${e.clientWidth}: ${e.outerHTML.slice(0, 80)}`);
            return { drawn: true, wide: sideways.length > 0 ? sideways : [...box.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > right + 1).map((e) => e.outerHTML.slice(0, 80)) };
        }, selector);
        if (!seen.drawn) { good = false; console.log(`NOT DRAWN: ${name} at ${width} ${look}`); }
        if (fits && seen.wide.length > 0) { good = false; console.log(`TOO WIDE at ${width}: ${seen.wide.join(' ').slice(0, 300)}`); }
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 896, button: 'none' });
        await page.shot(join(OUT, `${WIN ? 'windows' : 'linux'}-${name}-${width}-${look}.png`));
        if (seen.drawn && !(await has(page, selector, 500))) { good = false; console.log(`NOT IN THE PICTURE any more: ${name} at ${width} ${look}`); }
    }
    await page.size(1440, 900);
    await theme('dark');
    await sleep(500);
    check(good, `${name}-pictures-in-every-look${fits ? '-and-nothing-runs-out-of-its-box' : ''}`);
}
const reads = (selector, words, ms = 30_000, page = p) => until(async () => { const said = await text(page, selector); return said !== null && words.test(said) ? said : null; }, ms);
const go = (to, page = p) => page.evaluate((hash) => { window.location.hash = hash; return true; }, to);
const SETTINGS = '#genie://settings/providers', AGENT = `#genie://agent/${ATLAS}?tab=stream`;
const CLAUDE = '[data-settings-accounts-provider="claude"]', ADD = `${CLAUDE} [data-settings-add-account]`, FORM = `${ADD} [data-add-account]`, KEY = `${FORM} input[data-account-key]`, ASKS = '[data-per-use-confirm]';
const METHOD = `${FORM} [data-add-account-method] [role="radio"]`;
const row = (id) => `[data-settings-account="${id}"]`, REPLACE = '[data-replace-key]';
const PAGE = '[data-surface="agent"]', CHAT = `[data-chat="pinned"][data-chat-subject="${ATLAS}"]`, BOX = `${CHAT} [data-chat-composer] [data-react-fancy-prompt-input]`, FROM_AGENT = '[data-action="replace-key"]', START = `${PAGE} [data-action="start"]`, RESTART = `${PAGE} [data-action="restart"]`, ON_DASHBOARD = `[data-agent="${ATLAS}"]:has([data-agent-name])`;
const tell = async (words) => { await click(`${BOX} textarea, ${BOX} [contenteditable="true"]`); await p.send('Input.insertText', { text: words }); return click(`${BOX} [data-react-fancy-prompt-input-send]`); };
const menu = async (id, item) => await click(`${row(id)} [data-row-menu]`) && await click(`[data-row-item="${item}"]`);
const runWith = (after, last4) => until(() => agentRuns().slice(after).find((c) => keyOf(c) === last4) ?? null, 60_000);

/** Where a key stands in a file under these folders, as text of one byte or two. */
function filesWith(folders, key) {
    const found = [], forms = [Buffer.from(key, 'utf8'), Buffer.from(key, 'utf16le')];
    for (const dir of folders) if (existsSync(dir)) for (const { path: at, file } of filesUnder(dir)) {
        if (file) { try { const bytes = readFileSync(at); if (forms.some((f) => bytes.includes(f))) found.push(at); } catch { /* held by the app, or gone */ } }
    }
    return found;
}

let ended = false;
async function over() {
    if (ended) return;
    ended = true;
    if (failures.length > 0) { console.log('--- the end of the host log'); for (const line of g.host.log().split('\n').slice(-40)) console.log(line.slice(0, 240)); }
    check(await g.end().catch((e) => { console.log(e.message); return false; }), 'z-everything-started-is-ended');
    if (control !== null) for (const { pid } of processes().filter((q) => q.args.includes(`--control-directory=${control}`))) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
    try { rmSync(bin, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* the runner cleans up */ }
    console.log(`### account-key=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, `the-16-min-cap`); void over(); }, 16 * 60_000).unref();

/** What the host tells this window about keys: a list of accounts asked for in the window's own call. */
const toldOfKeys = (page, far) => page.evaluate((there) => (there ? window.genieTestRemote.bridge : (window.genieTest ?? window.genie)).accounts().then((s) => ({ accounts: s.providers.flatMap((q) => q.accounts).length, keys: s.keys === true })), far);
/** A window of the host in another Genie, which the person at the host lets in when they are asked. */
async function windowIn(side, asked) {
    await side.page.evaluate((id, name) => window.genie.remoteWindows.open(`relay:${id}`, name), HOST_WORKSTATION, HOST_NAME);
    const target = await until(async () => (await side.targets()).find((t) => t.type === 'page' && decodeURIComponent(String(t.url)).includes(`remote=relay:${HOST_WORKSTATION}`)), 60_000);
    if (!target) throw new Error(`${side.name}: the window of the host never opened`);
    const page = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(page);
    await page.size(1440, 900);
    if (asked) {
        await uncover(g.host);
        await closeWhatsNew((e) => g.host.page.evaluate(e), { log: say });
        if (!(await g.allow())) throw new Error(`${side.name}: the host was never asked to let them in`);
    }
    await uncover(side, page);
    await closeWhatsNew((e) => page.evaluate(e), { log: say });
    return page;
}
const linkOf = (page) => until(() => page.evaluate(() => { const at = window.genieTestRemote?.state(); return at?.connected ? { isOwner: at.isOwner, workspaceId: at.workspaceId } : null; }), 60_000);

let remote = null;
try {
    p = await g.host.start();
    if (!WIN && !check(findKeyring() && keychain('nobody') === 'missing', '0-control-the-keychain-of-the-run-answers', `${control}`)) throw new Error('the keyring of the run was not found');
    await go(AGENT);
    await has(p, BOX, 60_000);
    await tell('Begin with the first item.');
    if (!(await until(async () => agentRuns().length > 0, 20_000))) await click('[data-action="start-agent"]');
    check(await until(async () => agentRuns().length > 0, 60_000) && keyOf(agentRuns()[0]) === null, '0-the-agent-runs-on-main-with-no-key');
    await reads(CHAT, /turn 1 done/, 60_000);

    // 1. THE FORM.
    await go(SETTINGS);
    if (!(await has(p, `${ADD} [data-action="account-add"]`, 60_000))) throw new Error('the accounts never showed');
    await click(`${ADD} [data-action="account-add"]`);
    check(await clickWords(METHOD, 'API key') && await has(p, KEY), '1-the-form-has-an-api-key', await text(p, FORM));
    await pictures('1a-form', FORM);
    await type(`${FORM} input[data-add-account-name]`, LABEL);
    await type(KEY, 'two words');
    check(await reads(FORM, /one word, with no space/, 5_000) && !(await text(p, FORM)).includes('two words'), '1-what-cannot-be-a-key-is-said-and-not-repeated', await text(p, FORM));
    await pictures('1b-form-not-a-key', FORM);
    await type(KEY, FIRST);
    await clickWords(METHOD, 'Subscription');
    await clickWords(METHOD, 'API key');
    check(await p.evaluate((s) => document.querySelector(s)?.value, KEY) === '', '1-another-choice-empties-the-field');
    await type(KEY, FIRST);
    check(await p.evaluate((s) => document.querySelector(s)?.type, KEY) === 'password', '1-the-key-is-not-shown');

    // 2. THE KEYCHAIN DOES NOT ANSWER, then it does.
    if (!WIN) {
        check(await silence(), '2-control-the-keychain-is-silent');
        await click(`${FORM} [data-action="account-add-key"]`);
        const said = await reads(`${FORM} [data-account-key-refused]`, SILENT, 60_000);
        check(said !== null && !said.includes(FIRST) && idOf() === null, '2-said-in-the-form-and-no-account-is-added', said ?? await text(p, FORM));
        await pictures('2-form-keychain-silent', FORM);
        check(await answersAgain(), '2-control-the-keychain-answers-again');
        check(await p.evaluate((s, k) => document.querySelector(s)?.value === k, KEY, FIRST), '2-what-was-typed-is-still-in-its-field');
    }
    await click(`${FORM} [data-action="account-add-key"]`);
    const id = await until(async () => idOf(), 60_000);
    if (!check(id !== null && await gone(p, FORM), '2-added-and-the-form-is-closed', await text(p, CLAUDE))) throw new Error('the account was never added');
    check(keychain(id) === 'there' && book().active === null, '2-its-key-is-in-the-keychain-and-nothing-was-switched');
    check(tests() === 0, '2-no-turn-was-paid-for');

    // 3. BEFORE THE SWITCH.
    await click(`${row(id)} [data-action="account-switch"]`);
    const question = await reads(ASKS, /Switch to Console work/);
    check(/Take Over does not open/.test(question ?? '') && /can read the key/.test(question ?? '') && book().active === null, '3-it-says-first-what-changes', question);
    await pictures('3-the-question', ASKS);

    // 4. THE AGENT GOES ON THERE, with its next work: it does nothing now, so the switch starts nothing (Tynn #1480).
    let before = agentRuns().length;
    await click(`${ASKS} [data-action="per-use-confirm"]`);
    check(await until(async () => book().active === id, 60_000), '4-the-account-is-in-use');
    await sleep(8_000);
    check(agentRuns().length === before, '4-an-agent-that-does-nothing-is-not-started-by-the-switch', JSON.stringify(agentRuns().slice(before).map(keyOf)));
    await go(AGENT);
    await has(p, BOX, 30_000);
    await tell('Go on with the second item.');
    const moved = await runWith(before, '0001');
    check(moved?.args.includes('--resume') === true && book().active === id, '4-the-agent-goes-on-with-that-key-on-its-own-chat', (moved?.args ?? []).join(' '));
    check(agentRuns().slice(before).every((run) => keyOf(run) === '0001'), '4-and-no-run-of-it-is-on-the-other-account', JSON.stringify(agentRuns().slice(before).map(keyOf)));
    check(await reads(CHAT, /done[^]*Go on with the second item[.][^]*done/, 60_000), '4-and-its-work-is-done-there', await text(p, CHAT));
    await go(SETTINGS);
    check(await has(p, `${row(id)}[data-active="true"] [data-account-key-badge]`) && !(await has(p, `${row(id)} [data-account-usage]`, 500)), '4-its-row-says-api-key-and-has-no-usage', await text(p, row(id)));
    await pictures('4-account-in-use', row(id));

    // 5. THE TEST.
    claudeSays({ delayMs: 25_000 });
    await click(`${row(id)} [data-action="account-test"]`);
    check(await reads(`${row(id)} [data-action="account-test"]`, /Testing/, 3_000), '5-the-press-shows-at-once');
    await pictures('5a-testing', row(id), { looks: WIDE });
    check(/It works/.test(await reads(`${row(id)} [data-account-test="works"]`, /\w/, 60_000) ?? '') && tests() === 1, '5-it-works-after-one-turn', `${await text(p, row(id))} (${tests()} turns)`);
    await pictures('5b-it-works', row(id));
    claudeSays({});

    // 6. THE MENU.
    const CHIP = '[data-title-bar] [data-account-chip="claude"]', POP = `[data-account-popover="claude"] [data-account="${id}"]`;
    await click(CHIP);
    check(await has(p, `${POP} [data-action="account-test"]`), '6-the-menu-has-it-too', await text(p, POP));
    await pictures('6-the-menu', POP, { looks: WIDE });
    await click(CHIP);

    // 7. AN AGENT THAT REPEATS ITS KEY, cut in two while it streams.
    claudeSays({ prints: true });
    await go(AGENT);
    await has(p, BOX, 30_000);
    await tell('Say what your environment has.');
    check(await reads(CHAT, /My key is \[API key\]\./, 60_000) && !(await p.evaluate((k) => document.documentElement.outerHTML.includes(k), FIRST)), '7-the-key-is-covered-in-the-chat', await text(p, CHAT));
    await pictures('7-key-covered', CHAT, { looks: WIDE, fits: false });

    // 8. ANTHROPIC REFUSES THE KEY.
    claudeSays({ refuses: '0001' });
    await tell('Go on with the next item.');
    check(await has(p, `${PAGE} ${FROM_AGENT}`, 60_000) && /API key refused/.test(await text(p, PAGE) ?? '') && !(await has(p, '[data-action="provider-login"]', 500)), '8-the-agent-says-so-and-offers-replace-key-and-no-sign-in', await text(p, PAGE));
    check(await reads(CHAT, /Anthropic refused the API key of Console work/, 20_000), '8-so-does-its-chat', await text(p, CHAT));
    await pictures('8a-agent-refused', PAGE, { fits: false });
    await go('#genie://dashboard');
    check(await reads(ON_DASHBOARD, /Key refused/), '8-and-the-dashboard', await text(p, ON_DASHBOARD));
    await pictures('8b-dashboard-refused', ON_DASHBOARD, { looks: WIDE, fits: false });
    await go(SETTINGS);
    check(await reads(`${row(id)} [data-account-key-problem="refused"]`, /Anthropic refused this key/) && !(await has(p, `${row(id)} [data-account-test]`, 500)), '8-and-the-account', await text(p, row(id)));
    await pictures('8c-account-refused', row(id));

    // 9. SOMEBODY ELSE, with full control of this computer: the reason, and nothing they may not do.
    await g.viewer.start();
    remote = await windowIn(g.viewer, true);
    const link = await linkOf(remote);
    check(link?.isOwner === false && link.workspaceId === null, '9-control-they-are-in-with-full-control-and-are-not-the-owner', JSON.stringify(link));
    const guest = await toldOfKeys(remote, true), here = await toldOfKeys(p, false);
    check(here.keys && here.accounts > 0, '9-the-owners-own-window-is-told-of-keys', JSON.stringify(here));
    check(!guest.keys && guest.accounts === here.accounts, '9-they-are-given-the-same-accounts-and-are-not-told-of-keys', JSON.stringify(guest));
    await go(SETTINGS, remote);
    check(await reads(`${row(id)} [data-account-key-problem="refused"]`, /Anthropic refused this key/, 60_000, remote) && !(await has(remote, `${row(id)} [data-action="account-ask-key"]`, 1_000)), '9-they-see-why-and-no-replace-key', await text(remote, row(id)));
    await pictures('9a-other-person-account', row(id), { page: remote });
    await click(`${row(id)} [data-row-menu]`, 8_000, remote);
    check(await has(remote, '[data-row-item="rename"]') && !(await has(remote, '[data-row-item="replace-key"]', 500)), '9-nor-in-its-menu');
    for (const kind of ['rawKeyDown', 'keyUp']) await remote.send('Input.dispatchKeyEvent', { type: kind, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await click(`${ADD} [data-action="account-add"]`, 8_000, remote);
    const offered = await until(() => remote.evaluate((s) => { const all = [...document.querySelectorAll(s)].map((e) => e.innerText.trim()); return all.length > 0 ? all : null; }, METHOD), 10_000);
    check(offered?.includes('Subscription') === true && !offered.includes('API key'), '9-the-form-offers-them-no-api-key', JSON.stringify(offered));
    await pictures('9b-other-person-form', FORM, { page: remote });
    await go(AGENT, remote);
    check(await reads(PAGE, /API key refused/, 60_000, remote) && !(await has(remote, FROM_AGENT, 1_000)) && !(await has(remote, '[data-action="provider-login"]', 500)), '9-the-agent-says-why-and-has-no-button-for-them', await text(remote, PAGE));
    await pictures('9c-other-person-agent', PAGE, { page: remote, fits: false });
    remote.close(); remote = null;

    // The OWNER, from another machine of theirs: what they have at the host itself.
    await g.second.start();
    remote = await windowIn(g.second, false);
    const own = await linkOf(remote);
    check(own?.isOwner === true, '9-control-the-owner-is-in-from-another-machine', JSON.stringify(own));
    const far = await toldOfKeys(remote, true);
    check(far.keys && far.accounts === here.accounts, '9-the-owners-window-from-there-is-told-of-keys', JSON.stringify(far));
    await go(SETTINGS, remote);
    check(await has(remote, `${row(id)} [data-action="account-ask-key"]`, 60_000), '9-and-has-replace-key', await text(remote, row(id)));
    await pictures('9d-owner-from-another-machine', row(id), { page: remote });
    await go(AGENT, remote);
    check(await has(remote, `${PAGE} ${FROM_AGENT}`, 60_000), '9-also-on-the-agent', await text(remote, PAGE));
    remote.close(); remote = null;
    await uncover(g.host);

    // 10. REPLACE KEY, from the agent.
    await go(AGENT);
    before = agentRuns().length;
    check(await click(`${PAGE} ${FROM_AGENT}`) && await has(p, `${row(id)} ${REPLACE}`), '10-one-press-opens-the-form-at-that-account', await text(p, row(id)));
    await pictures('10-replace-key', `${row(id)} ${REPLACE}`);
    claudeSays({ refuses: '0001' });
    await type(`${row(id)} ${REPLACE} input[data-account-key]`, SECOND);
    await click(`${row(id)} ${REPLACE} [data-action="account-replace-key"]`);
    check(await gone(p, `${row(id)} ${REPLACE}`, 30_000) && await gone(p, `${row(id)} [data-account-key-problem]`, 30_000), '10-replaced-and-the-account-says-nothing-more', await text(p, row(id)));
    check((await runWith(before, '0002'))?.args.includes('--resume') === true, '10-the-agent-comes-back-by-itself-on-the-new-key', JSON.stringify(agentRuns().slice(before).map(keyOf)));
    claudeSays({});

    // 11. THE KEYCHAIN DOES NOT ANSWER: no start, no other account.
    if (!WIN) {
        check(await silence(), '11-control-the-keychain-is-silent');
        await click(`${row(id)} [data-action="account-test"]`);
        check(await reads(`${row(id)} [data-account-key-problem="locked"]`, SILENT, 60_000) && tests() === 1, '11-the-account-says-so-and-no-turn-is-paid-for', await text(p, row(id)));
        await pictures('11a-account-keychain-silent', row(id));
        before = agentRuns().length;
        const last = agentRuns().at(-1)?.pid;
        try { process.kill(last, 'SIGKILL'); } catch (error) { console.log(`its run could not be ended: ${error.message}`); }
        await go(AGENT);
        await has(p, BOX, 30_000);
        // Its run ended by itself: the person starts it again.
        await click(START, 30_000);
        const why = await until(async () => [await text(p, CHAT), await text(p, PAGE)].find((said) => /cannot read the key of Console work/.test(said ?? '')) ?? null, 60_000);
        check(why !== null && agentRuns().length === before && book().active === id, '11-the-agent-does-not-start-says-why-and-stays-on-its-account', why ?? `CHAT ${await text(p, CHAT)} PAGE ${await text(p, PAGE)}`);
        await pictures('11b-agent-does-not-start', PAGE, { fits: false });
        // Two buttons that are meant to stand out (Tynn #1720): Restart, with its word (Tynn #1664), of an agent that is Broken, and Do not disturb while it is on.
        await click(QUIET);
        check(await has(p, `${QUIET}[data-dnd="on"]`, 15_000), '11c-control-do-not-disturb-is-on');
        for (const { width, look } of WIDE) {
            await inLook(p, width, look);
            for (const [name, selector, least, size] of [['restart-of-a-broken-agent', RESTART, 4.5, /^[4-9][0-9]x20$/], ['do-not-disturb-that-is-on', QUIET, 3, /^24x24$/]]) {
                const drawn = await signOf(p, selector);
                check(drawn !== null && drawn.opacity === '1' && drawn.filled && drawn.contrast >= least && size.test(drawn.size), `11c-${name}-is-filled-and-its-sign-is-read-${look}`, JSON.stringify(drawn));
            }
            // The bar has the state alone, not a part of its reason: that stands in the page's box.
            const said = await p.evaluate(() => ({ bar: document.querySelector('[data-row-says] [data-pill] > span')?.textContent ?? null, box: document.querySelector('[data-stream-error]')?.textContent ?? '' }));
            check(/^Broken[^·]{0,12}$/.test(said.bar ?? '') && /cannot read the key of Console work.+then try again/.test(said.box), `11c-the-bar-says-the-state-alone-${look}`, JSON.stringify(said));
            await p.shot(join(OUT, `${WIN ? 'windows' : 'linux'}-11c-both-stand-out-${width}-${look}.png`));
        }
        await click(QUIET);
        check(await has(p, `${QUIET}[data-dnd="off"]`, 15_000), '11c-control-do-not-disturb-is-off-again');
        check(await answersAgain(), '11-control-the-keychain-answers-again');
        await go(SETTINGS);
        await click(`${row(id)} [data-action="account-key-again"]`);
        check(await gone(p, `${row(id)} [data-account-key-problem]`, 30_000), '11-check-again-reads-it', await text(p, row(id)));
        check(!/keychain/.test(await text(p, row(id))), '11-and-nothing-of-it-stays-on-the-row', await text(p, row(id)));
        await go(AGENT);
        await has(p, BOX, 30_000);
        // It is Broken now: what starts it again is Restart.
        if (!(await until(() => agentRuns().length > before, 5_000))) await click(RESTART);
        check(await runWith(before, '0002'), '11-and-the-agent-starts-again', await text(p, CHAT));
        await go(SETTINGS);
    }

    // 12. THE KEY IS GONE.
    check(keychain(id, true) === 'gone' && keychain(id) === 'missing', '12-control-its-key-was-deleted-beside-genie');
    await click(`${row(id)} [data-action="account-test"]`);
    check(await reads(`${row(id)} [data-account-key-problem="missing"]`, /no longer in the keychain/, 60_000), '12-the-account-says-so', await text(p, row(id)));
    await pictures('12-key-is-gone', row(id));
    await click(`${row(id)} [data-action="account-ask-key"]`);
    await type(`${row(id)} ${REPLACE} input[data-account-key]`, SECOND);
    await click(`${row(id)} ${REPLACE} [data-action="account-replace-key"]`);
    check(await gone(p, `${row(id)} [data-account-key-problem]`, 30_000) && keychain(id) === 'there', '12-another-one-is-put-in');

    // 13. REMOVE.
    await click(`${row(MAIN)} [data-action="account-switch"]`);
    await has(p, `${row(MAIN)}[data-active="true"]`, 60_000);
    await menu(id, 'sign-out');
    check(/key/i.test(await reads('[data-row-confirm]', /\w/) ?? ''), '13-it-asks-first-and-says-that-the-key-goes-too', await text(p, '[data-row-confirm]'));
    await pictures('13-remove', ':has(> [data-react-fancy-modal-body] [data-row-confirm])');
    check(keychain(id) === 'there', '13-control-its-key-is-there-until-the-yes');
    await click('[data-row-confirm-yes]');
    check(await gone(p, row(id), 60_000) && idOf() === null && keychain(id) === 'missing', '13-the-account-and-its-key-are-gone', `${keychain(id)} ${await text(p, row(id)) ?? ''}`);

    // NOWHERE ELSE. The control comes first: the same search finds a key that was put down for it.
    const side = dirname(g.host.home), folders = [side, dirname(g.viewer.home), dirname(g.second.home), bin, OUT], put = join(side, 'control.txt');
    writeFileSync(put, `x${FIRST}x`);
    const seen = filesWith(folders, FIRST);
    rmSync(put);
    check(seen.includes(put), '14-control-the-search-finds-a-key-in-a-file');
    const left = [FIRST, SECOND].flatMap((key) => filesWith(folders, key));
    check(left.length === 0, '14-no-file-of-the-run-has-a-key-in-it', left.join(', '));
    if (!WIN) check(!processes().some((q) => q.args.includes(FIRST) || q.args.includes(SECOND)), '14-and-no-command-line');
    check(!starts().some((c) => c.args.some((a) => a.includes(FIRST) || a.includes(SECOND))), '14-claude-code-never-got-one-as-an-argument');
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    for (const [page, name] of [[p, 'host'], [remote, 'window-of-the-host']]) { try { await page?.shot(join(OUT, `99-at-the-failure-${name}.png`)); } catch { /* gone */ } }
}
await over();
