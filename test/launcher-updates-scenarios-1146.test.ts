import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCENARIOS, whatRan } from '../scripts/launcher-updates-scenarios.mjs';

/**
 * A ROW RUNS ITS OWN SCENARIO (Tynn #1146): `host-update-fails` was sent to the plain rollback, was green, and ended by saying
 * that a launcher had refused. Each part leaves a mark as it ends; the last line says only those, and a missing one is red.
 */
const row = readFileSync(new URL('../scripts/launcher-updates-row.mjs', import.meta.url), 'utf8');
const table = row.slice(row.indexOf('const RUNS = {'), row.indexOf('};', row.indexOf('const RUNS = {')));
const runs = new Map([...table.matchAll(/^ {4}'([\w-]+)': (.+),$/gm)].map((m) => [m[1]!, m[2]!]));

describe('the rows of an update under the launcher', () => {
    it('each has one scenario, and it is its own', () => {
        expect([...runs.keys()].sort()).toEqual(Object.keys(SCENARIOS).sort());
        expect(runs.get('host-update-fails')).toBe('hostUpdateFails');
        expect(runs.get('host-update-launcher-ends')).toBe('hostUpdateLauncherEnds');
        // The same function twice only with a fault of its own.
        expect(new Set(runs.values()).size, 'two rows run the same').toBe(runs.size - 1);
        expect([runs.get('host-update'), runs.get('host-update-slow-tools')]).toEqual(['() => hostUpdate(null)', '() => hostUpdate(null)']);
        for (const call of runs.values()) expect(row).toContain(`async function ${call.replace('() => ', '').split('(')[0]!}(`);
        expect(row).toContain('await RUNS[ROW]();');
    });

    it('every mark a row wants is left somewhere, and none that no row wants', () => {
        const left = [...row.matchAll(/\bmark\('([\w-]+)'\)/g)].map((m) => m[1]!);
        const wanted = new Set(Object.values(SCENARIOS).flatMap((s) => Object.keys(s)));
        expect([...new Set(left)].sort()).toEqual([...wanted].sort());
    });

    it('the last line says what ran and no more; what did not run is named', () => {
        const want = Object.keys(SCENARIOS['host-update-fails']!);
        expect(want.length).toBeGreaterThan(2);
        const names = { old: 'OLD', next: 'NEW', agents: 3 };
        const all = whatRan('host-update-fails', new Set(want), names);
        expect(all.missing).toEqual([]);
        expect(all.said).toContain('OLD');
        // As it was: the rollback ran, and nothing of this row.
        const none = whatRan('host-update-fails', new Set(Object.keys(SCENARIOS['host-update-rollback']!)), names);
        expect(none.missing).toEqual(want);
        expect(none.said).toBe('');
        const one = whatRan('host-update-fails', new Set([want[0]!]), names);
        expect(one.missing).toEqual(want.slice(1));
        expect(all.said.startsWith(one.said)).toBe(true);
    });
});
