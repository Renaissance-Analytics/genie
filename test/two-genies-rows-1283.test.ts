import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withCodex } from '../scripts/two-genies-relay.mjs';
import { linuxRow, linuxRows, linuxSh, windowsFunction, windowsPs1, windowsRows } from './helpers/ci-scripts.js';

/*
 * THE GATE RUNS EVERY CHECK THAT JOINS TWO REAL GENIES (Tynn #1283). They were run by hand before a release, so a change could
 * break share links with a green gate. Each script that starts two Genies (it imports `twoGenies`) is a row of both CI
 * scripts, by its own name; a new one makes this red until it is one. The phone checks run beside them, on Linux.
 */
const scripts = join(__dirname, '..', 'scripts');
const read = (file: string) => readFileSync(join(scripts, file), 'utf8').replace(/\r\n/g, '\n');
const pairs = readdirSync(scripts).filter((f) => f.endsWith('-cdp.mjs') && /import \{[^}]*\btwoGenies\b[^}]*\} from '\.\/two-genies-relay\.mjs'/.test(read(f))).map((f) => f.slice(0, -'-cdp.mjs'.length));
const phones = ['phone-pages', 'phone-start', 'phone-pinned', 'phone-why'];

/** The seconds after which the script ends itself: its own `NN * 60_000` cap. */
const cap = (row: string) => Number(/\b(\d+) \* 60_000\)\.unref\(\)/.exec(read(`${row}-cdp.mjs`))?.[1] ?? NaN) * 60;
const linuxCeiling = (row: string): number => {
    const body = /\nceiling\(\) \{\n([\s\S]*?)\n\}/.exec(linuxSh)?.[1] ?? '';
    const line = body.split('\n').find((l) => (/^\s*([a-z0-9|-]+)\) echo \d+ ;;/.exec(l)?.[1] ?? '').split('|').includes(row));
    return Number(/echo (\d+)/.exec(line ?? '')?.[1] ?? NaN);
};
const windowsCeiling = (row: string): number => {
    const body = /\nfunction Ceiling\(\[string\]\$name\) \{\n([\s\S]*?)\n\}/.exec(windowsPs1)?.[1] ?? '';
    const line = body.split('\n').find((l) => l.includes(`'${row}'`));
    return Number(/return (\d+)/.exec(line ?? '')?.[1] ?? NaN);
};
const reaped = (/case " ([a-z0-9 -]+) " in\n\s*\*" \$name "\*\) reap_leftovers/.exec(linuxSh)?.[1] ?? '').split(' ');

describe('the readers', () => {
    it('CONTROL: they find the scripts, and the settings of a row that is there', () => {
        expect(pairs.length).toBeGreaterThanOrEqual(18);
        expect(pairs).toContain('full-control');
        expect(pairs).not.toContain('sound-picker');
        // One Genie: it takes two helpers from the same file.
        expect(read('composer-page-cdp.mjs')).toContain("from './two-genies-relay.mjs'");
        expect(pairs).not.toContain('composer-page');
        expect(linuxCeiling('sound-picker')).toBe(300);
        expect(windowsCeiling('sound-picker')).toBe(300);
        expect(reaped).toContain('sound-picker');
        expect(pairs.filter((r) => !(cap(r) >= 600))).toEqual([]);
    });
});

describe('every script that joins two Genies is a row of the gate', () => {
    it('Linux: all of them, once each, and the phone checks', () => {
        expect([...pairs, ...phones].filter((r) => linuxRows.filter((x) => x === r).length !== 1)).toEqual([]);
    });

    it('Windows: all of them, once each', () => {
        expect(pairs.filter((r) => windowsRows.filter((x) => x === r).length !== 1)).toEqual([]);
    });

    it.each(pairs)('%s: its own script, its checks counted, with time to end itself', (row) => {
        const time = Number(new RegExp(`^row_${row}\\(\\) \\{ two_genies (\\d+) ${row} scripts/${row}-cdp\\.mjs; \\}$`).exec(linuxRow(row))?.[1] ?? NaN);
        expect(time).toBeGreaterThan(cap(row));
        expect(linuxCeiling(row)).toBeGreaterThan(time);
        expect(reaped).toContain(row);
        expect(windowsFunction(`Row-${row}`)).toBe(`function Row-${row} { Two-Genies '${row}' 'scripts/${row}-cdp.mjs' }`);
        expect(windowsCeiling(row)).toBeGreaterThan(cap(row));
    });

    it('both go through the counting', () => {
        expect(linuxSh).toMatch(/\ntwo_genies\(\) \{ need_build && need_display && need_keyring && on_display timeout "\$1" node scripts\/ci\/counted-row\.mjs "\$2" node "\$3" "\$OUT\/\$2"; \}\n/);
        expect(windowsFunction('Two-Genies')).toContain('node scripts/ci/counted-row.mjs $name node $file (Join-Path $Out $name)');
    });

    it('the phone checks are counted too, in a home of their own, on the build that is there', () => {
        for (const row of phones) {
            expect(linuxRow(row)).toBe(`row_${row}() { phone_row ${row.slice('phone-'.length)}; }`);
            expect(linuxCeiling(row)).toBeGreaterThan(900);
            expect(reaped).toContain(row);
        }
        const body = /\nphone_row\(\) \{\n([\s\S]*?)\n\}/.exec(linuxSh)?.[1] ?? '';
        expect(body).toMatch(/HOME="\$home"/);
        expect(body).toMatch(/MOBILE_PROOF_BUILT=1 .*timeout 900 node scripts\/ci\/counted-row\.mjs "phone-\$1" bash scripts\/mobile-proof\/run\.sh/);
        expect(read('mobile-proof/run.sh')).toMatch(/if \[ "\$\{MOBILE_PROOF_BUILT:-\}" != 1 \]; then\n\s+npm ci /);
    });

    it('Windows: after everything that packs this folder, whose keyring package they mark', () => {
        const first = Math.min(...pairs.map((r) => windowsRows.indexOf(r)));
        for (const row of ['package', 'package-tracks']) expect(first).toBeGreaterThan(windowsRows.indexOf(row));
    });
});

