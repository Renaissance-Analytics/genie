#!/usr/bin/env node
/**
 * Tynn #1323: a cloud machine never locks. TWO real Genies over the relay, on a TEST MACHINE only.
 *   node scripts/cloud-never-locks-cdp.mjs <out>
 * One machine, first a person's own computer and then, by Tynn's word, a cloud machine, with a guest connected all the while: its own
 * window with Block changes in both places (Settings > Network > Remote access, and the bar that says who is connected), blocked, and
 * then allowed again and neither place offering it, from the next answer of Tynn on and from the start of the host after a restart.
 *
 * WHO ANSWERS: the stand-in Tynn of two-genies-relay.mjs. `is_local` is what it says of the machine; the asking is genie-host's own,
 * every five minutes, so this row waits for one.
 * `### cloud-never-locks <check>=PASS|FAIL`, then `### cloud-never-locks=`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { HOST_NAME, HOST_WORKSTATION, Page, twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/cloud-never-locks');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### cloud-never-locks ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' || detail === undefined ? '' : `  ${String(detail).slice(0, 480)}`}`); if (!ok) failures.push(name); return ok; };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### cloud-never-locks=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-16-min-cap'); void over(); }, 16 * 60_000).unref();

const OWN = '/api/v1/this-workstation', LINK = 'ln_guest', DAY = 86_400_000, at = (days) => new Date(Date.now() + days * DAY).toISOString();
/** What Who has access asks: the machine and the guest's own link, which can be ended. */
const answers = async (method, path, _body, side) => {
    if (side !== 'host' || !path.startsWith(OWN)) return null;
    if (!live) return 'drop'; // The row is over and its machines are being ended: what one of them still asks gets no answer.
    const { state } = live;
    if (method === 'GET' && path === OWN) return [200, { workstation: { id: HOST_WORKSTATION, name: 'Studio PC', is_local: state.local, status: 'active', role: state.local ? 'pilot' : 'drone' }, manage_url: `https://tynn.ai/workstations/${HOST_WORKSTATION}?tab=access`, shares: [], accepted_invites: [],
        links: state.active ? [{ id: LINK, email: null, capability: 'control', all_workspaces: false, workspace_ids: [WORKSPACE], expires_at: at(2), created_at: at(-1), claimed: true, state: 'connected', claimed_by: { id: 'user-viewer', name: 'Visiting Person', email: 'visitor@example.invalid' } }] : [] }];
    if (method === 'DELETE' && path === `${OWN}/share-links/${LINK}`) { state.active = false; return [200, { ok: true }]; }
    return null;
};

const shot = async (p, name) => { await closeWhatsNew((expression) => p.evaluate(expression)); await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 868, button: 'none' }); await sleep(500); await p.shot(join(OUT, `${name}.png`)); };
const go = async (p, section) => { await p.evaluate((r) => { window.location.hash = r; return true; }, `genie://settings/${section}`); await sleep(400); };
const act = (p, action) => p.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then((v) => JSON.stringify(v ?? null), (e) => `refused: ${e.message ?? e}`), action);
const PAGE_LOCK = '[data-remote-lock] button', BAR = '[data-connected-here]', BAR_LOCK = '[data-action="connected-here-lock"]', BAR_UNLOCK = '[data-action="connected-here-unlock"]';
const isIn = (p) => p.evaluate(() => window.genieTestRemote?.state()?.connected === true);
const sideways = (p) => p.evaluate(() => { const e = document.querySelector('[data-settings-sidebar]'), i = [...e.querySelectorAll('[data-settings-nav] svg')].map((s) => { const b = s.getBoundingClientRect(), c = e.getBoundingClientRect(); return Math.round(b.left + b.width / 2 - (c.left + c.width / 2)); }); return { menu: document.querySelector('[data-settings-menu]').getAttribute('data-settings-menu'), over: e.scrollWidth - e.clientWidth, offCentre: [...new Set(i)] }; });
/** Both places at once: the page is open, and the bar is over it for as long as the guest is connected. */
async function offered(p) {
    await go(p, 'remote');
    await has(p, '[data-remote]'); await has(p, BAR, 30_000);
    return { page: await text(p, PAGE_LOCK), bar: await p.evaluate((a, b) => document.querySelector(a) ? 'Block changes' : document.querySelector(b) ? 'Allow changes' : null, BAR_LOCK, BAR_UNLOCK) };
}
async function visit(g) {
    await g.viewer.page.evaluate((id, name) => window.genie.remoteWindows.open(`relay:${id}`, name), HOST_WORKSTATION, HOST_NAME);
    const target = await until(async () => (await g.viewer.targets()).find((t) => t.type === 'page' && decodeURIComponent(String(t.url)).includes(`remote=relay:${HOST_WORKSTATION}`)), 60_000);
    if (!target) throw new Error('the window of the machine never opened');
    const p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    const letIn = async () => { await closeWhatsNew((expression) => g.host.page.evaluate(expression)); return g.host.page.evaluate(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (!b || b.disabled) return false; b.click(); return true; }); };
    if (!(await until(async () => { await letIn(); return isIn(p); }, 60_000, 700))) throw new Error('the guest never got in');
    return p;
}

