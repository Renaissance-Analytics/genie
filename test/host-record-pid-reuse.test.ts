import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newHostSince, newRunSince, sameHost } from '../scripts/host-record.mjs';
import { OwnPids } from '../scripts/launcher-row-lib.mjs';

/*
 * A NEW HOST IS TOLD FROM THE ONE BEFORE BY ITS NUMBER AND ITS START. Windows gave the new host the number of the one that had
 * just ended (gate 1229-122744-8d0ea5: pid 6860 before and after), and a row that looked at the number alone waited two minutes
 * for a host that was serving.
 */
const before = { pid: 6860, startedAt: 1_000, build: 'old' };
const all = () => true;
const none = () => false;

describe('a new host in host.json', () => {
    it('with the number of the one before, started later: it is the new one', () => {
        const now = { pid: 6860, startedAt: 19_000, build: 'new' };
        expect(sameHost(now, before)).toBe(false);
        expect(newHostSince(before, now, all)).toBe(now);
    });
    it('with a number of its own: it is the new one', () => {
        const now = { pid: 7000, startedAt: 19_000, build: 'new' };
        expect(newHostSince(before, now, all)).toBe(now);
    });
    it('the host before that stays, or left its record behind under a number that is used again: none', () => {
        expect(sameHost({ ...before }, before)).toBe(true);
        expect(newHostSince(before, { ...before }, all)).toBeNull();
    });
    it('no record, half a record, or one whose process is gone: none', () => {
        expect(newHostSince(before, null, all)).toBeNull();
        expect(newHostSince(before, undefined, all)).toBeNull();
        expect(newHostSince(before, { pid: 7000 }, all)).toBeNull();
        expect(newHostSince(before, { startedAt: 19_000 }, all)).toBeNull();
        expect(newHostSince(before, { pid: 7000, startedAt: 19_000 }, none)).toBeNull();
    });
    it('with none before, a live one is new', () => {
        const now = { pid: 7000, startedAt: 19_000 };
        expect(newHostSince(null, now, all)).toBe(now);
        expect(sameHost(null, null)).toBe(false);
    });
});

describe('a process Genie keeps, started again', () => {
    const kept = { state: 'running', pid: 1728, since: 1_000 };
    it('with the number of the one that was killed: it is the new run', () => {
        const now = { state: 'running', pid: 1728, since: 2_000 };
        expect(newRunSince(kept, now)).toBe(now);
    });
    it('with a number of its own: it is the new run', () => {
        const now = { state: 'running', pid: 1729, since: 2_000 };
        expect(newRunSince(kept, now)).toBe(now);
    });
    it('the same run still, one that waits to be started, or none at all: no new run', () => {
        expect(newRunSince(kept, { ...kept })).toBeNull();
        expect(newRunSince(kept, { state: 'restarting', pid: 1729, since: 2_000 })).toBeNull();
        expect(newRunSince(kept, { state: 'restarting', pid: null, since: 2_000 })).toBeNull();
        expect(newRunSince(kept, { state: 'running', pid: null, since: 2_000 })).toBeNull();
        expect(newRunSince(kept, { state: 'stopped', pid: null, since: 2_000 })).toBeNull();
        expect(newRunSince(kept, null)).toBeNull();
        expect(newRunSince(null, { state: 'running', pid: 1728, since: 2_000 })).toBeNull();
    });
});

describe('a run’s own processes', () => {
    it('a number used again by the run’s next host is kept with the start of that one', () => {
        let start = 1_000;
        const own = new OwnPids(() => start).add(6860);
        start = 19_000;
        expect(own.gone(6860, all)).toBe(true);
        expect(own.add(6860).created(6860)).toBe(1_000);
        expect(own.again(6860).created(6860)).toBe(19_000);
        expect(own.gone(6860, all)).toBe(false);
        expect(own.size).toBe(1);
    });
});

describe('the checks that wait for a program started again', () => {
    const text = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    it.each([
        ['scripts/migrate-single-install-row.mjs', /newHostSince\(/], ['scripts/published-host-update-row.mjs', /newHostSince\([\s\S]*newRunSince\(/],
        ['scripts/dashboard-notices-cdp.mjs', /newHostSince\(/], ['scripts/launcher-updates-row.mjs', /newHostSince\([\s\S]*newRunSince\(/],
        ['scripts/launcher-launch-check.mjs', /newHostSince\(/], ['scripts/safe-mode-cdp.mjs', /newHostSince\(/], ['scripts/rebuilt-machine-row.ts', /!sameHost\(/],
        ['scripts/installer-over-running-row.mjs', /newHostSince\(/],
        ['scripts/hang-cdp.mjs', /windowRun !== runBefore/], ['scripts/quit-keeps-host-cdp.mjs', /b\.windowRun !== a\.windowRun/],
        ['scripts/typed-text-cdp.mjs', /evaluate\(WHICH_RUN\)\) !== run/], ['scripts/question-draft-kept-cdp.mjs', /app !== was/],
        ['scripts/crash-cdp-lib.mjs', /windowRun: await inspector\.evaluate\(WHICH_RUN/], ['scripts/upgrade-acceptance-mint-cdp.mjs', /records\(\)\.slice\(seenOld\)/],
        ['test/genie-host-process.test.ts', /newRunSince\(kept, p\)/],
    ])('%s asks by the start, not by the number alone', (path, asks) => {
        expect(text(path)).toMatch(asks);
        expect(text(path)).not.toMatch(/([pP]id|\bp|'process\.pid'\)\)) !== (was|pid|hostBefore|hostPid|hostA|hostC|oldPid|firstPid|first|before\.pid|u\.before\.pid|first\.record\.pid|windowBefore|keptBefore|extras\.keptPid)\b|b[.]windowPid !== a[.]windowPid|hostAfter !== hostBefore|!seen\w*\.has\(r\.pid\)/);
    });

    it.each(['scripts/published-host-update-row.mjs', 'scripts/launcher-updates-row.mjs'])('%s reads the moment a kept process came into its state, which that is told by', (path) => {
        expect(text(path)).toMatch(/hosting\?\.processes \?\? \[\]\)\.map\(\(p\) => \(\{[^}]*\bsince: p\.since \?\? null \}/);
    });
});
