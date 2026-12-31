#!/usr/bin/env node
/**
 * Tynn #1646: the AgentInbox can be read and answered in a narrow window. A real Genie in its own window, on a TEST MACHINE only, with as
 * much mail as a workspace gathers: many threads, long names, long file names.
 *   node scripts/inbox-narrow-cdp.mjs <out>
 * Pictures at 480, 760, 1000 and 1440:
 *   1 the list     2 a thread open, an answer half written     3 a thread between two agents
 * Checked: one of the two or both by the room there is, every button whole and to be pressed, the way back at the same place in the list,
 * what was typed kept over the way back and over other widths, and a thread answered and deleted at 480.
 * `### inbox-narrow <check>=PASS|FAIL`, then `### inbox-narrow=`.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/inbox-narrow');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### inbox-narrow ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 600)}`}`); if (!ok) failures.push(name); return ok; };

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) { console.log(`--- ${g.host.name}'s host log`); for (const l of g.host.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### inbox-narrow=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-15-min-cap'); void over(); }, 15 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

const SIZES = [[480, 800], [760, 800], [1000, 800], [1440, 900]];
const NAMES = ['atlas', 'wren', 'release-notes-and-translations', 'storefront-checkout-and-payments', 'juno', 'pixel', 'accessibility-of-the-storefront', 'orbit', 'maple', 'documentation-and-screenshots', 'cedar', 'image-import-from-the-old-shop', 'birch', 'comet', 'nightly-backup-and-restore', 'willow'];
const id = (n) => `agent_${(n + 16).toString(16).repeat(16)}`, key = (a, b) => [a, b].sort().join('|'), mine = (n) => key(id(n), 'human');
const LONG = `${'a-report-with-a-rather-long-name-'.repeat(2)}of-this-week.txt`;
function seedMail(runtime) {
    const inbox = join(runtime, 'inbox'), blobs = join(inbox, 'attachments'), messages = [];
    mkdirSync(blobs, { recursive: true });
    const file = (name, body) => { const sha256 = createHash('sha256').update(body).digest('hex'); writeFileSync(join(blobs, sha256), body); return { id: `att_${name.length}_${messages.length}`, name, size: body.length, sha256 }; };
    const put = (from, to, said, attachments = [], read = false) => { const sentAt = new Date(Date.now() - (90 - messages.length) * 420_000).toISOString(); messages.push({ seq: messages.length + 1, id: `msg_1646_${messages.length + 1}`, from, to, text: said, attachments, sentAt, readAt: read ? sentAt : null }); };
    NAMES.forEach((name, n) => {
        put('human', id(n), `Please look at ${name} once more before the release.`, [], n % 3 !== 0);
        put(id(n), 'human', `Done for ${name}. Two things are open: the texts of the last page, and the pictures that are still in the old size.`, n % 4 === 0 ? [file('report.txt', `Report ${n}`), file(LONG, `Long ${n}`)] : [], n % 2 === 0);
    });
    for (let n = 1; n < 9; n += 1) put(id(n), id(n + 1), `The files of ${NAMES[n]} are ready to be taken over.`, [], n % 2 === 0);
    for (let k = 1; k <= 9; k += 1) put(id(12), 'human', `Step ${k} of 9 is done.\n\n- the list was read\n- ${k * 40} entries were checked, and none was changed`, [], true);
    writeFileSync(join(inbox, 'mail.json'), JSON.stringify({ messages, cursors: {} }));
}
const THREAD = 12, FAR = mine(THREAD), PAIR = key(id(2), id(3));

/** What of the flyout is on screen, what of it does not fit, and what cannot be pressed. */
const look = (p) => p.evaluate(() => {
    const seen = (e) => e !== null && e.getClientRects().length > 0 && e.getBoundingClientRect().width > 0;
    const flyout = document.querySelector('[data-inbox-flyout]'), list = document.querySelector('[data-inbox-threads]'), pane = document.querySelector('[data-inbox-thread-pane]');
    const box = flyout.getBoundingClientRect(), named = (e) => (e.getAttribute('data-action') ?? e.getAttribute('aria-label') ?? e.innerText ?? '').slice(0, 40), wrong = [];
    for (const e of flyout.querySelectorAll('button, input, textarea, a, select')) {
        if (!seen(e)) continue;
        const scroller = e.closest('[data-inbox-messages], [data-inbox-threads] ul'), b = e.getBoundingClientRect();
        if (b.left < box.left - 1 || b.right > box.right + 1) { wrong.push(`${named(e)}: out at the side`); continue; }
        if (scroller) continue;
        if (b.top < 0 || b.bottom > window.innerHeight) { wrong.push(`${named(e)}: out of view`); continue; }
        const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        if (!(top && (e.contains(top) || top.contains(e)))) wrong.push(`${named(e)}: covered at ${Math.round(b.left + b.width / 2)},${Math.round(b.top + b.height / 2)} by ${top ? `${top.outerHTML.slice(0, 160)} in ${top.parentElement?.outerHTML.slice(0, 160)}` : 'nothing'}`);
    }
    for (const e of [flyout, list, pane, ...flyout.querySelectorAll('[data-inbox-messages], [data-inbox-threads] ul, [data-inbox-message]')]) if (seen(e) && e.scrollWidth > e.clientWidth + 1) wrong.push(`${Object.keys(e.dataset)[0]}: ${e.scrollWidth} in ${e.clientWidth}`);
    // Of a thread between two agents both names and the arrow are there: a name is whole, or has room for some of it.
    for (const e of flyout.querySelectorAll('[data-thread-name]')) if (seen(e) && e.title.includes(' ⇄ ')) {
        const box = e.getBoundingClientRect(), parts = [...e.children].map((x) => ({ x, b: x.getBoundingClientRect() }));
        if (parts.length !== 3 || parts.some(({ x, b }, i) => b.right > box.right + 1 || b.width < (i === 1 ? 10 : Math.min(60, x.scrollWidth - 1)))) wrong.push(`${e.title}: ${parts.length === 3 ? parts.map(({ b }) => Math.round(b.width)).join(', ') : 'one text'} in ${Math.round(box.width)}`);
    }
    if (document.documentElement.scrollWidth > window.innerWidth) wrong.push('the page scrolls sideways');
    const wide = (e) => (seen(e) ? Math.round(e.getBoundingClientRect().width) : 0);
    return { flyout: Math.round(box.width), list: wide(list), thread: wide(pane), message: wide(document.querySelector('[data-inbox-message]')), wrong };
});

