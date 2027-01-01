#!/usr/bin/env node
/**
 * Tynn #1285, part 2b: what the feature pages ask of a machine shows at its button in every window that looks at it.
 * Two real Genies over the relay, on a TEST MACHINE only. Codex on that machine is a stand-in that takes its time to answer.
 *   node scripts/feature-actions-cdp.mjs <out>
 * One state a picture:
 *   1 Check now pressed on that machine: its card and the list above both work     2 the same moment, seen from here
 *   3 over in both, with the version it found     4 a setting that is saving     5 the setting saved
 * `### feature-actions <check>=PASS|FAIL`, then `### feature-actions=`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { click, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { program } from './stand-in-program.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/feature-actions');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### feature-actions ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### feature-actions=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-14-min-cap'); void over(); }, 14 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

// Codex there is first a link that leads to itself, which no computer opens; later a program that answers when it is let.
const bin = mkdtempSync(join(tmpdir(), 'stand-in-codex-')), held = join(bin, 'held'), barred = join(bin, WIN ? 'codex.cmd' : 'codex');
symlinkSync(barred, barred, 'junction');
// A test machine may have a Codex of its own further along PATH, which would answer in its place: that folder is taken by its other programs only.
const codexIn = (dir) => ['codex', 'codex.cmd', 'codex.exe', 'codex.ps1'].some((name) => existsSync(join(dir, name)));
const withoutCodex = (dir) => {
    if (dir === '' || !codexIn(dir)) return [dir];
    if (WIN) return [];
    const others = mkdtempSync(join(tmpdir(), 'without-codex-'));
    for (const name of readdirSync(dir)) if (name !== 'codex') symlinkSync(join(dir, name), join(others, name));
    return [others];
};
process.env.PATH = [bin, ...(process.env.PATH ?? process.env.Path ?? '').split(delimiter).flatMap(withoutCodex)].join(delimiter);
/** What a look for that Codex answers and how long it takes, as Genie looks for it and as this computer does: said when Genie reads it as not installed. */
const lookedFor = (when) => {
    const timed = (what, look) => { const from = performance.now(); let answer; try { answer = look(); } catch (error) { answer = `${error.code ?? 'no code'}: ${error.message}`; } say(`the look for Codex, ${when}: ${what} -> ${JSON.stringify(answer)} in ${Math.round(performance.now() - from)} ms`); };
    timed('PATH begins with', () => (process.env.PATH ?? '').split(delimiter).slice(0, 4));
    timed('its folder names', () => readdirSync(bin));
    timed('the link itself', () => ({ link: lstatSync(barred).isSymbolicLink() }));
    timed('what it leads to', () => ({ file: statSync(barred).isFile() }));
    timed('the other names', () => ['codex', 'codex.exe', 'codex.cmd', 'codex.ps1'].map((name) => [name, existsSync(join(bin, name))]));
    timed(WIN ? 'where codex' : 'which codex', () => { const r = spawnSync(WIN ? 'where.exe' : 'which', ['codex'], { encoding: 'utf8', timeout: 20_000, windowsHide: true }); return { code: r.status, out: `${r.stdout}${r.stderr}`.trim().slice(0, 400) }; });
};
/** What Genie itself holds of Codex, as its page is given it. */
const heldOf = (p) => p.evaluate(() => window.genieTest.features.snapshot().then((d) => { const all = []; const walk = (v, at, deep) => { if (v === null || typeof v !== 'object' || deep > 5) return; if (!Array.isArray(v) && [v.id, v.tool, v.provider, v.name].includes('codex')) { all.push([at, JSON.stringify(v).slice(0, 700)]); return; } for (const [k, x] of Object.entries(v)) walk(x, `${at}.${k}`, deep + 1); }; walk(d.toolchain, 'toolchain', 0); return all; })).catch((error) => String(error));
const release = () => rmSync(held, { force: true });

const CARD = '[data-tool-card="codex"] [data-action="toolchain-check-again"]', LIST = '[data-problem-action="codex"]';
/** The two places Codex can be checked from, and the page's own Stop. */
const seen = (p) => p.evaluate((card, list) => {
    const at = (sel) => { const b = document.querySelector(sel); return b ? { busy: b.getAttribute('aria-busy') === 'true', off: b.disabled } : null; };
    return { card: at(card), list: at(list), stop: at('[data-action="toolchain-check-stop"]'), says: document.querySelector('[data-tool-card="codex"]')?.innerText.replace(/\s+/g, ' ').slice(0, 140) ?? null };
}, CARD, LIST);
const waitSeen = (p, is, ms) => until(async () => { const s = await seen(p); return is(s) ? s : null; }, ms, 150);
const both = (s) => s.card !== null && s.list !== null && [s.card, s.list].every((b) => b.busy && b.off);
const neither = (s) => s.card !== null && s.list !== null && [s.card, s.list].every((b) => !b.busy && !b.off);
const go = async (p, route) => { await closeWhatsNew((e) => p.evaluate(e)); await p.evaluate((r) => { window.location.hash = r; return true; }, `#${route}`); };
const inView = (p, selector) => p.evaluate(async (sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 300)); return true; }, selector);

