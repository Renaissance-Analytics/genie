/**
 * CADDY'S LICENCE GOES WITH CADDY (Tynn #1202). Apache 2.0 asks for a copy of the licence, and of the NOTICE when there is one,
 * with the program. Both come from the archive scripts/fetch-caddy.ts has verified, so they are the ones of that Caddy.
 */
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const LICENCE = 'LICENSE.caddy.txt';
const NOTICE = 'NOTICE.caddy.txt';

/** Whether `dir`, where the fetched Caddy is, has its licence too. */
export const hasCaddyLicence = (dir: string): boolean => existsSync(join(dir, LICENCE));

/** The licence out of the `unpacked` archive, beside the program in `dir`. An archive without one fails the fetch. */
export function keepCaddyLicence(unpacked: string, dir: string): void {
    if (!existsSync(join(unpacked, 'LICENSE'))) throw new Error('Caddy\'s archive has no LICENSE in it');
    copyFileSync(join(unpacked, 'LICENSE'), join(dir, LICENCE));
    rmSync(join(dir, NOTICE), { force: true });
    if (existsSync(join(unpacked, 'NOTICE'))) copyFileSync(join(unpacked, 'NOTICE'), join(dir, NOTICE));
}
