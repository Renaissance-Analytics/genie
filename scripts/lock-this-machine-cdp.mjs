#!/usr/bin/env node
/**
 * Tynn #1293: this machine locked, opened to fewer people and taken off Tynn, from Settings > Network > Who has access. THREE real
 * Genies over the relay, on a TEST MACHINE only.
 *   node scripts/lock-this-machine-cdp.mjs <out>
 * Two people are connected to the machine at once: one with access that did not come by a share link, one by a share link. Fewer let
 * in ends the first one's session and not the second one's; a refused change ends neither. Then the lock, the removal, which lasts
 * over a restart, and adding it again; and what the page says of a cloud machine, a link that is over and a Genie too old for Tynn.
 * Every press is a real mouse press. One state a picture.
 *
 * WHO ANSWERS: the stand-in Tynn of two-genies-relay.mjs. It goes on calling both people's grants active after fewer are let in, as
 * tynn.ai does until they run out: that the first one's session ends is this machine's own doing.
 * With GENIE_REAL_TYNN (real-tynn.mjs) this machine's own calls are answered by that Tynn, and only what depends on it is checked.
 * `### lock-this-machine <check>=PASS|FAIL`, then `### lock-this-machine=`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { askReal, authenticator, onTynn, REAL } from './real-tynn.mjs';
import { HOST_NAME, HOST_WORKSTATION, Page, twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/lock-this-machine');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### lock-this-machine ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' || detail === undefined ? '' : `  ${String(detail).slice(0, 480)}`}`); if (!ok) failures.push(name === 'the-row-ran-to-its-end' ? `${name} (${String(detail).split('\n')[0]})` : name); return ok; };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer, g.second]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### lock-this-machine=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-16-min-cap'); void over(); }, 16 * 60_000).unref();

// ── TYNN ── what this machine's own calls answer, in the fields of tynn.ai's ThisWorkstationController.
const DAY = 86_400_000, at = (days) => new Date(Date.now() + days * DAY).toISOString(), OWN = '/api/v1/this-workstation', CODE = '271828', MANAGE = `https://tynn.ai/workstations/${HOST_WORKSTATION}?tab=access`;
const share = (id, grantee_name, email, capability, workspaces, days) => ({ id, grantee_name, grantee_email: email, capability, all_workspaces: workspaces === null, workspace_ids: workspaces ?? [], created_at: at(-days) });
const tynn = { status: 'active', local: true, twoFactor: undefined, tooOld: false, hold: null, asked: [], codes: [],
    shares: [share('sh_second', 'Second Person', 'second@example.invalid', 'control', null, 104), share('sh_ines', 'Ines Okafor', 'ines@example.com', 'readonly', [WORKSPACE], 82)] };
const WRONG = 'That authenticator code is not valid. Enter the current code from your authenticator app.';
async function answers(method, path, body, side, headers) {
    if (side !== 'host' || !path.startsWith(OWN)) return null;
    if (!live) return 'drop'; // The row is over and its machines are being ended: what one of them still asks gets no answer.
    const { state } = live;
    tynn.asked.push(`${method} ${path}`);
    if (REAL) {
        const [status, said] = await askReal(method, path, body, headers['tynn-version']);
        say(`  Tynn itself: ${method} ${path} -> ${status}${status >= 400 ? ` ${JSON.stringify(said).slice(0, 200)}` : ''}`);
        // What follows for the guests' calls, which the stand-in answers.
        if (status < 300 && method === 'PUT') state.role = body.role;
        if (status < 300 && ((method === 'POST' && path === `${OWN}/lock`) || (method === 'DELETE' && path === OWN))) { state.active = false; state.removed = method === 'DELETE'; }
        return [status, said];
    }
    if (tynn.tooOld) return [426, { code: 'update_genie', message: 'This Genie is older than Tynn.', min_genie: '2.0.0-beta.99' }];
    if (state.removed) return [410, { error: 'workstation_removed', message: 'This machine was removed from Tynn.' }];
    if (method !== 'GET' && tynn.hold) await tynn.hold;
    const workstation = { id: HOST_WORKSTATION, name: 'Studio PC', is_local: tynn.local, status: tynn.status, role: state.role ?? 'pilot' };
    if (method === 'GET' && path === OWN) {
        return [200, { workstation, manage_url: MANAGE, ...(tynn.twoFactor === undefined ? {} : { two_factor: tynn.twoFactor }), shares: tynn.shares, accepted_invites: [],
            links: [{ id: 'ln_guest', email: null, capability: 'control', all_workspaces: false, workspace_ids: [WORKSPACE], expires_at: at(2), created_at: at(-1), claimed: true, state: 'connected', claimed_by: { id: 'user-viewer', name: 'Visiting Person', email: 'visitor@example.invalid' } }] }];
    }
    if (tynn.status === 'locked') return [409, { error: 'workstation_held', message: 'This machine is locked. Unlock it on tynn.ai first.' }];
    if (method === 'PUT' && path === `${OWN}/role`) {
        tynn.codes.push(body.code);
        if (body.code !== CODE) return [422, { message: WRONG, errors: { code: [WRONG] } }];
        state.role = body.role;
        return [200, { workstation: { ...workstation, role: body.role } }];
    }
    if (method === 'POST' && path === `${OWN}/lock`) { tynn.status = 'locked'; state.active = false; return [200, { ok: true }]; }
    if (method === 'DELETE' && path === OWN) { state.removed = true; state.active = false; return [200, { ok: true }]; }
    return null;
}
/** Held until let go, so what a button shows while it works can be seen. */
const holding = () => { let go; tynn.hold = new Promise((r) => { go = r; }); return () => { tynn.hold = null; go(); }; };

