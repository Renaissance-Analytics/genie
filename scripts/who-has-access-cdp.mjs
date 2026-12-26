#!/usr/bin/env node
/**
 * Tynn #1292 and #1320: Settings > Network > Who has access, and share links that last. Two real Genies over the relay, on a TEST
 * MACHINE only.
 *   node scripts/who-has-access-cdp.mjs <out>
 * The person reads who has access, takes it away, makes a share link and ends one while its guest is connected; then what the page
 * says while the machine is locked, Tynn cannot be reached, or Tynn has none of these calls. Every press is a real mouse press. One
 * state a picture.
 *
 * WHO ANSWERS: the stand-in Tynn of two-genies-relay.mjs. With GENIE_REAL_TYNN (a JSON file: `url`, `token`, `workstation`) every
 * `/api/v1/this-workstation` call goes to that Tynn instead, with its own pairing token, and its answers are written to
 * `tynn-answers.json`: the stand-in's have to have the same fields. Signing in and the relay stay stand-ins either way.
 * `### who-has-access <check>=PASS|FAIL`, then `### who-has-access=`.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { HOST_NAME, HOST_WORKSTATION, Page, twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/who-has-access');
const REAL = process.env.GENIE_REAL_TYNN ? JSON.parse(readFileSync(process.env.GENIE_REAL_TYNN, 'utf8')) : null;
const OTHER = 'booking-desk', DAY = 86_400_000;
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### who-has-access ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 480)}`}`); if (!ok) failures.push(name); return ok; };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### who-has-access=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-14-min-cap'); void over(); }, 14 * 60_000).unref();

// ── TYNN ── what this machine's own calls answer: the fields of tynn.ai's own answer (Tynn #1291), and of a link that lasts (#1319).
const at = (days) => new Date(Date.now() + days * DAY).toISOString();
const share = (id, grantee_name, email, capability, workspaces, days) => ({ id, grantee_name, grantee_email: email, capability, all_workspaces: workspaces === null, workspace_ids: workspaces ?? [], created_at: at(-days) });
const link = (id, capability, workspaces, days, claimed) => ({ id, email: null, capability, all_workspaces: workspaces === null, workspace_ids: workspaces ?? [], expires_at: at(days), created_at: at(-1), claimed });
const tynn = {
    /** `own`: these calls are there; `older`: only the share-link calls; `hidden`: neither; `drop`: no answer; `out`: signed out. */
    mode: 'own', status: 'active', hold: null, made: 0, asked: [], answers: {}, version: null,
    shares: [share('sh_mara', 'Mara Lindqvist', 'mara@example.com', 'control', null, 104), share('sh_tobias', 'Tobias Renner', 'tobias@example.com', 'control', [WORKSPACE], 83), share('sh_ines', 'Ines Okafor', 'ines@example.com', 'readonly', [WORKSPACE], 82)],
    invites: [{ id: 'inv_sana', email: 'sana@example.com', capability: 'readonly', all_workspaces: true, workspace_ids: [], expires_at: null, created_at: at(-58), claimed: false }],
    links: [link('ln_new', 'readonly', [OTHER], 6, false), link('ln_rosa', 'control', [WORKSPACE], 2, true)],
};
const lasting = (l) => ({ ...l, state: l.claimed ? 'connected' : 'unclaimed', claimed_by: l.claimed ? { id: 'user-viewer', name: 'Rosa Quill', email: 'rosa@example.com' } : null });
const OWN = '/api/v1/this-workstation', OLDER = `/api/v1/workstations/${HOST_WORKSTATION}/share-links`;
/** That Tynn, asked under the name this Genie knows it by, and with the version this Genie itself said: a Genie that says none is refused. */
async function real(method, path, body) {
    const sent = body ? JSON.stringify(body) : null;
    const [status, said] = await new Promise((done, fail) => {
        const req = request(`${REAL.url}${path}`, { method, headers: { Host: 'tynn.ai', Authorization: `Bearer ${REAL.token}`, Accept: 'application/json', 'X-Forwarded-Proto': 'https', ...(tynn.version ? { 'Tynn-Version': tynn.version } : {}), ...(sent ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(sent) } : {}) } }, (res) => {
            let all = '';
            res.setEncoding('utf8').on('data', (d) => { all += d; }).on('end', () => { let json = null; try { json = JSON.parse(all); } catch { /* no JSON: said as nothing */ } done([res.statusCode, json]); });
        });
        req.on('error', fail).end(sent ?? undefined);
    });
    say(`  Tynn itself: ${method} ${path} -> ${status}`);
    tynn.answers[`${method} ${path.replace(/[0-9a-z]{26}/gi, 'ID')} ${status}`] ??= JSON.parse(JSON.stringify(said).replace(/[0-9A-Za-z]{64}/g, 'SAMPLE-LINK'));
    return [status, said];
}
function standIn(method, path, body) {
    const rest = path.startsWith(OWN) ? path.slice(OWN.length) : path.startsWith(OLDER) ? `/share-links${path.slice(OLDER.length)}` : null;
    if (rest === null) return null;
    const [, kind, id] = rest.split('/');
    if (method === 'GET' && rest === '') return [200, { workstation: { id: HOST_WORKSTATION, name: 'Studio PC', is_local: true, status: tynn.status, role: 'pilot' }, manage_url: `https://tynn.ai/workstations/${HOST_WORKSTATION}?tab=access`, shares: tynn.shares, accepted_invites: tynn.invites, links: tynn.links.map(lasting) }];
    if (method === 'GET' && rest === '/share-links') return [200, { links: tynn.links.map(lasting) }];
    if (method === 'POST' && rest === '/share-links') {
        if (tynn.status === 'locked') return [409, { error: 'workstation_held', message: 'This machine is locked. Unlock it on tynn.ai first.' }];
        tynn.made += 1;
        const made = link(`ln_made_${tynn.made}`, body.capability, body.all_workspaces === true ? null : [body.workspace], body.expires_in_days, false);
        tynn.links.push(made);
        return [201, { link: { ...lasting(made), url: `https://tynn.ai/invites/accept/sample-link-${tynn.made}` } }];
    }
    const list = { shares: 'shares', 'accepted-invites': 'invites', 'share-links': 'links' }[kind];
    if (method !== 'DELETE' || !list || !tynn[list].some((x) => x.id === id)) return null;
    tynn[list] = tynn[list].filter((x) => x.id !== id);
    return [200, { ok: true }];
}
/** The guest came in by the link in use: once that is ended, its right is gone, and its grant with it. */
async function answers(method, path, body, side, headers) {
    const own = path.startsWith(OWN);
    if (side !== 'host' || !(own || path.startsWith(OLDER))) return null;
    tynn.version = headers['tynn-version'] ?? null;
    tynn.asked.push(`${method} ${path}`);
    if (tynn.mode === 'drop') return 'drop';
    if (tynn.mode === 'out') return [401, { message: 'Unauthenticated.' }];
    if (tynn.mode === 'hidden' || (tynn.mode === 'older' && own)) return [404, { message: 'Not Found' }];
    if (method !== 'GET' && tynn.hold) await tynn.hold;
    const answer = REAL && own ? await real(method, path, body) : standIn(method, path, body);
    if (method === 'DELETE' && answer?.[0] < 300 && path.endsWith(`/${tynn.guestLink}`)) { live.state.active = false; live.state.over = 'link_cancelled'; }
    return answer;
}
/** Held until let go, so what a button shows while it works can be seen. */
const holding = () => { let go; tynn.hold = new Promise((r) => { go = r; }); return () => { tynn.hold = null; go(); }; };

