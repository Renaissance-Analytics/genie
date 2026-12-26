#!/usr/bin/env node
/**
 * CONTROL OF A WORKSTATION IS FULL CONTROL OF IT (Tynn #1264), in two real Genies over the relay, on a TEST MACHINE, never a
 * desktop. The viewer joined by a share link to the whole workstation with Control, and does there, with real clicks:
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/full-control-cdp.mjs <out-dir>
 *
 *   1 the host is asked to let them in, and it says what they would get     2 a question of the host's agent, filled in with an
 *   option, a note and a pasted image     3 the Dashboard after Answer; the agent has the answer in its mail, image included
 *   4 a setting of the host, changed     5 the Share dialog on the host: Control of the whole workstation, in words
 *   6 the window of a link to one workspace, from which a setting of the host is refused: its agent's question, filled in on the
 *   workspace's page     7 after Answer there; the agent has it
 *
 * Prints a PASS/FAIL line per check, then `### full-control=PASS|FAIL`; exits non-zero on FAIL.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { HOST_WORKSTATION, WORKSPACE, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/full-control');
const ATLAS = `agent_${'12640001'.repeat(4)}`;
const SETTING = 'stalled_auto_restart';
const failures = [];
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const check = (ok, name, detail = '') => { console.log(`### full-control ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 400)}`}`); if (!ok) failures.push(name); return Boolean(ok); };

/** A small PNG: two colour bands. */
function picture(width = 320, height = 200) {
    const chunk = (type, data) => { const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
    const raw = Buffer.concat(Array.from({ length: height }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(y < 40 ? [59, 111, 216] : [244, 245, 247]))])));
    const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A real click in the middle of it; false when something else is on top of it or it is not there. */
async function click(page, selector) {
    // What's new opens late, over the whole window: closed before every click, on whichever page this one is.
    await closeWhatsNew((e) => page.evaluate(e), { log: say });
    const at = await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
        return { x, y, reaches: top !== null && (el === top || el.contains(top)) };
    }, selector);
    if (!at?.reaches) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
const has = (page, selector, ms = 30_000) => until(() => page.evaluate((sel) => Boolean(document.querySelector(sel)), selector), ms);
const gone = (page, selector, ms = 30_000) => until(() => page.evaluate((sel) => !document.querySelector(sel), selector), ms);
const words = (page, selector) => page.evaluate((sel) => document.querySelector(sel)?.textContent ?? '', selector);
const onHost = (g, fn, ...args) => g.host.page.evaluate(fn, ...args);

let live = null, asker = null, theirs = null;
const finish = async () => {
    const g = live;
    live = null;
    if (!g) return;
    if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const line of s.log().split('\n').slice(-40)) console.log(line.slice(0, 240)); }
    if (g.state.unknown.size > 0) console.log(`--- the stand-in Tynn answered 404 to: ${[...g.state.unknown].slice(0, 20).join(', ')}`);
    check(await g.end(), 'z-everything-started-is-ended');
};
const over = async () => { await finish().catch((error) => check(false, 'z-the-end', error.message)); console.log(`### full-control=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`); process.exit(failures.length === 0 ? 0 : 1); };
setTimeout(() => { check(false, 'the-18-min-cap'); void over(); }, 18 * 60_000).unref();

/**
 * The host's agent asks through the real ForceTheQuestion (scripts/stub-codex.mjs, ASK mode), and its turn ends. `after`: a
 * question it asked before; the next is asked from its own process, in no turn, so the mail of that answer may be in one.
 */
