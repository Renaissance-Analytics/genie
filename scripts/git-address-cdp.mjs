#!/usr/bin/env node
/**
 * Tynn #1686: a repository added from its git address can be made into a workspace, and where Genie did not read its remote the window names why.
 * A real Genie in its own window with real git, on a TEST MACHINE only.
 *   node scripts/git-address-cdp.mjs <out>
 * One state a picture:
 *   1 the last step, ready to build     2 the workspace is there
 *   3 the setting is named at the repository, with the way out     4 and at the last step     5 the table of a repository with submodules
 * each at 1440 and 480, in dark and in light.
 * `### git-address <check>=PASS|FAIL`, then `### git-address=`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { quietDesktop } from './launcher-row-lib.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/git-address');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### git-address ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); return ok; };

let live = null;
const served = mkdtempSync(join(tmpdir(), 'git-address-'));
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) { console.log(`--- ${g.host.name}'s host log`); for (const l of g.host.log().split('\n').slice(-40)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    rmSync(served, { recursive: true, force: true });
    console.log(`### git-address=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-15-min-cap'); void over(); }, 15 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

const FORM = '[data-form="add-from-git"]', ADDRESS = `${FORM} [name="url"]`, CLONE = '[data-action="clone-and-read"]', NEXT = '[data-action="wizard-next"]', BUILD = '[data-action="build-workspace"]', LEAVE = '[data-action="cancel-add"]';
const UNREAD = '[data-remote-unread]', NONE = '[data-no-source]', DIALOG = '[role="dialog"]';
const address = (name) => `http://127.0.0.1:${server.address().port}/${name}.git`;
const git = (cwd, ...args) => { const r = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], { cwd, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`); };

/** The files of the bare repositories by their address, as any web server gives them: read once they are made. */
const files = new Map();
const server = createServer((req, res) => { const body = files.get(req.url.split('?')[0]); res.writeHead(body ? 200 : 404, { 'content-type': 'application/octet-stream' }); res.end(body); });
await new Promise((done) => server.listen(0, '127.0.0.1', done));
server.unref();

