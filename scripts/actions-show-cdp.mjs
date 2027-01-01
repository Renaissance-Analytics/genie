#!/usr/bin/env node
/**
 * Tynn #1285: a button that asks the host shows it from the press to the answer. Two real Genies over the relay, on a TEST
 * MACHINE only.
 *   node scripts/actions-show-cdp.mjs <out>
 * The other machine's agent writes; its turn is stopped from here, with a real mouse press, over a line whose answers are held
 * back. Then the line breaks before the machine hears a second one. One state a picture:
 *   1 before the press     2 at work     3 no answer for 30 s     4 the turn has ended     5 the connection closed: why, once, at the
 *   button that was pressed     6 that button is gone: why, at the other one
 * Stop stands once on a page (Tynn #1664): the chat's where the chat is open, the bar's in a window too narrow for both.
 * `### actions-show <check>=PASS|FAIL`, then `### actions-show=`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/actions-show');
const ATLAS = `agent_${'12850001'.repeat(4)}`;
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### actions-show ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### actions-show=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-12-min-cap'); void over(); }, 12 * 60_000).unref();

/** The chat's Stop, the one with words. The Agent view's is an icon. */
const STOP = '[data-action="stop-turn"]:not([aria-label])', ICON = '[data-action="stop-turn"][aria-label]';
/** What the page shows of it, and what came first after the press. */
const SHOWN = (sel) => {
    const one = (b) => ({ text: b.innerText.trim(), works: b.getAttribute('aria-busy') === 'true', spinner: b.querySelector('.animate-spin') !== null, disabled: b.disabled });
    /** Its parts keep inside it, and its spinner is as wide as it is high. */
    const fits = (b) => { const o = b.getBoundingClientRect(); return [...b.querySelectorAll('*')].every((e) => { const r = e.getBoundingClientRect(), s = e.classList.contains('animate-spin'); return r.width === 0 || (r.left >= o.left - 2 && r.right <= o.right + 2 && r.top >= o.top - 2 && r.bottom <= o.bottom + 2 && (!s || (e.offsetWidth >= 10 && e.offsetWidth === e.offsetHeight))); }); };
    const drawn = (s) => [...document.querySelectorAll(s)].find((e) => e.getBoundingClientRect().width > 0 && e.checkVisibility({ visibilityProperty: true })) ?? null;
    const chat = drawn(sel), icon = drawn('[data-action="stop-turn"][aria-label]');
    // Fancy places a bubble unseen for a frame first: only what a person sees counts.
    const seen = (e) => e.getBoundingClientRect().width > 0 && e.checkVisibility({ visibilityProperty: true });
    const waits = [...document.querySelectorAll('[data-action-waits]')].filter(seen).map((e) => e.innerText.trim());
    const by = (b) => !!b?.getAttribute('aria-describedby') && document.getElementById(b.getAttribute('aria-describedby'))?.closest('[data-action-refused]') != null;
    return { saidBy: [...(by(chat) ? ['chat'] : []), ...(by(icon) ? ['bar'] : [])], chat: chat ? one(chat) : null, icon: icon ? { ...one(icon), fits: fits(icon), parts: icon.querySelectorAll('svg, .animate-spin').length } : null, waits, refused: [...document.querySelectorAll('[data-action-refused]')].filter(seen).map((e) => e.innerText.trim()), timed: window.__press1285 ?? null };
};
/** Times the next press: from the click to the first moment the button says it works. */
const TIME_IT = (sel) => {
    const seen = window.__press1285 = { pressed: null, shown: null, presses: 0 };
    document.addEventListener('click', (e) => { if (e.target.closest?.(sel)) { seen.presses += 1; seen.pressed ??= performance.now(); } }, true);
    new MutationObserver(() => { if (seen.pressed !== null && seen.shown === null && document.querySelector(sel)?.getAttribute('aria-busy') === 'true') seen.shown = performance.now(); }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-busy'] });
    return true;
};
async function place(p, selector, ms = 20_000) {
    await closeWhatsNew((expression) => p.evaluate(expression));
    return until(() => p.evaluate(async (sel) => {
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
async function press(p, at) {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
}
const shown = (p) => p.evaluate(SHOWN, STOP);
const wait = (p, is, ms) => until(async () => { const s = await shown(p); return is(s) ? s : null; }, ms, 200);
const words = (s) => JSON.stringify(s);
const letIn = (g) => g.host.page.evaluate(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (!b || b.disabled) return false; b.click(); return true; });
/** Whether the agent's turn runs, as its own machine says. */
const runs = (g) => g.host.page.evaluate((id) => (window.genieTest ?? window.genie).agentDetail(id).then((d) => d?.session?.inTurn === true || d?.session?.turnState === 'working'), ATLAS);
/** A window with no room for the page and the chat: the chat is a strip, and the bar has the turn's Stop. And back. */
const size = (width, height) => (p) => p.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }).then(() => sleep(700));
const narrow = size(600, 900), wide = size(1440, 900);
const goOn = async (g, text) => { await g.host.page.evaluate((id, t) => (window.genieTest ?? window.genie).prompt(id, t).then(() => true), ATLAS, text); return until(() => runs(g), 40_000); };

try {
    const g = live = await twoGenies({
        out: OUT, say,
        // The stand-in provider writes a line four times a second for as long as a turn runs (scripts/stub-codex.mjs).
        host: { agents: [{ id: ATLAS, name: 'atlas' }], seed: ({ temp }) => writeFileSync(join(temp, 'genie-stub-codex-ticker'), String(process.pid)) },
    });
    await g.host.start(); await g.viewer.start();
    const p = await g.connect();
    await closeWhatsNew((e) => p.evaluate(e));
    await until(() => p.evaluate(() => /atlas/.test(document.body.textContent)), 60_000);
    await p.evaluate((route) => { window.location.hash = route; return true; }, `#genie://agent/${ATLAS}?tab=stream`);
    await wide(p);
    check((await goOn(g, 'Go on with the import.')) === true, '0-CONTROL-a-turn-runs-there');

    // 1. BEFORE THE PRESS.
    const rest = await wait(p, (s) => s.chat !== null, 60_000);
    check(rest !== null && rest.icon === null && !rest.chat.works && !rest.chat.disabled && rest.chat.text === 'Stop this turn', '1-CONTROL-at-rest', words(rest ?? await shown(p)));
    await p.shot(join(OUT, '1-before-the-press.png'));

    // 2. PRESSED, OVER A LINE WHOSE ANSWERS DO NOT COME.
    await p.evaluate(TIME_IT, STOP);
    const at = await place(p, STOP);
    if (!at) throw new Error('the Stop is not where it can be pressed');
    g.relay.hold('answers');
    const quiet = g.relay.asked.frames;
    await press(p, at);
    const works = await wait(p, (s) => s.chat?.works === true, 5_000);
    const took = works?.timed ? Math.round(works.timed.shown - works.timed.pressed) : null;
    check(works !== null && works.chat.spinner && works.chat.disabled, '2-it-works-at-once', words(works ?? await shown(p)));
    check(took !== null && took <= 100, '2b-within-100-ms', `${took} ms`);
    await narrow(p);
    const small = await wait(p, (s) => s.icon !== null, 10_000) ?? await shown(p);
    check(small.chat === null && small.icon?.works === true, '2c-so-does-the-same-stop-in-the-bar-once-the-chat-is-folded-away', words(small));
    check(small.icon?.fits === true && small.icon.parts === 1, '2c2-the-small-one-shows-a-whole-spinner-in-its-own-box', words(small.icon));
    await p.shot(join(OUT, '2b-at-work-in-the-bar.png'));
    await wide(p);
    await wait(p, (s) => s.chat !== null && s.icon === null, 10_000);
    check((await until(async () => !(await runs(g)), 20_000)) === true, '2d-CONTROL-the-machine-heard-it-and-the-turn-ended-there', `${g.relay.asked.frames - quiet} asked`);
    await sleep(500);
    const before = g.relay.asked.frames;
    await press(p, at); await press(p, at);
    await sleep(1_500);
    const again = await shown(p);
    check(g.relay.asked.frames === before && again.chat?.works === true, '2e-pressed-twice-more-nothing-is-asked', `${g.relay.asked.frames - before} asked; ${words(again)}`);
    await p.shot(join(OUT, '2-at-work.png'));

    // 3. NO ANSWER FOR 30 S.
    const late = await wait(p, (s) => s.chat?.text === 'No answer yet' && s.waits.length > 0, 45_000) ?? await shown(p);
    check(late.chat?.text === 'No answer yet' && late.chat.disabled && !late.chat.spinner, '3-no-answer-is-said-and-it-stays-held', words(late));
    await p.shot(join(OUT, '3-no-answer-yet.png'));
    await narrow(p);
    const lateToo = await wait(p, (s) => s.icon !== null && s.waits.length > 0, 10_000) ?? await shown(p);
    check(lateToo.icon?.fits === true && lateToo.icon.text === '' && lateToo.icon.parts === 1 && lateToo.waits.length === 1 && lateToo.waits[0] === 'No answer yet', '3b-the-small-one-says-it-under-itself', words(lateToo));
    await p.shot(join(OUT, '3b-no-answer-yet-in-the-bar.png'));

    // 4. THE ANSWER COMES.
    g.relay.release();
    const ended = await wait(p, (s) => s.chat === null && s.icon === null && s.waits.length === 0, 30_000);
    check(ended !== null && ended.refused.length === 0 && ended.waits.length === 0, '4-it-goes-with-the-turn-it-stopped', words(ended ?? await shown(p)));
    await p.shot(join(OUT, '4-the-turn-has-ended.png'));

    // 5. THE LINE BREAKS BEFORE THE MACHINE HEARS THE NEXT ONE.
    check((await goOn(g, 'Go on with the next file.')) === true, '5-CONTROL-a-turn-runs-again');
    check((await wait(p, (s) => s.icon !== null && !s.icon.works && !s.icon.disabled && s.refused.length === 0, 30_000)) !== null, '5b-the-next-turn-has-a-stop-of-its-own', words(await shown(p)));
    const next = await place(p, ICON);
    if (!next) throw new Error('the second Stop is not where it can be pressed');
    g.relay.hold('both');
    await press(p, next);
    check((await wait(p, (s) => s.icon?.works === true, 5_000)) !== null, '5c-it-works', words(await shown(p)));
    g.relay.drop();
    const said = await until(async () => { if (await letIn(g)) say('  the person there let them in again'); const s = await shown(p); return s.icon !== null && s.refused.length > 0 ? s : null; }, 90_000, 500);
    check(said !== null && said.refused.every((t) => t.startsWith('The connection closed before an answer came.')), '5d-connected-again-it-says-why-at-the-button', words(said ?? await shown(p)));
    check(said !== null && said.refused.length === 1 && said.saidBy.join() === 'bar', '5d2-once-at-the-button-that-was-pressed', words(said));
    check(said !== null && !said.icon.disabled && !said.icon.works && await runs(g), '5e-the-turn-still-runs-and-can-be-stopped', words(said?.icon));
    await p.shot(join(OUT, '5-the-connection-closed.png'));
    await wide(p);
    const other = await wait(p, (s) => s.icon === null && s.chat !== null && s.refused.length > 0, 20_000);
    check(other !== null && other.refused.length === 1 && other.saidBy.join() === 'chat', '5f-that-one-is-gone-the-other-says-it', words(other ?? await shown(p)));
    await p.shot(join(OUT, '6-that-button-is-gone.png'));
    const last = await place(p, STOP);
    if (last) await press(p, last);
    check((await until(async () => !(await runs(g)), 20_000)) === true && (await wait(p, (s) => s.chat === null && s.refused.length === 0, 20_000)) !== null, '6-pressed-again-it-stops', words(await shown(p)));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) await live.viewer.page?.shot(join(OUT, 'at-the-failure.png')).catch(() => {});
}
await over();
