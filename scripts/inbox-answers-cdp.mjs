#!/usr/bin/env node
/**
 * THE INBOX OF A MACHINE IN DAILY USE, READ FROM ANOTHER ONE (Tynn #1271), in two real Genies over the relay, on a TEST
 * MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/inbox-answers-cdp.mjs <out-dir>
 *
 * The viewer has Control of the whole host. There: 300 mails between the person and atlas, so everything the host tells about
 * itself is already more than a frame of the relay; a decided question; a file of 1 MB and one of 13 MB. One picture a state:
 *   1 the thread   2 the question a mail names   3 the file of 1 MB saved   4 a search in the thread   5 why the one of 13 MB is not
 *
 * Prints a PASS/FAIL line per check, then `### inbox-answers=PASS|FAIL`; exits non-zero on FAIL.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/inbox-answers');
const ATLAS = `agent_${'12710001'.repeat(4)}`, KEY = [ATLAS, 'human'].sort().join('|');
const QUESTION = `q_${randomUUID()}`;
const RELAY_FRAME_TEXT = 384 * 1024;
const MB = 1024 * 1024;
const failures = [];
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const check = (ok, name, detail = '') => { console.log(`### inbox-answers ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 300)}`}`); if (!ok) failures.push(name); };

/** The host's mail and its decided question, as Genie keeps them. The last three mails: the files, then the answer. */
function seedMail(runtime) {
    const inbox = join(runtime, 'inbox'), blobs = join(inbox, 'attachments');
    mkdirSync(blobs, { recursive: true });
    const file = (name, size) => { const bytes = randomBytes(size), sha256 = createHash('sha256').update(bytes).digest('hex'); writeFileSync(join(blobs, sha256), bytes); return { id: `att_${randomUUID()}`, name, size, sha256 }; };
    const start = Date.now() - 3 * 86_400_000;
    const messages = [];
    const put = (fromPerson, text, attachments = []) => {
        const at = new Date(start + messages.length * 600_000).toISOString();
        messages.push({ seq: messages.length + 1, id: `msg_${randomUUID()}`, from: fromPerson ? 'human' : ATLAS, to: fromPerson ? ATLAS : 'human', text, attachments, sentAt: at, readAt: at });
    };
    for (let n = 1; n <= 300; n += 1) put(n % 2 === 0, `Note ${n} on the import. ${'Each file is read once, and a bad row is kept and reported. '.repeat(30)}`);
    put(false, 'The report of this week.', [file('report.pdf', MB), file('recording.mp4', 13 * MB)]);
    put(true, `Answer to your question ${QUESTION}:\n- **Import** — When may the import run?\n  At night`);
    writeFileSync(join(inbox, 'mail.json'), JSON.stringify({ messages, cursors: { human: messages.length, [ATLAS]: messages.length } }));
    const at = new Date(start).toISOString();
    writeFileSync(join(runtime, 'attention-history.json'), JSON.stringify({ finished: [], asked: [{
        id: QUESTION, agentId: ATLAS, agentName: 'atlas', askedAt: at, at, outcome: 'answered', selections: [['At night']], notes: [''], note: '',
        questions: [{ header: 'Import', question: 'When may the import run?', options: [{ label: 'At night', description: 'Nobody waits for it.' }, { label: 'At once', description: 'It takes the machine for an hour.' }] }],
    }] }));
}

let live = null;
const finish = async () => {
    const g = live;
    live = null;
    if (!g) return;
    if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const line of s.log().split('\n').slice(-40)) console.log(line.slice(0, 240)); }
    check(await g.end(), 'z-everything-started-is-ended');
};
const over = async () => { await finish().catch((error) => check(false, 'z-the-end', error.message)); console.log(`### inbox-answers=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`); process.exit(failures.length === 0 ? 0 : 1); };
setTimeout(() => { check(false, 'the-15-min-cap'); void over(); }, 15 * 60_000).unref();

