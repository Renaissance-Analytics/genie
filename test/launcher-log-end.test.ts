import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { endIn } from '../scripts/launcher-log.mjs';

/**
 * A PROCESS NUMBER COMES BACK. In the Windows gate of 2026-12-29 the good client's second start had the number of a bad one that had ended
 * minutes before, and the row read that one's end: 9, and counted. These are the lines of that launcher's log.
 */
const BAD = 'genie: Genie 2026.12.29-902 (pid 8124) ended 200 ms after it was started, exit code 9, another window open: true, counted: true\n';
const GOOD = 'genie: Genie 2026.12.29-903 (pid 8124) ended 400 ms after it was started, exit code 0, another window open: true, counted: false\n';

it('the end of a start is what the log says since it was asked for, also when its number was used before', () => {
    expect(endIn(BAD + GOOD, 8124, BAD.length)).toEqual({ ms: 400, code: '0', beside: true, counted: false });
    // Not ended yet: the older one's end is not its end.
    expect(endIn(BAD, 8124, BAD.length)).toBeNull();
    // CONTROL: the bad one's own end, and another number's.
    expect(endIn(BAD, 8124, 0)).toEqual({ ms: 200, code: '9', beside: true, counted: true });
    expect(endIn(BAD + GOOD, 812, 0)).toBeNull();
});

it('the row takes the place in the log before each start it reads the end of', () => {
    const row = readFileSync(join(__dirname, '..', 'scripts', 'launcher-updates-row.mjs'), 'utf8');
    expect(row.match(/await endOf\([^)]*\)/g)).toEqual(['await endOf(pid, from)', 'await endOf(one.pid, from)', 'await endOf(pid, from)']);
});
