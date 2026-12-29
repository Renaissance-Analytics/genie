// CI: WINDOWS ONLY (Windows PowerShell reads the table)
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { UNDER } from '../scripts/cdp-hands.mjs';

/** WHOSE WINDOW IT IS (Tynn #1283): the row's helper once took both Genies' windows for the host's, by a process number given out again. */
const under = (at: number, root: number, table: readonly (readonly [number, number, number])[]): string => {
    const rows = table.map(([pid, up, born]) => `$parent[${pid}] = ${up}; $born[${pid}] = [long]${born}`).join('; ');
    const script = `${UNDER}; $parent = @{}; $born = @{}; ${rows}; [string](Test-Under ${at} ${root} $parent $born)`;
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    return r.stdout.trim() || r.stderr;
};

describe.skipIf(process.platform !== 'win32')('whose window it is', () => {
    // The row (10), the host's launcher and app (20, 21), the other Genie's (30, 31). What started the row had number 20 once.
    const table = [[10, 20, 100], [20, 10, 200], [21, 20, 201], [30, 10, 300], [31, 30, 301]] as const;
    it('CONTROL: its own, by itself or through what it started', () => { expect([under(20, 20, table), under(21, 20, table)]).toEqual(['True', 'True']); });
    it('the other Genie is not under it, although the row names its number as the parent', () => { expect(under(31, 20, table)).toBe('False'); });
    it('one whose parent has ended is under nobody', () => { expect(under(41, 20, [...table, [41, 40, 400]])).toBe('False'); });
});
