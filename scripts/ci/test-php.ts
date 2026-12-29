/**
 * A PHP FOR A ROW THAT NEEDS ONE (Tynn #1283): the newest 8.4 php.net has now, installed by Genie's own installer (Windows: php.net's
 * build; Linux: made from its source, some minutes) into the folder it is given. On stdout there is one line, the folder to put on the
 * PATH; what it does goes to stderr. Exit 1, saying why, when there is none. Test machines only.
 *
 *   npx tsx scripts/ci/test-php.ts <empty folder>
 */
import { mkdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { catalogVersions } from '../../src/core/php-releases.js';
import { PhpReleaseFeed } from '../../src/main/php-release-feed.js';
import { httpFetchOver, installPhpVersion, nodePhpVersionsFs } from '../../src/main/php-versions.js';
import { execFileRunner } from '../../src/main/toolchain-runner.js';

const say = (what: string): void => { console.error(`test-php: ${what}`); };

async function main(folder: string | undefined): Promise<number> {
    const platform = process.platform;
    if (process.env['GENIE_TEST_MACHINE'] !== '1' || !folder) { say('refusing: it needs a folder, on a test machine (GENIE_TEST_MACHINE=1)'); return 2; }
    if (platform !== 'win32' && platform !== 'linux') { say(`no PHP for ${platform}`); return 1; }
    const root = resolve(folder);
    mkdirSync(root, { recursive: true });
    const net = httpFetchOver(fetch);
    // Asked of php.net, as Genie asks at its start: the list it was built with is out of date the day a newer patch comes.
    const offered = catalogVersions(await new PhpReleaseFeed({ platform, fetchText: net.text, now: Date.now, timeoutMs: 60_000 }).refresh());
    const version = offered.find((v) => v.startsWith('8.4.'));
    if (!version) { say(`php.net offers no PHP 8.4: ${offered.join(', ')}`); return 1; }
    const began = Date.now();
    const php = await installPhpVersion(version, true, {
        platform, root, fs: nodePhpVersionsFs(), fetchBytes: net.bytes, fetchText: net.text, cpus: availableParallelism(),
        run: (bin, args) => execFileRunner(bin, args, { timeoutMs: 30 * 60_000 }),
        progress: (step) => { if (step) say(step); },
    });
    if (php.kind !== 'installed') { say(`PHP ${version} did not come: ${JSON.stringify(php)}`); return 1; }
    say(`PHP ${version} in ${Math.round((Date.now() - began) / 1000)} s`);
    console.log(php.dir);
    return 0;
}

process.exitCode = await main(process.argv[2]);
