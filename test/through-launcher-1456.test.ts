import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENGINE_PROTOCOL } from '../src/core/engine-protocol.js';
import { openedPastTheLauncher, programForLinks } from '../src/core/launcher-link.js';
import { moreThanAnAddress } from '../src/core/quit-flag.js';
import type { LineTransport } from '../src/core/line-transport.js';
import { launcherOwnsHost, launcherProgram, type LauncherPlacePorts } from '../src/main/launcher-place.js';
import { legacyLinkToHost } from '../src/main/legacy-host-start.js';
import { handedArgs, openThroughLauncher } from '../src/main/through-launcher.js';

/*
 * GENIE OPENED PAST ITS LAUNCHER (Tynn #1456). The Start menu's Genie, a genie:// link and a pressed notice start the
 * client's own program, with no launcher behind it. Such a window starts the launcher and leaves the rest to it; and
 * whatever starts a window, one that no launcher started never stops, ends or starts a host where a launcher looks after it.
 */
const CLIENT = 'C:\\Users\\a b\\AppData\\Local\\Genie\\client\\2026.12.23-5\\genie-client.exe';
const PLACE = 'C:\\Users\\a b\\AppData\\Local\\Programs\\Genie\\Genie.exe';
const TREE = 'C:\\work\\genie\\node_modules\\electron\\dist\\electron.exe';
const slashes = (p: string) => p.replace(/\\/g, '/');

function place(over: Partial<LauncherPlacePorts> & { files?: Record<string, string>; there?: string[] } = {}): LauncherPlacePorts {
    const { files = {}, there = [], ...ports } = over;
    const here = there.map(slashes);
    return {
        runtimeDir: '/rt', execPath: TREE, platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\a b\\AppData\\Local' }, home: 'C:\\Users\\a b',
        read: (f) => files[slashes(f)] ?? null, exists: (f) => here.includes(slashes(f)), alive: (pid) => pid === 7,
        ...ports,
    };
}
const launcherJson = (over: Record<string, unknown> = {}) => JSON.stringify({ pid: 99, endpoint: 'p', build: '2026.12.23-5', schema: '2026.11.25', ...over });
const host = (build: string, pid = 7) => ({ pid, endpoint: 'p', protocol: ENGINE_PROTOCOL, build, startedAt: 1 });

describe('a window opened past the launcher', () => {
    it('is one that runs from the client’s own folder and was not told a launcher', () => {
        expect(openedPastTheLauncher(CLIENT, {})).toBe(true);
        expect(openedPastTheLauncher('/home/a/.local/share/genie/client/2026.12.23-5/genie-client', {})).toBe(true);
        expect(openedPastTheLauncher(CLIENT, { GENIE_LAUNCHER_EXE: 'Genie.exe' })).toBe(true);
    });

    it('is not one the launcher started, a development tree or a Genie of one program', () => {
        expect(openedPastTheLauncher(CLIENT, { GENIE_LAUNCHER_EXE: PLACE })).toBe(false);
        expect(openedPastTheLauncher(TREE, {})).toBe(false);
        expect(openedPastTheLauncher(PLACE, {})).toBe(false);
    });

    it('the entry sends it to the launcher before Genie’s window loads; the quit, the doctor and the browser go their own way', () => {
        const entry = readFileSync('src/main/entry.ts', 'utf8');
        expect(entry).toContain("entry === 'main' && !asksToQuit(process.argv) && openedPastTheLauncher(process.execPath, process.env)");
        const handed = entry.indexOf("import('./through-launcher-process.js')");
        expect(handed).toBeGreaterThan(-1);
        expect(handed).toBeLessThan(entry.indexOf("import('./main.js')"));
    });
});

