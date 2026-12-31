#!/usr/bin/env node
/**
 * SECURITY ALERTS, ISSUES AND PRS ARE SAID ONLY FOR WORKSPACES THAT ARE AWAKE HERE (Tynn #1662), in the real window on a TEST MACHINE only.
 *
 *   node scripts/alerts-awake-cdp.mjs <out>
 *
 * One Genie on a stand-in Tynn (scripts/two-genies-relay.mjs) that lists three projects: `sample`, whose workspace is awake,
 * `blog`, whose workspace sleeps here, and one with no workspace here. Each has an alert an earlier Genie kept, which says no
 * project; then each gets new ones. Only sample's are ever drawn, listed or counted, for longer than the minute after which the
 * person is asked. Woken by its button, blog's agent is given its alerts and only the leaked secret asks; hibernated by its
 * button, they go. After a restart it is the same at once. Real presses; pictures light and dark at 1440 and 480.
 * `### alerts-awake <check>=PASS|FAIL`, then `### alerts-awake=PASS|FAIL`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2]), DAY = 86_400_000;
const SAMPLE = 'proj-sample-1', BLOG = 'proj-blog-1', NOWHERE = 'proj-nowhere-1';
const ATLAS = { id: `agent_${'1662000a'.repeat(4)}`, name: 'atlas' }, WREN = { id: `agent_${'1662000b'.repeat(4)}`, name: 'wren', workspaceId: 'blog' };
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { const d = typeof detail === 'string' ? detail : JSON.stringify(detail); console.log(`### alerts-awake ${name}=${ok ? 'PASS' : 'FAIL'}${d ? `  ${d.slice(0, 900)}` : ''}`); if (!ok) failures.push(name); return Boolean(ok); };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const l of g.host.log().split('\n').slice(-60)) console.log(l.slice(0, 260));
        await g.end().then((gone) => check(gone, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### alerts-awake=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-14-min-cap'); void over(); }, 14 * 60_000).unref();

// ── WHAT IS OPEN ON GITHUB, by the project Tynn lists it for ──
const alert = (n, kind, title) => ({ kind, key: `acme/storefront:${kind}:${n}`, number: n, title, url: `https://github.com/acme/storefront/security/${kind}/${n}`, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(), owner: 'acme', repo: 'storefront', severity: 'high' });
const HERE_OLD = alert(1, 'secret-scanning', 'Token of the awake shop'), HERE_NEW = alert(6, 'dependabot', 'Parser of the awake shop');
const ASLEEP_OLD = alert(2, 'dependabot', 'Parser of the sleeping blog'), ASLEEP_SECRET = alert(3, 'secret-scanning', 'Token of the sleeping blog'), ASLEEP_NEW = alert(4, 'code-scanning', 'Path of the sleeping blog');
const ABSENT_OLD = alert(5, 'secret-scanning', 'Token of the project that is not here');
// What is no alert: a new issue and a new PR, whose sounds the row turns on.
const HERE_ISSUE = alert(11, 'issue', 'Issue of the awake shop'), ASLEEP_ISSUE = alert(12, 'issue', 'Issue of the sleeping blog'), ASLEEP_PR = alert(13, 'pr', 'Change of the sleeping blog'), ABSENT_ISSUE = alert(14, 'issue', 'Issue of the project that is not here');
const OTHERS = [ASLEEP_OLD, ASLEEP_SECRET, ASLEEP_NEW, ABSENT_OLD, ASLEEP_ISSUE, ASLEEP_PR, ABSENT_ISSUE];
const open = { [SAMPLE]: [HERE_OLD], [BLOG]: [ASLEEP_OLD], [NOWHERE]: [ABSENT_OLD] };
const kept = (a, at) => ({ key: a.key, ref: `acme/storefront#${a.number}`, title: a.title, repo: 'acme/storefront', severity: a.severity, url: a.url, at, handled: null, github: { state: 'open', reason: null } });
let lists = 0;
async function answers(method, path) {
    // Its push has no address here, so Genie pulls the list, again with every try of the push.
    if (path !== '/api/v1/user/issue-watch' || method !== 'GET') return null;
    lists += 1;
    return [200, { workspaces: Object.entries(open).map(([projectId, items]) => ({ workspaceId: projectId, projectId, counts: { feedback: 0 }, items, feedbackItems: [], tracking: {} })) }];
}

/** Everything the window says of the alerts: the toasts, the rows of the Activity tab, and what Needs you counts. */
const LOOK = () => {
    const say = (e) => (e?.innerText ?? '').replace(/\s+/g, ' ').trim();
    return {
        toasts: [...document.querySelectorAll('[data-toast-column] [data-notice-toast^="genie:security:"]')].map(say).join(' | '),
        page: document.body.innerText.replace(/\s+/g, ' '),
        needs: Number(/Needs you (\d+)/.exec(document.querySelector('[data-dashboard-filter="needsYou"]')?.textContent ?? '')?.[1] ?? 0),
    };
};
const items = (p) => p.evaluate(() => (window.genieTest ?? window.genie).snapshot().then((d) => (d?.deckItems ?? []).filter((i) => String(i.id).startsWith('genie:security:')).map((i) => ({ id: i.id, why: i.why ?? '', handled: i.handled ?? '' }))));
/** What sounded, by kind, as the Activity tab lists it: how often. */
const heard = (p) => p.evaluate(() => { const n = {}; for (const e of document.querySelectorAll('[data-activity] [data-activity-row]')) { const k = e.getAttribute('data-cue-kind'); if (k?.startsWith('gh')) n[k] = (n[k] ?? 0) + Number(e.getAttribute('data-cue-count') ?? 1); } return n; });
/** Where Activity says each GitHub event was, beside the names of the workspaces. */
const places = (p) => p.evaluate(async () => {
    const names = ((await (window.genieTest ?? window.genie).snapshot()).workspaces ?? []).map((w) => w.name ?? w.id);
    return [...document.querySelectorAll('[data-activity] [data-activity-row]')].filter((e) => e.getAttribute('data-cue-kind')?.startsWith('gh'))
        .map((e) => { const cell = (c) => e.querySelector('[data-activity-col="' + c + '"]')?.innerText.trim() ?? null, text = e.innerText; return { kind: e.getAttribute('data-cue-kind'), agent: cell('agent'), workspace: cell('workspace'), named: names.filter((n) => text.includes(n)), machine: text.includes('This workstation') }; });
});
const goTo = (p, where) => p.evaluate((w) => { window.location.hash = `#genie://${w}`; return true; }, where);
const PLACE = (s) => {
    const b = document.querySelector(s);
    if (!b || b.disabled) return null;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y);
    return hit && b.contains(hit) ? { x, y } : null;
};
async function press(p, selector) {
    // Where it stays: the page is still laid out again after a change of its size or its place.
    let last = null;
    const at = await until(async () => {
        const now = await p.evaluate(PLACE, selector), same = now !== null && last !== null && now.x === last.x && now.y === last.y;
        last = now;
        return same ? now : null;
    }, 30_000);
    if (!at) throw new Error(`${selector} cannot be reached with the mouse`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
}
async function pictures(p, name) {
    for (const to of ['light', 'dark']) {
        await p.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), to);
        await until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000);
        for (const width of [1440, 480]) { await p.size(width, 900); await p.shot(join(OUT, `${name}-${to}-${width}.png`)); }
    }
    await p.size(1440, 900);
}
/** The hibernated workspace's page is there, or is not; else what the window says instead. */
async function sleepsOnScreen(p, there, ms) {
    const ok = await until(() => p.evaluate((want) => Boolean(document.querySelector('[data-surface="workspace-hibernated"]')) === want, there), ms);
    return ok === true ? null : p.evaluate(() => ({ refused: [...document.querySelectorAll('[data-action-refused], [data-action-waits]')].map((e) => e.innerText), page: document.body.innerText.replace(/\s+/g, ' ').slice(0, 500) }));
}
/** Looks twice a second until `ms` have passed: which of the others' titles were seen, and the most that was counted. */
async function watch(p, ms, others = OTHERS) {
    const seen = new Set(), end = Date.now() + ms;
    let most = 0, looks = 0;
    while (Date.now() < end) {
        const s = await p.evaluate(LOOK).catch(() => null);
        if (s) { looks += 1; most = Math.max(most, s.needs); for (const a of others) if (s.page.includes(a.title)) seen.add(a.title); }
        await sleep(500);
    }
    return { seen: [...seen], most, looks };
}
const only = (p) => until(async () => { const s = await p.evaluate(LOOK); return s.toasts.includes(HERE_OLD.title) && !OTHERS.some((a) => s.page.includes(a.title)) ? s : null; }, 60_000);