/** The mouse off everything, what moves come to rest, and no note over the page of what this machine has no network for. */
const shot = async (p, name) => { await closeWhatsNew((expression) => p.evaluate(expression)); await p.evaluate(() => { for (const b of document.querySelectorAll('button')) if (b.innerText === 'Dismiss') b.click(); return true; }); await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 868, button: 'none' }); await sleep(500); await p.shot(join(OUT, `${name}.png`)); };
const go = async (p, route) => { await p.evaluate((r) => { window.location.hash = r; return true; }, route); await sleep(400); };
const type = async (p, selector, words) => {
    await click(p, selector);
    await p.evaluate((s) => { const e = document.querySelector(s); (e.matches('input') ? e : e.querySelector('input')).select(); return true; }, selector);
    await p.send('Input.insertText', { text: words });
};
const typed = (p, selector) => p.evaluate((s) => { const e = document.querySelector(s); return e === null ? null : (e.matches('input') ? e : e.querySelector('input')).value; }, selector);
const hrefOf = (p, action) => p.evaluate((a) => document.querySelector(`[data-action="${a}"]`)?.getAttribute('href') ?? null, action);
const none = (p, ...actions) => p.evaluate((all) => all.every((a) => document.querySelector(`[data-action="${a}"]`) === null), actions);
const off = (p, action) => p.evaluate((a) => document.querySelector(`[data-action="${a}"]`)?.disabled === true, action);
const PAGE = '[data-who-has-access]', FIELD = '[data-let-in-code]';
async function reopen(p, state) {
    await go(p, 'genie://settings/remote');
    await gone(p, PAGE);
    await click(p, '[data-settings-nav="access"]');
    return (await has(p, `[data-who-has-access="${state}"]`, 30_000)) === true;
}
const isIn = (p) => p.evaluate(() => window.genieTestRemote?.state()?.connected === true);
async function visit(g, side) {
    await side.page.evaluate((id, name) => window.genie.remoteWindows.open(`relay:${id}`, name), HOST_WORKSTATION, HOST_NAME);
    const target = await until(async () => (await side.targets()).find((t) => t.type === 'page' && decodeURIComponent(String(t.url)).includes(`remote=relay:${HOST_WORKSTATION}`)), 60_000);
    if (!target) throw new Error(`${side.name}: the window of the machine never opened`);
    const p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    const letIn = async () => { await closeWhatsNew((expression) => g.host.page.evaluate(expression)); return g.host.page.evaluate(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (!b || b.disabled) return false; b.click(); return true; }); };
    check(await until(async () => { if (await letIn()) say('  the person there let them in'); return isIn(p); }, 60_000, 700), `0-CONTROL-the-${side.name}-is-connected`);
    return p;
}

