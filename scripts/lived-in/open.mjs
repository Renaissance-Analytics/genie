/**
 * GENIE OPEN ON THE LIVED-IN WORKSPACE (scripts/lived-in/world.mjs), with the hands to use it: for every script that looks at it (Tynn
 * #1665, #1664). A test machine only. `check(ok, name, detail)` writes a line; `finish()` ends Genie, says how it went and leaves.
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { callFunction } from '../cdp-call.mjs';
import { closeWhatsNew } from '../cdp-whats-new.mjs';
import { attach, gone, hostPid, killHard, launch, makeHome, sleep, until, whyOf } from '../crash-cdp-lib.mjs';
import { screenFor, sizer } from '../real-window.mjs';
import { AGENTS, asksFor, seedLivedIn, SHOP, TABS } from './world.mjs';

export { sleep, until };

/** `atEnd`: what is written down before Genie is ended. */
export function livedIn({ name, port, inspect, out, minutes, atEnd = () => {} }) {
    if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; it runs only on CI or a test machine'); process.exit(2); }
    mkdirSync(out, { recursive: true });
    const failures = [];
    const check = (ok, what, detail = '') => { console.log(`### ${name} ${what}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 700)}`}`); if (!ok) failures.push(what); return ok; };
    const h = makeHome('lived-in');
    let app = null, sized = null, ending = false;
    setTimeout(() => { check(false, `the-${minutes}-min-cap`); void finish(); }, minutes * 60_000).unref();
    async function finish() {
        if (ending) return;
        ending = true;
        const widths = sized?.said();
        if (widths) check(widths.ok, 'real-widths', widths.words);
        atEnd();
        for (const [from, to] of [[h.hostLog, 'genie-host.log'], [join(h.root, `electron-${name}.log`), 'electron.log']]) { try { if (existsSync(from)) copyFileSync(from, join(out, to)); } catch { /* held */ } }
        const pids = [app?.child?.pid, hostPid(h)].filter((pid) => Number.isInteger(pid));
        for (const pid of pids) { killHard(pid); if (!(await gone(pid, 10_000))) check(false, 'z-everything-started-is-ended', pid); }
        try { rmSync(h.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* the VM is deleted anyway */ }
        console.log(`### ${name}=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
        process.exit(failures.length === 0 ? 0 : 1);
    }
    return { check, finish, open };

    /** `busy` false: nobody works yet, and nobody waits for a yes. */
    async function open({ busy = true } = {}) {
        const folders = seedLivedIn(h);
        // Before Genie starts: a window that is up while the screen changes keeps to the small one for a while.
        const screen = screenFor(1920, 1080);
        app = launch(h, { port, inspect, label: name });
        const { cdp, inspector } = await attach({ port, inspect, label: name });
        const callsIn = (at) => async (fn, ...args) => {
            const f = await callFunction((method, params) => at.send(method, params), fn, args);
            if (f.error || f.result.exceptionDetails) throw new Error(JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400));
            return f.result.result.value;
        };
        const page = callsIn(cdp);
        await closeWhatsNew((expression) => cdp.evaluate(expression));

        const has = (selector) => page((s) => document.querySelector(s) !== null, selector);
        const mouse = async (type, at) => { await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }); };
        /** A real click in the middle of it, once nothing covers it there. */
        async function press(selector) {
            const at = await until(() => page((s) => {
                const el = [...document.querySelectorAll(s)].at(-1);
                if (!el || el.disabled) return null;
                el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y);
                return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
            }, selector), 15_000, 150);
            if (!at) throw new Error(`${selector} cannot be clicked`);
            for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await mouse(type, at);
        }
        async function there(selector, ms = 30_000) { if (!(await until(() => has(selector), ms, 150))) throw new Error(`${selector} did not come`); }
        const escape = async () => { for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); };
        const kit = { press, has, until: there, escape, folders };
        /** What the page says stands still: its numbers may run. */
        async function still() {
            let was = null;
            await until(async () => { const now = await page(() => (document.querySelector('main') ?? document.body).innerText.replace(/[0-9]+/g, '#').length); const same = now === was; was = now; return same; }, 6_000, 350);
        }
        sized = sizer({ page: { send: (method, params) => cdp.send(method, params), evaluate: page }, main: { evaluate: callsIn(inspector) }, screen });
        const size = async ([width, height]) => { await sized(width, height); await sleep(450); };
        async function look(to) {
            await page((theme) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value: theme }).then(() => true), to);
            if (!(await until(() => page((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000, 100))) throw new Error(`the ${to} look did not come`);
            await sleep(400); // Colours pass over; a picture is of the look, not of the way there.
        }
        const goTo = async (route) => { await page((to) => { window.location.hash = to; return true; }, `#${route}`); };

        // ── THE WORKSPACE, AS LIVED IN AS IT SAYS ──
        await size([1440, 900]);
        if (!(await until(() => page(() => window.genieTest.snapshot().then((s) => s?.agents?.length > 10)), 60_000, 300))) throw new Error('the agents were not read');
        const kept = await page((id, tabs) => window.genieTest.workspaces.setSetting(id, 'workspace_tabs', tabs).then((r) => r?.ok === true), SHOP, JSON.stringify(TABS));
        check(kept, 'the-workspace-has-tabs-of-its-own');
        await page(() => window.genieTest.features.act({ kind: 'settings.set', key: 'do_not_disturb', value: true }).then(() => true));
        const detail = (id) => page((a) => window.genieTest.agentDetail(a).then((d) => ({ running: d?.session?.running === true, turn: d?.session?.turnState ?? null, approval: Boolean(d?.session?.pendingApproval), rows: d?.rows?.length ?? 0 })), id);
        async function ask(agent, words) {
            await page((id) => { window.genieTest.agents.restart(id, 'graceful'); return true; }, agent.id);
            if (!(await until(async () => (await detail(agent.id)).running, 60_000, 500))) throw new Error(`${agent.name} did not start: ${await whyOf(cdp, agent.id)}`);
            await page((id, text) => { void (window.genieTest ?? window.genie).prompt(id, text); return true; }, agent.id, words);
        }
        if (busy) {
            asksFor('node scripts/import-supplier-prices.mjs --supplier riverside --write');
            await ask(AGENTS.waits, 'Bring the supplier prices in.');
            check(await until(async () => (await detail(AGENTS.waits.id)).approval, 60_000, 500), 'an-agent-waits-for-a-yes', JSON.stringify(await detail(AGENTS.waits.id)));
            await ask(AGENTS.busy, 'Show the summary before the address is asked for, and move the total into one place.');
            check(await until(async () => { const d = await detail(AGENTS.busy.id); return d.turn === 'working' && d.rows > 60; }, 90_000, 500), 'an-agent-is-in-the-middle-of-its-work', JSON.stringify(await detail(AGENTS.busy.id)));
        }
        await goTo(`genie://workspace/${SHOP}`);
        const tabs = await until(() => page(() => { const n = document.querySelectorAll('[data-top-bar] [data-workspace-tab]').length; return n >= 14 ? n : null; }), 30_000, 300);
        check(tabs !== null, 'its-bar-has-the-tabs-of-ten-agents-and-its-own', tabs);

        const picture = async (file) => {
            const s = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
            if (s.error || !s.result?.data) throw new Error(`no picture: ${JSON.stringify(s.error)}`);
            writeFileSync(join(out, file), Buffer.from(s.result.data, 'base64'));
        };
        return { cdp, page, has, mouse, press, there, escape, kit, still, size, look, goTo, detail, ask, picture, home: h };
    }
}
