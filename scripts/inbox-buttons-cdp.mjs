#!/usr/bin/env node
/**
 * Tynn #1285, part 2d: the AgentInbox shows what it does. A real Genie in its own window, on a TEST MACHINE only; its genie-host is
 * held still for the moment a picture is taken, so that no answer has come yet.
 *   node scripts/inbox-buttons-cdp.mjs <out>
 * One state a picture:
 *   1 a file is fetched     2 a message is sent, and more is typed     3 a search hit is opened
 *   4 why a file was not saved     5 the same, after its thread was left     6 a thread is deleted
 * 5 also at 1024.
 * `### inbox-buttons <check>=PASS|FAIL`, then `### inbox-buttons=`.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, drawn, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { hold } from './hold-still.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/inbox-buttons');
const failures = [];
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### inbox-buttons ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };

let live = null, still = null;
const over = async () => {
    const g = live; live = null;
    letGo();
    if (g) {
        if (failures.length > 0) { console.log(`--- ${g.host.name}'s host log`); for (const l of g.host.log().split('\n').slice(-40)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### inbox-buttons=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-15-min-cap'); void over(); }, 15 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

function letGo() { const pid = still; still = null; if (pid !== null) try { hold(pid, false); } catch (error) { say(`the host was not let go: ${error.message}`); } }

const at = (p, sel) => p.evaluate((s) => { const b = document.querySelector(s); return b ? { busy: b.getAttribute('aria-busy') === 'true', off: b.matches(':disabled'), says: b.innerText.replace(/\s+/g, ' ').trim() } : null; }, sel);
const is = (p, sel, want, ms = 10_000) => until(async () => { const s = await at(p, sel); return want(s) ? s ?? true : null; }, ms, 100);
const works = (s) => s !== null && s.busy && s.off, free = (s) => s !== null && !s.off && !s.busy;
/** All of it in the window, and nothing in it cut off. */
const fits = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { fits: b.width > 0 && b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight && e.scrollWidth <= e.clientWidth + 1, says: e.innerText.replace(/\s+/g, ' ').trim() }; }, sel);
async function atBoth(p, name, look) {
    const seen = [];
    for (const [width, height] of [[1440, 900], [1024, 768]]) {
        await p.size(width, height); await new Promise((r) => setTimeout(r, 400));
        seen.push(await look()); await p.shot(join(OUT, `${name}-${width}.png`));
    }
    await p.size(1440, 900); await new Promise((r) => setTimeout(r, 400));
    return seen;
}

const ATLAS = `agent_${'a8'.repeat(16)}`, WREN = `agent_${'b9'.repeat(16)}`, key = (agent) => [agent, 'human'].sort().join('|');
const LONG = `${'a-report-with-a-rather-long-name-'.repeat(3)}of-this-week.txt`;
/** The mail as Genie keeps it: one file is there, the long one is not on the disk any more. */
function seedMail(runtime) {
    const inbox = join(runtime, 'inbox'), blobs = join(inbox, 'attachments'), messages = [];
    mkdirSync(blobs, { recursive: true });
    const file = (id, name, body, kept) => { const sha256 = createHash('sha256').update(body).digest('hex'); if (kept) writeFileSync(join(blobs, sha256), body); return { id, name, size: body.length, sha256 }; };
    const put = (from, words, attachments = []) => { const at = new Date(Date.now() - (20 - messages.length) * 600_000).toISOString(); messages.push({ seq: messages.length + 1, id: `msg_1285_${messages.length + 1}`, from, to: 'human', text: words, attachments, sentAt: at, readAt: null }); };
    for (let n = 1; n <= 6; n += 1) put(ATLAS, `Note ${n} on the import.`);
    put(ATLAS, 'The report of this week.', [file('att_1285_a', 'report.txt', 'All of it went in.', true), file('att_1285_b', LONG, 'Not kept.', false)]);
    put(WREN, 'The pages are ready to be read.');
    writeFileSync(join(inbox, 'mail.json'), JSON.stringify({ messages, cursors: {} }));
}
/** What the window hands over to be saved. Nothing is written on the test machine. */
const WATCH_SAVES = () => { window.savedFiles = []; const press = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function save() { if (this.download) window.savedFiles.push(this.download); else press.call(this); }; return true; };

