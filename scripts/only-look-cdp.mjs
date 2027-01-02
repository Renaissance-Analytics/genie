#!/usr/bin/env node
/**
 * A WINDOW THAT MAY ONLY LOOK HAS NOTHING TO PRESS THAT CHANGES THE MACHINE IT SHOWS (Tynn #1265), in two real Genies over the
 * relay, on a TEST MACHINE, never a desktop:
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/only-look-cdp.mjs <out-dir>
 *
 * For a link to the whole workstation and for a link to one workspace, both with Control: each page with Control, then the person
 * at the host sets the window to View with a real click, then the same pages, then Control again. The same window throughout, never
 * reconnected; a message begun before View is still in the box after it. Then a link that only reads.
 * One state per picture. Prints a PASS/FAIL line per check, then `### only-look=PASS|FAIL`; exits non-zero on FAIL.
 */
import { join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { WORKSPACE, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/only-look');
const ATLAS = `agent_${'12650001'.repeat(4)}`;
const DRAFT = 'Half a thought';
const failures = [];
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const check = (ok, name, detail = '') => { console.log(`### only-look ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 500)}`}`); if (!ok) failures.push(name); return Boolean(ok); };

/** A real click in the middle of it; false when something else is on top of it or it is not there. */
async function click(page, selector) {
    await closeWhatsNew((e) => page.evaluate(e), { log: say });
    const at = await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
        return { x, y, reaches: top !== null && (el === top || el.contains(top)) };
    }, selector);
    if (!at?.reaches) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
const has = (page, selector, ms = 30_000) => until(() => page.evaluate((sel) => Boolean(document.querySelector(sel)), selector), ms);

/** The controls that write, by their own handles: each that is on screen and can be pressed. */
const WRITES = ['[data-add-agent]', '[data-action="add-agent"]', '[data-action="add-workspace"]', '[data-action="remove-workspace"]', '[data-action="hibernate"]', '[data-action="ws-move-open"]',
    '[data-action="restart"]', '[data-action="stop-turn"]', '[data-action="add-site"]', '[data-action="add-process"]', '[data-action="share-workspace"]', '[data-action="storage-measure"]', '[data-answer]',
    '[data-setting-control] :is(button, input, select, [role="switch"])', '[data-ws-card] :is(input, select, [role="switch"])', '[data-chat-composer] :is([role="textbox"], button)'];
const live = (page) => page.evaluate((list) => list.flatMap((sel) => {
    const on = [...document.querySelectorAll(sel)].filter((el) => !el.disabled && !el.closest('fieldset[disabled], [inert]') && el.getClientRects().length > 0);
    return on.length ? [`${sel} (${on.length})`] : [];
}), WRITES);
const reasons = (page) => page.evaluate(() => [...document.querySelectorAll('[data-only-look], [data-chat-blocked]')].filter((e) => e.getClientRects().length > 0).map((e) => e.textContent.trim()));
const go = async (page, route) => {
    await page.evaluate((r) => { window.location.hash = r; return true; }, route);
    await new Promise((r) => setTimeout(r, 2_500));
    await closeWhatsNew((e) => page.evaluate(e), { log: say });
};

let running = null, theirs = null;
const finish = async () => {
    const g = running;
    running = null;
    if (!g) return;
    if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const line of s.log().split('\n').slice(-40)) console.log(line.slice(0, 240)); }
    check(await g.end(), 'z-everything-started-is-ended');
};
const over = async () => { await finish().catch((error) => check(false, 'z-the-end', error.message)); console.log(`### only-look=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`); process.exit(failures.length === 0 ? 0 : 1); };
setTimeout(() => { check(false, 'the-18-min-cap'); void over(); }, 18 * 60_000).unref();

async function joined(name, cap, scope) {
    const g = running = await twoGenies({ out: OUT, say, grant: { cap, scope: [scope] }, host: { agents: [{ id: ATLAS, name: 'atlas' }] } });
    await g.host.start();
    await g.viewer.start();
    const page = theirs = await g.dial();
    await until(() => g.host.page.evaluate(() => Boolean(document.querySelector('[data-action="allow-pair"]'))), 60_000);
    await closeWhatsNew((e) => g.host.page.evaluate(e), { log: say });
    const allowed = await g.allow();
    const link = allowed ? await until(() => page.evaluate((id) => {
        const r = window.genieTestRemote, at = r?.state();
        if (!at?.connected) return null;
        return r.bridge.snapshot().then((s) => ((s.agents ?? []).some((a) => a.id === id) ? { isOwner: at.isOwner, workspaceId: at.workspaceId, readonly: at.readonly === true } : null), () => null);
    }, ATLAS), 60_000) : null;
    if (!check(link?.isOwner === false && link.readonly === (cap === 'readonly') && link.workspaceId === (scope === 'host:all' ? null : WORKSPACE), `${name}-joined`, JSON.stringify(link))) throw new Error(`not on the link this part is about (${name})`);
    // The same document from here to the end: a reload or a reconnect would lose this mark.
    await page.evaluate(() => { window.__sameWindow = true; return true; });
    return { g, page };
}

const HOME = `genie://workspace/${WORKSPACE}`;
/** What an agent's menu has, by its own handles: it writes too, and nobody sees it before it is opened (Tynn #1664). */
const MENU_WRITES = ['restart', 'share-workspace', 'stop-agent', 'restart-fresh', 'diagnose', 'delete-unmount', 'delete-delete'];
async function menuOf(page) {
    const MORE = '[data-surface="agent"] [data-action="agent-more"]';
    if (!(await has(page, MORE, 500)) || !(await click(page, MORE))) return null;
    await has(page, '[data-menu-item]', 5_000);
    const items = await page.evaluate(() => [...document.querySelectorAll('[data-menu-item]')].map((el) => el.getAttribute('data-menu-item')));
    await click(page, MORE);
    return items;
}
const PAGES = {
    whole: [['dashboard', 'genie://dashboard'], ['workspace', HOME], ['workspace-settings', `${HOME}?view=settings`], ['agent-settings', `genie://agent/${ATLAS}?tab=settings`], ['settings', 'genie://settings/general'], ['compliance', `${HOME}?view=compliance`], ['processes', 'genie://hosting?tab=processes'], ['services', 'genie://hosting?tab=services']],
    one: [['workspace', HOME], ['compliance', `${HOME}?view=compliance`], ['workspace-settings', `${HOME}?view=settings`], ['agent-settings', `genie://agent/${ATLAS}?tab=settings`]],
};

/** Each page: its picture, the controls that write and can be pressed, and what it says. */
async function pages(page, part, mode) {
    const seen = {};
    for (const [name, route] of PAGES[part]) {
        await go(page, route);
        await page.shot(join(OUT, `${part}-${mode}-${name}.png`));
        seen[name] = { live: await live(page), says: await reasons(page), menu: await menuOf(page), updates: await page.evaluate(() => document.querySelector('[data-update-status]')?.textContent ?? null) };
    }
    return seen;
}
const press = async (g, page, mode) => {
    await g.host.page.evaluate((words) => { for (const r of document.querySelectorAll('[data-connected-mode] [role="radio"]')) r.toggleAttribute('data-row-press', r.textContent.trim() === words); return true; }, mode === 'view' ? 'View' : 'Control');
    return await click(g.host.page, '[data-row-press]') && await until(() => page.evaluate((want) => (window.genieTestRemote.state()?.viewOnly === true) === want, mode === 'view'), 20_000) === true;
};
const box = '[data-chat-composer] [role="textbox"]';

async function both(part, scope) {
    const { g, page } = await joined(part, 'control', scope);
    const control = await pages(page, part, 'control');
    const able = Object.entries(control).filter(([, v]) => v.live.length > 0).map(([n]) => n);
    check(able.length === PAGES[part].length, `${part}-1-CONTROL-each-page-has-controls-that-write`, JSON.stringify(control));
    check(Object.values(control).every((v) => v.says.length === 0), `${part}-2-CONTROL-and-says-nothing-of-looking`);

    await go(page, HOME);
    const typed = await has(page, box) && await click(page, box);
    await page.send('Input.insertText', { text: DRAFT });
    check(typed && await until(() => page.evaluate((s) => document.querySelector(s)?.textContent, box).then((v) => v === DRAFT || null), 10_000) === true, `${part}-3-a-message-is-begun`);

    check(await press(g, page, 'view'), `${part}-4-put-on-View-at-the-host`);
    await g.host.page.shot(join(OUT, `${part}-the-host-on-view.png`));
    await page.evaluate(() => { window.genieTestRemote.clearRefusal?.(); return true; });
    const view = await pages(page, part, 'view');
    const left = Object.entries(view).filter(([, v]) => v.live.length > 0).map(([n, v]) => `${n}: ${v.live.join(', ')}`);
    check(left.length === 0, `${part}-5-View-has-none`, left.join(' | '));
    const wrote = (seen) => MENU_WRITES.filter((id) => seen['agent-settings'].menu?.includes(id));
    check(wrote(control).length > 0 && wrote(view).length === 0, `${part}-5b-nor-does-the-agents-menu`, JSON.stringify({ control: control['agent-settings'].menu, view: view['agent-settings'].menu }));
    const silent = Object.entries(view).filter(([, v]) => !v.says.some((t) => /you can look, not change anything/.test(t))).map(([n]) => n);
    check(silent.length === 0, `${part}-6-each-page-says-why`, silent.length ? `silent: ${silent.join(', ')}` : JSON.stringify(view.workspace.says));
    if (part === 'whole') check(view.settings.updates !== null && view.settings.updates === control.settings.updates, `${part}-6b-Settings-still-reads-its-values`, JSON.stringify([control.settings.updates, view.settings.updates]));
    const refused = await page.evaluate(() => window.genieTestRemote.state()?.lastRefusal ?? null);
    check(refused === null, `${part}-7-nothing-was-sent-that-the-host-refused`, refused ?? '');

    check(await press(g, page, 'control'), `${part}-8-back-to-Control-at-the-host`);
    check(await until(() => page.evaluate(() => window.genieTestRemote.state()?.driving === true || null), 20_000) === true, `${part}-8b-and-it-drives-again-by-itself`);
    await go(page, HOME);
    const kept = await until(() => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, box), 10_000);
    await page.shot(join(OUT, `${part}-control-again-workspace.png`));
    check(kept === DRAFT, `${part}-9-the-message-is-still-there`, kept);
    check((await live(page)).length > 0, `${part}-10-and-the-controls-are-back`);
    check(await page.evaluate(() => window.__sameWindow === true), `${part}-11-the-same-window-throughout`);
    page.close();
    await finish();
}

try {
    await both('whole', 'host:all');
    await both('one', `workspace:${WORKSPACE}`);
    {
        const { page } = await joined('reads', 'readonly', `workspace:${WORKSPACE}`);
        await go(page, HOME);
        await page.shot(join(OUT, 'reads-workspace.png'));
        const on = await live(page), says = await reasons(page);
        check(on.length === 0, 'reads-1-a-link-that-only-reads-has-none', on.join(', '));
        check(says.length > 0, 'reads-2-and-says-so', JSON.stringify(says));
        // Its Compliance tab, by hand (Tynn #1290): what applies there is read, and nothing is answered.
        const tab = await click(page, '[data-workspace-tab="compliance"]') && await has(page, `[data-workspace-body="compliance"] [data-compliance-ready="${WORKSPACE}"]`);
        const words = await page.evaluate(() => document.querySelector('[data-compliance-read-only]')?.textContent ?? null);
        await page.shot(join(OUT, 'reads-compliance.png'));
        check(tab && words?.includes('This link only reads.') && (await live(page)).length === 0, 'reads-3-its-compliance-tab-is-read-and-not-answered', JSON.stringify(words));
        page.close();
        await finish();
    }
} catch (error) {
    for (const [page, name] of [[running?.host.page, 'host'], [running?.viewer.page, 'viewer'], [theirs, 'window-of-the-host']]) { try { await page?.shot(join(OUT, `99-failed-${name}.png`)); } catch { /* no window */ } }
    check(false, 'the-row-threw', error?.stack ?? String(error));
}
await over();
