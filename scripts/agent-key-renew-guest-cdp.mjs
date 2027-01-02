#!/usr/bin/env node
/**
 * A WINDOW ON ANOTHER COMPUTER AND AN AGENT'S TYNN KEY (Tynn #1289, #1832): real Genies over the relay, on a TEST MACHINE only.
 *
 *   node scripts/agent-key-renew-guest-cdp.mjs <out>
 *
 * The host's agent asked for its key and got no answer, so its page there offers "Revoke the unused key and make a new one".
 * Somebody the whole computer is shared with reads the line without one, and the host refuses the call itself. Its owner, from
 * another of their computers, has the button; set to view only, they read the line without one and are refused; with Control
 * again the click revokes and makes one key, with the host's own pairing. No key value reaches the other window. Last, somebody
 * else deletes the agent: it leaves this computer only, they are told so before and after, and Tynn is asked to archive nothing. One state a picture. `### key-renew-guest <check>=PASS|FAIL`, then `### key-renew-guest=PASS|FAIL`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, has, text } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2]);
const ATLAS = `agent_${'12890001'.repeat(4)}`, PROJECT = 'proj-sample-1';
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { const d = typeof detail === 'string' ? detail : JSON.stringify(detail); console.log(`### key-renew-guest ${name}=${ok ? 'PASS' : 'FAIL'}${d ? `  ${d.slice(0, 420)}` : ''}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-45)) console.log(l.slice(0, 260)); }
        await g.end().then((gone) => check(gone, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### key-renew-guest=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-14-min-cap'); void over(); }, 14 * 60_000).unref();

// ── WHAT THE STAND-IN TYNN HAS: one agent, its keys, and whether the answer to a request for one gets lost ──
const tynn = { agents: [], changed: [], minted: 0, lose: true, revoked: [] };
const KEY = (n) => `rpk_01ARZ3NDEKTSV4RRFFQ69G5F0${n}.${String(n).repeat(64)}`;
function answers(method, path, body) {
    const base = `/api/v1/projects/${PROJECT}/agents`;
    if (method === 'PATCH' && path.startsWith(`${base}/`)) tynn.changed.push(JSON.stringify(body));
    if (path === base && method === 'GET') return [200, { project_id: PROJECT, agents: tynn.agents }];
    if (path === base && method === 'POST') {
        const row = { id: `remote-${body.name}`, name: body.name, external_id: body.external_id, status: 'active', config: body.config, tokens: [] };
        tynn.agents.push(row);
        return [201, { created: true, agent: row }];
    }
    if (path === '/api/v1/projects/agent-token' && method === 'POST') {
        const agent = tynn.agents.find((a) => a.name === body.agent_name), n = tynn.minted += 1;
        agent.tokens.push({ id: `key-${n}`, public_id: KEY(n).slice(4, 30), active: true, last_used_at: null });
        return tynn.lose ? [503, {}] : [200, { token: KEY(n), agent: { id: agent.id, name: agent.name }, mcp_url: 'https://tynn.ai/mcp/tynn' }];
    }
    const token = tynn.agents.flatMap((a) => a.tokens.map((t) => ({ t, at: `${base}/${a.id}/tokens/${t.id}` }))).find((x) => x.at === path)?.t;
    if (token && method === 'DELETE') { token.active = false; tynn.revoked.push(token.id); return [200, { token }]; }
    return null;
}

const STRIP = () => { const el = document.querySelector('[data-tynn-key]'); return el ? { state: el.getAttribute('data-tynn-key'), text: el.innerText.replace(/\s+/g, ' ').trim(), buttons: [...el.querySelectorAll('button')].map((b) => b.innerText.trim()) } : null; };
const stripIs = (p, wants) => until(async () => { const s = await p.evaluate(STRIP); return s && wants(s) ? s : null; }, 45_000);
const GO = (id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; };
// Over the guest's connection: `genieTest` in that window is still the guest's OWN Genie, which has no such agent.
const ASK = (id) => window.genieTestRemote.bridge.agents.renewTynnKey(id, true).then((r) => JSON.stringify(r), (e) => `threw: ${e?.message ?? e}`);
const BUTTON = 'Revoke the unused key and make a new one';

try {
    const g = live = await twoGenies({
        out: OUT, say, grant: { cap: 'control', scope: ['host:all'] }, second: { grant: { cap: 'control', scope: ['host:all'], src: 'owner', sub: 'user-host', name: 'Studio Person', src_ws: 'ws_sample_second' } }, tynn: answers,
        host: {
            agents: [{ id: ATLAS, name: 'atlas' }],
            seed: ({ temp, workspace }) => {
                writeFileSync(join(workspace, 'project.json'), JSON.stringify({ name: 'sample-project', tynn: { projectId: PROJECT } }));
                // With this file the stand-in provider ends each turn at once (scripts/stub-codex.mjs).
                writeFileSync(join(temp, 'genie-stub-codex-record-servers'), '', { mode: 0o600 });
            },
        },
    });
    await g.host.start();
    await g.viewer.start();
    const here = g.host.page;
    await here.evaluate((id) => (window.genieTest ?? window.genie).prompt(id, 'Say hello.').then(() => true), ATLAS);
    check(await until(() => tynn.minted === 1, 60_000) === true, '0-CONTROL-a-key-was-made-and-its-answer-lost', String(tynn.minted));
    tynn.lose = false;
    await sleep(4_000);
    await here.evaluate((id) => (window.genieTest ?? window.genie).agents.restart(id, 'fresh').then(() => true), ATLAS);
    await sleep(4_000);
    await here.evaluate((id) => (window.genieTest ?? window.genie).prompt(id, 'Say hello again.').then(() => true), ATLAS);
    await here.evaluate(GO, ATLAS);
    const own = await stripIs(here, (s) => s.state === 'unused-key');
    check(own?.buttons.join() === BUTTON && tynn.minted === 1 && tynn.revoked.length === 0, '1-the-hosts-own-page-offers-it-and-its-starts-did-nothing', own ?? {});

    // SOMEBODY ELSE, WITH CONTROL OF THE WHOLE COMPUTER.
    const visitor = await g.connect();
    await closeWhatsNew((e) => visitor.evaluate(e));
    await visitor.evaluate(GO, ATLAS);
    const reads = await stripIs(visitor, (s) => s.state === 'unused-key');
    check(reads?.buttons.length === 0 && reads.text.includes('Only the owner of this computer can change this.'), '2-somebody-else-reads-the-line-and-has-no-button', reads ?? {});
    await visitor.shot(join(OUT, 'g0-somebody-else.png'));
    const no = await visitor.evaluate(ASK, ATLAS);
    check(no.startsWith('{"ok":false') && no.includes('only its owner') && tynn.minted === 1 && tynn.revoked.length === 0, '2-and-the-host-refuses-the-call-itself', no);
    await visitor.evaluate(() => { setTimeout(() => window.close(), 200); return true; });
    visitor.close();
    check(await until(() => here.evaluate(() => document.querySelector('[data-connected-mode]') === null), 45_000) === true, '2-their-window-is-closed');

    // ITS OWNER, FROM ANOTHER OF THEIR COMPUTERS.
    await g.second.start();
    const remote = await g.dial(g.second);
    await closeWhatsNew((e) => remote.evaluate(e));
    await remote.evaluate(GO, ATLAS);
    const guest = await stripIs(remote, (s) => s.state === 'unused-key' && s.buttons.length === 1);
    check(guest?.buttons[0] === BUTTON, '2-its-owner-has-the-button-there', guest ?? await remote.evaluate(STRIP));
    await remote.shot(join(OUT, 'g1-owner-with-control.png'));

    // THE SAME WINDOW, SET TO VIEW ONLY.
    const label = await until(() => here.evaluate(() => document.querySelector('[data-connected-mode]')?.getAttribute('data-connected-mode') ?? null), 15_000);
    const mode = (to) => here.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => 'ok', (e) => String(e)), { kind: 'remote.setMode', label, mode: to });
    const set = await mode('view');
    const looks = await stripIs(remote, (s) => s.buttons.length === 0);
    check(looks?.state === 'unused-key' && looks.text === guest?.text.replace(BUTTON, '').trim(), '3-set-to-view-only-the-line-has-no-button', { set, looks });
    await remote.shot(join(OUT, 'g2-owner-view-only.png'));
    const refused = await remote.evaluate(ASK, ATLAS);
    check(refused.startsWith('{"ok":false') && refused.includes('to view only') && tynn.minted === 1 && tynn.revoked.length === 0, '4-and-the-host-refuses-the-call-itself', refused);

    // CONTROL AGAIN: the click.
    await mode('control');
    check(Boolean(await stripIs(remote, (s) => s.buttons.length === 1)), '5-control-again-the-button-is-back');
    await remote.evaluate(() => { document.querySelector('[data-action="renew-tynn-key"]').click(); return true; });
    const made = await stripIs(remote, (s) => s.state === 'renewed');
    check(made?.text.startsWith('New key made.') === true && tynn.minted === 2 && tynn.revoked.join() === 'key-1', '6-one-revoked-and-one-new-key', { made, minted: tynn.minted, revoked: tynn.revoked });
    await remote.shot(join(OUT, 'g3-owner-made.png'));
    const said = await remote.evaluate(ASK, ATLAS);
    check(said === '{"ok":true,"made":false}', '7-the-other-window-hears-only-the-outcome', said);
    const all = await remote.evaluate((id) => window.genieTestRemote.bridge.agentDetail(id).then((d) => JSON.stringify(d) + document.documentElement.innerHTML), ATLAS);
    check(all.includes('atlas') && !/rpk_/.test(all), '8-no-key-value-in-the-other-window', `${all.length} characters read`);
    await remote.evaluate(() => { setTimeout(() => window.close(), 200); return true; });
    remote.close();

    // SOMEBODY ELSE DELETES THE AGENT.
    const again = await g.dial(g.viewer);
    await g.allow();
    await closeWhatsNew((e) => again.evaluate(e));
    await again.evaluate((id) => { window.location.hash = `#genie://agent/${id}?tab=settings`; return true; }, ATLAS);
    const ASKED = '[data-delete-confirm="delete"]', LEFT = '[data-dock-notice="left"]';
    check(await click(again, '[data-remove-action="delete-delete"]', 45_000) && await has(again, `${ASKED} [data-action="confirm-delete"]`, 30_000), '9-the-question-is-asked');
    const before = await text(again, ASKED);
    check(before?.includes('Delete atlas on this computer') === true && before.includes('It stays in Tynn and its files stay here') && !before.includes('for everyone'), '9-it-says-that-the-agent-stays-in-Tynn', before ?? '');
    for (const width of [1440, 480]) { await again.size(width, 900); await sleep(500); await again.evaluate((s) => { document.querySelector(s)?.scrollIntoView({ block: 'center' }); return true; }, ASKED); await again.shot(join(OUT, `g4-the-question-${width}.png`)); }
    await again.size(1440, 900);
    await again.evaluate((s) => { const box = document.querySelector(`${s} input[name="handoff"]`); if (box?.checked) box.click(); return true; }, ASKED);
    check(await click(again, `${ASKED} [data-action="confirm-delete"]`) && await has(again, LEFT, 60_000), '10-deleted-and-the-window-says-what-happened', await text(again, LEFT) ?? '');
    check((await text(again, LEFT))?.includes('atlas is off this computer now; it stays in Tynn, and the owner of this computer can mount it again.') === true, '10-in-one-sentence');
    for (const width of [1440, 480]) { await again.size(width, 900); await sleep(500); await again.shot(join(OUT, `g5-after-it-${width}.png`)); }
    const left = await until(() => here.evaluate((id) => (window.genieTest ?? window.genie).snapshot().then((s) => !s.agents.some((a) => a.id === id)), ATLAS), 30_000);
    check(left === true && tynn.changed.length === 0 && tynn.agents[0].status === 'active', '11-off-this-computer-and-nothing-was-changed-in-Tynn', tynn.changed.join());
    say(`the workspace: ${WORKSPACE}`);
} catch (error) { check(false, 'the-row-threw', error?.stack ?? String(error)); }
await over();