try {
    const g = live = await twoGenies({ out: OUT, say, host: { port: 9503, agents: NAMES.map((name, n) => ({ id: id(n), name })), seed: ({ runtime }) => seedMail(runtime) } });
    await g.host.start();
    const p = g.host.page;
    await uncover(g.host, p);
    await closeWhatsNew((e) => p.evaluate(e));
    const BACK = '[data-inbox-back]', BOX = '[data-inbox-composer] textarea', SEND = '[data-action="inbox-send"]', DELETE = '[data-action="inbox-delete-thread"]', SURE = '[data-action="inbox-confirm-delete"]', LIST = '[data-inbox-threads] ul';
    const row = (k) => `[data-inbox-thread="${k}"]`;
    const go = (inbox) => p.evaluate((h) => { window.location.hash = h; return true; }, `#genie://dashboard?inbox=${encodeURIComponent(inbox)}`);
    const size = async ([w, h]) => { await p.size(w, h); await sleep(500); };
    const value = () => p.evaluate((s) => document.querySelector(s)?.value ?? null, BOX);
    const at = () => p.evaluate((s) => Math.round(document.querySelector(s)?.scrollTop ?? -1), LIST);
    const focused = () => p.evaluate(() => { const e = document.activeElement; return e?.hasAttribute('data-inbox-back') ? 'back' : e?.getAttribute('data-inbox-thread') ?? e?.tagName ?? null; });
    const enter = async () => { for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: String.fromCharCode(13) } : {}) }); return true; };

    await go('');
    if (!check(await has(p, row(FAR), 60_000) && await p.evaluate(() => document.querySelectorAll('[data-inbox-thread]').length) === NAMES.length + 8, '0-CONTROL-all-threads-are-there')) throw new Error('no threads');

    // The chat's edge to drag reaches into the page: it takes no press of the open inbox, and is there again, on both its sides, once that is closed.
    const edge = () => p.evaluate(() => { const b = document.querySelector('[data-chat-resize]')?.getBoundingClientRect(); return b ? [b.left + 1, b.right - 1].map((x) => document.elementFromPoint(x, b.top + b.height / 2)?.hasAttribute('data-chat-resize') ?? false) : null; });
    const inOpen = [], inClosed = [];
    for (const s of SIZES.slice(2)) { await size(s); inOpen.push(await edge()); }
    await p.evaluate(() => { window.location.hash = '#genie://dashboard'; return true; });
    const shut = await gone(p, '[data-inbox-drawer]');
    for (const s of SIZES.slice(2)) { await size(s); inClosed.push(await edge()); }
    check(shut && words(inClosed) === words([[true, true], [true, true]]), '0b-CONTROL-the-edge-of-the-chat-can-be-dragged-with-the-inbox-closed', words(inClosed));
    check(words(inOpen) === words([[false, false], [false, false]]), '0c-the-edge-of-the-chat-takes-no-press-of-the-inbox', words(inOpen));
    // Settings stand beside the chat, not over it: the edge is there. A question over the whole window covers it.
    await p.evaluate(() => { window.location.hash = '#genie://settings'; return true; }); await size(SIZES[2]);
    const beside = await edge(); await p.shot(join(OUT, '4-settings-beside-the-chat.png'));
    await go(FAR); await size(SIZES[2]);
    const asked = await click(p, DELETE) && await has(p, SURE), under = await edge(); await p.shot(join(OUT, '5-a-question-over-the-inbox-and-the-chat.png'));
    check(asked && words([beside, under]) === words([[true, true], [false, false]]) && await click(p, '[data-action="inbox-cancel-delete"]') && await gone(p, SURE), '0d-the-edge-beside-Settings-and-under-a-question', words([asked, beside, under]));
    await go(''); await has(p, row(FAR), 60_000);

    // THE LIST, at every width.
    for (const s of SIZES) {
        await size(s);
        const now = await look(p);
        check(now.wrong.length === 0 && now.list >= 300 && (s[0] >= 1000 ? now.thread >= 400 : now.thread === 0), `1-the-list-at-${s[0]}`, words(now));
        await p.shot(join(OUT, `1-the-list-${s[0]}.png`));
    }

    // THE FILTERS: the edge or the filling of the chosen one, as painted, can be told from every other one's.
    const painted = await p.evaluate(async () => {
        const root = document.documentElement, was = [root.classList.contains('dark'), root.getAttribute('data-theme')], seen = {};
        const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
        const over = (colours) => { ctx.clearRect(0, 0, 1, 1); for (const c of colours) { ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); } return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
        const light = (c) => { const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const apart = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
        for (const dark of [false, true]) {
            root.classList.toggle('dark', dark); root.setAttribute('data-theme', dark ? 'dark' : 'light');
            await new Promise((done) => setTimeout(done, 400));
            const all = [...document.querySelectorAll('[data-inbox-filter]')].map((e) => {
                const under = []; for (let x = e; x; x = x.parentElement) under.unshift(getComputedStyle(x).backgroundColor);
                return { chosen: e.getAttribute('aria-pressed') === 'true', own: over(under), edge: over([...under, getComputedStyle(e).borderTopColor]) };
            });
            const [one] = all.filter((b) => b.chosen), others = all.filter((b) => !b.chosen);
            seen[dark ? 'dark' : 'light'] = [others.length, one ? Math.min(...others.map((o) => Math.max(apart(one.own, o.own), apart(one.edge, o.edge)))) : 0];
        }
        root.classList.toggle('dark', was[0]); if (was[1] === null) root.removeAttribute('data-theme'); else root.setAttribute('data-theme', was[1]);
        return seen;
    });
    check(['light', 'dark'].every((l) => painted[l][0] === 3 && painted[l][1] >= 1.5), '1b-the-chosen-filter-can-be-told-from-the-others', words(painted));

    // A THREAD, opened in the middle of the list in the narrowest window, and the way back.
    await size(SIZES[0]);
    await p.evaluate((s) => { const e = document.querySelector(s); e.scrollTop = 200; return true; }, LIST);
    const target = await p.evaluate((s) => { const list = document.querySelector(s).getBoundingClientRect(); return [...document.querySelectorAll('[data-inbox-thread]')].find((e) => e.getAttribute('data-inbox-thread').includes('human') && e.getBoundingClientRect().top > list.top + 60)?.getAttribute('data-inbox-thread') ?? null; }, LIST);
    const before = await at();
    check(before > 100 && await click(p, row(target)) && await has(p, BOX) && await click(p, BACK) && await gone(p, BACK), '2a-opened-and-back', words([target, before]));
    check(Math.abs(await at() - before) <= 1 && await focused() === target, '2b-the-list-is-where-it-was-and-the-keyboard-at-its-thread', words([before, await at(), await focused()]));
    check(await enter() && await has(p, BACK) && await until(async () => await focused() === 'back', 5_000, 100) && await enter() && await until(async () => await focused() === target, 5_000, 100), '2c-there-and-back-by-the-keyboard-alone', await focused());

    // READ AND ANSWERED, half written over other widths.
    check(await click(p, row(FAR)) && await click(p, BOX), '3a-CONTROL-a-long-thread-is-open');
    const HALF = 'Thank you. Before you go on with the next step, please';
    await p.send('Input.insertText', { text: HALF });
    for (const s of SIZES) {
        await size(s);
        const now = await look(p);
        check(now.wrong.length === 0 && await value() === HALF && now.message >= 340 && (s[0] >= 1000 ? now.list >= 300 : now.list === 0), `3-a-thread-at-${s[0]}`, words([now, await value()]));
        await p.shot(join(OUT, `2-a-thread-${s[0]}.png`));
    }
    await size(SIZES[0]);
    check(await click(p, BACK) && await click(p, row(PAIR)) && await has(p, '[data-inbox-readonly]'), '4a-CONTROL-a-thread-of-two-agents');
    for (const s of SIZES) {
        await size(s);
        const now = await look(p);
        // With room for both beside each other, the two stand on one line.
        const tops = await p.evaluate(() => [...document.querySelectorAll('[data-action="inbox-message-agent"]')].map((b) => Math.round(b.getBoundingClientRect().top)));
        check(now.wrong.length === 0 && tops.length === 2 && (now.thread < 540 || tops[0] === tops[1]), `4-a-thread-of-two-agents-at-${s[0]}`, words([now, tops]));
        await p.shot(join(OUT, `3-between-agents-${s[0]}.png`));
    }
    await size(SIZES[0]);
    check(await click(p, BACK) && await click(p, row(FAR)) && await until(async () => await value() === HALF, 5_000), '5-the-half-written-answer-is-there-again', words(await value()));
    // A click lands in the middle of the text; the rest belongs at its end.
    const toTheEnd = async () => { for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'End', code: 'End', windowsVirtualKeyCode: 35, modifiers: 2 }); return true; };
    check(await click(p, BOX) && await toTheEnd() && (await p.send('Input.insertText', { text: ' wait.' }), true) && await until(async () => await value() === `${HALF} wait.`, 5_000) && await click(p, SEND) && await until(() => p.evaluate((t) => [...document.querySelectorAll('[data-inbox-message]')].some((m) => m.innerText.includes(t)), `${HALF} wait.`), 20_000) && await value() === '', '5b-it-is-sent', words(await value()));
    check(await click(p, DELETE) && await click(p, SURE) && await gone(p, BACK, 20_000) && await gone(p, row(FAR), 20_000) && (await look(p)).list >= 300, '6-the-thread-is-deleted-and-the-list-shows', await text(p, '[data-inbox-confirm-delete]'));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) await live.host.page?.shot(join(OUT, 'at-the-failure.png')).catch(() => {});
}
await over();
