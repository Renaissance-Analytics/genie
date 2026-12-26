#!/usr/bin/env node
/**
 * Tynn #1285, part 2d: the Dashboard answers at every button. Two real Genies over the relay, on a TEST MACHINE only; an agent of the
 * other machine asks through Genie's own question, and one of its workspaces' folders was moved away.
 *   node scripts/dashboard-buttons-cdp.mjs <out>
 * One state a picture:
 *   1 a question, an option picked     2 its Answer is being sent     3 answered: it is gone
 *   4 another one is put aside: Dismiss works     5 a terminal opens from the row: its menu works
 *   6 a folder that is not there     7 another workspace's folder was picked: why not     8 its own is being taken     9 it is there again
 * `### dashboard-buttons <check>=PASS|FAIL`, then `### dashboard-buttons=`.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/dashboard-buttons');
const ATLAS = `agent_${'a7'.repeat(16)}`, ORCHARD = 'orchard';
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
/** The question's row, opened under its agent's. */
async function opened(p, id) {
    const row = `[data-deck-item="${id}"]`, badge = `[data-agent="${ATLAS}"] [data-waiting-badge="question"]`;
    if (!(await until(() => p.evaluate((r, b) => document.querySelector(r) !== null || document.querySelector(b) !== null, row, badge), 60_000))) return null;
    if (!(await has(p, row, 2_000))) await click(p, badge);
    return await has(p, `${row} [data-question-option="Tonight"]`) ? row : null;
}

try {
    let moved = '', others = '';
    const g = live = await twoGenies({ out: OUT, say, grant: { cap: 'control', scope: ['host:all'] }, host: { agents: [{ id: ATLAS, name: 'atlas' }], seed: ({ runtime, temp, workspace }) => {
        asker = join(temp, 'genie-stub-codex-ask');
        others = dirname(workspace); moved = join(others, 'orchard-2');
        mkdirSync(moved, { recursive: true }); writeFileSync(join(moved, 'project.json'), JSON.stringify({ name: ORCHARD }));
        const list = join(runtime, 'workspaces.json'), settings = join(runtime, 'settings.json');
        writeFileSync(list, JSON.stringify([...JSON.parse(readFileSync(list, 'utf8')), { id: ORCHARD, path: join(others, ORCHARD) }]));
        // Folders are picked from here.
        writeFileSync(settings, JSON.stringify({ ...(existsSync(settings) ? JSON.parse(readFileSync(settings, 'utf8')) : {}), primary_workspace: moved }));
    } } });
    await g.host.start(); await g.viewer.start();
    const here = await g.connect(), there = g.host.page;
    await uncover(g.viewer, here);
    await closeWhatsNew((e) => here.evaluate(e));
    await here.evaluate(() => { window.location.hash = '#genie://dashboard'; return true; });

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

    // PUT ASIDE: the same, the other way round.
    const second = await asks(there, 'When should the export start?', first), two = second ? await opened(here, second) : null;
    if (check(two !== null, '4-CONTROL-another-question', second)) {
        g.relay.hold('answers');
        check(await click(here, DISMISS(two)), '4a-dismiss-pressed');
        check(works(await is(here, DISMISS(two), works)) && off(await at(here, SUBMIT(two))), '4-dismiss-works-and-answer-waits', words([await at(here, DISMISS(two)), await at(here, SUBMIT(two))]));
        await inView(here, DISMISS(two));
        await here.shot(join(OUT, '4-it-is-put-aside.png'));
        g.relay.release();
        check(await gone(here, two, 30_000), '4b-gone', await text(here, two));
    }

    // A TERMINAL FROM THE ROW: the menu closes, its button works.
    const MENU = `[data-agent="${ATLAS}"] [data-windows-menu]`;
    check(await click(here, MENU) && await has(here, '[data-windows-entry="terminal"]'), '5a-the-menu-is-open');
    g.relay.hold('answers');
    check(await click(here, '[role="menuitem"]:has([data-windows-entry="terminal"])'), '5b-terminal-pressed');
    check(await is(here, MENU, (s) => s !== null && s.busy) !== null && await gone(here, '[data-windows-entry="terminal"]', 3_000), '5-the-menu-is-closed-and-its-button-works', words(await at(here, MENU)));
    await inView(here, MENU);
    await here.shot(join(OUT, '5-a-terminal-opens.png'));
    g.relay.release();
    check(await is(here, MENU, (s) => s !== null && !s.busy, 30_000) !== null && !(await text(here, '[data-action-refused="terminal.open"]')), '5c-it-opened', words([await at(here, MENU), await text(here, '[data-action-refused="terminal.open"]')]));
    await uncover(g.viewer, here);

    // A FOLDER THAT IS NOT THERE: the wrong one is refused at the button, its own is taken.
    const LOCATE = `[data-empty-workspace="${ORCHARD}"] [data-action="locate-folder"]`, PICK = '[data-host-path-picker] [data-action="pick-path"]', PICKED = '[data-host-path-picker] [data-picked]', NO = '[data-action-refused="workspace.locate"]';
    const shown = (leaf) => until(async () => ((await text(here, PICKED)) ?? '').endsWith(leaf), 15_000);
    check(await is(here, LOCATE, (s) => s !== null && !s.busy, 60_000) !== null, '6-it-says-that-the-folder-is-not-there', await text(here, `[data-empty-workspace="${ORCHARD}"]`));
    await inView(here, LOCATE);
    await here.shot(join(OUT, '6-a-folder-is-not-there.png'));
    check(await click(here, LOCATE) && await shown('orchard-2') && await click(here, '[data-action="picker-up"]') && await until(async () => !((await text(here, PICKED)) ?? '').endsWith('orchard-2'), 10_000), '7a-the-folder-that-holds-both-is-shown', await text(here, PICKED));
    check(works(await at(here, LOCATE)), '7b-the-button-works-while-a-folder-is-picked', words(await at(here, LOCATE)));
    check(await click(here, PICK) && await has(here, NO, 20_000) && !(await at(here, LOCATE)).busy, '7-why-not-is-said-at-the-button', await text(here, NO));
    await here.shot(join(OUT, '7-another-workspace-is-in-it.png'));
    check(await click(here, LOCATE) && await gone(here, NO) && await shown('orchard-2'), '8a-again', await text(here, PICKED));
    g.relay.hold('answers');
    check(await click(here, PICK) && await gone(here, '[data-host-path-picker]') && works(await is(here, LOCATE, works)), '8-it-is-being-taken', words(await at(here, LOCATE)));
    await here.shot(join(OUT, '8-its-folder-is-taken.png'));
    g.relay.release();
    check(await gone(here, LOCATE, 30_000), '9-it-is-there-again', await text(here, `[data-empty-workspace="${ORCHARD}"]`));
    await here.shot(join(OUT, '9-the-folder-is-there.png'));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