/**
 * WITH THE REAL TYNN (GENIE_REAL_TYNN): every call of this page is answered by it, the guests' own calls by the stand-in. What it
 * refuses, and what is so there afterwards, is what the page has to go by; how each state looks is the rest of this row's.
 */
async function withTynnItself(mine, guest, other) {
    const app = authenticator(), dialog = () => text(mine, '[data-let-in]').then((t) => t ?? '');
    const confirm = async (code) => { await type(mine, FIELD, code); await click(mine, '[data-action="let-in-confirm"]'); };
    const now = async () => (await askReal('GET', OWN, null, '2026-12-01'));
    const were = await now();
    check(were[0] === 200 && were[1].workstation.role === 'pilot' && were[1].workstation.is_local === true, 'r0-CONTROL-the-machine-at-tynn', JSON.stringify(were[1]?.workstation));
    await click(mine, '[data-action="let-in-change"]');
    if (await has(mine, FIELD, 5_000)) await confirm('111222');
    check(await has(mine, '[data-access-no-authenticator]') && await isIn(other), 'r1-no-authenticator-at-tynn-is-said', await dialog());
    onTynn('two-factor', app.secret);
    await click(mine, '[data-action="authenticator-look"]');
    check(await has(mine, FIELD), 'r1b-set-up-there-the-field-is-here');
    const right = app.code();
    await confirm(right === '111222' ? '222111' : '111222');
    check(await until(async () => /That authenticator code is not valid/.test(await dialog()), 15_000) && await isIn(other) && (await now())[1].workstation.role === 'pilot', 'r2-tynn-refuses-a-wrong-code-and-nobody-is-cut-off', await dialog());
    await confirm(app.code());
    check(await until(async () => !(await isIn(other)), 20_000, 100) && await isIn(guest), 'r3-the-right-code-cuts-off-the-one-without-a-link-only');
    check((await now())[1].workstation.role === 'drone' && await has(mine, '[data-access-not-let-in]') && await has(mine, '[data-action="let-in-on-tynn"]'), 'r3b-so-at-tynn-and-on-the-page');
    await click(mine, '[data-action="lock-machine"]');
    await click(mine, '[data-action="lock-confirm"]');
    check(await until(async () => !(await isIn(guest)), 20_000, 200) && await has(mine, '[data-access-held="locked"]') && (await now())[1].workstation.status === 'locked', 'r4-locked-at-tynn-and-the-guest-is-cut-off');
    const held = await askReal('DELETE', OWN, null, '2026-12-01');
    check(held[0] === 409, 'r4b-CONTROL-tynn-removes-no-locked-machine', JSON.stringify(held));
    onTynn('unlock'); live.state.active = true;
    await reopen(mine, 'read');
    await click(mine, '[data-action="remove-machine"]');
    await type(mine, '[data-remove-name]', 'Studio PC');
    await click(mine, '[data-action="remove-confirm"]');
    check(await has(mine, '[data-who-has-access="removed"]', 30_000), 'r5-removed-and-said-so', await text(mine, PAGE));
    const gone410 = await now();
    check(gone410[0] === 410 && gone410[1]?.error === 'workstation_removed', 'r5b-and-tynn-says-the-same-to-it', JSON.stringify(gone410));
    await shot(mine, 'r5-removed-at-tynn');
}

