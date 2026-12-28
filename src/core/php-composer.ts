import { posix, win32 } from 'node:path';
import { compareVersions } from './toolchain.js';

/**
 * COMPOSER, INSTALLED AND KEPT NEW BY GENIE (Tynn #1396): the pure half. Everything of it is under `<toolchain>/composer`:
 *
 * - `versions/<version>/composer.phar`: getcomposer.org's file, unchanged;
 * - `current.txt`: which of them `composer` is, the newest one known, and its checksum. An update writes this one small file;
 * - `bin`: on the PATH of everything Genie starts, from the first start on. `composer` (Linux) or `composer.exe` and `composer.php`
 *   (Windows). They stay where they are, so a program started before an update has the new Composer after it.
 */
export interface ComposerCurrent {
    readonly version: string;
    /** The newest one this machine's PHP can run, when Genie last looked. */
    readonly newest: string;
    readonly sha256: string;
}

/** An old `alias composer=…` in a startup file of the person's: it goes past whatever `composer` is on the PATH. */
export interface ComposerAlias {
    readonly file: string;
    /** From 1. */
    readonly line: number;
    readonly text: string;
    /** Where the file as it was goes, before the line is taken out. */
    readonly copy: string;
    /** False: the line does something else too, or stands inside a condition, and is the person's to change. */
    readonly removable: boolean;
}

export interface ComposerView {
    /** Genie's own, or `null`. */
    readonly version: string | null;
    readonly newest: string | null;
    /** Every other Composer on the PATH: named, never touched. */
    readonly others: readonly string[];
    readonly aliases: readonly ComposerAlias[];
    /** There is none of Genie's, and why the last try did not bring one. */
    readonly refused?: string;
}

/**
 * Composer's public key for its releases ("Tags Public Key", composer.github.io/pubkeys.html; the same one is in getcomposer.org's
 * installer). The checksum comes from the server the file comes from; this is what a file has to be signed with besides.
 */
export const COMPOSER_RELEASE_KEY = `-----BEGIN PUBLIC KEY-----
MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEA0Vi/2K6apCVj76nCnCl2
MQUPdK+A9eqkYBacXo2wQBYmyVlXm2/n/ZsX6pCLYPQTHyr5jXbkQzBw8SKqPdlh
vA7NpbMeNCz7wP/AobvUXM8xQuXKbMDTY2uZ4O7sM+PfGbptKPBGLe8Z8d2sUnTO
bXtX6Lrj13wkRto7st/w/Yp33RHe9SlqkiiS4MsH1jBkcIkEHsRaveZzedUaxY0M
mba0uPhGUInpPzEHwrYqBBEtWvP97t2vtfx8I5qv28kh0Y6t+jnjL1Urid2iuQZf
noCMFIOu4vksK5HxJxxrN0GOmGmwVQjOOtxkwikNiotZGPR4KsVj8NnBrLX7oGuM
nQvGciiu+KoC2r3HDBrpDeBVdOWxDzT5R4iI0KoLzFh2pKqwbY+obNPS2bj+2dgJ
rV3V5Jjry42QOCBN3c88wU1PKftOLj2ECpewY6vnE478IipiEu7EAdK8Zwj2LmTr
RKQUSa9k7ggBkYZWAeO/2Ag0ey3g2bg7eqk+sHEq5ynIXd5lhv6tC5PBdHlWipDK
tl2IxiEnejnOmAzGVivE1YGduYBjN+mjxDVy8KGBrjnz1JPgAvgdwJ2dYw4Rsc/e
TzCFWGk/HM6a4f0IzBWbJ5ot0PIi4amk07IotBXDWwqDiQTwyuGCym5EqWQ2BD95
RGv89BPD+2DLnJysngsvVaUCAwEAAQ==
-----END PUBLIC KEY-----
`;

const PLAIN = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[0-9a-f]{64}$/;

export const composerPharUrl = (version: string): string => `https://getcomposer.org/download/${version}/composer.phar`;

/** `8.4.28` as PHP numbers it (80428), which is how getcomposer.org says what a release needs. */
export function phpVersionId(version: string): number | null {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
    return m ? Number(m[1]) * 10_000 + Number(m[2]) * 100 + Number(m[3]) : null;
}

/** The newest stable release `php` can run, out of getcomposer.org's list. `php` not known: the newest of all. */
export function composerForPhp(versions: unknown, php: string | null): string | null {
    const stable = (versions as { stable?: unknown } | null)?.stable;
    if (!Array.isArray(stable)) return null;
    const id = php === null ? null : phpVersionId(php);
    const can = stable.filter((r): r is { version: string; 'min-php'?: unknown } => {
        const release = r as { version?: unknown; 'min-php'?: unknown } | null;
        if (typeof release?.version !== 'string' || !PLAIN.test(release.version)) return false;
        return php === null || (id !== null && typeof release['min-php'] === 'number' && release['min-php'] <= id);
    });
    return can.map((r) => r.version).sort((a, b) => compareVersions(b, a))[0] ?? null;
}

