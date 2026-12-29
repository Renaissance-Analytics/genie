import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { entryFor } from '../src/core/entry-mode.js';
import { LAUNCHER_WORDS, QUIT_ARG, QUIT_DATA, launchDecision, protocolLinkIn, restartArgs, secondInstanceAction, wellFormedGenieUrl } from '../src/core/quit-flag.js';
import { genieUrlRoutes } from '../src/core/tynn-sign-in.js';

/**
 * READING A genie:// ADDRESS ON THE COMMAND LINE.
 *
 * A protocol handler hands the client one address as a positional argument, and an address is one thing that brings
 * nothing else. So:
 *  - No address on the command line: nothing changes — --doctor, --show, --host, --quit all work as before.
 *  - An address with nothing but our own words beside it: a well-formed one boots (and opens, if it is one Genie opens
 *    from outside); a made-up one opens nothing.
 *  - An address TOGETHER with any other argument that is not ours: a launch opens nothing; at an open window only the
 *    address counts and the rest is ignored.
 *  - When the launcher starts the client for an address it stands its own word beside it (`--open-window <link>`); that
 *    word is one of ours, so a launcher start reads the same way and boots.
 * The addresses Genie opens from outside, and the launcher's own words beside a link, come from one file shared with the
 * launcher: contracts/link-routes.json.
 */

const EXE = 'C:\\Users\\example\\AppData\\Local\\Programs\\Genie\\Genie.exe';
const CODE = 'aB3'.repeat(21) + 'x'; // 64 letters and digits, the shape Tynn mints
const OAUTH = `genie://oauth/callback?token=${CODE}`;
const WORKSTATION = 'genie://workstation/open?id=abc123';
const SAMPLE: Record<string, string> = { oauth: OAUTH, workstation: WORKSTATION };
// Chromium's own switches, added to a SECOND instance's argv (as in quit-flag.test.ts).
const CHROMIUM = ['--allow-file-access-from-files', '--original-process-start-time=13370000000000000'];
// A word that is not ours — standing in for anything a launch does not put there itself.
const FOREIGN = '--not-one-of-ours';

const routes = JSON.parse(readFileSync(new URL('../contracts/link-routes.json', import.meta.url), 'utf8')) as {
    hostsOpenedFromOutside: string[];
    launcherWordsBesideLink: string[];
};

describe('genieUrlRoutes — the one list, shared with the launcher through contracts/link-routes.json', () => {
    it('is exactly the two hosts the fixture names', () => {
        expect(routes.hostsOpenedFromOutside).toEqual(['oauth', 'workstation']);
    });
    it('routes a valid address for each host in the fixture', () => {
        for (const host of routes.hostsOpenedFromOutside) expect(genieUrlRoutes(SAMPLE[host]!)).toBe(true);
    });
    it('does not route a host the fixture leaves out, nor a callback with no code, nor another scheme', () => {
        expect(genieUrlRoutes('genie://dashboard')).toBe(false);
        expect(genieUrlRoutes('genie://oauth/callback')).toBe(false);
        expect(genieUrlRoutes('genie:x')).toBe(false);
        expect(genieUrlRoutes('https://tynn.ai/')).toBe(false);
    });
});

describe('the launcher\u2019s words beside a link come from the same file, so the two cannot drift', () => {
    it('the client allows exactly the launcher words the fixture names', () => {
        expect(LAUNCHER_WORDS).toEqual(routes.launcherWordsBesideLink);
    });
});

