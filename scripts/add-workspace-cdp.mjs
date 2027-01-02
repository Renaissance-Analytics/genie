#!/usr/bin/env node
/**
 * Tynn #1285, part 2d: adding a workspace, a designed tab and a workspace's agent files show what they do. Two real Genies over the
 * relay, on a TEST MACHINE only: the window of one adds workspaces on the other, over a line whose answers are held back while a
 * picture is taken.
 *   node scripts/add-workspace-cdp.mjs <out>
 * One state a picture:
 *   1 a folder is read, at its card     2 why it could not be     3 a new workspace is made     4 it is refused
 *   5 closed while it is made: nothing opens     6 ...and one that failed is said in the window
 *   7 an existing workspace is added     8 one is built from a plain folder
 *   9 another grid is being saved     10 a tab is being removed     11 the agent files are synced
 *   12 the line is lost while one is made: nobody says that it was not added
 *   13 a notice with a long reason: whole or to scroll, beside the chat and its input
 * 1, 2, 3, 6, 8 and 13 also at 1024.
 * `### add-workspace <check>=PASS|FAIL`, then `### add-workspace=`.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/add-workspace');
const failures = [];
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### add-workspace ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### add-workspace=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-18-min-cap'); void over(); }, 18 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

/** A button: whether it works, and whether it can be pressed. `null`: it is not there. */
const at = (p, sel) => p.evaluate((s) => { const b = document.querySelector(s); return b ? { busy: b.getAttribute('aria-busy') === 'true', off: b.matches(':disabled'), says: b.innerText.replace(/\s+/g, ' ').trim() } : null; }, sel);
const is = (p, sel, want, ms = 10_000) => until(async () => { const s = await at(p, sel); return want(s) ? s ?? true : null; }, ms, 100);
const works = (s) => s !== null && s.busy && s.off, free = (s) => s !== null && !s.off && !s.busy;
/** Back after the line was lost, the window is let in again at the host's own screen. */
const letIn = (g) => g.host.page.evaluate(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (!b || b.disabled) return false; b.click(); return true; });
/** Wide and at 1024: a picture of each, and what `look` finds there. */
async function atBoth(p, name, look) {
    const seen = [];
    for (const [width, height] of [[1440, 900], [1024, 768]]) {
        await p.size(width, height); await new Promise((r) => setTimeout(r, 700));
        seen.push(await look()); await p.shot(join(OUT, `${name}-${width}.png`));
    }
    await p.size(1440, 900); await new Promise((r) => setTimeout(r, 700));
    return seen;
}
/** All of it in the window, and nothing in it cut off. */
const fits = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { fits: b.width > 0 && b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight && e.scrollWidth <= e.clientWidth + 1, says: e.innerText.replace(/\s+/g, ' ').trim() }; }, sel);
/** A press whose answers are held back until what it gives is called: `seen` is there meanwhile. */
async function whileHeld(g, p, name, selector, seen) {
    g.relay.hold('answers');
    const pressed = await click(p, selector), there = pressed && await seen();
    check(!!there, name, `pressed ${pressed}  ${words(await at(p, selector))}`);
    return () => { g.relay.release(); };
}

