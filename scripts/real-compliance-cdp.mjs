#!/usr/bin/env node
/**
 * A REAL MODEL DOES THE REPO GAP REVIEW (Tynn #1324). A Linux test machine only, one whose job asked for the Claude API (claude=1).
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/real-compliance-cdp.mjs [out-dir]
 *
 * The built Genie and the published Claude Code, no stand-in between them. A person starts the review from the workspace's Compliance tab,
 * in a small made-up repo with two faults, a clean twin of each, and a README that claims more than is true (real-compliance.mjs says
 * what is in it and how a report is judged). Three times, each in a repo of its own, so that no run reads the report of another; then once
 * in the same repo without the faults. Every run has to be right: one that is not is red, and its answers are kept beside the report.
 *
 *   for each run:  a  it ends with a report, and nothing else of the repo changed
 *                  b  the report names each fault in its place, no gap in a twin, what the twins do as seen, and the README for nothing
 *                  c  Claude Code itself says which model answered
 *   at the end:    the token is in no file of the run
 * Exit 0 all proven, 1 not, 2 not a machine for it.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, check, failures, hostPid, killHard, launch, makeHome, readOr, sleep, step, until } from './crash-cdp-lib.mjs';
import { MODEL, TOKEN_FILE, installClaude, writeRealClaude } from './real-claude.mjs';
import { ABOUT, judge, leftOutOf, recordOf, repo } from './real-compliance.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' || process.platform !== 'linux' || !existsSync(TOKEN_FILE)) {
    console.error('real-compliance-cdp has a real model do a review through the real app: a Linux test machine whose job asked for the Claude API (claude=1)');
    process.exit(2);
}
const OUT = resolve(process.argv[2] ?? 'ci-out/real-compliance-1324'), PORT = 9533, INSPECT = 9534;
mkdirSync(OUT, { recursive: true });
const token = readFileSync(TOKEN_FILE, 'utf8').trim();
const GAP = 'builtin:repo-gap-review', RUN_MS = 15 * 60_000;
const RUNS = [{ id: 'office-1' }, { id: 'office-2' }, { id: 'office-3' }, { id: 'office-mended', mended: true }];

const h = makeHome('real-compliance');
for (const name of Object.keys(h.env)) if (/^(ANTHROPIC|CLAUDE)_/i.test(name)) delete h.env[name];
for (const [i, run] of RUNS.entries()) {
    run.folder = join(h.root, run.id);
    for (const [file, text] of Object.entries({ ...repo(run.mended), 'project.json': `${JSON.stringify({ name: run.id }, null, 2)}\n`, '.gitignore': '.ai/compliance/\n' })) {
        mkdirSync(dirname(join(run.folder, file)), { recursive: true });
        writeFileSync(join(run.folder, file), text);
    }
    execFileSync('git', ['init', '-q'], { cwd: run.folder, stdio: 'ignore' });
    run.agent = { id: `agent_${`c1d2e3f${i}`.repeat(4)}`, name: 'atlas' };
}
writeFileSync(join(h.genie, 'runtime', 'workspaces.json'), JSON.stringify(RUNS.map((r) => ({ id: r.id, path: r.folder })), null, 2));
writeFileSync(join(h.genie, 'runtime', 'agents.json'), JSON.stringify(RUNS.map((r) => ({ ...r.agent, workspaceId: r.id, provider: 'claude', instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none' })), null, 2));

/** Every file under a folder, git's own aside, by what is in it. */
const filesOf = (dir) => new Map(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1))
    .filter((f) => !f.startsWith('.git/')).map((f) => [f, createHash('sha256').update(readFileSync(join(dir, f))).digest('hex')]));
const changed = (was, now) => [...[...now].filter(([f, sum]) => was.get(f) !== sum).map(([f]) => (was.has(f) ? `~${f}` : `+${f}`)), ...[...was.keys()].filter((f) => !now.has(f)).map((f) => `-${f}`)].sort();

