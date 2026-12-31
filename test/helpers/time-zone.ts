import { expect } from 'vitest';

/**
 * A TEST IN ANOTHER TIME ZONE (Tynn #1693). Node reads TZ again when it is assigned; the hour of noon in UTC says that it took. Afterwards the clock has to
 * be this computer's again, for the tests after it in the same file.
 */
const SET = process.env.TZ;

/** The clock of `zone`, where noon in UTC on 28 November 2026 is `noon`. */
export function here(zone: string, noon: number): void {
    process.env.TZ = zone;
    expect(new Date('2026-11-28T12:00:00Z').getHours()).toBe(noon);
}

export function zoneBack(): void {
    if (SET === undefined) delete process.env.TZ; else process.env.TZ = SET;
}
