#!/usr/bin/env node
/**
 * THE AGENTS' MAIL CANNOT BE OPENED (Tynn #1257), in a real Genie on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/mail-closed-cdp.mjs <out-dir>
 *
 * Genie moves an older version's mail.json into its database, ends and starts again, and meanwhile this script takes the database
 * for itself, as a backup may. One picture a state:
 *   1 Genie is up and says it   1b the same in a narrow window   2 "Try again" while it is still held   2c a message typed in the
 *   Inbox meanwhile   3 it is open again: the thread
 *
 * Then a Genie whose mail.json is damaged, from its first start:
 *   4 what it says and its second button   5 the empty mailbox after that press
 *
 * Prints a PASS/FAIL line per check, then `### mail-closed=PASS|FAIL`; exits non-zero on FAIL.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/mail-closed');
const ATLAS = `agent_${'12570001'.repeat(4)}`, KEY = [ATLAS, 'human'].sort().join('|');
const ID = 'mail-closed', WHY = 'another program is using the file, for example a backup or a virus scanner';
const NOTES = ['The import is done.', 'Good. Start with the report.', 'The report is ready.'];
const failures = [];
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const check = (ok, name, detail = '') => { console.log(`### mail-closed ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 400)}`}`); if (!ok) failures.push(name); };

/** The mail as an older version keeps it. */
function seed({ runtime }) {
    const at = new Date(Date.now() - 3_600_000).toISOString();
    mkdirSync(join(runtime, 'inbox'), { recursive: true });
    const messages = NOTES.map((text, i) => ({ seq: i + 1, id: `msg_1257000${i}`, from: i % 2 === 0 ? ATLAS : 'human', to: i % 2 === 0 ? 'human' : ATLAS, text, attachments: [], sentAt: at, readAt: at }));
    writeFileSync(join(runtime, 'inbox', 'mail.json'), JSON.stringify({ messages, cursors: { human: 3, [ATLAS]: 3 }, lastSeq: 3 }));
}

/** One that was cut off an hour ago: half a file. */
const HALF = '{ "messages": [ { "seq": 1, "id": "msg_12570000", "text": "The imp';
function seedHalf({ runtime }) {
    const file = join(runtime, 'inbox', 'mail.json'), at = new Date(Date.now() - 3_600_000);
    mkdirSync(join(runtime, 'inbox'), { recursive: true });
    writeFileSync(file, HALF);
    utimesSync(file, at, at);
}

/** The whole database for this script alone, as soon as nobody has it. */
async function take(file) {
    return until(() => {
        const db = new DatabaseSync(file);
        try {
            db.exec('PRAGMA locking_mode = EXCLUSIVE');
            db.exec('BEGIN EXCLUSIVE');
            db.exec("INSERT INTO meta VALUES ('held', '1')");
            return db;
        } catch (error) { db.close(); throw error; }
    }, 120_000, 10);
}