try {
    const g = live = await twoGenies({ out: OUT, say, tynn: answers, grant: { cap: 'control', scope: [`workspace:${WORKSPACE}`] }, host: { seed: (d) => writeFileSync(join(d.workspace, 'project.json'), `${JSON.stringify({ name: 'Shop front' }, null, 2)}\n`) } });
    g.state.link = true; g.state.local = true;
    await g.host.start(); await g.viewer.start();
    let mine = g.host.page;
    if (!(await until(() => g.relay.hosts.has(HOST_WORKSTATION), 90_000))) throw new Error('the host never reached the relay');
    await uncover(g.host);
    let guest = await visit(g);
    await uncover(g.host);

    // ── A PERSON'S OWN COMPUTER ──
    let now = await offered(mine);
    check(now.page === 'Block changes' && now.bar === 'Block changes', '1-CONTROL-its-own-computer-offers-it-in-both-places', JSON.stringify(now));
    await shot(mine, '01-own-computer');
    const menu = await sideways(mine);
    check(menu.menu === 'icons' && menu.over <= 0 && menu.offCentre.every((n) => Math.abs(n) <= 1), '1b-the-icon-list-does-not-scroll-sideways', JSON.stringify(menu));
    await click(mine, PAGE_LOCK);
    check(await has(mine, BAR_UNLOCK) && (await text(mine, PAGE_LOCK)) === 'Allow changes', '2-CONTROL-it-blocks-as-before', JSON.stringify(await offered(mine)));
    await shot(mine, '02-own-computer-changes-blocked');

    // ── TYNN SAYS IT IS A CLOUD MACHINE ── heard at genie-host's next asking, within five minutes.
    g.state.local = false;
    const began = Date.now();
    check(await until(async () => await gone(mine, BAR_UNLOCK, 500), 330_000, 1_000), '3-changes-are-allowed-again-by-itself', `${Math.round((Date.now() - began) / 1000)} s after Tynn began to say so`);
    now = await offered(mine);
    check(now.page === null && now.bar === null, '3b-neither-place-offers-it', JSON.stringify(now));
    const line = /changes are allowed on \S+ again: Tynn says it is a cloud machine, where they are never blocked/g;
    check((g.host.log().match(line) ?? []).length === 1, '3c-the-log-says-so-once', g.host.log().split('\n').find((l) => /changes are allowed/.test(l)));
    check(await isIn(guest), '3d-the-guest-is-still-connected');
    await shot(mine, '03-cloud-machine');
    const answer = await act(mine, { kind: 'remote.lock' });
    check(/runs in the cloud .* never blocked/.test(answer) && (await offered(mine)).bar === null, '4-genie-host-refuses-it-asked-for-all-the-same', answer);
    await act(mine, { kind: 'settings.set', key: 'theme', value: 'light' }); await until(() => mine.evaluate(() => !document.documentElement.classList.contains('dark')), 10_000);
    await shot(mine, '04-cloud-machine-light');
    await act(mine, { kind: 'settings.set', key: 'theme', value: 'dark' });

    // ── FROM THE START OF THE HOST ──
    await guest.evaluate('setTimeout(() => window.close(), 50); true').catch(() => {}); guest.close();
    mine = await g.host.restart();
    if (!(await until(() => g.relay.hosts.has(HOST_WORKSTATION), 90_000))) throw new Error('the host never came back to the relay');
    await uncover(g.viewer);
    guest = await visit(g);
    await uncover(g.host);
    now = await offered(mine);
    check(now.page === null && now.bar === null, '5-after-a-restart-too', JSON.stringify(now));

    // ── ONE PERSON'S CONNECTION ENDS THERE ──
    await go(mine, 'access');
    check(await has(mine, '[data-who-has-access="read"]', 30_000) && await isIn(guest), '6-CONTROL-the-guest-is-in-the-list-and-connected');
    await click(mine, `[data-access-id="${LINK}"] [data-action="end-link"]`);
    await has(mine, '[data-action="access-confirm"]');
    await shot(mine, '05-cloud-machine-end-one-connection');
    await click(mine, '[data-action="access-confirm"]');
    check(await until(async () => !(await isIn(guest)), 45_000, 300) && await gone(mine, BAR, 20_000), '6b-ended-and-nobody-is-connected-any-more');
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `99-at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