try {
    say(`the desktop's own notices: ${quietDesktop().said}`);
    let others = '', template = '';
    const g = live = await twoGenies({ out: OUT, say, host: { port: 9505, seed: ({ home, workspace }) => {
        others = join(dirname(workspace), 'projects'); mkdirSync(others, { recursive: true }); template = join(home, 'git-template'); mkdirSync(template, { recursive: true });
        // What git puts into every new clone on this machine: nothing yet.
        writeFileSync(join(home, '.gitconfig'), `[init]\n\ttemplateDir = "${template.split(sep).join('/')}"\n`);
        for (const name of ['orchard', 'pantry']) {
            const from = join(served, `${name}-from`), bare = join(served, `${name}.git`);
            mkdirSync(join(from, 'docs'), { recursive: true }); writeFileSync(join(from, 'readme.md'), `# ${name}\n`); writeFileSync(join(from, 'docs', 'plan.md'), '# Plan\n');
            git(from, 'init', '-q', '-b', 'main'); git(from, 'add', '-A'); git(from, 'commit', '-q', '-m', 'first');
            git(served, 'clone', '-q', '--bare', from, bare); git(bare, 'update-server-info');
        }
        // One with two submodules, each named by its address.
        const from = join(served, 'grove-from'), bare = join(served, 'grove.git');
        mkdirSync(from); writeFileSync(join(from, 'readme.md'), '# grove\n'); git(from, 'init', '-q', '-b', 'main');
        for (const [name, at] of [['orchard', 'packages/checkout-and-payments'], ['pantry', 'packages/storefront']]) {
            git(from, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', '--name', at, join(served, `${name}.git`), at);
            git(from, 'config', '-f', '.gitmodules', `submodule.${at}.url`, address(name));
        }
        git(from, 'add', '-A'); git(from, 'commit', '-q', '-m', 'first'); git(served, 'clone', '-q', '--bare', from, bare); git(bare, 'update-server-info');
    } } });
    for (const e of readdirSync(served, { recursive: true, withFileTypes: true })) if (e.isFile()) { const path = join(e.parentPath, e.name); files.set(`/${relative(served, path).split(sep).join('/')}`, readFileSync(path)); }
    await g.host.start();
    const p = g.host.page;
    await uncover(g.host, p);
    await closeWhatsNew((e) => p.evaluate(e));
    await p.size(1440, 900);
    const off = (sel) => p.evaluate((s) => document.querySelector(s)?.matches(':disabled') ?? null, sel);
    const onScreen = () => p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.innerText.replace(/\s+/g, ' ')).join(' '), DIALOG);
    /** All of it in the window, and nothing in it cut off. */
    const fits = (sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return b.width > 0 && b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight && e.scrollWidth <= e.clientWidth + 1; }, sel);
    /** What of the table stands past the dialog's own margins, at both widths. */
    const past = async () => {
        const out = [];
        for (const w of [480, 1440]) {
            await p.size(w, 900); await sleep(500);
            out.push(...await p.evaluate((s, at) => {
                const box = document.querySelector(s), b = box?.getBoundingClientRect(); if (!b || b.width === 0) return [`${at}: no table`];
                return [...box.querySelectorAll('table, tr, td, th, input, button, select, span')].map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width > 0 && (r.right > b.right + 1 || r.left < b.left - 1)).map(([e, r]) => `${at}: ${e.tagName} ${(e.innerText ?? '').slice(0, 40)} ${Math.round(r.right)} of ${Math.round(b.right)}`);
            }, '[data-wizard-repos]', w));
        }
        await p.size(1440, 900); await sleep(500);
        return out;
    };
    const setTheme = async (theme) => { await p.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true), theme); return until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, theme === 'dark'), 10_000); };
    const shot = async (name) => {
        for (const theme of ['light', 'dark']) {
            if (!(await setTheme(theme))) check(false, `the-theme-${theme}`);
            for (const w of [1440, 480]) { await p.size(w, 900); await sleep(500); await p.shot(join(OUT, `${name}-${w}-${theme}.png`)); }
        }
        await p.size(1440, 900); await sleep(500);
    };
    /** A repository from its address, up to its first step. */
    const add = async (name) => {
        await p.evaluate(() => { window.location.hash = '#genie://dashboard'; return true; });
        if (!(await has(p, '[data-add-source="git"]', 1_000))) await click(p, '[data-rail-tool="add-workspace"]');
        if (!(await click(p, '[data-add-source="git"]')) || !(await has(p, ADDRESS))) return false;
        await click(p, ADDRESS); await p.send('Input.insertText', { text: address(name) });
        return await click(p, CLONE) && Boolean(await has(p, NEXT, 60_000));
    };
    /** On to the step that has this, or to the last one. */
    const on = async (sel) => { for (let n = 0; n < 6; n += 1) { if (await has(p, sel, 1_000)) return true; if (!(await has(p, NEXT, 500)) || !(await click(p, NEXT))) return false; await sleep(400); } return false; };

    await p.evaluate((folder) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'primary_workspace', value: folder }).then(() => true), others);
    await has(p, '[data-rail-tool="add-workspace"]', 60_000);

    // FROM ITS ADDRESS TO A WORKSPACE.
    check(await add('orchard'), '1a-CONTROL-it-is-cloned');
    check(await on(BUILD) && await until(async () => await off(BUILD) === false, 10_000), '1-it-can-be-built', words([await off(BUILD), await onScreen()]));
    check(!/no remote to add it from|did not read the remote/.test(await onScreen()), '1b-no-word-against-it');
    await shot('1-ready-to-build');
    check(await click(p, BUILD) && Boolean(await has(p, '[data-rail] [data-workspace="orchard"]', 90_000)), '2-the-workspace-is-there', await onScreen());
    const made = join(others, 'orchard.agi'), modules = existsSync(join(made, '.gitmodules')) ? readFileSync(join(made, '.gitmodules'), 'utf8') : '';
    check(existsSync(join(made, 'repos', 'orchard', 'readme.md')) && modules.includes(address('orchard')), '2b-its-repository-comes-from-that-address', words(modules));
    await shot('2-the-workspace-is-there');

    // ONE WITH SUBMODULES: its table has the most columns.
    check(await add('grove') && await on('[data-wizard-repos] [name="wizard-host"]'), '5a-CONTROL-its-submodules-are-listed', await onScreen());
    const wide = await past(); check(wide.length === 0, '5-its-table-stays-inside-the-dialog', words(wide));
    await shot('5-with-submodules');
    check(await click(p, LEAVE) && await gone(p, '[data-wizard-repos]'), '5b-put-away');

    // A SETTING GENIE DOES NOT KNOW, which git put into the clone.
    writeFileSync(join(template, 'config'), '[newtool]\n\tcommand = x\n');
    const NAMES = 'newtool.command, a setting Genie does not know';
    check(await add('pantry') && await on(UNREAD), '3a-CONTROL-the-step-with-the-repositories');
    check((await text(p, UNREAD))?.includes(NAMES) && !(await has(p, NONE, 300)) && await fits(UNREAD), '3-the-setting-is-named-at-the-repository', words([await text(p, UNREAD), await fits(UNREAD)]));
    check(((await text(p, '[data-wizard-repos]')) ?? '').replace(/\s+/g, ' ').includes('Clone pantry yourself, and add its folder instead.'), '3b-with-the-way-out');
    const outside = await past(); check(outside.length === 0, '3c-inside-the-dialog', words(outside));
    await shot('3-named-at-the-repository');
    check(await on(BUILD) && await off(BUILD) === true, '4a-CONTROL-the-last-step-cannot-build');
    const last = await onScreen();
    check(last.includes(NAMES) && last.includes('Clone pantry yourself, and add its folder instead.') && !last.includes('no remote'), '4-and-at-the-last-step', last);
    await shot('4-named-at-the-last-step');
    check(await click(p, LEAVE) && await gone(p, BUILD), '4b-put-away');
    check(!existsSync(join(others, 'pantry.agi')), '4c-nothing-was-made');
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) await live.host.page?.shot(join(OUT, 'at-the-failure.png')).catch(() => {});
}
await over();