try {
    let others = '', sample = '', deep = '';
    const g = live = await twoGenies({ out: OUT, say, grant: { cap: 'control', scope: ['host:all'] }, host: { agents: [{ id: `agent_${'a7'.repeat(16)}`, name: 'atlas' }], seed: ({ workspace }) => {
        sample = workspace; others = join(dirname(workspace), 'projects');
        mkdirSync(others, { recursive: true });
        // A plain folder with notes, a workspace that is not in Genie, a folder that goes away, and one that stands in the way.
        mkdirSync(join(others, 'recipes', 'docs'), { recursive: true }); writeFileSync(join(others, 'recipes', 'docs', 'plan.md'), '# Plan\n');
        mkdirSync(join(others, 'ready.agi'), { recursive: true }); writeFileSync(join(others, 'ready.agi', 'project.json'), JSON.stringify({ name: 'ready' }));
        mkdirSync(join(others, 'leaves'), { recursive: true });
        mkdirSync(join(others, 'taken.agi'), { recursive: true }); writeFileSync(join(others, 'taken.agi', 'mine.txt'), 'mine');
        // As deep as a path may be on both systems.
        deep = others; while (deep.length < 190) deep = join(deep, 'a-folder-with-a-rather-long-name');
        mkdirSync(join(deep, 'taken.agi'), { recursive: true }); writeFileSync(join(deep, 'taken.agi', 'mine.txt'), 'mine');
    } } });
    await g.host.start(); await g.viewer.start();
    const here = await g.connect(), there = g.host.page;
    await uncover(g.viewer, here);
    await closeWhatsNew((e) => here.evaluate(e));
    const go = (to) => here.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://${to}`);
    const hash = () => here.evaluate(() => window.location.hash);
    const act = (action) => there.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => true), action);
    /** In the place of what is there: a refused try keeps its name. */
    const type = async (sel, value) => { await click(here, sel); await here.evaluate((s) => { document.querySelector(s).select(); return true; }, sel); await here.send('Input.insertText', { text: value }); };
    const listed = (id, ms = 60_000) => has(here, `[data-rail] [data-workspace="${id}"]`, ms);
    const ADD = '[data-rail-tool="add-workspace"]', CARD = '[data-add-source="existing"]', PICK = '[data-host-path-picker] [data-action="pick-path"]', REFUSED = '[data-action-refused="workspace.read-source"]';
    const NEW = '[data-add-source="new"]', NAME = '[data-field="workspace-name"]', CREATE = '[data-action="create-workspace"]', LEAVE = '[data-action="cancel-add"]', GOES_ON = '[data-add-goes-on]', WHY = '[data-add-error]';
    /** Where the folder dialogs open, and where a new workspace lands. */
    const startsAt = async (folder) => { await act({ kind: 'settings.set', key: 'primary_workspace', value: folder }); await new Promise((r) => setTimeout(r, 1500)); };
    /** The card, and the dialog with that folder in it: Choose is next. */
    const chosen = async (folder) => {
        await startsAt(folder); await go('dashboard');
        if (!(await has(here, CARD, 500))) await click(here, ADD);
        return await click(here, CARD) && Boolean(await until(async () => (await text(here, '[data-host-path-picker] [data-picked]'))?.endsWith(basename(folder)), 30_000)) && await is(here, PICK, free) !== null;
    };

    // OPEN EXISTING FOLDER: its card says that the folder is read, and why not.
    if (!check(await has(here, ADD, 60_000) && await chosen(join(others, 'leaves')), '0-CONTROL-the-folder-dialog-is-there', await text(here, '[data-picked]'))) throw new Error('nothing to choose from');
    rmSync(join(others, 'leaves'), { recursive: true });
    let on = await whileHeld(g, here, '1-the-folder-is-read', PICK, () => is(here, CARD, works));
    const reads = await atBoth(here, '1-a-folder-is-read', () => fits(here, CARD));
    check(reads.every((s) => s?.fits && s.says.includes('Open existing folder') && s.says.includes('Reading the folder…')), '1b-the-card-stays-itself-at-both-widths', words(reads)); on();
    check(await has(here, REFUSED, 30_000) && await is(here, CARD, free) !== null, '2-why-not-is-said-at-the-card', await text(here, REFUSED));
    const no = await atBoth(here, '2-a-folder-that-could-not-be-read', () => fits(here, REFUSED));
    check(no.every((s) => s?.fits && s.says.includes('does not exist')), '2b-it-can-be-read-at-both-widths', words(no));
    check(await click(here, `${REFUSED} [data-action="refusal-dismiss"]`) && await gone(here, REFUSED), '2c-put-away');

    // NEW WORKSPACE: made, refused, and closed while it is made.
    await startsAt(others);
    const form = async (name) => { await go('dashboard'); if (!(await has(here, NEW, 1_000))) await click(here, ADD); return await click(here, NEW) && (await type(NAME, name), await is(here, CREATE, free) !== null); };
    check(await form('orchard'), '3a-CONTROL-the-form-is-filled', await text(here, '[data-lands-at]'));
    on = await whileHeld(g, here, '3-a-workspace-is-made', CREATE, () => is(here, CREATE, works));
    const during = [await at(here, NAME), await at(here, LEAVE), await text(here, GOES_ON), await at(here, CREATE)];
    check(during[0]?.off && !during[1]?.off && during[1]?.says === 'Close' && during[2] !== null && during[3]?.says === 'Creating the workspace…', '3b-the-form-waits-and-can-be-closed', words(during));
    const makes = await atBoth(here, '3-a-workspace-is-made', () => fits(here, GOES_ON));
    check(makes.every((s) => s?.fits && s.says.startsWith('You can close this.')), '3d-the-line-can-be-read-at-both-widths', words(makes)); on();
    check(await gone(here, '[data-new-workspace]', 60_000) && await listed('orchard') && (await hash()).includes('orchard') && existsSync(join(others, 'orchard.agi', 'project.json')), '3c-it-is-there-and-open', await hash());
    check(await form('taken') && await click(here, CREATE) && await has(here, WHY, 30_000) && await is(here, CREATE, free) !== null && !(await has(here, '[data-action-refused]', 500)), '4-a-no-is-said-in-the-form-once', await text(here, WHY));
    await here.shot(join(OUT, '4-a-workspace-that-was-refused.png'));
    check(await click(here, LEAVE) && await has(here, CARD), '4b-cancel-goes-back');

    check(await form('meadow'), '5a-CONTROL-the-form-is-filled');
    on = await whileHeld(g, here, '5-another-one-is-made', CREATE, () => is(here, CREATE, works));
    check(await click(here, LEAVE) && await gone(here, '[data-new-workspace]'), '5b-it-is-closed-meanwhile');
    const before = await hash(); on();
    check(await listed('meadow') && await hash() === before && !(await has(here, '[data-new-workspace], [data-add-workspace-source]', 500)), '5c-it-is-in-the-sidebar-and-nothing-opened', words([before, await hash()]));
    await here.shot(join(OUT, '5-closed-while-it-was-made.png'));
    const SAID = '[data-alert-toast]';
    check(await form('taken'), '6a-CONTROL-the-form-is-filled');
    on = await whileHeld(g, here, '6-one-that-will-fail', CREATE, () => is(here, CREATE, works));
    check(await click(here, LEAVE) && await gone(here, '[data-new-workspace]'), '6b-it-is-closed-meanwhile'); on();
    check(await until(async () => (await text(here, SAID))?.includes('The workspace was not added'), 30_000) && (await text(here, SAID)).includes('is not empty'), '6c-why-is-said-in-the-window', await text(here, SAID));
    await new Promise((r) => setTimeout(r, 12_000));
    const stays = await atBoth(here, '6-closed-and-not-added', () => fits(here, SAID));
    check(stays.every((s) => s?.fits && s.says.includes('The workspace was not added')), '6d-it-is-still-there-after-12-seconds', words(stays));
    check(await click(here, `${SAID} [data-alert-toast-dismiss]`) && await gone(here, SAID), '6e-gone-with-its-close-button');

    // A LONG REASON, in a notice that stays: all of it can be read, and it lies on neither the chat nor its input.
    await startsAt(deep);
    check(await form('taken'), '13a-CONTROL-the-form-is-filled');
    on = await whileHeld(g, here, '13-one-that-will-fail-in-a-deep-folder', CREATE, () => is(here, CREATE, works));
    check(await click(here, LEAVE) && await gone(here, '[data-new-workspace]'), '13b-it-is-closed-meanwhile'); on();
    check(await has(here, SAID, 30_000), '13c-it-is-said');
    const beside = () => here.evaluate((s) => {
        const t = document.querySelector(s), body = t?.querySelector('p + p'); if (!t || !body) return null;
        const box = (e) => e.getBoundingClientRect(), a = box(t), over = (e) => { const b = box(e); return b.width > 0 && b.height > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; };
        const close = box(t.querySelector('[data-alert-toast-dismiss]'));
        return { inside: a.left >= 0 && a.top >= 0 && a.right <= window.innerWidth && a.bottom <= window.innerHeight, closable: close.width > 0 && close.right <= a.right && close.bottom <= a.bottom,
            readable: body.scrollWidth <= body.clientWidth + 1 && (body.scrollHeight <= body.clientHeight + 1 || getComputedStyle(body).overflowY === 'auto'), whole: body.textContent.endsWith('or use Open existing folder on it.'),
            chat: document.querySelector('[data-chat="pinned"]')?.getAttribute('data-chat-place') ?? null, covers: [...document.querySelectorAll('[data-chat="pinned"], [data-chat-composer]')].filter(over).length, says: body.textContent.length };
    }, SAID);
    const long = await atBoth(here, '13-a-long-reason', beside);
    check(long.every((s) => s?.inside && s.closable && s.readable && s.whole && s.covers === 0 && s.says > 250), '13d-whole-and-beside-the-chat-at-both-widths', words(long));
    check(await click(here, `${SAID} [data-alert-toast-dismiss]`) && await gone(here, SAID), '13e-gone-with-its-close-button');
    await startsAt(others);

    // THE SET-UP: a workspace as it is, and one built from a plain folder.
    const EXISTING = '[data-action="add-existing"]', BUILD = '[data-action="build-workspace"]', NEXT = '[data-action="wizard-next"]';
    check(await chosen(join(others, 'ready.agi')) && await click(here, PICK) && await is(here, EXISTING, free, 30_000) !== null, '7a-CONTROL-it-is-a-workspace-already', await text(here, '[data-wizard-existing]'));
    on = await whileHeld(g, here, '7-it-is-added', EXISTING, () => is(here, EXISTING, works));
    check((await at(here, EXISTING))?.says === 'Adding the workspace…' && (await at(here, LEAVE))?.off === false, '7b-it-says-so-and-can-be-closed', words([await at(here, EXISTING), await at(here, LEAVE)]));
    await here.shot(join(OUT, '7-an-existing-workspace-is-added.png')); on();
    check(await listed('ready') && await gone(here, '[data-wizard-existing]') && (await hash()).includes('ready'), '7c-it-is-there-and-open', await hash());
    // Brought in from its folder; the new one lands beside it.
    const recipes = await chosen(join(others, 'recipes')); await startsAt(others);
    check(recipes && await click(here, PICK) && await click(here, NEXT) && await click(here, NEXT) && await click(here, NEXT) && await is(here, BUILD, free, 15_000) !== null, '8a-CONTROL-the-last-step', words([await at(here, BUILD), await text(here, '[data-plan-problem]')]));
    on = await whileHeld(g, here, '8-it-is-built', BUILD, () => is(here, BUILD, works));
    const built = [await at(here, BUILD), await at(here, NAME), await at(here, '[data-action="wizard-back"]'), await at(here, LEAVE)];
    check(built[0]?.says === 'Building the workspace…' && built[1]?.off && built[2]?.off && !built[3]?.off, '8b-its-steps-wait-and-it-can-be-closed', words(built));
    const lines = await atBoth(here, '8-a-workspace-is-built', () => fits(here, GOES_ON));
    check(lines.every((s) => s?.fits && s.says.startsWith('You can close this.')), '8d-the-line-can-be-read-at-both-widths', words(lines)); on();
    check(await gone(here, '[data-wizard-steps]', 90_000) && await listed('recipes') && (await hash()).includes('recipes'), '8c-it-is-there-and-open', `${await hash()} ${await text(here, WHY)}`);

    // A TAB YOU DESIGNED: another grid, and Remove.
    const SAVING = '[data-designer-bar] [data-choice-saving]', GRID = '[data-layout-option="grid-2x2"]', REMOVE = '[data-action="remove-tab"]';
    const cells = () => here.evaluate(() => document.querySelectorAll('[data-cell]').length);
    await go('workspace/orchard');
    check(await click(here, '[data-workspace-tab="add"]') && await is(here, GRID, free, 30_000) !== null && await cells() === 1, '9a-CONTROL-a-new-tab', `${await cells()}`);
    on = await whileHeld(g, here, '9-another-grid-is-being-saved', GRID, () => has(here, SAVING));
    check((await at(here, GRID))?.off && (await at(here, REMOVE))?.off && await cells() === 1, '9b-nothing-else-can-be-changed-yet', words([await at(here, REMOVE), await cells()]));
    await here.shot(join(OUT, '9-another-grid-is-saved.png')); on();
    check(await until(async () => await cells() === 4, 30_000) && await gone(here, SAVING) && await is(here, REMOVE, free) !== null, '9c-it-is-there', `${await cells()}`);
    on = await whileHeld(g, here, '10-the-tab-is-being-removed', REMOVE, () => has(here, SAVING));
    check(await cells() === 4, '10b-it-stays-until-it-is-gone'); await here.shot(join(OUT, '10-a-tab-is-removed.png')); on();
    // The answer opens the dashboard; the list without the tab comes over the line on its own, a moment later.
    const home = await has(here, '[data-workspace-tab="home"][aria-selected="true"]', 30_000), homeAt = Date.now(), missing = await has(here, '[data-designed-tab-missing]', 1);
    check(home && !missing && await gone(here, '[data-workspace-tab^="tab:"]', 5_000), '10c-gone-and-on-the-dashboard', `${await hash()} ${JSON.stringify({ home, missing })} the tab left ${Date.now() - homeAt} ms after`);

    // ITS AGENT FILES, in a workspace that is trusted.
    const SYNC = '[data-action="ws-sync-agent-files"]', STATE = '[data-ws-agent-files]';
    await act({ kind: 'workspace.trust', workspaceId: WORKSPACE, workspacePath: sample });
    await go(`workspace/${WORKSPACE}?view=settings`);
    check(await is(here, SYNC, free, 30_000) !== null, '11a-CONTROL-sync-now-can-be-pressed', words([await at(here, SYNC), await text(here, STATE)]));
    on = await whileHeld(g, here, '11-they-are-synced', SYNC, () => is(here, SYNC, works));
    check((await at(here, SYNC))?.says === 'Syncing…', '11b-it-says-so', words(await at(here, SYNC)));
    await here.shot(join(OUT, '11-agent-files-are-synced.png')); on();
    check(await is(here, SYNC, free, 30_000) !== null && await until(async () => (await text(here, STATE))?.includes('by you'), 20_000), '11c-by-you', await text(here, STATE));

    // THE LINE IS LOST while one is made, its dialog closed: the host goes on, and that is no "no".
    await startsAt(others);
    check(await form('harbor'), '12a-CONTROL-the-form-is-filled');
    await whileHeld(g, here, '12-one-more-is-made', CREATE, () => is(here, CREATE, works));
    check(await click(here, LEAVE) && await gone(here, '[data-new-workspace]') && await until(() => existsSync(join(others, 'harbor.agi', 'project.json')), 60_000), '12b-closed-and-the-host-goes-on');
    g.relay.drop();
    const lost = await until(async () => { await letIn(g); const t = await text(here, SAID); return t?.includes('No answer about harbor') ? t : null; }, 90_000, 500);
    check(lost?.includes('Look in the sidebar before you try again.') && !lost.includes('was not added'), '12c-no-answer-is-not-a-no', lost ?? await text(here, SAID));
    await here.shot(join(OUT, '12-no-answer-came.png'));
    check(await listed('harbor', 90_000), '12d-and-it-was-added');
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
