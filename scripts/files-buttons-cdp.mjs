#!/usr/bin/env node
/**
 * Tynn #1285, part 2d: the file panel shows what it does. A real Genie in its own window, on a TEST MACHINE only; its genie-host is
 * held still for the moment a picture is taken, so that no answer has come yet.
 *   node scripts/files-buttons-cdp.mjs <out>
 * One state a picture:
 *   1 a file is read     2 it is saved, and typed in meanwhile     3 why it was not saved
 *   4 "Keep mine" over what another program wrote     5 Show diff     6 a file is made, in its dialog
 *   7 the dialog closed meanwhile: said over the tabs     8 ...and one that was refused, with a long name
 *   9 the changed files, with one number at the top and at the foot
 * 1, 3, 7, 8 and 9 also at 1024.
 * `### files-buttons <check>=PASS|FAIL`, then `### files-buttons=`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { hold } from './hold-still.mjs';
import { twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/files-buttons');
const failures = [];
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### files-buttons ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };

let live = null, still = null;
const over = async () => {
    const g = live; live = null;
    letGo();
    if (g) {
        if (failures.length > 0) { console.log(`--- ${g.host.name}'s host log`); for (const l of g.host.log().split('\n').slice(-40)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### files-buttons=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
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

const LONG = `${'a-file-with-a-rather-long-name-'.repeat(3)}that-is-there-already.ts`;
try {
    let folder = '';
    const g = live = await twoGenies({ out: OUT, say, host: { agents: [{ id: `agent_${'a7'.repeat(16)}`, name: 'atlas' }], seed: ({ workspace }) => {
        folder = workspace;
        for (const [name, body] of [['alpha.ts', 'export const alpha = 1;\n'], ['bravo.ts', 'export const bravo = 2;\n'], ['delta.ts', 'export const delta = 4;\n'], ['echo.ts', 'export const echo = 5;\n']]) writeFileSync(join(workspace, name), body);
        for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', 'commit', '-q', '-m', 'first']]) { const r = spawnSync('git', args, { cwd: workspace, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`); }
        writeFileSync(join(workspace, LONG), '');
    } } });
    await g.host.start(); await g.viewer.start();
    const p = g.host.page, pid = JSON.parse(readFileSync(join(g.host.runtime, 'host.json'), 'utf8')).pid;
    await uncover(g.host, p);
    await closeWhatsNew((e) => p.evaluate(e));
    const PANEL = '[data-files-panel]', EDITOR = `${PANEL} textarea`, SAVE = '[data-action="save-file"]', KEEP = '[data-action="keep-mine"]', DIFF = '[data-action="show-diff"]', TREE = '[data-action="toggle-tree"]';
    const DOING = '[data-file-doing]', PROBLEM = '[data-file-problem]', FORM = '[data-file-op]', NAME = '[data-file-op] input', GO = '[data-action="confirm-file-op"]', LEAVE = '[data-action="cancel-file-op"]';
    const tab = (name) => `[data-file-tab="${name}"]`;
    const typed = () => p.evaluate((s) => document.querySelector(s)?.value ?? null, EDITOR);
    const onDisk = (name) => readFileSync(join(folder, name), 'utf8');
    /** Where a row of the tree, an entry of the open menu, or the tree's empty space is. */
    const spot = (kind, words) => until(() => p.evaluate(async (k, w) => {
        const find = () => k === 'empty' ? document.querySelector('[data-file-menu="tree"]') : [...document.querySelectorAll(k === 'row' ? '[data-react-fancy-tree-node] > button' : '[data-react-fancy-context-menu-item]')].find((e) => e.textContent.trim().endsWith(w) && e.getBoundingClientRect().width > 0);
        const was = find()?.getBoundingClientRect(); await new Promise((r) => setTimeout(r, 200)); const b = find()?.getBoundingClientRect();
        if (!was || !b || was.x !== b.x || was.y !== b.y) return null;
        return k === 'empty' ? { x: b.left + b.width / 2, y: b.bottom - 12 } : { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }, kind, words), 20_000);
    const mouse = async (s, button) => { if (!s) return false; for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: s.x, y: s.y, button: type === 'mouseMoved' ? 'none' : button, clickCount: type === 'mouseMoved' ? 0 : 1 }); return true; };
    /** The tree goes away with the file it opens; it is brought back for the next. */
    const tree = async () => (await has(p, '[data-files-tree]', 1_000) || await click(p, TREE)) && await has(p, '[data-react-fancy-tree-node]', 30_000);
    const pick = async (name) => await tree() && await mouse(await spot('row', name), 'left');
    const menu = async (name, entry) => await tree() && await mouse(await (name === null ? spot('empty', '') : spot('row', name)), 'right') && await mouse(await spot('entry', entry), 'left');
    const opened = async (name) => await pick(name) && Boolean(await until(async () => (await typed())?.includes(name.split('.')[0]) && await has(p, tab(name), 500), 20_000));
    /** At the end of the text in front. */
    const write = async (words) => {
        await click(p, EDITOR);
        await p.evaluate((s) => { const e = document.querySelector(s); e.focus(); e.setSelectionRange(e.value.length, e.value.length); }, EDITOR);
        await p.send('Input.insertText', { text: words });
        return Boolean(await until(async () => (await typed())?.includes(words), 5_000, 100));
    };
    /** Pressed while the host stands still: `seen` is there, and `then` looks closer. The host goes on after it, whatever happened. */
    const whileStill = async (name, press, seen, then = async () => {}) => {
        still = pid; hold(pid, true);
        try {
            const pressed = await press(), there = pressed && await seen();
            check(!!there, name, `pressed ${pressed}  ${words(there)}`);
            await then();
        } finally { letGo(); }
    };

    await p.evaluate((h) => { window.location.hash = h; return true; }, `#genie://workspace/${WORKSPACE}?files=`);
    if (!check(await has(p, PANEL, 60_000) && await tree() && await spot('row', 'alpha.ts') !== null, '0-CONTROL-the-tree-is-there')) throw new Error('no file panel');

    // OPENING.
    const OPENING = '[data-file-opening]';
    await whileStill('1-a-file-is-read', () => pick('alpha.ts'), () => has(p, OPENING, 5_000), async () => {
        const opens = await atBoth(p, '1-a-file-is-read', () => fits(p, OPENING));
        check(opens.every((s) => s?.fits && s.says === 'Opening alpha.ts…') && !(await p.evaluate((s) => document.querySelector(s).innerText.includes('No file open'), PANEL)), '1b-it-says-so-at-both-widths', words(opens));
    });
    check(await until(async () => (await typed())?.includes('alpha'), 20_000), '1c-its-text-is-there', await typed());

    // SAVING, and typing on meanwhile.
    check(await write('// mine\n') && await is(p, SAVE, free) !== null, '2a-CONTROL-it-can-be-saved', words(await at(p, SAVE)));
    await whileStill('2-it-is-saved', () => click(p, SAVE), () => is(p, SAVE, works), async () => {
        check((await at(p, SAVE))?.says === 'Saving…' && await write('// and more\n'), '2b-it-says-so-and-typing-goes-on', words(await at(p, SAVE)));
        await p.shot(join(OUT, '2-it-is-saved.png'));
    });
    check(await is(p, SAVE, free, 20_000) !== null && (await typed()).includes('// and more') && onDisk('alpha.ts').endsWith('// mine\n'), '2c-what-was-typed-meanwhile-is-kept-and-not-saved-yet', words([await typed(), onDisk('alpha.ts')]));
    check(await click(p, SAVE) && await gone(p, SAVE, 20_000) && onDisk('alpha.ts').endsWith('// and more\n'), '2d-the-next-save-has-it', onDisk('alpha.ts'));

    // WHY IT WAS NOT SAVED: what is on the disk is no text any more.
    const WHY = '[data-action-refused="files.save"]';
    check(await opened('bravo.ts') && await write('// mine\n'), '3a-CONTROL-another-file-is-typed-in');
    writeFileSync(join(folder, 'bravo.ts'), Buffer.from([0xff, 0xfe, 0x00, 0xd8]));
    const FULL = `${PANEL} [data-action="preview-full"]`, place = () => p.evaluate((s) => { const b = document.querySelector(s)?.getBoundingClientRect(); return b ? [b.left, b.top, b.width, b.height].map(Math.round) : null; }, SAVE);
    /** Which of these the mouse does not reach, and whether the box stays in its panel. */
    const reach = (box, ...these) => p.evaluate((panel, b, all) => {
        const inside = document.querySelector(panel).getBoundingClientRect(), e = document.querySelector(b)?.getBoundingClientRect();
        return { inPanel: Boolean(e) && e.left >= inside.left && e.right <= inside.right, covered: all.filter((s) => { const t = document.querySelector(s), r = t?.getBoundingClientRect(); return !r || !t.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }) };
    }, PANEL, box, these);
    const before = await place();
    check(await click(p, SAVE) && await has(p, WHY, 20_000) && await is(p, SAVE, free) !== null && (await typed()).includes('// mine'), '3-why-not-is-said-in-the-panel', await text(p, WHY));
    check(!/try again/.test(await text(p, WHY)), '3b-nobody-is-told-to-try-again-what-cannot-work', await text(p, WHY));
    check(await has(p, DIFF, 20_000) && await has(p, FULL), '3c-CONTROL-the-two-buttons-under-Save-are-there');
    const withIt = await place(), notSaved = await atBoth(p, '3-it-was-not-saved', async () => ({ ...await fits(p, WHY), ...await reach(WHY, SAVE, DIFF, FULL) }));
    check(notSaved.every((s) => s.fits && s.inPanel && s.covered.length === 0), '3d-whole-in-its-panel-and-over-no-button-at-both-widths', words(notSaved));
    check(await click(p, `${WHY} [data-action="refusal-dismiss"]`) && await gone(p, WHY), '3e-put-away');
    const after = await place();
    check(before !== null && words(before) === words(withIt) && words(before) === words(after), '3f-Save-does-not-move', words([before, withIt, after]));

    // KEEP MINE.
    check(await opened('echo.ts') && await write('// mine\n'), '4a-CONTROL-a-third-one-is-typed-in');
    writeFileSync(join(folder, 'echo.ts'), 'export const echo = "theirs";\n');
    check(await click(p, SAVE) && await has(p, '[data-conflict="echo.ts"]', 20_000), '4b-CONTROL-it-was-written-by-another-program');
    await whileStill('4-mine-is-kept', () => click(p, KEEP), () => is(p, KEEP, works), async () => {
        await p.shot(join(OUT, '4-mine-is-kept.png'));
    });
    check(await gone(p, '[data-conflict]', 20_000) && onDisk('echo.ts').endsWith('// mine\n'), '4c-it-is-written', onDisk('echo.ts'));

    // SHOW DIFF.
    writeFileSync(join(folder, 'delta.ts'), 'export const delta = 44;\n');
    check(await opened('delta.ts') && await is(p, DIFF, free, 30_000) !== null, '5a-CONTROL-nobody-reported-that-change', words(await at(p, DIFF)));
    await whileStill('5-git-is-asked', () => click(p, DIFF), () => is(p, DIFF, works), async () => {
        await p.shot(join(OUT, '5-git-is-asked.png'));
    });
    check(await has(p, '[data-blind-diff], [data-blind-diff-none]', 20_000), '5b-what-it-was-is-there');

    // THE TREE'S DIALOG.
    const form = async (name) => await menu(null, 'New file') && await has(p, FORM) && await click(p, NAME) && (await p.send('Input.insertText', { text: name }), await is(p, GO, free) !== null);
    check(await form('fresh.ts'), '6a-CONTROL-the-dialog-is-filled');
    await whileStill('6-a-file-is-made', () => click(p, GO), () => is(p, GO, works), async () => {
        const during = [await at(p, GO), await at(p, LEAVE)];
        check(during[0]?.says === 'Creating…' && during[1]?.says === 'Close' && !during[1].off, '6b-it-says-so-and-can-be-closed', words(during));
        await p.shot(join(OUT, '6-a-file-is-made.png'));
    });
    check(await gone(p, FORM, 20_000) && await has(p, tab('fresh.ts')) && existsSync(join(folder, 'fresh.ts')), '6c-it-is-there-and-open');

    check(await form('later.ts'), '7a-CONTROL-the-dialog-is-filled');
    await whileStill('7-closed-while-it-is-made', async () => await click(p, GO) && await click(p, LEAVE) && await gone(p, FORM), () => has(p, DOING, 5_000), async () => {
        const goes = await atBoth(p, '7-closed-while-it-is-made', () => fits(p, DOING));
        check(goes.every((s) => s?.fits && s.says === 'Creating later.ts…'), '7b-it-says-so-over-the-tabs-at-both-widths', words(goes));
    });
    check(await gone(p, DOING, 20_000) && await until(() => existsSync(join(folder, 'later.ts')), 10_000) && !(await has(p, tab('later.ts'), 1_000)), '7c-made-and-nothing-opened-by-itself');

    check(await form(LONG), '8a-CONTROL-the-dialog-has-a-name-that-is-taken');
    await whileStill('8-closed-before-it-was-refused', async () => await click(p, GO) && await click(p, LEAVE) && await gone(p, FORM), () => has(p, DOING, 5_000));
    check(await has(p, PROBLEM, 20_000), '8b-why-is-said-in-the-panel', await text(p, PROBLEM));
    await new Promise((r) => setTimeout(r, 10_000));
    const no = await atBoth(p, '8-closed-and-refused', () => fits(p, PROBLEM));
    check(no.every((s) => s?.fits && s.says.includes(`${LONG} was not created: a file of that name is there already`)), '8c-whole-and-still-there-after-10-seconds-at-both-widths', words(no));
    check(await click(p, '[data-action="file-problem-dismiss"]') && await gone(p, PROBLEM), '8d-gone-with-its-close-button');

    // ONE NUMBER OF CHANGED FILES (Tynn #1678): yours and those nobody reported, each once.
    const counted = () => p.evaluate((panel) => {
        const e = document.querySelector(panel), number = (words) => Number(/[0-9]+/.exec(words ?? '')?.[0] ?? NaN);
        const top = [...e.querySelectorAll('[data-files-filter] [role="radio"]')].find((b) => b.textContent.trim().startsWith('Changed'));
        return {
            top: number(top?.textContent), foot: number(e.querySelector('[data-action="show-changed"]')?.textContent),
            groups: [...e.querySelectorAll('[data-changed-group]')].map((g) => g.getAttribute('data-changed-group')),
            files: new Set([...e.querySelectorAll('[data-changed-file]')].map((f) => f.getAttribute('data-changed-file'))).size,
        };
    }, PANEL);
    check(await click(p, '[data-action="show-changed"]') && await has(p, '[data-changed-groups]'), '9a-CONTROL-the-foot-opens-the-changed-files');
    // In a narrow panel the list folds away: the foot brings it back, as a person would.
    const counts = await atBoth(p, '9-one-number-of-changed-files', async () => { if (!(await has(p, '[data-changed-groups]', 500))) await click(p, '[data-action="show-changed"]') && await has(p, '[data-changed-groups]'); return counted(); });
    check(counts.every((c) => c.groups.includes('you') && c.groups.includes('?')), '9b-CONTROL-yours-and-some-nobody-reported', words(counts));
    check(counts.every((c) => c.files > 1 && c.top === c.files && c.foot === c.files), '9-one-number-at-the-top-and-at-the-foot', words(counts));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    letGo();
    if (live) await live.host.page?.shot(join(OUT, 'at-the-failure.png')).catch(() => {});
}
await over();