describe('protocolLinkIn — the positional address a protocol handler passed', () => {
    it('finds a genie: address passed positionally, after -- or bare, any case', () => {
        expect(protocolLinkIn([EXE, '--', OAUTH])).toBe(OAUTH);
        expect(protocolLinkIn([EXE, OAUTH])).toBe(OAUTH);
        expect(protocolLinkIn([EXE, '.', WORKSTATION])).toBe(WORKSTATION);
        expect(protocolLinkIn([EXE, '--', 'genie:x'])).toBe('genie:x');
        expect(protocolLinkIn([EXE, '--', 'GENIE://oauth/callback'])).toBe('GENIE://oauth/callback');
    });
    it('is NOT the value of our own --show flag, and null when there is no address', () => {
        expect(protocolLinkIn([EXE, '--show', 'genie://dashboard'])).toBeNull();
        expect(protocolLinkIn([EXE])).toBeNull();
        expect(protocolLinkIn([EXE, '--doctor'])).toBeNull();
        expect(protocolLinkIn([EXE, '--host', 'wss://host.example'])).toBeNull();
    });
});

describe('wellFormedGenieUrl — the genie:// scheme and a host', () => {
    it('accepts an address with a host, rejects one without', () => {
        expect(wellFormedGenieUrl(OAUTH)).toBe(true);
        expect(wellFormedGenieUrl('genie://dashboard')).toBe(true);
        expect(wellFormedGenieUrl('genie:x')).toBe(false);
        expect(wellFormedGenieUrl('https://tynn.ai')).toBe(false);
    });
});

describe('launchDecision — an address is read the same way wherever the launch came from', () => {
    it('boots a launch with no address, unchanged (plain, --doctor, --show, a dev debug port)', () => {
        expect(launchDecision({ argv: [EXE], primary: true })).toEqual({ kind: 'boot' });
        expect(launchDecision({ argv: [EXE, '--doctor'], primary: true })).toEqual({ kind: 'boot' });
        expect(launchDecision({ argv: [EXE, '--show', 'genie://dashboard'], primary: true })).toEqual({ kind: 'boot' });
        expect(launchDecision({ argv: ['/x/electron', '.', '--remote-debugging-port=9222'], primary: true })).toEqual({ kind: 'boot' });
    });
    it('boots a well-formed address with nothing of ours beside it — one it opens, or one it does not', () => {
        expect(launchDecision({ argv: [EXE, '--', OAUTH], primary: true })).toEqual({ kind: 'boot' });
        expect(launchDecision({ argv: [EXE, '--', WORKSTATION], primary: true })).toEqual({ kind: 'boot' });
        expect(launchDecision({ argv: [EXE, '--', 'genie://dashboard'], primary: true })).toEqual({ kind: 'boot' });
    });
    it('takes no display or sandbox word beside an address: no start of ours adds one', () => {
        for (const word of ['--no-sandbox', '--ozone-platform=x11', '.']) expect(launchDecision({ argv: [EXE, word, OAUTH], primary: true }).kind, word).toBe('exit');
    });
    it('a development start may name its app beside the address, and only that', () => {
        expect(launchDecision({ argv: ['/x/electron', '/repo', OAUTH], primary: true, entry: '/repo' })).toEqual({ kind: 'boot' });
        expect(launchDecision({ argv: ['/x/electron', '/repo', OAUTH, FOREIGN], primary: true, entry: '/repo' }).kind).toBe('exit');
    });
    it('Restart starts again without the address, so the new start is not refused', () => {
        const again = restartArgs([EXE, '--', OAUTH], '--hidden');
        expect(again).toEqual(['--hidden']);
        expect(launchDecision({ argv: [EXE, ...again], primary: true })).toEqual({ kind: 'boot' });
        expect(restartArgs([EXE, '--no-sandbox', '--hidden'], '--hidden')).toEqual(['--no-sandbox', '--hidden']);
    });
    it('boots the arguments the launcher itself builds for an address (so a watched client always comes up)', () => {
        // Taken from what the launcher builds, read from the shared file, not a list typed here.
        expect(launchDecision({ argv: [EXE, ...routes.launcherWordsBesideLink, OAUTH], primary: true })).toEqual({ kind: 'boot' });
        expect(launchDecision({ argv: [EXE, ...routes.launcherWordsBesideLink, WORKSTATION], primary: true })).toEqual({ kind: 'boot' });
        // The launcher's word with no address (a plain window) is unaffected — there is no address to read.
        expect(launchDecision({ argv: [EXE, ...routes.launcherWordsBesideLink], primary: true })).toEqual({ kind: 'boot' });
    });
    it('opens nothing when an address arrives with any other argument (with or without --, or beside the launcher word)', () => {
        expect(launchDecision({ argv: [EXE, '--', OAUTH, FOREIGN], primary: true }).kind).toBe('exit');
        expect(launchDecision({ argv: [EXE, OAUTH, FOREIGN], primary: true }).kind).toBe('exit');
        expect(launchDecision({ argv: [EXE, '--', OAUTH, QUIT_ARG], primary: true }).kind).toBe('exit');
        expect(launchDecision({ argv: [EXE, ...routes.launcherWordsBesideLink, OAUTH, FOREIGN], primary: true }).kind).toBe('exit');
    });
    it('opens nothing on a made-up address alone', () => {
        expect(launchDecision({ argv: [EXE, '--', 'genie:x'], primary: true }).kind).toBe('exit');
    });
    it('a second instance never boots (unchanged)', () => {
        expect(launchDecision({ argv: [EXE, '--', OAUTH], primary: false }).kind).toBe('exit');
    });
});

