#!/usr/bin/env node
/**
 * Tynn #1285, part 2d: the Dashboard answers at every button. Two real Genies over the relay, on a TEST MACHINE only; an agent of the
 * other machine asks through Genie's own question, and the folders of two of its workspaces were moved away: one has an agent.
 *   node scripts/dashboard-buttons-cdp.mjs <out>
 * One state a picture:
 *   1 a question, an option picked     2 its Answer is being sent     3 answered: it is gone
 *   4 no answer to the next one     5 another is put aside: Dismiss works     6 a terminal opens from the row: its menu works
 *   7 on an agent's row, a folder that is refused     8 the same without agents     9 its own is being taken     10 it is there again
 * 4, 7 and 8 also at 1024.
 * `### dashboard-buttons <check>=PASS|FAIL`, then `### dashboard-buttons=`.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/dashboard-buttons');
const ATLAS = `agent_${'a7'.repeat(16)}`, BIRCH = `agent_${'b8'.repeat(16)}`, ORCHARD = 'orchard', MEADOW = 'meadow';
const failures = [];
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### dashboard-buttons ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };

let live = null, asker = '';
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### dashboard-buttons=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-14-min-cap'); void over(); }, 14 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

/** The agent's question on that machine, by its id (scripts/stub-codex.mjs, ASK mode). `after`: the one before it. */
async function asks(there, question, after = null) {
    const questions = [{ header: 'Import job', question, options: [{ label: 'Now', description: 'It takes a minute' }, { label: 'Tonight', description: 'With the backup' }] }];
    if (after) { writeFileSync(`${asker}.then.part`, JSON.stringify({ questions })); renameSync(`${asker}.then.part`, `${asker}.then`); } else {
        for (const end of ['', '.asked', '.result']) rmSync(`${asker}${end}`, { force: true });
        writeFileSync(asker, JSON.stringify({ owner: process.pid, quiet: true, questions }));
        await there.evaluate((id) => (window.genieTest ?? window.genie).prompt(id, 'Ask when to start the import.').then((r) => JSON.stringify(r)), ATLAS);
    }
    const id = await until(() => there.evaluate((not) => (window.genieTest ?? window.genie).snapshot().then((s) => (s.deckItems ?? []).find((d) => d.source === 'agent-question' && d.answer?.kind === 'form' && d.id !== not)?.id ?? null), after), 60_000);
    if (!id) console.log(`--- the tool said: ${existsSync(`${asker}.result`) ? readFileSync(`${asker}.result`, 'utf8').slice(-600) : 'nothing'}`);
    return id;
}
const inView = (p, selector) => p.evaluate(async (sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 300)); return true; }, selector);
/** A button: whether it works, and whether it can be pressed. `null`: it is not there. */
const at = (p, sel) => p.evaluate((s) => { const b = document.querySelector(s); return b ? { busy: b.getAttribute('aria-busy') === 'true', off: b.disabled === true, says: b.textContent } : null; }, sel);
const is = (p, sel, want, ms = 10_000) => until(async () => { const s = await at(p, sel); return want(s) ? s ?? true : null; }, ms, 100);
const works = (s) => s !== null && s.busy && s.off, off = (s) => s !== null && s.off && !s.busy;
/** Wide and at 1024: a picture of each, and what `look` finds there. */
async function atBoth(p, name, selector, look = async () => true) {
    const seen = [];
    for (const [width, height] of [[1440, 900], [1024, 768]]) {
        await p.size(width, height); await new Promise((r) => setTimeout(r, 700)); await inView(p, selector);
        seen.push(await look()); await p.shot(join(OUT, `${name}-${width}.png`));
    }
    await p.size(1440, 900); await new Promise((r) => setTimeout(r, 700));
    return seen;
}
/** What is said at a button: whole on the screen, and over nothing that its own row says. */
const readable = (p, said, row) => p.evaluate((s, r) => {
    const box = document.querySelector(s), its = document.querySelector(r); if (!box || !its) return { fits: false, over: ['it is not there'], says: '' };
    const b = box.getBoundingClientRect(), over = [];
    for (const e of its.querySelectorAll('*')) {
        if (box.contains(e) || e.children.length > 0 || !e.textContent.trim()) continue;
        const c = e.getBoundingClientRect();
        if (c.width > 0 && c.left < b.right && c.right > b.left && c.top < b.bottom && c.bottom > b.top) over.push(e.textContent.trim().slice(0, 40));
    }
    return { fits: b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight && box.scrollWidth <= box.clientWidth + 1, over, says: box.innerText.trim() };
}, said, row);
const reads = (r) => r.fits === true && r.over.length === 0 && r.says.length > 10;
/** The question's row, opened under its agent's. */
async function opened(p, id) {
    const row = `[data-deck-item="${id}"]`, badge = `[data-agent="${ATLAS}"] [data-waiting-badge="question"]`;
    if (!(await until(() => p.evaluate((r, b) => document.querySelector(r) !== null || document.querySelector(b) !== null, row, badge), 60_000))) return null;
    if (!(await has(p, row, 2_000))) await click(p, badge);
    return await has(p, `${row} [data-question-option="Tonight"]`) ? row : null;
}