try {
    const g = live = await twoGenies({
        out: OUT, say, tynn: answers, grant: { cap: 'control', scope: [`workspace:${WORKSPACE}`] }, second: { grant: { cap: 'control', scope: ['host:all'], share_origin: 'member' } },
        host: { seed: (d) => writeFileSync(join(d.workspace, 'project.json'), `${JSON.stringify({ name: 'Shop front' }, null, 2)}\n`) },
    });
    g.state.link = true; g.state.until = at(2);
    await g.host.start(); await g.viewer.start(); await g.second.start();
    let mine = g.host.page;
    if (!(await until(() => g.relay.hosts.has(HOST_WORKSTATION), 90_000))) throw new Error('the host never reached the relay');
    await uncover(g.host);
    const guest = await visit(g, g.viewer), other = await visit(g, g.second);
    await uncover(g.host);
    check(await reopen(mine, 'read'), '1-the-page-opens');
    check(/You, from anywhere, and everybody listed here\. Change$/.test(await text(mine, '[data-access-let-in]') ?? '') && /Lock this machine .* You unlock it on tynn\.ai\. Lock Remove this machine from Tynn .* Remove$/.test(await text(mine, '[data-access-machine]') ?? ''), '1b-whom-it-lets-in-lock-and-remove', `${await text(mine, '[data-access-let-in]')} | ${await text(mine, '[data-access-machine]')}`);
    await shot(mine, '01-this-machine');

    if (REAL) { await withTynnItself(mine, guest, other); await over(); }

    // ── WITHOUT AN AUTHENTICATOR APP ──
    tynn.twoFactor = false;
    await reopen(mine, 'read');
    await click(mine, '[data-action="let-in-change"]');
    check(await has(mine, '[data-access-no-authenticator]') && (await typed(mine, FIELD)) === null && (await hrefOf(mine, 'authenticator-set-up')) === 'https://tynn.ai/account/security', '2-no-field-but-where-it-is-set-up', await text(mine, '[data-access-no-authenticator]'));
    await shot(mine, '02-no-authenticator');
    tynn.twoFactor = true;
    await click(mine, '[data-action="authenticator-look"]');
    check(await has(mine, FIELD), '2b-set-up-there-the-field-is-here');

    // ── A REFUSED CHANGE ENDS NOTHING ──
    check(/Still let in You, from your own machines, and people with a share link\. No longer let in People who have access without a share link, and you from a phone or a browser\. Whoever of them is connected now is cut off\. You can let more people in again only on tynn\.ai, not here\./.test(await text(mine, '[data-let-in]') ?? ''), '3-the-dialog-says-who-stays-and-who-does-not', await text(mine, '[data-let-in]'));
    check(await gone(mine, '[data-access-by-pin]', 1_000), '3b-nothing-of-PIN-devices-where-there-are-none');
    await shot(mine, '03-let-fewer-in');
    await type(mine, FIELD, '111 222');
    await click(mine, '[data-action="let-in-confirm"]');
    check(await until(async () => (await text(mine, '[data-let-in]') ?? '').includes(WRONG), 15_000) && (await typed(mine, FIELD)) === '111 222' && (await none(mine, 'refusal-dismiss')), '4-a-wrong-code-is-said-at-the-field-and-stays-there', await text(mine, '[data-let-in]'));
    await shot(mine, '04-wrong-code');
    await sleep(35_000);
    check((await isIn(guest)) && (await isIn(other)), '4b-a-refused-change-cuts-nobody-off-in-35-s');

    // ── FEWER LET IN ──
    let release = holding();
    await type(mine, FIELD, CODE);
    await click(mine, '[data-action="let-in-confirm"]');
    check(await has(mine, '[data-action="let-in-confirm"][aria-busy="true"]', 5_000), '5-it-shows-that-it-works');
    check((await isIn(guest)) && (await isIn(other)), '5b-CONTROL-both-are-connected-until-tynn-has-done-it');
    release();
    const began = Date.now();
    const cut = await until(async () => !(await isIn(other)), 20_000, 100), after = Date.now() - began;
    check(cut === true && after < 10_000, '5c-the-one-without-a-link-is-cut-off-at-once', `${after} ms after Tynn's answer`);
    check(await isIn(guest), '5d-the-one-with-a-share-link-stays');
    check(await gone(mine, '[data-let-in]') && await has(mine, '[data-action="let-in-on-tynn"]') && (await hrefOf(mine, 'let-in-on-tynn')) === MANAGE && await none(mine, 'let-in-change'), '5e-changed-back-only-on-tynn');
    check(/Nobody in this list is let in now, unless they also have a share link\. Their access counts again if you let more people in on tynn\.ai\./.test(await text(mine, '[data-access-people]') ?? ''), '5f-the-list-does-not-read-as-if-they-still-were', await text(mine, '[data-access-not-let-in]'));
    check(JSON.stringify(tynn.codes) === JSON.stringify(['111222', CODE]) && !g.host.log().includes(CODE), '5g-each-code-was-sent-once-and-is-not-in-the-log');
    await sleep(6_000); // its note goes by itself
    await shot(mine, '05-fewer-let-in');
    const theme = async (to) => { await mine.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), to); await until(() => mine.evaluate((d) => document.documentElement.classList.contains('dark') === d, to === 'dark'), 10_000); };
    await theme('light'); await shot(mine, '06-fewer-let-in-light'); await theme('dark');
    await sleep(35_000);
    check((await isIn(guest)) && !(await isIn(other)), '5h-35-s-later-it-is-still-so');
    await uncover(g.second, other);
    check(await until(async () => /This machine does not let you in any more\. Ask its owner for a share link\./.test(await text(other, 'body') ?? ''), 20_000) && !/is restarting/.test(await text(other, 'body') ?? ''), '5i-their-window-says-why', await text(other, 'body'));
    await uncover(g.second, other); // a window of Windows' own can have come over it in those twenty seconds
    await shot(other, '07-the-one-cut-off');

    // ── LOCKED ──
    await uncover(g.host);
    await click(mine, '[data-action="lock-machine"]');
    await has(mine, '[data-lock-machine]');
    check(/Everybody connected from somewhere else is cut off now, you included\. .* You unlock it on tynn\.ai, not here/.test(await text(mine, '[data-lock-machine]') ?? ''), '6-lock-says-beforehand-that-it-is-undone-on-tynn', await text(mine, '[data-lock-machine]'));
    await shot(mine, '08-lock');
    release = holding();
    await click(mine, '[data-action="lock-confirm"]');
    check(await has(mine, '[data-action="lock-confirm"][aria-busy="true"]', 5_000), '6b-it-shows-that-it-works');
    release();
    check(await until(async () => !(await isIn(guest)), 20_000, 200), '6c-the-guest-is-cut-off');
    check(await has(mine, '[data-access-held="locked"]') && (await off(mine, 'lock-machine')) && (await off(mine, 'remove-machine')) && (await hrefOf(mine, 'access-unlock')) === MANAGE && !(await mine.evaluate(() => [...document.querySelectorAll('button:not([data-action="access-unlock"])')].some((b) => /unlock/i.test(b.innerText)))), '6d-locked-and-unlocked-only-on-tynn', await text(mine, '[data-access-held]'));
    await sleep(6_000); // its note goes by itself
    await shot(mine, '09-locked');
    for (const p of [guest, other]) { await p.evaluate('setTimeout(() => window.close(), 50); true').catch(() => {}); p.close(); }

    // ── REMOVED ──
    tynn.status = 'active'; g.state.role = undefined;
    await reopen(mine, 'read');
    await click(mine, '[data-action="remove-machine"]');
    await has(mine, '[data-remove-machine]');
    check(/Ends Access of 2 people and 1 share link\. .* Stays Genie on this computer, with its workspaces, agents and files/.test(await text(mine, '[data-remove-machine]') ?? '') && await off(mine, 'remove-confirm'), '7-remove-names-what-ends-and-what-stays-and-waits-for-the-name', await text(mine, '[data-remove-machine]'));
    await type(mine, '[data-remove-name]', 'Studio PC');
    await shot(mine, '10-remove');
    await click(mine, '[data-action="remove-confirm"]');
    check(await has(mine, '[data-who-has-access="removed"]', 30_000) && /This computer is not on Tynn/.test(await text(mine, PAGE) ?? ''), '7b-off-tynn-and-said-so', await text(mine, PAGE));
    check(await until(() => !g.relay.hosts.has(HOST_WORKSTATION), 20_000), '7c-its-link-to-tynn-ended');
    await sleep(6_000); // its note goes by itself
    await shot(mine, '11-not-on-tynn');
    const registered = g.state.registered ?? 0;
    // A device paired by PIN, for the line about those: there from the next start.
    const paired = join(g.host.runtime, 'remote-devices.json');
    writeFileSync(paired, JSON.stringify({ devices: [{ id: 'dev_sample', label: 'Sample phone', pairedAt: at(-3), lastSeenAt: at(-1), tokenHash: '0'.repeat(64) }] }));
    mine = await g.host.restart();
    await uncover(g.host);
    check(await reopen(mine, 'removed'), '7d-after-a-restart-it-is-still-off');
    await sleep(20_000);
    check((g.state.registered ?? 0) === registered && !g.relay.hosts.has(HOST_WORKSTATION), '7e-and-did-not-register-itself', `${registered} before, ${g.state.registered ?? 0} after`);
    g.state.active = true;
    await click(mine, '[data-action="access-add-again"]');
    check(await has(mine, '[data-who-has-access="read"]', 45_000) && g.state.registered === registered + 1 && await until(() => g.relay.hosts.has(HOST_WORKSTATION), 60_000), '7f-one-press-adds-it-again');

    // ── A DEVICE PAIRED BY PIN ──
    check(JSON.parse(readFileSync(paired, 'utf8')).devices.length === 1, '8-CONTROL-there-is-a-paired-device');
    await click(mine, '[data-action="lock-machine"]');
    check(await has(mine, '[data-lock-paired]', 5_000) && await gone(mine, '[data-access-by-pin]', 1_000), '8b-it-is-said-that-the-lock-cuts-it-off-too', await text(mine, '[data-lock-paired]'));
    await shot(mine, '12-lock-with-a-paired-device');
    await click(mine, '[data-action="dialog-cancel"]');
    await gone(mine, '[data-lock-machine]');
    await click(mine, '[data-action="remove-machine"]');
    check(await has(mine, '[data-remove-machine] [data-access-by-pin]', 5_000), '8b2-and-that-removing-does-not', await text(mine, '[data-access-by-pin]'));
    await shot(mine, '12b-remove-with-a-paired-device');
    await click(mine, '[data-action="see-remote-access"]');
    check(await gone(mine, PAGE) && await until(async () => /Paired devices/i.test(await text(mine, 'body') ?? ''), 10_000), '8c-and-leads-to-remote-access');

    // ── A CLOUD MACHINE ──
    tynn.local = false; g.state.role = 'drone';
    check(await reopen(mine, 'read') && await none(mine, 'lock-machine', 'remove-machine', 'let-in-change', 'let-in-on-tynn') && (await hrefOf(mine, 'remove-on-tynn')) === MANAGE && !/Lock this machine/.test(await text(mine, PAGE) ?? ''), '9-a-cloud-machine-has-no-lock-and-is-removed-on-tynn', await text(mine, '[data-access-machine]'));
    await shot(mine, '13-a-cloud-machine');
    tynn.local = true; g.state.role = undefined;

    // ── A LINK THAT IS OVER, IN THE GUEST'S WINDOW ──
    g.state.active = false; g.state.over = 'link_cancelled';
    await uncover(g.viewer);
    await g.viewer.page.evaluate((id, name) => window.genie.remoteWindows.open(`relay:${id}`, name), HOST_WORKSTATION, HOST_NAME);
    const dead = await until(async () => { for (const t of (await g.viewer.targets()).filter((x) => x.type === 'page')) { const p = await Page.connect(t.webSocketDebuggerUrl); if (await p.evaluate(() => document.querySelector('[data-action="your-machines"]') !== null).catch(() => false)) return p; p.close(); } return null; }, 60_000, 1_000);
    if (check(dead !== null, '10-a-link-that-is-over-offers-the-machines-instead-of-Retry')) {
        await uncover(g.viewer, dead);
        await dead.size(1440, 900);
        check(await none(dead, 'retry-connect'), '10b-no-Retry');
        await shot(dead, '14-a-link-that-is-over');
        check(await click(dead, '[data-action="your-machines"]') && await has(dead, '[data-connect-dialog], [role="dialog"]', 15_000), '10c-and-shows-them', await text(dead, '[role="dialog"]'));
        await shot(dead, '15-your-machines');
        dead.close();
    }

    // ── A GENIE TOO OLD FOR TYNN ── last: from then on it asks Tynn nothing.
    await uncover(g.host);
    tynn.tooOld = true;
    check(await reopen(mine, 'offline') && !/Tynn could not be reached/.test(await text(mine, PAGE) ?? '') && /update/i.test(await text(mine, PAGE) ?? ''), '11-too-old-is-said-as-that', await text(mine, PAGE));
    await shot(mine, '16-genie-needs-an-update');
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer, live.second]) await s.page?.shot(join(OUT, `99-at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
