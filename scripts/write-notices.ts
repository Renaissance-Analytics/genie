/**
 * THE LICENCE FILES, WRITTEN FROM THEIR PARTS (Tynn #1202): `npm run write:notices`.
 *
 *   LICENSE                              the licensor's name in Genie's own words (never in the PolyForm text)
 *   NOTICE                               what others made, each with its own licence, whole, and the compliance content's notice
 *   src/core/compliance/content/NOTICE   the compliance content's notice
 *
 * Run it after a change to src/core/licensor.ts, to a licence in NOTICE_PARTS or to the compliance notices.
 * test/licence-files-1202.test.ts and test/compliance-notice-509.test.ts fail until it has been run.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { noticeFile } from '../src/core/compliance/content/notices.js';
import { LICENSOR } from '../src/core/licensor.js';

const COUNCIL = 'src/core/council/vectors/change-council-LICENSE';
const SOUNDS = 'src/renderer/sounds/LICENSE-kenney-cc0.txt';
const FONTS = 'src/renderer/fonts/OFL.txt';
/** The licences others' parts came with, as they came. */
export const NOTICE_PARTS: readonly string[] = [COUNCIL, SOUNDS, FONTS];

const RULE = '='.repeat(72);

/** The NOTICE file at the root. `part` reads a file of the repository. */
export function rootNotice(part: (path: string) => string, licensor = LICENSOR): string {
    const whole = (path: string) => part(path).trim();
    const sections: ReadonlyArray<readonly [string, string]> = [
        ['change-council (MIT)', `The council's test records come from change-council, and its records are written as change-council writes them.\n\n${whole(COUNCIL)}`],
        ['The sounds by Kenney (CC0)', whole(SOUNDS)],
        ['The Geist fonts (SIL Open Font License 1.1)', whole(FONTS)],
        ['Caddy (Apache License 2.0)', 'Genie comes with Caddy, to serve the sites it hosts. Its licence is in\nLICENSE.caddy.txt beside it, in resources/runtime.\nhttps://github.com/caddyserver/caddy'],
        ['Electron and Chromium', 'Genie runs on Electron, which is built on Chromium. Their licences are in\nLICENSE.electron.txt and LICENSES.chromium.html, beside the program.\nhttps://www.electronjs.org'],
        ['Everything else', 'The other packages Genie is made with are listed, each with its licence, in the\nTHIRD-PARTY-NOTICES file beside this one.'],
        ['The compliance content (CC BY 4.0)', noticeFile(licensor).trim()],
    ];
    const intro = "Genie's notices\n\nGenie's own licence is in the LICENSE file beside this one. The parts below stay\nunder their own licences.";
    return `${[intro, ...sections.map(([title, body]) => `${RULE}\n${title}\n${RULE}\n\n${body}`)].join('\n\n')}\n`;
}

const POLYFORM = '# PolyForm Noncommercial License 1.0.0';
const EXCEPTION = 'Exception: the compliance content';

/** LICENSE with `licensor` in place of the name on its copyright line, everywhere but in the PolyForm text. */
export function licenceFor(licence: string, licensor = LICENSOR): string {
    const now = /^Copyright \(c\) \d{4} (.+)$/m.exec(licence)?.[1];
    const from = licence.indexOf(POLYFORM);
    const to = licence.indexOf(EXCEPTION);
    if (!now || from < 0 || to < from) throw new Error('LICENSE is not laid out as it was: no copyright line, or no PolyForm text before the exception');
    const named = (ours: string) => ours.replaceAll(now, () => licensor);
    return named(licence.slice(0, from)) + licence.slice(from, to) + named(licence.slice(to));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    process.chdir(fileURLToPath(new URL('..', import.meta.url)));
    const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
    writeFileSync('LICENSE', licenceFor(read('LICENSE')));
    writeFileSync('src/core/compliance/content/NOTICE', noticeFile());
    writeFileSync('NOTICE', rootNotice(read));
    console.log('LICENSE, NOTICE and src/core/compliance/content/NOTICE are written');
}
