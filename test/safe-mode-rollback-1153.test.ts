import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CLEAN_EXIT_FILE } from '../src/core/safe-mode.js';
import { SafeMode } from '../src/main/safe-mode-host.js';

/*
 * A NEW HOST ENDED BEFORE IT SERVED IS NOT A CRASH OF THE ONE BEFORE IT (Tynn #1153, issue #840). The drained host ended
 * cleanly and said so; the new host took that marker away at its boot and was ended by the launcher 60 s later, so the old
 * host, started again, read a crash and held every agent, process and site down. genie-host now keeps the marker until it
 * serves, signed with its own build: ANOTHER build started after it reads the clean end (an older Genie, which knows nothing
 * of the signature, does too); the SAME build finds a boot of its own that never served, which is a crash as before.
 */
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const T0 = Date.UTC(2026, 11, 21, 23, 30, 0);
const OLD = '2026.12.18-1';
const NEW = '2026.12.18-2';
const boot = (dir: string, build: string | null, at: number, pid: number) => SafeMode.open(dir, { now: () => at, pid, ...(build === null ? {} : { untilServed: build }) });
/** The drained host: it served, had agents, and ended cleanly for an update. */
function drained(): string {
    const dir = mkdtempSync(join(tmpdir(), 'safe-rollback-')); dirs.push(dir);
    const old = boot(dir, OLD, T0, 1);
    old.served();
    old.beat(['a', 'b']);
    old.writeCleanExit('an update is installing');
    return dir;
}

describe('the clean end survives a new host that never served', () => {
    it('the old host started again is not in safe mode', () => {
        const dir = drained();
        expect(boot(dir, NEW, T0 + 1_000, 2).active()).toBe(false);
        expect(boot(dir, OLD, T0 + 61_000, 3).active()).toBe(false);
    });
    it('nor is an old host from before this rule, which reads the marker as it always did', () => {
        const dir = drained();
        boot(dir, NEW, T0 + 1_000, 2);
        expect(JSON.parse(readFileSync(join(dir, CLEAN_EXIT_FILE), 'utf8'))).toMatchObject({ at: T0, reason: 'an update is installing', pid: 1 });
        expect(boot(dir, null, T0 + 61_000, 3).active()).toBe(false);
        expect(existsSync(join(dir, CLEAN_EXIT_FILE))).toBe(false);
    });
});

describe('a crash is still a crash', () => {
    it('once it serves the marker is gone, and a kill after that is safe mode for whichever build comes next', () => {
        const dir = drained();
        const next = boot(dir, NEW, T0 + 1_000, 2);
        next.served();
        expect(existsSync(join(dir, CLEAN_EXIT_FILE))).toBe(false);
        expect(boot(dir, OLD, T0 + 61_000, 3).active()).toBe(true);
    });
    it('the same build again, after a boot of its own that never served, is safe mode', () => {
        const dir = drained();
        boot(dir, NEW, T0 + 1_000, 2);
        const again = boot(dir, NEW, T0 + 61_000, 3);
        expect(again.active()).toBe(true);
        expect(existsSync(join(dir, CLEAN_EXIT_FILE))).toBe(false);
    });
    it('and twice within ten minutes is a crash loop, kept', () => {
        const dir = drained();
        const one = boot(dir, NEW, T0 + 1_000, 2);
        one.served();
        boot(dir, NEW, T0 + 61_000, 3);
        expect(boot(dir, NEW, T0 + 121_000, 4).view()).toMatchObject({ active: true, crashLoop: true });
    });
    it('a host that ends by its own fault before it serves takes the marker with it', () => {
        const dir = drained();
        boot(dir, NEW, T0 + 1_000, 2).endedBeforeServing();
        expect(boot(dir, OLD, T0 + 2_000, 3).active()).toBe(true);
    });
    it('its own clean end is kept, served or not', () => {
        const dir = drained();
        const next = boot(dir, NEW, T0 + 1_000, 2);
        next.writeCleanExit('SIGTERM');
        next.endedBeforeServing();
        expect(boot(dir, NEW, T0 + 2_000, 3).active()).toBe(false);
    });
    it('a crash loop already kept stays kept through a rollback', () => {
        const dir = drained();
        writeFileSync(join(dir, 'safe-mode.json'), JSON.stringify({ uncleanEnds: [T0 - 1], kept: true }));
        boot(dir, NEW, T0 + 1_000, 2);
        expect(boot(dir, OLD, T0 + 61_000, 3).view()).toMatchObject({ active: true, crashLoop: true });
    });
});