try {
    // A chosen Codex would go before the one on PATH.
    const g = live = await twoGenies({ out: OUT, say, grant: { cap: 'control', scope: ['host:all'] }, host: { codex: null }, viewer: { codex: null } });
    lookedFor('before Genie starts');
    await g.host.start(); await g.viewer.start();
    const here = await g.connect(), there = g.host.page;
    for (const p of [there, here]) await go(p, 'genie://settings/toolchain');
    // The pages look at this computer by themselves as they open, one tool at a time.
    const rest = [await waitSeen(there, neither, 180_000), await waitSeen(here, neither, 180_000)];
    if (!rest.every(Boolean)) { lookedFor('when the page says it is not at rest'); for (const [where, p] of [['there', there], ['here', here]]) say(`what Genie holds of Codex, ${where}: ${words(await heldOf(p))}`); }
    if (!check(rest.every(Boolean), '0-CONTROL-at-rest-in-both', words([await seen(there), await seen(here)]))) throw new Error('nothing to press');
    await sleep(20_000);

    // CHECK NOW, there; Codex answers when it is let.
    writeFileSync(held, '');
    unlinkSync(barred);
    program(bin, 'codex', `const { existsSync } = require('node:fs'); const at = ${words(held)}; (function wait() { if (existsSync(at)) setTimeout(wait, 100); else console.log('codex-cli 0.180.0'); })();`);
    await uncover(g.host);
    check(await click(there, CARD), '1a-check-now-pressed-there');
    const first = await waitSeen(there, both, 6_000);
    // Read while it looks: a tool that does not answer is not waited for longer than a few seconds, and Stop goes with the look (Tynn #1769).
    const stop = (await waitSeen(there, (s) => s.stop !== null && !s.stop.off && !s.stop.busy, 3_000))?.stop ?? null;
    const second = await waitSeen(here, both, 8_000);
    check(first !== null, '1-both-places-work-where-it-was-pressed', words(first ?? await seen(there)));
    await inView(there, '[data-tool-card="codex"]');
    await there.shot(join(OUT, '1-check-now-on-that-machine.png'));
    check(second !== null, '2-and-both-in-the-window-of-another-machine', words(second ?? await seen(here)));
    await uncover(g.viewer, here);
    await inView(here, '[data-tool-card="codex"]');
    await here.shot(join(OUT, '2-the-same-check-seen-from-here.png'));
    check(stop !== null && !stop.off && !stop.busy, '2b-stop-can-be-pressed-meanwhile', words(stop));
    release();
    const done = (s) => /0\.180\.0/.test(s.says ?? '') && !s.card?.busy && !s.list?.busy;
    const ended = [await waitSeen(there, done, 90_000), await waitSeen(here, (s) => !s.card?.busy && !s.list?.busy, 30_000)];
    check(ended.every(Boolean), '3-over-in-both', words([await seen(there), await seen(here)]));
    await uncover(g.host); await inView(there, '[data-tool-card="codex"]');
    await there.shot(join(OUT, '3-what-it-found.png'));

    // A SETTING, over a line whose answers are held back.
    await uncover(g.viewer, here);
    await go(here, 'genie://settings/general');
    const ROW = '[data-setting="start_minimized"]', SWITCH = `${ROW} [role="switch"]`;
    const setting = () => here.evaluate((row, sw) => ({ on: document.querySelector(sw)?.getAttribute('aria-checked') ?? null, off: document.querySelector(sw)?.disabled ?? null, saving: document.querySelector(`${row} [data-choice-saving]`)?.textContent ?? null }), ROW, SWITCH);
    const was = await until(async () => { const s = await setting(); return s.on === null ? null : s; }, 20_000);
    check(was !== null && was.saving === null, '4-CONTROL-the-switch-is-there', words(was));
    g.relay.hold('answers');
    await click(here, SWITCH);
    const saving = await until(async () => { const s = await setting(); return s.saving ? s : null; }, 5_000, 100);
    check(saving?.saving === 'Saving…' && saving.on === was?.on && saving.off === true, '4b-it-is-saving-and-shows-what-the-machine-has', words(saving ?? await setting()));
    await here.shot(join(OUT, '4-a-setting-is-saving.png'));
    g.relay.release();
    const saved = await until(async () => { const s = await setting(); return s.saving === null && s.on !== was?.on ? s : null; }, 30_000);
    check(saved !== null, '5-saved-and-only-then-changed', words(saved ?? await setting()));
    // The machine's own console may have come over it meanwhile, and a covered window gives no picture.
    await uncover(g.viewer, here);
    await here.shot(join(OUT, '5-the-setting-is-saved.png'));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `at-the-failure-${s.name}.png`)).catch(() => {});
}
release();
await over();