describe('entryFor — with an address present the start is Genie’s own, whatever stands beside it', () => {
    const WORDS = { '--doctor': 'doctor', '--updater': 'updater', '--genie-browser': 'browser' } as const;
    it('takes none of the words that start another part of Genie beside an address, before or after it', () => {
        for (const word of Object.keys(WORDS)) for (const address of [OAUTH, 'genie://dashboard', 'GENIE:x']) {
            expect(entryFor([EXE, '--', address, word]), word).toBe('main');
            expect(entryFor([EXE, word, address]), word).toBe('main');
        }
    });
    it('and that start then opens nothing', () => {
        for (const word of Object.keys(WORDS)) expect(launchDecision({ argv: [EXE, '--', OAUTH, word], primary: true }).kind, word).toBe('exit');
    });
    it('CONTROL: without an address each word starts its own part, a tray page beside it or not; a plain start is Genie', () => {
        for (const [word, part] of Object.entries(WORDS)) {
            expect(entryFor([EXE, word])).toBe(part);
            expect(entryFor(['/x/electron', '/repo', word, '--no-sandbox'])).toBe(part);
            expect(entryFor([EXE, '--show', 'genie://settings', word])).toBe(part);
        }
        for (const plain of [[EXE], [EXE, '--open-window'], [EXE, '--hidden'], [EXE, '-Embedding'], [EXE, '--', OAUTH]]) expect(entryFor(plain)).toBe('main');
    });
});

describe('secondInstanceAction — an address at an open window counts only the address', () => {
    it('opens an address it routes, forwarded with Chromium\u2019s own switches beside it', () => {
        expect(secondInstanceAction([EXE, ...CHROMIUM, OAUTH], null)).toBe('open');
        expect(secondInstanceAction([EXE, ...CHROMIUM, WORKSTATION], null)).toBe('open');
    });
    it('does NOT quit on a --quit that arrives with an address', () => {
        expect(secondInstanceAction([EXE, OAUTH, QUIT_ARG], null)).not.toBe('quit');
        expect(secondInstanceAction([EXE, OAUTH, FOREIGN], null)).not.toBe('quit');
    });
    it('still quits a genuine --quit (QUIT_DATA, no address) and reveals a plain second launch', () => {
        expect(secondInstanceAction([EXE, QUIT_ARG], { ...QUIT_DATA })).toBe('quit');
        expect(secondInstanceAction([EXE, ...CHROMIUM], null)).toBe('reveal');
    });
    it('brings the window forward for a well-formed address it does not route, and ignores a made-up one', () => {
        expect(secondInstanceAction([EXE, 'genie://dashboard'], null)).toBe('reveal');
        expect(secondInstanceAction([EXE, 'genie:x'], null)).toBe('ignore');
    });
});