try {
    const files = {};
    const g = live = await twoGenies({
        out: OUT, say, tynn: answers,
        host: {
            agents: [{ ...ATLAS, mode: 'automated' }, { ...WREN, mode: 'automated' }],
            seed: ({ temp, workspace, runtime, genieHome }) => {
                const blog = join(dirname(workspace), 'blog');
                mkdirSync(blog, { recursive: true });
                writeFileSync(join(workspace, 'project.json'), JSON.stringify({ name: 'shop', tynn: { projectId: SAMPLE } }));
                writeFileSync(join(blog, 'project.json'), JSON.stringify({ name: 'blog', tynn: { projectId: BLOG } }));
                writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([...JSON.parse(readFileSync(join(runtime, 'workspaces.json'), 'utf8')), { id: 'blog', path: blog, asleep: true }]));
                files.kept = join(genieHome, 'security-notices.json');
                writeFileSync(files.kept, JSON.stringify({ alerts: [kept(HERE_OLD, Date.now() - 3 * DAY), kept(ASLEEP_OLD, Date.now() - 3 * DAY), kept(ABSENT_OLD, Date.now() - 3 * DAY)], dismissed: [] }));
                // With this file the stand-in provider ends each turn at once (scripts/stub-codex.mjs).
                writeFileSync(join(temp, 'genie-stub-codex-record-servers'), '', { mode: 0o600 });
            },
        },
    });
    const file = () => JSON.parse(readFileSync(files.kept, 'utf8')).alerts;
    const keptOf = (a) => file().find((k) => k.key === a.key);

    // WHAT AN EARLIER GENIE KEPT.
    await g.host.start();
    let p = g.host.page;
    await goTo(p, 'dashboard');
    const first = await watch(p, 15_000);
    check(first.looks > 5 && first.seen.length === 0, '1-from-the-start-nothing-of-the-sleeping-or-the-absent-one-is-in-the-window', first);
    const one = await only(p);
    check(one !== null, '2-CONTROL-the-awake-one-s-leaked-secret-asks', (await p.evaluate(LOOK)).toasts);
    check(lists > 0, '2b-CONTROL-tynn-was-asked', String(lists));

    // NEW ONES, in all three; then longer than the minute after which the person is asked.
    for (const kind of ['ghissue', 'ghpr', 'ghsecurity']) await p.evaluate((key) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key, value: 'synth' }).then(() => true, String), `sound_${kind}`);
    check(await until(() => p.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((f) => ['ghissue', 'ghpr', 'ghsecurity'].every((k) => f.settings?.values?.[`sound_${k}`] === 'synth'))), 15_000) === true, '2c-the-three-sounds-are-on');
    open[SAMPLE] = [HERE_NEW, HERE_OLD]; open[BLOG] = [ASLEEP_NEW, ASLEEP_SECRET, ASLEEP_OLD, ASLEEP_ISSUE, ASLEEP_PR]; open[NOWHERE] = [ABSENT_OLD, ABSENT_ISSUE];
    await p.evaluate(() => { document.querySelector('[data-dashboard-tab="activity"]')?.click(); return true; });
    check(await until(async () => (keptOf(HERE_NEW)?.hands ?? []).some((h) => h.name === 'atlas' && h.stage === 'has') && keptOf(ASLEEP_SECRET) !== undefined, 120_000) === true, '3-CONTROL-the-new-ones-came-and-the-awake-one-s-agent-has-its-own', file().map((a) => [a.title, a.away ?? false, a.hands?.map((h) => `${h.name} ${h.stage}`) ?? []]));
    check(await until(async () => (await heard(p)).ghsecurity === 1, 20_000) === true, '3b-CONTROL-its-row-is-in-activity', await heard(p));
    const named = await places(p);
    check(named.length === 1 && named[0].named.length === 1 && !named[0].machine, '3c-its-row-names-the-workspace', named);
    const later = await watch(p, 75_000);
    check(later.looks > 30 && later.seen.length === 0 && later.most <= 1, '4-longer-than-a-minute-nothing-of-the-others-and-one-counted', later);
    check((await items(p)).length === 2, '4b-two-alerts-in-all-are-listed', await items(p));
    check([ASLEEP_OLD, ASLEEP_SECRET, ASLEEP_NEW].every((a) => { const k = keptOf(a); return k?.handled === null && k.github?.state !== 'closed' && !(k.hands?.length > 0); }), '4c-they-are-kept-open-and-with-nobody', file().map((a) => [a.title, a.away ?? false]));
    const quiet = await heard(p);
    check(quiet.ghsecurity === 1 && !quiet.ghissue && !quiet.ghpr, '4d-only-the-awake-one-s-alert-sounded', quiet);
    open[SAMPLE] = [HERE_ISSUE, HERE_NEW, HERE_OLD];
    check(await until(async () => (await heard(p)).ghissue === 1, 130_000) === true, '4e-CONTROL-the-awake-one-s-new-issue-sounds', await heard(p));
    await pictures(p, '1-blog-sleeps');

    // WOKEN BY ITS BUTTON: its agent is given them; only the leaked secret asks.
    await goTo(p, 'workspace/blog');
    await press(p, '[data-action="wake-from-page"]');
    const stays = await sleepsOnScreen(p, false, 45_000);
    if (!check(stays === null, '5a-the-press-wakes-it', stays ?? '')) await p.shot(join(OUT, 'x-not-woken.png'));
    check(await until(async () => [ASLEEP_OLD, ASLEEP_NEW].every((a) => (keptOf(a)?.hands ?? []).some((h) => h.name === 'wren' && h.stage === 'has')), 90_000) === true, '5-awake-its-agent-is-given-its-alerts', file().map((a) => [a.title, a.away ?? false, a.hands?.map((h) => `${h.name} ${h.stage}`) ?? []]));
    await goTo(p, 'dashboard');
    const both = await until(async () => { const s = await p.evaluate(LOOK); return s.toasts.includes('2 security alerts need you') ? s : null; }, 60_000);
    check(both !== null && !both.toasts.includes(ASLEEP_OLD.title) && !both.toasts.includes(ASLEEP_NEW.title), '6-the-two-leaked-secrets-ask-the-three-day-old-one-does-not', (await p.evaluate(LOOK)).toasts);
    const list = () => p.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((f) => JSON.stringify(f.issueWatch ?? null)));
    await until(async () => (await list()).includes(ASLEEP_ISSUE.title), 20_000);
    const stands = await list();
    check(stands.includes(ASLEEP_ISSUE.title) && stands.includes(ASLEEP_PR.title) && !stands.includes(ABSENT_ISSUE.title), '6a-awake-its-issue-and-its-PR-stand-in-its-list', stands.slice(0, 600));
    await p.evaluate(() => { document.querySelector('[data-dashboard-tab="activity"]')?.click(); return true; });
    const woken = await heard(p);
    check(woken.ghissue === 1 && !woken.ghpr, '6c-and-made-no-sound-as-it-woke', woken);
    check((await watch(p, 5_000, [ABSENT_OLD, ABSENT_ISSUE])).seen.length === 0, '6b-the-absent-one-is-still-not-there');
    await pictures(p, '2-blog-is-awake');

    // HIBERNATED BY ITS BUTTON: they go.
    await goTo(p, 'workspace/blog?view=settings');
    await press(p, '[data-action="hibernate"]');
    const goes = await sleepsOnScreen(p, true, 90_000);
    if (!check(goes === null, '7-CONTROL-it-is-hibernated', goes ?? '')) await p.shot(join(OUT, 'x-not-hibernated.png'));
    await goTo(p, 'dashboard');
    check(await only(p) !== null && (await items(p)).length === 2, '8-its-alerts-went-with-it', await items(p));
    check(keptOf(ASLEEP_SECRET)?.handled === null, '8b-and-are-kept', keptOf(ASLEEP_SECRET) ?? 'gone');
    await pictures(p, '3-blog-sleeps-again');

    // STARTED AGAIN.
    await g.host.restart();
    p = g.host.page;
    await closeWhatsNew((e) => p.evaluate(e));
    await goTo(p, 'dashboard');
    const again = await watch(p, 75_000);
    check(again.seen.length === 0 && await only(p) !== null, '9-after-a-restart-it-is-the-same', again);
} catch (error) { check(false, 'the-row-threw', error?.stack ?? String(error)); }
await over();