let live = null, held = null;
const over = async () => {
    const g = live;
    live = null;
    try { held?.close(); } catch { /* closed */ }
    if (g) {
        if (failures.length > 0) for (const line of g.host.log().split('\n').slice(-40)) console.log(line.slice(0, 240));
        check(await g.end().catch(() => false), 'z-everything-started-is-ended');
    }
    console.log(`### mail-closed=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
    process.exit(failures.length === 0 ? 0 : 1);
};
setTimeout(() => { check(false, 'the-14-min-cap'); void over(); }, 14 * 60_000).unref();

const NOTICE = (id) => {
    const card = document.querySelector(`[data-notice-toast="${CSS.escape(id)}"]`);
    if (!card) return null;
    const box = card.getBoundingClientRect();
    return {
        needs: card.querySelector('[data-notice-needs]') !== null, text: card.innerText,
        buttons: [...card.querySelectorAll('button')].map((b) => b.innerText.trim()).filter(Boolean),
        whole: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    };
};
const PRESS = (id, label) => { const b = [...(document.querySelector(`[data-notice-toast="${CSS.escape(id)}"]`)?.querySelectorAll('button') ?? [])].find((e) => e.innerText.trim() === label); if (!b || b.disabled) return false; b.click(); return true; };
const TYPE = (text) => {
    const at = document.querySelector('[data-inbox-draft]'), field = at?.matches('textarea') ? at : at?.querySelector('textarea');
    if (!field) return false;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
};
const COMPOSER = () => ({ draft: document.querySelector('[data-inbox-composer] textarea')?.value ?? null, error: document.querySelector('[data-inbox-error]')?.textContent ?? null, list: document.querySelector('[data-inbox-empty]')?.textContent ?? null });
const THREAD = () => [...document.querySelectorAll('[data-inbox-messages] [data-inbox-message]')].map((m) => m.textContent);

try {
    const g = live = await twoGenies({ out: OUT, say, host: { agents: [{ id: ATLAS, name: 'atlas' }], seed } });
    const file = join(g.host.runtime, 'inbox', 'mail.db');
    await g.host.start();
    check(existsSync(file), '0a-the-mail-was-moved-into-its-database');
    check((await g.host.page.evaluate(NOTICE, ID)) === null, '0b-CONTROL-nothing-is-said-while-it-is-open');
    const taking = take(file).then((db) => { held = db; return db; });
    await g.host.restart();
    check((await taking) !== null, '0c-another-program-has-the-database');

    // 1. GENIE IS UP, and says what is wrong.
    const said = await until(() => g.host.page.evaluate(NOTICE, ID), 60_000);
    check(Boolean(said?.needs && said.text.includes(WHY) && said.buttons.includes('Try again')), '1-Genie-starts-and-says-it', JSON.stringify(said));
    check(said?.whole === true, '1a-the-notice-is-whole');
    await g.host.page.shot(join(OUT, '1-cannot-be-opened.png'));
    await g.host.page.size(1050, 720);
    check((await until(async () => (await g.host.page.evaluate(NOTICE, ID))?.whole, 5_000)) === true, '1b-whole-in-a-narrow-window');
    await closeWhatsNew((e) => g.host.page.evaluate(e));
    await g.host.page.shot(join(OUT, '1b-narrow.png'));
    await g.host.page.size(1440, 900);

    // 2. TRY AGAIN, while it is still held.
    check(await g.host.page.evaluate(PRESS, ID, 'Try again'), '2a-try-again-is-pressed');
    check((await until(() => g.host.page.evaluate(() => document.body.innerText.includes('still cannot be opened')), 20_000)) === true, '2b-it-says-it-still-cannot');
    await g.host.page.shot(join(OUT, '2-still-held.png'));

    // 2c. THE INBOX, meanwhile: why it is empty; what is typed stays when it cannot be sent.
    const inbox = (key) => g.host.page.evaluate((k) => { window.location.hash = k === null ? '#genie://dashboard' : `#genie://dashboard?inbox=${encodeURIComponent(k)}`; return true; }, key);
    await inbox(KEY);
    check((await until(() => g.host.page.evaluate(TYPE, 'Send me the report.'), 20_000)) === true, '2c-a-message-is-typed');
    check((await until(() => g.host.page.evaluate(() => { const b = document.querySelector('[data-action="inbox-send"]'); if (!b || b.disabled) return false; b.click(); return true; }), 5_000)) === true, '2d-send-is-pressed');
    await until(async () => (await g.host.page.evaluate(COMPOSER)).error !== null, 10_000);
    const kept = await g.host.page.evaluate(COMPOSER);
    check(kept.draft === 'Send me the report.' && Boolean(kept.error?.includes(WHY)) && Boolean(kept.list?.includes(WHY)), '2e-the-words-stay-and-the-reason-shows', JSON.stringify(kept));
    await g.host.page.shot(join(OUT, '2c-inbox-meanwhile.png'));

    // 3. THE OTHER PROGRAM IS DONE.
    held.close();
    held = null;
    check((await until(() => g.host.page.evaluate(PRESS, ID, 'Try again'), 10_000)) === true, '3a-try-again-is-pressed');
    check((await until(async () => (await g.host.page.evaluate(NOTICE, ID)) === null, 20_000)) === true, '3b-the-notice-is-gone');
    const thread = await until(async () => { const t = await g.host.page.evaluate(THREAD); return t.length === NOTES.length ? t : null; }, 30_000);
    check(NOTES.every((note) => thread?.some((t) => t.includes(note))), '3c-every-message-is-there', JSON.stringify(thread));
    check((await g.host.page.evaluate(COMPOSER)).draft === 'Send me the report.', '3c-the-typed-words-are-still-there');
    await g.host.page.shot(join(OUT, '3-open-again.png'));
    check(NOTES.every((note) => readFileSync(join(g.host.runtime, 'inbox', 'mail.json'), 'utf8').includes(note)), '3d-and-in-the-copy-for-older-versions');
    live = null;
    check(await g.end(), '3e-the-first-one-is-ended');

    // 4. A DAMAGED mail.json, and no database yet.
    const d = live = await twoGenies({ out: join(OUT, 'damaged'), say, host: { agents: [{ id: ATLAS, name: 'atlas' }], seed: seedHalf } });
    const box = join(d.host.runtime, 'inbox');
    await d.host.start();
    const broken = await until(() => d.host.page.evaluate(NOTICE, ID), 60_000);
    await closeWhatsNew((e) => d.host.page.evaluate(e));
    check(Boolean(broken?.needs && broken.whole && broken.text.includes('the file with the mail is damaged') && broken.text.includes('The damaged file is kept beside it.') && broken.buttons.includes('Start with an empty mailbox')), '4a-it-says-it-and-offers-a-way-on', JSON.stringify(broken));
    check(!/JSON|json|Move it/.test(broken?.text ?? ''), '4b-in-plain-words');
    check(readFileSync(join(box, 'mail.json'), 'utf8') === HALF, '4c-the-file-is-as-it-was');
    await d.host.page.shot(join(OUT, '4-damaged.png'));
    check(await d.host.page.evaluate(PRESS, ID, 'Start with an empty mailbox'), '5a-the-second-button-is-pressed');
    check((await until(async () => (await d.host.page.evaluate(NOTICE, ID)) === null, 20_000)) === true, '5b-the-notice-is-gone');
    const beside = readdirSync(box).filter((n) => n.startsWith('mail.json.damaged-'));
    check(beside.length === 1 && readFileSync(join(box, beside[0]), 'utf8') === HALF, '5c-the-damaged-file-is-kept', JSON.stringify(readdirSync(box)));
    await d.host.page.evaluate(() => { window.location.hash = '#genie://dashboard?inbox='; return true; });
    check((await until(async () => (await d.host.page.evaluate(COMPOSER)).list?.includes('No mail yet'), 20_000)) === true, '5d-an-empty-mailbox-is-open');
    await d.host.page.shot(join(OUT, '5-empty-mailbox.png'));
} catch (error) {
    check(false, 'the-row-threw', error?.stack ?? String(error));
}
await over();
