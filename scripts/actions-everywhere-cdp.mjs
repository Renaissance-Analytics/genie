#!/usr/bin/env node
/**
 * Tynn #1285, part 2: work asked for in one place shows at every button that starts it, also in the window of another machine.
 * Two real Genies over the relay with a stand-in Claude Code, on a TEST MACHINE only.
 *   node scripts/actions-everywhere-cdp.mjs <out>
 * The other machine has two accounts, Main and Weekly. One state a picture:
 *   1 Switch to Weekly pressed on that machine, its own window     2 the same moment here, in the window that shows it
 *   3 it is Weekly in both     4 a switch that is refused says why where it was pressed     5 a choice that is saving
 *   6 a start that is repaired, in the chat and on the agent's page     7 how that ended
 *   8 that machine went over to Main while the line was away: this window, once the line is back
 * `### actions-everywhere <check>=PASS|FAIL`, then `### actions-everywhere=`.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/actions-everywhere');
const BIRCH = `agent_${'12850002'.repeat(4)}`, MAIN = `account_${'1'.repeat(32)}`, WEEKLY = `account_${'2'.repeat(32)}`;
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### actions-everywhere ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); };

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### actions-everywhere=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-15-min-cap'); void over(); }, 15 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

/** The stand-in: it says who is signed in, as slowly as it is told to, and a session does not know an option it is given. */
const STAND_IN = `#!/usr/bin/env node
import { appendFileSync, existsSync } from 'node:fs';
const args = process.argv.slice(2), at = (name) => new URL(name, import.meta.url);
appendFileSync(at('./asked.log'), args.join(' ') + '\\n');
if (args[0] === 'auth' && args[1] === 'status') { while (existsSync(at('./hold'))) await new Promise((r) => setTimeout(r, 100)); }
if (args[0] === 'auth' || args[0] === '--version' || args[0] === '-v') await import('./stub.mjs');
else { console.error("error: unknown option '--stand-in'"); process.exit(1); }
`;
const stubs = mkdtempSync(join(tmpdir(), 'stand-in-claude-'));
copyFileSync(resolve('scripts/limit-hold-stub-claude.mjs'), join(stubs, 'stub.mjs'));
writeFileSync(join(stubs, 'claude.mjs'), STAND_IN); chmodSync(join(stubs, 'claude.mjs'), 0o755);
let binary = join(stubs, 'claude.mjs');
if (WIN) {
    writeFileSync(join(stubs, 'node-path.txt'), process.execPath);
    writeFileSync(join(stubs, 'stub-claude-cli-1067.mjs'), "import './claude.mjs';\n");
    binary = join(stubs, 'claude.exe');
    const csc = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    const built = spawnSync(csc, ['/nologo', '/target:exe', '/platform:x64', `/out:${binary}`, resolve('scripts', 'stub-cli-exe-1067.cs')], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
    if (built.status !== 0) { console.error(`csc: ${(built.stdout ?? '').slice(-400)}`); process.exit(2); }
}
process.env.GENIE2_CLAUDE_BINARY = binary;
for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete process.env[key];
const hold = () => writeFileSync(join(stubs, 'hold'), ''), release = () => rmSync(join(stubs, 'hold'), { force: true });
const table = {}, dirs = {};
const status = () => writeFileSync(join(stubs, 'status.json'), JSON.stringify(table));

function seed({ home, genieHome, runtime }) {
    const at = new Date(Date.now() - 86_400_000).toISOString(), account = (id, label, email) => {
        const dir = dirs[id] = join(genieHome, 'accounts', 'claude', id); mkdirSync(dir, { recursive: true });
        table[dir] = { loggedIn: true, authMethod: 'claude.ai', email, subscriptionType: 'max', configDirectory: dir, used: 0.2 };
        return { id, provider: 'claude', legacy: false, label, labelEdited: true, home: join(home, '.claude'), identity: { name: null, email, plan: 'max' }, createdAt: at, configDir: dir, method: 'subscription' };
    };
    const legacy = (provider) => ({ id: `account_legacy_${provider}`, provider, legacy: true, label: 'Default', labelEdited: true, home: join(home, `.${provider}`), identity: { name: null, email: null, plan: null }, createdAt: at });
    writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: MAIN }, accounts: [legacy('claude'), legacy('codex'), account(MAIN, 'Main', 'main@example.invalid'), account(WEEKLY, 'Weekly', 'weekly@example.invalid')] }, null, 2));
    status();
}