async function asks(g, question, after = null) {
    const questions = [{ header: 'Import job', question, options: [{ label: 'Now', description: 'It takes a minute' }, { label: 'Tonight', description: 'With the backup' }] }];
    if (after) {
        writeFileSync(`${asker}.then.part`, JSON.stringify({ questions }));
        renameSync(`${asker}.then.part`, `${asker}.then`);
    } else {
        for (const end of ['', '.asked', '.result']) rmSync(`${asker}${end}`, { force: true });
        writeFileSync(asker, JSON.stringify({ owner: process.pid, quiet: true, questions }));
        await onHost(g, (id) => (window.genieTest ?? window.genie).prompt(id, 'Ask when to start the import.').then((r) => JSON.stringify(r)), ATLAS);
    }
    const asked = await until(() => onHost(g, (not) => (window.genieTest ?? window.genie).snapshot().then((s) => (s.deckItems ?? []).find((d) => d.source === 'agent-question' && d.answer?.kind === 'form' && d.id !== not)?.id ?? null), after), 60_000);
    let said = ''; try { said = readFileSync(`${asker}.result`, 'utf8'); } catch { /* none */ }
    if (asked) return { asked, said: said.slice(-300) };
    // Nothing came: how far the ask got, and what its agent is at.
    const files = ['', '.asked', '.then', '.result'].map((end) => `${end || 'marker'} ${existsSync(`${asker}${end}`) ? 'there' : 'not there'}`).join(', ');
    const agent = await onHost(g, (id) => (window.genieTest ?? window.genie).agentDetail(id).then((d) => JSON.stringify(d?.session ?? null).slice(0, 700), (e) => String(e.message)), ATLAS);
    console.log(`--- the ask: ${files}\n--- the tool said: ${said === '' ? 'nothing' : said.slice(-900)}\n--- its agent: ${agent}`);
    return { asked, said: `${files}; the tool said: ${said === '' ? 'nothing' : said.slice(-160)}` };
}
/** What the agent's mail holds of an answer that has `note` in it. */
const mailWith = (g, note) => until(() => onHost(g, (key, text) => (window.genieTest ?? window.genie).features.act({ kind: 'inbox.thread', key, limit: 20 }).then((d) => { const m = (d?.inbox?.thread?.messages ?? []).find((x) => x.from === 'human' && String(x.text ?? '').includes(text)); return m ? { text: m.text, images: (m.attachments ?? []).map((a) => [a.name, a.size]) } : null; }), [ATLAS, 'human'].sort().join('|'), note), 30_000);

/** Answer it in the window of the host: an option, a note, an image where asked, then Answer. */
async function answers(page, id, note, image, before, after) {
    const row = `[data-deck-item="${id}"]`, badge = '[data-waiting-badge="question"]';
    // The Dashboard says "1 question" on its agent's row; pressing that opens the question under it. The page of one workspace draws it.
    const told = await has(page, `${badge}, ${row}`, 60_000);
    if (told && !(await has(page, row, 2_000))) await click(page, badge);
    if (!(await has(page, row, 20_000))) return { ok: false, detail: `the question is not in the window of the host (its badge: ${told === true})` };
    if (!(await has(page, `${row} [data-question-option="Tonight"]`, 5_000))) await click(page, `${row} [data-deck-expand], ${row} [data-action="deck-answer-anyway"]`);
    const picked = await has(page, `${row} [data-question-option="Tonight"]`) && await click(page, `${row} [data-question-option="Tonight"]`);
    await click(page, `${row} [data-question-note="0"]`);
    await page.send('Input.insertText', { text: note });
    if (image) {
        await page.evaluate((base64, sel) => {
            const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)), dt = new DataTransfer();
            dt.items.add(new File([bytes], 'plan.png', { type: 'image/png' }));
            document.querySelector(sel).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        }, image.toString('base64'), `${row} [data-question-note="0"]`);
        await has(page, `${row} [data-question-note-image] img`, 10_000);
    }
    await page.shot(join(OUT, before));
    const pressed = await click(page, `${row} [data-action="deck-submit"]`);
    const left = await gone(page, row, 45_000);
    await page.shot(join(OUT, after));
    return { ok: Boolean(picked && pressed && left), detail: `picked ${picked}, pressed ${pressed}, left the Dashboard ${left === true}; said: ${await page.evaluate(() => [...document.querySelectorAll('[role="alert"], [data-deck-refusal], [data-remote-refusal]')].map((e) => e.textContent).join(' | '))}` };
}

/** Asks the HOST for the setting, through the window's own connection to it. */
const theirSet = (page, value) => page.evaluate((key, v) => window.genieTestRemote.bridge.features.act({ kind: 'settings.set', key, value: v }).then(() => 'taken', (e) => String(e.message)), SETTING, value);

