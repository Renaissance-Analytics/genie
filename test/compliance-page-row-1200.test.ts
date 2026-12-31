import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linuxRow, linuxRows, linuxSh } from './helpers/ci-scripts.js';

/*
 * THE COMPLIANCE PAGE IS OPENED IN THE REAL APP BY EVERY FULL GATE (Tynn #1200): a row of scripts/ci/linux.sh, registered as
 * the other rows are (listed, with its function, its ceiling and its leftovers reaped). What it checks is the script's own.
 */
const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8').replace(/\r\n/g, '\n');

describe('the compliance-page row', () => {
    it('is listed once, after the build it needs, with its function', () => {
        expect(linuxRows.filter((r) => r === 'compliance-page')).toHaveLength(1);
        expect(linuxRows.indexOf('compliance-page')).toBeGreaterThan(linuxRows.indexOf('build'));
        const row = linuxRow('compliance-page');
        expect(row).toContain('node scripts/compliance-page-cdp.mjs');
        for (const need of ['need_build', 'need_display', 'need_keyring']) expect(row).toContain(need);
    });

    it('its own limit ends it before the row\'s ceiling does, and what it leaves is ended', () => {
        const limit = Number(/timeout (\d+) /.exec(linuxRow('compliance-page'))?.[1]);
        const ceiling = Number(/^\s*(?:[\w-]+\|)*compliance-page(?:\|[\w-]+)*\) echo (\d+) ;;/m.exec(linuxSh)?.[1]);
        expect(limit).toBeGreaterThan(0);
        expect(ceiling).toBeGreaterThan(limit);
        expect(linuxSh).toMatch(/case " [^"]* compliance-page [^"]*" in\n\s*\*" \$name "\*\) reap_leftovers/);
    });

    it('it opens the page, answers a question, compares the count, and takes a picture of each', () => {
        const script = read('scripts/compliance-page-cdp.mjs');
        for (const part of ['[data-workspace-tab="compliance"]', '[data-compliance-next] [data-answer="yes"]', 'All questions', '4c-back-where-they-were', 'action:go-compliance', "shot('1-", "shot('2-", "shot('3-", "shot('4-", "shot('5-", "shot('6-", "shot('7-", "shot('8-", "shot('9-", '9b-the-same-guide-is-open-on-return', 'nothing-on-the-page-moved', 'leaves-yes-and-no-free', '10-the-sources-are-one-click-further-and-in-sight', 'process.exit(failures.length === 0 ? 0 : 1)']) expect(script).toContain(part);
    });
});
