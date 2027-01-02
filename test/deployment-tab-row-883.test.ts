import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linuxRow, linuxRows, linuxSh, windowsFunction, windowsPs1, windowsRows } from './helpers/ci-scripts.js';

/*
 * THE DEPLOYMENT TAB IS OPENED IN THE REAL APP BY EVERY FULL GATE, ON LINUX AND ON WINDOWS (Tynn #883). It fails when any part of the
 * window says that it failed to draw: once the chat beside the tab did, and only a picture showed it.
 */
const ROW = 'deployment-tab';
const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8').split('\r\n').join('\n');

describe('the deployment-tab row', () => {
    it('Linux: listed once, after the build, and its own limit ends it before the ceiling does', () => {
        expect(linuxRows.filter((r) => r === ROW)).toHaveLength(1);
        expect(linuxRows.indexOf(ROW)).toBeGreaterThan(linuxRows.indexOf('build'));
        const row = linuxRow(ROW), limit = Number(/timeout (\d+) /.exec(row)?.[1]);
        for (const part of ['need_build', 'need_display', 'need_keyring', `node scripts/${ROW}-cdp.mjs`]) expect(row).toContain(part);
        expect(limit).toBeGreaterThan(0);
        expect(Number(new RegExp(`^\\s*${ROW}\\) echo (\\d+) ;;`, 'm').exec(linuxSh)?.[1])).toBeGreaterThan(limit);
        expect(linuxSh).toMatch(new RegExp(`case " [^"]* ${ROW} [^"]*" in\\n\\s*\\*" \\$name "\\*\\) reap_leftovers`));
    });

    it('Windows: listed once, after the build, with its function and a ceiling', () => {
        expect(windowsRows.filter((r) => r === ROW)).toHaveLength(1);
        expect(windowsRows.indexOf(ROW)).toBeGreaterThan(windowsRows.indexOf('build'));
        expect(windowsFunction(`Row-${ROW}`)).toBe(`function Row-${ROW} { Need-Build; Need-TestMachine; Run '${ROW}-cdp' { node scripts/${ROW}-cdp.mjs } }`);
        expect(Number(new RegExp(`'${ROW}' \\{ return (\\d+) \\}`).exec(windowsPs1)?.[1])).toBeGreaterThanOrEqual(480);
    });

    it('looks for a part that failed to draw at every picture, shows first that it finds one, and that the chat is drawn beside the tab', () => {
        const script = read(`scripts/${ROW}-cdp.mjs`), shot = /async function shot\(name\) \{[^]*?\n {4}\}/.exec(script)?.[0] ?? '';
        expect(shot).toContain('await drawn(name)');
        expect(shot).toContain('await others()');
        for (const part of ["'[data-surface-failed]'", '0-CONTROL-a-part-that-failed-to-draw-is-found', '1b-the-chat-is-drawn-beside-it', '1c-CONTROL-the-name-of-another-provider-is-found', 'offers-laravel-cloud-and-no-other', 'CONTROL-the-same-look-finds-laravel-cloud', 'process.exit(failures.length === 0 ? 0 : 1)']) expect(script).toContain(part);
        // The mark it looks for is the one the window draws.
        expect(read('src/renderer/components/ErrorBoundary.tsx')).toContain('data-surface-failed={surface}');
        // Not skipped on either: nothing in it leaves because of the platform.
        expect(script).not.toMatch(/platform[^\n]*process\.exit/);
    });
});