const links = [];
const standIn = (method, path, body) => {
    const at = `/api/v1/workstations/${HOST_WORKSTATION}/share-links`;
    if (path !== at) return null;
    if (method === 'GET') return [200, { links }];
    if (method !== 'POST') return null;
    const link = { id: `inv_${links.length + 1}`, capability: body.capability, all_workspaces: body.all_workspaces === true, workspace_ids: [], expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(), claimed: false };
    links.push(link);
    return [201, { link: { ...link, url: 'https://tynn.example/i/sample-link' } }];
};

/** Two Genies, the viewer in by `scope`; the host's own prompt is a picture when `asked` is given. */
async function joined(scope, asked) {
    const g = live = await twoGenies({
        out: OUT, say, tynn: standIn, grant: { cap: 'control', scope: [scope] },
        host: { agents: [{ id: ATLAS, name: 'atlas' }], seed: ({ temp }) => { asker = join(temp, 'genie-stub-codex-ask'); } },
    });
    await g.host.start();
    await g.viewer.start();
    const page = theirs = await g.dial();
    const prompt = await until(async () => (await onHost(g, () => document.querySelector('[data-action="allow-pair"]') ? document.body.innerText : null)), 60_000);
    if (asked) { await g.host.page.shot(join(OUT, asked)); check(String(prompt).includes('They would have full control of this computer'), '1-the-host-is-told-what-they-get'); }
    await closeWhatsNew((e) => g.host.page.evaluate(e), { log: say });
    const allowed = await g.allow();
    // Of the window's own connection to the host: `genieTest` in that window is the viewer's own Genie, not the host.
    const link = allowed ? await until(() => page.evaluate((id) => {
        const r = window.genieTestRemote, at = r?.state();
        if (!at?.connected) return null;
        return r.bridge.snapshot().then((s) => ((s.agents ?? []).some((a) => a.id === id) ? { isOwner: at.isOwner, workspaceId: at.workspaceId } : null), () => null);
    }, ATLAS), 60_000) : null;
    const joined = check(link?.isOwner === false && link.workspaceId === (scope === 'host:all' ? null : WORKSPACE), `joined-${scope}`, JSON.stringify(link));
    if (!joined) throw new Error(`not on the link this part is about (${scope}): nothing after it would say anything`);
    return { g, page };
}

