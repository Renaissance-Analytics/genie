#!/usr/bin/env node
/**
 * A WORKSPACE'S DEPLOYMENT TAB, IN THE REAL APP (Tynn #883), on a TEST MACHINE, never a desktop. No provider is asked anything: the
 * sign-in of the one account here has ended. What a provider answers is tested against stand-ins, and proven at the provider itself.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/deployment-tab-cdp.mjs [out-dir]
 *
 *   0 CONTROL: a part of the window that failed to draw is found, and so is the name of a provider that this Genie does not deploy to. After that
 *     neither may be there, at any picture.
 *   1 the tab: two services whose health is not known (grey, never green), the account that needs a new key, and the chat drawn beside it
 *   2 the rules: everything asks the person; destroying is set to Never
 *   3 after another tab, and in a window that is drawn anew, it is still Never: the host has it
 *   4 the ways in: Connect and Deploy
 * Each at 1440, 1000 and 480, dark and light. Nothing is wider than its place.
 *
 * Prints a PASS/FAIL line per check, then `### deployment-tab=PASS|FAIL`; exits non-zero on FAIL.
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, gone, hostPid, killHard, launch, makeHome, sleep, until } from './crash-cdp-lib.mjs';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; it runs only on CI or a test machine'); process.exit(2); }

const PORT = Number(process.env.DEPLOYMENT_TAB_CDP_PORT ?? 9605);
const INSPECT = Number(process.env.DEPLOYMENT_TAB_CDP_INSPECT ?? 9606);
const OUT = resolve(process.argv[2] ?? join('ci-out', 'deployment-tab'));
mkdirSync(OUT, { recursive: true });
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### deployment-tab ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 400)}`}`); if (!ok) failures.push(name); return ok; };

const h = makeHome('storefront');
/** The one workspace {@link makeHome} registers. */
const WORKSPACE = 'crash';
/** An account whose key ended, and two services of it. Nothing of it is a key. */
const SHOP = 'https://git.example.test/team/storefront.git';
const seed = {
    'accounts.json': { accounts: [{ id: 'row-account', provider: 'laravel-cloud', label: 'Northwind Trading', identity: { id: 'team-row', name: 'Northwind Trading' }, how: 'key', signIn: 'row-sign-in', capabilities: ['read', 'deploy', 'provision', 'costs', 'destroy'].map((capability) => ({ capability, access: capability === 'costs' ? 'denied' : 'allowed', needs: [] })), tooWide: null, tooWideKnown: true, workspaces: [WORKSPACE], expiresAt: null, status: 'sign-in-again', other: null }] },
    'targets.json': { targets: [['row-shop', 'storefront', 'production', null], ['row-orders', 'partner-onboarding-and-contracts-worker', 'staging', 'services/worker']].map(([id, name, environment, folder]) => ({ id, accountId: 'row-account', provider: 'laravel-cloud', workspaceId: WORKSPACE, name, environment, repo: { url: SHOP, branch: 'main', folder }, service: { id: `srv-${id}`, kind: 'app', name }, deployedBefore: true, adopted: false, managed: true })) },
};
let app = null;
setTimeout(() => { check(false, 'the-7-min-cap'); void finish(); }, 7 * 60_000).unref();

