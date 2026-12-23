import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasCaddyLicence, keepCaddyLicence } from '../scripts/caddy-licence.js';

/** CADDY'S LICENCE GOES WITH CADDY (Tynn #1202): Apache 2.0 asks for a copy of the licence, not its address. */
let dir: string;
let unpacked: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'caddy-licence-')); unpacked = join(dir, 'unpacked'); mkdirSync(unpacked); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('fetching Caddy', () => {
    it('keeps the licence from the verified archive, and a NOTICE when Caddy has one', () => {
        expect(hasCaddyLicence(dir)).toBe(false);
        writeFileSync(join(unpacked, 'LICENSE'), 'Apache License');
        keepCaddyLicence(unpacked, dir);
        expect(hasCaddyLicence(dir)).toBe(true);
        expect(readFileSync(join(dir, 'LICENSE.caddy.txt'), 'utf8')).toBe('Apache License');
        expect(existsSync(join(dir, 'NOTICE.caddy.txt'))).toBe(false);
        writeFileSync(join(unpacked, 'NOTICE'), 'Caddy');
        keepCaddyLicence(unpacked, dir);
        expect(readFileSync(join(dir, 'NOTICE.caddy.txt'), 'utf8')).toBe('Caddy');
    });

    it('fails on an archive with no licence in it', () => {
        expect(() => keepCaddyLicence(unpacked, dir)).toThrow(/LICENSE/);
    });

    it('a Caddy fetched before without its licence is fetched again', () => {
        const script = readFileSync('scripts/fetch-caddy.ts', 'utf8');
        expect(script).toContain('if (existsSync(outBin) && hasCaddyLicence(outDir)) {');
        expect(script).toContain('keepCaddyLicence(unpacked, outDir);');
    });
});
