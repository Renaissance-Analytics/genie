import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linuxRow, windowsFunction, windowsPs1 } from './helpers/ci-scripts.js';

/*
 * WHAT THE SHARED APP IS TOLD ENDS WITH THE ROW (Tynn #1629). linux.sh sets it for one command. windows.ps1 set it for its own
 * process and never took it back, so every later row had the stand-in Codex chosen: feature-actions, which looks for one on
 * PATH, was red after `smoke` and green without it, and its log did not show why.
 */
const TOLD = ['GENIE2_CODEX_BINARY', 'GENIE_PAGE_PROBE', 'SMOKE_PROGRAMS'];
const DRIVE_IT = ['no-pty', 'smoke', 'layout'];

describe('what the shared app and its rows are told', () => {
    it('CONTROL: Linux tells it to the command alone', () => {
        for (const row of DRIVE_IT) expect(linuxRow(row)).toMatch(/need_app && GENIE2_CODEX_BINARY="[^"]+" GENIE_PAGE_PROBE=1 .*node scripts\//);
    });

    it('Windows sets none of it for its whole process', () => {
        for (const name of TOLD) expect(windowsPs1, name).not.toMatch(new RegExp(`\\$env:${name}\\s*=`));
        for (const name of TOLD) expect(windowsFunction('Need-App'), name).toMatch(new RegExp(`\\b${name} = `));
    });

    it('the app and each row that drives it are told, and nothing else is', () => {
        expect(windowsFunction('Need-App')).toMatch(/With-AppTold \{[\s\S]*Start-Process/);
        for (const row of DRIVE_IT) expect(windowsFunction(`Row-${row}`), row).toMatch(/Need-App; With-AppTold \{ Run /);
        expect(windowsPs1.match(/With-AppTold \{/g)).toHaveLength(1 + DRIVE_IT.length);
    });

    it.runIf(process.platform === 'win32')('it is there for the command, and as it was before once that is over, also when it fails', () => {
        const body = windowsFunction('With-AppTold');
        expect(body).not.toBe('');
        const dir = mkdtempSync(join(tmpdir(), 'app-told-')), file = join(dir, 'told.ps1');
        try {
            writeFileSync(file, [
                body,
                "$script:AppTold = @{ GENIE2_CODEX_BINARY = 'stub'; GENIE_PAGE_PROBE = '1' }",
                'function Say($at) { "$at=$($env:GENIE2_CODEX_BINARY)|$($env:GENIE_PAGE_PROBE)|$(Test-Path env:GENIE2_CODEX_BINARY)" }',
                "Say 'before'",
                "With-AppTold { Say 'in it' }",
                "Say 'after'",
                "try { With-AppTold { Say 'in one that fails'; throw 'x' } } catch { 'it failed' }",
                "Say 'after it'",
            ].join('\r\n'));
            const { GENIE2_CODEX_BINARY: _codex, ...env } = process.env;
            const said = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', env: { ...env, GENIE_PAGE_PROBE: 'its own' }, windowsHide: true });
            expect(said.trim().split(/\r?\n/)).toEqual([
                'before=|its own|False', 'in it=stub|1|True', 'after=|its own|False',
                'in one that fails=stub|1|True', 'it failed', 'after it=|its own|False',
            ]);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    }, 60_000);
});