async function finish() {
    for (const [from, to] of [[h.hostLog, 'genie-host.log'], [join(h.root, 'electron-deployment.log'), 'electron.log']]) { try { if (existsSync(from)) copyFileSync(from, join(OUT, to)); } catch { /* held */ } }
    const pids = [app?.child?.pid, hostPid(h)].filter((pid) => Number.isInteger(pid));
    for (const pid of pids) { killHard(pid); if (!(await gone(pid, 10_000))) check(false, 'z-everything-started-is-ended', pid); }
    try { rmSync(h.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* the VM is deleted anyway */ }
    console.log(`### deployment-tab=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}

try {
    mkdirSync(join(h.genie, 'deploy'), { recursive: true });
    for (const [name, what] of Object.entries(seed)) writeFileSync(join(h.genie, 'deploy', name), JSON.stringify(what));
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'deployment' });
    const { cdp } = await attach({ port: PORT, inspect: INSPECT, label: 'deployment' });
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    const size = (width) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await size(1440);
    const page = async (fn, ...args) => {
        const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400));
        return f.result.result.value;
    };
    const there = (selector) => page((s) => document.querySelector(s) !== null, selector);
    const text = (selector) => page((s) => document.querySelector(s)?.textContent ?? null, selector);
    /** Each part of the window that says it failed to draw, with why (ErrorBoundary.tsx). */
    const failed = () => page((s) => [...document.querySelectorAll(s)].map((e) => `${e.getAttribute('data-surface-failed')}: ${e.querySelector('[data-surface-error]')?.textContent ?? ''}`), '[data-surface-failed]');
    async function drawn(name) { const parts = await failed(); if (parts.length > 0) check(false, `${name}-every-part-of-the-window-is-drawn`, parts.join('; ')); }
    /** What this Genie does not deploy to, wherever the tab says it: in its words, or in what it gives to a screen reader. */
    const named = (names) => page((names) => {
        const e = document.querySelector('[data-deploy-tab]');
        if (!e) return ['the tab is not there'];
        const all = [e.innerText, ...[...e.querySelectorAll('*')].flatMap((x) => ['aria-label', 'title', 'alt', 'placeholder', 'value', 'data-provider'].map((a) => x.getAttribute(a) ?? ''))].join(' | ');
        return names.filter((n) => new RegExp(`(^|[^A-Za-z])${n}([^A-Za-z]|$)`).test(all));
    }, names);
    const others = () => named(['DigitalOcean', 'digitalocean', 'Vercel', 'vercel', 'Azure', 'azure', 'AWS', 'aws', 'Render', 'Linode', 'linode']);
    async function shot(name) {
        await sleep(500);
        await drawn(name);
        const other = await others();
        if (other.length > 0) check(false, `${name}-names-no-other-provider`, other.join(', '));
        const s = await cdp.send('Page.captureScreenshot', { format: 'png' });
        if (!s.result?.data) { check(false, `shot-${name}`); return; }
        writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.result.data, 'base64'));
        console.log(`shot ${name}.png`);
    }
    /** The page at each width, dark and light. */
    async function look(name) {
        for (const width of [1440, 1000, 480]) {
            await size(width); await sleep(400);
            const wide = await page(() => { const e = document.querySelector('[data-kept-tab^="deployment:"]'); return e ? [e.scrollWidth, e.clientWidth] : null; });
            check(wide !== null && wide[0] <= wide[1], `${name}-${width}-nothing-is-wider-than-its-place`, JSON.stringify(wide));
            for (const theme of ['light', 'dark']) {
                await page((to) => { document.documentElement.classList.toggle('dark', to === 'dark'); document.documentElement.setAttribute('data-theme', to); }, theme);
                await shot(`${name}-${width}-${theme}`);
            }
        }
        await size(1440); await sleep(400);
    }
    /** A real click, where the thing is: a covered or missing button is found here, not by a person. */
    async function press(selector, words = null) {
        const at = await until(() => page((s, w) => {
            const e = [...document.querySelectorAll(s)].find((one) => w === null || one.textContent.trim() === w);
            if (!e || e.disabled) return null;
            e.scrollIntoView({ block: 'nearest' });
            const r = e.getBoundingClientRect(), [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
            return e.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
        }, selector, words), 20_000, 200);
        if (!at) throw new Error(`${selector} ${words ?? ''} cannot be clicked. The window says: ${(await text('body'))?.slice(0, 300)}`);
        for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
    }
    const holds = (rule) => page((r) => { const e = document.querySelector(`[data-deploy-rules] [data-rule="${r}"]`); return e && !e.hasAttribute('data-saving') ? e.getAttribute('data-holds') : null; }, rule);
    const open = async () => { await press(`[data-nav="genie://workspace/${WORKSPACE}"]`); await press('[data-workspace-tab="deployment"]'); return until(() => there('[data-deploy-tab] [data-deploy-places]'), 20_000, 200); };

    // 0. THE GAUGE CAN SEE ONE.
    await page(() => { const e = document.createElement('div'); e.id = 'row-control'; e.setAttribute('data-surface-failed', 'Control'); document.body.append(e); });
    const seen = await failed();
    await page(() => { document.getElementById('row-control').remove(); });
    check(seen.length === 1 && (await failed()).length === 0, '0-CONTROL-a-part-that-failed-to-draw-is-found', seen.join('; '));

    // 1. THE TAB, and the chat beside it.
    await page((id, path) => window.genieTest.features.act({ kind: 'workspace.trust', workspaceId: id, workspacePath: path }).then(() => true), WORKSPACE, h.ws);
    check(Boolean(await open()), '1a-the-tab-opens', (await text('body'))?.slice(0, 300));
    const lights = await until(() => page(() => { const all = [...document.querySelectorAll('[data-deploy-place]')].map((e) => `${e.getAttribute('data-deploy-place')} ${e.getAttribute('data-light')}`); return all.length === 2 ? all.sort().join(', ') : null; }), 15_000, 200);
    check(lights === 'row-orders grey, row-shop grey', '1a-two-services-and-their-health-is-not-known', lights ?? await text('[data-deploy-tab]'));
    check(await there('[data-deploy-needs-you="row-account"] [data-action="sign-in-again"]'), '1a-the-account-needs-a-new-key', await text('[data-deploy-tab]'));
    check(Boolean(await until(() => there('[data-chat-place]'), 10_000, 200)), '1b-the-chat-is-drawn-beside-it', (await failed()).join('; '));
    // THE GAUGE CAN SEE ONE OF THESE TOO.
    await page(() => { const e = document.createElement('i'); e.id = 'row-other'; e.textContent = 'Vercel'; e.setAttribute('title', 'DigitalOcean'); document.querySelector('[data-deploy-tab]').append(e); });
    const found = await others();
    await page(() => { document.getElementById('row-other').remove(); });
    check(found.join() === 'DigitalOcean,Vercel' && (await others()).length === 0, '1c-CONTROL-the-name-of-another-provider-is-found', found.join());
    await look('1-list');

    // 2. THE RULES.
    await press('[data-deploy-tab] [data-action="rules"]');
    check(await until(() => holds('destroy'), 10_000, 100) === 'ask', '2a-destroying-asks-the-person-at-first', await holds('destroy'));
    await look('2-rules');
    await press('[data-deploy-rules] [data-rule="destroy"] [role="radio"]', 'Never');
    check(Boolean(await until(async () => (await holds('destroy')) === 'never', 10_000, 100)), '2b-destroying-is-never', await text('[data-rule="destroy"]'));

    // 3. KEPT BY THE HOST.
    await press('[data-workspace-tab="files"]');
    check(Boolean(await until(async () => !(await there('[data-deploy-tab]')), 10_000, 100)), '3a-another-tab');
    await cdp.send('Page.reload');
    await sleep(1500);
    await until(async () => { try { return await there(`[data-nav="genie://workspace/${WORKSPACE}"]`); } catch { return false; } }, 60_000, 300);
    await open();
    await press('[data-deploy-tab] [data-action="rules"]');
    check(await until(() => holds('destroy'), 10_000, 100) === 'never', '3b-still-never-in-a-window-drawn-anew', await holds('destroy'));
    await shot('3-rules-again');
    await press('[data-deploy-tab] [data-action="close"]');

    // 4. THE WAYS IN.
    for (const [action, name] of [['connect', '4-connect'], ['add', '5-deploy']]) {
        await press(`[data-deploy-tab] [data-action="${action}"]`);
        check(Boolean(await until(async () => !(await there('[data-deploy-tab] [data-deploy-places]')), 10_000, 100)), `${name}-opens`, await text('[data-deploy-tab]'));
        if (action === 'connect') {
            check((await named(['Laravel Cloud'])).length === 1, `${name}-CONTROL-the-same-look-finds-laravel-cloud`, await text('[data-deploy-tab]'));
            const offered = await page(() => [...document.querySelectorAll('[data-deploy-tab] [data-provider]')].map((e) => e.getAttribute('data-provider')));
            check(JSON.stringify(offered) === JSON.stringify(['laravel-cloud']), `${name}-offers-laravel-cloud-and-no-other`, JSON.stringify(offered));
        }
        await look(name);
        await press('[data-deploy-tab] [data-action="close"]');
        await until(() => there('[data-deploy-tab] [data-deploy-places]'), 10_000, 100);
    }
} catch (error) {
    check(false, 'the-check-threw', error instanceof Error ? error.stack ?? error.message : String(error));
}
await finish();
