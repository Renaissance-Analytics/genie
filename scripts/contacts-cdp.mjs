#!/usr/bin/env node
/**
 * Tynn #1555: the Contacts tab of the Dashboard. One real Genie with its host, on a TEST MACHINE only.
 *   node scripts/contacts-cdp.mjs <out>
 * The person looks at their contacts, invites somebody, answers an invitation, changes and cuts a relationship; then what the page
 * says while Tynn cannot be reached, cannot do contacts, or nobody is signed in. Every press is a real mouse press. Each page is
 * pictured wide and at 480, dark and light.
 *
 * WHO ANSWERS: the stand-in Tynn of two-genies-relay.mjs, in the fields of tynn.ai's own RelationshipView. The names are made up.
 * `### contacts <check>=PASS|FAIL`, then `### contacts=`.
 */
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, clickAt, gone, has, text, uncover } from './cdp-hands.mjs';
import { HOST_WORKSTATION, twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/contacts');
const DOCS = 'atlas-docs', DESK = `agent_${'1'.repeat(32)}`, BUILDER = `agent_${'2'.repeat(32)}`, WRITER = `agent_${'3'.repeat(32)}`;
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### contacts ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 480)}`}`); if (!ok) failures.push(name); return ok; };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) { console.log('--- the host log'); for (const l of g.host.log().split('\n').slice(-40)) console.log(l.slice(0, 260)); }
        try { copyFileSync(join(g.host.genieHome, 'logs', 'genie-host.log'), join(OUT, 'genie-host.log')); } catch { /* said by what follows */ }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### contacts=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-14-min-cap'); void over(); }, 14 * 60_000).unref();

// ── TYNN ──
const at = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
const agent = (id, name, workspace = null) => ({ id, name, workspace });
const relation = (id, role, name, email, workstation, agents, rights, ours = []) => ({
    id, contact: { role, name, email, workstation_id: `ws_${id}`, workstation, agents, status: 'online' }, agents: ours,
    rights: { on: 'yours', capability: 'control', whole: true, workspaces: [], asked_each_visit: false, ...rights }, asked_each_visit: rights.asked_each_visit ?? false, stands: true, paused: null, knocks: [], accepted_at: at(-3),
});
const SHOP = { id: WORKSPACE, name: 'Shop front' };
const COMES = 'a1B2'.repeat(16), GOES = 'c3D4'.repeat(16), GONE = 'e5F6'.repeat(16), FIRST = 'g7H8'.repeat(16);
const NO_GOOD = 'This invitation does not work. Ask the person who sent it for a new one.';
const offers = {
    [COMES]: { from: { name: 'Tobias Renner', email: 'tobias@example.com', workstation: 'Workshop laptop' }, you_become: 'client', they_become: 'service', rights: { on: 'yours', capability: 'control', whole: true, workspaces: [], asked_each_visit: false }, agents: [agent('agent_s', 'site-care')], expires_at: at(6) },
    [GOES]: { from: { name: 'Lena Voss', email: 'lena@example.com', workstation: 'Gallery PC' }, you_become: 'service', they_become: 'client', rights: { on: 'theirs', capability: 'control', whole: false, workspaces: [{ id: 'gallery', name: 'Gallery site' }], asked_each_visit: false }, agents: [agent('agent_g', 'curator', 'gallery')], expires_at: at(6) },
};
offers[FIRST] = offers[GOES];
const tynn = {
    /** `own`: these calls are there; `drop`: no answer; `older`: a Tynn without contacts; `out`: nobody is signed in. */
    mode: 'own', hold: null, made: 0, asked: [],
    relations: [
        relation('mara', 'client', 'Mara Lindqvist', 'mara@example.com', 'Harbour PC', [agent('agent_k', 'stock-keeper'), agent('agent_p', 'price-list')], { on: 'theirs' }, [agent(DESK, 'front-desk')]),
        relation('ines', 'team', 'Ines Okafor', 'ines@example.com', 'Loft PC', [agent('agent_r', 'proof-reader'), agent('agent_t', 'translator')], { capability: 'readonly', whole: false, workspaces: [{ id: DOCS, name: 'Atlas docs' }] }),
        relation('sana', 'owner', 'Sana Mirza', 'sana@example.com', 'Atlas cloud', [agent('agent_n', 'release-notes', 'atlas')], { on: 'theirs', capability: 'readonly', whole: false, workspaces: [{ id: 'atlas', name: 'Atlas' }] }),
    ],
    invitations: [],
};
/** Somebody who has just installed Genie and signed in: no workspace, no agent, no contact. */
const newcomer = { made: 0, relations: [], invitations: [], accepted: null };
const PAGE_CALLS = '/api/v1/this-workstation/relationships', HOST_CALLS = `/api/v1/workstations/${HOST_WORKSTATION}/relationships`;
const refused = (status, error, message) => [status, { error, message }];
/** Who invites, as Tynn names them: `email` null = nobody confirmed it; absent = a Tynn that does not say (Tynn #1696). */
const inviter = { name: 'Alma Reyes', email: 'alma@example.com', workstation: 'Studio PC' };
const BECOMES = { team: 'owner', service: 'client', client: 'service' };
function page(t, method, rest, body) {
    if (method === 'GET' && rest === '') return [200, { relationships: t.relations, invitations: t.invitations }];
    if (method === 'POST' && rest === '') {
        // As tynn.ai keeps an invitation: exactly what was sent, and refused where that is not enough.
        const visits = body.role !== 'client', some = body.workspaces ?? [];
        if (visits && body.whole !== true && some.length === 0) return refused(422, 'say_what', 'Choose what they may use of your workstation.');
        if (!visits && (some.length > 0 || body.ask_each_visit !== undefined)) return refused(422, 'not_yours', 'A Client says these for their own workstation.');
        t.made += 1;
        const invitation = { id: `inv_${t.made}`, role: body.role, agents: body.agents, rights: { on: body.role === 'client' ? 'theirs' : 'yours', capability: body.role === 'team' ? 'readonly' : 'control', whole: body.whole === true, workspaces: (body.workspaces ?? []).map((id) => (id === WORKSPACE ? SHOP : { id, name: 'Atlas docs' })), asked_each_visit: body.ask_each_visit ?? false }, expires_at: at(7) };
        t.invitations = [...t.invitations, invitation];
        const token = String(t.made).padStart(64, 'x');
        offers[token] = { from: inviter, you_become: body.role, they_become: BECOMES[body.role], rights: { ...invitation.rights, on: visits ? 'theirs' : 'yours' }, agents: body.agents, expires_at: invitation.expires_at };
        return [201, { invitation, token }];
    }
    const offer = offers[body?.token];
    if (['/open', '/accept', '/decline'].includes(rest) && !offer) return refused(404, 'invitation_not_found', NO_GOOD);
    if (rest === '/open') return [200, { invitation: offer }];
    if (rest === '/decline') { delete offers[body.token]; return [200, { declined: true }]; }
    if (rest === '/accept') {
        // Never more than was offered (tynn.ai, WorkstationRelationships#agreed); which workspaces a Client gives is theirs to say.
        const { on, whole, workspaces } = offer.rights, named = body.workspaces ?? [];
        if (body.whole !== true && named.length === 0) return refused(422, 'say_what', 'Choose what they may use of your workstation.');
        if ((body.whole === true && !whole) || (on === 'theirs' && !whole && named.some((id) => !workspaces.some((w) => w.id === id)))) return refused(422, 'more_than_offered', 'That is more than was offered.');
        delete offers[body.token];
        const spaces = (body.workspaces ?? []).map((id) => (id === WORKSPACE ? SHOP : { id, name: id }));
        const made = relation('tobias', offer.they_become, offer.from.name, offer.from.email ?? '', offer.from.workstation, offer.agents, { ...offer.rights, whole: body.whole === true, workspaces: spaces, asked_each_visit: body.ask_each_visit ?? false }, body.agents);
        t.relations = [...t.relations, made];
        return [201, { relationship: made }];
    }
    const id = rest.slice(1), one = t.relations.find((r) => r.id === id);
    if (method === 'DELETE' && t.invitations.some((i) => i.id === id)) { t.invitations = t.invitations.filter((i) => i.id !== id); return [200, { cut: true }]; }
    if (method === 'PATCH' && one) { if (body.ask_each_visit !== undefined) { one.asked_each_visit = body.ask_each_visit; one.rights.asked_each_visit = body.ask_each_visit; } return [200, { relationship: one }]; }
    return refused(404, 'not_found', 'This is no longer there.');
}
function machine(t, method, rest, body) {
    if (method === 'GET' && rest === '') return [200, { relationships: t.relations }];
    const [, id, what] = rest.split('/'), one = t.relations.find((r) => r.id === id);
    if (!one) return refused(404, 'not_found', 'This is no longer there.');
    if (method === 'PUT' && what === 'agents') { one.agents = body.agents; return [200, { ok: true }]; }
    if (method === 'DELETE' && what === undefined) { t.relations = t.relations.filter((r) => r.id !== id); return [200, { cut: true }]; }
    return null;
}
async function answers(method, path, body, side) {
    if (side === 'viewer' && path.startsWith(PAGE_CALLS)) {
        if (path.endsWith('/accept')) newcomer.accepted = body;
        return page(newcomer, method, path.slice(PAGE_CALLS.length), body);
    }
    if (side === 'machine' && !path.startsWith(HOST_CALLS)) return machine(newcomer, method, path.replace(/^.*?[/]relationships/, ''), body);
    const own = side === 'host' && path.startsWith(PAGE_CALLS), its = side === 'machine' && path.startsWith(HOST_CALLS);
    if (!own && !its) return null;
    tynn.asked.push([`${its ? 'machine ' : ''}${method} ${path.slice((own ? PAGE_CALLS : HOST_CALLS).length)}`, body]);
    if (tynn.mode === 'drop') return 'drop';
    if (own && tynn.mode === 'out') return [401, { message: 'Unauthenticated.' }];
    if (own && tynn.mode === 'older') return [404, { message: 'Not Found' }];
    if (own && method !== 'GET' && tynn.hold) await tynn.hold;
    return own ? page(tynn, method, path.slice(PAGE_CALLS.length), body) : machine(tynn, method, path.slice(HOST_CALLS.length), body);
}
const holding = () => { let go; tynn.hold = new Promise((r) => { go = r; }); return () => { tynn.hold = null; go(); }; };
const said = (what) => tynn.asked.filter(([a]) => a === what).map(([, body]) => body);

// ── A PERSON'S HANDS ──
const go = async (p, route) => { await p.evaluate((r) => { window.location.hash = r; return true; }, route); await sleep(400); };
const act = (name) => `[data-action="contacts-${name}"]`;
/** The label beside a box or a dot is what a person presses. */
async function choose(p, label) {
    await p.evaluate((l) => { for (const e of document.querySelectorAll('[data-chosen]')) e.removeAttribute('data-chosen'); [...document.querySelectorAll('label')].find((x) => x.textContent.trim() === l)?.setAttribute('data-chosen', ''); return true; }, label);
    return click(p, '[data-chosen]');
}
const ticked = (p, label) => p.evaluate((l) => { const at = [...document.querySelectorAll('label')].find((x) => x.textContent.trim() === l); return at ? document.getElementById(at.htmlFor)?.checked ?? null : null; }, label);
const type = async (p, value) => { await click(p, '[data-invitation-typed] input'); await p.evaluate(() => { document.activeElement.select?.(); return true; }); await p.send('Input.insertText', { text: value }); };
const wide = (p) => p.size(1440, 900);
const escape = async (p) => { for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); };
const themeOf = async (p, to) => {
    await p.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), to);
    await until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000);
};
/** Nothing is cut off or runs out of the page, whatever its width. */
const spills = (p) => p.evaluate(() => {
    const out = [];
    for (const e of document.querySelectorAll('[data-contacts] *, [data-relationship] *, [data-invite] *, [data-invitation-offer] *, [data-invitation-typed] *, [data-dashboard-controls] *')) {
        const b = e.getBoundingClientRect();
        if (b.width > 0 && (b.right > innerWidth + 1 || b.left < -1)) out.push(`${e.tagName} ${(e.textContent ?? '').slice(0, 40)}`);
    }
    return out.slice(0, 4);
});
/** Each box and dot stands on the line of its words: the middle of the one is the middle of the other. */
const askew = (p) => p.evaluate(() => {
    const out = [];
    let seen = 0;
    for (const box of document.querySelectorAll('[data-invite] input, [data-invitation-offer] input, [data-relationship] input')) {
        const label = box.id && document.querySelector(`label[for="${CSS.escape(box.id)}"]`), b = box.getBoundingClientRect();
        if (!['checkbox', 'radio'].includes(box.type) || !label || b.width === 0) continue;
        const words = document.createRange();
        words.selectNodeContents(label);
        const line = words.getClientRects()[0], off = (b.top + b.bottom) / 2 - (line.top + line.bottom) / 2;
        seen += 1;
        if (Math.abs(off) > 1) out.push(`${label.textContent.slice(0, 30)} ${off.toFixed(1)}`);
    }
    return { seen, out: out.slice(0, 5) };
});
/** Who somebody is, at the top of their page, is never cut short. */
const cutShort = (p) => p.evaluate(() => [...document.querySelectorAll('[data-relationship] header *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible').map((e) => e.textContent.slice(0, 40)));
/** One state, four times: wide and at 480, dark and light. */
async function pictures(p, name) {
    const theme = async (to) => {
        await p.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), to);
        await until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000);
    };
    const out = [], crooked = [], short = [];
    let boxes = 0;
    for (const [to, width] of [['dark', 1440], ['dark', 480], ['light', 480], ['light', 1440]]) {
        await theme(to);
        await p.size(width, 900);
        await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width - 4, y: 896, button: 'none' });
        await sleep(600);
        out.push(...await spills(p));
        short.push(...await cutShort(p));
        const at = await askew(p);
        boxes += at.seen; crooked.push(...at.out);
        await p.shot(join(OUT, `${name}-${width}-${to}.png`));
    }
    await theme('dark'); await wide(p); await sleep(300);
    check(out.length === 0, `${name}-nothing-runs-out-of-the-page`, out.join(' | '));
    if (boxes > 0) check(crooked.length === 0, `${name}-each-box-is-on-the-line-of-its-words`, crooked.length > 0 ? crooked.join(' | ') : `${boxes} measured`);
    if (name.startsWith('3')) check(short.length === 0, `${name}-who-it-is-is-not-cut-short`, short.join(' | '));
}
const LIST = '[data-contacts]', PERSON = (id) => `[data-contact="${id}"]`, ONE = (id) => `[data-relationship="${id}"]`;

