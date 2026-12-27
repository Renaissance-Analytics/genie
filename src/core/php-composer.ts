import { posix, win32 } from 'node:path';

/** STUB (red, Tynn #1396): Genie knows nothing of a Composer of its own. */
export const COMPOSER_RELEASE_KEY = '';
export interface ComposerCurrent { readonly version: string; readonly newest: string; readonly sha256: string }
export interface ComposerAlias { readonly file: string; readonly line: number; readonly text: string; readonly copy: string; readonly removable: boolean }
export interface ComposerView { readonly version: string | null; readonly newest: string | null; readonly others: readonly string[]; readonly aliases: readonly ComposerAlias[]; readonly refused?: string }
export const composerPharUrl = (version: string): string => `https://getcomposer.org/download/${version}/composer.phar`;
export function phpVersionId(_version: string): number | null { return null; }
export function composerForPhp(_versions: unknown, _php: string | null): string | null { return null; }
export function composerSha256(_text: string): string | null { return null; }
export function composerDirs(toolchainDir: string, platform: string): { root: string; bin: string; versions: string; current: string; script: string } {
    const { join } = platform === 'win32' ? win32 : posix;
    const root = join(toolchainDir, 'composer');
    return { root, bin: join(root, 'bin'), versions: join(root, 'versions'), current: join(root, 'current.txt'), script: join(root, 'bin', platform === 'win32' ? 'composer.php' : 'composer') };
}
export function composerCurrentText(_current: ComposerCurrent): string { return ''; }
export function readComposerCurrent(_text: string | null): ComposerCurrent | null { return null; }
export function composerScript(_platform: string): string { return ''; }
export function otherComposers(_path: string, _platform: string, _bin: string, _isFile: (path: string) => boolean): string[] { return []; }
export function composerAliases(_text: string): Array<{ readonly line: number; readonly text: string; readonly removable: boolean }> { return []; }
export function withoutComposerAlias(_text: string, _line: string): string | null { return null; }