describe('the program a genie:// link starts', () => {
    const above = 'C:/Users/a b/AppData/Local/Genie/client/genie-client.exe';
    it('is the one above the client’s builds, which an update never removes', () => {
        expect(slashes(programForLinks(CLIENT, 'win32', (f) => slashes(f) === above) ?? '')).toBe(above);
        const main = readFileSync('src/main/main.ts', 'utf8');
        expect(main).toContain('programForLinks(process.execPath, process.platform, existsSync)');
    });

    it('is this program where there is none, and wherever nothing names a client build', () => {
        expect(programForLinks(CLIENT, 'win32', () => false)).toBeNull();
        expect(programForLinks(TREE, 'win32', () => true)).toBeNull();
        expect(programForLinks('/home/a/.local/share/genie/client/2026.12.23-5/genie-client', 'linux', () => true)).toBeNull();
    });
});

describe('where the launcher is', () => {
    it('as its own record says', () => {
        const own = 'D:\\Programs\\Genie\\Genie.exe';
        expect(launcherProgram(place({ files: { '/rt/launcher.json': launcherJson({ exe: own }) }, there: [own, PLACE] }))).toBe(own);
    });

    it('where it is installed, when an older launcher left no word of it', () => {
        expect(slashes(launcherProgram(place({ files: { '/rt/launcher.json': launcherJson() }, there: [PLACE] })) ?? '')).toBe(slashes(PLACE));
        expect(slashes(launcherProgram(place({ platform: 'linux', home: '/home/a', env: {}, there: ['/home/a/.local/bin/genie'] })) ?? '')).toBe('/home/a/.local/bin/genie');
    });

    it('only a launcher, only by its whole path, only when it is there', () => {
        const files = (exe: unknown) => ({ '/rt/launcher.json': launcherJson({ exe }) });
        // CONTROL: the same record, whole, named as the launcher and there.
        expect(launcherProgram(place({ files: files('C:\\x\\Genie.exe'), there: ['C:\\x\\Genie.exe'] }))).toBe('C:\\x\\Genie.exe');
        expect(launcherProgram(place({ files: files('Genie.exe'), there: ['Genie.exe'] }))).toBeNull();
        expect(launcherProgram(place({ files: files('C:\\x\\other.exe'), there: ['C:\\x\\other.exe'] }))).toBeNull();
        expect(launcherProgram(place({ files: files('C:\\x\\Genie.exe'), there: [] }))).toBeNull();
        expect(launcherProgram(place({ files: { '/rt/launcher.json': 'not json' } }))).toBeNull();
    });
});

describe('an address with more beside it, and no launcher behind it', () => {
    const link = 'genie://workstation/open?id=1';
    it('is one that opens nothing, whatever the word and wherever it stands', () => {
        for (const argv of [['--', link, '--open-window'], [link, '--host', 'relay:abc'], ['--quit', link], ['--', link, '--doctor'], ['--show', 'genie://settings', link], ['--', link, `${link}2`], ['--', 'genie:x', 'y']]) {
            expect(moreThanAnAddress([CLIENT, ...argv]), argv.join(' ')).toBe(true);
        }
    });
    it('CONTROL: an address alone, and every start without one, is not', () => {
        for (const argv of [['--', link], [link], [], ['--open-window'], ['-Embedding'], ['--quit'], ['--doctor'], ['--host', 'relay:abc'], ['--show', 'genie://settings'], ['--hidden', '--no-sandbox']]) {
            expect(moreThanAnAddress([CLIENT, ...argv]), argv.join(' ')).toBe(false);
        }
    });
    it('is read before the launcher is started and before an open window is asked', () => {
        const entry = readFileSync('src/main/entry.ts', 'utf8');
        const refused = entry.indexOf("openedPastTheLauncher(process.execPath, process.env) && moreThanAnAddress(process.argv)) {");
        expect(refused).toBeGreaterThan(0);
        expect(entry.slice(refused, entry.indexOf('} else', refused))).toContain('app.exit(0);');
        for (const later of ["import('./through-launcher-process.js')", "import('./main.js')"]) expect(entry.indexOf(later), later).toBeGreaterThan(refused);
    });
});