const ROW = (id) => `[data-settings-account="${id}"]`, SWITCH = (id) => `${ROW(id)} [data-action="account-switch"]`;
/** One account's row: what its button says, and what stands under it. */
const rowOf = (p, id) => p.evaluate((row) => {
    const li = document.querySelector(row), b = li?.querySelector('[data-action="account-switch"]');
    return li ? { active: li.getAttribute('data-active') === 'true', busy: b?.getAttribute('aria-busy') === 'true', spinner: Boolean(b?.querySelector('.animate-spin')), disabled: b ? b.disabled : null, refused: li.querySelector('[data-account-refused] p')?.textContent ?? null } : null;
}, ROW(id));
const waitRow = (p, id, is, ms = 20_000) => until(async () => { const s = await rowOf(p, id); return s && is(s) ? s : null; }, ms, 150);
async function place(p, selector, ms = 20_000) {
    await closeWhatsNew((expression) => p.evaluate(expression));
    return until(() => p.evaluate(async (sel) => {
        document.querySelector(sel)?.scrollIntoView({ block: 'center' });
        const was = document.querySelector(sel)?.getBoundingClientRect();
        await new Promise((done) => setTimeout(done, 250));
        const e = document.querySelector(sel);
        if (!was || !e) return null;
        const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
        if (b.width === 0 || was.x !== b.x || was.y !== b.y) return null;
        const top = document.elementFromPoint(x, y);
        return top && (e.contains(top) || top.contains(e)) ? { x, y } : null;
    }, selector), ms);
}
async function press(p, selector) {
    const at = await place(p, selector);
    if (!at) throw new Error(`${selector} is not where it can be pressed`);
    // What moves between the look and the press leaves the press on something else: that is said here, not taken for a button that does nothing.
    await p.evaluate((sel) => {
        window.pressedOn = null;
        document.addEventListener('pointerdown', (e) => { const t = e.target; window.pressedOn = { it: Boolean(t.closest?.(sel)), on: `${t.tagName} ${(t.textContent ?? '').slice(0, 60)}` }; }, { capture: true, once: true });
    }, selector);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    const on = await p.evaluate(() => window.pressedOn);
    if (on?.it !== true) throw new Error(`the press meant for ${selector} landed on ${on?.on ?? 'nothing'}`);
}
const go = (p, route) => p.evaluate((r) => { window.location.hash = r; return true; }, `#${route}`);

