import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { hostActivityOf } from '../src/core/host-activity.js';

/*
 * THE UPDATE WINDOW NAMES ONLY WHOM THE UPDATE WAITS FOR (Tynn #1535). It listed every running agent as "Finishing up…", read once at the
 * start. The host now says whom it waits for and how many are ready (`engine.activity` waitingFor), and the launcher hands that on at each look.
 */
const PAGE = readFileSync('native/launcher/ui/updates.html', 'utf8').replace(/\r\n/g, '\n');
function load() {
    const document = new Window({ url: 'https://updates.invalid/' }).document;
    document.body.innerHTML = PAGE.slice(PAGE.indexOf('>', PAGE.indexOf('<body')) + 1, PAGE.lastIndexOf('<script>'));
    const posted: string[] = [];
    const page: Record<string, unknown> = { ipc: { postMessage: (m: string) => { posted.push((JSON.parse(m) as { kind: string }).kind); } } };
    runInNewContext(PAGE.slice(PAGE.lastIndexOf('<script>') + 8, PAGE.lastIndexOf('</script>')), { window: page, document, setTimeout: () => 0, JSON, Array, Date, Object, String });
    const render = page.render as (v: unknown) => void;
    return {
        draw: (phase: string, agents: Record<string, unknown>, said: string | null = null) => render({ tracks: [], tools: { host: true, rows: [] }, hostUpdate: { phase, from: 'x', to: 'y', at: 5, said, agents }, checking: false, checkedAt: 1, said: null, ready: 0 }),
        rows: () => [...document.querySelectorAll('#host-agents li')].map((li) => li.querySelector('.grow')?.firstChild?.textContent),
        ready: () => { const e = document.getElementById('host-ready') as unknown as HTMLElement; return e.hidden ? null : e.textContent; },
        moves: () => { const e = document.getElementById('host-moves') as unknown as HTMLElement; return e.hidden ? [] : [...document.querySelectorAll('#host-moves button')].filter((b) => !(b as unknown as HTMLElement).hidden).map((b) => `${b.textContent}${(b as unknown as HTMLButtonElement).disabled ? ' (off)' : ''}`); },
        press: (id: string) => { posted.length = 0; (document.getElementById(id) as unknown as HTMLButtonElement).click(); return posted; },
        lead: () => document.getElementById('host-lead')!.textContent,
        said: () => { const e = document.getElementById('host-said') as unknown as HTMLElement; return e.textContent === '' ? null : e.textContent; },
        placeKept: () => { const e = document.getElementById('host-said') as unknown as HTMLElement; return !e.hidden && parseInt(e.style.minHeight, 10) >= 40; },
    };
}
const all = { count: 4, names: ['atlas', 'bolt', 'cedar', 'dune'] };