/*
 * COMPOSER'S PAGE IS ASKED FOR BY NAME: it reads the real getcomposer.org and php.net, so in the full gate it would be as green as
 * they are reachable. Never in the full list, in both scripts, on a PHP that Genie's own installer brings.
 */
describe('composer-page, asked for by name', () => {
    const names = (list: string | undefined) => (list ?? '').replace(/[',]/g, ' ').split(/\s+/).filter(Boolean);
    const linuxByName = names(/\nOPT_IN_ROWS=\(([^)]*)\)/.exec(linuxSh)?.[1]);
    const windowsByName = names(/\n\$OptInRows = @\(([^)]*)\)/.exec(windowsPs1)?.[1]);

    it('CONTROL: the lists of rows asked for by name are found', () => {
        expect(linuxByName).toContain('toolchain-patch');
        expect(windowsByName).toContain('toolchain-patch');
    });

    it('is in both, and in neither full list', () => {
        expect(linuxByName).toContain('composer-page');
        expect(windowsByName).toContain('composer-page');
        expect(linuxRows).not.toContain('composer-page');
        expect(windowsRows).not.toContain('composer-page');
    });

    it('Linux: Genie brings the PHP, one that did not come is a red row, and the checks are counted', () => {
        const body = linuxRow('composer-page');
        const php = Number(/php="\$\(timeout (\d+) npx tsx scripts\/ci\/test-php\.ts "\$dir"\)" \|\| \{ [^\n]*return 1; \}/.exec(body)?.[1] ?? NaN);
        const page = Number(/PATH="\$php:\$PATH" on_display timeout (\d+) node scripts\/ci\/counted-row\.mjs composer-page node scripts\/composer-page-cdp\.mjs "\$OUT\/composer-page"/.exec(body)?.[1] ?? NaN);
        expect(page).toBeGreaterThan(cap('composer-page'));
        expect(linuxCeiling('composer-page')).toBeGreaterThan(php + page);
        expect(reaped).toContain('composer-page');
    });

    it('Windows: the same, with composer.exe built first', () => {
        const body = windowsFunction('Row-composer-page');
        const build = body.indexOf('node scripts/build-win-composer.mjs');
        expect(build).toBeGreaterThan(-1);
        expect(body.indexOf('npx tsx scripts/ci/test-php.ts')).toBeGreaterThan(build);
        expect(body).toMatch(/if \(\$LASTEXITCODE -ne 0\) \{ throw 'no PHP/);
        expect(body).toContain("node scripts/ci/counted-row.mjs 'composer-page' node scripts/composer-page-cdp.mjs (Join-Path $Out 'composer-page')");
        expect(windowsCeiling('composer-page')).toBeGreaterThan(cap('composer-page'));
    });
});

describe('which Codex a Genie of a pair is given', () => {
    // On Windows the rows of one run share an environment, and the row that starts the app leaves its own Codex chosen there.
    const left = { PATH: 'a', GENIE2_CODEX_BINARY: 'left by an earlier row' };
    it('none when the row chooses none, whatever an earlier row left (Tynn #1629)', () => {
        expect(withCodex(left, null, 'stub')).toEqual({ PATH: 'a' });
        expect(left.GENIE2_CODEX_BINARY).toBe('left by an earlier row');
    });
    it('the stand-in, or the one the row names', () => {
        expect(withCodex(left, undefined, 'stub')).toEqual({ PATH: 'a', GENIE2_CODEX_BINARY: 'stub' });
        expect(withCodex({ PATH: 'a' }, 'its own', 'stub')).toEqual({ PATH: 'a', GENIE2_CODEX_BINARY: 'its own' });
    });
});

describe('the stand-in Tynn answers for a share link as tynn.ai does', () => {
    it('a link lasts until its end or until it is cancelled: no row is told of a link for one visit', () => {
        const relay = read('two-genies-relay.mjs');
        expect(relay).toMatch(/share_origin: 'link', session_only: false, access_until: state\.until \?\? null/);
        expect(relay).not.toMatch(/session_only: true/);
        expect(read('shared-listed-cdp.mjs')).toMatch(/g\.state\.until = /);
    });
});
