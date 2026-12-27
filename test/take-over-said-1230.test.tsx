// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { addressOf, routeOfAddress } from '../src/core/address.js';
import { heldForSeveral } from '../src/core/start-refused.js';
import { formatRoute, parseRoute } from '../src/core/route.js';
import { takeOverRouteOf } from '../src/core/take-over-route.js';
import { NO_TYNN_REASONS, noTynnWords } from '../src/core/take-over-tynn.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type AgentDetail, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { TakeOverWindow } from '../src/renderer/components/TakeOverWindow.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * WHAT THE PERSON SEES OF A TAKE OVER (Tynn #1230). It may wait for Tynn: the press shows at once, and a second one is not dead.
 * It may not open: why stays until it is read, with one button. It may open without the agent's Tynn: its window says so. And a
 * strip over any page never says "this agent": it names the one that waits, or how many do.
 */
registerAppIcons();
const AGENT = 'agent_atlas';
const row = (id: string, name: string, over: object = {}): AgentRow => ({ id, name, provider: 'claude', workspaceId: 'ws_1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, ...over }) as unknown as AgentRow;
const detail = { agent: { id: AGENT, name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: null, rows: [], turns: 0, cost: null, refusal: null } as unknown as AgentDetail;
const quiet = <T extends object>(over: object = {}): T => new Proxy(over, {
    get: (had, name) => name in had ? (had as Record<PropertyKey, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;

type Answer = { ok: true; terminalId: string } | { ok: false; reason: string };
let asked: Array<{ agentId: string; answer: (with_: Answer) => Promise<void> }>;
const HELD = 'Genie’s own tools do not answer. Genie keeps trying; this agent starts by itself once it works.';
function bridgeWith(agents: AgentRow[]): GenieBridge {
    return {
        snapshot: async (): Promise<GenieSnapshot> => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }] as never, agents, deckItems: [] }), subscribe: () => () => {},
        agentDetail: async () => detail, subscribeAgent: () => () => {}, workspaces: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, features: NO_FEATURES,
        agents: quiet({ restart: async () => ({ ok: false, reason: HELD, held: true }) }),
        takeOver: (agentId: string) => new Promise<Answer>((ok) => { asked.push({ agentId, answer: (with_) => act(async () => { ok(with_); }) }); }),
    } as unknown as GenieBridge;
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, box: HTMLElement;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; asked = []; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); vi.useRealTimers(); });
async function open(agents = [row(AGENT, 'atlas')], route = `genie://agent/${AGENT}`, shown = '[data-action="take-over"]'): Promise<void> {
    window.location.hash = `#${route}`;
    await act(async () => { root.render(<App bridge={bridgeWith(agents)} />); });
    // The page asks for its agent first; a busy machine takes longer than a fixed wait.
    for (const end = Date.now() + 4000; Date.now() < end && document.querySelector(shown) === null;) await act(async () => { await new Promise((r) => { setTimeout(r, 20); }); });
    if (document.querySelector(shown) === null) throw new Error(`${shown} never came; at ${window.location.hash}, the screen says: ${(box.textContent ?? '').slice(0, 600)}`);
}
const one = (selector: string): HTMLElement => { const found = document.querySelector<HTMLElement>(selector); if (!found) throw new Error(`${selector} is not on the screen`); return found; };
const press = (selector: string) => act(async () => { one(selector).click(); });
const notice = () => document.querySelector<HTMLElement>('[data-take-over-notice]');
const BUTTON = '[data-action="take-over"]';

describe('the press', () => {
    it('shows at once: the button turns and a line names the agent; a second press asks for nothing more and both stay', async () => {
        await open();
        expect(one(BUTTON).getAttribute('aria-busy'), 'CONTROL').toBeNull();
        await press(BUTTON);
        expect(one(BUTTON).getAttribute('aria-busy')).toBe('true');
        expect(one(BUTTON).querySelector('.animate-spin')).not.toBeNull();
        expect(notice()?.dataset['takeOverNotice']).toBe('opening');
        expect(notice()?.textContent).toMatch(/Opening atlas.*This can take a few seconds/);
        await press(BUTTON);
        expect(asked.map((a) => a.agentId)).toEqual([AGENT]);
        expect(one(BUTTON).getAttribute('aria-busy')).toBe('true');
        await asked[0]!.answer({ ok: true, terminalId: 'term_1' });
        expect(notice()).toBeNull();
        expect(one(BUTTON).getAttribute('aria-busy')).toBeNull();
    });

    it('it is a button that asks the host, like the others: it takes one press, and why it did not open is said in one place', async () => {
        await open();
        const button = () => one(BUTTON) as HTMLButtonElement;
        expect(button().dataset['hostAction']).toBe('agent.take-over');
        expect(button().disabled, 'CONTROL').toBe(false);
        await press(BUTTON);
        expect(button().disabled).toBe(true);
        await asked[0]!.answer({ ok: false, reason: 'No folder.' });
        expect(button().disabled).toBe(false);
        expect(document.querySelectorAll('[data-action-refused]')).toHaveLength(0);
        expect((document.body.textContent ?? '').split('No folder.')).toHaveLength(2);
        expect(one('[data-action="take-over-again"]').dataset['hostAction']).toBe('agent.take-over');
        // Pressed and answered at once, it can be pressed again: an open window is brought up.
        await press('[data-action="take-over-again"]'); await asked[1]!.answer({ ok: true, terminalId: 'term_1' });
        await press(BUTTON);
        expect(asked).toHaveLength(3);
    });

    it('it did not open: why is said whole and stays until it is read, and Try again works once the cause is gone', async () => {
        await open();
        const why = 'Take Over did not open: Genie found no folder for the private files Claude Code starts with. /home/person/.genie: no space left.';
        await press(BUTTON);
        vi.useFakeTimers();
        await asked[0]!.answer({ ok: false, reason: why });
        await act(async () => { vi.advanceTimersByTime(3_600_000); });
        vi.useRealTimers();
        expect(notice()?.dataset['takeOverNotice']).toBe('refused');
        expect(notice()?.textContent).toContain(why);
        expect(notice()?.innerHTML, 'not cut to one line').not.toContain('truncate');
        await press('[data-action="take-over-again"]');
        expect(notice()?.dataset['takeOverNotice']).toBe('opening');
        await asked[1]!.answer({ ok: true, terminalId: 'term_1' });
        expect(notice()).toBeNull();
    });

    it('read: Dismiss takes it away', async () => {
        await open();
        await press(BUTTON); await asked[0]!.answer({ ok: false, reason: 'No.' });
        await press('[data-action="dismiss-take-over"]');
        expect(notice()).toBeNull();
    });
});

describe('a Take Over without the agent’s Tynn says so in its window', () => {
    const shown = (noTynn?: string) => renderToStaticMarkup(<TakeOverWindow terminalId="term_1" terminals={NO_TERMINALS} noTynn={noTynn as never} />);
    it.each([...NO_TYNN_REASONS])('%s: one plain line with the reason; with the key there is none', (why) => {
        const words = noTynnWords(why);
        expect(words).toMatch(/^This agent has no Tynn in this window: /);
        expect(words).not.toMatch(/\n|\bedit\b|\.json/);
        expect(shown(why)).toContain('data-take-over-no-tynn');
        expect(shown(why)).toContain(words);
        expect(shown()).not.toContain('data-take-over-no-tynn');
    });

    it('it reaches the window in its route, the machine-named address too, and nothing else does', () => {
        const route = takeOverRouteOf('term_1', 'offline');
        expect(parseRoute(route)).toMatchObject({ surface: 'takeover', terminalId: 'term_1', noTynn: 'offline' });
        expect(parseRoute(formatRoute(parseRoute(route)))).toMatchObject({ noTynn: 'offline' });
        const at = { workstation: 'desk', workspaces: [], agents: [] };
        expect(addressOf(route, at)).toContain('tynn=offline');
        expect(routeOfAddress(addressOf(route, at), at)).toBe(route);
        expect(parseRoute('genie://takeover/term_1?tynn=anything')).not.toHaveProperty('noTynn');
        expect(takeOverRouteOf('term_1')).toBe('genie://takeover/term_1');
    });

    it('another machine’s window gets it as well: main takes a route only for that same terminal', () => {
        expect(readFileSync('src/main/main.ts', 'utf8')).toMatch(/takeOverTerminalOf\(route\) === terminalId/);
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/takeOverRouteOf\(started\.terminalId, started\.noTynn\)/);
    });
});

describe('the strip over any page says who waits', () => {
    const waits = (name: string, words = HELD) => row(`agent_${name}`, name, { state: 'stopped', coming: { phase: 'starting', words } });

    it('one: its name; several for the same reason: how many', () => {
        expect(heldForSeveral(HELD, ['atlas'])).toBe('Genie’s own tools do not answer. Genie keeps trying; atlas starts by itself once it works.');
        expect(heldForSeveral(HELD, ['atlas', 'kai', 'nova'])).toBe('Genie’s own tools do not answer. Genie keeps trying; 3 agents start by themselves once it works.');
        expect(heldForSeveral('Something else.', ['atlas'])).toBe('Something else.');
    });

    it.each([[['atlas'], 'atlas starts by itself'], [['atlas', 'kai', 'nova'], '3 agents start by themselves']])('in the app, %s waiting', async (names, words) => {
        await open([...names.map((n) => waits(n)), waits('other', 'Genie is updating Codex; this agent starts by itself when that is done.')], undefined, '[data-action="start"]');
        await press('[data-action="start"]');
        expect(one('[data-dock-notice="held"]').textContent).toContain(words);
        expect(one('[data-dock-notice="held"]').textContent).not.toContain('this agent');
    });
});
