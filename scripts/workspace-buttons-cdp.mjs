#!/usr/bin/env node
/**
 * Tynn #1285, part 2d: every button of a workspace answers. Two real Genies over the relay, on a TEST MACHINE only: the window of one
 * drives the workspaces of the other, over a line whose answers are held back while a picture is taken.
 *   node scripts/workspace-buttons-cdp.mjs <out>
 * One state a picture:
 *   1 a colour is being saved     2 a setting is     3 a colour that was refused     4 a new tab is being saved     5 it is open
 *   6 a terminal opens from the header     7 a folder is looked at for a move     8 the move begins     9 it is moved
 *   10 it is being hibernated     10c its page then, with who left a handoff     11 it is being woken from the sidebar     12 it is being removed     13 it is gone
 *   14 a terminal opens from an agent's row in the sidebar
 *   15 of two with the same name, the first is hibernated: its own page, never the other one
 * 3, 10c and 11 also at 1024, where the sidebar is its icons.
 * `### workspace-buttons <check>=PASS|FAIL`, then `### workspace-buttons=`.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/workspace-buttons');
const ATLAS = `agent_${'a7'.repeat(16)}`, BIRCH = `agent_${'b1'.repeat(16)}`, NOVA = `agent_${'c2'.repeat(16)}`, KESTREL = `agent_${'d3'.repeat(16)}`, ORCHARD = 'orchard', MEADOW = 'meadow', TWINS = ['east', 'west'];
const failures = [];
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### workspace-buttons ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### workspace-buttons=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-16-min-cap'); void over(); }, 16 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

const inView = (p, selector) => p.evaluate(async (sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 300)); return true; }, selector);
/** A button: whether it works, and whether it can be pressed. `null`: it is not there. */
const at = (p, sel) => p.evaluate((s) => { const b = document.querySelector(s); return b ? { busy: b.getAttribute('aria-busy') === 'true', off: b.disabled === true, says: b.textContent } : null; }, sel);
const is = (p, sel, want, ms = 10_000) => until(async () => { const s = await at(p, sel); return want(s) ? s ?? true : null; }, ms, 100);
const works = (s) => s !== null && s.busy && s.off, free = (s) => s !== null && !s.off && !s.busy;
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
/** A press whose answers are held back until what it gives is called: `seen` is there meanwhile. */
async function whileHeld(g, p, name, selector, seen) {
    g.relay.hold('answers');
    const pressed = await click(p, selector), there = pressed && await seen();
    check(!!there, name, `pressed ${pressed}  ${words(await at(p, selector))}`);
    return () => { g.relay.release(); };
}

