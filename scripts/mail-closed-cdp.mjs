#!/usr/bin/env node
/**
 * THE AGENTS' MAIL CANNOT BE OPENED (Tynn #1257), in a real Genie on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/mail-closed-cdp.mjs <out-dir>
 *
 * Genie moves an older version's mail.json into its database, ends and starts again, and meanwhile this script takes the database
 * for itself, as a backup may. One picture a state:
 *   1 Genie is up and says it   1b the same in a narrow window   2 "Try again" while it is still held   3 it is open again: the thread
 *
 * Prints a PASS/FAIL line per check, then `### mail-closed=PASS|FAIL`; exits non-zero on FAIL.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
setTimeout(() => { check(false, 'the-10-min-cap'); void over(); }, 10 * 60_000).unref();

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
    await g.host.page.shot(join(OUT, '1b-narrow.png'));
    await g.host.page.size(1440, 900);

    // 2. TRY AGAIN, while it is still held.
    check(await g.host.page.evaluate(PRESS, ID, 'Try again'), '2a-try-again-is-pressed');
    check((await until(() => g.host.page.evaluate(() => document.body.innerText.includes('still cannot be opened')), 20_000)) === true, '2b-it-says-it-still-cannot');
    await g.host.page.shot(join(OUT, '2-still-held.png'));

    // 3. THE OTHER PROGRAM IS DONE.
    held.close();
    held = null;
    check((await until(() => g.host.page.evaluate(PRESS, ID, 'Try again'), 10_000)) === true, '3a-try-again-is-pressed');
    check((await until(async () => (await g.host.page.evaluate(NOTICE, ID)) === null, 20_000)) === true, '3b-the-notice-is-gone');
    await g.host.page.evaluate((key) => { window.location.hash = `#genie://dashboard?inbox=${encodeURIComponent(key)}`; return true; }, KEY);
    const thread = await until(async () => { const t = await g.host.page.evaluate(THREAD); return t.length === NOTES.length ? t : null; }, 30_000);
    check(NOTES.every((note) => thread?.some((t) => t.includes(note))), '3c-every-message-is-there', JSON.stringify(thread));
    await g.host.page.shot(join(OUT, '3-open-again.png'));
    check(NOTES.every((note) => readFileSync(join(g.host.runtime, 'inbox', 'mail.json'), 'utf8').includes(note)), '3d-and-in-the-copy-for-older-versions');
} catch (error) {
    check(false, 'the-row-threw', error?.stack ?? String(error));
}
await over();