describe('the window during a host update', () => {
    it('lists only the agents that are waited for, and counts the ready ones', () => {
        const p = load();
        p.draw('draining', { ...all, waiting: ['bolt'], ready: 3 });
        expect(p.rows()).toEqual(['bolt']);
        expect(p.ready()).toBe('3 other agents are ready.');
        expect(p.lead()).toBe('Genie waits until this agent is at a safe point, two minutes at most.');
        p.draw('draining', { ...all, waiting: [], ready: 1 });
        expect(p.rows()).toEqual([]);
        expect(p.ready()).toBe('1 agent is ready.');
    });

    it('a workspace on its way to another folder is named, with no limit in time said (Tynn #1778), and only while the host waits', () => {
        const p = load(), lead = 'Genie waits until orbit is in its new folder. This has no time limit: a big workspace can take a while. “Go on now” cuts the move off and stops your agents without waiting for a safe point. Genie takes the move up again when it starts.';
        p.draw('draining', { ...all, waiting: [], ready: 0, moving: ['orbit'] });
        expect([p.lead(), p.rows(), p.ready()]).toEqual([lead, [], null]);
        // With no agent running at all it is said too.
        p.draw('draining', { count: 0, names: [], waiting: [], ready: 0, moving: ['orbit'] });
        expect(p.lead()).toBe(lead);
        p.draw('draining', { ...all, waiting: ['bolt'], ready: 3, moving: null });
        expect(p.lead()).toBe('Genie waits until this agent is at a safe point, two minutes at most.');
        p.draw('stopping', { ...all, waiting: [], ready: 4, moving: ['orbit'] });
        expect(p.lead()).toBe('Your agents pick up right where they left off.');
    });

    it('the wait for a move has both ways out here, each says at once that it was pressed, and cancelling is offered only when the host says it can', () => {
        const p = load(), at = (movesCancel?: boolean | 'asked', moving: string[] | null = ['orbit']) => p.draw('draining', { ...all, waiting: [], ready: 0, moving, ...(movesCancel === undefined ? {} : { movesCancel }) });
        at(true);
        expect(p.moves()).toEqual(['Cancel the move', 'Go on now']);
        expect(p.lead()).toContain('“Cancel the move” leaves it where it was.');
        expect(p.press('host-cancel-move')).toEqual(['cancelMoves']);
        expect(p.moves()).toEqual(['Cancelling… (off)', 'Go on now']);
        expect(p.press('host-go-on')).toEqual(['hostNow']);
        expect(p.moves()).toEqual(['Cancelling… (off)', 'Going on… (off)']);
        // An older host would take a cancel for "go on".
        const older = load(); older.draw('draining', { ...all, waiting: [], ready: 0, moving: ['orbit'] });
        expect(older.moves()).toEqual(['Go on now']);
        at('asked');
        expect([p.moves()[0], p.lead()]).toEqual(['Cancelling… (off)', expect.stringContaining('The move is being cancelled: it goes back to where it was.')]);
        at(true, null);
        expect(p.moves()).toEqual([]);
        // Asked about another time, they are fresh.
        at(false);
        expect([p.moves(), p.lead()]).toEqual([['Go on now'], expect.stringContaining('The move can no longer be cancelled.')]);
    });

    it('before the host has begun to wait it names nobody', () => {
        const p = load();
        p.draw('draining', { ...all, waiting: [], ready: null });
        expect([p.rows(), p.ready()]).toEqual([[], null]);
    });

    it('once the wait is over it counts, and names nobody', () => {
        const p = load();
        for (const [phase, words] of [['stopping', 'All 4 agents are stopped at a safe point.'], ['swapping', 'All 4 agents are stopped at a safe point.'], ['starting', '4 agents are coming back.'], ['rolling-back', '4 agents are coming back.']]) {
            p.draw(phase!, { ...all, waiting: [], ready: 4 });
            expect([p.rows(), p.ready()], phase).toEqual([[], words]);
            expect(p.lead(), `${phase}: nobody is said to be at work still`).toBe('Your agents pick up right where they left off.');
        }
    });

    it('while the host stops it says what the host is at (Tynn #1684), and only then', () => {
        const p = load(), words = 'Saving a copy of the agents’ mail. On a busy disk this can take a minute.';
        p.draw('stopping', { ...all, waiting: [], ready: 4 });
        expect([p.said(), p.placeKept()], 'its place is there before it speaks').toEqual([null, true]);
        p.draw('stopping', { ...all, waiting: [], ready: 4 }, words);
        expect(p.said()).toBe(words);
        p.draw('starting', { ...all, waiting: [], ready: 4 }, words);
        expect([p.said(), p.placeKept()]).toEqual([null, true]);
    });

    it('an older host says nothing of it: every agent is listed, as before', () => {
        const p = load();
        p.draw('draining', all);
        expect(p.rows()).toEqual(all.names);
        expect(p.ready()).toBeNull();
        expect(p.lead()).toMatch(/^Your [0-9]+ agents keep working until a safe moment/);
        for (const phase of ['stopping', 'swapping', 'starting', 'rolling-back']) {
            p.draw(phase, all);
            expect(p.lead(), `${phase}: they have stopped (Tynn #1777)`).toBe('Your agents pick up right where they left off.');
        }
    });
});

describe('what the host says', () => {
    const base = { running: [{ name: 'atlas' }], summary: { terminals: [], processes: [], services: [] }, flows: [], kept: [], browserUp: false, needsYou: 0 };
    it('whom the update waits for and how many are ready; null while none waits, so that the launcher knows it is asked', () => {
        expect(hostActivityOf({ ...base, waitingFor: { waiting: [{ name: 'bolt' }], ready: 3 } }).waitingFor).toEqual({ names: ['bolt'], ready: 3 });
        expect(hostActivityOf({ ...base, waitingFor: { waiting: [], ready: 2, stopped: ['cedar'] } }).waitingFor, 'who was stopped already runs no more, and comes back').toEqual({ names: [], ready: 2, stopped: ['cedar'] });
        expect(hostActivityOf({ ...base, waitingFor: { waiting: [], ready: 0, moving: ['orbit'] } }).waitingFor).toEqual({ names: [], ready: 0, moving: ['orbit'] });
        expect(hostActivityOf({ ...base, waitingFor: { waiting: [], ready: 0, moving: ['orbit'], movesCancel: true } }).waitingFor).toEqual({ names: [], ready: 0, moving: ['orbit'], movesCancel: true });
        expect(hostActivityOf({ ...base, waitingFor: null })).toHaveProperty('waitingFor', null);
        expect(hostActivityOf(base)).not.toHaveProperty('waitingFor');
    });
});