try {
    // The whole machine is shared: a window with one workspace of it has no Settings (Tynn #690).
    const g = live = await twoGenies({ out: OUT, say, grant: { cap: 'control', scope: ['host:all'] }, host: { agents: [{ id: BIRCH, name: 'birch', provider: 'claude' }], seed } });
    await g.host.start(); await g.viewer.start();
    const here = await g.connect(), there = g.host.page;
    for (const p of [here, there]) { await closeWhatsNew((e) => p.evaluate(e)); await go(p, 'genie://settings/providers'); }
    // Where Switch stands, under its page's top, each time that changes while the list above it is checked and once it has come.
    // A window behind another one draws no frames on Windows, so each change of the page is looked at, not each frame.
    await there.evaluate((sel) => {
        window.stood = [];
        const look = window.lookAgain = () => {
            const button = document.querySelector(sel), page = document.querySelector('[data-settings-providers]'), checking = document.querySelector('[data-tool-scan="checking"]') !== null;
            if (button && page) {
                const at = { checking, top: Math.round((button.getBoundingClientRect().top - page.getBoundingClientRect().top) * 10) / 10 }, last = window.stood.at(-1);
                if (last?.checking !== at.checking || last.top !== at.top) window.stood.push({ ...at, rows: [...page.querySelectorAll('[data-settings-account]')].map((row) => `${Math.round(row.getBoundingClientRect().height)} ${row.textContent.slice(0, 200)}`) });
            }
        };
        new MutationObserver(look).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
        look();
    }, SWITCH(WEEKLY));
    for (const p of [here, there]) if (!await until(() => p.evaluate(() => document.querySelector('[data-settings-account]') !== null && document.querySelector('[data-tool-scan="checking"]') === null), 90_000)) throw new Error('what is installed was still being checked after 90 s');
    const stood = await there.evaluate(() => { window.lookAgain(); return window.stood; }), asked = stood.filter((s) => s.checking);
    check(asked.length > 0 && stood.some((s) => !s.checking), '0a-CONTROL-seen-while-it-was-checked-and-after', words(stood));
    check(asked.length > 0 && stood.every((s) => s.top === asked.at(-1).top), '0b-Switch-stands-still-when-the-list-comes', words(stood));
    // Opening the page asks for each account's usage, which cannot be read here: that comes when it comes, before the list or after it (Tynn #1591).
    const over = await until(() => there.evaluate(() => { const rows = [...document.querySelectorAll('[data-settings-account]')]; return rows.length > 1 && rows.every((row) => row.querySelector('[data-account-usage-failed]') && !row.querySelector('[data-account-usage-reading]')); }), 90_000);
    const all = await there.evaluate(() => { window.lookAgain(); return window.stood; });
    check(over && all.every((s) => s.top === asked.at(-1)?.top), '0c-and-when-it-is-said-that-no-usage-could-be-read', words(all));
    const rest = [await waitRow(there, WEEKLY, (s) => s.disabled === false, 90_000), await waitRow(here, WEEKLY, (s) => s.disabled === false, 90_000)];
    check(rest.every((s) => s !== null && !s.busy && !s.active), '0-CONTROL-at-rest-in-both', words(rest));

    // Each part stands by itself: one that cannot go on is red by its name, and the next is still done.
    const part = async (name, run) => {
        try { await run(); } catch (error) {
            check(false, `${name}-ran-to-its-end`, `${error.stack ?? error}`);
            for (const s of [g.host, g.viewer]) await s.page?.shot(join(OUT, `at-the-failure-${name}-${s.name}.png`)).catch(() => {});
        } finally { release(); g.relay.back(); g.relay.release(); }
    };

    // A SWITCH, while Claude Code there takes its time to say who is signed in.
    await part('a-switch', async () => {
        hold();
        await press(there, SWITCH(WEEKLY));
        const first = await waitRow(there, WEEKLY, (s) => s.busy, 5_000), second = await waitRow(here, WEEKLY, (s) => s.busy, 8_000);
        check(first?.spinner === true && first.disabled === true, '1-it-works-where-it-was-pressed', words(first ?? await rowOf(there, WEEKLY)));
        await there.shot(join(OUT, '1-switch-pressed-on-that-machine.png'));
        check(second?.spinner === true && second.disabled === true, '2-and-in-the-window-of-another-machine', words(second ?? await rowOf(here, WEEKLY)));
        await here.shot(join(OUT, '2-the-same-switch-seen-from-here.png'));
        release();
        const ended = [await waitRow(there, WEEKLY, (s) => s.active && !s.busy, 30_000), await waitRow(here, WEEKLY, (s) => s.active && !s.busy, 30_000)];
        check(ended.every(Boolean), '3-over-in-both-together', words(ended));
        const main = [await rowOf(there, MAIN), await rowOf(here, MAIN)];
        check(main.every((s) => s && !s.busy && s.disabled === false && !s.active), '3b-the-other-account-can-be-switched-to', words(main));
        await here.shot(join(OUT, '3-weekly-is-active.png'));
    });

    // A SWITCH THAT IS REFUSED: Claude Code cannot say who is signed in to Main.
    await part('a-refusal', async () => {
        table[dirs[MAIN]] = { broken: true }; status();
        // This window has its answer at once, and reads a moment later that the work is over: how long the reason stood beside a button
        // still at work is written down in the page, at each change of it.
        await here.evaluate((row) => {
            const seen = window.refusal = { why: null, free: null };
            new MutationObserver(() => {
                const li = document.querySelector(row), button = li?.querySelector('[data-action="account-switch"]');
                if (!li?.querySelector('[data-account-refused] p')) return;
                seen.why ??= performance.now();
                if (button && button.getAttribute('aria-busy') !== 'true') seen.free ??= performance.now();
            }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
        }, ROW(MAIN));
        await press(here, SWITCH(MAIN));
        const no = await waitRow(here, MAIN, (s) => s.refused !== null, 40_000), free = await waitRow(here, MAIN, (s) => s.refused !== null && !s.busy, 5_000);
        const seen = await here.evaluate(() => window.refusal), both = seen.why === null || seen.free === null ? null : Math.round(seen.free - seen.why);
        say(`the reason stood beside a button still at work for ${both ?? 'an unknown number of'} ms`);
        check(no !== null && /Main/.test(no.refused) && free?.refused === no.refused && both !== null && both <= 1_000, '4-refused-it-says-why-in-its-row', `${both} ms at work beside it  ${words(free ?? await rowOf(here, MAIN))}`);
        const other = await rowOf(there, MAIN);
        check(other !== null && other.refused === null && !other.busy, '4b-only-where-it-was-pressed', words(other));
        await here.shot(join(OUT, '4-refused-and-why.png'));
    });

    // A CHOICE, over a line whose answers are held back.
    await part('a-choice', async () => {
        const CHOICE = '[data-switch-offer-windows]';
        // What one window asks is done one after the other, and this page looks for what is installed when it opens. The choice likely waited for that; no run has shown it yet, so it is over here before the choice is made (#1369 is about that waiting).
        const looked = await until(() => here.evaluate(() => !document.body.textContent.includes('Checking what is installed')), 180_000, 500);
        check(looked === true, '5-CONTROL-this-window-has-nothing-else-under-way');
        const choice = () => here.evaluate((sel) => { const b = document.querySelector(sel); return { saving: b?.querySelector('[data-choice-saving]')?.textContent ?? null, late: Boolean(b?.querySelector('[data-choice-late]')) }; }, CHOICE);
        await here.evaluate((sel) => { const b = [...document.querySelectorAll(`${sel} button, ${sel} [role="radio"], ${sel} label`)].find((e) => e.textContent.trim() === 'Weekly'); b?.setAttribute('data-row-pick', ''); return Boolean(b); }, CHOICE);
        const pick = await place(here, '[data-row-pick]');
        check(pick !== null, '5-CONTROL-the-choice-is-there');
        g.relay.hold('answers');
        await press(here, '[data-row-pick]');
        const saving = await until(async () => { const c = await choice(); return c.saving ? c : null; }, 5_000, 100);
        check(saving?.saving === 'Saving…', '5b-it-is-saving', words(saving ?? await choice()));
        await here.shot(join(OUT, '5-a-choice-is-saving.png'));
        g.relay.release();
        check((await until(async () => (await choice()).saving === null, 20_000)) === true, '5c-until-the-host-shows-it', words(await choice()));
    });

    // A START THAT IS REPAIRED: in the chat and on the agent's page at once.
    await part('a-start', async () => {
        await go(here, `genie://agent/${BIRCH}?tab=stream`);
        await here.evaluate((id) => { void window.genieTestRemote.bridge.agents.restart(id, 'graceful').catch(() => {}); return true; }, BIRCH);
        const FIX = '[data-action="start-fix"]';
        const fixes = () => here.evaluate((sel) => [...document.querySelectorAll(sel)].map((b) => ({ text: b.textContent.trim(), busy: b.getAttribute('aria-busy') === 'true', disabled: b.disabled })), FIX);
        const cards = await until(async () => { const f = await fixes(); return f.length === 2 ? f : null; }, 60_000);
        check(cards !== null && cards.every((b) => b.text === 'Update Claude Code' && !b.busy), '6-CONTROL-the-fix-stands-in-two-places', words(cards ?? await fixes()));
        if (cards) {
            g.relay.hold('answers');
            await press(here, FIX);
            const both = await until(async () => { const f = await fixes(); return f.length === 2 && f.every((b) => b.busy) ? f : null; }, 5_000, 100);
            check(both !== null && both.every((b) => b.disabled && b.text === 'Updating…'), '6b-one-press-and-both-are-at-work', words(both ?? await fixes()));
            await here.shot(join(OUT, '6-both-are-at-work.png'));
            g.relay.release();
            const done = await until(async () => { const f = await fixes(); return f.every((b) => !b.busy) ? f : null; }, 180_000, 500);
            check(done !== null, '7-and-over-together', words(done ?? await fixes()));
            await here.shot(join(OUT, '7-how-it-ended.png'));
        }
    });

    // THE LINE IS AWAY while that machine goes over to the other account: the same window shows it as its line comes back.
    await part('a-lost-line', async () => {
        table[dirs[MAIN]] = { ...table[dirs[WEEKLY]], email: 'main@example.invalid', configDirectory: dirs[MAIN] }; status();
        for (const p of [here, there]) await go(p, 'genie://settings/providers');
        const before = await waitRow(there, WEEKLY, (s) => s.active && !s.busy, 30_000), same = await waitRow(here, WEEKLY, (s) => s.active && !s.busy, 30_000);
        check(before !== null && same !== null, '8-CONTROL-both-show-the-same-account', words([before, same]));
        g.relay.away();
        await press(there, SWITCH(MAIN));
        const switched = await waitRow(there, MAIN, (s) => s.active && !s.busy, 40_000), meanwhile = await rowOf(here, MAIN);
        check(switched !== null && meanwhile?.active !== true, '8a-switched-there-and-not-seen-here-while-the-line-is-away', words([switched, meanwhile]));
        g.relay.back();
        // A guest is asked for again each time a line comes: the person there lets them in.
        await g.allow();
        const after = await waitRow(here, MAIN, (s) => s.active && !s.busy, 120_000);
        check(after !== null, '8b-the-line-is-back-and-this-window-shows-it', words(after ?? await rowOf(here, MAIN)));
        await here.shot(join(OUT, '8-after-the-line-came-back.png'));
    });
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `at-the-failure-${s.name}.png`)).catch(() => {});
}
release();
await over();
