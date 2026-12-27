import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addressOf, type AddressContext } from '../src/core/address.js';
import { takeOverRouteOf } from '../src/core/take-over-route.js';
import { terminalsWindowRoute } from '../src/core/workspace-window.js';
import { FilesWindows } from '../src/main/files-windows.js';
import { SeparateWindows } from '../src/main/separate-windows.js';

/**
 * A WINDOW THAT IS OPEN IS BROUGHT UP, NEVER OPENED AGAIN (Tynn #1312). Main looked for an open window by the end of its address,
 * and the window rewrites its address to the machine's form. Measured in the real app: the files and the terminals of a
 * workspace opened twice, and "bring back" closed neither files window.
 */
const PAGE = 'file:///opt/genie/dist/renderer/index.html';
const ctx: AddressContext = { workstation: 'studio', workspaces: [{ id: 'ws_1', name: 'Orbit', path: '/orbit' }, { id: 'ws_2', name: 'Harbour', path: '/harbour' }], agents: [] };
const FILES = FilesWindows.route('ws_1'), TERMINALS = terminalsWindowRoute('ws_1'), FLOW = 'genie://flow/flow_a', NEW_FLOW = 'genie://flow/new?workspace=ws_1';

class FakeWindow {
    url = '';
    gone = false;
    readonly #closed: Array<() => void> = [];
    readonly webContents = { getURL: () => this.url };
    isDestroyed() { return this.gone; }
    on(_event: 'closed', listener: () => void) { this.#closed.push(listener); return this; }
    close() { this.gone = true; for (const f of this.#closed) f(); }
    /** The page has loaded and says where it is. */
    at(route: string) { this.url = `${PAGE}#${route}`; return this; }
}
/** Main's openers: a window that is there is used, else one is made. */
function openers() {
    const windows = new SeparateWindows<FakeWindow>();
    const ask = (route: string): FakeWindow => {
        const there = windows.find(route);
        if (there) return there;
        const made = new FakeWindow();
        windows.opened(route, made);
        return made;
    };
    return { windows, ask };
}

describe('asking for a window that is open', () => {
    for (const [kind, route] of [['files', FILES], ['terminals', TERMINALS], ['a flow', FLOW], ['a new flow', NEW_FLOW], ['a Take Over', takeOverRouteOf('term_7')]] as const) {
        it(`${kind}: the same window, once its address is the machine's`, () => {
            const { ask } = openers();
            const first = ask(route).at(addressOf(route, ctx));
            expect(ask(route)).toBe(first);
        });

        it(`${kind}: the same window, before its page has loaded`, () => {
            const { ask } = openers();
            expect(ask(route)).toBe(ask(route));
        });

        it(`${kind}: closed, it is opened again`, () => {
            const { ask } = openers();
            const first = ask(route).at(addressOf(route, ctx));
            first.close();
            expect(ask(route)).not.toBe(first);
        });
    }

    it('its workspace got another name since: still the same window', () => {
        const { ask } = openers();
        const first = ask(FILES).at('genie://studio/orbit/files');
        first.at('genie://studio/orbit-two/files');
        expect(ask(FILES)).toBe(first);
    });

    it('CONTROL: another workspace, another page of it, another flow and another terminal have their own', () => {
        const { ask } = openers();
        const routes = [FILES, FilesWindows.route('ws_2'), TERMINALS, terminalsWindowRoute('ws_2'), FLOW, 'genie://flow/flow_ab', NEW_FLOW, 'genie://flow/new?workspace=ws_2', takeOverRouteOf('term_7'), takeOverRouteOf('term_70')];
        const all = routes.map((r) => ask(r).at(addressOf(r, ctx)));
        expect(new Set(all).size).toBe(routes.length);
        for (const [i, r] of routes.entries()) expect(ask(r), r).toBe(all[i]);
    });

    it('a new flow that was saved is that flow, and a new one is asked for again', () => {
        const { ask } = openers();
        const first = ask(NEW_FLOW).at(FLOW);
        expect(ask(FLOW)).toBe(first);
        expect(ask(`${FLOW}?run=2`)).toBe(first);
        expect(ask(NEW_FLOW)).not.toBe(first);
    });

    it('a Take Over says why its agent has no Tynn: that is no part of which window it is', () => {
        const { ask } = openers();
        const first = ask(takeOverRouteOf('term_7', 'offline')).at('genie://studio/takeover/term_7?tynn=offline');
        expect(ask(takeOverRouteOf('term_7'))).toBe(first);
    });
});

describe('closing by route', () => {
    it('Bring back closes the open files window, whatever its address is by then, and the panel is back', () => {
        const { windows, ask } = openers();
        const made: FakeWindow[] = [];
        const files: FilesWindows = new FilesWindows({
            openWindow: (route) => { const w = ask(route).at(addressOf(route, ctx)); w.on('closed', () => files.windowClosed('ws_1')); made.push(w); },
            closeWindow: (route) => windows.close(route),
        });
        files.popOut('ws_1');
        expect(files.list()).toEqual(['ws_1']);
        const other = ask(FilesWindows.route('ws_2')).at(addressOf(FilesWindows.route('ws_2'), ctx));
        files.bringBack('ws_1');
        expect(made.map((w) => w.gone)).toEqual([true]);
        expect(files.list()).toEqual([]);
        expect(other.gone).toBe(false);
    });
});

describe('main', () => {
    const main = readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8');
    const body = (name: string) => { const at = main.indexOf(`function ${name}(`); return main.slice(at, main.indexOf('\n}\n', at)); };

    it('looks for every separate window in the one place, and says there which it opened', () => {
        for (const name of ['openTakeOverWindow', 'openRouteWindow', 'openFlowEditorWindow']) {
            expect(body(name), name).toContain('separateWindows.find(route)');
            expect(body(name), name).toContain('separateWindows.opened(route, win)');
        }
        expect(main).toContain('closeWindow: (route) => separateWindows.close(route)');
        expect(main).not.toMatch(/getURL\(\)\.endsWith\(/);
    });

    it('another machine’s Take Over window is never the one a terminal of this machine is looked for in', () => {
        for (const name of ['openRemoteTakeOverWindow', 'takeOverWindow']) expect(body(name), name).not.toContain('separateWindows');
    });

    it('a terminals window that went to another page is brought up on its terminals', () => {
        expect(body('openTerminalsWindow')).toContain("there.webContents.send('genie:show-page', route)");
    });
});