try {
    const g = live = await twoGenies({ out: OUT, say, host: { agents: [{ id: ATLAS, name: 'atlas' }, { id: WREN, name: 'wren' }], seed: ({ runtime }) => seedMail(runtime) } });
    await g.host.start(); await g.viewer.start();
    const p = g.host.page, pid = JSON.parse(readFileSync(join(g.host.runtime, 'host.json'), 'utf8')).pid;
    await uncover(g.host, p);
    await closeWhatsNew((e) => p.evaluate(e));
    await p.evaluate(WATCH_SAVES);
    const REPORT = '[data-inbox-attachment="att_1285_a"]', MISSING = '[data-inbox-attachment="att_1285_b"]', WHY = '[data-action-refused="feature.act"]', TOAST = '[data-alert-toast]';
    const BOX = '[data-inbox-composer] textarea', SEND = '[data-action="inbox-send"]', SEARCH = '[data-inbox-thread-pane] input', HIT = '[data-inbox-search-hit="msg_1285_2"]';
    const DELETE = '[data-action="inbox-delete-thread"]', SURE = '[data-action="inbox-confirm-delete"]', LEAVE = '[data-action="inbox-cancel-delete"]', DIALOG = '[data-inbox-confirm-delete]';
    const thread = (agent) => `[data-inbox-thread="${key(agent)}"]`, note = (n) => `[data-inbox-message="msg_1285_${n}"]`;
    const value = (sel) => p.evaluate((s) => document.querySelector(s)?.value ?? null, sel);
    const write = async (sel, words) => { if (!(await click(p, sel))) return false; await p.send('Input.insertText', { text: words }); return Boolean(await until(async () => (await value(sel))?.includes(words), 5_000, 100)); };
    const enter = async () => { for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: String.fromCharCode(13) } : {}) }); return true; };
    /** Pressed while the host stands still: `seen` is there, and `then` looks closer. The host goes on after it, whatever happened. */
    const whileStill = async (name, press, seen, then = async () => {}) => {
        still = pid; hold(pid, true);
        try {
            const pressed = await press(), there = pressed && await seen();
            check(!!there, name, `pressed ${pressed}  ${words(there)}`);
            await then();
        } finally { letGo(); }
    };

    await p.evaluate((h) => { window.location.hash = h; return true; }, `#genie://dashboard?inbox=${encodeURIComponent(key(ATLAS))}`);
    if (!check(await has(p, note(7), 60_000) && await has(p, REPORT), '0-CONTROL-the-thread-is-there')) throw new Error('no thread');

    // A FILE.
    await whileStill('1-a-file-is-fetched', () => click(p, REPORT), () => is(p, REPORT, works), async () => {
        const other = await at(p, MISSING);
        check(free(other), '1b-the-other-one-can-be-asked-meanwhile', words(other));
        await p.shot(join(OUT, '1-a-file-is-fetched.png'));
    });
    check(await is(p, REPORT, free) !== null && (await p.evaluate(() => window.savedFiles)).join() === 'report.txt', '1c-it-is-saved-once', words(await p.evaluate(() => window.savedFiles)));

    // A MESSAGE, by the key, and typing on meanwhile.
    check(await write(BOX, 'Please go on.'), '2a-CONTROL-a-message-is-typed');
    await whileStill('2-a-message-is-sent', enter, () => is(p, SEND, works), async () => {
        await enter(); await p.send('Input.insertText', { text: ' And then stop.' });
        const s = await at(p, SEND);
        check(s?.says === 'Sending…' && await value(BOX) === 'Please go on. And then stop.', '2b-it-says-so-and-typing-goes-on', words([s, await value(BOX)]));
        await p.shot(join(OUT, '2-a-message-is-sent.png'));
    });
    check(await is(p, SEND, free, 20_000) !== null && await value(BOX) === 'And then stop.', '2c-what-was-typed-meanwhile-is-kept', words(await value(BOX)));
    const mine = await until(() => p.evaluate(() => { const all = [...document.querySelectorAll('[data-inbox-message]')].filter((m) => m.innerText.includes('Please go on.')); return all.length > 0 ? all.length : null; }), 20_000);
    check(mine === 1, '2d-it-was-sent-once', mine);

    // A SEARCH HIT.
    check(await write(SEARCH, 'import') && await has(p, HIT), '3a-CONTROL-the-search-finds-it');
    const places = () => p.evaluate(() => [...document.querySelectorAll('[data-inbox-search-hit]')].map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.height)]; }));
    const before = await places();
    await whileStill('3-a-hit-is-opened', () => click(p, HIT), () => is(p, HIT, works), async () => {
        check(await value(SEARCH) === 'import' && !(await has(p, note(2), 500)), '3b-the-search-stays-until-it-is-there', await value(SEARCH));
        const during = await places();
        check(before.length === 6 && words(during) === words(before), '3d-and-no-hit-moves-or-grows', words([before, during]));
        await p.shot(join(OUT, '3-a-hit-is-opened.png'));
    });
    check(await has(p, `${note(2)}[data-focus="true"]`) && await value(SEARCH) === '', '3c-it-is-shown-in-its-thread');

    // WHY A FILE WAS NOT SAVED: it is not on the disk any more.
    check(await click(p, MISSING) && await drawn(p, WHY), '4-why-not-is-said-at-its-button', await text(p, WHY));
    const why = await fits(p, WHY);
    check(why?.fits && why.says.includes('is not kept any more') && !/ENOENT|att_/.test(why.says), '4b-it-can-be-read', words(why));
    await p.shot(join(OUT, '4-a-file-was-not-saved.png'));
    check(await click(p, `${WHY} [data-action="refusal-dismiss"]`) && await gone(p, WHY), '4c-put-away');

    // THE SAME, after its thread was left.
    await whileStill('5a-asked-and-left', async () => await click(p, MISSING) && await click(p, thread(WREN)), () => gone(p, MISSING, 5_000));
    check(await has(p, TOAST, 20_000), '5b-it-is-said-in-the-window', await text(p, TOAST));
    await new Promise((r) => setTimeout(r, 10_000));
    // In a narrow window a card that waits for the person stands open and this is a line (Tynn #1435), until it is pressed.
    const LINE = '[data-toast-fold="line"]:has([data-alert-toast]) [data-toast-line]', lines = [];
    const no = await atBoth(p, '5-said-after-the-thread-was-left', async () => {
        if (await has(p, LINE, 1_000)) {
            const cut = await p.evaluate((s) => { const e = document.querySelector(s), t = e.querySelector('span.truncate') ?? e, b = t.getBoundingClientRect(), r = document.createRange(); r.setStart(t.firstChild, 0); r.setEnd(t.firstChild, 'Not saved:'.length); return { says: t.textContent, seen: r.getBoundingClientRect().right <= b.right }; }, LINE);
            await p.shot(join(OUT, '5-as-a-line-1024.png'));
            lines.push({ ...cut, opened: await click(p, LINE) && await gone(p, LINE) });
        }
        return fits(p, TOAST);
    });
    check(lines.length === 1 && lines[0].seen && lines[0].opened && lines[0].says.startsWith('Not saved: '), '5c-its-line-in-a-narrow-window-says-what-went-wrong-and-opens', words(lines));
    check(no.every((s) => s?.fits && s.says.includes('Not saved: ')), '5d-whole-and-still-there-after-10-seconds-at-both-widths', words(no));
    check(await click(p, '[data-alert-toast-dismiss]') && await gone(p, TOAST), '5e-gone-with-its-close-button');

    // A THREAD IS DELETED. What was typed in it before is there again.
    check(await click(p, thread(ATLAS)) && await has(p, BOX) && await until(async () => await value(BOX) === 'And then stop.', 5_000), '6a-CONTROL-its-own-words-are-there', words(await value(BOX)));
    check(await click(p, DELETE) && await has(p, DIALOG), '6b-CONTROL-it-asks-first');
    await whileStill('6-a-thread-is-deleted', () => click(p, SURE), () => is(p, SURE, works), async () => {
        const leave = await at(p, LEAVE);
        check(leave?.says === 'Close' && !leave.off, '6c-it-can-be-closed-meanwhile', words(leave));
        await p.shot(join(OUT, '6-a-thread-is-deleted.png'));
    });
    check(await gone(p, DIALOG, 20_000) && await gone(p, thread(ATLAS), 20_000) && await has(p, thread(WREN)), '6d-it-is-gone-and-the-list-shows');
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    letGo();
    if (live) await live.host.page?.shot(join(OUT, 'at-the-failure.png')).catch(() => {});
}
await over();