try {
    const g = live = await twoGenies({
        out: OUT, say, tynn: answers,
        host: {
            inspect: true,
            // Agents that take mail: one that takes it from nobody is not offered to a contact either.
            agents: [{ id: DESK, name: 'front-desk' }, { id: BUILDER, name: 'shop-builder' }, { id: WRITER, name: 'docs-writer', workspaceId: DOCS }].map((a) => ({ ...a, accessScope: 'self' })),
            seed: (d) => {
                const docs = join(d.home, DOCS);
                mkdirSync(docs, { recursive: true });
                writeFileSync(join(d.workspace, 'project.json'), `${JSON.stringify({ name: 'Shop front' }, null, 2)}\n`);
                writeFileSync(join(docs, 'project.json'), `${JSON.stringify({ name: 'Atlas docs' }, null, 2)}\n`);
                writeFileSync(join(d.runtime, 'workspaces.json'), JSON.stringify([{ id: WORKSPACE, path: d.workspace }, { id: DOCS, path: docs }]));
            },
        },
    });
    await g.host.start();
    let p = g.host.page;
    /** Every picture is of a Genie that ended as a person ends it: it does not say that it stopped unexpectedly. */
    const started = async (name) => check(await g.host.page.evaluate(() => document.querySelector('[data-safe-mode]') === null), `0-no-safe-mode-${name}`, await text(g.host.page, '[data-safe-mode-words]') ?? '');
    if (!(await until(() => g.relay.hosts.has(HOST_WORKSTATION), 90_000))) throw new Error('the host never reached the relay');
    await uncover(g.host);
    await go(p, 'genie://dashboard');
    // None of them runs, and the Dashboard lists those only when asked to.
    await click(p, '[data-dashboard-filter="stopped"]', 60_000);
    check(await click(p, `[data-surface="dashboard"] [data-agent="${DESK}"] [data-agent-name]`, 60_000) && await until(async () => (await text(p, '[data-chat]'))?.includes('front-desk'), 20_000), '0-an-agent-is-open-as-a-person-opens-it');

    // ── THE LIST ──
    check(await click(p, '[data-dashboard-tab="contacts"]') && await has(p, `${LIST} ${PERSON('mara')}`, 30_000), '1-the-tab-is-on-the-dashboard-and-opens');
    const mara = await text(p, PERSON('mara'));
    check(['Mara Lindqvist', 'mara@example.com', 'Harbour PC', 'Client', 'stock-keeper', 'price-list'].every((w) => mara?.includes(w)), '1b-email-workstation-agents-and-role', mara);
    check(await text(p, '[data-contacts-count]') === '3', '1c-how-many-stands-on-the-tab');
    check(!/Knock|Pause|by email/i.test(await text(p, LIST) ?? ''), '1d-nothing-is-offered-that-does-nothing');
    check(tynn.asked.every(([a]) => !a.includes(HOST_WORKSTATION)), '1e-no-machine-is-named-to-tynn-by-the-page');
    await pictures(p, '1-contacts');

    // ── INVITING ──
    await click(p, act('invite'));
    check(await has(p, '[data-invite]') && await ticked(p, 'Service Member') === true && await ticked(p, 'Only these workspaces') === true && await ticked(p, 'Shop front') === true && await ticked(p, 'Atlas docs') === false, '2-the-workspace-of-the-open-agent-is-ticked-and-nothing-else', await text(p, '[data-invite]'));
    await pictures(p, '5-invite');
    await choose(p, 'Client');
    check(await has(p, '[data-agents-they-write-to]') && await ticked(p, 'front-desk') === true && await ticked(p, 'docs-writer') === false && !/What they may use/.test(await text(p, '[data-invite]') ?? ''), '2b-a-client-the-open-agent-is-picked', await text(p, '[data-agents-they-write-to]'));
    await pictures(p, '5b-invite-a-client');
    await choose(p, 'front-desk');
    check(/They see none of your agents/.test(await text(p, '[data-agents-they-write-to]') ?? ''), '2c-taken-off-it-says-so');
    await pictures(p, '5c-invite-a-client-none');
    await choose(p, 'Service Member');
    let release = holding();
    await click(p, act('make-link'));
    check(await has(p, `${act('make-link')}[aria-busy="true"]`, 5_000), '2d-it-shows-at-once-that-it-works');
    release();
    check(await has(p, '[data-invitation-link]') && /\/contacts\/invitation#/.test(await text(p, '[data-invitation-link]') ?? ''), '2e-the-link-is-shown', await text(p, '[data-invitation-link]'));
    const asked = said('POST ')[0];
    check(asked?.role === 'service' && JSON.stringify(asked.workspaces) === JSON.stringify([WORKSPACE]) && asked.whole === undefined && asked.agents.every((a) => a.id !== WRITER), '2f-what-was-ticked-was-sent-and-no-other-agent-named', JSON.stringify(asked));
    await pictures(p, '5d-the-link');
    // SHOWN THIS ONCE: neither Escape nor a click beside the dialog takes it away.
    const link = await text(p, '[data-invitation-link] code'), still = async () => await text(p, '[data-invitation-link] code') === link;
    await escape(p); await sleep(600);
    check(await still() && /Copy it first, or press Done/.test(await text(p, '[data-invitation-link]') ?? ''), '2e2-escape-does-not-lose-the-link', await text(p, '[data-invitation-link]'));
    await pictures(p, '5f-the-link-stays');
    await clickAt(p, 20, 880);
    await sleep(600);
    check(await still(), '2e3-nor-does-a-click-beside-it');
    await click(p, act('invite-close'));
    check(await has(p, '[data-invitation="inv_1"]') && !(await p.evaluate(() => document.documentElement.innerHTML.includes('/contacts/invitation#'))), '2g-it-waits-in-the-list-without-its-link');
    await pictures(p, '1b-an-invitation-waits');
    await click(p, act('withdraw'));
    check(await gone(p, '[data-invitation="inv_1"]'), '2h-and-is-taken-back');

    // ── AN INVITATION SOMEBODY SENT ──
    await click(p, act('answer'));
    await has(p, '[data-invitation-typed]');
    await type(p, `https://tynn.ai/contacts/invitation#${GONE}`);
    await click(p, act('open-invitation'));
    check(await until(async () => (await text(p, '[data-invitation-typed]'))?.includes(NO_GOOD), 10_000) && await p.evaluate(() => document.querySelector('[data-invitation-typed] input').value.includes('/contacts/invitation#')), '3-a-used-one-is-one-plain-line-and-the-text-stays');
    await pictures(p, '4a-one-that-does-not-work');
    await type(p, COMES);
    await click(p, act('open-invitation'));
    check(await has(p, '[data-invitation-offer]'), '3b-its-code-alone-opens-it');
    const offer = await text(p, '[data-invitation-offer]') ?? '';
    const order = ['Tobias Renner invites you to be their Client', 'If you accept, Tobias can', 'without asking you each time', 'Not allowed: see who else has access', 'You can give less', 'Ask me every time'].map((w) => offer.indexOf(w));
    check(!order.includes(-1) && order.every((n, i) => i === 0 || n > order[i - 1]), '3c-who-then-every-right-then-what-is-given', offer);
    await pictures(p, '4-accept');
    release = holding();
    await click(p, act('accept'));
    check(await has(p, `${act('accept')}[aria-busy="true"]`, 5_000), '3d-it-shows-at-once-that-it-works');
    release();
    check(await has(p, PERSON('tobias')) && await gone(p, '[data-invitation-offer]') && await until(() => p.evaluate(() => document.body.innerText.includes('Tobias Renner is your contact now')), 8_000), '3e-accepted-in-the-list-and-said');
    check(JSON.stringify(said('POST /accept')[0]?.workspaces) === JSON.stringify([WORKSPACE]), '3f-only-what-was-ticked-is-given', JSON.stringify(said('POST /accept')[0]));
    await click(p, act('answer')); await has(p, '[data-invitation-typed]');
    await type(p, GOES);
    await click(p, act('open-invitation'));
    check(/you can, on Gallery PC:.*open and change Gallery site.*Agents they can write to/.test(await until(() => text(p, '[data-invitation-offer]'), 10_000) ?? ''), '3g-where-i-go-there', await text(p, '[data-invitation-offer]'));
    await pictures(p, '4c-accept-where-i-go');
    check(await p.evaluate(() => { const d = document.querySelector('[data-invitation-offer]').closest('[role="dialog"]'); return document.getElementById(d.getAttribute('aria-labelledby'))?.textContent; }) === 'You are invited', '3g2-it-has-a-name');
    await click(p, act('not-now'));
    check(await gone(p, '[data-invitation-offer]') && said('POST /decline').length === 0 && offers[GOES] !== undefined, '3g3-it-can-be-left-for-later');
    await click(p, act('answer')); await has(p, '[data-invitation-typed]'); await type(p, GOES); await click(p, act('open-invitation')); await has(p, '[data-invitation-offer]');
    await click(p, act('decline'));
    check(await gone(p, '[data-invitation-offer]') && said('POST /decline').length === 1, '3h-declined');

    // ── ONE RELATIONSHIP ──
    await click(p, `${PERSON('mara')} ${act('open')}`);
    check(/You are the Service Member.*You can open and change the whole of Harbour PC, without being asked each time/.test(await until(() => text(p, ONE('mara')), 10_000) ?? ''), '4-what-each-is-and-may-do', await text(p, ONE('mara')));
    await pictures(p, '3-relationship');
    await choose(p, 'shop-builder');
    check(await until(async () => tynn.relations.find((r) => r.id === 'mara').agents.length === 2 && await ticked(p, 'shop-builder') === true, 15_000), '4b-one-more-agent-they-can-write-to', JSON.stringify(tynn.relations[0].agents));
    check(tynn.relations.find((r) => r.id === 'mara').agents.every((a) => a.workspace === null), '4c-no-workspace-of-mine-is-named-to-them');
    await click(p, act('back'));
    await click(p, `${PERSON('tobias')} ${act('open')}`);
    await has(p, ONE('tobias'));
    check(/front-desk/.test(await text(p, ONE('tobias')) ?? '') && !/docs-writer/.test(await text(p, ONE('tobias')) ?? ''), '4d-they-see-the-agents-of-what-they-were-given', await text(p, ONE('tobias')));
    await pictures(p, '3b-relationship-they-come-here');
    await click(p, '[data-ask-every-time] button');
    check(await until(async () => /and asks you each time/.test(await text(p, ONE('tobias')) ?? ''), 10_000) && said('PATCH /tobias')[0]?.ask_each_visit === true, '4e-ask-me-every-time');
    await click(p, act('cut'));
    check(/This cannot be undone/.test(await until(() => text(p, ONE('tobias')), 5_000) ?? '') && tynn.relations.some((r) => r.id === 'tobias'), '4f-cut-asks-once-first');
    await pictures(p, '3c-cut-asks');

    // CUT WHILE TYNN IS NOT REACHED: over here at once, and Tynn hears it later.
    tynn.mode = 'drop';
    const pressed = Date.now();
    await click(p, act('cut-confirm'));
    check(await gone(p, ONE('tobias'), 45_000) && await gone(p, PERSON('tobias')), '5-it-is-over-here-without-tynn', `${Date.now() - pressed} ms`);
    check(tynn.relations.some((r) => r.id === 'tobias'), '5b-CONTROL-tynn-has-not-heard-it');
    await click(p, '[data-dashboard-tab="agents"]'); await click(p, '[data-dashboard-tab="contacts"]');
    check(await has(p, '[data-contacts="offline"]', 45_000) && await has(p, PERSON('mara')), '5c-it-says-so-and-the-contacts-stay', await text(p, '[data-contacts-trouble]'));
    await pictures(p, '6-tynn-not-reached');
    tynn.mode = 'own';
    await click(p, act('try-again'));
    check(await has(p, '[data-contacts="read"]', 30_000) && await until(() => !tynn.relations.some((r) => r.id === 'tobias'), 30_000) && await gone(p, PERSON('tobias')), '5d-then-tynn-hears-it-and-it-stays-cut');

    // ── MANY AGENTS, in four workspaces, with long names, and two called the same ──
    const more = [['bookings', 'Harbour bookings and invoices'], ['photos', 'Lantern street photo archive']];
    const duties = ['answers-the-questions-of-new-customers', 'keeps-the-price-list-up-to-date', 'writes-the-weekly-newsletter-for-members', 'checks-every-invoice-before-it-is-sent', 'sorts-and-names-the-photographs', 'translates-the-shop-into-portuguese', 'packs'];
    const places = [WORKSPACE, DOCS, ...more.map(([id]) => id)];
    const many = Array.from({ length: 21 }, (_, i) => ({ id: `agent_${String(i + 10).repeat(16)}`, name: `${duties[i % 7]}${i < 7 ? '' : `-${Math.floor(i / 7) + 1}`}`, workspaceId: places[i % 4] }));
    many.push({ id: `agent_${'9a'.repeat(16)}`, name: 'front-desk', workspaceId: 'bookings' });
    // Something behind every tab: `events` of Activity, the first `asks` of them asking the person, and `pins`, one of which is new.
    const fill = (events, asks, pins) => {
        const now = Date.now(), from = { agentId: DESK, agentName: 'front-desk', workspaceId: WORKSPACE, workspaceName: 'Shop front' };
        writeFileSync(join(g.host.runtime, 'pins.json'), JSON.stringify({ v: 1, pins: Array.from({ length: pins }, (_, i) => ({ id: `pin_c${i}`, kind: 'info', title: `Note ${i + 1}`, text: `Note ${i + 1}.`, ...from, at: now - i * 60_000, pinnedAt: now - i * 60_000, rev: 1, seen: i === 0 ? 0 : 1 })) }));
        writeFileSync(join(g.host.runtime, '..', 'activity-log.json'), JSON.stringify({ version: 1, rows: Array.from({ length: events }, (_, i) => ({ id: `full:${events}:${i}`, kind: i < asks ? 'question' : 'finished', workspaceId: WORKSPACE, agentId: BUILDER, who: 'shop-builder', detail: i < asks ? 'Which price list is the right one?' : 'Finished', at: now - (i + 1) * 60_000 })), seen: {} }));
    };
    // A leaked secret still open on GitHub, whose row the person has seen: it needs them, and nothing is new.
    const onlyNeeds = () => {
        fill(0, 0, 0);
        const alert = { key: 'acme/storefront:secret-scanning:3', ref: 'acme/storefront#3', title: 'Example API token in a fixture', repo: 'acme/storefront', severity: 'high', url: 'https://github.com/acme/storefront/security/secret-scanning/3' }, at = Date.now() - 60_000;
        const { key, ...about } = alert;
        writeFileSync(join(g.host.runtime, '..', 'security-notices.json'), JSON.stringify({ alerts: [{ ...alert, at, handled: null, github: { state: 'open', reason: null } }], dismissed: [] }));
        writeFileSync(join(g.host.runtime, '..', 'activity-log.json'), JSON.stringify({ version: 1, rows: [{ id: 'full:alert', kind: 'ghsecurity', workspaceId: null, agentId: null, who: null, detail: 'Security alert', at, about: [{ ...about, deckId: `genie:security:${key}` }] }], seen: { owner: ['full:alert'] } }));
    };
    const everyTab = () => fill(12, 2, 12), counted = (n) => fill(n, n, n);
    await g.host.restart(() => {
        const file = join(g.host.runtime, 'agents.json'), kept = JSON.parse(readFileSync(file, 'utf8')), list = Array.isArray(kept) ? kept : kept.agents, like = list.find((a) => a.id === DESK);
        list.push(...many.map((a) => ({ ...like, ...a })));
        writeFileSync(file, JSON.stringify(kept));
        const spaces = join(g.host.runtime, 'workspaces.json'), had = JSON.parse(readFileSync(spaces, 'utf8')), where = Array.isArray(had) ? had : had.workspaces;
        for (const [id, name] of more) {
            const path = join(g.host.home, id);
            mkdirSync(path, { recursive: true });
            writeFileSync(join(path, 'project.json'), JSON.stringify({ name }, null, 2));
            where.push({ id, path });
        }
        writeFileSync(spaces, JSON.stringify(had));
        everyTab();
    }, { quit: true });
    await started('with-many');
    p = g.host.page;
    await uncover(g.host);
    await go(p, 'genie://dashboard');
    // Whether the stopped ones are listed may have been kept: asked for only when they are not.
    const row = `[data-surface="dashboard"] [data-agent="${DESK}"] [data-agent-name]`;
    if (!(await has(p, row, 10_000))) await click(p, '[data-dashboard-filter="stopped"]', 60_000);
    check(await click(p, row, 60_000) && await until(async () => (await text(p, '[data-chat]'))?.includes('front-desk'), 20_000), '5d-an-agent-is-open-again');
    // THE FOUR TABS, with every count there can be: each whole in the bar, none under what stands beside it (Tynn #1555).
    await has(p, '[data-contacts-count]', 60_000);
    const bar = () => p.evaluate(() => {
        const top = document.querySelector('[data-dashboard-top]'), box = top.getBoundingClientRect(), strip = document.querySelector('[data-signal-strip]')?.getBoundingClientRect();
        const tabs = [...top.querySelectorAll('[data-dashboard-tab]')].map((e) => {
            const b = e.getBoundingClientRect(), hit = (x) => e.contains(document.elementFromPoint(x, (b.top + b.bottom) / 2));
            return { name: e.dataset.dashboardTab, left: Math.round(b.left), right: Math.round(b.right), whole: b.left >= box.left && b.right <= (strip?.left ?? box.right) + 1 && hit(b.left + 3) && hit(b.right - 3) };
        });
        const count = (s) => { const e = top.querySelector(s); return e ? { n: e.textContent.trim(), w: Math.round(e.getBoundingClientRect().width) } : null; };
        const need = top.querySelector('[data-activity-needs]'), nb = need?.getBoundingClientRect();
        const needSeen = !!nb && need.contains(document.elementFromPoint((nb.left + nb.right) / 2, (nb.top + nb.bottom) / 2));
        return { needSeen, bar: [Math.round(box.left), Math.round(box.right)], strip: strip ? Math.round(strip.left) : null, tabs, fresh: count('[data-activity-new]'), needs: count('[data-activity-needs]'), pins: count('[data-pins-count]') };
    });
    for (const width of [1440, 1100, 900, 760, 620, 480]) {
        await p.size(width, 900); await sleep(400);
        const at = await bar();
        check(at.needSeen && at.tabs.length === 4 && at.tabs.every((t) => t.whole) && Number.parseInt(at.fresh?.n) >= 10 && Number.parseInt(at.needs?.n) >= 2 && at.pins?.n === '12', `5d2-four-tabs-with-every-count-are-whole-at-${width}`, JSON.stringify(at));
    }
    await pictures(p, '5d-four-tabs');
    await click(p, '[data-dashboard-tab="contacts"]');
    await has(p, PERSON('mara'), 60_000);
    await p.size(480, 900); await sleep(400);
    const full = await bar();
    check(full.needSeen && full.tabs.every((t) => t.whole), '5d3-the-same-with-contacts-chosen-at-480', JSON.stringify(full));
    await pictures(p, '5d-four-tabs-contacts');
    const byKeys = async (name) => {
        // By the keyboard, and the focus put there without a scroll: what brings it into view is Genie's own doing.
        await p.evaluate((x) => { document.querySelector(`[data-dashboard-tab="${x}"]`).focus({ preventScroll: true }); return true; }, name);
        for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: String.fromCharCode(13) } : {}) });
    };
    // CHOOSING A TAB MOVES NO TAB: whichever is chosen, each begins where it began, though one page scrolls and another does not.
    const edges = () => p.evaluate(() => {
        const main = document.querySelector('main');
        return { left: [...document.querySelectorAll('[data-dashboard-tab]')].map((e) => Math.round(e.getBoundingClientRect().left * 10) / 10), scrolls: main.scrollHeight > main.clientHeight + 1, chat: document.querySelector('[data-chat-strip]') === null ? 'docked' : 'folded' };
    });
    for (const [width, over] of [[1440, false], [1100, false], [480, false], [480, true]]) {
        const seen = {};
        await p.size(width, 900); await sleep(400);
        for (const name of ['agents', 'activity', 'pinned', 'contacts', 'agents']) {
            await byKeys(name);
            await until(() => p.evaluate((x) => document.querySelector(`[data-dashboard-tab="${x}"]`)?.dataset.selected === 'true', name), 5_000);
            await sleep(400);
            if (over) { await click(p, '[data-chat-strip]'); await sleep(500); }
            const at = await edges();
            (seen[name] ??= []).push(at);
            if (over) { for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(400); }
        }
        const all = Object.values(seen).flat(), same = all.every((x) => x.left.length === 4 && x.left.every((v, i) => Math.abs(v - all[0].left[i]) < 0.15));
        check(same, `5d8-choosing-a-tab-moves-no-tab-at-${width}-chat-${over ? 'opened' : all[0].chat}`, JSON.stringify(seen));
        check(seen.agents[0].scrolls && !seen.contacts[0].scrolls, `5d8-CONTROL-one-page-scrolls-and-the-other-does-not-at-${width}${over ? '-chat-opened' : ''}`);
    }
    // A BAR TOO NARROW FOR THEM: it scrolls, and the chosen tab is whole in it, whatever was scrolled by hand before.
    await p.size(1100, 900);
    await p.evaluate(() => { document.querySelector('[data-dashboard-tabs]').style.maxWidth = '200px'; return true; });
    const chosen = () => p.evaluate(() => {
        const strip = document.querySelector('[data-dashboard-tabs]'), box = strip.getBoundingClientRect(), e = strip.querySelector('[data-selected="true"]'), b = e.getBoundingClientRect();
        return { tab: e.dataset.dashboardTab, whole: b.left >= box.left - 1 && b.right <= box.right + 1, scrolls: strip.scrollWidth > strip.clientWidth + 20, at: Math.round(strip.scrollLeft), max: strip.scrollWidth - strip.clientWidth };
    });
    const byHand = (end) => p.evaluate((x) => { const strip = document.querySelector('[data-dashboard-tabs]'); strip.scrollLeft = x ? strip.scrollWidth : 0; return true; }, end);
    for (const name of ['agents', 'contacts', 'pinned', 'activity', 'contacts']) {
        await byKeys(name);
        const ok = await until(async () => { const c = await chosen(); return c.tab === name && c.whole; }, 5_000);
        const c = await chosen();
        check(ok && c.scrolls, `5d4-the-chosen-tab-is-whole-in-a-bar-too-narrow-${name}`, JSON.stringify(c));
    }
    // The bar shows the chosen tab once more when its own size comes to rest after the choice, which a slow machine does late: the hand
    // scrolls again until the bar stays where it was put.
    let off = null;
    const stays = await until(async () => { await byHand(false); await sleep(400); off = await chosen(); return !off.whole; }, 10_000);
    check(stays, '5d5-CONTROL-scrolled-by-hand-it-is-not', JSON.stringify(off));
    await click(p, '[data-nav="genie://dashboard"]');
    check(await until(async () => (await chosen()).whole, 5_000) && (await chosen()).tab === 'contacts', '5d6-a-press-on-dashboard-brings-it-back', JSON.stringify(await chosen()));
    await byHand(false);
    await go(p, 'genie://dashboard?item=question%3Anone');
    check(await until(async () => (await chosen()).whole, 5_000) && (await chosen()).tab === 'contacts', '5d7-and-so-does-a-jump-to-a-notice', JSON.stringify(await chosen()));
    await p.evaluate(() => { document.querySelector('[data-dashboard-tabs]').style.maxWidth = ''; return true; });
    await go(p, 'genie://dashboard');
    await wide(p);
    await click(p, '[data-dashboard-tab="contacts"]');
    await has(p, PERSON('mara'), 60_000);
    await click(p, act('invite')); await has(p, '[data-invite]');
    await choose(p, 'Client');
    const names = () => p.evaluate(() => [...document.querySelectorAll('[data-agents-they-write-to] label')].map((l) => l.textContent.trim()));
    await until(async () => (await names()).length === 25, 30_000);
    const all = await names();
    check(all.length === 25 && new Set(all).size === 25 && all.includes('front-desk, Shop front') && all.includes('front-desk, Harbour bookings and invoices'), '5e-25-agents-each-with-a-name-of-its-own', `${all.length}: ${all.slice(0, 4).join(' | ')}`);
    check(await ticked(p, 'front-desk, Shop front') === true, '5f-the-open-one-is-picked');
    await pictures(p, '5e-many-agents');
    /** Its buttons can be pressed where they stand, and the list scrolls by itself. */
    const usable = () => p.evaluate(() => {
        const hit = (s) => { const e = document.querySelector(s), b = e?.getBoundingClientRect(); return !!b && b.top >= 0 && b.bottom <= innerHeight && e.contains(document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2)); };
        const list = document.querySelector('[data-agents-list]');
        return { make: hit('[data-action="contacts-make-link"]'), close: hit('[data-action="contacts-invite-close"]'), scrolls: list !== null && list.scrollHeight > list.clientHeight + 4 };
    });
    for (const [w, h] of [[1440, 900], [480, 900], [480, 560]]) {
        await p.size(w, h); await sleep(400);
        const at = await usable();
        check(at.make && at.close && at.scrolls, `5g-the-buttons-stay-in-view-at-${w}x${h}`, JSON.stringify(at));
    }
    const last = all.at(-1);
    await p.evaluate(() => { const list = document.querySelector('[data-agents-list]'); if (list) { list.scrollTop = list.scrollHeight; list.scrollIntoView({ block: 'end' }); } return true; });
    await sleep(300);
    await choose(p, last);
    check(await ticked(p, last) === true, '5h-the-last-one-can-be-reached-and-picked', last);
    await wide(p);
    await click(p, act('invite-close'));

    // ── A WORKSTATION AS FULL AS A REAL ONE: many contacts with long names, invitations nobody answered, a connection that ended and a Knock never answered. ──
    const kept = { relations: tynn.relations, invitations: tynn.invitations };
    const people = [
        ['Maximiliana Oyelaran-Featherstonehaugh', 'maximiliana.oyelaran-featherstonehaugh@accounts.northern-lights-bookkeeping.example.com', 'Northern Lights bookkeeping, second floor', 'service', 6],
        ['Bo Li', 'bo@example.com', 'Desk', 'client', 1],
        ['Aleksandra Wojciechowska-Brzezinska', 'aleksandra.wojciechowska@example.com', 'Translation office, window side', 'team', 3],
        ['Christopher Montgomery-Fitzgerald', 'christopher.montgomery-fitzgerald@example.com', 'Harbour bookings workstation', 'client', 2],
        ['Yuki Tanabe', 'yuki.tanabe@example.com', 'Studio PC', 'team', 0],
        ['Rosalind Achterberg van der Meulen', 'rosalind.achterberg@museum-of-everyday-things.example.com', 'Museum of everyday things, archive', 'client', 4],
        ['Dee Okoro', 'dee@example.com', 'Dee laptop', 'service', 2],
        ['Konstantinos Papadimitriou', 'konstantinos@example.com', 'Olive press office', 'client', 1],
        ['Ingeborg Strandskoven', 'ingeborg@example.com', 'Bakery back room', 'team', 1],
        ['Valentina Castellanos Etxeberria', 'valentina.castellanos@example.com', 'Tile workshop', 'client', 5],
        ['Sam Ferro', 'sam@example.com', 'Sam desktop', 'team', 1],
        ['Zuzana Kovacikova', 'zuzana@example.com', 'Print shop, the last desk before the door', 'client', 2],
    ];
    const jobs = ['answers-the-questions-of-new-customers-in-three-languages', 'stock-keeper', 'checks-every-invoice-before-it-is-sent-to-anybody', 'proof-reader', 'photo-archive-and-captions', 'weekly-report'];
    const knock = (state, sent, theirs) => ({ id: `knock_${state}`, state, sent, agent: agent(DESK, 'front-desk'), their_agent: theirs, note: null, message: null, paused: null, at: at(-1) });
    const crowd = people.map(([name, email, workstation, role, n], i) => {
        const theirs = Array.from({ length: n }, (_, k) => agent(`agent_full${i}_${k}`, jobs[(i + k) % jobs.length], role === 'client' && k % 2 === 1 ? 'Workshop website and shop' : null));
        const rights = role === 'client' ? { on: 'theirs' } : role === 'team' ? { capability: 'readonly', whole: false, workspaces: [{ id: DOCS, name: 'Atlas docs' }] } : {};
        const one = relation(`full${i}`, role, name, email, workstation, theirs, rights, [agent(DESK, 'front-desk')]);
        if (i === 1) one.knocks = [knock('unreachable', true, theirs[0])];
        if (i === 3) one.knocks = [knock('missed', true, theirs[0])];
        return one;
    });
    const open = (id, role, days, spaces) => ({ id, role, agents: [], rights: { on: role === 'client' ? 'theirs' : 'yours', capability: role === 'team' ? 'readonly' : 'control', whole: false, workspaces: spaces, asked_each_visit: false }, expires_at: at(days) });
    tynn.relations = [...kept.relations, ...crowd];
    tynn.invitations = [open('inv_a', 'service', 6, [SHOP, { id: 'bookings', name: 'Harbour bookings and invoices' }, { id: 'photos', name: 'Lantern street photo archive' }]), open('inv_b', 'client', 0.2, [])];
    await click(p, '[data-dashboard-tab="agents"]'); await click(p, '[data-dashboard-tab="contacts"]');
    const LAST = `full${people.length - 1}`, everybody = kept.relations.length + people.length;
    check(await has(p, PERSON(LAST), 30_000) && await until(async () => await text(p, '[data-contacts-count]') === String(everybody), 10_000), '5i-everybody-is-listed', await text(p, '[data-contacts-count]'));
    const over = (id) => text(p, `${PERSON(id)} [data-contact-over]`);
    check(await over('full1') === 'Connection ended, not reachable for 12 hours. It was with front-desk.', '5i2-a-connection-that-ended-says-so', await over('full1'));
    check(await over('full3') === 'Not answered. front-desk knocked, and nobody answered in time.', '5i3-and-so-does-a-knock-nobody-answered', await over('full3'));
    check(await p.evaluate(() => document.querySelectorAll('[data-contact-over]').length) === 2, '5i4-and-no-other-row-says-it');
    check(await p.evaluate(() => document.querySelectorAll('[data-contacts-waiting] [data-action="contacts-withdraw"]').length) === 2, '5i5-an-invitation-nobody-answered-can-be-taken-back');
    await pictures(p, '1c-many-contacts');
    // The two of them in the middle of the page: the pictures above begin at its top.
    await p.evaluate((q) => { document.querySelector(q).scrollIntoView({ block: 'center' }); return true; }, PERSON('full2'));
    await pictures(p, '1d-ended-and-not-answered');
    await p.evaluate(() => { document.querySelector('[data-contacts]').scrollTop = 0; return true; });
    const inView = (s) => p.evaluate((q) => { const e = document.querySelector(q), b = e?.getBoundingClientRect(); return !!b && b.top >= 0 && b.bottom <= innerHeight && e.contains(document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2)); }, s);
    /** What is cut short says itself whole when the mouse is on it. */
    const mute = () => p.evaluate(() => [...document.querySelectorAll('[data-contacts] li *, [data-contacts] li')].filter((e) => getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1).map((e) => ({ text: e.textContent.slice(0, 40), whole: (e.closest('[title]')?.getAttribute('title') ?? '').includes(e.textContent) })));
    for (const width of [1440, 480]) {
        await p.size(width, 900); await sleep(400);
        const cut = await mute();
        if (width === 480) check(cut.length > 3, '5j-CONTROL-something-is-cut-short-at-480', cut.length);
        check(cut.every((c) => c.whole), `5j-what-is-cut-short-can-be-read-whole-at-${width}`, JSON.stringify(cut.filter((c) => !c.whole).slice(0, 6)));
        // An agent's name has the line to itself where there is little room: its workspace is under it there, beside it else.
        const named = await p.evaluate(() => [...document.querySelectorAll('[data-contact-agent]')].map((e) => {
            const [name, at] = ['[data-agent-called]', '[data-agent-at]'].map((x) => e.querySelector(x)), a = name.getBoundingClientRect(), b = at?.getBoundingClientRect();
            return { name: name.textContent.slice(0, 24), under: b ? b.top >= a.bottom - 1 : null, cut: [name, at].some((x) => x && x.scrollWidth > x.clientWidth + 1), lines: Math.round(a.height / 19), free: Math.round(e.getBoundingClientRect().right - a.right) };
        }));
        const placed = named.filter((n) => n.under !== null);
        check(placed.length >= 5 && placed.every((n) => n.under === (width === 480)), `5j2-the-workspace-is-${width === 480 ? 'under' : 'beside'}-the-name-at-${width}`, JSON.stringify(placed));
        // Whole, and in the next line only once the width is used up: nothing beside it is kept empty.
        check(named.every((n) => !n.cut && (n.lines < 2 || n.free <= 4)), `5j3-an-agents-name-is-whole-and-uses-the-width-at-${width}`, JSON.stringify(named.filter((n) => n.cut || n.lines > 1).slice(0, 6)));
        check(await inView(act('invite')) && await inView(act('answer')), `5k-inviting-is-in-view-at-the-top-at-${width}`);
        // FAR DOWN, INTO ONE AND BACK: the person is where they were.
        const door = `${PERSON(LAST)} ${act('open')}`;
        await p.evaluate((q) => { document.querySelector(q).scrollIntoView({ block: 'center' }); return true; }, door);
        await sleep(300);
        check(await inView(act('invite')) && await inView('[data-dashboard-tab="contacts"]'), `5l-inviting-and-the-tabs-stay-in-view-far-down-at-${width}`);
        for (const theme of ['dark', 'light']) {
            await p.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), theme);
            await until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, theme === 'dark'), 10_000);
            await sleep(300);
            await p.shot(join(OUT, `1c-many-contacts-far-down-${width}-${theme}.png`));
        }
        await p.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), 'dark');
        await click(p, door);
        check(await has(p, ONE(LAST), 10_000) && await inView(act('back')), `5m-the-last-one-opens-at-its-top-at-${width}`);
        await click(p, act('back'));
        await has(p, PERSON(LAST));
        await sleep(400);
        check(await inView(door), `5n-back-is-where-the-person-was-at-${width}`);
        await p.evaluate(() => { document.querySelector('[data-contacts]').scrollTop = 0; return true; });
    }
    await wide(p);
    // Its name opens it as the arrow does.
    await click(p, `${PERSON('full0')} [data-contact-head] [title="maximiliana.oyelaran-featherstonehaugh@accounts.northern-lights-bookkeeping.example.com"]`);
    check(await has(p, ONE('full0'), 10_000), '5p-the-whole-head-of-a-contact-opens-it');
    // Every agent here is seen by them: the list scrolls by itself, and Cut stays in view.
    const theySee = () => p.evaluate(() => { const l = document.querySelector('[data-own-agents]'); return { n: l?.children.length ?? 0, scrolls: !!l && l.scrollHeight > l.clientHeight + 4 }; });
    await until(async () => (await theySee()).n === 25, 30_000);
    for (const width of [1440, 480]) {
        await p.size(width, 900); await sleep(400);
        const list = await theySee();
        check(list.n === 25 && list.scrolls && await inView(act('cut')), `5q-cut-is-in-view-under-25-agents-at-${width}`, JSON.stringify(list));
    }
    await wide(p);
    await pictures(p, '3d-relationship-long-names');
    // AN ANSWER THAT WAS LOST: Tynn may have done it, and that is what is said (Tynn #1555).
    // What Genie answers is said in a box at the control itself, over the page and not inside it.
    const refusal = (action) => text(p, `[data-action-refused="${action}"]`);
    tynn.mode = 'drop';
    await click(p, '[data-ask-every-time] button');
    check(await until(async () => /No answer came from Tynn.*It may have been done all the same/s.test(await refusal('contacts.setting') ?? ''), 30_000), '5r-a-lost-answer-is-not-called-nothing', await refusal('contacts.setting'));
    const lostWords = await refusal('contacts.setting') ?? '';
    check(lostWords !== '' && !/127[.]0[.]0[.]1|E[A-Z]{4,}|proxy/.test(lostWords), '5r1-no-address-and-no-code-is-said', lostWords);
    await pictures(p, '3e-answer-lost');
    await click(p, '[data-action-refused="contacts.setting"] [data-action="refusal-dismiss"]');
    check(await gone(p, '[data-action-refused="contacts.setting"]', 5_000), '5r2-and-it-goes-when-it-is-read');
    // A CUT THAT NEITHER THIS COMPUTER NOR TYNN TOOK: it holds until Genie starts again, and says so where it is seen.
    const cuts = join(g.host.genieHome, 'contacts.json');
    rmSync(cuts, { recursive: true, force: true }); mkdirSync(join(cuts, 'in-the-way'), { recursive: true });
    await click(p, act('cut')); await click(p, act('cut-confirm'));
    check(await has(p, `${ONE('full0')} [data-contact-unsaved]`, 60_000) && await until(async () => /cut only until Genie is started again/.test(await refusal('contacts.cut') ?? ''), 10_000), '5s-a-cut-that-was-not-saved-says-so', JSON.stringify([await refusal('contacts.cut'), await text(p, `${ONE('full0')} [data-contact-unsaved]`)]));
    await pictures(p, '3f-cut-not-saved');
    await click(p, act('back'));
    check(await has(p, `${PERSON('full0')} [data-contact-unsaved]`, 10_000) && await p.evaluate(() => document.querySelectorAll('[data-contact-unsaved]').length) === 1, '5t-and-in-the-list-on-that-one-alone');
    await p.evaluate((x) => { document.querySelector(x).scrollIntoView({ block: 'center' }); return true; }, PERSON('full0'));
    await pictures(p, '1e-cut-not-saved');
    rmSync(cuts, { recursive: true, force: true });
    tynn.mode = 'own';
    await has(p, PERSON('mara'));
    Object.assign(tynn, kept);
    await click(p, '[data-dashboard-tab="agents"]'); await click(p, '[data-dashboard-tab="contacts"]');
    check(await gone(p, PERSON(LAST), 30_000), '5o-and-those-that-are-gone-leave-the-list');

    // ── A COUNT THAT COMES, GOES OR GROWS MOVES NO TAB (Tynn #1555): none, 9, 10, 99 and 100 of each, on the Dashboard as it opens. ──
    const stood = [];
    for (const n of [0, 9, 10, 99, 100]) {
        await g.host.restart(() => counted(n), { quit: true });
        await started(`${n}-of-each`);
        p = g.host.page;
        await uncover(g.host);
        await go(p, 'genie://dashboard');
        await has(p, '[data-dashboard-tab="contacts"]', 60_000);
        const said = n === 0 ? '[null,null,null]' : JSON.stringify([n, n, n].map((x) => (x > 99 ? '99+' : String(x))));
        const counts = () => p.evaluate(() => JSON.stringify(['[data-activity-new]', '[data-activity-needs]', '[data-pins-count]'].map((s) => document.querySelector(`[data-dashboard-top] ${s}`)?.textContent.match(/^[0-9]+[+]?/)?.[0] ?? null)));
        check(await until(async () => (await counts()) === said, 60_000), `8-CONTROL-${n}-of-each-is-said`, await counts());
        for (const [width, over] of [[1440, false], [1100, false], [480, false], [480, true]]) {
            await p.size(width, 900); await sleep(400);
            if (over) { await click(p, '[data-chat-strip]'); await sleep(500); }
            stood.push({ n, at: `${width}${over ? '-chat-opened' : ''}`, left: (await edges()).left });
            if (over) { for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(400); }
        }
        if (n === 0 || n === 100) await pictures(p, `9-tabs-${n === 0 ? 'without-counts' : '99-and-more'}`);
        await wide(p);
    }
    // THE TWO NUMBERS OF ACTIVITY, each alone and together: which is which is seen without a title.
    for (const [name, change, news, needs] of [['only-need-you', onlyNeeds, null, '1'], ['only-new', () => { writeFileSync(join(g.host.runtime, '..', 'security-notices.json'), JSON.stringify({ alerts: [], dismissed: [] })); fill(7, 0, 0); }, '7', null], ['new-and-need-you', () => fill(7, 2, 0), '7', '2']]) {
        await g.host.restart(change, { quit: true });
        await started(name);
        p = g.host.page;
        await uncover(g.host);
        await go(p, 'genie://dashboard');
        const seen = () => p.evaluate(() => { const [a, b] = ['new', 'needs'].map((x) => document.querySelector(`[data-dashboard-top] [data-activity-${x}]`)); const n = (e) => e?.textContent.match(/^[0-9]+[+]?/)?.[0] ?? null; return { news: n(a), needs: n(b), hand: [a, b].map((e) => (e?.querySelector('svg')?.getBoundingClientRect().width ?? 0) > 5) }; });
        const ok = (x) => x.news === news && x.needs === needs && x.hand[0] === false && x.hand[1] === (needs !== null);
        check(await until(async () => ok(await seen()), 60_000), `8c-${name}`, JSON.stringify(await seen()));
        await pictures(p, `9-tabs-${name}`);
    }
    for (const where of ['1440', '1100', '480', '480-chat-opened']) {
        const all = stood.filter((x) => x.at === where);
        check(all.length === 5 && all.every((x) => x.left.length === 4 && x.left.every((v, i) => Math.abs(v - all[0].left[i]) < 0.15)), `8b-a-count-moves-no-tab-at-${where}`, JSON.stringify(all.map((x) => [x.n, ...x.left])));
    }

    // ── AGENTS AT WORK BESIDE IT: two have answered, one waits for a yes ──
    const stub = (what, words) => writeFileSync(join(g.host.temp, `genie-stub-codex-${what}`), JSON.stringify({ owner: process.pid, ...words }));
    const session = (id) => p.evaluate((a) => (window.genieTest ?? window.genie).agentDetail(a).then((d) => ({ running: d?.session?.running === true, turn: d?.session?.inTurn === true, asks: Boolean(d?.session?.pendingApproval) })), id);
    const ask = (id, words) => p.evaluate((a, t) => (window.genieTest ?? window.genie).prompt(a, t).then(() => true), id, words);
    // By the words of its answer: before its turn has begun an agent does not work either, and would take the question meant for the next.
    const answered = (id) => until(async () => { const s = await session(id); return s.running && !s.turn && await p.evaluate((a) => (window.genieTest ?? window.genie).agentDetail(a).then((d) => JSON.stringify(d?.rows ?? []).includes('The new prices are in.')), id); }, 60_000);
    stub('reply', { text: 'The new prices are in. Three of them went up: the oak shelf, the reading lamp and the wool blanket.' });
    await ask(DESK, 'Are the new prices in the shop?'); await ask(WRITER, 'Write down which prices changed.');
    check(await answered(DESK) && await answered(WRITER), '9a-CONTROL-two-agents-run', JSON.stringify([await session(DESK), await session(WRITER)]));
    stub('command', { command: 'node scripts/import-supplier-prices.mjs --supplier riverside --write' });
    await ask(BUILDER, 'Bring in the prices of Riverside too.');
    check(await until(async () => (await session(BUILDER)).asks, 60_000), '9b-CONTROL-and-one-waits-for-a-yes', JSON.stringify({ builder: await session(BUILDER), desk: await session(DESK), writer: await session(WRITER) }));
    await go(p, 'genie://dashboard');
    await pictures(p, '10-agents-running');
    check(await click(p, '[data-dashboard-tab="contacts"]') && await has(p, PERSON('mara'), 30_000), '9c-the-contacts-beside-them');
    await pictures(p, '10b-contacts-agents-running');
    await click(p, `${PERSON('mara')} ${act('open')}`); await has(p, ONE('mara'));
    await pictures(p, '10c-relationship-agents-running');
    await click(p, act('back'));
    // A CARD STANDS OVER THE END OF A LONG LIST: the end can be scrolled clear of it, as on every page (renderer/toast-scrollers.ts).
    const both = [...crowd, ...crowd.map((r) => ({ ...r, id: `${r.id}b` }))], END = both.at(-1).id;
    tynn.relations = [...kept.relations, ...both];
    await click(p, '[data-dashboard-tab="agents"]'); await click(p, '[data-dashboard-tab="contacts"]');
    check(await has(p, PERSON(END), 30_000) && await until(async () => await text(p, '[data-contacts-count]') === String(kept.relations.length + both.length), 10_000) && kept.relations.length + both.length >= 25, '10d-CONTROL-25-and-more-contacts', await text(p, '[data-contacts-count]'));
    /** Where it stands, and the cards it touches; as scripts/councils-page-cdp.mjs asks it. */
    const besideCards = (sel) => p.evaluate((q) => {
        const el = [...document.querySelectorAll(q)].at(-1), a = el?.getBoundingClientRect(), column = document.querySelector('[data-toast-column]')?.getBoundingClientRect();
        if (!a || !column) return null;
        const cards = [...document.querySelectorAll('[data-approval-toast],[data-notice-toast],[data-alert-toast],[data-toast-more]')].map((c) => c.getBoundingClientRect()).filter((b) => b.height > 0);
        return { cards: cards.length, top: Math.round(a.top), bottom: Math.round(a.bottom), firstCard: Math.round(Math.min(...cards.map((b) => b.top))), clear: a.height > 0 && a.top >= 0 && a.bottom <= innerHeight && !cards.some((b) => a.left < b.right && b.left < a.right && a.top < Math.min(b.bottom, column.bottom) && Math.max(b.top, column.top) < a.bottom) };
    }, sel);
    /** As far down as it goes, whatever scrolls around it. */
    const toEnd = async (sel) => { for (let n = 0; n < 3; n += 1) { await p.evaluate((q) => { for (let e = [...document.querySelectorAll(q)].at(-1)?.parentElement; e; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight; return true; }, sel); await sleep(400); } };
    const themed = async (name) => {
        for (const theme of ['dark', 'light']) {
            await p.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), theme);
            await until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, theme === 'dark'), 10_000);
            await sleep(300);
            await p.shot(join(OUT, `${name}-${theme}.png`));
        }
    };
    for (const width of [1440, 480]) {
        await p.size(width, 900); await sleep(600);
        await toEnd(PERSON(END));
        const whole = await besideCards(PERSON(END)), door = `${PERSON(END)} ${act('open')}`;
        check(whole !== null && whole.cards > 0 && whole.clear && await inView(door), `10e-the-last-contact-and-its-button-scroll-clear-of-the-cards-at-${width}`, JSON.stringify(whole));
        await themed(`10e-contacts-end-clear-of-cards-${width}`);
    }
    // The Agents tab the same way: only said here, it is not this page's.
    await click(p, '[data-dashboard-tab="agents"]'); await has(p, '[data-dashboard-list] [data-agent]');
    for (const width of [1440, 480]) {
        await p.size(width, 900); await sleep(600);
        await toEnd('[data-dashboard-list] [data-agent]');
        console.log(`### contacts 10f-MEASURED-the-last-agents-row-at-${width}  ${JSON.stringify(await besideCards('[data-dashboard-list] [data-agent]'))}`);
        await themed(`10f-agents-end-${width}`);
    }
    await wide(p);
    Object.assign(tynn, kept);
    await click(p, '[data-dashboard-tab="contacts"]'); await gone(p, PERSON(END), 30_000);

    // ── THREE INVITATIONS MADE HERE, one of each kind: accepted in the other Genie at the end. Before the sign-in ends below. ──
    const invite = async (label) => {
        await until(() => p.evaluate((s) => document.querySelector(s)?.disabled === false, act('invite')), 30_000);
        await click(p, act('invite')); await has(p, '[data-invite]');
        await choose(p, label);
        if (label !== 'Client' && await ticked(p, 'Shop front') !== true) await choose(p, 'Shop front');
        await click(p, act('make-link')); await has(p, '[data-invitation-link]');
        const made = await text(p, '[data-invitation-link] code');
        await click(p, act('invite-close'));
        return made;
    };
    const links = {};
    for (const label of ['Client', 'Team Member', 'Service Member']) links[label] = await invite(label);
    check(new Set(Object.values(links).filter(Boolean)).size === 3, '5z-three-links-are-made');

    // ── A TYNN WITHOUT CONTACTS, AND SIGNED OUT ──
    const reopen = async (mode) => { tynn.mode = mode; await click(p, '[data-dashboard-tab="agents"]'); await click(p, '[data-dashboard-tab="contacts"]'); };
    await reopen('older');
    check(await has(p, '[data-contacts="not-yet"]', 30_000) && /cannot do contacts yet/.test(await text(p, LIST) ?? ''), '6-an-older-tynn-is-said');
    await reopen('out');
    check(await has(p, '[data-contacts="signed-out"]', 30_000) && await has(p, PERSON('mara')), '6b-signed-out-is-said-and-the-contacts-stay');
    await pictures(p, '7-signed-out');
    check(await click(p, act('sign-in')) && await has(p, '[data-settings-page="tynn"]'), '6c-and-leads-to-signing-in');

    // ── SOMEBODY NEW: signed in, with no workspace yet ──
    await g.viewer.start();
    const n = g.viewer.page;
    await uncover(g.viewer);
    await go(n, 'genie://dashboard');
    check(await has(n, '[data-onboarding]', 30_000) && await has(n, '[data-dashboard-tab="contacts"]', 60_000) && await n.evaluate(() => document.querySelectorAll('[data-onboarding]').length === 1), '7-the-first-steps-with-the-contacts-tab-beside-them');
    await pictures(n, '8-somebody-new');
    await click(n, '[data-dashboard-tab="contacts"]');
    check(await until(async () => (await text(n, LIST))?.includes('No contacts yet'), 30_000), '7b-no-contacts-yet', await text(n, LIST));
    await pictures(n, '8b-somebody-new-no-contacts');
    await click(n, act('answer')); await has(n, '[data-invitation-typed]');
    await type(n, FIRST);
    await click(n, act('open-invitation'));
    check(/You have no agents yet, so they see none of your agents/.test(await until(() => text(n, '[data-invitation-offer]'), 10_000) ?? ''), '7c-one-line-says-that-they-see-no-agent', await text(n, '[data-invitation-offer]'));
    await pictures(n, '8c-somebody-new-accepts');
    await click(n, act('add-workspace'));
    check(await until(() => n.evaluate(() => { const at = document.elementFromPoint(innerWidth / 2, innerHeight / 2); return at !== null && !at.closest('[data-invitation-offer]') && /workspace/i.test(at.closest('[role="dialog"], [data-react-fancy-modal]')?.textContent ?? ''); }), 10_000), '7d-the-button-adds-a-workspace');
    await n.shot(join(OUT, '8d-adding-a-workspace.png'));
    for (const key of ['keyDown', 'keyUp']) await n.send('Input.dispatchKeyEvent', { type: key, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(600);
    check(await has(n, '[data-invitation-offer]', 5_000), '7e-and-the-invitation-is-still-open');
    await click(n, act('accept'));
    check(await has(n, `${LIST} [data-contact]`, 30_000) && JSON.stringify(newcomer.accepted?.agents) === '[]', '7f-accepted-without-an-agent', JSON.stringify(newcomer.accepted));

    // ── AN INVITATION THE WHOLE WAY: made in one Genie, kept as that one sent it, accepted in the other. All three kinds. ──
    const look = async (link) => {
        if (await has(n, '[data-invitation-offer]', 300)) await click(n, act('not-now'));
        await click(n, act('answer')); await has(n, '[data-invitation-typed]');
        await type(n, link); await click(n, act('open-invitation'));
        return await until(() => text(n, '[data-invitation-offer]'), 10_000) ?? '';
    };
    const both2 = async (name) => {
        for (const [theme, width] of [['light', 1440], ['dark', 480]]) { await themeOf(n, theme); await n.size(width, 900); await sleep(600); const out = await spills(n); check(out.length === 0, `${name}-nothing-runs-out-at-${width}`, out.join(' | ')); await n.shot(join(OUT, `${name}-${width}-${theme}.png`)); }
        await wide(n);
    };
    for (const [kind, label, says] of [['client', 'Client', /Alma asks for the whole workstation[.] You can give less/], ['team', 'Team Member', /look at Shop front/], ['service', 'Service Member', /open and change Shop front/]]) {
        newcomer.relations = []; newcomer.accepted = null;
        const offered = await look(links[label]);
        check(says.test(offered) && !/for nothing|names nothing/.test(offered) && offered.includes('alma@example.com') && offered.indexOf('alma@example.com') < offered.indexOf('If you accept'), `7g-${kind}-says-who-invites-and-what-is-asked`, offered);
        await both2(`11-accept-${kind}`);
        if (kind === 'client') { const whole = await n.evaluate(() => [...document.querySelectorAll('[data-may-use] label')].map((l) => l.textContent.trim()).find((w) => w.startsWith('The whole of ')) ?? null); check(whole !== null && await choose(n, whole) && await ticked(n, whole) === true, '7g2-the-whole-can-be-given-without-a-workspace'); }
        await click(n, act('accept'));
        check(await gone(n, '[data-invitation-offer]', 30_000) && await has(n, `${LIST} [data-contact]`, 30_000) && newcomer.relations.length === 1, `7h-${kind}-is-accepted`, JSON.stringify(newcomer.accepted));
    }
    for (const [name, email, says] of [['not-confirmed', { email: null }, 'Their email address is not confirmed'], ['not-said', { email: undefined }, 'Tynn does not say their email address yet']]) {
        offers[FIRST] = { from: { ...inviter, ...email }, you_become: 'service', they_become: 'client', rights: { on: 'theirs', capability: 'control', whole: true, workspaces: [], asked_each_visit: false }, agents: [], expires_at: at(6) };
        const offered = await look(FIRST);
        check(offered.includes(says) && offered.indexOf(says) < offered.indexOf('If you accept'), `7i-the-address-${name}`, offered);
        await both2(`11-accept-address-${name}`);
    }
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    for (const x of live ? [live.host, live.viewer] : []) await x.page?.shot(join(OUT, `99-at-the-failure-${x.name}.png`)).catch(() => {});
}
await over();