describe('what is handed to it', () => {
    it('a genie:// link, another computer’s host and a page of the tray; nothing else', () => {
        expect(handedArgs([CLIENT, 'genie://workstation/open?id=1'])).toEqual(['open', '--url', 'genie://workstation/open?id=1']);
        expect(handedArgs([CLIENT, '--host', 'relay:abc'])).toEqual(['open', '--host', 'relay:abc']);
        expect(handedArgs([CLIENT, '--show', 'genie://settings'])).toEqual(['open', '--show', 'genie://settings']);
        expect(handedArgs([CLIENT, '--remote-debugging-port=1', '-Embedding', 'C:\\x.js'])).toEqual([]);
        expect(handedArgs([CLIENT, '--host', 'file:///x'])).toEqual([]);
    });

    it('with a link nothing else is handed on: a link comes from outside, and what stands beside it may be its own', () => {
        const link = 'genie://workstation/open?id=1';
        expect(handedArgs([CLIENT, link, '--host', 'relay:abc'])).toEqual(['open', '--url', link]);
        expect(handedArgs([CLIENT, '--show', 'genie://settings', link, '--host', 'relay:abc'])).toEqual(['open', '--url', link]);
        // Written in capitals or without its slashes it is no link Genie takes: Genie opens, and nothing else.
        expect(handedArgs([CLIENT, 'GENIE://x', '--host', 'relay:abc'])).toEqual([]);
        expect(handedArgs([CLIENT, 'genie:x', '--host', 'relay:abc'])).toEqual([]);
        // CONTROL: the same host with no link beside it.
        expect(handedArgs([CLIENT, '--host', 'relay:abc'])).toEqual(['open', '--host', 'relay:abc']);
    });
});

describe('opening through it', () => {
    function run(answers: (number | 'running' | 'failed')[], program: string | null = PLACE) {
        const started: string[][] = [];
        const start = async (exe: string, args: readonly string[]) => { started.push([exe, ...args]); return answers[started.length - 1] ?? 'failed'; };
        return { started, ports: { program: () => program, log: () => {}, start } };
    }

    it('starts it once, with nothing to say when nothing was asked', async () => {
        for (const answer of [0, 'running'] as const) {
            const r = run([answer]);
            expect(await openThroughLauncher(r.ports, [CLIENT])).toBeNull();
            expect(r.started).toEqual([[PLACE]]);
        }
    });

    it('hands the address over', async () => {
        const r = run([0]);
        expect(await openThroughLauncher(r.ports, [CLIENT, 'genie://workstation/open?id=1'])).toBeNull();
        expect(r.started).toEqual([[PLACE, 'open', '--url', 'genie://workstation/open?id=1']]);
    });

    it('an older launcher that does not know what it is asked still opens Genie', async () => {
        const r = run([125, 0]);
        expect(await openThroughLauncher(r.ports, [CLIENT, 'genie://workstation/open?id=1'])).toBeNull();
        expect(r.started).toEqual([[PLACE, 'open', '--url', 'genie://workstation/open?id=1'], [PLACE]]);
    });

    it('CONTROL: the entry’s own address, a shortcut’s own word with no address, a notice, a host and a page of the tray still start it', async () => {
        const link = 'genie://workstation/open?id=1';
        for (const [argv, asked] of [
            [['--', link], ['open', '--url', link]], [[], []], [['--open-window'], []], [['-Embedding'], []],
            [['--host', 'relay:abc'], ['open', '--host', 'relay:abc']], [['--show', 'genie://settings'], ['open', '--show', 'genie://settings']],
        ] as const) {
            const r = run([0]);
            expect(await openThroughLauncher(r.ports, [CLIENT, ...argv])).toBeNull();
            expect(r.started, argv.join(' ')).toEqual([[PLACE, ...asked]]);
        }
    });

    it('says so when it is not there, cannot start or ends with an error', async () => {
        const gone = run([], null);
        expect(await openThroughLauncher(gone.ports, [CLIENT])).toBe('Genie’s launcher is not on this computer. Run Genie’s installer again.');
        expect(gone.started).toEqual([]);
        expect(await openThroughLauncher(run(['failed']).ports, [CLIENT])).toMatch(/could not be started/);
        expect(await openThroughLauncher(run([125]).ports, [CLIENT])).toMatch(/could not open Genie/);
    });
});

