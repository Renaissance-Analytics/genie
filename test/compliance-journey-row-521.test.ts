import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reviewRefusal } from '../src/core/compliance/review-rules.js';
import { linuxRow, linuxRows, linuxSh, windowsFunction, windowsPs1, windowsRows } from './helpers/ci-scripts.js';

/*
 * THE COMPLIANCE JOURNEY RUNS IN THE REAL APP IN EVERY FULL GATE, ON LINUX AND ON WINDOWS (Tynn #521): a row of both CI
 * scripts, registered as the others are. What it checks is the script's own; what must not go missing from it is here.
 */
const ROW = 'compliance-journey';
const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8').split('\r\n').join('\n');

describe('the compliance-journey row', () => {
    it('Linux: listed once, after the build, with its function', () => {
        expect(linuxRows.filter((r) => r === ROW)).toHaveLength(1);
        expect(linuxRows.indexOf(ROW)).toBeGreaterThan(linuxRows.indexOf('build'));
        const row = linuxRow(ROW);
        for (const part of ['need_build', 'need_display', 'need_keyring', `node scripts/${ROW}-cdp.mjs`]) expect(row).toContain(part);
    });

    it('Linux: its own limit ends it before the ceiling does, and what it leaves is ended', () => {
        const limit = Number(/timeout (\d+) /.exec(linuxRow(ROW))?.[1]);
        const ceiling = Number(new RegExp(`^\\s*(?:[a-z-]+\\|)*${ROW}(?:\\|[a-z-]+)*\\) echo (\\d+) ;;`, 'm').exec(linuxSh)?.[1]);
        expect(limit).toBeGreaterThan(0);
        expect(ceiling).toBeGreaterThan(limit);
        expect(linuxSh).toMatch(new RegExp(`case " [^"]* ${ROW} [^"]*" in\\n\\s*\\*" \\$name "\\*\\) reap_leftovers`));
    });

    it('Windows: listed once, after the build, with its function and a ceiling', () => {
        expect(windowsRows.filter((r) => r === ROW)).toHaveLength(1);
        expect(windowsRows.indexOf(ROW)).toBeGreaterThan(windowsRows.indexOf('build'));
        expect(windowsFunction(`Row-${ROW}`)).toBe(`function Row-${ROW} { Need-Build; Need-TestMachine; Run '${ROW}-cdp' { node scripts/${ROW}-cdp.mjs } }`);
        const ceiling = Number(new RegExp(`'${ROW}'[^\\n]*\\{ return (\\d+) \\}`).exec(windowsPs1)?.[1]);
        expect(ceiling).toBeGreaterThanOrEqual(480);
    });

    it('stands beside a row the gate has in its screens jobs, so it lands there on both (scripts/azure/gate.sh places it with the row before it)', () => {
        expect(linuxRows[linuxRows.indexOf(ROW) - 1]).toBe('council-notices');
        expect(windowsRows[windowsRows.indexOf(ROW) - 1]).toBe('dashboard-notices');
    });

    it('it runs all four Flows from the page, starts one through the tool over MCP, and answers the warning both ways', () => {
        const script = read(`scripts/${ROW}-cdp.mjs`);
        for (const flow of ['which-obligations-apply', 'repo-gap-review', 'evidence-plan', 'customer-questionnaire']) expect(script).toContain(`'builtin:${flow}'`);
        for (const part of ["'tools/call'", "action: 'run'", "answerWaiting('drop')", "answerWaiting('ignore')", 'process.exit(failures.length === 0 ? 0 : 1)']) expect(script).toContain(part);
        // Not skipped on either: nothing in it leaves because of the platform.
        expect(script).not.toMatch(/platform[^\n]*process\.exit/);
    });

    it('its agents are ones Genie gives a review: on Windows a stand-in Claude Code, for Codex gets none there', () => {
        const script = read(`scripts/${ROW}-cdp.mjs`);
        expect([reviewRefusal('claude', 'win32', []), reviewRefusal('codex', 'linux', [])]).toEqual([null, null]);
        expect(reviewRefusal('codex', 'win32', [])).not.toBeNull();
        expect(script).toContain("provider: WIN ? 'claude' : 'codex'");
        expect(script).toContain("GENIE2_CLAUDE_BINARY: join(ROOT, 'scripts', 'stub-claude-review.mjs')");
    });
});
