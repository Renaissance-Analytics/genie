#!/usr/bin/env node
/**
 * A GUEST'S WINDOW AND AN AGENT'S TYNN KEY (Tynn #1289): two real Genies over the relay, on a TEST MACHINE only.
 *
 *   node scripts/agent-key-renew-guest-cdp.mjs <out>
 *
 * The host's agent asked for its key and got no answer, so its page there offers "Revoke the unused key and make a new one".
 * A guest with Control of the whole workstation has that button; set to view only, the same guest reads the line without one,
 * and the host refuses the call itself; with Control again the click revokes and makes one key, with the host's own pairing.
 * No key value reaches the guest. One state a picture. `### key-renew-guest <check>=PASS|FAIL`, then `### key-renew-guest=PASS|FAIL`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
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
setTimeout(() => { check(false, 'the-10-min-cap'); void over(); }, 10 * 60_000).unref();

// ── WHAT THE STAND-IN TYNN HAS: one agent, its keys, and whether the answer to a request for one gets lost ──
const tynn = { agents: [], minted: 0, lose: true, revoked: [] };
const KEY = (n) => `rpk_01ARZ3NDEKTSV4RRFFQ69G5F0${n}.${String(n).repeat(64)}`;
function answers(method, path, body) {
    const base = `/api/v1/projects/${PROJECT}/agents`;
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
        out: OUT, say, grant: { cap: 'control', scope: ['host:all'] }, tynn: answers,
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

    // A GUEST WITH CONTROL.
    const remote = await g.connect();
    await closeWhatsNew((e) => remote.evaluate(e));
    await remote.evaluate(GO, ATLAS);
    const guest = await stripIs(remote, (s) => s.state === 'unused-key' && s.buttons.length === 1);
    check(guest?.buttons[0] === BUTTON, '2-a-guest-with-control-has-the-button', guest ?? await remote.evaluate(STRIP));
    await remote.shot(join(OUT, 'g1-guest-with-control.png'));

    // THE SAME GUEST, SET TO VIEW ONLY.
    const label = await until(() => here.evaluate(() => document.querySelector('[data-connected-mode]')?.getAttribute('data-connected-mode') ?? null), 15_000);
    const mode = (to) => here.evaluate((a) => (window.genieTest ?? window.genie).features.act(a).then(() => 'ok', (e) => String(e)), { kind: 'remote.setMode', label, mode: to });
    const set = await mode('view');
    const looks = await stripIs(remote, (s) => s.buttons.length === 0);
    check(looks?.state === 'unused-key' && looks.text === guest?.text.replace(BUTTON, '').trim(), '3-set-to-view-only-the-line-has-no-button', { set, looks });
    await remote.shot(join(OUT, 'g2-guest-view-only.png'));
    const refused = await remote.evaluate(ASK, ATLAS);
    check(refused.startsWith('{"ok":false') && refused.includes('to view only') && tynn.minted === 1 && tynn.revoked.length === 0, '4-and-the-host-refuses-the-call-itself', refused);

    // CONTROL AGAIN: the click.
    await mode('control');
    check(Boolean(await stripIs(remote, (s) => s.buttons.length === 1)), '5-control-again-the-button-is-back');
    await remote.evaluate(() => { document.querySelector('[data-action="renew-tynn-key"]').click(); return true; });
    const made = await stripIs(remote, (s) => s.state === 'renewed');
    check(made?.text.startsWith('New key made.') === true && tynn.minted === 2 && tynn.revoked.join() === 'key-1', '6-one-revoked-and-one-new-key', { made, minted: tynn.minted, revoked: tynn.revoked });
    await remote.shot(join(OUT, 'g3-guest-made.png'));
    const said = await remote.evaluate(ASK, ATLAS);
    check(said === '{"ok":true,"made":false}', '7-the-guest-hears-only-the-outcome', said);
    const all = await remote.evaluate((id) => window.genieTestRemote.bridge.agentDetail(id).then((d) => JSON.stringify(d) + document.documentElement.innerHTML), ATLAS);
    check(all.includes('atlas') && !/rpk_/.test(all), '8-no-key-value-in-the-guests-window', `${all.length} characters read`);
    say(`the workspace: ${WORKSPACE}`);
} catch (error) { check(false, 'the-row-threw', error?.stack ?? String(error)); }
await over();
