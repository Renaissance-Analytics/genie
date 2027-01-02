#!/usr/bin/env node
/**
 * ONE PRESS FOR EVERY AGENT'S NEW TYNN KEY (Tynn #1616): two real Genies over the relay, on a TEST MACHINE only.
 *
 *   node scripts/agent-keys-again-cdp.mjs <out>
 *
 * Four agents have their keys; then Tynn takes none of them any more, and has put one of the agents away. Genie starts again,
 * and no agent does. The Dashboard has one line that counts three, on this computer and on another one that controls it, and
 * nothing was made. The press on the OTHER computer makes them, says how far it is in both windows, and names the one Tynn
 * refused; set to view only that window has the line and no button. The press here makes the last one, and the line is gone.
 * Then the person signs out of Tynn, the keys end once more, and they sign in again with a code: the line is there by itself.
 * Real mouse presses; pictures light and dark at 1440 and 480. `### keys-again <check>=PASS|FAIL`, then `### keys-again=PASS|FAIL`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2]), PROJECT = 'proj-sample-1', ITEM = 'genie:attach:agent-keys';
const NAMES = ['atlas', 'birch', 'cedar', 'dune'];
const AGENTS = NAMES.map((name, i) => ({ id: `agent_${`1616000${i + 1}`.repeat(4)}`, name }));
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { const d = typeof detail === 'string' ? detail : JSON.stringify(detail); console.log(`### keys-again ${name}=${ok ? 'PASS' : 'FAIL'}${d ? `  ${d.slice(0, 500)}` : ''}`); if (!ok) failures.push(name); return Boolean(ok); };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-45)) console.log(l.slice(0, 260)); }
        await g.end().then((gone) => check(gone, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### keys-again=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-12-min-cap'); void over(); }, 12 * 60_000).unref();

// ── THE STAND-IN TYNN: it makes a key slowly once `slow` is set, and none for the names in `refuse` ──
const tynn = { agents: [], minted: 0, slow: 0, refuse: new Set() };
const KEY = (n) => `rpk_01ARZ3NDEKTSV4RRFFQ69G5F${String(n).padStart(2, '0')}.${n.toString(16).repeat(64)}`;
async function answers(method, path, body) {
    const base = `/api/v1/projects/${PROJECT}/agents`;
    if (path === base && method === 'GET') return [200, { project_id: PROJECT, agents: tynn.agents }];
    if (path === base && method === 'POST') {
        const row = { id: `remote-${body.name}`, name: body.name, external_id: body.external_id, status: 'active', config: body.config, tokens: [] };
        tynn.agents.push(row);
        return [201, { created: true, agent: row }];
    }
    if (path === '/api/v1/projects/agent-token' && method === 'POST') {
        await sleep(tynn.slow);
        const agent = tynn.agents.find((a) => a.name === body.agent_name);
        if (tynn.refuse.has(agent.name)) return [422, {}];
        const n = tynn.minted += 1;
        agent.tokens.push({ id: `key-${n}`, public_id: KEY(n).slice(4, 30), active: true, last_used_at: null });
        return [200, { token: KEY(n), agent: { id: agent.id, name: agent.name }, mcp_url: 'https://tynn.ai/mcp/tynn' }];
    }
    return null;
}

const LINE = (id) => {
    const el = document.querySelector(`[data-deck-item="${id}"]`), b = el?.querySelector('[data-approval-option="agent-keys"]');
    return el ? { text: el.innerText.replace(/\s+/g, ' ').trim(), button: b ? b.innerText.trim() : null, off: b?.disabled ?? null, dismiss: Boolean(el.querySelector('[data-approval-option="dismiss"]')) } : null;
};
const lineIs = (p, wants, ms = 45_000, every = 300) => until(async () => { const s = await p.evaluate(LINE, ITEM); return s && wants(s) ? s : null; }, ms, every);
const goes = (p) => until(async () => (await p.evaluate(LINE, ITEM)) === null, 45_000);
const dashboard = (p) => p.evaluate(() => { window.location.hash = '#genie://dashboard'; return true; });
/** Where the middle of the button is, when a press there reaches it. */
const AT = (where) => {
    const b = document.querySelector(where);
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y);
    return hit && b.contains(hit) ? { x, y } : null;
};
async function press(p, where = `[data-deck-item="${ITEM}"] [data-approval-option="agent-keys"]`) {
    const at = await until(() => p.evaluate(AT, where), 15_000);
    if (!at) throw new Error('the button cannot be reached with the mouse');
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
}
/** Its own Genie's theme; a window of another computer follows the computer it is on. */
const theme = async (own, pages, to) => {
    await own.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), to);
    for (const p of pages) await until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000);
};
/** Light and dark at both widths; nothing of the line stands out of the window. */
async function pictures(own, p, name) {
    for (const to of ['light', 'dark']) {
        await theme(own, [p], to);
        for (const width of [1440, 480]) {
            await p.size(width, 900);
            await sleep(500);
            await p.evaluate((id) => { document.querySelector(`[data-deck-item="${id}"]`)?.scrollIntoView({ block: 'center' }); return true; }, ITEM);
            const out = await p.evaluate((id) => { const el = document.querySelector(`[data-deck-item="${id}"]`); return el ? [el, ...el.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1); }).length : -1; }, ITEM);
            check(out === 0, `p-${name}-${to}-${width}-all-of-it-is-in-the-window`, String(out));
            await p.shot(join(OUT, `${name}-${to}-${width}.png`));
        }
    }
    await p.size(1440, 900);
}

