import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MainErrorBook, mainErrorTitle } from '../src/core/main-errors.js';
import { RestoreStates, backWords, keptState, siteStateBack, type RestoreState } from '../src/core/restore-states.js';
import { withWhatCameBack, type UpdateFailedRecord } from '../src/core/update-failed.js';
import { launcherFailedFile } from '../src/main/launcher-failed-file.js';

/** WHAT CAME BACK AFTER A FAILED UPDATE (Tynn #1146), said in Genie's own notice of it, by the host's word and as it changes. */
const OLD = '2026.12.01-1', NEW = '2026.12.02-1';
const homes: string[] = [];
afterEach(() => { for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true }); });

describe('the words', () => {
    it.each([
        [['back'], 'Your agent came back.'],
        [['starting'], 'Genie starts your agent again by itself.'],
        [['not-started'], 'Did not come back: A. Start it from its page.'],
        [['back', 'back', 'back'], 'All 3 agents came back.'],
        [['back', 'starting', 'starting'], '1 of 3 agents came back. Genie starts the others by itself.'],
        [['starting', 'starting'], 'Genie starts your 2 agents again by itself.'],
        [['back', 'not-started', 'back'], '2 of 3 agents came back. Did not come back: B. Start it from its page.'],
        [['not-started', 'not-started', 'starting'], '0 of 3 agents came back. Did not come back: A, B. Start them from their pages.'],
    ] as const)('%j', (states, words) => {
        expect(backWords(states.map((state, i) => ({ name: 'ABC'[i]!, state })))).toBe(words);
    });
    it('none ran: nothing is said of agents', () => { expect(backWords([])).toBeNull(); });

    const sites = (...states: RestoreState[]) => states.map((state, i) => ({ name: `site${i}.gen`, state }));
    const kept = (...states: RestoreState[]) => states.map((state, i) => ({ name: `worker${i}`, state }));
    it.each([
        [[], sites('back'), [], 'Your site runs again.'],
        [[], [], kept('back', 'back'), 'Your 2 processes run again.'],
        [[], sites('back', 'back'), kept('back'), 'Your 2 sites and your process run again.'],
        [[], sites('back', 'starting'), kept('back'), 'Genie is still starting: site1.gen.'],
        [[], sites('back', 'not-started'), kept('not-started', 'starting'), 'Not running: site1.gen, worker0. Start them from Hosting.'],
        [[], sites('not-started'), [], 'Not running: site0.gen. Start it from Hosting.'],
        [[{ name: 'A', state: 'back' as const }], sites('back'), [], 'Your agent came back. Your site runs again.'],
    ] as const)('sites and kept processes too: %j %j %j', (agents, s, k, words) => {
        expect(backWords(agents, { sites: s, processes: k })).toBe(words);
    });
});

describe('whose place is what', () => {
    const states = (running: Set<string>, extra: { stopped?: string[]; held?: string[] } = {}) => new RestoreStates({ running: (id) => running.has(id), name: (id) => id, safeMode: () => false, stoppedByPerson: (id) => extra.stopped?.includes(id) ?? false, held: (id) => extra.held?.includes(id) ?? false });

    it('one that came back and was stopped later came back; the launcher still hears that it does not run', () => {
        const running = new Set(['Ada']);
        const s = states(running);
        s.expect(['Ada']); s.started('Ada');
        running.clear();
        expect(s.cameBack()).toEqual([{ name: 'Ada', state: 'back' }]);
        expect(s.now()).toEqual([{ name: 'Ada', state: 'not-started' }]);
    });
    it('one the person stopped before it was back is no loss of the update', () => {
        const s = states(new Set(), { stopped: ['Bo'] });
        s.expect(['Bo']);
        expect(s.cameBack()).toEqual([]);
    });
    it('one that waits for its provider starts by itself', () => {
        const s = states(new Set(), { held: ['Cy'] });
        s.expect(['Cy']); s.failed('Cy', 'its tool is being updated');
        expect(s.cameBack()).toEqual([{ name: 'Cy', state: 'starting' }]);
    });

    it.each([['running', 'back'], ['restarting', 'starting'], ['failed', 'not-started'], ['exited', 'not-started'], ['stopped', 'not-started'], [null, 'starting']] as const)('a kept process that is wanted and %s: %s', (state, place) => {
        expect(keptState({ wanted: true, restart: 'on-failure' }, state)).toBe(place);
    });
    it('a process the person stopped, one on a schedule and one that runs only once are not waited for', () => {
        expect(keptState({ wanted: false, restart: 'always' }, 'stopped')).toBeNull();
        expect(keptState({ wanted: true, restart: 'always', schedule: {} }, null)).toBeNull();
        expect(keptState({ wanted: true, restart: 'never' }, 'exited')).toBeNull();
    });
    it.each([['running', 'back'], ['external', 'back'], ['starting', 'starting'], ['restarting', 'starting'], ['exited', 'not-started'], ['failed', 'not-started'], ['stopped', null], ['unservable', null]] as const)('a site that is %s: %s', (state, place) => {
        expect(siteStateBack(state)).toBe(place);
    });
});

