#!/usr/bin/env node
/**
 * EVERY PAGE OF GENIE AS SOMEBODY SEES IT WHO WORKS WITH IT (Tynn #1665): the lived-in workspace of scripts/lived-in/world.mjs, in the
 * real app, at 480, 760, 1000 and 1440 wide, dark and light. A test machine only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/lived-in-pages-cdp.mjs [out-dir] [ids, by comma: those alone]
 *
 * What is shown is one list, scripts/lived-in/pages.mjs. The pictures are for a person to look at; what is checked here is that there
 * is something to look at: the workspace is as lived in as it says, every page came up without an error in it, and every picture was
 * taken. Pictures: <out-dir>/<page>-<width>-<look>.jpg, and index.json says of each what it shows.
 */
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { livedIn, sleep } from './lived-in/open.mjs';
import { LOOKS, PAGES, WIDTHS } from './lived-in/pages.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/lived-in-pages'), ONLY = process.argv[3]?.split(',') ?? null, index = [];
const { check, finish, open } = livedIn({ name: 'lived-in-pages', port: 9611, inspect: 9612, out: OUT, minutes: 25, atEnd: () => writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 1)) });

try {
    const { page, mouse, there, escape, kit, still, size, look, goTo, picture } = await open();

    /** The Dashboard's table fits the window it has (Tynn #1842): in a narrow one it is the long name that gives way. */
    const boardFits = (width) => page((wide) => {
        const table = document.querySelector('[data-dashboard-table]'), wrong = [];
        if (table === null) return wrong;
        for (let el = table; el && el !== document.documentElement; el = el.parentElement) if (/auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1) wrong.push(`the board scrolls sideways by ${el.scrollWidth - el.clientWidth} px`);
        for (const row of table.querySelectorAll('[role="row"][data-agent]')) {
            const name = row.querySelector('[data-agent-name]'), short = name.scrollWidth > name.clientWidth + 1, says = name.textContent;
            if (short && (wide > 1000 || name.title !== says || name.clientWidth < 60)) wrong.push(`the name ${says} is cut to ${name.clientWidth} px`);
            const stop = row.querySelector('[data-stop-agent]'), b = stop?.getBoundingClientRect(), edge = table.closest('[data-surface]').getBoundingClientRect().right;
            if (b && b.right > edge + 1) wrong.push(`Stop of ${says} is ${Math.round(b.right - edge)} px outside`);
        }
        return wrong;
    }, width);
    // ── THE PAGES ──
    const pages = PAGES.filter((p) => (p.only === undefined || p.only === process.platform) && (ONLY === null || ONLY.includes(p.id)));
    console.log(`PAGES ${pages.length} of ${PAGES.length} on ${process.platform}, ${pages.length * WIDTHS.length * LOOKS.length} pictures`);
    for (const p of pages) {
        const began = Date.now(), wrong = [];
        let taken = 0;
        try {
            await size([1440, 900]);
            await goTo(p.route);
            await there(p.ready);
            await still();
            if (p.once) { await p.once(kit); await still(); }
            // Without what an open chat adds to the address.
            const stands = () => page(() => window.location.hash.split('?')[0]), here = await stands();
            for (const to of LOOKS) {
                await look(to);
                for (const wide of WIDTHS) {
                    await size(wide);
                    await mouse('mouseMoved', { x: 2, y: 2 });
                    // Escape leaves an agent's page: the next size is of the page again, not of where it led.
                    if ((await stands()) !== here) { await goTo(p.route); await there(p.ready); await still(); }
                    if (p.open) { await p.open(kit); await sleep(400); }
                    if (p.see) await page((s) => { [...document.querySelectorAll(s)].at(-1)?.scrollIntoView({ block: 'nearest' }); return true; }, p.see);
                    const state = await page((see, ready) => ({
                        ready: document.querySelector(ready) !== null,
                        broken: [...document.querySelectorAll('[data-surface-failed]')].map((el) => el.textContent.slice(0, 200)), words: document.body.innerText.trim().length,
                        seen: see === null || [...document.querySelectorAll(see)].some((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.top < innerHeight && b.bottom > 0; }),
                    }), p.see ?? null, p.ready);
                    if (!state.ready || (await stands()) !== here) wrong.push(`${wide[0]} ${to}: another page is on the screen`);
                    if (state.broken.length > 0) wrong.push(`${wide[0]} ${to}: an error in the page: ${state.broken.join(' | ')}`);
                    if (state.words < 20) wrong.push(`${wide[0]} ${to}: hardly a word on it`);
                    if (!state.seen) wrong.push(`${wide[0]} ${to}: ${p.see} is not in view`);
                    if (p.id.startsWith('dashboard')) wrong.push(...(await boardFits(wide[0])).map((what) => `${wide[0]} ${to}: ${what}`));
                    const file = `${p.id}-${wide[0]}-${to}.jpg`;
                    await picture(file);
                    index.push({ page: p.id, route: p.route, width: wide[0], look: to, file });
                    taken += 1;
                    if (p.open) { await (p.close ? p.close(kit) : escape()); await sleep(250); }
                }
            }
        } catch (error) { wrong.push(error instanceof Error ? error.message : String(error)); }
        check(wrong.length === 0 && taken === WIDTHS.length * LOOKS.length, p.id, `${taken} pictures, ${Math.round((Date.now() - began) / 1000)} s${wrong.length ? `: ${wrong.join('; ')}` : ''}`);
    }
} catch (error) {
    check(false, 'the-walk-threw', error instanceof Error ? error.stack ?? error.message : String(error));
}
await finish();