// ── A PERSON'S HANDS ──
async function click(p, selector, ms = 20_000) {
    await closeWhatsNew((expression) => p.evaluate(expression));
    const spot = await until(() => p.evaluate(async (sel) => {
        const find = () => [...document.querySelectorAll(sel)].find((x) => x.getBoundingClientRect().width > 0 && !x.disabled);
        find()?.scrollIntoView({ block: 'nearest' });
        const was = find()?.getBoundingClientRect();
        await new Promise((done) => setTimeout(done, 250));
        const e = find();
        if (!was || !e) return null;
        const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
        if (was.x !== b.x || was.y !== b.y) return null;
        const top = document.elementFromPoint(x, y);
        return top && (e.contains(top) || top.contains(e)) ? { x, y } : null;
    }, selector), ms);
    if (!spot) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: spot.x, y: spot.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
const text = (p, sel) => p.evaluate((s) => document.querySelector(s)?.innerText?.replace(/\s+/g, ' ').trim() ?? null, sel);
const has = (p, sel, ms = 15_000) => until(() => p.evaluate((s) => document.querySelector(s) !== null, sel), ms);
const gone = (p, sel, ms = 15_000) => until(() => p.evaluate((s) => document.querySelector(s) === null, sel), ms);
/** The mouse off everything, and what moves come to rest. */
const shot = async (p, name) => { await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 868, button: 'none' }); await sleep(500); await p.shot(join(OUT, `${name}.png`)); };
const rows = (p) => p.evaluate(() => [...document.querySelectorAll('[data-access-row]')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
const rowId = (p, words) => p.evaluate((w) => [...document.querySelectorAll('[data-access-row]')].find((r) => r.innerText.includes(w))?.getAttribute('data-access-id') ?? null, words);
const off = (p, action) => p.evaluate((a) => { const all = [...document.querySelectorAll(`[data-who-has-access] [data-action="${a}"]`)]; return all.length > 0 && all.every((b) => b.disabled === true); }, action);
const go = async (p, route) => { await p.evaluate((r) => { window.location.hash = r; return true; }, route); await sleep(400); };
const PAGE = '[data-who-has-access]';
/** Left and opened again: the page reads when it opens. `state`: what it must come to. */
async function reopen(p, state) {
    await go(p, 'genie://settings/remote');
    await gone(p, PAGE);
    await click(p, '[data-settings-nav="access"]');
    return (await has(p, `[data-who-has-access="${state}"]`, 30_000)) === true;
}
/** The other machine's windows of the visiting Genie. */
const visits = async (g) => (await g.viewer.targets()).filter((t) => t.type === 'page' && decodeURIComponent(String(t.url)).includes(`remote=relay:${HOST_WORKSTATION}`));
async function visit(g) {
    const target = await until(async () => (await visits(g))[0], 60_000);
    if (!target) throw new Error('the window of the other machine never opened');
    const p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    return p;
}
const letIn = (g) => g.host.page.evaluate(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (!b || b.disabled) return false; b.click(); return true; });
const isIn = (p) => p.evaluate(() => window.genieTestRemote?.state()?.connected === true);
const connected = (g, p) => until(async () => { if (await letIn(g)) say('  the person there let them in'); return isIn(p); }, 60_000, 700);
/**
 * Windows PowerShell: the windows of the Genie started as `root` are brought back if minimised, and every other Genie's window is
 * minimised, as a press on its own minimise button does it. By whose window it is, not by which lies on top: the one wanted may
 * have been minimised itself, when the other one's turn came. `under`: the topmost of its own goes too, for the one behind it.
 */
const ONLY = (root, under) => `
Add-Type -Namespace W -Name U -MemberDefinition @'
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
[DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
'@
$parent = @{}
Get-CimInstance Win32_Process | ForEach-Object { $parent[[int]$_.ProcessId] = [int]$_.ParentProcessId }
$all = @(); $h = [IntPtr]::Zero
while (($h = [W.U]::FindWindowEx([IntPtr]::Zero, $h, 'Chrome_WidgetWin_1', [NullString]::Value)) -ne [IntPtr]::Zero) { if ([W.U]::IsWindowVisible($h) -and [W.U]::GetWindowTextLength($h) -gt 0) { $all += $h } }
$top = $${under ? 'true' : 'false'}
foreach ($h in $all) {
  $owner = [uint32]0; $null = [W.U]::GetWindowThreadProcessId($h, [ref]$owner)
  $at = [int]$owner; $mine = $false
  for ($n = 0; $n -lt 32 -and $at; $n++) { if ($at -eq ${Number(root)}) { $mine = $true; break }; $at = $parent[$at] }
  if ($mine -and $top) { $top = $false; $null = [W.U]::ShowWindow($h, 6); "window $h of $owner, on top, minimised" }
  elseif ($mine) { if ([W.U]::IsIconic($h)) { $null = [W.U]::ShowWindow($h, 9); "window $h of $owner brought back" } else { "window $h of $owner stays" } }
  elseif (-not [W.U]::IsIconic($h)) { $null = [W.U]::ShowWindow($h, 6); "window $h of $owner minimised" }
}
`;
/** Windows gives a page that another window covers wholly no presses and no pictures, so only the windows of `side` are left on the screen, and `page` is seen. */
async function uncover(side, page = side.page) {
    if (process.platform !== 'win32') return;
    const visible = () => page.evaluate('document.visibilityState === "visible"');
    for (let n = 0; n < 4 && !(await visible()); n += 1) {
        const r = spawnSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(ONLY(side.child.pid, n % 2 === 1), 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
        say(`  ${side.name}'s window: ${(r.stdout || r.stderr || String(r.error)).trim().replace(/\s*\n\s*/g, '; ').slice(0, 300)}`);
        await until(visible, 8_000);
    }
    if (!(await visible())) throw new Error(`${side.name}: its window is covered, so nothing pressed there would count`);
}
const MENU_ROW = `[data-connect-menu] [data-tynn-workstations="shared"] [data-tynn-workstation-row="${HOST_WORKSTATION}"]`;
const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

try {
    const g = live = await twoGenies({
        out: OUT, say, tynn: answers, grant: { cap: 'control', scope: [`workspace:${WORKSPACE}`] },
        host: { seed: (d) => {
            const other = join(d.home, OTHER);
            mkdirSync(other, { recursive: true });
            writeFileSync(join(d.workspace, 'project.json'), `${JSON.stringify({ name: 'Shop front' }, null, 2)}\n`);
            writeFileSync(join(other, 'project.json'), `${JSON.stringify({ name: 'Booking desk' }, null, 2)}\n`);
            writeFileSync(join(d.runtime, 'workspaces.json'), JSON.stringify([{ id: WORKSPACE, path: d.workspace }, { id: OTHER, path: other }]));
        } },
    });
    g.state.link = true; g.state.until = at(2);
    await g.host.start(); await g.viewer.start();
    const mine = g.host.page, theirs = g.viewer.page;
    if (!(await until(() => g.relay.hosts.has(HOST_WORKSTATION), 90_000))) throw new Error('the host never reached the relay');

    // ── THE PERSON WHO OPENED A LINK (#1320) ──
    await uncover(g.viewer);
    await click(theirs, '[data-system-icon="Connect"]');
    await has(theirs, MENU_ROW, 30_000);
    // The menu is placed before it is seen: until then it has no words.
    const until1 = await until(() => text(theirs, MENU_ROW), 10_000);
    check(until1?.includes(`until ${day(g.state.until)}`), '1-the-machine-stands-under-shared-with-you-with-its-end-date', until1);
    check(await click(theirs, `${MENU_ROW} [data-action="open-workstation"]`), '1b-open-was-pressed');
    let there = await visit(g);
    check(await connected(g, there), '1c-it-opens');
    await there.evaluate('setTimeout(() => window.close(), 50); true');
    check(await until(async () => (await visits(g)).length === 0, 20_000), '2-CONTROL-disconnected');
    there.close();
    await uncover(g.viewer);
    if (!(await theirs.evaluate((s) => document.querySelector(s) !== null, MENU_ROW))) await click(theirs, '[data-system-icon="Connect"]');
    check(await has(theirs, `${MENU_ROW} [data-action="open-workstation"]`, 30_000), '2a-after-disconnecting-it-is-still-there', await text(theirs, MENU_ROW));
    await shot(theirs, '01-shared-with-you-after-disconnecting');
    await click(theirs, `${MENU_ROW} [data-action="open-workstation"]`);
    there = await visit(g);
    check(await connected(g, there), '2b-one-press-connects-again');

    // ── WHO HAS ACCESS ──
    await uncover(g.host);
    await go(mine, 'genie://settings/general');
    check(await click(mine, '[data-settings-nav="access"]') && await has(mine, '[data-who-has-access="read"]', 30_000), '3-the-page-is-in-the-menu-and-opens');
    const all = await rows(mine);
    const inUse = REAL ? 'In use' : 'In use by Rosa Quill';
    check(all.length === 6 && /Mara Lindqvist mara@example\.com, since .* Whole machine Full control Take away/.test(all.join('\n')) && /Tobias Renner .* Shop front Full control Take away/.test(all.join('\n')) && /Ines Okafor .* Shop front Only looks Take away/.test(all.join('\n'))
        && /sana@example\.com invited by email, since .* Whole machine Only looks Take away/.test(all.join('\n')) && /Not opened yet ends .* Booking desk Only looks End link/.test(all.join('\n')) && all.some((r) => r.startsWith(inUse) && /Shop front Full control End link$/.test(r)), '3a-everybody-is-on-it', all.join(' | '));
    check(/To Studio PC, the machine this Genie runs on/.test(await text(mine, PAGE) ?? '') && /Your other machines are managed on tynn\.ai/.test(await text(mine, '[data-access-others]') ?? ''), '3b-it-is-this-machine-and-says-where-the-others-are');
    check(tynn.asked.every((a) => a === `GET ${OWN}` || a.includes(OLDER)) && tynn.asked.includes(`GET ${OWN}`), '3c-no-machine-is-named-to-tynn', tynn.asked.join(', '));
    check(await mine.evaluate(() => [...document.querySelectorAll('h1, h2, h3')].filter((h) => h.textContent === 'Who has access').length) === 1, '3d-its-name-stands-there-once');
    await shot(mine, '02-who-has-access');
    const theme = (to) => mine.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), to);
    await theme('light'); await until(() => mine.evaluate(() => !document.documentElement.classList.contains('dark')), 10_000);
    await shot(mine, '03-who-has-access-light');
    await theme('dark'); await until(() => mine.evaluate(() => document.documentElement.classList.contains('dark')), 10_000);

    // TAKING IT AWAY: one confirmation, working, done.
    const tobias = `[data-access-id="${await rowId(mine, 'Tobias Renner')}"]`;
    await click(mine, `${tobias} [data-action="take-away"]`);
    check(/Tobias Renner is cut off at once/.test(await text(mine, '[data-access-confirm]') ?? ''), '4-it-asks-once-and-says-what-it-does', await text(mine, '[data-access-confirm]'));
    await shot(mine, '04-asked-first');
    const before = tynn.asked.filter((a) => a.startsWith('DELETE')).length;
    await click(mine, '[data-action="access-keep"]');
    check(await gone(mine, '[data-access-confirm]') && tynn.asked.filter((a) => a.startsWith('DELETE')).length === before && await has(mine, tobias), '4b-Keep-changes-nothing');
    let release = holding();
    await click(mine, `${tobias} [data-action="take-away"]`);
    await click(mine, '[data-action="access-confirm"]');
    check(await has(mine, '[data-action="access-confirm"][aria-busy="true"]', 5_000), '4c-it-shows-at-once-that-it-works');
    await shot(mine, '05-being-taken-away');
    release();
    check(await gone(mine, tobias) && await until(() => mine.evaluate(() => document.body.innerText.includes('Tobias Renner can no longer open Studio PC')), 8_000), '4d-gone-and-said-so');
    await mine.shot(join(OUT, '06-taken-away.png'));

    // A NEW LINK, with the one share form there is.
    await click(mine, '[data-action="new-share-link"]');
    check(await has(mine, '[data-new-share-link] [data-share-reach]'), '5-the-share-form-with-the-workspace-to-choose', await text(mine, '[data-new-share-link]'));
    await shot(mine, '07-new-share-link');
    release = holding();
    await click(mine, '[data-new-share-link] [data-action="mint-share-link"]');
    check(await has(mine, '[data-action="mint-share-link"][aria-busy="true"]', 5_000), '5b-it-shows-that-it-works');
    release();
    check(await has(mine, '[data-share-minted]'), '5c-the-link-is-shown', await text(mine, '[data-share-minted]'));
    const url = await mine.evaluate(() => document.querySelector('[data-share-minted] code')?.textContent ?? '');
    check(/\/invites\/accept\//.test(url) && /Opens Shop front on Studio PC, with control\. It ends on /.test(await text(mine, '[data-share-minted]') ?? ''), '5d-with-what-it-opens-and-until-when', await text(mine, '[data-share-minted]'));
    await shot(mine, '08-your-share-link');
    await click(mine, '[data-action="share-link-done"]');
    check(await gone(mine, '[data-share-minted]') && (await rows(mine)).filter((r) => r.includes('Not opened yet')).length === 2 && !(await mine.evaluate((u) => document.documentElement.innerHTML.includes(u), url)), '5e-then-it-is-in-the-list-and-its-address-nowhere');

    // ENDING A LINK WHILE ITS GUEST IS CONNECTED.
    const WHY = 'The owner of this machine cancelled the share link that opened it. Ask them for a new one.';
    tynn.guestLink = await rowId(mine, 'In use');
    check(await isIn(there), '6-CONTROL-the-guest-is-connected');
    await click(mine, `[data-access-id="${tynn.guestLink}"] [data-action="end-link"]`);
    const pressed = Date.now();
    await click(mine, '[data-action="access-confirm"]');
    const cut = await until(async () => !(await isIn(there)), 20_000, 200);
    check(cut === true && Date.now() - pressed < 15_000, '6b-the-guest-is-cut-off-at-once', `${Date.now() - pressed} ms after the press`);
    check(await gone(mine, `[data-access-id="${tynn.guestLink}"]`), '6c-the-link-is-gone-from-the-page');
    await mine.shot(join(OUT, '09-link-ended.png'));
    check(await until(() => there.evaluate((w) => document.body.innerText.includes(w) && !document.body.innerText.includes('is restarting'), WHY), 30_000), '6d-and-their-window-says-why', await text(there, 'body'));
    await uncover(g.viewer, there);
    await shot(there, '10-the-guest-is-cut-off');
    await there.evaluate('setTimeout(() => window.close(), 50); true'); there.close();
    await until(async () => (await visits(g)).length === 0, 20_000);

    // THE GUEST AFTERWARDS: off the list, and the link itself says why.
    await uncover(g.viewer);
    if (await theirs.evaluate(() => document.querySelector('[data-connect-menu]') !== null)) await click(theirs, '[data-system-icon="Connect"]');
    await click(theirs, '[data-system-icon="Connect"]');
    check(await gone(theirs, MENU_ROW, 45_000), '7-the-machine-left-the-list');
    await click(theirs, '[data-action="paste-share-link"]');
    await click(theirs, '[data-share-link-input]');
    await theirs.send('Input.insertText', { text: `genie://workstation/open?id=${HOST_WORKSTATION}&workspace=${WORKSPACE}&name=${HOST_NAME}` });
    await click(theirs, '[data-action="open-share-link"]');
    const told = await until(async () => { for (const t of (await g.viewer.targets()).filter((x) => x.type === 'page')) { const p = await Page.connect(t.webSocketDebuggerUrl); const yes = await p.evaluate((w) => document.body.innerText.includes(w), WHY).catch(() => false); if (yes) return p; p.close(); } return null; }, 60_000, 1_000);
    check(told !== null, '7b-the-cancelled-link-says-so-in-plain-words');
    if (told) { await uncover(g.viewer, told); await shot(told, '11-the-cancelled-link'); told.close(); }

    // ── LOCKED ──
    await uncover(g.host);
    if (REAL) check((await real('POST', `${OWN}/lock`, null))[0] === 200, '8-CONTROL-locked-at-tynn'); else tynn.status = 'locked';
    check(await reopen(mine, 'read') && /Studio PC is locked/.test(await text(mine, '[data-access-held]') ?? ''), '8b-a-locked-machine-says-so', await text(mine, '[data-access-held]'));
    check(await off(mine, 'new-share-link') && /Unlock on tynn\.ai/.test(await text(mine, '[data-access-held]') ?? ''), '8c-no-link-is-made-and-it-says-where-to-unlock');
    check(await mine.evaluate(() => (document.querySelector('[data-access-held] svg')?.getBoundingClientRect().width ?? 0) >= 12), '8f-with-its-lock');
    await shot(mine, '12-locked');
    const ines = `[data-access-id="${await rowId(mine, 'Ines Okafor')}"]`;
    await click(mine, `${ines} [data-action="take-away"]`); await click(mine, '[data-action="access-confirm"]');
    check(await gone(mine, ines) && !(await rows(mine)).some((row) => row.includes('Ines Okafor')), '8d-taking-away-still-works');
    if (!REAL) {
        tynn.status = 'active';
        check(await reopen(mine, 'read') && await gone(mine, '[data-access-held]'), '8e-CONTROL-unlocked-again');
    }
    // From here on the stand-in answers: what the page says when Tynn does not.
    if (REAL) {
        const same = (a, b, path = '') => (Array.isArray(a) && Array.isArray(b) ? (a.length > 0 && b.length > 0 ? same(a[0], b[0], `${path}[]`) : []) : a && b && typeof a === 'object' && typeof b === 'object'
            ? Object.keys(b).flatMap((k) => (k in a ? same(a[k], b[k], `${path}.${k}`) : ['state', 'claimed_by'].includes(k) ? [] : [`${path}.${k}`])) : []);
        const page = tynn.answers[`GET ${OWN} 200`], made = tynn.answers[`POST ${OWN}/share-links 201`];
        writeFileSync(join(OUT, 'tynn-answers.json'), `${JSON.stringify(tynn.answers, null, 2)}\n`);
        const missing = [...same(page, standIn('GET', OWN)[1]), ...same(made, standIn('POST', `${OWN}/share-links`, { capability: 'readonly', workspace: WORKSPACE, expires_in_days: 7 })[1])];
        check(page && made && missing.length === 0, '9-the-stand-in-answers-in-the-fields-of-the-real-tynn', missing.join(', '));
    }

    // ── TYNN DOES NOT ANSWER, WITH THE PAGE OPEN ──
    if (!REAL) {
        const mara = `[data-access-id="${await rowId(mine, 'Mara Lindqvist')}"]`;
        await click(mine, `${mara} [data-action="take-away"]`);
        tynn.mode = 'drop';
        await click(mine, '[data-action="access-confirm"]');
        check(await has(mine, '[data-who-has-access="offline"]', 45_000) && /Tynn could not be reached.*This is what it said at/.test(await text(mine, PAGE) ?? ''), '10-it-says-so-and-when-the-list-is-from', await text(mine, '[data-access-notice]'));
        check(await has(mine, mara) && await off(mine, 'take-away') && await off(mine, 'end-link') && await off(mine, 'new-share-link'), '10b-the-list-stays-and-nothing-on-it-can-be-pressed');
        check(await has(mine, '[data-action-refused="access.take-away"]', 15_000) && /Tynn could not be reached/.test(await text(mine, '[data-action-refused="access.take-away"]') ?? ''), '10c-the-press-says-it-was-not-done', await text(mine, '[data-action-refused]'));
        await shot(mine, '13-tynn-not-reached');
        tynn.mode = 'own';
        await click(mine, '[data-action="access-try-again"]');
        check(await has(mine, '[data-who-has-access="read"]', 30_000) && await has(mine, mara) && !(await off(mine, 'take-away')), '10d-try-again-brings-it-back');
    }

    // THE SAME LINKS IN A WORKSPACE'S OWN SHARE (#1320), from a Tynn whose links last.
    if (!REAL) {
        tynn.links.push(link('ln_rosa_2', 'control', [WORKSPACE], 2, true));
        await go(mine, `genie://workspace/${WORKSPACE}`);
        check(await click(mine, '[data-action="share-workspace"]') && await has(mine, '[data-share-link-row="ln_rosa_2"]', 30_000), '11-the-share-dialog-opens');
        const rosa = await text(mine, '[data-share-link-row="ln_rosa_2"]');
        check(/until .*In use by Rosa Quill.*Cancel$/.test(rosa ?? ''), '11b-who-holds-it-until-when-and-Cancel', rosa);
        await shot(mine, '14-share-dialog');
        release = holding();
        await click(mine, '[data-share-link-row="ln_rosa_2"] [data-action="revoke-share-link"]');
        check(/Cancelling/.test(await text(mine, '[data-share-link-row="ln_rosa_2"] [data-share-revoke-step]') ?? ''), '11c-Cancel-shows-that-it-works');
        release();
        check(await gone(mine, '[data-share-link-row="ln_rosa_2"]') && /Cancelled/.test(await text(mine, '[data-share-revoked]') ?? ''), '11d-and-what-it-did', await text(mine, '[data-share-revoked]'));
        await mine.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await mine.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await gone(mine, '[data-share-form]');
    }

    // ── A TYNN WITHOUT THESE CALLS, ONE THAT DOES NOT SHOW THE MACHINE, AND SIGNED OUT ──
    if (!REAL) {
        tynn.mode = 'older';
        check(await reopen(mine, 'links-only') && /tynn\.ai cannot show everybody with access here yet/.test(await text(mine, PAGE) ?? '') && (await rows(mine)).length > 0, '12-an-older-tynn-shows-its-links-and-says-the-rest', await text(mine, '[data-access-notice]'));
        await shot(mine, '15-an-older-tynn');
        tynn.mode = 'hidden';
        check(await reopen(mine, 'not-shown') && /Tynn does not show this machine to this Genie/.test(await text(mine, PAGE) ?? ''), '12b-not-shown-is-said-as-that');
        await shot(mine, '16-not-shown');
        tynn.mode = 'out';
        check(await reopen(mine, 'signed-out') && /You are signed out of Tynn/.test(await text(mine, PAGE) ?? ''), '12c-signed-out-says-so');
        await shot(mine, '17-signed-out');
        check(await click(mine, '[data-action="access-sign-in"]') && await has(mine, '[data-settings-page="tynn"]'), '12d-and-leads-to-signing-in');
    }
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `99-at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