/** The checksum out of a published `composer.phar.sha256sum`, or `null` when that is not what it holds. */
export function composerSha256(text: string): string | null {
    return /^([0-9a-f]{64})\s+\*?composer\.phar\s*$/i.exec(text)?.[1]?.toLowerCase() ?? null;
}

export function composerDirs(toolchainDir: string, platform: string): { readonly root: string; readonly bin: string; readonly versions: string; readonly current: string; readonly script: string } {
    const { join } = platform === 'win32' ? win32 : posix;
    const root = join(toolchainDir, 'composer');
    return { root, bin: join(root, 'bin'), versions: join(root, 'versions'), current: join(root, 'current.txt'), script: join(root, 'bin', platform === 'win32' ? 'composer.php' : 'composer') };
}

export function composerCurrentText(current: ComposerCurrent): string {
    return `version=${current.version}\nnewest=${current.newest}\nsha256=${current.sha256}\n`;
}

export function readComposerCurrent(text: string | null): ComposerCurrent | null {
    const of = (name: string): string => new RegExp(`^${name}=(.*)$`, 'm').exec(text ?? '')?.[1]?.trim() ?? '';
    const current = { version: of('version'), newest: of('newest'), sha256: of('sha256') };
    return PLAIN.test(current.version) && PLAIN.test(current.newest) && SHA256.test(current.sha256) ? current : null;
}

/**
 * What `composer` runs: Genie's few lines, then getcomposer.org's file. In PHP, so it is one text for both systems, `php $(which
 * composer)` works on Linux, and the `@composer` of a project's scripts comes through here as well (Composer names itself by the
 * script it was started with). It has to parse on the oldest PHP a Composer still runs on, 5.3.
 *
 * `self-update` IS ANSWERED HERE. Composer would write over its own file, which Genie has checked and would put back; a Composer that
 * is no .phar calls the command missing and fails, whatever the version (SelfUpdateCommand.php). There is no setting for it.
 */
const SCRIPT = `<?php
// Written by Genie, which installs Composer and keeps it new. Changes here are written over.
function genie_composer()
{
    $root = dirname(__DIR__);
    $is = array('version' => '', 'newest' => '');
    foreach (explode("\\n", (string) @file_get_contents($root . '/current.txt')) as $line) {
        $at = strpos($line, '=');
        if ($at) {
            $is[substr($line, 0, $at)] = trim(substr($line, $at + 1));
        }
    }
    $phar = $root . '/versions/' . $is['version'] . '/composer.phar';
    if ($is['version'] === '' || !is_file($phar)) {
        fwrite(STDERR, "Genie's Composer is not there. Install it in Genie's Toolchain." . PHP_EOL);
        exit(1);
    }

    // The command: the first word that is no option, nor the folder after -d. After \`global\` comes another.
    $args = array_slice($_SERVER['argv'], 1);
    $name = '';
    $rest = array();
    for ($i = 0; $i < count($args); $i++) {
        $arg = $args[$i];
        if ($arg === '-d' || $arg === '--working-dir') {
            $i++;
        } elseif ($arg !== '' && $arg[0] === '-') {
            $rest[] = $arg;
        } elseif ($name === '' || $name === 'global') {
            $name = $arg;
        } else {
            $rest[] = $arg;
        }
    }
    // Composer takes a command by its first letters too; from three on it can only be this one.
    if (strlen($name) < 3 || (strpos('self-update', $name) !== 0 && strpos('selfupdate', $name) !== 0)) {
        return $phar;
    }
    if (array_intersect($rest, array('-h', '--help', '-V', '--version'))) {
        return $phar;
    }
    // \`composer self update\` is the same command.
    if ($name === 'self' && isset($rest[0]) && $rest[0] === 'update') {
        array_shift($rest);
    }
    if (array_intersect($rest, array('-r', '--rollback'))) {
        fwrite(STDERR, 'Genie keeps Composer new by itself and keeps no older one to go back to. This is still ' . $is['version'] . '.' . PHP_EOL);
        exit(1);
    }
    $other = array_intersect($rest, array('--preview', '--snapshot', '--1', '--2.2', '--set-channel-only', '--update-keys'));
    foreach ($rest as $arg) {
        if ($arg !== '' && $arg[0] !== '-' && $arg !== $is['version']) {
            $other[] = $arg;
        }
    }
    if ($other) {
        fwrite(STDERR, 'Genie chooses the version: the newest one your PHP can run. This is still ' . $is['version'] . '.' . PHP_EOL);
        exit(1);
    }
    if ($is['newest'] !== $is['version']) {
        fwrite(STDERR, 'Composer ' . $is['newest'] . ' is out and this is ' . $is['version'] . ". Genie updates it by itself; to have it now, press Update in Genie's Toolchain." . PHP_EOL);
        exit(1);
    }
    echo 'Composer ' . $is['version'] . ' is the newest one your PHP can run. Genie keeps it new by itself.' . PHP_EOL;
    exit(0);
}

// Before PHP 8 a required file prints its own first line, \`#!/usr/bin/env php\`: a program that reads the output would read it too.
if (PHP_VERSION_ID < 80000) {
    ob_start(function ($out) {
        static $first = true;
        $said = $first ? preg_replace('/^#!.*\\R/', '', $out) : $out;
        $first = false;
        return $said;
    }, 1);
}

require genie_composer();
`;