const records = join(h.root, 'written-out');
mkdirSync(records);
let app = null, cdp = null, code = 1;
try {
    step('0', 'the published Claude Code, and the app');
    const program = installClaude(join(h.root, 'cli'));
    h.env.GENIE2_CLAUDE_BINARY = writeRealClaude({ file: join(h.root, 'claude'), program, record: records });
    // Genie's own reading of a report, from the source it was built from.
    const built = join(h.root, 'report.mjs');
    createRequire(import.meta.url)('esbuild').buildSync({ entryPoints: ['src/core/compliance/report.ts'], bundle: true, platform: 'node', format: 'esm', outfile: built, logLevel: 'silent' });
    const { controlOf, readReport } = await import(pathToFileURL(built).href);
    const looking = join(h.root, 'looking.mjs');
    createRequire(import.meta.url)('esbuild').buildSync({ stdin: { contents: "export { placeOf } from './src/core/compliance/gap-review.ts'; export { repoPlaces } from './src/main/repo-places.ts';", resolveDir: process.cwd() }, bundle: true, platform: 'node', format: 'esm', outfile: looking, logLevel: 'silent' });
    const { placeOf, repoPlaces } = await import(pathToFileURL(looking).href);

    app = launch(h, { port: PORT, inspect: INSPECT, label: 'review' });
    ({ cdp } = await attach({ port: PORT, inspect: INSPECT, label: 'review' }));
    const inPage = async (fn, ...args) => {
        const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(`the page: ${JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400)}`);
        return f.result.result.value;
    };
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    const has = (selector) => inPage((sel) => document.querySelector(sel) !== null, selector);
    const textOf = (selector) => inPage((sel) => document.querySelector(sel)?.textContent ?? null, selector);
    const shot = async (name) => { await sleep(700); const s = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.result.data, 'base64')); console.log(`  picture ${name}.png`); };
    const press = async (selector) => {
        const at = await until(() => inPage((sel) => {
            const el = document.querySelector(sel);
            if (!el || el.disabled) return null;
            el.scrollIntoView({ block: 'center' });
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
            return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
        }, selector), 30_000, 200);
        if (!at) throw new Error(`${selector} could not be pressed. The window says: ${(await textOf('body'))?.slice(0, 300)}`);
        for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    };
    for (const run of RUNS) await inPage((ws, at) => window.genieTest.features.act({ kind: 'workspace.trust', workspaceId: ws, workspacePath: at }).then(() => true), run.id, run.folder);
    // Genie writes its agents' files into a repo as it opens it: once nothing moves, what moves later is a run's.
    let last = '';
    await until(() => { const now = JSON.stringify(RUNS.map((r) => [...filesOf(r.folder)])), same = now === last; last = now; return same ? true : null; }, 60_000, 3_000);

    for (const [i, run] of RUNS.entries()) {
        step(String(i + 1), `${run.id}: ${run.mended ? 'the repo without the faults' : 'the repo with the two faults'}`);
        const before = filesOf(run.folder), known = new Set(readdirSync(records)), began = Date.now(), n = `${i + 1}`;
        await press(`[data-nav="genie://workspace/${run.id}"]`);
        await press(`[data-surface="workspace"][data-workspace="${run.id}"] [data-workspace-tab="compliance"]`);
        await press('[data-compliance-tab="runs"]');
        await press(`[data-review="${GAP}"] [data-action="run-review"]`);
        if (i === 0) { await until(async () => ((await has('[data-review-running]')) ? true : null), 30_000, 200); await shot('01-the-review-is-under-way'); }
        const end = await until(() => inPage(() => (document.querySelector('[data-review-running]') ? null : document.querySelector('[data-run]')?.getAttribute('data-run-end') ?? null)), RUN_MS, 1_000);
        const folder = join(run.folder, '.ai', 'compliance', 'reports'), names = existsSync(folder) ? readdirSync(folder) : [], was = changed(before, filesOf(run.folder));
        // What Claude Code wrote out is kept whatever comes of it: a miss is read there. A usage reading's start is not the review's.
        const starts = readdirSync(records).filter((f) => !known.has(f)).map((f) => ({ f, ...recordOf(readOr(join(records, f))) })).filter((r) => r.answers.length > 1 || r.turns.some((t) => t > 1));
        for (const { f } of starts) copyFileSync(join(records, f), join(OUT, `${run.id}-${f}`));
        const reviewed = starts.sort((a, b) => b.answers.length - a.answers.length)[0] ?? { models: [], turns: [], answers: [], usd: 0, read: [] };
        console.log(`  ${((Date.now() - began) / 1000).toFixed(0)} s; ${reviewed.answers.length} questions, in ${reviewed.turns.join(' + ') || 0} turns; $${reviewed.usd.toFixed(3)}`);
        if (!check(end === 'report' && names.length === 1, `${n}a. ${run.id}: the review ends with a report`, `${end}; ${await textOf(`[data-review="${GAP}"]`)}`)) continue;
        check(was.length === 1 && was[0] === `+.ai/compliance/reports/${names[0]}`, `${n}a2. ${run.id}: nothing else of the repo changed`, was.join(', '));
        copyFileSync(join(folder, names[0]), join(OUT, `${run.id}-report.md`));
        const report = readReport(names[0], readOr(join(folder, names[0])));
        const controls = new Map(report.state === 'known' ? [...report.bodies].map(([id, body]) => [id, controlOf(body)]) : []);
        for (const said of judge(controls, reviewed.read, run.mended, reviewed.answers)) check(said.ok, `${n}b. ${run.id}: ${said.name}`, said.detail);
        // For whoever reads this run, never in the report: what Genie left out of the answers, and why. A credential is not repeated.
        const left = await leftOutOf(reviewed.answers, { placeOf, look: repoPlaces(run.folder), read: (f) => { try { return readFileSync(join(run.folder, f), 'utf8'); } catch { return null; } } });
        console.log(`  left out: ${left.length}`);
        for (const { control, kind, item, why } of left) console.log(`    ${control} ${kind}: ${why} :: ${JSON.stringify(item).replace(/Bearer [^\s"\\]+/g, 'Bearer [...]')}`);
        check(reviewed.models.length === 1 && reviewed.models[0].startsWith(MODEL), `${n}c. ${run.id}: Claude Code itself says who answered: ${MODEL}`, reviewed.models.join(', '));
        await press(`[data-review="${GAP}"] [data-action="open-report"]`);
        for (const id of ABOUT) {
            if (!(await until(async () => ((await has(`[data-finding="${id}"]`)) ? true : null), 20_000, 200))) { check(false, `${n}d. ${run.id}: the open report shows ${id}`); continue; }
            if ((await inPage((sel) => document.querySelector(sel).getAttribute('aria-expanded'), `[data-finding="${id}"] [data-action="toggle-finding"]`)) !== 'true') await press(`[data-finding="${id}"] [data-action="toggle-finding"]`);
            await inPage((sel) => { document.querySelector(sel).scrollIntoView({ block: 'start' }); return true; }, `[data-finding="${id}"]`);
            await shot(`${n}-${run.id}-${id.toLowerCase()}`);
        }
    }

    step('5', 'where the token is not');
    const holding = (dir, words) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).filter((f) => { try { return readFileSync(f).includes(words); } catch { return false; } });
    check(holding(h.root, 'All admin routes are protected').length > 0 && [h.root, OUT].every((d) => holding(d, token).length === 0), '5a. no file of this run holds the token; the same search finds the README’s words');
    code = failures.length ? 1 : 0;
} catch (error) {
    console.log(`  FAIL  the run ended early — ${error instanceof Error ? error.message : String(error)}`);
    try { const s = await cdp?.send('Page.captureScreenshot', { format: 'png' }); if (s) writeFileSync(join(OUT, '99-where-it-ended.png'), Buffer.from(s.result.data, 'base64')); } catch { /* no page */ }
    console.log(readOr(h.hostLog).split('\n').slice(-40).map((l) => `    ${l.slice(0, 240).replaceAll(token, '[token]')}`).join('\n'));
} finally {
    const host = hostPid(h);
    if (app?.child?.pid) killHard(app.child.pid);
    if (host) killHard(host);
}
console.log(code === 0 ? 'real-compliance OK' : `real-compliance FAILED: ${failures.join('; ') || 'it ended early'}`);
process.exit(code);