describe('the notice', () => {
    const launcherSays = (steps: readonly string[]) => {
        const home = mkdtempSync(join(tmpdir(), 'back-1146-'));
        homes.push(home);
        mkdirSync(join(home, 'runtime'));
        writeFileSync(join(home, 'runtime', 'host-update.json'), JSON.stringify({ hostUpdate: { phase: 'failed', from: OLD, to: NEW, steps, at: 1_000, said: `It failed. Genie runs on ${OLD} again.` } }));
        return launcherFailedFile(home, OLD, () => {});
    };
    const rig = (steps: readonly string[]) => {
        const running = new Set<string>();
        const told: Array<() => void> = [];
        const states = new RestoreStates({ running: (id) => running.has(id), name: (id) => id, safeMode: () => false, changed: () => { for (const t of told) t(); } });
        states.expect(['Ada', 'Bo']);
        const source = withWhatCameBack(launcherSays(steps), () => backWords(states.cameBack()), (l) => { told.push(l); });
        return { running, states, source };
    };
    /** The title's lines: what failed, then what is so now. */
    const lines = (errors: MainErrorBook): string[] => mainErrorTitle(errors.list()[0]!).split(String.fromCharCode(10));

    it('says who runs again, and again as each comes back or does not', () => {
        const r = rig(['draining', 'stopping', 'failed']);
        const errors = new MainErrorBook();
        const say = (): void => { errors.updateFailed(r.source.read()); };
        const off = r.source.onChange!(say);
        say();
        expect(lines(errors)).toEqual([`Genie’s update to ${NEW} was not installed.`, `Genie still runs ${OLD}. Genie starts your 2 agents again by itself.`]);
        r.running.add('Ada'); r.states.started('Ada');
        r.states.failed('Bo');
        expect(lines(errors)[1]).toBe(`Genie still runs ${OLD}. 1 of 2 agents came back. Did not come back: Bo. Start it from its page.`);
        r.running.add('Bo'); r.states.started('Bo');
        expect(lines(errors)[1]).toBe(`Genie still runs ${OLD}. All 2 agents came back.`);
        expect(errors.list()).toHaveLength(1);
        off();
    });

    it('an update that stopped nothing says nothing of agents', () => {
        expect(rig(['draining', 'failed']).source.read()).not.toHaveProperty('back');
    });

    it('no host at all: the whole reason is said, with what to do, and the log is a path', () => {
        const home = mkdtempSync(join(tmpdir(), 'back-1146-'));
        homes.push(home);
        mkdirSync(join(home, 'runtime'));
        const reason = `Genie's launcher stopped in the middle of the host's update to ${NEW}. The host did not start again: it closed as it started. Open Genie to try again; your agents and sites come back with it.`;
        writeFileSync(join(home, 'runtime', 'host-update.json'), JSON.stringify({ hostUpdate: { phase: 'failed', from: OLD, to: NEW, steps: ['draining', 'stopping', 'failed'], at: 1_000, said: `${reason} The host's log: /home/u/.genie/logs/genie-host.log` } }));
        expect(launcherFailedFile(home, OLD, () => {}).read()).toMatchObject({ reason, log: '/home/u/.genie/logs/genie-host.log', stopped: true });
    });

    it('CONTROL: the same words again change nothing in a window', () => {
        const errors = new MainErrorBook();
        const record: UpdateFailedRecord = { at: 1, reason: 'x', log: 'l', from: OLD, to: NEW, back: 'All 2 agents came back.' };
        errors.updateFailed(record);
        const before = errors.list();
        errors.updateFailed({ ...record });
        expect(errors.list()).toBe(before);
    });
});