export function composerScript(platform: string): string {
    return platform === 'win32' ? SCRIPT : `#!/usr/bin/env php\n${SCRIPT}`;
}

/** Every Composer on `path` that is not Genie's, by its whole path, one a folder and in PATH order. */
export function otherComposers(path: string, platform: string, bin: string, isFile: (path: string) => boolean): string[] {
    const windows = platform === 'win32';
    const p = windows ? win32 : posix;
    const names = windows ? ['composer.com', 'composer.exe', 'composer.bat', 'composer.cmd'] : ['composer'];
    const same = (dir: string): string => { const d = p.join(dir, '.').replace(/[\\/]+$/, ''); return windows ? d.toLowerCase() : d; };
    const seen = new Set([same(bin)]);
    const out: string[] = [];
    for (const raw of path.split(windows ? ';' : ':')) {
        const dir = raw.trim().replace(/^"(.*)"$/, '$1');
        if (!(windows ? /^[A-Za-z]:[\\/]|^\\\\/ : /^\//).test(dir) || seen.has(same(dir))) continue;
        seen.add(same(dir));
        const found = names.map((name) => p.join(dir, name)).find(isFile);
        if (found !== undefined) out.push(found);
    }
    return out;
}

/** The files a shell reads at its start, Git Bash's on Windows included. */
export const COMPOSER_ALIAS_FILES: readonly string[] = ['.bashrc', '.bash_profile', '.bash_login', '.bash_aliases', '.profile', '.zshrc', '.zprofile', '.zshenv'];

const VALUE = `("[^"]*"|'[^']*'|[^\\s;&|#]*)`;
const ANYWHERE = new RegExp(`(?:^|[;&{(]|\\bthen|\\belse|\\bdo)\\s*alias\\s(?:.*\\s)?composer=${VALUE}`);
const ALONE = new RegExp(`^\\s*alias\\s+composer=${VALUE}\\s*;?\\s*(?:#.*)?$`);
/** After one of these the line belongs to something that would not hold without it. */
const OPENS = /(?:^|[\s;])(?:then|else|do)\s*$|(?:[{(|\\]|&&)\s*$/;

interface Line { readonly whole: string; readonly text: string; readonly number: number }
const linesOf = (text: string): Line[] => (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).map((whole, i) => ({ whole, text: whole.replace(/\r?\n$/, ''), number: i + 1 }));

/** Each line that sends `composer` somewhere else. One that only adds an option to `composer` itself is no such line. */
export function composerAliases(text: string): Array<{ readonly line: number; readonly text: string; readonly removable: boolean }> {
    let before = '';
    return linesOf(text).flatMap((l) => {
        const opened = OPENS.test(before);
        if (l.text.trim() !== '' && !l.text.trim().startsWith('#')) before = l.text;
        const value = l.text.trim().startsWith('#') ? undefined : ANYWHERE.exec(l.text)?.[1];
        if (value === undefined || /^\\?composer(?:\s|$)/.test(value.replace(/^(["'])(.*)\1$/, '$2').trim())) return [];
        return [{ line: l.number, text: l.text.trim(), removable: !opened && ALONE.test(l.text) }];
    });
}

/** `text` without that one line, every other byte as it was; `null` when it is not there as such a line. */
export function withoutComposerAlias(text: string, line: string): string | null {
    const found = composerAliases(text).find((a) => a.removable && a.text === line.trim());
    return found === undefined ? null : linesOf(text).filter((l) => l.number !== found.line).map((l) => l.whole).join('');
}