const PANE = () => ({
    messages: document.querySelectorAll('[data-inbox-messages] [data-inbox-message]').length,
    text: (document.querySelector('[data-inbox-messages]')?.textContent ?? '').slice(0, 160),
    // Why a file is not saved is said at its own button.
    error: document.querySelector('[data-inbox-error], [data-action-refused="feature.act"]')?.textContent ?? null,
    hits: Number(document.querySelector('[data-inbox-search-count]')?.getAttribute('data-inbox-search-count') ?? -1),
    none: document.querySelector('[data-inbox-no-matches]') !== null,
    question: document.querySelector('[data-question-panel]')?.textContent ?? null,
    gone: document.querySelector('[data-question-gone]') !== null,
    saved: window.savedFiles ?? [],
});
const PRESS = (selector) => { const b = document.querySelector(selector); if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true; };
const FILE = (name) => { const b = [...document.querySelectorAll('[data-inbox-attachment]')].find((e) => e.textContent.includes(name)); if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true; };
const TYPE = (text) => {
    const at = document.querySelector('[data-inbox-thread-search]'), input = at?.matches('input') ? at : at?.querySelector('input');
    if (!input) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
};
/** What the window hands to the browser to save: its name and its size. Nothing is written on the test machine. */
const WATCH_SAVES = () => {
    window.savedFiles = [];
    let size = 0;
    const make = URL.createObjectURL.bind(URL), click = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (blob) => { size = blob.size; return make(blob); };
    HTMLAnchorElement.prototype.click = function save() { if (this.download) window.savedFiles.push({ name: this.download, size }); else click.call(this); };
    return true;
};

try {
    const g = live = await twoGenies({ out: OUT, say, grant: { cap: 'control', scope: ['host:all'] }, host: { agents: [{ id: ATLAS, name: 'atlas' }], seed: ({ runtime }) => seedMail(runtime) } });
    await g.host.start();
    await g.viewer.start();
    const size = await g.host.page.evaluate('(window.genieTest ?? window.genie).features.snapshot().then((s) => JSON.stringify(s).length)');
    check(size > RELAY_FRAME_TEXT, '0-CONTROL-what-the-host-tells-is-more-than-a-frame', `${Math.round(size / 1024)} KB`);
    const remote = await g.connect();
    await closeWhatsNew((e) => remote.evaluate(e));
    check((await until(() => remote.evaluate(() => /sample/.test(document.body.textContent)), 60_000)) === true, '0b-the-host-lets-them-in');
    const pane = async (ready, ms = 45_000) => await until(async () => { const p = await remote.evaluate(PANE); return ready(p) ? p : null; }, ms) ?? await remote.evaluate(PANE);

    // 1. THE THREAD.
    await remote.evaluate((key) => { window.location.hash = `#genie://dashboard?inbox=${encodeURIComponent(key)}`; return true; }, KEY);
    const thread = await pane((p) => p.messages > 0);
    check(thread.messages === 50 && thread.error === null, '1-the-thread-shows-its-newest-page', JSON.stringify({ ...thread, question: null }));
    await remote.shot(join(OUT, '1-thread.png'));

    // 2. THE QUESTION A MAIL NAMES.
    check(await remote.evaluate(PRESS, '[data-question-ref]'), '2a-the-question-is-pressed');
    const question = await pane((p) => p.gone || Boolean(p.question?.includes('When may the import run?')));
    check(Boolean(question.question?.includes('At once')) && !question.gone, '2b-what-was-asked-shows', question.question ?? 'nothing');
    await remote.shot(join(OUT, '2-question.png'));
    await remote.evaluate(PRESS, '[data-question-ref]');

    // 3. A FILE.
    await remote.evaluate(WATCH_SAVES);
    check(await remote.evaluate(FILE, 'report.pdf'), '3a-the-file-is-pressed');
    const saved = await pane((p) => p.saved.length > 0 || p.error !== null);
    check(saved.saved.length === 1 && saved.saved[0].name === 'report.pdf' && saved.saved[0].size === MB && saved.error === null, '3b-the-file-is-saved-whole', JSON.stringify({ saved: saved.saved, error: saved.error }));
    await remote.shot(join(OUT, '3-file-saved.png'));

    // 4. A SEARCH IN THE THREAD, in all of it.
    check(await remote.evaluate(TYPE, 'bad row'), '4a-words-are-typed-in-the-search');
    const found = await pane((p) => p.hits >= 0 || p.none);
    check(found.hits === 300, '4b-every-mail-with-the-words-is-found', JSON.stringify({ hits: found.hits, none: found.none }));
    await remote.shot(join(OUT, '4-search.png'));
    await remote.evaluate(TYPE, '');
    await pane((p) => p.messages > 0);

    // 5. ONE TOO LARGE FOR ANOTHER MACHINE.
    check(await remote.evaluate(FILE, 'recording.mp4'), '5a-the-large-file-is-pressed');
    const refused = await pane((p) => p.error !== null);
    check(Boolean(refused.error?.includes('too large to send to another device')) && refused.saved.length === saved.saved.length, '5b-why-it-is-not-saved-shows', refused.error ?? 'nothing was said');
    await remote.shot(join(OUT, '5-file-too-large.png'));
} catch (error) {
    check(false, 'the-row-threw', error?.stack ?? String(error));
}
await over();
