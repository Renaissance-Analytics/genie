import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MainErrorBook, mainErrorTitle } from '../src/core/main-errors.js';
import { RestoreStates, backWords } from '../src/core/restore-states.js';
import { withWhatCameBack, type UpdateFailedRecord } from '../src/core/update-failed.js';
import { launcherFailedFile } from '../src/main/launcher-failed-file.js';

/** WHAT CAME BACK AFTER A FAILED UPDATE (Tynn #1146), said in Genie's own notice of it, by the host's word and as it changes. */
const OLD = '2026.12.01-1', NEW = '2026.12.02-1';
const homes: string[] = [];
afterEach(() => { for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true }); });

describe('the words', () => {
    it.each([
        [['back'], 'Your agent runs again.'],
        [['starting'], 'Genie starts your agent again by itself.'],
        [['not-started'], 'Did not come back: A. Start it from its page.'],
        [['back', 'back', 'back'], 'All 3 agents run again.'],
        [['back', 'starting', 'starting'], '1 of 3 agents runs again. Genie starts the others by itself.'],
        [['starting', 'starting'], 'Genie starts your 2 agents again by itself.'],
        [['back', 'not-started', 'back'], '2 of 3 agents run again. Did not come back: B. Start it from its page.'],
        [['not-started', 'not-started', 'starting'], '0 of 3 agents run again. Did not come back: A, B. Start them from their pages.'],
    ] as const)('%j', (states, words) => {
        expect(backWords(states.map((state, i) => ({ name: 'ABC'[i]!, state })))).toBe(words);
    });
    it('none ran: nothing is said of agents', () => { expect(backWords([])).toBeNull(); });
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
        const source = withWhatCameBack(launcherSays(steps), () => backWords(states.now()), (l) => { told.push(l); });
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
        expect(lines(errors)[1]).toBe(`Genie still runs ${OLD}. 1 of 2 agents runs again. Did not come back: Bo. Start it from its page.`);
        r.running.add('Bo'); r.states.started('Bo');
        expect(lines(errors)[1]).toBe(`Genie still runs ${OLD}. All 2 agents run again.`);
        expect(errors.list()).toHaveLength(1);
        off();
    });

    it('an update that stopped nothing says nothing of agents', () => {
        expect(rig(['draining', 'failed']).source.read()).not.toHaveProperty('back');
    });

    it('CONTROL: the same words again change nothing in a window', () => {
        const errors = new MainErrorBook();
        const record: UpdateFailedRecord = { at: 1, reason: 'x', log: 'l', from: OLD, to: NEW, back: 'All 2 agents run again.' };
        errors.updateFailed(record);
        const before = errors.list();
        errors.updateFailed({ ...record });
        expect(errors.list()).toBe(before);
    });
});
