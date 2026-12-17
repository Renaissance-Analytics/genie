import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findSplicedEvaluations } from '../scripts/ci/cdp-code-strings.mjs';

/*
 * NO SCRIPT BUILDS PAGE CODE FROM VALUES (code scanning, js/bad-code-sanitization: alerts #177, #180-#197, #206). A CDP
 * row that pastes a value into the text it evaluates, `cdp.evaluate(`...${JSON.stringify(sel)}...`)`, raises an alert
 * on GitHub every time a new row copies the pattern. scripts/cdp-call.mjs passes values as arguments instead
 * (`cdp.evaluate((sel) => ..., SELECTOR)`). This guard fails on any scripts/**\/*.mjs that builds one.
 *
 * LEGACY holds the rows that still did on the day the guard landed, with their count. The count may only go DOWN: a
 * new row starts at zero, and a row on the list may not add one. Move a row to callFunction when you next touch it,
 * and lower (or delete) its number here.
 */
const LEGACY = new Map<string, number>([
    ['agent-key-no-window-cdp.mjs', 1],
    ['agent-never-minted-cdp.mjs', 1],
    ['agent-reads-measure.mjs', 14],
    ['agent-reads-probes.mjs', 1],
    ['agents-hold-no-pty-cdp.mjs', 9],
    ['browser-process-cdp.mjs', 4],
    ['chat-drafts-cdp.mjs', 1],
    ['claude-accounts-cdp.mjs', 15],
    ['cli-drain-real-cdp.mjs', 6],
    ['comms-arcs-proof.mjs', 3],
    ['crash-cdp-lib.mjs', 6],
    ['device-link-cdp.mjs', 4],
    ['esc-unsend-cdp.mjs', 6],
    ['files-content-cdp.mjs', 3],
    ['files-watch-cdp.mjs', 1],
    ['ftq-survives-restart-cdp.mjs', 8],
    ['gapp-open-cdp.mjs', 2],
    ['github-live-cdp.mjs', 3],
    ['hang-cdp.mjs', 2],
    ['keyring-card-cdp.mjs', 1],
    ['launcher-launch-check.mjs', 1],
    ['launcher-row-lib.mjs', 1],
    ['launcher-setup-cdp.mjs', 1],
    ['launcher-updates-row.mjs', 10],
    ['limit-hold-cdp.mjs', 15],
    ['local-door-cdp.mjs', 34],
    ['mcp-shots-cdp.mjs', 3],
    ['migrate-single-install-row.mjs', 1],
    ['one-bar-proof.mjs', 6],
    ['perf-lag/memory-soak-cdp.mjs', 3],
    ['php-live-shots-cdp.mjs', 15],
    ['plan-popover-cdp.mjs', 9],
    ['probe-1032-frames.mjs', 1],
    ['question-maximize-cdp.mjs', 5],
    ['quit-keeps-host-cdp.mjs', 10],
    ['renderer-crash-cdp.mjs', 1],
    ['safe-mode-cdp.mjs', 6],
    ['site-panel-cdp.mjs', 11],
    ['smoke-cdp.mjs', 73],
    ['sound-cues-cdp.mjs', 7],
    ['sound-picker-cdp.mjs', 23],
    ['toolchain-shots-cdp.mjs', 8],
    ['trust-step-cdp.mjs', 11],
    ['ui-lag-cdp.mjs', 14],
    ['update-cdp.mjs', 5],
    ['upgrade-acceptance-cdp.mjs', 1],
    ['upgrade-acceptance-mint-cdp.mjs', 3],
    ['usage-on-switch-cdp.mjs', 25],
]);

const SCRIPTS = fileURLToPath(new URL('../scripts/', import.meta.url));
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : walk(path);
    return name.endsWith('.mjs') ? [path] : [];
});

describe('the scanner finds page code built from values', () => {
    it('a value pasted into evaluate, an expression, a polled check or a serialized page-code constant is found', () => {
        const src = [
            'await cdp.evaluate(`document.querySelector(${JSON.stringify(sel)})`);',
            "await page.evaluate(`window.location.hash = '#genie://agent/${id}'; true`);",
            "await send('Runtime.evaluate', { expression: `window.genieTest.agentDetail(${id})` });",
            "await waitFor(c, `Boolean(document.querySelector('[data-a=\"${ID}\"]'))`, 5_000);",
            'const reach = `(() => { const el = document.querySelector(${JSON.stringify(CHIP)}); return Boolean(el); })()`;',
        ].join('\n');
        expect(findSplicedEvaluations(src).map((f: { line: number }) => f.line)).toEqual([1, 2, 3, 4, 5]);
    });
    it('arguments, fixed code text, labels and logs are not', () => {
        const src = [
            'await cdp.evaluate((sel) => Boolean(document.querySelector(sel)), SEL);',
            "await cdp.evaluate(`window.location.hash = '#genie://settings'; true`);",
            "await waitFor(`${a.name}'s session`, [(id) => window.genieTest.agentDetail(id), a.id], 60_000);",
            'console.log(`  seen: ${JSON.stringify(seen)}`);',
            "const re = /`${x}`/; const q = '`${y}`'; // evaluate(`${z}`)",
        ].join('\n');
        expect(findSplicedEvaluations(src)).toEqual([]);
    });
});

describe('no script builds page code from values (the legacy rows may only go down)', () => {
    const counts = new Map(walk(SCRIPTS).map((path) => [relative(SCRIPTS, path).replaceAll('\\', '/'), findSplicedEvaluations(readFileSync(path, 'utf8'))]));
    it('every script is at or under its count (zero for any script not listed)', () => {
        const over = [...counts].filter(([name, found]) => found.length > (LEGACY.get(name) ?? 0))
            .map(([name, found]) => `${name}: ${found.length} (allowed ${LEGACY.get(name) ?? 0}) at ${found.map((f: { line: number; text: string }) => `${f.line}: ${f.text}`).join(' | ')}`);
        expect(over).toEqual([]);
    });
    it('CONTROL: the scanner reads the legacy rows it lists (a scanner that finds nothing would pass everything)', () => {
        expect([...LEGACY].filter(([name, n]) => (counts.get(name)?.length ?? 0) > 0 && n > 0).length).toBeGreaterThan(10);
    });
});