try {
    const g = live = await twoGenies({
        // The other computer is its owner's too: a key is made in their name (Tynn #1832).
        out: OUT, say, grant: { cap: 'control', scope: ['host:all'], src: 'owner', sub: 'user-host', name: 'Studio Person', src_ws: 'ws_sample_viewer' }, tynn: answers,
        host: {
            agents: AGENTS,
            seed: ({ temp, workspace }) => {
                writeFileSync(join(workspace, 'project.json'), JSON.stringify({ name: 'sample-project', tynn: { projectId: PROJECT } }));
                // With this file the stand-in provider ends each turn at once (scripts/stub-codex.mjs).
                writeFileSync(join(temp, 'genie-stub-codex-record-servers'), '', { mode: 0o600 });
            },
        },
    });
    await g.host.start();
    await g.viewer.start();
    for (const { id } of AGENTS) await g.host.page.evaluate((a) => (window.genieTest ?? window.genie).prompt(a, 'Say hello.').then(() => true), id);
    check(await until(() => tynn.minted === 4, 90_000) === true, '0-CONTROL-each-agent-got-its-key', String(tynn.minted));
    await dashboard(g.host.page);
    await sleep(3_000);
    check(await g.host.page.evaluate(LINE, ITEM) === null, '1-CONTROL-with-keys-that-work-there-is-no-line');

    // THIS COMPUTER WAS TAKEN OUT OF TYNN: its agents' keys ended with it. One agent was put away meanwhile.
    for (const a of tynn.agents) for (const k of a.tokens) { k.active = false; k.last_used_at = '2026-12-01T00:00:00Z'; }
    tynn.agents.find((a) => a.name === 'dune').status = 'archived';
    await g.host.restart();
    const here = g.host.page;
    await closeWhatsNew((e) => here.evaluate(e));
    await dashboard(here);
    const said = await lineIs(here, (s) => s.text.includes('3 agents need a new Tynn key'), 90_000);
    check(said !== null && ['atlas', 'birch', 'cedar'].every((n) => said.text.includes(n)) && !said.text.includes('dune'), '2-one-line-counts-the-three-and-not-the-one-put-away', said ?? await here.evaluate(LINE, ITEM) ?? 'no line');
    check(said?.button === 'Make new keys' && said.dismiss === false, '3-one-button-and-no-dismiss', said ?? {});
    check(said?.text.includes('restarts as soon as it is idle') === true, '3b-it-says-before-the-press-that-running-agents-restart', said ?? {});
    await sleep(5_000);
    check(tynn.minted === 4, '4-nothing-was-made-by-itself', String(tynn.minted));
    await pictures(here, here, 'here');

    // ANOTHER COMPUTER OF THE SAME PERSON: nobody here is asked to let it in.
    const remote = await g.dial();
    await closeWhatsNew((e) => remote.evaluate(e));
    await dashboard(remote);
    const there = await lineIs(remote, (s) => s.button === 'Make new keys');
    check(there?.text.includes('3 agents need a new Tynn key') === true, '5-the-same-line-and-button-on-the-other-computer', there ?? await remote.evaluate(LINE, ITEM) ?? 'no line');
    const label = await until(() => here.evaluate(() => document.querySelector('[data-connected-mode]')?.getAttribute('data-connected-mode') ?? null), 15_000);
    const mode = (to) => here.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => 'ok', (e) => String(e)), { kind: 'remote.setMode', label, mode: to });
    await mode('view');
    const looks = await lineIs(remote, (s) => s.button === null);
    check(looks?.text.includes('3 agents need a new Tynn key') === true, '6-set-to-view-only-it-has-the-line-and-no-button', looks ?? {});
    await remote.shot(join(OUT, 'other-view-only-dark-1440.png'));
    await mode('control');
    await lineIs(remote, (s) => s.button !== null);

    tynn.slow = 6_000; tynn.refuse.add('birch');
    await press(remote);
    const at = await lineIs(remote, (s) => /^Making new keys… 1 of 3$/.test(s.button ?? ''), 30_000, 100);
    check(at?.off === true, '7-pressed-there-it-says-how-far-it-is', at ?? await remote.evaluate(LINE, ITEM) ?? 'no line');
    await remote.shot(join(OUT, 'other-working-dark-1440.png'));
    const seen = await here.evaluate(LINE, ITEM);
    check(/^Making new keys… \d of 3$/.test(seen?.button ?? '') && seen.off === true, '8-and-so-does-the-window-here', seen ?? 'no line');
    await here.shot(join(OUT, 'here-working-dark-1440.png'));
    const left = await lineIs(remote, (s) => s.button === 'Make new keys' && s.text.includes('1 agent needs a new Tynn key'), 60_000);
    check(left?.text.includes('birch') === true && left.text.includes('Tynn did not accept the request for this agent’s key (422). Try again in a few minutes.') && tynn.minted === 6, '9-the-one-tynn-refused-is-named-with-the-reason-the-others-have-theirs', { left, minted: tynn.minted });
    await pictures(here, here, 'refused');
    await remote.shot(join(OUT, 'other-refused-1440.png'));

    // THE SAME WORDS ON THE AGENT'S OWN PAGE, for its own button.
    tynn.slow = 0;
    await here.evaluate((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, AGENTS[1].id);
    await press(here, '[data-action="renew-tynn-key"]');
    const page = await until(() => here.evaluate(() => { const e = document.querySelector('[data-tynn-key] [role="alert"]'); return e ? { text: e.innerText.trim(), cut: e.scrollWidth > e.clientWidth + 1 } : null; }), 30_000);
    check(page?.text === 'Tynn did not accept the request for this agent’s key (422). Try again in a few minutes. If it stays, report it with that number at github.com/Renaissance-Analytics/genie/issues.' && !page.cut, '9b-and-on-its-own-page', page ?? 'nothing said');
    for (const to of ['light', 'dark']) {
        await theme(here, [here], to);
        for (const width of [1440, 480]) { await here.size(width, 900); await sleep(500); await here.shot(join(OUT, `own-page-${to}-${width}.png`)); }
    }
    await here.size(1440, 900);
    await dashboard(here);

    // THE LAST ONE, HERE.
    tynn.refuse.clear();
    await press(here);
    check(await goes(here) === true && await goes(remote) === true, '10-pressed-here-the-line-is-gone-from-both', String(tynn.minted));
    check(tynn.minted === 7 && tynn.agents.every((a) => a.tokens.filter((k) => k.active).length === (a.name === 'dune' ? 0 : 1)), '11-each-has-one-key-that-works-the-one-put-away-none', tynn.agents.map((a) => `${a.name} ${a.tokens.map((k) => k.active)}`));
    const all = await remote.evaluate(() => document.documentElement.innerHTML);
    check(!/rpk_/.test(all), '12-no-key-in-the-other-window', `${all.length} characters read`);

    // SIGNED OUT, AND IN AGAIN, with this Genie running all the time.
    const act = (a) => here.evaluate((x) => (window.genieTest ?? window.genie).features.act(x).then(() => 'ok', (e) => String(e)), a);
    const who = () => here.evaluate(() => (window.genieTest ?? window.genie).features.snapshot().then((d) => d?.integrations?.tynn?.user?.name ?? null));
    await act({ kind: 'integrations.tynnSignOut' });
    check(await until(async () => (await who()) === null, 30_000) === true, '13-signed-out');
    for (const a of tynn.agents) for (const k of a.tokens) { k.active = false; k.last_used_at = '2026-12-01T00:00:00Z'; }
    await sleep(3_000);
    check(await here.evaluate(LINE, ITEM) === null, '14-CONTROL-signed-out-nothing-is-known-of-the-keys');
    await act({ kind: 'integrations.tynnCode', code: g.host.signInCode() });
    check(await until(async () => (await who()) !== null, 30_000) === true, '15-signed-in-again');
    // The keys are looked at one by one, so it counts up.
    const again = await lineIs(here, (s) => s.button === 'Make new keys' && s.text.includes('3 agents need a new Tynn key'), 60_000);
    check(again !== null && tynn.minted === 7, '16-signed-in-again-the-line-is-there-and-nothing-was-made', { again: again ?? await here.evaluate(LINE, ITEM), minted: tynn.minted });
    await here.shot(join(OUT, 'here-signed-in-again-dark-1440.png'));
    await press(here);
    check(await goes(here) === true && tynn.minted === 10, '17-one-press-and-each-has-its-key', String(tynn.minted));
} catch (error) { check(false, 'the-row-threw', error?.stack ?? String(error)); }
await over();