describe('a host the launcher looks after', () => {
    it('is one of a launcher’s build, one beside an installed or a running launcher, and any for the client’s own program', () => {
        expect(launcherOwnsHost(place(), host('2026.12.23-5'))).toBe(true);
        expect(launcherOwnsHost(place({ files: { '/rt/launcher.json': launcherJson({ pid: 7 }) } }), null)).toBe(true);
        expect(launcherOwnsHost(place({ files: { '/rt/launcher.json': launcherJson() }, there: [PLACE] }), null)).toBe(true);
        expect(launcherOwnsHost(place({ execPath: CLIENT }), null)).toBe(true);
    });

    it('is not a development tree’s: no launcher here, or only the record of one that is gone', () => {
        expect(launcherOwnsHost(place(), null)).toBe(false);
        expect(launcherOwnsHost(place(), host('2.0.0-beta.70+0123456789ab'))).toBe(false);
        expect(launcherOwnsHost(place(), host('2026.12.23-5', 12))).toBe(false);
        expect(launcherOwnsHost(place({ files: { '/rt/launcher.json': launcherJson() } }), null)).toBe(false);
        // A launcher is installed on this computer, and never ran in this tree's own data folder.
        expect(launcherOwnsHost(place({ there: [PLACE] }), null)).toBe(false);
    });
});

describe('the old start path keeps its hands off it', () => {
    const transport = (): LineTransport => ({ send: () => {}, onMessage: () => () => {}, onClose: () => () => {}, close: () => {}, trusted: () => {} });
    async function open(files: Record<string, string>, connectTo: () => Promise<LineTransport> = async () => transport()) {
        const did: string[] = [];
        let t = 0;
        const link = await legacyLinkToHost({
            runtimeDir: '/rt', logsDir: '/logs', build: '2.0.0-beta.70', hostScript: 'host.js', execPath: 'electron', genieHome: '/g', env: {},
            alive: (pid) => pid === 7, readFile: (f) => files[slashes(f)] ?? null, sleep: async () => { t += 100; }, now: () => t, startTimeoutMs: 1000, connectTo,
            askShutdown: async () => { did.push('asked to stop'); }, kill: () => { did.push('ended'); }, spawnHost: () => { did.push('started'); return null; },
        }).catch((e: unknown) => String(e));
        return { did, link };
    }
    const running = (build: string) => ({ '/rt/host.json': JSON.stringify(host(build)), '/rt/host.token': 't' });

    it('CONTROL: a host of another development build is still replaced', async () => {
        expect((await open(running('2.0.0-beta.69+aaaaaaaaaaaa'))).did).toEqual(['asked to stop', 'ended', 'started']);
    });

    it('a running host of the launcher’s is linked to: not asked to stop, not ended, none started', async () => {
        const r = await open(running('2026.12.23-5'));
        expect(r.did).toEqual([]);
        expect(r.link).toMatchObject({ how: 'adopted', record: { pid: 7, build: '2026.12.23-5' } });
    });

    it('one that does not answer is not ended, and none is started', async () => {
        const r = await open(running('2026.12.23-5'), async () => { throw new Error('busy'); });
        expect(r.did).toEqual([]);
        expect(r.link).toMatch(/launcher starts/);
    });

    it('with a running launcher and no host, none is started: the launcher does that', async () => {
        const r = await open({ '/rt/launcher.json': launcherJson({ pid: 7 }) });
        expect(r.did).toEqual([]);
        expect(r.link).toMatch(/launcher starts/);
    });
});
