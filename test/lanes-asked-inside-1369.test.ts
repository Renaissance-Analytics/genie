import { AsyncLocalStorage } from 'node:async_hooks';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PlaywrightInstaller } from '../src/main/playwright-auto.js';
import { WorkLanes } from '../src/main/work-lanes.js';

/** EVERY PLACE THAT TAKES A LANE (Tynn #1369), so that none is reached from inside another one it may not wait for. */
const MAIN = new URL('../src/main/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, MAIN), 'utf8');

/** How many each file has. Each is asked by work that holds no lane, but for the runtime inside a PHP install: the last lane. */
const PLACES: Readonly<Record<string, number>> = {
    // A window's press, in the features' own lanes: no press is made by another one.
    'features-host.ts': 1,
    // The runtime inside a PHP install; a repair's turn, the security patch's turn and one language after the other, of work that holds none.
    'feature-native-toolchain.ts': 5,
    'toolchain-ops.ts': 3,
    'php-patch-keeper.ts': 1,
    // Where every door to the toolchain meets. A default asks for its language's lane itself: the last one pressed is it (Tynn #1285).
    'toolchain-lanes.ts': 10,
    // Tailscale's install and the keyring's, from a window's press.
    'genie-host.ts': 2,
};

describe('from inside of other work', () => {
    it('an agent started again after its CLI\'s update has its browsers installed: an install of its own', async () => {
        const press = new AsyncLocalStorage<string>(), said: (string | undefined)[] = [], lanes = new WorkLanes(() => { said.push(press.getStore()); });
        const installer = new PlaywrightInstaller({ install: (version) => lanes.run({ lanes: ['playwright'], says: 'the install of Playwright’s browsers', endable: true, run: () => ({ kind: 'installed' as const, version, browsers: [] }) }),
            ready: () => [], enabled: () => true, onInstalled: () => {}, now: () => 0 });
        const came = await press.run('the update', () => lanes.run({ lanes: ['tool claude-code'], says: 'the update of Claude Code', run: () => { said.length = 0; return installer.ensure('1.65.1'); } }));
        expect(came).toMatchObject({ kind: 'installed', version: '1.65.1' });
        // The update's card does not wait for it, and its Stop is not that one's.
        expect(said.slice(0, 2)).toEqual([undefined, undefined]);
    });
    it('the places that take a lane: a new one is written here, with what it may be inside of', () => {
        const TAKES = /(?:\blanes\??|toolLanes)\.run\(|\binLane\(|\bports\.turn\(|(?<!function )\beachLanguage(?:<\w+>)?\(/g;
        const found = Object.fromEntries(readdirSync(MAIN).filter((file) => file.endsWith('.ts') && file !== 'work-lanes.ts').flatMap((file) => { const n = read(file).match(TAKES)?.length ?? 0; return n > 0 ? [[file, n]] : []; }));
        expect(found).toEqual(PLACES);
    });
    it('the toolchain\'s parts call each other as they are, never through its lanes', () => {
        const native = read('feature-native-toolchain.ts');
        expect(native.match(/\blaneToolchain\(/g)).toHaveLength(1);
        expect(native).toContain('return lanes ? laneToolchain(toolchain, lanes, process.platform as Platform) : toolchain;');
        expect(native.match(/\binLane\([^,]*,/g)).toEqual(['inLane(langLane(lang),', 'inLane(PACKAGES,', "inLane(langLane('php'),"]);
    });
});

describe('the spawn host is never older than the host that asks it', () => {
    it('genie-host starts its own, from its own folder, and it ends with the host: none is taken over', () => {
        const host = read('genie-host.ts');
        expect(host.match(/\bstartSpawnRelay\(\{/g)).toHaveLength(1);
        expect(host).toMatch(/startSpawnRelay\(\{\s*entry: process\.env\.GENIE_SPAWN_HOST_ENTRY[^\n]*: join\(dirname\(fileURLToPath\(import\.meta\.url\)\), 'spawn-host\.js'\)/);
        expect(read('spawn-host-protocol.ts')).toContain("proc.on('disconnect', () => listener('the parent disconnected'))");
    });
});
