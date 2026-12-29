import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newHostSince, sameHost } from '../scripts/host-record.mjs';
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

describe('the rows that wait for a new host', () => {
    const row = (name: string) => readFileSync(new URL(`../scripts/${name}`, import.meta.url), 'utf8');
    it.each(['migrate-single-install-row.mjs', 'published-host-update-row.mjs', 'dashboard-notices-cdp.mjs'])('%s asks by number and start', (name) => {
        const text = row(name);
        expect(text).toContain("from './host-record.mjs'");
        expect(text).toMatch(/newHostSince\(/);
        expect(text).not.toMatch(/pid !== (hostBefore|oldPid|before\.pid|u\.before\.pid)\b|hostAfter !== hostBefore/);
    });
});
