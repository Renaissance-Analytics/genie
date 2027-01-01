import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { here, zoneBack } from './helpers/time-zone.js';

/** A TEST THAT SETS THE TIME ZONE PUTS IT BACK (Tynn #1693). On Windows the zone of the test before stayed, and one that meets midnight met it hours late. */
const hours = (): number[] => ['2026-11-28T12:00:00Z', '2026-07-28T12:00:00Z'].map((at) => new Date(at).getHours());
const OWN = hours();
afterEach(() => zoneBack());

describe('the clock after a test in another zone', () => {
    it.each([['America/New_York', 7], ['Asia/Tokyo', 21]])('is this computer’s again after %s', (zone, noon) => {
        here(zone, noon);
        zoneBack();
        expect(hours()).toEqual(OWN);
    });
    it('is so in the test after it too, whatever was set before', () => {
        expect(hours()).toEqual(OWN);
        here('America/New_York', 7); here('Asia/Tokyo', 21); zoneBack(); zoneBack();
        expect(hours()).toEqual(OWN);
    });
});

it('every test that sets it does so here', () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /[.]tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
    const by = files('test').filter((file) => /process[.]env(?:[.]TZ|[[]'TZ'[]])/.test(readFileSync(file, 'utf8'))).map((file) => file.replaceAll(String.fromCharCode(92), '/'));
    expect(by).toEqual(['test/helpers/time-zone.ts']);
});