try {
    // ── THE WHOLE WORKSTATION, WITH CONTROL ──
    {
        const { g, page } = await joined('host:all', '1-let-in.png');
        const png = picture(), note = 'After the backup, please.';
        const { asked, said } = await asks(g, 'When should the import start?');
        check(asked !== null, '2a-the-agent-asked', said);
        const done = await answers(page, asked, note, png, '2-question-filled-in.png', '3-answered.png');
        check(done.ok, '2b-answered-by-clicks-from-the-other-machine', done.detail);
        const mail = await mailWith(g, note);
        check(Boolean(mail?.text.includes('Tonight')), '2c-the-agent-has-the-answer-and-the-note', mail?.text ?? 'no mail');
        check(mail?.images?.length === 1 && mail.images[0][1] === png.length, '2d-and-the-image-whole', JSON.stringify(mail?.images));

        const value = () => onHost(g, (key) => (window.genieTest ?? window.genie).features.snapshot().then((d) => d.settings.values?.[key]), SETTING);
        const was = await value();
        await page.evaluate(() => { window.location.hash = 'genie://settings/general'; return true; });
        const control = `[data-setting="${SETTING}"] [data-setting-control] :is(button, input, [role="switch"])`;
        const toggled = await has(page, control) && await click(page, control);
        const now = await until(async () => { const v = await value(); return v === was ? null : { v }; }, 20_000);
        await page.shot(join(OUT, '4-setting-changed.png'));
        check(toggled && now !== null, '3-a-setting-of-the-host-is-changed', `${was} to ${now?.v}`);
        // CONTROL for part 5: the same ask, through the same door, from a link with full control does change the host's.
        const asked3 = await theirSet(page, was === true);
        check(asked3 === 'taken' && await until(async () => (await value() ?? false) === (was === true), 20_000) === true, '3b-CONTROL-the-same-ask-on-this-link-is-taken', `${asked3}; the host's setting: ${await value()}`);

        check(await click(g.host.page, '[data-action="share-workstation"]') && await has(g.host.page, '[data-share-full-control]'), '4a-the-share-dialog-says-it', await words(g.host.page, '[data-share-full-control]'));
        await click(g.host.page, '[data-action="mint-share-link"]');
        const minted = await until(async () => { const t = await words(g.host.page, '[data-share-minted]'); return t.includes('Opens everything on this machine, with full control of it.') ? t : null; }, 20_000);
        await g.host.page.shot(join(OUT, '5-share-dialog.png'));
        check(minted !== null, '4b-and-so-does-the-link', minted ?? await words(g.host.page, '[data-share-form]'));
        page.close();
        await finish();
    }
    // ── ONE WORKSPACE, WITH CONTROL: nothing of the workstation ──
    {
        const { g, page } = await joined(`workspace:${WORKSPACE}`);
        // The HOST's setting, read on the host, before and after the one-workspace link asks for a change of it.
        const value = () => onHost(g, (key) => (window.genieTest ?? window.genie).features.snapshot().then((d) => d.settings.values?.[key] ?? null), SETTING);
        const was = await value();
        const said = await theirSet(page, was !== true);
        await new Promise((r) => setTimeout(r, 3_000));
        const now = await value();
        check(said !== 'taken' && /full control of the whole workstation/.test(said) && !said.includes('features.act') && now === was, '5-one-workspace-changes-no-setting-of-the-host', `asked: ${said}; the host's setting: ${was} before, ${now} after`);
        const note = 'Tonight is fine.';
        const { asked, said: tool } = await asks(g, 'When should the import start?');
        check(asked !== null, '6a-the-agent-asked', tool);
        const done = await answers(page, asked, note, null, '6-one-workspace-question.png', '7-one-workspace-answered.png');
        check(done.ok, '6b-a-link-to-one-workspace-answers-its-agent', done.detail);
        check(Boolean((await mailWith(g, note))?.text.includes('Tonight')), '6c-the-agent-has-it');
        // The mail of the answer wakes it, and that turn ends: an agent left in it asks nothing more.
        const lane = () => page.evaluate((id) => { const l = document.querySelector(`[data-dash-lane="${id}"]`); return { state: l?.querySelector('[data-lane-state]')?.textContent ?? 'no lane', woken: l?.querySelector('[data-lane-feed]')?.textContent?.includes('AgentInbox delivery') === true }; }, ATLAS);
        const rested = await until(async () => { const l = await lane(); return l.woken && !l.state.includes('Working') ? l : null; }, 45_000);
        check(rested !== null, '6d-the-mail-woke-it-and-that-turn-ended', JSON.stringify(rested ?? await lane()));
        // ON VIEW, set on the host's own screen: the next question is named, cannot be answered, and Open goes to its agent.
        const watched = await click(g.host.page, '[data-connected-mode] [role="radio"]') && await until(() => page.evaluate(() => window.genieTestRemote.state()?.viewOnly === true), 20_000);
        check(watched === true, '7a-the-person-is-put-on-View');
        const { asked: next, said: tool7 } = await asks(g, 'When should the export start?', asked);
        check(next !== null && next !== asked, '7b-the-agent-asked-again', tool7);
        const named = `[data-lane-waiting="${next}"]`, tab = `[data-workspace-tab="agent:${ATLAS}"][aria-selected="true"]`;
        const there = await has(page, named), form = await page.evaluate((sel) => Boolean(document.querySelector(sel)), `[data-deck-item="${next}"]`), early = await page.evaluate((sel) => Boolean(document.querySelector(sel)), tab);
        await page.shot(join(OUT, '8-view-question-named.png'));
        check(there === true && !form, '7c-the-question-is-named-with-nothing-to-answer', `named ${there}, its form ${form}`);
        const opened = await click(page, `${named} button`) && await has(page, tab, 20_000);
        await page.shot(join(OUT, '9-view-open-went-to-the-agent.png'));
        check(!early && opened === true, '7d-Open-goes-to-the-agent', `its tab was on screen before: ${early}, after: ${opened}`);
        page.close();
        await finish();
    }
} catch (error) {
    for (const [page, name] of [[live?.host.page, 'host'], [live?.viewer.page, 'viewer'], [theirs, 'window-of-the-host']]) { try { await page?.shot(join(OUT, `99-failed-${name}.png`)); } catch { /* no window */ } }
    check(false, 'the-row-threw', error?.stack ?? String(error));
}
await over();