try {
    let moved = '', others = '';
    const g = live = await twoGenies({ out: OUT, say, grant: { cap: 'control', scope: ['host:all'] }, host: { agents: [{ id: ATLAS, name: 'atlas' }, { id: BIRCH, name: 'birch', workspaceId: MEADOW }], seed: ({ runtime, temp, workspace }) => {
        asker = join(temp, 'genie-stub-codex-ask');
        others = dirname(workspace); moved = join(others, 'orchard-2');
        mkdirSync(moved, { recursive: true }); writeFileSync(join(moved, 'project.json'), JSON.stringify({ name: ORCHARD }));
        const list = join(runtime, 'workspaces.json'), settings = join(runtime, 'settings.json');
        writeFileSync(list, JSON.stringify([...JSON.parse(readFileSync(list, 'utf8')), { id: ORCHARD, path: join(others, ORCHARD) }, { id: MEADOW, path: join(others, MEADOW) }]));
        // Folders are picked from here.
        writeFileSync(settings, JSON.stringify({ ...(existsSync(settings) ? JSON.parse(readFileSync(settings, 'utf8')) : {}), primary_workspace: moved }));
    } } });
    await g.host.start(); await g.viewer.start();
    const here = await g.connect(), there = g.host.page;
    await uncover(g.viewer, here);
    await closeWhatsNew((e) => here.evaluate(e));
    await here.evaluate(() => { window.location.hash = '#genie://dashboard'; return true; });

    // The folders of two workspaces are gone. OPEN FAULT: at its start Genie writes its agent files into a workspace whose folder is
    // gone, and so makes the folder. Until that is cured they are taken away here, after it; then they are simply never made.
    const theirs = [ORCHARD, MEADOW].map((name) => join(others, name));
    await until(() => theirs.every((folder) => existsSync(join(folder, 'AGENTS.md'))), 30_000, 500); await new Promise((r) => setTimeout(r, 3_000));
    for (const folder of theirs) rmSync(folder, { recursive: true, force: true });

    // A QUESTION, over a line whose answers are held back.
    const first = await asks(there, 'When should the import start?');
    const one = first ? await opened(here, first) : null;
    if (!check(one !== null, '1-CONTROL-the-question-is-on-the-dashboard', first)) throw new Error('nothing to answer');
    const SUBMIT = (row) => `${row} [data-action="deck-submit"]`, DISMISS = (row) => `${row} [data-action="question-dismiss"]`;
    check(await click(here, `${one} [data-question-option="Tonight"]`) && await is(here, SUBMIT(one), (s) => s !== null && !s.off && !s.busy), '1-an-option-is-picked', words(await at(here, SUBMIT(one))));
    await inView(here, SUBMIT(one));
    await here.shot(join(OUT, '1-a-question.png'));
    g.relay.hold('answers');
    check(await click(here, SUBMIT(one)), '2a-answer-pressed');
    check(works(await is(here, SUBMIT(one), works)) && off(await at(here, DISMISS(one))), '2-answer-works-and-dismiss-waits', words([await at(here, SUBMIT(one)), await at(here, DISMISS(one))]));
    await here.shot(join(OUT, '2-the-answer-is-sent.png'));
    g.relay.release();
    check(await gone(here, one, 30_000), '3-answered-and-gone', await text(here, one));
    await here.shot(join(OUT, '3-answered.png'));

    // NO ANSWER FOR 30 S: said beside Answer, which can be pressed again. The answer that was held ends it all the same.
    const second = await asks(there, 'When should the export start?', first), two = second ? await opened(here, second) : null;
    if (check(two !== null, '4-CONTROL-another-question', second)) {
        await click(here, `${two} [data-question-option="Now"]`);
        g.relay.hold('answers');
        check(await click(here, SUBMIT(two)) && works(await is(here, SUBMIT(two), works)), '4a-answer-pressed');
        check(await has(here, `${two} [data-question-late]`, 45_000) && (await text(here, `${two} [data-question-late]`)) === 'No answer yet' && (await at(here, SUBMIT(two)))?.off === false, '4-no-answer-is-said-and-it-can-be-pressed-again', words(await at(here, SUBMIT(two))));
        await atBoth(here, '4-no-answer-yet', SUBMIT(two));
        g.relay.release();
        check(await gone(here, two, 30_000), '4b-answered', await text(here, two));
    }

    // PUT ASIDE: the same, the other way round.
    const third = await asks(there, 'When should the check start?', second), three = third ? await opened(here, third) : null;
    if (check(three !== null, '5-CONTROL-a-third-question', third)) {
        g.relay.hold('answers');
        check(await click(here, DISMISS(three)), '5a-dismiss-pressed');
        check(works(await is(here, DISMISS(three), works)) && off(await at(here, SUBMIT(three))), '5-dismiss-works-and-answer-waits', words([await at(here, DISMISS(three)), await at(here, SUBMIT(three))]));
        await inView(here, DISMISS(three));
        await here.shot(join(OUT, '5-it-is-put-aside.png'));
        g.relay.release();
        check(await gone(here, three, 30_000), '5b-gone', await text(here, three));
    }

    // A TERMINAL FROM THE ROW: the menu closes, its button works.
    const MENU = `[data-agent="${ATLAS}"] [data-windows-menu]`;
    check(await click(here, MENU) && await has(here, '[data-windows-entry="terminal"]'), '6a-the-menu-is-open');
    g.relay.hold('answers');
    check(await click(here, '[role="menuitem"]:has([data-windows-entry="terminal"])'), '6b-terminal-pressed');
    check(await is(here, MENU, (s) => s !== null && s.busy) !== null && await gone(here, '[data-windows-entry="terminal"]', 3_000), '6-the-menu-is-closed-and-its-button-works', words(await at(here, MENU)));
    await inView(here, MENU);
    await here.shot(join(OUT, '6-a-terminal-opens.png'));
    g.relay.release();
    check(await is(here, MENU, (s) => s !== null && !s.busy, 30_000) !== null && !(await text(here, '[data-action-refused="terminal.open"]')), '6c-it-opened', words([await at(here, MENU), await text(here, '[data-action-refused="terminal.open"]')]));
    await uncover(g.viewer, here);

    // A FOLDER THAT IS NOT THERE: the wrong one is refused at the button, its own is taken.
    const EMPTY = `[data-empty-workspace="${ORCHARD}"]`, ROW = `[data-agent="${BIRCH}"]`, DOOR = '[data-action="locate-folder"]';
    const PICK = '[data-host-path-picker] [data-action="pick-path"]', PICKED = '[data-host-path-picker] [data-picked]', NO = '[data-action-refused="workspace.locate"]';
    const shown = (leaf) => until(async () => ((await text(here, PICKED)) ?? '').endsWith(leaf), 15_000);
    /** The folder that holds the others is picked for it: they are in it. */
    const refused = async (place, step, name) => {
        const LOCATE = `${place} ${DOOR}`;
        check(await is(here, LOCATE, (s) => s !== null && !s.busy, 60_000) !== null, `${step}a-it-says-that-the-folder-is-not-there`, await text(here, place));
        check(await click(here, LOCATE) && await shown('orchard-2') && await click(here, '[data-action="picker-up"]') && await until(async () => !((await text(here, PICKED)) ?? '').endsWith('orchard-2'), 10_000), `${step}b-the-folder-that-holds-the-others-is-shown`, await text(here, PICKED));
        check(works(await at(here, LOCATE)), `${step}c-the-button-works-while-a-folder-is-picked`, words(await at(here, LOCATE)));
        check(await click(here, PICK) && await has(here, NO, 20_000) && !(await at(here, LOCATE))?.busy, `${step}-why-not-is-said-at-the-button`, await text(here, NO));
        const seen = await atBoth(here, name, LOCATE, () => readable(here, NO, place));
        check(seen.every(reads), `${step}d-it-can-be-read-and-hides-nothing-of-its-row`, words(seen));
        check(await click(here, `${NO} [data-action="refusal-dismiss"]`) && await gone(here, NO), `${step}e-put-away`);
    };
    // Its agent is stopped, and those are listed on asking.
    check(await click(here, '[data-dashboard-filter="stopped"]') && await has(here, ROW), '7-CONTROL-the-stopped-are-listed');
    await refused(ROW, '7', '7-refused-on-an-agents-row');
    await refused(EMPTY, '8', '8-refused-without-agents');
    const LOCATE = `${EMPTY} ${DOOR}`;
    check(await click(here, LOCATE) && await shown('orchard-2'), '9a-again', await text(here, PICKED));
    g.relay.hold('answers');
    check(await click(here, PICK) && await gone(here, '[data-host-path-picker]') && works(await is(here, LOCATE, works)), '9-it-is-being-taken', words(await at(here, LOCATE)));
    await here.shot(join(OUT, '9-its-folder-is-taken.png'));
    g.relay.release();
    check(await gone(here, LOCATE, 30_000), '10-it-is-there-again', await text(here, EMPTY));
    await here.shot(join(OUT, '10-the-folder-is-there.png'));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