try {
    let folder = '', others = '', marks = '';
    const g = live = await twoGenies({ out: OUT, say, grant: { cap: 'control', scope: ['host:all'] }, host: { agents: [{ id: ATLAS, name: 'atlas' }, ...[[BIRCH, 'birch'], [NOVA, 'nova'], [KESTREL, 'kestrel']].map(([id, name]) => ({ id, name, workspaceId: MEADOW }))], seed: ({ runtime, temp, workspace }) => {
        marks = join(temp, 'genie-stub-codex-');
        others = dirname(workspace); folder = join(others, ORCHARD);
        for (const name of [ORCHARD, MEADOW]) { mkdirSync(join(others, name), { recursive: true }); writeFileSync(join(others, name, 'project.json'), JSON.stringify({ name })); }
        for (const name of TWINS) { mkdirSync(join(others, name), { recursive: true }); writeFileSync(join(others, name, 'project.json'), JSON.stringify({ name: 'harbour' })); }
        mkdirSync(join(others, 'archive'), { recursive: true });
        const list = join(runtime, 'workspaces.json');
        writeFileSync(list, JSON.stringify([...JSON.parse(readFileSync(list, 'utf8')), { id: ORCHARD, path: folder }, { id: MEADOW, path: join(others, MEADOW) }, ...TWINS.map((id) => ({ id, path: join(others, id) }))]));
    } } });
    await g.host.start(); await g.viewer.start();
    const here = await g.connect();
    await uncover(g.viewer, here);
    await closeWhatsNew((e) => here.evaluate(e));
    const go = (to) => here.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://${to}`);
    const attr = (sel, name) => here.evaluate((s, n) => document.querySelector(s)?.getAttribute(n) ?? null, sel, name);
    const SAVING = '[data-choice-saving]', SETTINGS = '[data-workspace-settings]';

    // ITS SETTINGS: "Saving…" until the workspace shows it.
    await go(`workspace/${ORCHARD}?view=settings`);
    const COLOUR = '[data-ws-color-option="#059669"]', OTHER = '[data-ws-color-option="#c026d3"]', SWITCH = '[data-ws-setting="app_inbox"] [role="switch"]';
    if (!check(await has(here, `${SETTINGS} ${COLOUR}`, 60_000) && await has(here, SWITCH), '0-CONTROL-the-settings-are-there')) throw new Error('no settings to change');
    let on = await whileHeld(g, here, '1-a-colour-is-being-saved', COLOUR, () => has(here, SAVING));
    check((await at(here, OTHER))?.off === true, '1b-another-one-waits', words(await at(here, OTHER)));
    await here.shot(join(OUT, '1-a-colour-is-saved.png')); on();
    check(await until(async () => await attr(COLOUR, 'aria-pressed') === 'true', 30_000) && await gone(here, SAVING), '1c-it-shows-once-the-workspace-has-it', await attr(COLOUR, 'aria-pressed'));
    const was = await attr(SWITCH, 'aria-checked');
    on = await whileHeld(g, here, '2-a-setting-is-being-saved', SWITCH, () => has(here, `[data-ws-setting="app_inbox"] ${SAVING}`));
    check(await attr(SWITCH, 'aria-checked') === was, '2b-the-switch-shows-what-the-workspace-has', await attr(SWITCH, 'aria-checked'));
    await inView(here, SWITCH); await here.shot(join(OUT, '2-a-setting-is-saved.png')); on();
    check(await until(async () => await attr(SWITCH, 'aria-checked') !== was, 30_000) && await gone(here, SAVING), '2c-it-is-saved', await attr(SWITCH, 'aria-checked'));

    // A NO: its file cannot be read there, so the colour stays what it was.
    const file = join(folder, 'project.json'), kept = readFileSync(file, 'utf8'), NO = '[data-action-refused="workspace.setting"]';
    rmSync(file); mkdirSync(file);
    check(await click(here, OTHER) && await has(here, NO, 20_000) && !(await has(here, SAVING, 500)) && await attr(COLOUR, 'aria-pressed') === 'true', '3-why-not-is-said-at-the-colours', await text(here, NO));
    const seen = await atBoth(here, '3-a-colour-that-was-refused', COLOUR, () => here.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { fits: b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight && e.scrollWidth <= e.clientWidth + 1, says: e.innerText.trim() }; }, NO));
    check(seen.every((s) => s?.fits === true && s.says.length > 10), '3b-it-can-be-read-at-both-widths', words(seen));
    check(await click(here, `${NO} [data-action="refusal-dismiss"]`) && await gone(here, NO), '3c-put-away');
    rmSync(file, { recursive: true }); writeFileSync(file, kept);

    // A NEW TAB opens once it is saved; a terminal from the header.
    const ADD = '[data-workspace-tab="add"]', TERMINAL = '[data-action="open-scratch-terminal"]';
    await go(`workspace/${ORCHARD}`);
    on = await whileHeld(g, here, '4-a-new-tab-is-being-saved', ADD, () => is(here, ADD, works));
    check(!(await has(here, '[data-workspace-tab^="tab:"]', 500)), '4b-it-is-not-shown-before-it-is-there');
    await here.shot(join(OUT, '4-a-new-tab-is-saved.png')); on();
    check(await has(here, '[data-workspace-tab^="tab:"]', 30_000) && await has(here, '[data-workspace-tab^="tab:"][aria-selected="true"]', 10_000) && await is(here, ADD, free, 20_000) !== null, '5-it-is-open', await here.evaluate(() => window.location.hash));
    await here.shot(join(OUT, '5-the-new-tab.png'));
    on = await whileHeld(g, here, '6-a-terminal-opens-from-the-header', TERMINAL, () => is(here, TERMINAL, works));
    await here.shot(join(OUT, '6-a-terminal-opens.png')); on();
    check(await is(here, TERMINAL, free, 30_000) !== null && !(await text(here, '[data-action-refused]')), '6b-it-opened', words([await at(here, TERMINAL), await text(here, '[data-action-refused]')]));
    await uncover(g.viewer, here);

    // IT IS MOVED: Enter looks at the folder, Move works until the host has begun.
    const CHECK = '[data-action="move-check"]', MOVE = '[data-action="move-confirm"]', TO = join(others, 'archive');
    await go(`workspace/${ORCHARD}?view=settings`);
    check(await click(here, '[data-action="ws-move-open"]') && await click(here, '[data-move-destination]'), '7a-the-dialog-is-open');
    await here.send('Input.insertText', { text: TO });
    check(await is(here, CHECK, free) !== null, '7b-a-folder-is-typed', await here.evaluate(() => document.querySelector('[data-move-destination]')?.value ?? null));
    on = await whileHeld(g, here, '7-the-folder-is-looked-at', CHECK, () => is(here, CHECK, works));
    await here.shot(join(OUT, '7-a-folder-is-looked-at.png')); on();
    check(await has(here, '[data-move-target]', 30_000) && await is(here, MOVE, free) !== null, '7c-what-was-found', await text(here, '[data-move-target]'));
    on = await whileHeld(g, here, '8-the-move-begins', MOVE, () => is(here, MOVE, works));
    await here.shot(join(OUT, '8-the-move-begins.png')); on();
    check(await has(here, '[data-move-done]', 120_000) && existsSync(join(TO, ORCHARD, 'project.json')), '9-it-is-moved', await text(here, '[data-move-dialog]'));
    await here.shot(join(OUT, '9-it-is-moved.png'));
    check(await click(here, '[data-action="move-close"]'), '9b-closed');

    // HIBERNATED, AND WOKEN FROM THE SIDEBAR.
    const HIBERNATE = '[data-action="hibernate"]', ROW = `[data-workspace="${MEADOW}"]`, ASLEEP = `${ROW}[data-asleep]`;
    // Three agents run there: two leave a handoff when they are asked, one is in the middle of its work and does not.
    const there = g.host.page, PAGE = '[data-surface="workspace-hibernated"]', SAID = `${PAGE} [data-hibernate-said]`;
    const states = () => there.evaluate((ids) => (window.genieTest ?? window.genie).snapshot().then((s) => ids.map((id) => s.agents.find((a) => a.id === id)?.state ?? null)), [BIRCH, NOVA, KESTREL]);
    const begin = (id) => there.evaluate((agent) => (window.genieTest ?? window.genie).prompt(agent, 'Go on with the import.').then((r) => JSON.stringify(r)), id);
    writeFileSync(`${marks}handoff`, JSON.stringify({ owner: process.pid }));
    writeFileSync(`${marks}measure`, JSON.stringify({ owner: process.pid, rows: 0, rate: 1 }));
    await begin(KESTREL);
    const busy = await until(async () => (await states())[2] === 'working', 60_000);
    rmSync(`${marks}measure`);
    for (const id of [BIRCH, NOVA]) await begin(id);
    const handed = () => (existsSync(`${marks}handoff.result`) ? readFileSync(`${marks}handoff.result`, 'utf8') : '');
    check(busy && await until(async () => handed().split('tools/call 200').length > 2 && (await states()).slice(0, 2).every((s) => s === 'idle'), 60_000), '10-CONTROL-two-are-idle-and-one-works', `${words(await states())} ${handed().slice(-300)}`);
    await go(`workspace/${MEADOW}?view=settings`);
    on = await whileHeld(g, here, '10-it-is-being-hibernated', HIBERNATE, () => is(here, HIBERNATE, works));
    await inView(here, HIBERNATE); await here.shot(join(OUT, '10-it-is-hibernated.png')); on();
    check(await has(here, SAID, 60_000), '10c-its-page-says-who-left-a-handoff', `${await text(here, PAGE)}  ${await here.evaluate(() => window.location.hash)}`);
    const whole = await text(here, PAGE) ?? '';
    check(whole.includes('meadow is hibernated. Nothing starts here until you wake it.') && whole.includes('Handoffs from birch and nova. None from kestrel.') && !whole.includes('agent_'), '10d-by-their-names', whole);
    const fits = await atBoth(here, '10c-its-page', PAGE, () => here.evaluate((s) => { const page = document.querySelector(s); return page !== null && page.scrollWidth <= page.clientWidth && [...page.querySelectorAll('p, button')].every((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.left >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight; }) && page.querySelectorAll('button').length === 2; }, PAGE));
    check(fits.every(Boolean), '10e-all-of-it-is-there-at-both-widths', words(fits));
    check(await until(async () => await has(here, ASLEEP, 500) || (await click(here, '[data-rail-tool="hibernated"][data-toggle-asleep="show"]', 3_000) && await has(here, ASLEEP, 3_000)), 60_000), '10b-its-row-in-the-sidebar-says-so', await text(here, ROW));
    await go('dashboard');
    on = await whileHeld(g, here, '11-it-is-being-woken', ASLEEP, () => has(here, `${ASLEEP}[aria-busy="true"]`));
    const icons = await atBoth(here, '11-it-is-woken-from-the-sidebar', ASLEEP, () => here.evaluate((s) => { const e = document.querySelector(s); return { busy: e?.getAttribute('aria-busy') === 'true', turns: e?.querySelector('.animate-spin') !== null, icons: document.querySelector('[data-rail="collapsed"]') !== null }; }, ASLEEP));
    check(icons.every((s) => s.busy && s.turns) && icons[1]?.icons === true, '11b-on-the-whole-sidebar-and-on-its-icons', words(icons)); on();
    check(await gone(here, ASLEEP, 60_000) && await has(here, '[data-workspace-tab="home"]', 20_000), '11c-it-is-awake-and-open', await here.evaluate(() => window.location.hash));

    // REMOVED: Cancel stays free while it is.
    const ASK = '[data-action="remove-workspace"]', REMOVE = '[data-action="confirm-remove"]', CANCEL = '[data-action="cancel-remove"]';
    await go(`workspace/${MEADOW}`);
    check(await click(here, ASK) && await has(here, REMOVE), '12a-it-asks-first');
    on = await whileHeld(g, here, '12-it-is-being-removed', REMOVE, () => is(here, REMOVE, works));
    check(free(await at(here, CANCEL)), '12b-cancel-is-free', words(await at(here, CANCEL)));
    await here.shot(join(OUT, '12-it-is-removed.png')); on();
    check(await gone(here, ROW, 60_000) && existsSync(join(others, MEADOW, 'project.json')), '13-it-is-gone-and-its-folder-is-not', await text(here, '[data-rail]'));
    await here.shot(join(OUT, '13-it-is-gone.png'));

    // FROM AN AGENT'S ROW IN THE SIDEBAR.
    const DOOR = `[data-agent-open-terminal="${ATLAS}"]`;
    // Its agent stopped when its workspace moved; the sidebar lists the stopped ones when the Dashboard does.
    await go('dashboard');
    check(await click(here, '[data-dashboard-filter="stopped"]') && await click(here, '[data-rail-view="agents"]') && await has(here, DOOR), '14a-the-agents-are-listed');
    on = await whileHeld(g, here, '14-a-terminal-opens-from-its-row', DOOR, () => is(here, DOOR, works));
    await here.shot(join(OUT, '14-a-terminal-opens-from-a-row.png')); on();
    check(await is(here, DOOR, free, 30_000) !== null && !(await text(here, '[data-action-refused]')), '14b-it-opened', words([await at(here, DOOR), await text(here, '[data-action-refused]')]));

    // TWO OF THE SAME NAME: this window is on the first one's Settings, the other machine's own window on the second's.
    const place = (p) => p.evaluate(() => ({ hash: window.location.hash.slice(1), workspace: document.querySelector('[data-surface="workspace"]')?.getAttribute('data-workspace') ?? null }));
    const settles = (p, id) => until(async () => { const s = await place(p); return s.workspace === id && s.hash.endsWith('/settings') && !s.hash.includes(id) ? s : null; }, 30_000);
    await go(`workspace/${TWINS[0]}?view=settings`);
    await there.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://workspace/${TWINS[1]}?view=settings`);
    const first = await settles(here, TWINS[0]), second = await settles(there, TWINS[1]);
    check(first?.hash.endsWith('/harbour/settings') && second?.hash.endsWith('/harbour-2/settings'), '15-CONTROL-each-has-its-own-address', words([first, second]));
    check(await click(here, HIBERNATE) && await has(here, PAGE, 60_000), '15-the-first-is-hibernated', words(await place(here)));
    const after = await place(here), beside = await place(there);
    check(after.workspace === null && after.hash === first?.hash, '15b-this-window-is-on-its-page-and-not-on-the-other-one', words(after));
    check(beside.workspace === TWINS[1] && beside.hash === second?.hash, '15c-the-other-window-stays-on-the-second', words(beside));
    await here.shot(join(OUT, '15-the-first-of-two-is-hibernated.png'));
    check(await click(here, '[data-action="wake-from-page"]') && await until(async () => (await place(here)).workspace === TWINS[0], 60_000), '15d-woken-it-is-the-first-again', words(await place(here)));
    check((await place(here)).hash.includes('/harbour/') && (await place(there)).hash === second?.hash && (await place(there)).workspace === TWINS[1], '15e-and-no-address-has-moved', words([await place(here), await place(there)]));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
