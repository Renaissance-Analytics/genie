import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addressOf, type AddressContext } from '../src/core/address.js';
import { parseRoute } from '../src/core/route.js';
import * as takeOverRoute from '../src/core/take-over-route.js';

/*
 * A TAKE OVER WINDOW FOR ANOTHER MACHINE KNOWS IT IS ONE, WHATEVER FORM ITS HASH IS IN (Tynn #529 part A; the Azure pair
 * run, 2026-11-08). On a real Pilot the Take Over window opened and showed the drone's Dashboard, "nobody is driving",
 * never attached: the window's hash is written machine-qualified (`#genie://<pilot>/takeover/<id>`, core/address.ts),
 * and App.tsx told a Take Over window by `hash.startsWith('#genie://takeover/')` — so it connected as a plain remote window,
 * without its ticket. One module now makes the opener's route and reads it back, in both forms.
 */
const { takeOverRouteOf, takeOverTerminalOf, sameTakeOverWindow } = takeOverRoute as unknown as {
    takeOverRouteOf(terminalId: string, noTynn?: 'offline'): string;
    takeOverTerminalOf(hash: string): string | null;
    sameTakeOverWindow(url: string, route: string): boolean;
};

const ctx: AddressContext = { workstation: 'pilot', workspaces: [{ id: 'ws_1', name: 'tynn.ai', path: '/w/tynn' }], agents: [] };

describe('one parser for the Take Over window\'s hash', () => {
    it('the opener\'s own route round-trips, as main writes it and in the machine-qualified form the window rewrites it to', () => {
        for (const id of ['term_7', 'pty-4f2a', 'a b/c']) {
            const route = takeOverRouteOf(id);
            // The route is the app's own: it parses as a Take Over window on that terminal.
            expect(parseRoute(route)).toMatchObject({ surface: 'takeover' });
            expect(takeOverTerminalOf(`#${route}`)).toBe(id);
            // The address the window shows (and its hash, once rewritten): still a Take Over window, the same terminal.
            const shown = addressOf(route, ctx);
            expect(shown).toMatch(/^genie:\/\/pilot\/takeover\//);
            expect(takeOverTerminalOf(`#${shown}`)).toBe(id);
            // With a query (a provider's login window) too.
            expect(takeOverTerminalOf(`#${shown}?login=claude`)).toBe(id);
        }
    });

    /*
     * ONE WINDOW FOR ONE TAKE OVER (Tynn #1230; the real-app check on Linux, 2026-12-24): a second click while the window was
     * open opened a second window on the same terminal. Main looked for the open one by the end of its address, which the
     * window had rewritten to the machine's form.
     */
    it('an open window is found by its terminal, in the form main opened it on and in the one it shows', () => {
        const page = 'file:///opt/genie/dist/renderer/index.html';
        for (const route of [takeOverRouteOf('term_7'), takeOverRouteOf('term_7', 'offline')]) {
            const shown = addressOf(route, ctx);
            expect(shown).toMatch(/^genie:\/\/pilot\/takeover\/term_7/);
            for (const url of [`${page}#${route}`, `${page}#${shown}`]) {
                expect(sameTakeOverWindow(url, route), url).toBe(true);
                // Why the agent has no Tynn is said by the window, and is no part of which window it is.
                expect(sameTakeOverWindow(url, takeOverRouteOf('term_7')), url).toBe(true);
                expect(sameTakeOverWindow(url, takeOverRouteOf('term_8')), url).toBe(false);
            }
        }
        for (const other of ['', page, `${page}#genie://pilot/dashboard`, `${page}#genie://dashboard`]) {
            expect(sameTakeOverWindow(other, takeOverRouteOf('term_7')), other).toBe(false);
            expect(sameTakeOverWindow(other, 'genie://dashboard'), other).toBe(false);
        }
    });

    it('main finds the open window that way', () => {
        const main = readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8');
        const opener = main.slice(main.indexOf('function openTakeOverWindow('), main.indexOf('function takeOverWindow('));
        expect(opener).toContain('sameTakeOverWindow(w.webContents.getURL(), route)');
        expect(opener).not.toContain('endsWith(');
    });

    it('CONTROL: other windows are not Take Over windows — the Dashboard, a workspace, an agent named like the page', () => {
        for (const hash of ['', '#', '#genie://dashboard', '#genie://pilot/dashboard', '#genie://pilot/tynn-ai', '#genie://pilot/tynn-ai/takeover', '#genie://pilot/takeover', '#genie://takeover/', '#genie://a/b/takeover/x']) {
            expect(takeOverTerminalOf(hash), hash).toBeNull();
        }
    });

    it('the opener (main) and the detector (App) both use it; the old prefix test is gone', () => {
        const strip = (t: string) => t.split(/\r?\n/).map((l) => l.replace(/(^|[^:])\/\/.*$/, '$1')).join('\n');
        const main = strip(readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8'));
        const app = strip(readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8'));
        // A sign-in's companion opens on its login route when that is the same terminal's (Tynn #896).
        expect(main).toMatch(/const route = loginRoute \?\? takeOverRouteOf\(terminalId\);/);
        expect(app).toMatch(/takeOverTerminalOf\(window\.location\.hash\) !== null/);
        expect(app).not.toContain("startsWith('#genie://takeover/')");
    });
});
